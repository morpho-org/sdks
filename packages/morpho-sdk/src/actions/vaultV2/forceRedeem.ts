import { vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import { deepFreeze } from '@morpho-org/morpho-ts';
import { type Address, encodeFunctionData, type Hex } from 'viem';

import { encodeForceDeallocateCall } from '../../helpers/encodeDeallocation.js';
import { addTransactionMetadata } from '../../helpers/index.js';
import {
  type Deallocation,
  EmptyDeallocationsError,
  type Metadata,
  NonPositiveInputError,
  type Transaction,
  type VaultV2ForceRedeemAction,
} from '../../types/index.js';

/**
 * Parameters for {@link vaultV2ForceRedeem}.
 * @deprecated Use `VaultV2ForceWithdrawParams` with {@link vaultV2ForceWithdraw}. Will be removed in the next major.
 */
export interface VaultV2ForceRedeemParams {
  vault: {
    address: Address;
  };
  args: {
    deallocations: readonly Deallocation[];
    redeem: {
      shares: bigint;
      recipient: Address;
    };
    onBehalf: Address;
  };
  metadata?: Metadata;
}

declare const vaultV2ForceRedeemInput: unique symbol;
/** Owned force-redeem inputs whose positive-only checks have completed. @internal */
export type VaultV2ForceRedeemInput = {
  readonly vault: Readonly<VaultV2ForceRedeemParams['vault']>;
  readonly args: {
    readonly deallocations: readonly Readonly<Deallocation>[];
    readonly redeem: Readonly<VaultV2ForceRedeemParams['args']['redeem']>;
    readonly onBehalf: Address;
  };
  readonly deallocationCalls: readonly Hex[];
  readonly metadata?: Metadata;
  readonly [vaultV2ForceRedeemInput]: true;
};

/**
 * Prepares a force-redeem transaction for a VaultV2 contract via the vault's native `multicall`.
 *
 * Encodes one or more `forceDeallocate` calls followed by a single `redeem`, executed atomically
 * through VaultV2's `multicall`. Share-based counterpart to {@link vaultV2ForceWithdraw} — use
 * when the user wants to redeem an exact share amount rather than withdraw exact assets.
 *
 * The total assets passed to `forceDeallocate` calls must be greater than or equal to the
 * asset-equivalent of the redeemed shares. The caller should apply a buffer on the deallocated
 * amounts to absorb share-price drift between submission and execution.
 *
 * A penalty is taken from `onBehalf` for each deallocation to discourage allocation
 * manipulation. The penalty is applied as a share burn where assets are returned to the vault,
 * so the share price stays stable (except for rounding).
 *
 * @param params.vault.address - VaultV2 contract whose `multicall` runs the deallocations and redeem.
 * @param params.args.deallocations - The deallocations to perform before redeeming. Must be
 *   non-empty.
 * @param params.args.redeem.shares - Amount of vault shares to redeem after the deallocations
 *   complete.
 * @param params.args.redeem.recipient - Address that receives the redeemed assets.
 * @param params.args.onBehalf - Address whose shares are burned and from which the deallocation
 *   penalty is taken.
 * @param params.metadata - Optional analytics metadata attached to the multicall transaction.
 * @returns A deep-frozen `Transaction<VaultV2ForceRedeemAction>` with `to`, `value`, `data`, and
 *   the typed `action` discriminator the simulation layer consumes. Input deallocations and their
 *   market parameters are not frozen.
 * @throws {EmptyDeallocationsError} when `deallocations` is empty.
 * @throws {NonPositiveInputError} when `redeem.shares <= 0n` or any deallocation amount is
 *   non-positive.
 * @example
 * ```ts
 * import { markets } from "@morpho-org/morpho-test";
 * import { vaultV2ForceRedeem } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * declare const owner: Address;
 * declare const adapter: Address; // The vault's Morpho Market V1 adapter.
 * const keyrockUsdcVaultV2 = "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145";
 * const tx = vaultV2ForceRedeem({
 *   vault: { address: keyrockUsdcVaultV2 },
 *   args: {
 *     deallocations: [
 *       { adapter, marketParams: markets[mainnet.id].usdc_wstEth, amount: 1_010_000n },
 *     ],
 *     redeem: { shares: 1_000_000n, recipient: owner },
 *     onBehalf: owner,
 *   },
 * });
 * // tx satisfies Readonly<Transaction<VaultV2ForceRedeemAction>>
 * ```
 * @deprecated Vault V2 force redeem encodes no minimum-assets bound or deadline. Prefer `MorphoVaultV2.forceWithdraw` or `prepareVaultV2ForceWithdraw`, which derive the exit share-price floor; {@link vaultV2ForceWithdraw} bounds the exit onchain only with a positive `minSharePriceE27` (`0n` disables the bound). It takes an asset amount rather than shares, pays the submitting account, and supports only vaults with a single `MorphoMarketV1AdapterV2`; multi-adapter and legacy-adapter vaults have no bounded replacement yet. Will be removed in the next major.
 */
export const vaultV2ForceRedeem = (
  params: VaultV2ForceRedeemParams,
): Readonly<Transaction<VaultV2ForceRedeemAction>> =>
  buildVaultV2ForceRedeem(parseVaultV2ForceRedeem(params));

/** Preserves empty-list, shares, then per-deallocation validation and ABI order. @internal */
export const parseVaultV2ForceRedeem = (
  params: VaultV2ForceRedeemParams,
): VaultV2ForceRedeemInput => {
  const {
    vault,
    args: { deallocations, redeem, onBehalf },
    metadata,
  } = params;
  if (deallocations.length === 0) {
    throw new EmptyDeallocationsError(vault.address);
  }
  if (redeem.shares <= 0n) {
    throw new NonPositiveInputError('redeem.shares', redeem.shares);
  }
  // Encode the same owned entry used in metadata, even for caller-owned getters.
  // Preserve the original per-deallocation validation and ABI error order.
  const deallocationCalls: Hex[] = [];
  const deallocationSnapshots = Object.freeze(
    // Visit sparse entries too: a missing deallocation must fail before encoding a transaction.
    Array.from(deallocations, ({ adapter, marketParams, amount }) => {
      const snapshot = Object.freeze({
        adapter,
        amount,
        ...(marketParams && {
          marketParams: Object.freeze({ ...marketParams }),
        }),
      });
      deallocationCalls.push(encodeForceDeallocateCall(snapshot, onBehalf));
      return snapshot;
    }),
  );
  return {
    vault: { address: vault.address },
    args: {
      deallocations: deallocationSnapshots,
      redeem: { shares: redeem.shares, recipient: redeem.recipient },
      onBehalf,
    },
    deallocationCalls: Object.freeze(deallocationCalls),
    metadata,
  } as VaultV2ForceRedeemInput;
};

/** Encodes owned force-redeem inputs without rechecking them. @internal */
export const buildVaultV2ForceRedeem = ({
  vault: { address: vaultAddress },
  args: { deallocations, redeem, onBehalf },
  deallocationCalls,
  metadata,
}: VaultV2ForceRedeemInput): Readonly<Transaction<VaultV2ForceRedeemAction>> => {
  const calls: Hex[] = [...deallocationCalls];

  calls.push(
    encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'redeem',
      args: [redeem.shares, redeem.recipient, onBehalf],
    }),
  );

  let tx = {
    to: vaultAddress,
    data: encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'multicall',
      args: [calls],
    }),
    value: 0n,
  };

  if (metadata) {
    tx = addTransactionMetadata(tx, metadata);
  }

  return deepFreeze({
    ...tx,
    action: {
      type: 'vaultV2ForceRedeem',
      args: {
        vault: vaultAddress,
        deallocations: deallocations.map((deallocation) => {
          const { adapter, amount, marketParams } = deallocation;
          return {
            adapter,
            amount,
            ...(Object.hasOwn(deallocation, 'marketParams') && {
              marketParams: marketParams && {
                loanToken: marketParams.loanToken,
                collateralToken: marketParams.collateralToken,
                oracle: marketParams.oracle,
                irm: marketParams.irm,
                lltv: marketParams.lltv,
                id: marketParams.id,
                liquidationIncentiveFactor: marketParams.liquidationIncentiveFactor,
              },
            }),
          };
        }),
        redeem: {
          shares: redeem.shares,
          recipient: redeem.recipient,
        },
        onBehalf,
      },
    },
  });
};
