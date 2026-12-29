import { MathLib } from '@morpho-org/blue-sdk';
import { type IOffer, OfferUtils } from '@morpho-org/midnight-sdk';
import { type AddressLabel, getChainAddress } from '@morpho-org/morpho-ts';
import {
  type Abi,
  type Address,
  type DecodeFunctionDataReturnType,
  decodeFunctionData,
  erc20Abi,
  formatUnits,
  type Hex,
  isAddressEqual,
  maxUint128,
  maxUint256,
  zeroAddress,
  zeroHash,
} from 'viem';

import {
  blueAbi,
  blueBundlesV1Abi,
  BundlesPermitKind,
  bundlesPermitParameters,
  midnightAbi,
  midnightAdapterAbi,
  midnightAdapterRateRatifierV1Abi,
  midnightBlueFallbackRollingAbi,
  midnightBundlesV2Abi,
  vaultBundlesV1Abi,
  vaultExitBundlesV1Abi,
  vaultV2Abi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
  zeroExSettlerBasicAbi,
} from '../../../src/abis.js';
import { midnightAdapterBundlesV1Abi } from '../../../src/abis.js';
import {
  decodeExactly,
  decodeFunction,
  decodePayload,
  decodeRatifierData,
  formatTick,
} from './decode.js';
import {
  type BlueMarket,
  formatAmount,
  formatNumber,
  formatTime,
  formatWad,
  type MidnightMarket,
  type Names,
} from './names.js';

/** A permission a call or a signature gives or takes back. */
export type Grant =
  | {
      readonly type: 'allowance';
      /** `undefined` when the calldata doesn't name the token. */
      readonly token?: Address;
      readonly tokenName: string;
      readonly spender: Address;
      readonly amount: bigint;
      /** The signature that gives it, when it isn't an approval. */
      readonly signature?: CarriedSignature;
    }
  | {
      readonly type: 'operator';
      readonly contract: 'Morpho Blue' | 'Midnight';
      readonly owner: Address;
      readonly operator: Address;
      readonly granted: boolean;
      readonly signature?: CarriedSignature;
    }
  | {
      readonly type: 'standing';
      readonly key: string;
      /** What others may do from now on. */
      readonly text: string;
      /** Whether that stays open after the action. */
      readonly granted: boolean;
    };

/** What `spender` takes from the account through its allowance. */
interface Pull {
  readonly token?: Address;
  readonly spender: Address;
  /** `undefined` when it depends on onchain state. */
  readonly amount?: bigint;
}

/** A signature found in calldata, with the message the contract will check it against. */
export interface CarriedSignature {
  readonly primaryType: 'Authorization' | 'Permit';
  readonly verifyingContract?: Address;
  readonly message: Readonly<Record<string, bigint | boolean | Address>>;
  readonly signature: { readonly v: number; readonly r: Hex; readonly s: Hex };
}

/** An offer made public, which takers can fill only once its proof's root is activated. */
interface PublishedOffer {
  readonly label: string;
  readonly root?: Hex;
  /** The key of the grant that activates its root, or `undefined` when its proof can't be read. */
  readonly grantKey?: string;
}

/** What one call asks for. Every amount is stated as exact, a limit or unknown. */
export interface Effects {
  readonly grants?: readonly Grant[];
  readonly pulls?: readonly Pull[];
  readonly tokens?: readonly string[];
  readonly position?: readonly string[];
  readonly limits?: readonly string[];
  readonly published?: readonly PublishedOffer[];
}

export interface CallContext {
  readonly names: Names;
  readonly chainId: number;
  readonly sender: Address;
  readonly target: Address;
  readonly value: bigint;
}

interface Permit {
  readonly value: bigint;
  readonly nonce: bigint;
  readonly deadline: bigint;
  readonly v: number;
  readonly r: Hex;
  readonly s: Hex;
}

type BlueBundlesCall = DecodeFunctionDataReturnType<typeof blueBundlesV1Abi>;
type Reallocations = Extract<BlueBundlesCall, { functionName: 'blueBundlesV1Withdraw' }>['args'][4];
type SignedAuthorization = Extract<
  BlueBundlesCall,
  { functionName: 'blueBundlesV1Withdraw' }
>['args'][3];

const { WAD } = MathLib;

const isEmptySignature = ({ v, r, s }: Pick<Permit, 'v' | 'r' | 's'>) =>
  v === 0 && r === zeroHash && s === zeroHash;

const deadlineLimit = (deadline: bigint) =>
  `The bundle call reverts after ${formatTime(deadline)}.`;

/** The bundle's own LTV check, and Morpho Blue's when the call borrows or withdraws collateral. */
function ltvLimit(
  maxLtv: bigint,
  { market, addsRisk = true }: { readonly market: string; readonly addsRisk?: boolean },
) {
  if (maxLtv !== maxUint256) {
    return `The LTV on ${market} must end at or below ${formatWad(maxLtv)}.`;
  }
  return addsRisk
    ? `**NO LTV LIMIT** on ${market} beyond the market's own LLTV.`
    : `No LTV check on ${market}: the call neither borrows nor withdraws collateral, so an unhealthy position doesn't block it.`;
}

/** `amount` of `token`, or `everything` when the call passes the "all of it" value. */
const amountOr = (
  amount: bigint,
  { token, everything }: { readonly token: string; readonly everything: string },
) => (amount === maxUint256 ? everything : `exactly ${formatAmount(amount, token)}`);

/** The part of `received` the bundle keeps for the referral, when the fee is taken out of it. */
const feeOutOf = (received: bigint, pct: bigint) => MathLib.mulDivDown(received, pct, WAD);

const referralFee = (
  {
    pct,
    recipient,
    of,
  }: { readonly pct: bigint; readonly recipient: Address; readonly of: string },
  names: Names,
) =>
  pct === 0n
    ? []
    : [`${names.address(recipient)} receives a referral fee of ${formatWad(pct)} of ${of}.`];

/** Native currency a bundle wraps and hands to the account, before it pulls the payments. */
const wrapsNative = ({ value }: CallContext, token: string) =>
  value === 0n
    ? []
    : [
        `The account sends ${formatNumber(value)} wei of native currency and gets it back as ${token} first, so it funds the payments in ${token} below and isn't added to them.`,
      ];

