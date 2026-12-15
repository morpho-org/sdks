import {
  addressesRegistry,
  ChainId,
  getChainAddress,
  registerCustomAddresses,
} from '@morpho-org/blue-sdk';
import {
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
} from '@morpho-org/morpho-sdk/abis';
import { type Address, encodeFunctionData, type Hex, zeroAddress, zeroHash } from 'viem';

/** Test adapter: the ZeroExLeverageBundlesV1 the registry ships on Base, which the unit tests target. */
export const TEST_ZERO_EX_LEVERAGE_BUNDLE: Address = getChainAddress(
  ChainId.BaseMainnet,
  'bundles.zeroExLeverageBundlesV1',
);

/** Test adapter: registers `bundle` as `chainId`'s ZeroExLeverageBundlesV1. */
export const registerTestZeroExLeverageBundle = (
  chainId: number,
  bundle: Address = TEST_ZERO_EX_LEVERAGE_BUNDLE,
) => {
  registerCustomAddresses({
    addresses: {
      [chainId]: {
        bundles: {
          ...addressesRegistry[chainId]?.bundles,
          zeroExLeverageBundlesV1: bundle,
        },
      },
    },
  });
};

/** Test adapter: the oracle of the market every test leverage call names; tests answer its `price()`. */
export const TEST_LEVER_ORACLE: Address = '0x00000000000000000000000000000000000000AC';

/** Test adapter: an oracle price at which the default test Lever's worst price equals the oracle price. */
export const TEST_LEVER_ORACLE_PRICE = 10n ** 36n;

const MARKET_PARAMS = {
  loanToken: zeroAddress,
  collateralToken: zeroAddress,
  oracle: TEST_LEVER_ORACLE,
  irm: zeroAddress,
  lltv: 0n,
} as const;

/**
 * Test adapter: ZeroExLeverageBundlesV1 Lever calldata carrying `swapData`, signing `loanAssets + maxBorrowAssets -
 * penaltyAssets` as the swap input cap for `minCollateralToBuy` (by default 1 for 1) on a market priced by `oracle`.
 */
export const encodeZeroExLever = ({
  swapData,
  oracle = TEST_LEVER_ORACLE,
  loanAssets = 0n,
  minCollateralToBuy = 1n,
  maxBorrowAssets = 1n,
  penaltyAssets = 0n,
  wrappedNative = zeroAddress,
}: {
  readonly swapData: Hex;
  readonly oracle?: Address;
  readonly loanAssets?: bigint;
  readonly minCollateralToBuy?: bigint;
  readonly maxBorrowAssets?: bigint;
  readonly penaltyAssets?: bigint;
  readonly wrappedNative?: Address;
}): Hex =>
  encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName: 'zeroExLeverageBundlesV1Lever',
    args: [
      { ...MARKET_PARAMS, oracle },
      1n,
      loanAssets,
      minCollateralToBuy,
      maxBorrowAssets,
      swapData,
      1n,
      [],
      penaltyAssets,
      1n,
      wrappedNative,
    ],
  });

/** Test adapter: Settler `execute` calldata paying `recipient` (the test bundle by default), with no actions. */
export const encodeZeroExSettlerExecute = (
  recipient: Address = TEST_ZERO_EX_LEVERAGE_BUNDLE,
): Hex =>
  encodeFunctionData({
    abi: zeroExSettlerAbi,
    functionName: 'execute',
    args: [{ recipient, buyToken: zeroAddress, minAmountOut: 1n }, [], zeroHash],
  });

/**
 * Test adapter: AllowanceHolder `exec` calldata approving `operator` and calling `target` (`operator` by default)
 * with `settlerData` (empty by default, which does not decode as Settler `execute`).
 */
export const encodeZeroExExec = (
  operator: Address,
  {
    target = operator,
    settlerData = '0x',
  }: { readonly target?: Address; readonly settlerData?: Hex } = {},
): Hex =>
  encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: 'exec',
    args: [operator, zeroAddress, 1n, target, settlerData],
  });

/**
 * Test adapter: ZeroExLeverageBundlesV1 Delever or Close calldata carrying `swapData`, selling at most
 * `maxCollateral` for at least `minLoan` (by default 1 for 1) on a market priced by `oracle`.
 */
export const encodeZeroExLeverageExit = ({
  entry,
  swapData,
  oracle = TEST_LEVER_ORACLE,
  maxCollateral = 1n,
  minLoan = 1n,
}: {
  readonly entry: 'delever' | 'close';
  readonly swapData: Hex;
  readonly oracle?: Address;
  readonly maxCollateral?: bigint;
  readonly minLoan?: bigint;
}): Hex =>
  entry === 'delever'
    ? encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: 'zeroExLeverageBundlesV1Delever',
        args: [{ ...MARKET_PARAMS, oracle }, maxCollateral, minLoan, swapData, 1n, 1n],
      })
    : encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: 'zeroExLeverageBundlesV1Close',
        args: [{ ...MARKET_PARAMS, oracle }, maxCollateral, minLoan, swapData, 1n],
      });

/** Test adapter: ZeroExLeverageBundlesV1 entry point calldata carrying `swapData`. */
export const encodeZeroExLeverageCall = (
  entry: 'lever' | 'delever' | 'close',
  swapData: Hex,
): Hex =>
  entry === 'lever'
    ? encodeZeroExLever({ swapData })
    : encodeZeroExLeverageExit({ entry, swapData });
