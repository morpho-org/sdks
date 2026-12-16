import {
  type InputMarketParams,
  MarketUtils as BlueMarketUtils,
  MathLib,
} from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { blueFallbackRollingAbi, type MarketInput } from '@morpho-org/midnight-sdk';
import { deepFreeze, getChainAddress, getChainAddresses } from '@morpho-org/morpho-ts';
import { type Address, encodeFunctionData, type Hex, isAddressEqual, maxUint256 } from 'viem';

import { encodeMidnightCalldata } from '../../helpers/encodeMidnightCalldata.js';
import { addTransactionMetadata } from '../../helpers/index.js';
import {
  parseMidnightAddress,
  parseMidnightMarket,
  parseMidnightOwner,
  parseMidnightPositiveAmount,
} from '../../helpers/parseMidnight.js';
import { validateMidnightBytes32 } from '../../helpers/validateMidnightPublication.js';
import {
  type BlueAuthorizationAction,
  type BlueFallbackRollingConfig,
  InvalidBigIntInputError,
  InvalidBlueFallbackRollingConfigError,
  type Metadata,
  type MidnightBlueFallbackRollingRollAction,
  type MidnightBlueFallbackRollingSetConfigAction,
  MidnightRollBlueMarketMismatchError,
  type Transaction,
} from '../../types/index.js';
import { snapshotMidnightMetadata } from './parse.js';

/**
 * Returns the Morpho Blue market a Midnight position rolls into: the Midnight loan token, the collateral token,
 * oracle and LLTV of the rolled collateral, and the chain's Adaptive Curve IRM.
 *
 * Only this helper picks the Adaptive Curve IRM: `BlueFallbackRolling` checks the loan and collateral tokens, and
 * `midnightBlueFallbackRollingRoll` also checks the oracle and LLTV but accepts any IRM. The borrower's registered
 * configuration, which names the Blue market id, is what binds a roll to one market.
 *
 * @param params.chainId - Chain id used to resolve the Adaptive Curve IRM.
 * @param params.market - Midnight market the position is rolled from.
 * @param params.collateralIndex - Index of the rolled collateral in `market.collateralParams`.
 * @returns The Blue market params.
 * @throws {MidnightRollBlueMarketMismatchError} when `collateralIndex` is not configured on the market.
 * @throws {ChainIdMismatchError} when the market targets another chain.
 * @throws {MidnightMarketAddressMismatchError} when the market targets another Midnight deployment.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no Adaptive Curve IRM.
 * @example
 * ```ts
 * import { getMidnightRollBlueMarketParams } from "@morpho-org/morpho-sdk";
 * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const marketData: Market;
 * const blueMarketParams = getMidnightRollBlueMarketParams({
 *   chainId: 8453,
 *   market: marketData.params,
 *   collateralIndex: 0n,
 * });
 * ```
 */
export const getMidnightRollBlueMarketParams = (params: {
  readonly chainId: number;
  readonly market: MarketInput;
  readonly collateralIndex: bigint;
}): InputMarketParams => {
  const market = parseMidnightMarket(params.market, params.chainId);
  const collateral =
    params.collateralIndex < 0n
      ? undefined
      : market.struct.collateralParams[Number(params.collateralIndex)];
  if (collateral === undefined) {
    throw new MidnightRollBlueMarketMismatchError({
      midnightMarket: market.id,
      blueMarket: null,
    });
  }
  return deepFreeze({
    loanToken: market.struct.loanToken,
    collateralToken: collateral.token,
    oracle: collateral.oracle,
    irm: getChainAddress(params.chainId, 'adaptiveCurveIrm'),
    lltv: collateral.lltv,
  });
};

const CONFIG_FIELDS = [
  'start',
  'end',
  'incentiveAtStart',
  'incentiveAtEnd',
  'minRollableAssets',
] as const;

/**
 * Checks a configuration against the uint256 range and `setConfig`'s own reverts: `start < end`,
 * `incentiveAtEnd <= WAD` and a non-decreasing incentive.
 * @internal
 */
const validateBlueFallbackRollingConfig = (config: BlueFallbackRollingConfig): void => {
  for (const field of CONFIG_FIELDS) {
    const value = config[field];
    if (value < 0n || value > maxUint256) {
      throw new InvalidBlueFallbackRollingConfigError({
        field,
        value,
        limit: value < 0n ? 0n : maxUint256,
        instruction: 'Pass a uint256 value.',
      });
    }
  }
  if (config.end <= config.start) {
    throw new InvalidBlueFallbackRollingConfigError({
      field: 'end',
      value: config.end,
      limit: config.start,
      instruction: 'Set end strictly after start.',
    });
  }
  if (config.incentiveAtEnd > MathLib.WAD) {
    throw new InvalidBlueFallbackRollingConfigError({
      field: 'incentiveAtEnd',
      value: config.incentiveAtEnd,
      limit: MathLib.WAD,
      instruction: 'Cap the caller incentive at 100% (WAD).',
    });
  }
  if (config.incentiveAtStart > config.incentiveAtEnd) {
    throw new InvalidBlueFallbackRollingConfigError({
      field: 'incentiveAtStart',
      value: config.incentiveAtStart,
      limit: config.incentiveAtEnd,
      instruction: 'Use an incentive that does not decrease over the window.',
    });
  }
};