/** Tokens a bundle pulls with an allowance, a permit, or the native currency it wraps instead. */
function pullTokens(
  context: CallContext,
  {
    token,
    tokenName,
    amount,
    permit,
  }: {
    readonly token?: Address;
    readonly tokenName: string;
    readonly amount: bigint;
    readonly permit: { readonly kind: number; readonly data: Hex };
  },
): Effects {
  const { names, target: spender, sender, value } = context;
  if (value > 0n) {
    return {
      tokens: [
        `The account sends ${formatNumber(value)} wei of native currency as the payment below, wrapped into ${tokenName}: it isn't added to it, and the call reverts unless the two amounts are equal.`,
      ],
    };
  }
  if (permit.kind === BundlesPermitKind.None) {
    return { pulls: amount > 0n ? [{ token, spender, amount }] : [] };
  }
  const signed =
    permit.kind === BundlesPermitKind.ERC2612
      ? decodeExactly(bundlesPermitParameters[BundlesPermitKind.ERC2612], permit.data)
      : undefined;
  if (!signed) {
    return {
      grants: [
        {
          type: 'standing',
          key: `permit:${permit.data}`,
          text: `${names.address(spender)} submits a permit for ${tokenName} that is **NOT DESCRIBED**: only its arguments are shown`,
          granted: true,
        },
      ],
    };
  }
  const [deadline, v, r, s] = signed;
  return {
    grants: [
      {
        type: 'allowance',
        token,
        tokenName,
        spender,
        amount,
        signature: {
          primaryType: 'Permit',
          verifyingContract: token,
          message: { owner: sender, spender, value: amount, deadline },
          signature: { v, r, s },
        },
      },
    ],
    pulls: [{ token, spender, amount }],
  };
}

/** The vault share permit a bundle submits, unless it is empty. */
function sharesPermit(context: CallContext, vault: Address, permit: Permit): Effects {
  if (isEmptySignature(permit)) {
    return {};
  }
  const { target: spender, sender, names } = context;
  const { value, nonce, deadline, v, r, s } = permit;
  return {
    grants: [
      {
        type: 'allowance',
        token: vault,
        tokenName: sharesOf(vault, names),
        spender,
        amount: value,
        signature: {
          primaryType: 'Permit',
          verifyingContract: vault,
          message: { owner: sender, spender, value, nonce, deadline },
          signature: { v, r, s },
        },
      },
    ],
  };
}

const sharesOf = (vault: Address, names: Names) => `${names.address(vault)} (vault shares)`;
const assetOf = (vault: Address, names: Names) =>
  `the asset of vault ${names.address(vault)} (the calldata doesn't name it)`;

/** The Morpho Blue authorization a bundle submits, unless it is empty. */
function signedAuthorization(
  { chainId, sender, target }: CallContext,
  { signature, nonce, deadline }: SignedAuthorization,
): Effects {
  if (isEmptySignature(signature)) {
    return {};
  }
  return {
    grants: [
      {
        type: 'operator',
        contract: 'Morpho Blue',
        owner: sender,
        operator: target,
        granted: true,
        signature: {
          primaryType: 'Authorization',
          verifyingContract: getChainAddress(chainId, 'blue'),
          message: { authorizer: sender, authorized: target, isAuthorized: true, nonce, deadline },
          signature,
        },
      },
    ],
  };
}

/** Public reallocations run by a bundle, and the penalties the account pays for them. */
function reallocate(names: Names, reallocations: Reallocations) {
  const penalty = reallocations.reduce(
    (total, { assets, penalty: rate }) => total + MathLib.mulDivUp(assets, rate, WAD),
    0n,
  );
  return {
    penalty,
    position: reallocations.map(
      ({ vault, fromIdle, sourceMarketParams, marketParams, assets, penalty: rate }) =>
        `Vault ${names.address(vault)} moves exactly ${formatNumber(assets)} base units from ${
          fromIdle ? 'its idle assets' : names.blueMarket(sourceMarketParams)
        } to ${names.blueMarket(marketParams)}, for a penalty of ${formatWad(rate)}.`,
    ),
  };
}

const less = (penalty: bigint) =>
  penalty === 0n ? '' : `, after ${formatNumber(penalty)} of reallocation penalties`;

/** Merges the effects of the parts of one call. */
export const mergeEffects = (...all: readonly Effects[]): Effects => ({
  grants: all.flatMap(({ grants = [] }) => grants),
  pulls: all.flatMap(({ pulls = [] }) => pulls),
  tokens: all.flatMap(({ tokens = [] }) => tokens),
  position: all.flatMap(({ position = [] }) => position),
  limits: all.flatMap(({ limits = [] }) => limits),
  published: all.flatMap(({ published = [] }) => published),
});

