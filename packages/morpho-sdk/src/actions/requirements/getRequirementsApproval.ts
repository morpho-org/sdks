import { type Address, getChainAddresses, isZeroExLeverageChain } from '@morpho-org/blue-sdk';
import { isShippedZeroExLeverageBundle } from '@morpho-org/morpho-ts';
import { isAddressEqual } from 'viem';

import { getTokenApprovalAmounts } from '../../helpers/tokenApproval.js';
import { validateUint256Field } from '../../helpers/validate.js';
import {
  type ERC20ApprovalAction,
  InvalidBigIntInputError,
  type Transaction,
} from '../../types/index.js';
import {
  type Erc20ApprovalInput,
  encodeParsedErc20Approval,
  parseErc20Approval,
} from './encode/encodeErc20Approval.js';

/** Complete raw approval requirement invocation. @internal */
interface RequirementsApprovalParams {
  address: Address;
  chainId: number;
  args: { spendAmount: bigint; spender: Address };
  allowances: bigint;
}
const requirementsApprovalInput: unique symbol = Symbol('RequirementsApprovalInput');
/** Complete checked approval requirements, including ordered reset and approval inputs. @internal */
export interface RequirementsApprovalInput extends Readonly<RequirementsApprovalParams> {
  readonly args: Readonly<RequirementsApprovalParams['args']>;
  readonly approvals: readonly Erc20ApprovalInput[];
  readonly [requirementsApprovalInput]: true;
}

/** Owns no-op and token/spender error precedence for direct callers. @internal */
export const parseRequirementsApproval = (
  params: RequirementsApprovalParams,
): RequirementsApprovalInput => {
  const args = params.args;
  const input = {
    address: params.address,
    chainId: params.chainId,
    args: {
      spendAmount: args.spendAmount,
      spender: args.spender,
    },
    allowances: params.allowances,
  };
  const amounts = getTokenApprovalAmounts({
    token: input.address,
    chainId: input.chainId,
    allowance: input.allowances,
    spendAmount: input.args.spendAmount,
  });
  const leverageBundle =
    amounts.length > 0 && isZeroExLeverageChain(input.chainId)
      ? getChainAddresses(input.chainId).bundles?.zeroExLeverageBundlesV1
      : undefined;
  // The unlimited-approval exception covers only the leverage bundle the SDK ships.
  const exact =
    leverageBundle != null &&
    isAddressEqual(input.args.spender, leverageBundle) &&
    !isShippedZeroExLeverageBundle(input.chainId, input.args.spender);
  if (exact) {
    // The exact approval is spendAmount itself, so it must be a uint256 the token can hold, not a capped maximum.
    if (typeof input.args.spendAmount !== 'bigint') {
      throw new InvalidBigIntInputError('spendAmount', input.args.spendAmount);
    }
    validateUint256Field('spendAmount', input.args.spendAmount);
  }
  const approvals = amounts.map((amount) =>
    parseErc20Approval({
      token: input.address,
      spender: input.args.spender,
      chainId: input.chainId,
      amount: exact && amount !== 0n ? input.args.spendAmount : amount,
    }),
  );
  return {
    ...input,
    args: { ...input.args },
    approvals,
    [requirementsApprovalInput]: true,
  };
};

/**
 * Computes classic ERC-20 approval transactions for a supported SDK spender, given the existing
 * allowance.
 *
 * The operation constructor validates the spender before constructing approval inputs. Supported
 * spenders are the chain's Permit2, Midnight, MidnightBundlesV2, VaultExitBundlesV1, VaultBundlesV1, BlueBundlesV1, and
 * ZeroExLeverageBundlesV1 addresses when configured.
 *
 * When `allowances < spendAmount`, requests an approval for `maxUint256`, capped per token by
 * `MAX_TOKEN_APPROVALS`. A ZeroExLeverageBundlesV1 the SDK does not ship, one registered with
 * `registerCustomAddresses`, falls back to the default rule and is approved exactly `spendAmount`. For tokens in `APPROVE_ONLY_ONCE_TOKENS` (e.g. USDT) with a non-zero
 * allowance, prepends an `approve(spender, 0)` reset before re-approving. No approval is emitted
 * when `allowances >= spendAmount`.
 *
 * @param params.address - ERC-20 token address.
 * @param params.chainId - The chain the transaction targets, used to resolve supported spenders
 *   and token approval caps.
 * @param params.args.spendAmount - The amount the bundle will actually pull, in token base units.
 * @param params.args.spender - Address that will be granted the approval. Must be Permit2,
 *   Midnight, MidnightBundlesV2, VaultExitBundlesV1, VaultBundlesV1, BlueBundlesV1, or
 *   ZeroExLeverageBundlesV1 for `chainId`.
 * @param params.allowances - The user's current allowance of `address` for `spender`, in token base units.
 * @returns Up to two deep-frozen `Transaction<ERC20ApprovalAction>` entries: an optional reset
 *   followed by the new approval. Empty when `allowances >= spendAmount`.
 * @throws {UnsupportedChainIdError} when `chainId` is absent from the address registry.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` is not a supported SDK spender for `chainId`.
 * @throws {InvalidBigIntInputError} when an exact approval is due and `spendAmount` is not a bigint.
 * @throws {NegativeInputError} when an exact approval is due and `spendAmount` is negative.
 * @throws {InputExceedsMaxError} when an exact approval is due and `spendAmount` exceeds `uint256`.
 * @example
 * ```ts
 * import { getRequirementsApproval } from "@morpho-org/morpho-sdk";
 * import { addressesRegistry, getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 * import { mainnet } from "viem/chains";
 *
 * const txs = getRequirementsApproval({
 *   address: addressesRegistry[mainnet.id].usdc,
 *   chainId: mainnet.id,
 *   args: {
 *     spendAmount: 1_000_000n,
 *     spender: getChainAddress(mainnet.id, "bundles.blueBundlesV1"),
 *   },
 *   allowances: 0n,
 * });
 * // txs satisfies Readonly<Transaction<ERC20ApprovalAction>>[]
 * ```
 */
export const getRequirementsApproval = (
  params: RequirementsApprovalParams,
): Readonly<Transaction<ERC20ApprovalAction>>[] =>
  getParsedRequirementsApproval(parseRequirementsApproval(params));

/** Consumes all checked approval inputs without revalidating each transaction. @internal */
export const getParsedRequirementsApproval = (
  params: RequirementsApprovalInput,
): Readonly<Transaction<ERC20ApprovalAction>>[] => params.approvals.map(encodeParsedErc20Approval);