/** Checks every field is a bigint, then copies and validates a caller configuration so encoding reads one frozen snapshot. @internal */
const parseBlueFallbackRollingConfig = (
  config: BlueFallbackRollingConfig,
): BlueFallbackRollingConfig => {
  if (typeof config !== 'object' || config === null) {
    throw new InvalidBigIntInputError('config', config);
  }
  for (const field of CONFIG_FIELDS) {
    if (typeof config[field] !== 'bigint') {
      throw new InvalidBigIntInputError(`config.${field}`, config[field]);
    }
  }
  const snapshot = deepFreeze({
    start: config.start,
    end: config.end,
    incentiveAtStart: config.incentiveAtStart,
    incentiveAtEnd: config.incentiveAtEnd,
    minRollableAssets: config.minRollableAssets,
  });
  validateBlueFallbackRollingConfig(snapshot);
  return snapshot;
};

/** Parameters for {@link midnightBlueFallbackRollingSetConfig}. */
export interface MidnightBlueFallbackRollingSetConfigParams {
  readonly chainId: number;
  /** Borrower whose configuration changes. The borrower, or an operator it authorized on Midnight, must send it. */
  readonly user: Address;
  /** Midnight market id the debt is rolled from. */
  readonly midnightMarket: Hex;
  /** Morpho Blue market id the debt is rolled into. */
  readonly blueMarket: Hex;
  readonly config: BlueFallbackRollingConfig;
  /** `true` registers the configuration, `false` removes it. */
  readonly enabled: boolean;
  readonly metadata?: Metadata;
}

/**
 * Encodes `BlueFallbackRolling.setConfig`, which registers (`enabled = true`) or removes (`enabled = false`) one
 * rolling configuration for `user` on the chain's registered `BlueFallbackRolling`.
 *
 * Once registered, anyone may call `roll` for `user` with the same values while the window is open, provided
 * `user` authorized `BlueFallbackRolling` on Midnight and on Morpho Blue. This builder reads no state and does not
 * check that the Blue market matches the Midnight market or that the position can be rolled.
 *
 * @param params.chainId - Chain id used to resolve `BlueFallbackRolling`.
 * @param params.user - Borrower whose configuration changes.
 * @param params.midnightMarket - Midnight market id (bytes32).
 * @param params.blueMarket - Morpho Blue market id (bytes32).
 * @param params.config - Window, incentive ramp and minimum roll size.
 * @param params.enabled - Whether the configuration is registered or removed.
 * @param params.metadata - Optional analytics metadata appended to calldata.
 * @returns A deep-frozen `Transaction<MidnightBlueFallbackRollingSetConfigAction>` targeting `BlueFallbackRolling`.
 * @throws {MidnightCalldataEncodingError} when `user` is malformed or an input cannot be ABI-encoded.
 * @throws {MidnightZeroOnBehalfError} when `user` is the zero address.
 * @throws {InvalidMidnightHexInputError} when a market id is not 32-byte hex.
 * @throws {InvalidBlueFallbackRollingConfigError} when the configuration would revert in `setConfig`.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no `blueFallbackRolling` deployment.
 * @example
 * ```ts
 * import { midnightBlueFallbackRollingSetConfig } from "@morpho-org/morpho-sdk";
 * import { maxUint256, type Address, type Hex } from "viem";
 *
 * declare const user: Address;
 * declare const midnightMarket: Hex;
 * declare const blueMarket: Hex;
 * const tx = midnightBlueFallbackRollingSetConfig({
 *   chainId: 8453,
 *   user,
 *   midnightMarket,
 *   blueMarket,
 *   config: {
 *     start: 1_800_000_000n,
 *     end: 1_800_000_900n,
 *     incentiveAtStart: 0n,
 *     incentiveAtEnd: 0n,
 *     minRollableAssets: maxUint256,
 *   },
 *   enabled: true,
 * });
 * ```
 */