function blueBundlesEffects(call: BlueBundlesCall, context: CallContext): Effects | undefined {
  const { names } = context;
  switch (call.functionName) {
    case 'blueBundlesV1Supply': {
      const [params, assets, permit, pct, recipient, deadline] = call.args;
      const market = names.blueMarket(params);
      const token = names.address(params.loanToken);
      const supplied = assets - feeOutOf(assets, pct);
      return mergeEffects(
        pullTokens(context, { token: params.loanToken, tokenName: token, amount: assets, permit }),
        {
          tokens: [
            `The account pays exactly ${formatAmount(assets, token)}.`,
            ...referralFee({ pct, recipient, of: 'the assets paid' }, names),
          ],
          position: [`Supply on ${market}: plus exactly ${formatAmount(supplied, token)}.`],
          limits: [deadlineLimit(deadline)],
        },
      );
    }
    case 'blueBundlesV1Withdraw': {
      const [params, assets, shares, authorization, reallocations, pct, recipient, deadline] =
        call.args;
      const market = names.blueMarket(params);
      const token = names.address(params.loanToken);
      const { penalty, position } = reallocate(names, reallocations);
      const net = assets - penalty;
      return mergeEffects(signedAuthorization(context, authorization), {
        tokens: [
          shares > 0n
            ? `The account receives an unknown amount of ${token}, with no minimum: it depends on the share price onchain${less(penalty)}.`
            : `The account receives exactly ${formatAmount(net - feeOutOf(net, pct), token)}${less(penalty)}.`,
          ...referralFee({ pct, recipient, of: 'the assets withdrawn' }, names),
        ],
        position: [
          ...position,
          `Supply on ${market}: minus exactly ${
            shares > 0n ? `${formatNumber(shares)} supply shares` : formatAmount(assets, token)
          }.`,
        ],
        limits: [deadlineLimit(deadline)],
      });
    }
    case 'blueBundlesV1SupplyCollateralAndBorrow': {
      const [
        params,
        collateral,
        borrowed,
        maxLtv,
        permit,
        authorization,
        reallocations,
        pct,
        recipient,
        deadline,
      ] = call.args;
      const market = names.blueMarket(params);
      const loan = names.address(params.loanToken);
      const collateralToken = names.address(params.collateralToken);
      const { penalty, position } = reallocate(names, reallocations);
      const net = borrowed - penalty;
      return mergeEffects(
        signedAuthorization(context, authorization),
        pullTokens(context, {
          token: params.collateralToken,
          tokenName: collateralToken,
          amount: collateral,
          permit,
        }),
        {
          tokens: [
            ...(collateral > 0n
              ? [`The account pays exactly ${formatAmount(collateral, collateralToken)}.`]
              : []),
            ...(borrowed > 0n
              ? [
                  `The account receives exactly ${formatAmount(net - feeOutOf(net, pct), loan)}${less(penalty)}.`,
                  ...referralFee({ pct, recipient, of: 'the assets borrowed' }, names),
                ]
              : []),
          ],
          position: [
            ...position,
            ...(collateral > 0n
              ? [
                  `Collateral on ${market}: plus exactly ${formatAmount(collateral, collateralToken)}.`,
                ]
              : []),
            ...(borrowed > 0n
              ? [`Debt on ${market}: plus exactly ${formatAmount(borrowed, loan)}.`]
              : []),
          ],
          limits: [ltvLimit(maxLtv, { market, addsRisk: borrowed > 0n }), deadlineLimit(deadline)],
        },
      );
    }
    case 'blueBundlesV1RepayAndWithdrawCollateral': {
      const [
        params,
        repayAssets,
        repayShares,
        maxRepay,
        collateral,
        maxLtv,
        permit,
        authorization,
        pct,
        recipient,
        deadline,
      ] = call.args;
      const market = names.blueMarket(params);
      const loan = names.address(params.loanToken);
      const collateralToken = names.address(params.collateralToken);
      const repaid =
        repayShares === maxUint256
          ? 'all of it'
          : `exactly ${repayShares > 0n ? `${formatNumber(repayShares)} borrow shares` : formatAmount(repayAssets, loan)}`;
      const repays = repayAssets > 0n || repayShares > 0n;
      return mergeEffects(
        signedAuthorization(context, authorization),
        pullTokens(context, {
          token: params.loanToken,
          tokenName: loan,
          amount: maxRepay,
          permit,
        }),
        {
          tokens: [
            ...(maxRepay > 0n
              ? [
                  `The account pays at most ${formatAmount(maxRepay, loan)}; what the repayment doesn't use comes back in the same call.`,
                ]
              : []),
            ...(collateral > 0n
              ? [`The account receives exactly ${formatAmount(collateral, collateralToken)}.`]
              : []),
            ...referralFee({ pct, recipient, of: 'the repayment and the fee together' }, names),
          ],
          position: [
            ...(repays ? [`Debt on ${market}: minus ${repaid}.`] : []),
            ...(collateral > 0n
              ? [
                  `Collateral on ${market}: minus exactly ${formatAmount(collateral, collateralToken)}.`,
                ]
              : []),
          ],
          limits: [
            ltvLimit(maxLtv, { market, addsRisk: collateral > 0n }),
            deadlineLimit(deadline),
          ],
        },
      );
    }
    case 'blueBundlesV1MigrateBorrowPosition': {
      const [from, to, maxLtv, authorization, reallocations, pct, recipient, deadline] = call.args;
      const [source, destination] = [names.blueMarket(from), names.blueMarket(to)];
      const loan = names.address(to.loanToken);
      const { penalty, position } = reallocate(names, reallocations);
      return mergeEffects(signedAuthorization(context, authorization), {
        tokens: [
          'The account pays and receives nothing.',
          ...referralFee(
            { pct, recipient, of: 'the repayment and the fee together, added to the new debt' },
            names,
          ),
        ],
        position: [
          ...position,
          `Collateral on ${source}: minus all of it, moved to ${destination}.`,
          `Debt on ${source}: minus all of it.`,
          `Debt on ${destination}: plus an unknown amount of ${loan}, with no maximum: what the source debt is worth onchain${
            penalty === 0n ? '' : `, plus ${formatNumber(penalty)} of reallocation penalties`
          }.`,
        ],
        limits: [ltvLimit(maxLtv, { market: destination }), deadlineLimit(deadline)],
      });
    }
    default:
      return undefined;
  }
}

/** What a 0x swap asks for, action by action when an action moves a share of the sell token. */
function swapEffects(names: Names, data: Hex): readonly string[] {
  if (!decodeFunction(zeroExAllowanceHolderAbi, data)) {
    return ['**SWAP NOT DECODED**: only the limits below bound it.'];
  }
  const [operator, token, amount, target, settlerData] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data,
  }).args;
  const sells = `0x swap: ${names.address(operator)} may take at most ${formatAmount(amount, names.address(token))} from the bundle`;
  if (!decodeFunction(zeroExSettlerAbi, settlerData)) {
    return [`${sells}. **THE CALL TO ${names.address(target)} IS NOT DECODED.**`];
  }
  const [{ recipient, buyToken, minAmountOut }, actions] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: settlerData,
  }).args;
  const transfers = actions.flatMap((action) => {
    if (decodeFunction(zeroExSettlerBasicAbi, action) === undefined) {
      return [];
    }
    const {
      args: [sellToken, ppm, pool, , inner],
    } = decodeFunctionData({ abi: zeroExSettlerBasicAbi, data: action });
    const transfer = decodeFunction(erc20Abi, inner);
    return transfer?.name === 'transfer' && isAddressEqual(pool, sellToken)
      ? [
          `0x swap: ${names.address(target)} then sends ${formatUnits(ppm, 4)}% of the ${names.address(sellToken)} it holds to ${names.address(transfer.args[0] as Address)}.`,
        ]
      : [];
  });
  return [
    `${sells}, and must send at least ${formatAmount(minAmountOut, names.address(buyToken))} to ${names.address(recipient)}.`,
    ...transfers,
  ];
}

