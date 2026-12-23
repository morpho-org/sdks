import type { MarketInput } from '@morpho-org/midnight-sdk';

import { deepFreeze, getChainAddress } from '@morpho-org/morpho-ts';
import {
  midnightAdapterAbi,
  midnightAdapterRateRatifierV1Abi,
  midnightMarketAbi,
  vaultV2Abi,
} from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  type Hex,
  encodeAbiParameters,
  isAddressEqual,
  isHex,
  maxUint128,
  zeroAddress,
} from 'viem';

import { encodeMidnightCalldata } from '../../helpers/encodeMidnightCalldata.js';
import {
  parseMidnightAddress,
  parseMidnightMarket,
  parseMidnightUint128,
} from '../../helpers/parseMidnight.js';
import { validateMidnightBytes32 } from '../../helpers/validateMidnightPublication.js';
import {
  InsufficientMidnightWithdrawableLiquidityError,
  InvalidBigIntInputError,
  NoMidnightCreditToRedeemError,
  type Transaction,
  type VaultV2MidnightAction,
  type VaultV2MidnightContext,
  InvalidVaultV2MidnightInputError,
} from '../../types/index.js';

export type { VaultV2MidnightContext } from '../../types/index.js';
/** A vault allocator call. The adapter owns the position and makes the offers. */
export type VaultV2MidnightTransaction<
  T extends VaultV2MidnightAction['type'] = VaultV2MidnightAction['type'],
> = Transaction<Extract<VaultV2MidnightAction, { type: T }>>;
/** Validate each role before assembling a transaction. @internal */
export function vaultAddress(field: string, address: Address) {
  const parsed = parseMidnightAddress(field, address);
  if (isAddressEqual(parsed, zeroAddress)) {
    throw new InvalidVaultV2MidnightInputError(field);
  }
  return parsed;
}

/** Snapshot only the deployment coordinates, never caller-owned state. @internal */
export function vaultContext({ chainId, vault, adapter, account }: VaultV2MidnightContext) {
  // Require a chain with a deployed Midnight adapter factory.
  getChainAddress(chainId, 'midnightAdapterFactory');
  return {
    chainId,
    vault: vaultAddress('vault', vault),
    adapter: vaultAddress('adapter', adapter),
    account: vaultAddress('account', account),
  };
}

/** Check the runtime type before amount comparisons. @internal */
export function vaultAmount(field: string, value: bigint) {
  if (typeof value !== 'bigint') {
    throw new InvalidBigIntInputError(field, value);
  }
  return parseMidnightUint128(field, value);
}

/** Credit from updatePositionView for the adapter and liquidity from withdrawable for the same market. */
export type VaultV2MidnightRedeemParams = VaultV2MidnightContext & {
  readonly market: MarketInput;
  readonly creditUnits: bigint;
  readonly withdrawable: bigint;
  readonly allowPartial?: boolean;
};

/**
 * Deallocate repaid credit directly to the parent vault.
 * @param params - Allocator and adapter snapshot. Set allowPartial to accept a smaller positive redemption.
 * @returns One zero-value vault transaction with the resolved units.
 * @throws {InsufficientMidnightWithdrawableLiquidityError} When liquidity cannot cover the requested redemption.
 * @throws {NoMidnightCreditToRedeemError} When the adapter has no credit.
 * @example
 * ```ts
 * import {vaultV2MidnightRedeem,type VaultV2MidnightRedeemParams} from '@morpho-org/morpho-sdk';
 * declare const snapshot: VaultV2MidnightRedeemParams;
 * const tx=vaultV2MidnightRedeem({...snapshot,allowPartial:true});
 * ```
 */
export function vaultV2MidnightRedeem(
  params: VaultV2MidnightRedeemParams,
): Readonly<VaultV2MidnightTransaction<'vaultV2MidnightRedeem'>> {
  const context = vaultContext(params);
  const { id, struct } = parseMidnightMarket(params.market, context.chainId);
  const credit = vaultAmount('creditUnits', params.creditUnits);
  const available = vaultAmount('withdrawable', params.withdrawable);
  if (credit === 0n) {
    throw new NoMidnightCreditToRedeemError(id);
  }
  if (available === 0n || (available < credit && params.allowPartial !== true)) {
    throw new InsufficientMidnightWithdrawableLiquidityError({
      market: id,
      units: credit,
      withdrawable: available,
    });
  }
  const units = available < credit ? available : credit;
  const data = encodeMidnightCalldata({
    abi: vaultV2Abi,
    functionName: 'deallocate',
    args: [context.adapter, encodeAbiParameters([midnightMarketAbi], [struct]), units],
  });
  return deepFreeze({
    to: context.vault,
    value: 0n,
    data,
    action: { type: 'vaultV2MidnightRedeem', args: { ...context, marketId: id, units } },
  });
}