export const midnightBlueFallbackRollingSetConfig = (
  params: MidnightBlueFallbackRollingSetConfigParams,
): Readonly<Transaction<MidnightBlueFallbackRollingSetConfigAction>> => {
  const user = parseMidnightOwner(parseMidnightAddress('user', params.user));
  // Validation only; rejects ids that are not 32-byte hex.
  validateMidnightBytes32('midnightMarket', params.midnightMarket);
  // Validation only; rejects ids that are not 32-byte hex.
  validateMidnightBytes32('blueMarket', params.blueMarket);
  const config = parseBlueFallbackRollingConfig(params.config);
  const metadata = snapshotMidnightMetadata(params.metadata);

  let tx = {
    to: getChainAddress(params.chainId, 'blueFallbackRolling'),
    value: 0n,
    data: encodeMidnightCalldata({
      abi: blueFallbackRollingAbi,
      functionName: 'setConfig',
      args: [
        user,
        params.midnightMarket,
        params.blueMarket,
        config.start,
        config.end,
        config.incentiveAtStart,
        config.incentiveAtEnd,
        config.minRollableAssets,
        params.enabled,
      ],
    }),
  };
  if (metadata) {
    tx = addTransactionMetadata(tx, metadata);
  }
  return deepFreeze({
    ...tx,
    action: {
      type: 'midnightBlueFallbackRollingSetConfig',
      args: {
        user,
        midnightMarket: params.midnightMarket,
        blueMarket: params.blueMarket,
        config,
        enabled: params.enabled,
      },
    },
  });
};

/** Copies caller Blue market params so encoding reads one frozen snapshot. @internal */
const snapshotBlueMarketParams = (params: InputMarketParams): InputMarketParams => {
  const snapshot = deepFreeze({
    loanToken: parseMidnightAddress('blueMarketParams.loanToken', params.loanToken),
    collateralToken: parseMidnightAddress(
      'blueMarketParams.collateralToken',
      params.collateralToken,
    ),
    oracle: parseMidnightAddress('blueMarketParams.oracle', params.oracle),
    irm: parseMidnightAddress('blueMarketParams.irm', params.irm),
    lltv: params.lltv,
  });
  return snapshot;
};

/** Parameters for {@link midnightBlueFallbackRollingRoll}. */
export interface MidnightBlueFallbackRollingRollParams {
  readonly chainId: number;
  /** Midnight market the debt is rolled from. */
  readonly midnightMarket: MarketInput;
  /**
   * Morpho Blue market the debt is rolled into. Its loan token must be the Midnight loan token and its collateral
   * one of the Midnight market's collaterals; `getMidnightRollBlueMarketParams` derives the matching market.
   */
  readonly blueMarketParams: InputMarketParams;
  /** Borrower whose position is rolled. */
  readonly user: Address;
  /** Configuration `user` registered with `setConfig`, repeated exactly. */
  readonly config: BlueFallbackRollingConfig;
  /** Midnight debt to roll. Must be at least `config.minRollableAssets`, or the whole debt. */
  readonly assets: bigint;
  readonly metadata?: Metadata;
}

/**
 * Encodes `BlueFallbackRolling.roll(midnightMarket, blueMarketParams, user, start, end, incentiveAtStart,
 * incentiveAtEnd, minRollableAssets, assets)`, which supplies `user`'s activated Midnight collateral to Morpho Blue
 * (pro rata to `assets`), borrows `assets` plus the caller incentive on Blue for `user`, repays `assets` of Midnight
 * debt, withdraws the collateral from Midnight and pays the incentive to the caller, in one transaction.
 *
 * Anyone may send the transaction while the configuration's window is open. It reverts unless `user` registered
 * `config` for this Midnight and Blue market pair, authorized `BlueFallbackRolling` on Midnight and Blue, has exactly
 * one activated collateral matching the Blue collateral token, is not locked for liquidation, ends healthy on Blue,
 * and Blue can lend the borrow. With `minRollableAssets = maxUint256`, `assets` must equal the Midnight debt when the
 * roll executes. This builder reads no state.
 *
 * @param params.chainId - Chain id used to resolve `BlueFallbackRolling`.
 * @param params.midnightMarket - Midnight market the debt is rolled from.
 * @param params.blueMarketParams - Morpho Blue market the debt is rolled into.
 * @param params.user - Borrower whose position is rolled.
 * @param params.config - Configuration `user` registered with `setConfig`.
 * @param params.assets - Midnight debt to roll, in loan-token base units.
 * @param params.metadata - Optional analytics metadata appended to calldata.
 * @returns A deep-frozen `Transaction<MidnightBlueFallbackRollingRollAction>` targeting `BlueFallbackRolling`.
 * @throws {MidnightCalldataEncodingError} when `user` is malformed or an input cannot be ABI-encoded.
 * @throws {MidnightZeroOnBehalfError} when `user` is the zero address.
 * @throws {NonPositiveInputError} when `assets <= 0n`.
 * @throws {InputExceedsMaxError} when `assets` exceeds `uint128`.
 * @throws {ChainIdMismatchError} when the market targets another chain.
 * @throws {MidnightMarketAddressMismatchError} when the market targets another Midnight deployment.
 * @throws {MidnightRollBlueMarketMismatchError} when the Blue loan token is not the Midnight loan token, or the Blue
 * collateral, oracle and LLTV match none of the Midnight market's collaterals.
 * @throws {InvalidBlueFallbackRollingConfigError} when the configuration could never have been registered.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no `blueFallbackRolling` deployment.
 * @example
 * ```ts
 * import {
 *   getMidnightRollBlueMarketParams,
 *   midnightBlueFallbackRollingRoll,
 *   type BlueFallbackRollingConfig,
 * } from "@morpho-org/morpho-sdk";
 * import type { AccrualPosition, Market } from "@morpho-org/morpho-sdk/midnight/entities";
 * import type { Address } from "viem";
 *
 * declare const marketData: Market;
 * declare const positionData: AccrualPosition;
 * declare const user: Address;
 * declare const config: BlueFallbackRollingConfig;
 * // The single activated collateral is the bitmap's only set bit.
 * const collateralIndex = BigInt(positionData.collateralBitmap.toString(2).length - 1);
 * const tx = midnightBlueFallbackRollingRoll({
 *   chainId: 8453,
 *   midnightMarket: marketData.params,
 *   blueMarketParams: getMidnightRollBlueMarketParams({
 *     chainId: 8453,
 *     market: marketData.params,
 *     collateralIndex,
 *   }),
 *   user,
 *   config,
 *   assets: positionData.debt,
 * });
 * ```
 */