function leverageEffects(
  call: DecodeFunctionDataReturnType<typeof zeroExLeverageBundlesV1Abi>,
  context: CallContext,
): Effects | undefined {
  const { names, target: spender } = context;
  switch (call.functionName) {
    case 'zeroExLeverageBundlesV1Lever': {
      const [
        params,
        collateral,
        loan,
        minReceived,
        maxBorrow,
        swapData,
        maxLtv,
        reallocations,
        ,
        deadline,
        wrapped,
      ] = call.args;
      const market = names.blueMarket(params);
      const loanToken = names.address(params.loanToken);
      const collateralToken = names.address(params.collateralToken);
      const { penalty, position } = reallocate(names, reallocations);
      return {
        pulls: [
          { token: params.collateralToken, spender, amount: collateral },
          { token: params.loanToken, spender, amount: loan },
        ].filter(({ amount }) => amount > 0n),
        tokens: [
          ...wrapsNative(context, names.address(wrapped)),
          `The account pays exactly ${formatAmount(collateral, collateralToken)}.`,
          `The account pays exactly ${formatAmount(loan, loanToken)}.`,
          ...swapEffects(names, swapData),
        ],
        position: [
          ...position,
          `Collateral on ${market}: plus at least ${formatAmount(collateral + minReceived, collateralToken)}.`,
          `Debt on ${market}: plus at most ${formatAmount(maxBorrow, loanToken)}; what the swap doesn't spend repays it.`,
        ],
        limits: [
          `The swap must spend at most ${formatAmount(loan + maxBorrow - penalty, loanToken)} and buy at least ${formatAmount(minReceived, collateralToken)}.`,
          ltvLimit(maxLtv, { market }),
          deadlineLimit(deadline),
        ],
      };
    }
    case 'zeroExLeverageBundlesV1Delever': {
      const [params, maxSpent, minReceived, swapData, maxLtv, deadline] = call.args;
      const market = names.blueMarket(params);
      const loanToken = names.address(params.loanToken);
      const collateralToken = names.address(params.collateralToken);
      return {
        tokens: [
          `The account pays nothing, and receives ${loanToken} only if the swap buys more than its whole debt.`,
          ...swapEffects(names, swapData),
        ],
        position: [
          `Collateral on ${market}: minus at most ${formatAmount(maxSpent, collateralToken)}; what the swap doesn't sell goes back.`,
          `Debt on ${market}: minus at least ${formatAmount(minReceived, loanToken)}.`,
        ],
        limits: [
          `The swap must spend at most ${formatAmount(maxSpent, collateralToken)} and buy at least ${formatAmount(minReceived, loanToken)}.`,
          ltvLimit(maxLtv, { market }),
          deadlineLimit(deadline),
        ],
      };
    }
    case 'zeroExLeverageBundlesV1Close': {
      const [params, maxSpent, minReceived, swapData, deadline] = call.args;
      const market = names.blueMarket(params);
      const loanToken = names.address(params.loanToken);
      const collateralToken = names.address(params.collateralToken);
      return {
        tokens: [
          `The account receives an unknown amount of ${collateralToken}: all its collateral, minus the at most ${formatNumber(maxSpent)} base units the swap sells.`,
          `The account receives an unknown amount of ${loanToken}: what the swap buys, at least ${formatNumber(minReceived)} base units, minus its whole debt.`,
          ...swapEffects(names, swapData),
        ],
        position: [
          `Debt on ${market}: minus all of it.`,
          `Collateral on ${market}: minus all of it.`,
        ],
        limits: [
          `The swap must spend at most ${formatAmount(maxSpent, collateralToken)} and buy at least ${formatAmount(minReceived, loanToken)}.`,
          deadlineLimit(deadline),
        ],
      };
    }
    default:
      return undefined;
  }
}

const sharePrice = (value: bigint) => `${formatUnits(value, 27)} assets per share`;

function vaultBundlesEffects(
  call: DecodeFunctionDataReturnType<typeof vaultBundlesV1Abi>,
  context: CallContext,
): Effects | undefined {
  const { names, target: spender } = context;
  /** Vault shares burned by assets or by shares, through the bundle's allowance. */
  const burn = (vault: Address, { assets, shares }: { assets: bigint; shares: bigint }) => ({
    pulls: [{ token: vault, spender, ...(shares > 0n && { amount: shares }) }],
    position:
      shares > 0n
        ? `Shares of vault ${names.address(vault)}: minus exactly ${formatNumber(shares)}.`
        : `Shares of vault ${names.address(vault)}: minus an unknown number, with no maximum: what exactly ${formatNumber(assets)} base units of its asset cost onchain.`,
  });
  switch (call.functionName) {
    case 'vaultBundlesV1Deposit': {
      const [vault, assets, maxPrice, permit, pct, recipient, deadline] = call.args;
      const asset = assetOf(vault, names);
      const deposited = assets - feeOutOf(assets, pct);
      return mergeEffects(pullTokens(context, { tokenName: asset, amount: assets, permit }), {
        tokens: [
          `The account pays exactly ${formatAmount(assets, asset)}.`,
          ...referralFee({ pct, recipient, of: 'the assets paid' }, names),
        ],
        position: [
          `Shares of vault ${names.address(vault)}: plus an unknown number, bounded by the share price below: what exactly ${formatNumber(deposited)} base units of its asset buy onchain.`,
        ],
        limits: [`The deposit must pay at most ${sharePrice(maxPrice)}.`, deadlineLimit(deadline)],
      });
    }
    case 'vaultBundlesV1Withdraw': {
      const [vault, assets, shares, permit, pct, recipient, deadline] = call.args;
      const { pulls, position } = burn(vault, { assets, shares });
      const asset = assetOf(vault, names);
      return mergeEffects(sharesPermit(context, vault, permit), {
        pulls,
        tokens: [
          shares > 0n
            ? `The account receives an unknown amount of ${asset}, with no minimum: it depends on the share price onchain.`
            : `The account receives exactly ${formatAmount(assets - feeOutOf(assets, pct), asset)}.`,
          ...referralFee({ pct, recipient, of: 'the assets withdrawn' }, names),
        ],
        position: [position],
        limits: ['No limit on the share price.', deadlineLimit(deadline)],
      });
    }
    case 'vaultBundlesV1Migrate': {
      const [source, destination, assets, shares, maxPrice, permit, pct, recipient, deadline] =
        call.args;
      const { pulls, position } = burn(source, { assets, shares });
      return mergeEffects(sharesPermit(context, source, permit), {
        pulls,
        tokens: [
          'The account pays and receives nothing but vault shares.',
          ...referralFee({ pct, recipient, of: 'the assets migrated' }, names),
        ],
        position: [
          position,
          `Shares of vault ${names.address(destination)}: plus an unknown number, bounded by the share price below: what ${
            shares > 0n
              ? 'the assets withdrawn'
              : `exactly ${formatNumber(assets - feeOutOf(assets, pct))} base units of its asset`
          } buy onchain.`,
        ],
        limits: [
          `The deposit must pay at most ${sharePrice(maxPrice)}; the withdrawal has no limit on the share price.`,
          deadlineLimit(deadline),
        ],
      });
    }
    default:
      return undefined;
  }
}