/** One adapter-owned consumption group to cancel. */
export type VaultV2MidnightCancelParams = VaultV2MidnightContext & { readonly group: Hex };

/**
 * Cancel an adapter's entire offer group.
 * @param params - Allocator context and bytes32 group.
 * @returns A zero-value adapter setConsumed call at maxUint128.
 * @throws {InvalidMidnightHexInputError} When the group is malformed.
 * @example
 * ```ts
 * import {vaultV2MidnightCancel,type VaultV2MidnightCancelParams} from '@morpho-org/morpho-sdk';
 * declare const order: VaultV2MidnightCancelParams;
 * const tx=vaultV2MidnightCancel(order);
 * ```
 */
export function vaultV2MidnightCancel(
  params: VaultV2MidnightCancelParams,
): Readonly<VaultV2MidnightTransaction<'vaultV2MidnightCancel'>> {
  const context = vaultContext(params);
  const { group } = params;
  // Reject short values before ABI encoding.
  validateMidnightBytes32('group', group);
  const data = encodeMidnightCalldata({
    abi: midnightAdapterAbi,
    functionName: 'setConsumed',
    args: [group, maxUint128],
  });
  return deepFreeze({
    to: context.adapter,
    value: 0n,
    data,
    action: { type: 'vaultV2MidnightCancel', args: { ...context, group } },
  });
}

/** Assemble ordered allocator transactions from a prepared rate publication. @internal */
export function assembleVaultMidnightLend(
  context: VaultV2MidnightContext,
  {
    isSubRatifier,
    group,
    root,
    payload,
  }: { isSubRatifier: boolean; group: Hex; root: Hex; payload: Hex },
) {
  const args = { ...context, root, group };
  const transactions: VaultV2MidnightTransaction[] = [];
  if (!isSubRatifier) {
    transactions.push(buildVaultMidnightEnable(args));
  }
  transactions.push(buildVaultMidnightApprove(args), buildVaultMidnightPost({ ...args, payload }));
  return deepFreeze({ group, root, transactions });
}

type Publication = VaultV2MidnightContext & { readonly root: Hex; readonly group: Hex };

function publicationArgs(input: Publication) {
  const { root, group } = input;
  validateMidnightBytes32('group', group);
  validateMidnightBytes32('root', root);
  return { ...vaultContext(input), root, group };
}

/** @internal Encode the optional adapter permission. */
export function buildVaultMidnightEnable(
  input: Publication,
): VaultV2MidnightTransaction<'vaultV2MidnightEnable'> {
  const args = publicationArgs(input);
  const ratifier = getChainAddress(args.chainId, 'midnightAdapterRateRatifierV1');
  return deepFreeze({
    to: args.adapter,
    value: 0n,
    data: encodeMidnightCalldata({
      abi: midnightAdapterAbi,
      functionName: 'setIsSubRatifier',
      args: [ratifier, true],
    }),
    action: { type: 'vaultV2MidnightEnable', args },
  });
}

/** @internal Authorize this root for the adapter and allocator. */
export function buildVaultMidnightApprove(
  input: Publication,
): VaultV2MidnightTransaction<'vaultV2MidnightApprove'> {
  const args = publicationArgs(input);
  return deepFreeze({
    to: getChainAddress(args.chainId, 'midnightAdapterRateRatifierV1'),
    value: 0n,
    data: encodeMidnightCalldata({
      abi: midnightAdapterRateRatifierV1Abi,
      functionName: 'setIsRootRatified',
      args: [args.adapter, args.root, true, args.account],
    }),
    action: { type: 'vaultV2MidnightApprove', args },
  });
}

/** @internal Post only the compressed payload. Plan attribution is applied after building. */
export function buildVaultMidnightPost(
  input: Publication & { readonly payload: Hex },
): VaultV2MidnightTransaction<'vaultV2MidnightPost'> {
  const args = publicationArgs(input);
  const { payload } = input;
  if (
    !isHex(payload, { strict: true }) ||
    payload.length < 12 ||
    payload.length % 2 !== 0 ||
    (payload.length - 2) / 2 > 110_000 ||
    Number.parseInt(payload.slice(4, 12), 16) * 2 + 12 !== payload.length
  ) {
    throw new InvalidVaultV2MidnightInputError('payload');
  }
  return deepFreeze({
    to: getChainAddress(args.chainId, 'midnightMempool'),
    value: 0n,
    data: payload,
    action: { type: 'vaultV2MidnightPost', args },
  });
}
