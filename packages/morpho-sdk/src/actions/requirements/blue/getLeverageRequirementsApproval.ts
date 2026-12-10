import type { Address } from 'viem';

import { validateUint256Field } from '../../../helpers/validate.js';
import { getZeroExLeverageBundle } from '../../../helpers/zeroExQuote.js';
import {
  type ERC20ApprovalAction,
  InvalidLeverageOperationError,
  type Transaction,
} from '../../../types/index.js';
import { getRequirementsApproval } from '../getRequirementsApproval.js';

/**
 * Computes the ERC-20 approvals a user gives ZeroExLeverageBundlesV1 so it can pull `amount` of
 * `token`, given the existing allowance.
 *
 * For the leverage bundle the SDK ships (`isShippedZeroExLeverageBundle`), a short allowance is raised to
 * `maxUint256`, capped per token by `MAX_TOKEN_APPROVALS`, like the other bundles' approvals, so one approval per token
 * covers later leverage actions. A bundle registered with `registerCustomAddresses` gets an approval of exactly
 * `amount` instead. For tokens in `APPROVE_ONLY_ONCE_TOKENS` (e.g. USDT) with a non-zero allowance, a reset to zero
 * precedes it. The spender is always the chain's registered bundle, refused on chains where it cannot run.
 *
 * @param params.chainId - The chain the transaction targets.
 * @param params.token - ERC-20 token the bundle pulls.
 * @param params.amount - Amount the bundle pulls.
 * @param params.allowance - The user's current allowance of `token` for the bundle.
 * @returns Up to two deep-frozen `Transaction<ERC20ApprovalAction>` entries: an optional reset
 *   followed by the unlimited approval, or the exact one for a bundle the SDK does not ship. Empty when
 *   `allowance >= amount`.
 * @throws {InvalidLeverageOperationError} when `amount` or `allowance` is not a bigint.
 * @throws {NegativeInputError} when `amount` or `allowance` is negative.
 * @throws {InputExceedsMaxError} when `amount` or `allowance` exceeds `uint256`.
 * @throws {LeverageUnsupportedChainError} when the chain has no usable leverage bundle; a chain absent from the
 *   address registry reports `noAllowanceHolder`.
 * @example
 * ```ts
 * import { getLeverageRequirementsApproval } from "@morpho-org/morpho-sdk";
 *
 * const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"; // USDC on Base
 * // Base ships a zeroExLeverageBundlesV1; on a chain that ships none, register a verified one with
 * // `registerCustomAddresses` first.
 * const txs = getLeverageRequirementsApproval({
 *   chainId: 8453,
 *   token: USDC,
 *   amount: 1_000_000n,
 *   allowance: 0n,
 * });
 * // txs: [approve(zeroExLeverageBundlesV1, 1_000_000n)], exactly the pull, for a registered bundle;
 * // the bundle morpho-ts ships gets approve(zeroExLeverageBundlesV1, maxUint256) instead.
 * ```
 */
export const getLeverageRequirementsApproval = (params: {
  readonly chainId: number;
  readonly token: Address;
  readonly amount: bigint;
  readonly allowance: bigint;
}): readonly Readonly<Transaction<ERC20ApprovalAction>>[] => {
  const { chainId, token, amount, allowance } = params;
  // A JavaScript caller can omit a field; an unknown pull or allowance must never get an approval.
  for (const [field, value] of [
    ['amount', amount],
    ['allowance', allowance],
  ] as const) {
    if (typeof value !== 'bigint') {
      throw new InvalidLeverageOperationError(field, value);
    }
  }
  validateUint256Field('amount', amount);
  validateUint256Field('allowance', allowance);

  const spender = getZeroExLeverageBundle(chainId);
  return getRequirementsApproval({
    address: token,
    chainId,
    args: { spendAmount: amount, spender },
    allowances: allowance,
  });
};