function vaultExitEffects(
  call: DecodeFunctionDataReturnType<typeof vaultExitBundlesV1Abi>,
  context: CallContext,
): Effects | undefined {
  const { names, target: spender } = context;
  switch (call.functionName) {
    case 'vaultExitBundlesV1InKindRedemptionVaultV1':
    case 'vaultExitBundlesV1InKindRedemptionVaultV2': {
      const isV2 = call.functionName === 'vaultExitBundlesV1InKindRedemptionVaultV2';
      const vault = call.args[0];
      const [markets, exitAssets, permit, deadline] = isV2
        ? call.args.slice(2)
        : call.args.slice(1);
      const listed = (markets as readonly BlueMarket[]).map(names.blueMarket).join(', ');
      return mergeEffects(sharesPermit(context, vault, permit as Permit), {
        pulls: [{ token: vault, spender }],
        tokens: [
          isV2
            ? `The account receives at most ${formatAmount(exitAssets as bigint, assetOf(vault, names))}: the vault's idle assets, unknown here.`
            : 'The account receives no token, only the supply positions below.',
        ],
        position: [
          `Shares of vault ${names.address(vault)}: minus an unknown number, with no maximum but the allowance: what ${formatNumber(exitAssets as bigint)} base units of its asset cost onchain${isV2 ? ', force-deallocation penalty included' : ''}.`,
          `Supply on ${listed}: plus ${isV2 ? 'at most' : 'exactly'} ${formatNumber(exitAssets as bigint)} base units in total, taken in that order; the split depends on the vault's allocation onchain.`,
        ],
        limits: ['No limit on the share price.', deadlineLimit(deadline as bigint)],
      });
    }
    case 'vaultExitBundlesV1ForceWithdrawVaultV2': {
      const [vault, adapter, exitAssets, minPrice, permit, pct, recipient, deadline] = call.args;
      return mergeEffects(sharesPermit(context, vault, permit), {
        pulls: [{ token: vault, spender }],
        tokens: [
          `The account receives at most ${formatAmount(exitAssets - feeOutOf(exitAssets, pct), assetOf(vault, names))}; a force-deallocation penalty, unknown here, reduces it.`,
          ...referralFee({ pct, recipient, of: 'the assets withdrawn' }, names),
        ],
        position: [
          `Shares of vault ${names.address(vault)}: minus an unknown number, bounded by the share price below.`,
          `Vault ${names.address(vault)} takes back from adapter ${names.address(adapter)} what its idle assets and liquidity don't cover.`,
        ],
        limits: [
          `The withdrawal must return at least ${sharePrice(minPrice)}.`,
          deadlineLimit(deadline),
        ],
      });
    }
    default:
      return undefined;
  }
}

const collateralOf = ({ collateralParams }: MidnightMarket, index: bigint, names: Names) => {
  const token = collateralParams[Number(index)]?.token;
  return token === undefined
    ? { name: `**UNKNOWN COLLATERAL** ${index}` }
    : { token, name: names.address(token) };
};

type CollateralTransfers = readonly { readonly collateralIndex: bigint; readonly assets: bigint }[];

const supplyCollaterals = (
  { names, target: spender }: CallContext,
  { market, supplies }: { readonly market: MidnightMarket; readonly supplies: CollateralTransfers },
): Effects =>
  mergeEffects(
    ...supplies.map(({ collateralIndex, assets }) => {
      const { token, name } = collateralOf(market, collateralIndex, names);
      return {
        pulls: [{ token, spender, amount: assets }],
        tokens: [`The account pays exactly ${formatAmount(assets, name)}.`],
        position: [
          `Collateral on ${names.midnightMarket(market)}: plus exactly ${formatAmount(assets, name)}.`,
        ],
      };
    }),
  );

/** What an offer lets takers do, in the maker's words. */
function offerEffects(names: Names, offer: IOffer, label: string): Effects {
  const struct = OfferUtils.toStruct({ offer });
  const { market, buy, maker, start, expiry, tick, group, reduceOnly, maxUnits, maxAssets } =
    struct;
  const name = names.address(maker);
  const loan = names.address(market.loanToken);
  const cap =
    maxAssets > 0n
      ? `at most ${formatAmount(maxAssets, loan)}`
      : `the price of at most ${formatNumber(maxUnits)} units of ${names.midnightMarket(market)}, in ${loan}`;
  let position = buy
    ? 'its debt decreases, then its credit increases'
    : 'its credit decreases, then its debt increases';
  if (reduceOnly) {
    position = buy
      ? 'its debt decreases, and it gains no credit'
      : 'its credit decreases, and it takes no debt';
  }
  const isCallback = !isAddressEqual(offer.callback, zeroAddress);
  return {
    tokens: [
      buy
        ? `${label}: when takers fill it, ${name} pays ${cap}${isCallback ? `, funded by its callback ${names.address(offer.callback)}` : ''}.`
        : `${label}: when takers fill it, ${names.address(struct.receiverIfMakerIsSeller)} receives ${cap}.`,
    ],
    position: [
      `${label}: when takers fill it, on ${names.midnightMarket(market)}, ${name} ${buy ? 'buys' : 'sells'} units: ${position}. The amount depends on the fills.`,
    ],
    limits: [
      `${label}: tick ${formatTick(tick)}, from ${formatTime(start)} to ${formatTime(expiry)}, group \`${group}\`.`,
    ],
  };
}

const rootKey = ({
  ratifier,
  maker,
  root,
}: {
  readonly ratifier: Address;
  readonly maker: Address;
  readonly root: Hex;
}) => `root:${ratifier}:${maker}:${root}`.toLowerCase();

export const publicationEffects = (
  { names, chainId }: Pick<CallContext, 'names' | 'chainId'>,
  payload: Hex,
): Effects => {
  const items = decodePayload(payload);
  return items
    ? mergeEffects(
        ...items.map(({ offer, ratifierData }, index) => {
          const label = `Offer ${index + 1}`;
          const proof = decodeRatifierData(chainId, { offer, data: ratifierData });
          const root = proof?.decoded.root;
          return {
            ...offerEffects(names, offer, label),
            published: [
              {
                label,
                root,
                grantKey:
                  proof && root && rootKey({ ratifier: proof.ratifier, maker: offer.maker, root }),
              },
            ],
          };
        }),
      )
    : { position: ['**OFFERS NOT DECODED**: the publication is shown under the arguments.'] };
};

