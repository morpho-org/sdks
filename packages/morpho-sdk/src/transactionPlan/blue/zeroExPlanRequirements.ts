import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, type Client, erc20Abi } from 'viem';
import { readContract } from 'viem/actions';

import type { ZeroExPlanLeverage } from '../resolution.js';
import type { Step } from '../types.js';

import {
  getLeverageTokenPulls,
  type LeverageRequirementsOperation,
} from '../../actions/requirements/blue/getLeverageRequirements.js';
import { encodeErc20Approval } from '../../actions/requirements/encode/encodeErc20Approval.js';
import { validateClientChainId } from '../../actions/requirements/validateClientChainId.js';
import { assertRegistryTargetsHaveCode } from '../../entities/requirements/assertContractCode.js';
import { capTokenApproval, getTokenApprovalAmounts } from '../../helpers/tokenApproval.js';
import { validateUint256Field } from '../../helpers/validate.js';
import { InputExceedsMaxError, InvalidLeverageOperationError } from '../../types/index.js';
import { buildApprovalStep } from '../requirements.js';
import {
  zeroExLeverageAuthorizationStep,
  zeroExLeverageRevocationStep,
} from './zeroExLeverageAuthorization.js';

/**
 * @internal The pure part of a ZeroEx leverage plan's permissions: the positive token pulls the
 * bundle makes and whether the operation needs the bundle authorized on Morpho Blue.
 */
export function getZeroExPlanLeverage({
  bundle,
  marketParams,
  operation,
}: {
  readonly bundle: Address;
  readonly marketParams: Parameters<typeof getLeverageTokenPulls>[0];
  readonly operation: LeverageRequirementsOperation;
}): ZeroExPlanLeverage {
  return {
    bundle,
    tokenPulls: getLeverageTokenPulls(marketParams, operation).filter(({ amount }) => amount > 0n),
    authorization: operation.type !== 'lever' || operation.maxBorrowAssets !== 0n,
  };
}

/** @internal Checks the RPC chain before resolving exact approvals and temporary authorization. */
export async function getZeroExPlanPermissions(
  client: Client,
  {
    chainId,
    account,
    bundle,
    marketParams,
    operation,
  }: {
    readonly chainId: number;
    readonly account: Address;
    readonly bundle: Address;
    readonly marketParams: Parameters<typeof getLeverageTokenPulls>[0];
    readonly operation: LeverageRequirementsOperation;
  },
): Promise<{ before: readonly Step[]; after: readonly Step[] }> {
  const blue = getChainAddress(chainId, 'blue');
  const { tokenPulls: pulls, authorization } = getZeroExPlanLeverage({
    bundle,
    marketParams,
    operation,
  });
  await assertRegistryTargetsHaveCode(client, chainId, [
    { address: blue, role: 'blue' },
    { address: bundle, role: 'bundles.zeroExLeverageBundlesV1' },
  ]);
  await validateClientChainId(client, chainId);
  const [approvals, isAuthorized] = await Promise.all([
    Promise.all(
      pulls.map(async ({ token, amount }) => {
        const allowance = await readContract(client, {
          address: token,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [account, bundle],
        });
        if (typeof allowance !== 'bigint') {
          throw new InvalidLeverageOperationError('allowance', allowance);
        }
        validateUint256Field('allowance', allowance);
        const amounts = getTokenApprovalAmounts({ token, chainId, allowance, spendAmount: amount });
        const cap = capTokenApproval({ token, chainId, amount });
        if (amounts.length > 0 && cap < amount) {
          throw new InputExceedsMaxError({ field: 'amount', value: amount, max: cap });
        }
        return amounts.map((entry) =>
          encodeErc20Approval({
            token,
            chainId,
            spender: bundle,
            amount: entry === 0n ? 0n : amount,
          }),
        );
      }),
    ),
    authorization === false
      ? true
      : readContract(client, {
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [account, bundle],
        }),
  ]);
  const inputs = { chainId, account, bundle };
  return {
    before: [
      ...approvals.flat().map((approval, index) =>
        buildApprovalStep(approval, {
          id: `blueLeverApproval:${index}`,
          chainId,
          account,
          denomination: 'assets',
        }),
      ),
      ...(isAuthorized ? [] : [zeroExLeverageAuthorizationStep(inputs)]),
    ],
    after: isAuthorized ? [] : [zeroExLeverageRevocationStep(inputs)],
  };
}