export const midnightBlueFallbackRollingRoll = (
  params: MidnightBlueFallbackRollingRollParams,
): Readonly<Transaction<MidnightBlueFallbackRollingRollAction>> => {
  const user = parseMidnightOwner(parseMidnightAddress('user', params.user));
  const assets = parseMidnightPositiveAmount('assets', params.assets);
  const market = parseMidnightMarket(params.midnightMarket, params.chainId);
  const blueMarketParams = snapshotBlueMarketParams(params.blueMarketParams);
  const collateralIndex = market.struct.collateralParams.findIndex(
    (collateral) =>
      isAddressEqual(collateral.token, blueMarketParams.collateralToken) &&
      isAddressEqual(collateral.oracle, blueMarketParams.oracle) &&
      collateral.lltv === blueMarketParams.lltv,
  );
  const blueMarket = BlueMarketUtils.getMarketId(blueMarketParams);
  if (collateralIndex < 0 || !isAddressEqual(market.struct.loanToken, blueMarketParams.loanToken)) {
    throw new MidnightRollBlueMarketMismatchError({
      midnightMarket: market.id,
      blueMarket,
    });
  }
  const config = parseBlueFallbackRollingConfig(params.config);
  const metadata = snapshotMidnightMetadata(params.metadata);

  let tx = {
    to: getChainAddress(params.chainId, 'blueFallbackRolling'),
    value: 0n,
    data: encodeMidnightCalldata({
      abi: blueFallbackRollingAbi,
      functionName: 'roll',
      args: [
        market.struct,
        blueMarketParams,
        user,
        config.start,
        config.end,
        config.incentiveAtStart,
        config.incentiveAtEnd,
        config.minRollableAssets,
        assets,
      ],
    }),
  };
  if (metadata) {
    tx = addTransactionMetadata(tx, metadata);
  }
  return deepFreeze({
    ...tx,
    action: {
      type: 'midnightBlueFallbackRollingRoll',
      args: {
        user,
        midnightMarket: market.id,
        blueMarket,
        collateralIndex: BigInt(collateralIndex),
        config,
        assets,
      },
    },
  });
};

/**
 * Encodes Morpho Blue `setAuthorization(blueFallbackRolling, true)`, the Blue half of the authorization a borrower
 * grants before `BlueFallbackRolling` can borrow on Blue for them. `BlueFallbackRolling` cannot consume a signed
 * authorization, so this is always a transaction the borrower sends.
 * @internal
 */
export const encodeBlueFallbackRollingBlueAuthorization = (
  chainId: number,
): Readonly<Transaction<BlueAuthorizationAction>> => {
  const authorized = getChainAddress(chainId, 'blueFallbackRolling');
  return deepFreeze({
    to: getChainAddresses(chainId).blue,
    value: 0n,
    data: encodeFunctionData({
      abi: blueAbi,
      functionName: 'setAuthorization',
      args: [authorized, true],
    }),
    action: { type: 'blueAuthorization', args: { authorized, isAuthorized: true } },
  });
};