const rootGrant = (
  names: Names,
  {
    ratifier,
    maker,
    root,
    granted,
  }: { ratifier: Address; maker: Address; root: Hex; granted: boolean },
): Grant => ({
  type: 'standing',
  key: rootKey({ ratifier, maker, root }),
  text: `Takers ${granted ? 'may fill every offer' : 'may no longer fill the offers'} of ${names.address(maker)} under root \`${root}\`, as checked by ${names.address(ratifier)}`,
  granted,
});

/** Sets what counts as already filled in a group of offers: all of it, to cancel them. */
const consumeGroup = (
  names: Names,
  {
    group,
    amount,
    owner,
  }: { readonly group: Hex; readonly amount: bigint; readonly owner: Address },
): Grant => {
  const offers = `the offers of ${names.address(owner)} in group \`${group}\``;
  return {
    type: 'standing',
    key: `group:${owner}:${group}`.toLowerCase(),
    text:
      amount === maxUint128
        ? `Takers may no longer fill ${offers}`
        : `Takers may fill ${offers} only above ${formatNumber(amount)} already consumed`,
    granted: amount !== maxUint128,
  };
};

type Fills = readonly {
  readonly offer: IOffer;
  readonly units: bigint;
}[];

/** The offers a take may fill. An offer that can't be filled is skipped, so none is certain. */
const fillLimits = (names: Names, fills: Fills) =>
  fills.map(
    ({ offer, units }, index) =>
      `Fill ${index + 1}: at most ${formatNumber(units)} units of the ${offer.buy ? 'buy' : 'sell'} offer of ${names.address(offer.maker)} at tick ${formatTick(BigInt(offer.tick))}, before Midnight's settlement fee.`,
  );

/** The bundles check this fee before each fill, so a call without fills has no such limit. */
const continuousFeeLimit = (fee: bigint, fills: Fills) =>
  fills.length > 0
    ? [`The market's continuous fee must be at most ${formatNumber(fee)} (WAD per second).`]
    : [];

function midnightBundlesEffects(
  call: DecodeFunctionDataReturnType<typeof midnightBundlesV2Abi>,
  context: CallContext,
): Effects | undefined {
  const { names, sender, target: spender } = context;
  switch (call.functionName) {
    case 'midnightBundlesV2CancelAndMake': {
      const [
        blueMarket,
        parked,
        ,
        market,
        supplies,
        ratifier,
        root,
        ,
        ,
        ,
        ,
        ,
        ,
        groups,
        payload,
        deadline,
        wrapped,
      ] = call.args;
      const loan = names.address(blueMarket.loanToken);
      return mergeEffects(
        { tokens: wrapsNative(context, names.address(wrapped)) },
        {
          grants: groups.map(({ group }) =>
            consumeGroup(names, { group, amount: maxUint128, owner: sender }),
          ),
          limits: groups
            .filter(({ maxConsumed }) => maxConsumed !== maxUint128)
            .map(
              ({ group, maxConsumed }) =>
                `Group \`${group}\` must have at most ${formatNumber(maxConsumed)} consumed before it is cancelled.`,
            ),
        },
        supplyCollaterals(context, { market, supplies }),
        parked > 0n
          ? {
              pulls: [{ token: blueMarket.loanToken, spender, amount: parked }],
              tokens: [`The account pays exactly ${formatAmount(parked, loan)}.`],
              position: [
                `Supply of the account's Blue buy callback on ${names.blueMarket(blueMarket)}: plus exactly ${formatAmount(parked, loan)}, to fund its offers.`,
              ],
            }
          : {},
        root === zeroHash
          ? {}
          : {
              grants: [
                {
                  type: 'operator',
                  contract: 'Midnight',
                  owner: sender,
                  operator: ratifier,
                  granted: true,
                },
                rootGrant(names, { ratifier, maker: sender, root, granted: true }),
              ],
            },
        root === zeroHash && payload === '0x' ? {} : publicationEffects(context, payload),
        { limits: [deadlineLimit(deadline)] },
      );
    }
    case 'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral':
    case 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral': {
      const byUnits =
        call.functionName === 'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral';
      const [
        market,
        target,
        bound,
        reduceOnly,
        repayEnabled,
        fills,
        withdrawals,
        receiver,
        pct,
        recipient,
        maxFee,
        deadline,
        wrapped,
      ] = call.args;
      const name = names.midnightMarket(market);
      const loan = names.address(market.loanToken);
      const paid = byUnits ? bound : target;
      const bought = byUnits
        ? `exactly ${formatNumber(target)}`
        : `at least ${formatNumber(bound)}`;
      let debt = `Debt on ${name} falls, then credit rises, by ${bought} units in total.`;
      if (byUnits && target === maxUint256) {
        debt = `Debt on ${name}: minus all of it.`;
      } else if (reduceOnly) {
        debt = `Debt on ${name}: minus ${bought} units.`;
      }
      return mergeEffects(
        { tokens: wrapsNative(context, names.address(wrapped)) },
        {
          pulls: [{ token: market.loanToken, spender, amount: paid }],
          tokens: [
            byUnits
              ? `The account pays at most ${formatAmount(paid, loan)}; what isn't used comes back in the same call.`
              : `The account pays exactly ${formatAmount(paid, loan)}.`,
            ...referralFee(
              {
                pct,
                recipient,
                of: byUnits ? 'the purchase and the fee together' : 'the assets paid',
              },
              names,
            ),
          ],
          position: [
            debt,
            ...(repayEnabled
              ? [
                  fills.length > 0
                    ? "What the offers don't fill is repaid directly, one for one."
                    : 'All of it is repaid directly, one for one, without any offer.',
                ]
              : []),
          ],
          limits: [
            ...fillLimits(names, fills),
            ...(reduceOnly && fills.length > 0 ? ['The offers may only reduce the debt.'] : []),
          ],
        },
        ...withdrawals.map(({ collateralIndex, assets }) => {
          const { name: token } = collateralOf(market, collateralIndex, names);
          const amount = amountOr(assets, { token, everything: `all of the account's ${token}` });
          return {
            tokens: [`${capitalize(names.address(receiver))} receives ${amount}.`],
            position: [`Collateral on ${name}: minus ${amount}.`],
          };
        }),
        { limits: [...continuousFeeLimit(maxFee, fills), deadlineLimit(deadline)] },
      );
    }
    case 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget': {
      const [
        market,
        assets,
        maxUnits,
        reduceOnly,
        receiver,
        supplies,
        fills,
        pct,
        recipient,
        deadline,
        wrapped,
      ] = call.args;
      const name = names.midnightMarket(market);
      return mergeEffects(
        { tokens: wrapsNative(context, names.address(wrapped)) },
        supplyCollaterals(context, { market, supplies }),
        {
          tokens: [
            `${capitalize(names.address(receiver))} receives exactly ${formatAmount(assets, names.address(market.loanToken))}.`,
            ...referralFee({ pct, recipient, of: 'the sale and the fee together' }, names),
          ],
          position: [
            reduceOnly
              ? `Credit on ${name}: minus at most ${formatNumber(maxUnits)} units.`
              : `Credit on ${name} falls, then debt rises, by at most ${formatNumber(maxUnits)} units in total.`,
          ],
          limits: [
            ...fillLimits(names, fills),
            ...(reduceOnly && fills.length > 0 ? ['The offers may only reduce the credit.'] : []),
            deadlineLimit(deadline),
          ],
        },
      );
    }
    default:
      return undefined;
  }
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function midnightEffects(
  call: DecodeFunctionDataReturnType<typeof midnightAbi>,
  context: CallContext,
): Effects | undefined {
  const { names, target: spender } = context;
  switch (call.functionName) {
    case 'setIsAuthorized': {
      const [operator, granted, owner] = call.args;
      return { grants: [{ type: 'operator', contract: 'Midnight', owner, operator, granted }] };
    }
    case 'setConsumed': {
      const [group, amount, owner] = call.args;
      return { grants: [consumeGroup(names, { group, amount, owner })] };
    }
    case 'supplyCollateral': {
      const [market, index, assets, owner] = call.args;
      const { token, name } = collateralOf(market, index, names);
      return {
        pulls: [{ token, spender, amount: assets }],
        tokens: [`The account pays exactly ${formatAmount(assets, name)}.`],
        position: [
          `Collateral of ${names.address(owner)} on ${names.midnightMarket(market)}: plus exactly ${formatAmount(assets, name)}.`,
        ],
      };
    }
    case 'withdrawCollateral': {
      const [market, index, assets, owner, receiver] = call.args;
      const { name } = collateralOf(market, index, names);
      return {
        tokens: [
          `${capitalize(names.address(receiver))} receives exactly ${formatAmount(assets, name)}.`,
        ],
        position: [
          `Collateral of ${names.address(owner)} on ${names.midnightMarket(market)}: minus exactly ${formatAmount(assets, name)}.`,
        ],
      };
    }
    case 'withdraw': {
      const [market, units, owner, receiver] = call.args;
      return {
        tokens: [
          `${capitalize(names.address(receiver))} receives exactly ${formatAmount(units, names.address(market.loanToken))}.`,
        ],
        position: [
          `Credit of ${names.address(owner)} on ${names.midnightMarket(market)}: minus exactly ${formatNumber(units)} units.`,
        ],
      };
    }
    default:
      return undefined;
  }
}

