import { getChainAddresses, type MarketParams } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { isShippedZeroExLeverageBundle } from '@morpho-org/morpho-ts';
import {
  type Address,
  type Client,
  erc20Abi,
  isAddress,
  isAddressEqual,
  publicActions,
} from 'viem';

import { validateChainId, validateUint256Field } from '../../../helpers/validate.js';
import { getZeroExLeverageBundle } from '../../../helpers/zeroExQuote.js';
import { assertContractCode } from '../../../reads/assertContractCode.js';
import {
  type BlueAuthorizationAction,
  type ERC20ApprovalAction,
  InvalidLeverageOperationError,
  type Transaction,
} from '../../../types/index.js';
import { validateClientChainId } from '../validateClientChainId.js';
import { encodeLeverageAuthorization } from './encodeLeverageAuthorization.js';
import { getLeverageRequirementsApproval } from './getLeverageRequirementsApproval.js';

/**
 * Leverage entry point whose prerequisites to resolve. Lever carries the amounts its entry point
 * pulls from the user and its borrow cap; Delever and Close pull nothing from the user.
 */
export type LeverageRequirementsOperation =
  | {
      readonly type: 'lever';
      /** Collateral the bundle pulls from the user. */
      readonly collateralAssets: bigint;
      /** Loan assets the bundle pulls from the user. */
      readonly loanAssets: bigint;
      /**
       * The built Lever's `maxBorrowAssets`: pass `tx.action.args.maxBorrowAssets` of the transaction the Lever
       * builder returned, never an estimate. A borrow needs the Blue authorization, so a different value can skip
       * the grant and make the Lever revert on Blue.
       */
      readonly maxBorrowAssets: bigint;
    }
  | { readonly type: 'delever' }
  | { readonly type: 'close' };

const LEVERAGE_OPERATION_TYPES = [
  'lever',
  'delever',
  'close',
] as const satisfies readonly LeverageRequirementsOperation['type'][];

const LEVER_AMOUNT_FIELDS = ['collateralAssets', 'loanAssets', 'maxBorrowAssets'] as const;

interface TokenPull {
  readonly token: Address;
  readonly amount: bigint;
}

/** @internal Resolves and combines the ERC-20 pulls of a leverage operation. */
export const getLeverageTokenPulls = (
  marketParams: Pick<MarketParams, 'loanToken' | 'collateralToken'>,
  operation: LeverageRequirementsOperation,
): readonly TokenPull[] => {
  if (operation.type !== 'lever') {
    return [];
  }

  validateUint256Field('collateralAssets', operation.collateralAssets);
  validateUint256Field('loanAssets', operation.loanAssets);
  if (isAddressEqual(marketParams.collateralToken, marketParams.loanToken)) {
    const amount = operation.collateralAssets + operation.loanAssets;
    validateUint256Field('amount', amount);
    return [{ token: marketParams.loanToken, amount }];
  }

  return [
    {
      token: marketParams.collateralToken,
      amount: operation.collateralAssets,
    },
    { token: marketParams.loanToken, amount: operation.loanAssets },
  ];
};

const needsAuthorization = (operation: LeverageRequirementsOperation): boolean => {
  if (operation.type !== 'lever') {
    return true;
  }

  validateUint256Field('maxBorrowAssets', operation.maxBorrowAssets);
  return operation.maxBorrowAssets > 0n;
};

