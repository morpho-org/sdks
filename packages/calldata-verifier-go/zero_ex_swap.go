package calldataverifier

import (
	"bytes"
	"fmt"
	"math/big"
	"slices"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

const zeroExMaxFeePPM = 100_000

var zeroExPPM = big.NewInt(1_000_000)

type zeroExApprovedFee struct {
	token             common.Address
	amount, buyAmount *big.Int
}

func zeroExDecimal(value string) *big.Int {
	if len(value) == 0 || len(value) > 78 {
		return nil
	}
	for _, c := range value {
		if c < '0' || c > '9' {
			return nil
		}
	}
	n, _ := new(big.Int).SetString(value, 10)
	return n
}

func leverageFeeError(field string, call CalldataCall) error {
	return &CalldataFeeError{detail(field, &call, nil)}
}

func zeroExFees(intent BlueLeverageCalldataIntent, call CalldataCall) (*big.Int, *zeroExApprovedFee, error) {
	var assets *big.Int
	if fee := intent.SwapFee; fee != nil {
		switch {
		case fee.notObject:
			return nil, nil, leverageFeeError("swap_fee", call)
		case fee.PPM <= 0 || fee.PPM > zeroExMaxFeePPM:
			return nil, nil, leverageFeeError("swap_fee.ppm", call)
		case !validAddress(fee.Recipient):
			return nil, nil, leverageFeeError("swap_fee.recipient", call)
		case !validAddress(fee.Token):
			return nil, nil, leverageFeeError("swap_fee.token", call)
		}
		assets = zeroExDecimal(fee.Assets)
		if assets == nil {
			return nil, nil, leverageFeeError("swap_fee.assets", call)
		}
	}
	fee := intent.ZeroExFee
	if fee == nil {
		return assets, nil, nil
	}
	if fee.notObject {
		return nil, nil, leverageFeeError("zero_ex_fee", call)
	}
	if !validAddress(fee.Token) {
		return nil, nil, leverageFeeError("zero_ex_fee.token", call)
	}
	amount := zeroExDecimal(fee.Amount)
	if amount == nil {
		return nil, nil, leverageFeeError("zero_ex_fee.amount", call)
	}
	approved := &zeroExApprovedFee{token: common.HexToAddress(fee.Token), amount: amount}
	if fee.BuyAmount != nil {
		approved.buyAmount = zeroExDecimal(*fee.BuyAmount)
		if approved.buyAmount == nil {
			return nil, nil, leverageFeeError("zero_ex_fee.buy_amount", call)
		}
	}
	return assets, approved, nil
}

func zeroExChainSupported(id uint64) bool {
	switch id {
	case 1, 8453, 137, 42161, 10, 480, 57073, 130, 999, 59144, 143, 56, 4217, 5042, 4663:
		return true
	}
	return false
}

type zeroExSwapContext struct {
	call                                 CalldataCall
	bundle, settler, sellToken, buyToken common.Address
	input, netBuy                        *big.Int
	integrator                           *LeverageSwapFee
	quoteFee                             *zeroExApprovedFee
	maxQuoteFeePPM                       *big.Int
}

type settlerSlippage struct {
	Recipient, BuyToken common.Address
	MinAmountOut        *big.Int
}

func checkZeroExSwap(intent BlueLeverageCalldataIntent, chain Deployment, market blueMarketParams, swap leverageSwap, call CalldataCall) error {
	feeAssets, quoteFee, err := zeroExFees(intent, call)
	if err != nil {
		return err
	}
	ctx := zeroExSwapContext{
		call: call, bundle: common.HexToAddress(chain.ZeroExLeverageBundlesV1),
		sellToken: market.CollateralToken, buyToken: market.LoanToken,
		input: swap.input, integrator: intent.SwapFee, quoteFee: quoteFee, maxQuoteFeePPM: intent.maxZeroExFeePPM,
	}
	exactOutput := intent.Action != "blue.delever"
	if intent.Action == "blue.lever" {
		ctx.sellToken, ctx.buyToken = ctx.buyToken, ctx.sellToken
	}
	if quoteFee != nil {
		if !exactOutput && quoteFee.amount.Sign() > 0 && quoteFee.token == ctx.buyToken && quoteFee.buyAmount == nil {
			return leverageFeeError("zero_ex_fee.buy_amount", call)
		}
		ctx.netBuy = quoteFee.buyAmount
	}
	if ctx.netBuy == nil && exactOutput {
		ctx.netBuy = swap.output
	}
	if ctx.netBuy != nil && ctx.netBuy.Cmp(swap.output) < 0 {
		ctx.netBuy = nil
	}
	if !zeroExChainSupported(intent.ChainID) {
		return &CalldataTargetError{detail("to", &call, fmt.Errorf("chain %d has no Cancun AllowanceHolder", intent.ChainID))}
	}
	zero := common.Address{}
	if ctx.integrator != nil {
		recipient := common.HexToAddress(ctx.integrator.Recipient)
		if recipient == zero || recipient == ctx.bundle {
			return ctx.feeError("swap_fee.recipient", "invalid integrator recipient")
		}
	}
	if swap.input.Sign() <= 0 || swap.input.Cmp(maxUint256) > 0 {
		return ctx.callError("swap input outside uint256 positive range")
	}
	wrapped := common.HexToAddress(chain.WNative)
	native := common.HexToAddress("0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE")
	if exactOutput && validAddress(chain.WNative) &&
		(ctx.sellToken == native && ctx.buyToken == wrapped || ctx.buyToken == native && ctx.sellToken == wrapped) {
		return ctx.callError("native/wrapped-native exact-output pair")
	}
	args, err := decodeZeroExLayer("zeroExAllowanceHolder", swap.data)
	if err != nil {
		return ctx.decodeError("AllowanceHolder exec: %w", err)
	}
	ctx.settler = args[0].(common.Address)
	if args[3].(common.Address) != ctx.settler || args[1].(common.Address) != ctx.sellToken {
		return &CalldataTargetError{detail("swap_data", &call, fmt.Errorf("unexpected AllowanceHolder operator, target or sell token"))}
	}
	if args[2].(*big.Int).Cmp(swap.input) != 0 {
		return &CalldataAmountError{detail("swap_data.amount", &call, fmt.Errorf("unexpected AllowanceHolder sell amount"))}
	}
	execute, err := decodeZeroExLayer("zeroExSettler", args[4].([]byte))
	if err != nil {
		return ctx.decodeError("Settler execute: %w", err)
	}
	actions := execute[1].([][]byte)
	if err := ctx.checkActions(actions, swap.deadline, 0); err != nil {
		return err
	}
	slippage := converted[settlerSlippage](execute[0])
	if slippage.Recipient != zero || slippage.BuyToken != zero || slippage.MinAmountOut.Sign() != 0 {
		if slippage.Recipient != ctx.bundle {
			return &CalldataRecipientError{detail("swap_data.recipient", &call, fmt.Errorf("unexpected Settler recipient"))}
		}
		if slippage.BuyToken != ctx.buyToken {
			return &CalldataTargetError{detail("swap_data", &call, fmt.Errorf("unexpected Settler buy token"))}
		}
		if slippage.MinAmountOut.Sign() == 0 || slippage.MinAmountOut.Cmp(swap.output) < 0 {
			return &CalldataAmountError{detail("swap_data.min_amount_out", &call, fmt.Errorf("signed floor exceeds Settler output"))}
		}
	}
	if err := ctx.checkPayouts(actions); err != nil {
		return err
	}
	if ctx.integrator != nil {
		if common.HexToAddress(ctx.integrator.Token) != ctx.sellToken {
			return leverageFeeError("swap_fee.token", call)
		}
		if feeAssets.Cmp(zeroExShare(swap.input, big.NewInt(int64(ctx.integrator.PPM)))) != 0 {
			return leverageFeeError("swap_fee.assets", call)
		}
	}
	return nil
}

func decodeZeroExLayer(name string, data []byte) ([]any, error) {
	contract := defaultSnapshot.abis[name]
	method, err := contract.MethodById(data)
	if err != nil {
		return nil, err
	}
	return method.Inputs.Unpack(data[4:])
}

func (ctx zeroExSwapContext) decodeError(format string, args ...any) error {
	return &CalldataDecodeError{detail("swap_data", &ctx.call, fmt.Errorf(format, args...))}
}

func (ctx zeroExSwapContext) callError(reason string) error {
	return &CalldataCallError{detail("swap_data", &ctx.call, fmt.Errorf("%s", reason))}
}

func (ctx zeroExSwapContext) feeError(field, reason string) error {
	return &CalldataFeeError{detail(field, &ctx.call, fmt.Errorf("%s", reason))}
}

type settlerAction uint8

const (
	settlerUnknown settlerAction = iota
	settlerAMM
	settlerPermit
	settlerPull
	settlerTimeCheck
	settlerBasic
	settlerBasicPush
	settlerSelect
	settlerSettlement
)

var settlerActions = func() map[[4]byte]settlerAction {
	actions := make(map[[4]byte]settlerAction)
	for kind, signatures := range map[settlerAction][]string{
		settlerAMM: {
			"UNISWAPV2(address,address,uint256,address,uint24,uint256)",
			"UNISWAPV3(address,uint256,bytes,uint256)",
			"UNISWAPV4(address,address,uint256,uint8,bool,uint256,uint256,bytes,uint256)",
			"BALANCERV3(address,address,uint256,bool,uint256,uint256,bytes,uint256)",
			"PANCAKE_INFINITY(address,address,uint256,uint8,bool,uint256,uint256,bytes,uint256)",
			"EKUBO(address,address,uint256,bool,uint256,uint256,bytes,uint256)",
			"EKUBOV3(address,address,uint256,bool,uint256,uint256,bytes,uint256)",
			"MAVERICKV2(address,address,uint256,address,bool,int32,uint256)",
			"VELODROME(address,uint256,address,uint24,uint256)",
			"DODOV1(address,uint256,address,bool,uint256)",
			"DODOV2(address,address,uint256,address,bool,uint256)",
			"MAKERPSM(address,uint256,bool,uint256,address,address)",
			"FLUXPOOL(address,uint256,bytes32,bool,uint256)",
			"HANJI(address,uint256,address,uint256,uint256,bool,uint256,uint256)",
			"DEEPSTATE(address,uint256,address,uint256,int32,uint256)",
			"POSITIVE_SLIPPAGE(address,address,uint256,uint256,uint256)",
		},
		settlerPermit: {
			"UNISWAPV3_VIP(address,((address,uint256),uint256,uint256),bytes,bytes,uint256)",
			"UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,bytes,uint256)",
			"BALANCERV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,bytes,uint256)",
			"PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,bytes,uint256)",
			"CURVE_TRICRYPTO_VIP(address,((address,uint256),uint256,uint256),uint80,bytes,uint256)",
			"EKUBOV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,bytes,uint256)",
		},
		settlerPull:       {"TRANSFER_FROM(address,((address,uint256),uint256,uint256),bytes)"},
		settlerTimeCheck:  {"NATIVE_CHECK(uint256,uint256)", "ATTEST(uint256,bytes32,bytes32)"},
		settlerBasic:      {"BASIC(address,uint256,address,uint256,bytes)"},
		settlerBasicPush:  {"BASIC_PUSH(address,uint256,address,uint256,bytes)"},
		settlerSelect:     {"SELECT(uint256,address,uint256[],bytes[][])"},
		settlerSettlement: {"CHECK_SLIPPAGE(bool)"},
	} {
		for _, signature := range signatures {
			actions[[4]byte(crypto.Keccak256([]byte(signature)))] = kind
		}
	}
	return actions
}()

func classifySettlerAction(data []byte) settlerAction {
	if len(data) < 4 {
		return settlerUnknown
	}
	return settlerActions[[4]byte(data)]
}

func settlerWord(data []byte, index int) []byte {
	start := 4 + 32*index
	if len(data) < start+32 {
		return nil
	}
	return data[start : start+32]
}

func (ctx zeroExSwapContext) checkActions(actions [][]byte, deadline *big.Int, depth int) error {
	earliest := new(big.Int).Sub(deadline, big.NewInt(90_000))
	for i, data := range actions {
		switch classifySettlerAction(data) {
		case settlerAMM, settlerSettlement:
		case settlerBasic, settlerBasicPush:
			args, err := decodeZeroExLayer("zeroExSettlerBasic", data)
			if err != nil {
				return ctx.decodeError("Settler BASIC: %w", err)
			}
			payload := args[4].([]byte)
			for j := 0; ; j++ {
				word := settlerWord(payload, j)
				if word == nil {
					break
				}
				value := new(big.Int).SetBytes(word)
				if value.Cmp(earliest) >= 0 && value.Cmp(deadline) < 0 {
					return ctx.callError("Settler BASIC time bound precedes deadline")
				}
			}
		case settlerSelect:
			candidates, err := ctx.selectCandidates(data, depth)
			if err != nil {
				return err
			}
			for _, candidate := range candidates {
				if err := ctx.checkActions(candidate, deadline, depth+1); err != nil {
					return err
				}
			}
		case settlerPermit, settlerPull, settlerTimeCheck:
			permit := classifySettlerAction(data) != settlerTimeCheck
			if depth != 0 || (permit && i != 0) {
				return ctx.callError("misplaced Settler permit or time check")
			}
			index := 0
			if permit {
				index = 4
			}
			word := settlerWord(data, index)
			if word == nil {
				return ctx.decodeError("missing Settler action deadline")
			}
			cmp := new(big.Int).SetBytes(word).Cmp(deadline)
			if cmp < 0 || (permit && cmp != 0) {
				return ctx.callError("Settler action deadline mismatch")
			}
		default:
			return ctx.callError("unsupported Settler action")
		}
	}
	return nil
}

func (ctx zeroExSwapContext) selectCandidates(data []byte, depth int) ([][][]byte, error) {
	if depth >= 3 {
		return nil, ctx.decodeError("Settler SELECT nested deeper than three levels")
	}
	args, err := decodeZeroExLayer("zeroExSettlerSelect", data)
	if err != nil {
		return nil, ctx.decodeError("Settler SELECT: %w", err)
	}
	return args[3].([][][]byte), nil
}

type settlerTransfer struct {
	token, pool, to common.Address
	ppm, offset     *big.Int
}

func (ctx zeroExSwapContext) tokenTransfer(data []byte, tokens ...common.Address) (*settlerTransfer, error) {
	args, err := decodeZeroExLayer("zeroExSettlerBasic", data)
	if err != nil {
		return nil, nil
	}
	pool, inner := args[2].(common.Address), args[4].([]byte)
	method := defaultSnapshot.abis["erc20"].Methods["transfer"]
	if !slices.Contains(tokens, pool) || !bytes.HasPrefix(inner, method.ID) {
		return nil, nil
	}
	transfer, err := method.Inputs.Unpack(inner[4:])
	if err != nil {
		return nil, ctx.decodeError("Settler token transfer: %w", err)
	}
	token, offset := args[0].(common.Address), args[3].(*big.Int)
	if token != (common.Address{}) && offset.Cmp(big.NewInt(36)) != 0 {
		return nil, ctx.decodeError("Settler token transfer writes outside the amount argument")
	}
	return &settlerTransfer{token, pool, transfer[0].(common.Address), args[1].(*big.Int), offset}, nil
}

func (ctx zeroExSwapContext) pullsWholeInput(data []byte) bool {
	if classifySettlerAction(data) != settlerPull {
		return false
	}
	var recipient, token [32]byte
	copy(recipient[12:], ctx.settler[:])
	copy(token[12:], ctx.sellToken[:])
	return bytes.Equal(settlerWord(data, 0), recipient[:]) &&
		bytes.Equal(settlerWord(data, 1), token[:]) &&
		new(big.Int).SetBytes(settlerWord(data, 2)).Cmp(ctx.input) == 0
}

func zeroExShare(assets, ppm *big.Int) *big.Int {
	return new(big.Int).Quo(new(big.Int).Mul(assets, ppm), zeroExPPM)
}

func (fee *zeroExApprovedFee) matches(token common.Address, assets, ppm, tolerance *big.Int) bool {
	if fee == nil || fee.token != token || fee.amount.Sign() <= 0 || ppm.Sign() <= 0 ||
		ppm.Cmp(big.NewInt(zeroExMaxFeePPM)) > 0 || fee.amount.Cmp(zeroExShare(assets, big.NewInt(zeroExMaxFeePPM))) > 0 {
		return false
	}
	diff := new(big.Int).Sub(zeroExShare(assets, ppm), fee.amount)
	return diff.Abs(diff).Cmp(tolerance) <= 0
}

func (ctx zeroExSwapContext) buyFeePosition(actions [][]byte, i int) (bool, error) {
	earliest := 1
	if ctx.integrator != nil {
		earliest = 2
	}
	if i <= earliest {
		return false, nil
	}
	if settlement := slices.IndexFunc(actions, func(data []byte) bool {
		return classifySettlerAction(data) == settlerSettlement
	}); settlement >= 0 {
		return i+1 == settlement, nil
	}
	for _, later := range actions[i+1:] {
		refund, err := ctx.tokenTransfer(later, ctx.sellToken)
		if err != nil || refund == nil || refund.to != ctx.bundle {
			return false, err
		}
	}
	return true, nil
}

type settlerPayouts struct {
	ctx                          zeroExSwapContext
	integratorPaid, quoteFeePaid bool
	quoteFeePPM                  *big.Int
}

func (ctx zeroExSwapContext) checkPayouts(actions [][]byte) error {
	if ctx.integrator != nil && common.HexToAddress(ctx.integrator.Recipient) == ctx.settler {
		return ctx.feeError("swap_fee.recipient", "integrator recipient is the Settler")
	}
	payouts := settlerPayouts{ctx: ctx}
	if err := payouts.walk(actions, 0); err != nil {
		return err
	}
	if ctx.quoteFee != nil && ctx.quoteFee.amount.Sign() > 0 && !payouts.quoteFeePaid {
		return ctx.feeError("zero_ex_fee", "approved 0x fee is not paid")
	}
	if ctx.integrator != nil && !payouts.integratorPaid {
		return ctx.feeError("swap_fee", "approved integrator fee is not paid")
	}
	// The rate the calldata pays, not the one the quote estimated.
	if ctx.maxQuoteFeePPM != nil && payouts.quoteFeePaid && payouts.quoteFeePPM.Cmp(ctx.maxQuoteFeePPM) > 0 {
		return ctx.feeError(maxZeroExFeeField, "0x fee rate exceeds the caller's cap")
	}
	return nil
}

func (p *settlerPayouts) walk(actions [][]byte, depth int) error {
	ctx := p.ctx
	for i, data := range actions {
		kind := classifySettlerAction(data)
		switch kind {
		case settlerSelect:
			candidates, err := ctx.selectCandidates(data, depth)
			if err != nil {
				return err
			}
			for _, candidate := range candidates {
				if err := p.walk(candidate, depth+1); err != nil {
					return err
				}
			}
		case settlerBasic, settlerBasicPush:
			transfer, err := ctx.tokenTransfer(data, ctx.sellToken, ctx.buyToken)
			if err != nil {
				return err
			}
			if transfer == nil || transfer.to == ctx.bundle || transfer.to == ctx.settler {
				continue
			}
			if err := p.checkTransfer(actions, i, depth, kind, transfer); err != nil {
				return err
			}
		}
	}
	return nil
}

func (p *settlerPayouts) checkTransfer(actions [][]byte, i, depth int, kind settlerAction, transfer *settlerTransfer) error {
	ctx := p.ctx
	tokenBasic := kind == settlerBasic && transfer.token == transfer.pool && transfer.offset.Cmp(big.NewInt(36)) == 0
	sellBasic := tokenBasic && transfer.token == ctx.sellToken
	if ctx.integrator != nil && common.HexToAddress(ctx.integrator.Recipient) == transfer.to {
		if p.integratorPaid || depth != 0 || i != 1 || !ctx.pullsWholeInput(actions[0]) ||
			!sellBasic || transfer.ppm.Cmp(big.NewInt(int64(ctx.integrator.PPM))) != 0 {
			return ctx.feeError("swap_fee", "integrator payout does not match approved terms")
		}
		p.integratorPaid = true
		return nil
	}
	if depth == 0 && !p.quoteFeePaid {
		sellPosition := (ctx.integrator == nil && i == 1) || (i == 2 && p.integratorPaid)
		if sellBasic && sellPosition && ctx.pullsWholeInput(actions[0]) &&
			ctx.quoteFee.matches(ctx.sellToken, ctx.input, transfer.ppm, big.NewInt(1)) {
			p.quoteFeePaid, p.quoteFeePPM = true, transfer.ppm
			return nil
		}
		if tokenBasic && transfer.token == ctx.buyToken && ctx.netBuy != nil && ctx.quoteFee != nil {
			position, err := ctx.buyFeePosition(actions, i)
			if err != nil {
				return err
			}
			if position {
				gross := new(big.Int).Add(ctx.netBuy, ctx.quoteFee.amount)
				tolerance := new(big.Int).Quo(ctx.quoteFee.amount, big.NewInt(100))
				tolerance.Add(tolerance, big.NewInt(1))
				if ctx.quoteFee.matches(ctx.buyToken, gross, transfer.ppm, tolerance) {
					p.quoteFeePaid, p.quoteFeePPM = true, transfer.ppm
					return nil
				}
			}
		}
	}
	return ctx.feeError("swap_data.payout", "undeclared Settler token payout")
}