function rollingEffects(
  call: DecodeFunctionDataReturnType<typeof midnightBlueFallbackRollingAbi>,
  { names }: CallContext,
): Effects | undefined {
  switch (call.functionName) {
    case 'setConfig': {
      const [
        user,
        midnightId,
        blueId,
        start,
        end,
        incentiveAtStart,
        incentiveAtEnd,
        minimum,
        enabled,
      ] = call.args;
      return {
        grants: [
          {
            type: 'standing',
            key: `rolling:${call.args.slice(0, 8).join()}`,
            text: `Anyone ${enabled ? 'may' : 'may no longer'} roll the debt of ${names.address(user)} from Midnight market \`${midnightId}\` to Blue market \`${blueId}\`, from ${formatTime(start)} to ${formatTime(end)}, for an incentive from ${formatWad(incentiveAtStart)} to ${formatWad(incentiveAtEnd)} added to that debt, ${
              minimum === maxUint256
                ? 'only the whole debt at once'
                : `at least ${formatNumber(minimum)} base units at a time or the whole debt at once`
            }`,
            granted: enabled,
          },
        ],
      };
    }
    case 'roll': {
      const [from, to, user, start, end, , incentiveAtEnd, , assets] = call.args;
      const loan = names.address(to.loanToken);
      const owner = names.address(user);
      const incentive = MathLib.mulDivDown(assets, incentiveAtEnd, WAD);
      return {
        tokens: [
          `The account receives at most ${formatAmount(incentive, loan)} as the rolling incentive, which grows with time.`,
        ],
        position: [
          `Debt of ${owner} on ${names.midnightMarket(from)}: minus exactly ${formatNumber(assets)} units.`,
          `Debt of ${owner} on ${names.blueMarket(to)}: plus at least ${formatAmount(assets, loan)}, and the incentive.`,
          `Collateral of ${owner}: the same share of it moves between the two markets; the amount depends on its position onchain.`,
        ],
        limits: [
          `The roll only runs from ${formatTime(start)} to ${formatTime(end)}, and only if ${owner} set this exact configuration.`,
        ],
      };
    }
    default:
      return undefined;
  }
}

function blueEffects(
  call: DecodeFunctionDataReturnType<typeof blueAbi>,
  { names, sender }: CallContext,
): Effects | undefined {
  switch (call.functionName) {
    case 'setAuthorization': {
      const [operator, granted] = call.args;
      return {
        grants: [{ type: 'operator', contract: 'Morpho Blue', owner: sender, operator, granted }],
      };
    }
    case 'withdraw': {
      const [params, assets, shares, owner, receiver] = call.args;
      const token = names.address(params.loanToken);
      return {
        tokens: [
          `${capitalize(names.address(receiver))} receives ${
            shares > 0n
              ? `an unknown amount of ${token}, with no minimum: it depends on the share price onchain`
              : `exactly ${formatAmount(assets, token)}`
          }.`,
        ],
        position: [
          `Supply of ${names.address(owner)} on ${names.blueMarket(params)}: minus exactly ${
            shares > 0n ? `${formatNumber(shares)} supply shares` : formatAmount(assets, token)
          }.`,
        ],
      };
    }
    default:
      return undefined;
  }
}

function vaultV2Effects(
  call: DecodeFunctionDataReturnType<typeof vaultV2Abi>,
  { names, target }: CallContext,
): Effects | undefined {
  const vault = names.address(target);
  switch (call.functionName) {
    case 'forceDeallocate': {
      const [adapter, , assets, owner] = call.args;
      return {
        tokens: ['The force-deallocation moves assets inside the vault only.'],
        position: [
          `Vault ${vault} takes back exactly ${formatNumber(assets)} base units of its asset from adapter ${names.address(adapter)}.`,
          `Shares of vault ${vault} held by ${names.address(owner)}: minus an unknown number, the force-deallocation penalty set onchain.`,
        ],
      };
    }
    case 'redeem': {
      const [shares, receiver, owner] = call.args;
      return {
        tokens: [
          `${capitalize(names.address(receiver))} receives an unknown amount of ${assetOf(target, names)}, with no minimum: it depends on the share price onchain.`,
        ],
        position: [
          `Shares of vault ${vault} held by ${names.address(owner)}: minus exactly ${formatNumber(shares)}.`,
        ],
      };
    }
    case 'deallocate': {
      const [adapter, , assets] = call.args;
      return {
        tokens: ['The deallocation moves assets inside the vault only.'],
        position: [
          `Vault ${vault} takes back exactly ${formatNumber(assets)} base units of its asset from adapter ${names.address(adapter)}.`,
        ],
      };
    }
    default:
      return undefined;
  }
}