/**
 * Resolves the transactions a user submits before a ZeroExLeverageBundlesV1 action: ERC-20
 * approvals for the tokens it pulls, then the Morpho Blue authorization when its entry point
 * needs one.
 *
 * Reads the user's allowance for each pulled token and `Morpho.isAuthorized(user, bundle)` on the
 * target chain. For the leverage bundle the SDK ships it reads no contract code: `MorphoBlue.lever`, `delever` and
 * `close` check Morpho Blue's code before calling it, and the shipped bundle's code check is waived
 * (`docs/EXCEPTIONS.md`). A bundle registered with `registerCustomAddresses` falls back to the default rules: its code
 * is checked before any read or grant, and its approvals are exact.
 *
 * - **Lever** pulls `collateralAssets` of the collateral token and `loanAssets` of the loan token
 *   from the user; when the allowance is short, each gets an unlimited approval (`maxUint256`,
 *   capped per token by `MAX_TOKEN_APPROVALS`), as for the other bundles, or an approval of exactly the pulled
 *   amount for a bundle the SDK does not ship. It borrows on Blue only
 *   when `maxBorrowAssets > 0`, so only then does it need the authorization.
 * - **Delever** and **Close** pull nothing from the user and always withdraw collateral on Blue,
 *   so they need the authorization and no approval.
 *
 * The allowance and authorization reads run in parallel, each at the latest block its request sees; they are not
 * pinned to one block, so a block landing between them can mix two states. The result is a snapshot of those
 * reads: a requirement missed that way makes the action revert, and a returned approval still calls `approve` and
 * replaces the allowance, with the zero reset of an approve-once token such as USDT planned from the allowance
 * read. If the allowance or the authorization may have changed before submission, resolve the requirements again.
 *
 * The authorization is global over the user's Blue positions and persists after the action, like
 * the unlimited approvals. The bundle takes no signed authorization, so no signature requirement
 * is returned.
 *
 * @param params.viemClient - Connected viem `Client` whose `chain.id` matches `params.chainId`.
 * @param params.chainId - Target chain id.
 * @param params.userAddress - The account that sends the leverage transaction.
 * @param params.marketParams - The market's loan and collateral tokens.
 * @param params.operation - The leverage entry point and, for Lever, its pulled amounts.
 * @returns Deep-frozen transactions in submission order: approvals (each optionally preceded by a
 *   reset to zero), then the authorization grant. Empty when nothing is missing.
 * @throws {InvalidLeverageOperationError} when `operation` is missing or not an object, its `type` is
 *   not `lever`, `delever` or `close`, a Lever amount is not a bigint, or `userAddress` or a market token is
 *   not an address, before any read.
 * @throws {ChainIdMismatchError} when the client declares, or its RPC reports via `eth_chainId`, a
 *   chain other than `params.chainId`.
 * @throws {LeverageUnsupportedChainError} when the chain has no usable leverage bundle; a chain absent from the
 *   address registry reports `noAllowanceHolder`.
 * @throws {MissingContractCodeError} when the chain's leverage bundle is not the one the SDK ships and has no code.
 * @throws {NegativeInputError} when a Lever amount is negative.
 * @throws {InputExceedsMaxError} when a Lever amount exceeds `uint256`; before any read,
 *   with `field: "amount"`, when the sum of both amounts on a market whose loan and collateral
 *   tokens are equal exceeds `uint256`.
 * @throws {viem.BaseError} when the `eth_chainId` request or an allowance or authorization read
 *   fails.
 * @example
 * ```ts
 * import { createPublicClient, http, type Address } from "viem";
 * import { base } from "viem/chains";
 * import { type blueLever, getLeverageRequirements } from "@morpho-org/morpho-sdk";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 *
 * declare const userAddress: Address;
 * declare const marketParams: MarketParams;
 * declare const leverTx: ReturnType<typeof blueLever>;
 * const client = createPublicClient({ chain: base, transport: http() });
 * // `leverTx`: the built Lever transaction; its args carry the amounts the Lever signs.
 * const { collateralAssets, loanAssets, maxBorrowAssets } = leverTx.action.args;
 * // Base ships a zeroExLeverageBundlesV1. On a chain that ships none, register a verified one with
 * // `registerCustomAddresses` first, otherwise it throws `LeverageUnsupportedChainError` with `reason: "noBundle"`.
 * const requirements = await getLeverageRequirements({
 *   viemClient: client,
 *   chainId: base.id,
 *   userAddress,
 *   marketParams,
 *   // Here collateralAssets is 1_000000000000000000n and loanAssets 0n.
 *   operation: { type: "lever", collateralAssets, loanAssets, maxBorrowAssets },
 * });
 * // requirements: [approve(bundle, 1_000000000000000000n), setAuthorization(bundle, true)] when both are
 * // missing: a registered bundle is approved exactly the pull; the bundle morpho-ts ships gets maxUint256.
 * ```
 */
export const getLeverageRequirements = async (params: {
  readonly viemClient: Client;
  readonly chainId: number;
  readonly userAddress: Address;
  readonly marketParams: Pick<MarketParams, 'loanToken' | 'collateralToken'>;
  readonly operation: LeverageRequirementsOperation;
}): Promise<readonly Readonly<Transaction<ERC20ApprovalAction | BlueAuthorizationAction>>[]> => {
  const { viemClient, chainId, userAddress, marketParams, operation } = params;
  // A JavaScript caller can pass any shape; only well-formed known entry points may get a grant.
  if (operation == null || typeof operation !== 'object') {
    throw new InvalidLeverageOperationError('operation', operation);
  }
  if (!LEVERAGE_OPERATION_TYPES.includes(operation.type)) {
    throw new InvalidLeverageOperationError('type', operation.type);
  }
  if (operation.type === 'lever') {
    for (const field of LEVER_AMOUNT_FIELDS) {
      if (typeof operation[field] !== 'bigint') {
        throw new InvalidLeverageOperationError(field, operation[field]);
      }
    }
  }
  // A JavaScript caller can pass any value; a malformed address must never reach a read or a grant.
  for (const [field, address] of [
    ['userAddress', userAddress],
    ['marketParams.loanToken', marketParams?.loanToken],
    ['marketParams.collateralToken', marketParams?.collateralToken],
  ] as const) {
    if (typeof address !== 'string' || !isAddress(address, { strict: false })) {
      throw new InvalidLeverageOperationError(field, address);
    }
  }
  validateChainId(viemClient.chain?.id, chainId);
  const bundle = getZeroExLeverageBundle(chainId);
  const pulls = getLeverageTokenPulls(marketParams, operation).filter(({ amount }) => amount > 0n);
  const authorize = needsAuthorization(operation);

  await validateClientChainId(viemClient, chainId);
  const pc = viemClient.extend(publicActions);
  if (!isShippedZeroExLeverageBundle(chainId, bundle)) {
    // The leverage exceptions cover only the shipped bundle: another one is never granted anything without code.
    await assertContractCode(pc, {
      address: bundle,
      chainId,
      role: 'bundles.zeroExLeverageBundlesV1',
    });
  }
  const [approvals, isAuthorized] = await Promise.all([
    Promise.all(
      pulls.map(async ({ token, amount }) =>
        getLeverageRequirementsApproval({
          chainId,
          token,
          amount,
          allowance: await pc.readContract({
            address: token,
            abi: erc20Abi,
            functionName: 'allowance',
            args: [userAddress, bundle],
          }),
        }),
      ),
    ),
    authorize
      ? pc.readContract({
          address: getChainAddresses(chainId).blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [userAddress, bundle],
        })
      : true,
  ]);

  if (isAuthorized) {
    return approvals.flat();
  }

  return [...approvals.flat(), encodeLeverageAuthorization({ chainId, isAuthorized: true })];
};
