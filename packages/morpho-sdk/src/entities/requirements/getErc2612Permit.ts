import type { Client } from 'viem';

import type { ChainCheck } from '../../actions/requirements/chainCheck.js';
import type { GetBundlesTokenRequirementsInput } from './getBundlesTokenRequirements.js';

import {
  buildErc20PermitRequirement,
  parseErc20Permit,
  resolveErc20PermitTypedData,
} from '../../actions/requirements/encode/encodeErc20Permit.js';
import { readErc2612Permit } from '../../reads/readErc2612Permit.js';

/** Uses the enclosing token resolver's complete checked input, not scalar witnesses. @internal */
export const getBundlesErc2612Permit = async (
  { viemClient, chainCheck }: { readonly viemClient: Client; readonly chainCheck: ChainCheck },
  params: GetBundlesTokenRequirementsInput,
) => {
  const typedData = await readErc2612Permit(viemClient, {
    token: params.token,
    owner: params.owner,
    resolve: (nonce) =>
      resolveErc20PermitTypedData(
        { viemClient, chainCheck },
        parseErc20Permit(viemClient, {
          token: params.token,
          owner: params.owner,
          spender: params.spender,
          amount: params.amount,
          chainId: params.chainId,
          nonce,
          deadline: params.deadline,
          now: params.now,
          supportDeployless: params.supportDeployless,
        }),
      ),
  });
  return typedData && buildErc20PermitRequirement(params.token, typedData);
};