const adapterFillAmount = (units: bigint, maxUnfilledUnits: bigint) =>
  maxUnfilledUnits === 0n
    ? `exactly ${formatNumber(units)} units`
    : `up to ${formatNumber(units)} units`;

const adapterFillShortfall = (maxUnfilledUnits: bigint) =>
  maxUnfilledUnits === 0n
    ? []
    : [`Up to ${formatNumber(maxUnfilledUnits)} units of the target may remain unfilled.`];

function adapterBundlesEffects(
  call: DecodeFunctionDataReturnType<typeof midnightAdapterBundlesV1Abi>,
  { names }: CallContext,
): Effects | undefined {
  switch (call.functionName) {
    case 'midnightAdapterBundlesV1BuyWithUnitsTarget': {
      const [adapter, market, units, maxUnfilledUnits, maxBuyerPrice, fills, , maxFee, deadline] =
        call.args;
      return {
        tokens: [
          `The vault behind adapter ${names.address(adapter)} pays an average price of at most ${formatUnits(maxBuyerPrice, 18)} base units of ${names.address(market.loanToken)} per unit filled. The account pays and receives nothing.`,
        ],
        position: [
          `Credit of adapter ${names.address(adapter)} on ${names.midnightMarket(market)}: plus ${adapterFillAmount(units, maxUnfilledUnits)}.`,
        ],
        limits: [
          ...adapterFillShortfall(maxUnfilledUnits),
          ...fillLimits(names, fills),
          ...continuousFeeLimit(maxFee, fills),
          deadlineLimit(deadline),
        ],
      };
    }
    case 'midnightAdapterBundlesV1SellWithUnitsTarget': {
      const [adapter, market, units, maxUnfilledUnits, minSellerPrice, fills, deadline] = call.args;
      const creditSold =
        units === maxUint256
          ? `${maxUnfilledUnits === 0n ? '' : 'up to '}all of it`
          : adapterFillAmount(units, maxUnfilledUnits);
      return {
        tokens: [
          `The vault behind adapter ${names.address(adapter)} receives an average price of at least ${formatUnits(minSellerPrice, 18)} base units of ${names.address(market.loanToken)} per unit filled. The account pays and receives nothing.`,
        ],
        position: [
          `Credit of adapter ${names.address(adapter)} on ${names.midnightMarket(market)}: minus ${creditSold}.`,
        ],
        limits: [
          ...adapterFillShortfall(maxUnfilledUnits),
          ...fillLimits(names, fills),
          deadlineLimit(deadline),
        ],
      };
    }
    default:
      return undefined;
  }
}

/** A contract the SDK calls: the ABI that reads its calls and what each of them asks for. */
interface Contract {
  readonly abi: Abi;
  /** The registry entry its calls must target, unless anyone can deploy one. */
  readonly label?: AddressLabel;
  readonly effectsOf: (data: Hex, context: CallContext) => Effects | undefined;
}

const contract = <const abi extends Abi>({
  abi,
  label,
  effects,
}: {
  readonly abi: abi;
  readonly label?: AddressLabel;
  readonly effects: (
    call: DecodeFunctionDataReturnType<abi>,
    context: CallContext,
  ) => Effects | undefined;
}): Contract => ({
  abi,
  label,
  effectsOf: (data, context) =>
    effects(decodeFunctionData({ abi, data }) as DecodeFunctionDataReturnType<abi>, context),
});

export const contracts: readonly Contract[] = [
  contract({ abi: blueAbi, label: 'blue', effects: blueEffects }),
  contract({
    abi: blueBundlesV1Abi,
    label: 'bundles.blueBundlesV1',
    effects: blueBundlesEffects,
  }),
  contract({
    abi: zeroExLeverageBundlesV1Abi,
    label: 'bundles.zeroExLeverageBundlesV1',
    effects: leverageEffects,
  }),
  contract({
    abi: vaultBundlesV1Abi,
    label: 'bundles.vaultBundlesV1',
    effects: vaultBundlesEffects,
  }),
  contract({
    abi: vaultExitBundlesV1Abi,
    label: 'bundles.vaultExitBundlesV1',
    effects: vaultExitEffects,
  }),
  contract({
    abi: midnightBundlesV2Abi,
    label: 'midnightBundlesV2',
    effects: midnightBundlesEffects,
  }),
  contract({
    abi: midnightBlueFallbackRollingAbi,
    label: 'blueFallbackRolling',
    effects: rollingEffects,
  }),
  contract({
    abi: midnightAdapterBundlesV1Abi,
    label: 'bundles.midnightAdapterBundlesV1',
    effects: adapterBundlesEffects,
  }),
  contract({
    abi: midnightAdapterRateRatifierV1Abi,
    label: 'midnightAdapterRateRatifierV1',
    effects: (call, { names, target }) => {
      if (call.functionName !== 'setIsRootRatified') {
        return undefined;
      }
      const [maker, root, granted] = call.args;
      return { grants: [rootGrant(names, { ratifier: target, maker, root, granted })] };
    },
  }),
  contract({ abi: midnightAbi, label: 'midnight', effects: midnightEffects }),
  contract({
    abi: midnightAdapterAbi,
    effects: (call, { names, target }) => {
      if (call.functionName !== 'setConsumed') {
        return undefined;
      }
      const [group, amount] = call.args;
      return { grants: [consumeGroup(names, { group, amount, owner: target })] };
    },
  }),
  contract({
    abi: erc20Abi,
    effects: (call, { names, target }) => {
      if (call.functionName !== 'approve') {
        return undefined;
      }
      const [spender, amount] = call.args;
      const tokenName = names.address(target);
      return { grants: [{ type: 'allowance', token: target, tokenName, spender, amount }] };
    },
  }),
  // After ERC-20, whose `approve` a vault shares.
  contract({ abi: vaultV2Abi, effects: vaultV2Effects }),
];
