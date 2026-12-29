import { Eip5267Domain, Token } from '@morpho-org/blue-sdk';
import {
  getAuthorizationTypedData,
  getPermit2PermitTypedData,
  getPermit2TransferFromTypedData,
  getPermitTypedData,
} from '@morpho-org/blue-sdk-viem';
import {
  EcrecoverRatifier,
  EcrecoverRatifierUtils,
  midnightAbi,
  Offer,
  PriceRatifierV1,
  RateRatifierV1,
  Tree,
} from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { erc20Abi } from 'viem';
import { base, mainnet } from 'viem/chains';

import { getBundlesTokenRequirements } from '../../../src/entities/index.js';
import {
  addTransactionMetadata,
  applySignatures,
  buildTransaction,
  buildTransactions,
  encodeBlueSignatureAuthorization,
  encodeErc20Approval,
  encodeErc20Permit,
  encodeErc20Permit2SignatureTransfer,
  encodeVaultSharesPermit,
  getBlueAuthorizationRequirement,
  getMidnightApprovalRequirements,
  getMidnightAuthorizationRequirement,
  getPendingSignatureRequests,
  getRequirementsApproval,
  parseTransactionPlan,
  prepareBlueSupply,
  resolveBundlesTokenRequirements,
  serializeTransactionPlan,
} from '../../../src/index.js';
import { mockBlueChain, signPlan } from '../../helpers/parity.js';
import { signerAddress } from '../../helpers/signer.js';
import { CbbtcUsdcBlue } from '../blue.js';
import { midnightAddresses, midnightBaseOffer, midnightChainId } from '../midnight.js';
import { blueSupplyPlanInput } from './blue.js';
import { type BuilderFixture, metadataAt } from './types.js';

const now = 1_800_000_000n;
const chainId = mainnet.id;
const token = CbbtcUsdcBlue.loanToken;
const blueBundles = getChainAddress(chainId, 'bundles.blueBundlesV1');
const amount = 10n ** 18n;
const deadline = now + 7_200n;
const vault = new Token({
  address: '0x0000000000000000000000000000000000001001',
  name: 'Vault',
  symbol: 'V',
  decimals: 18,
  eip5267Domain: new Eip5267Domain({
    fields: '0x0f',
    name: 'Vault',
    version: '1',
    chainId: BigInt(chainId),
    verifyingContract: '0x0000000000000000000000000000000000001001',
    salt: `0x${'00'.repeat(32)}`,
    extensions: [],
  }),
});

const blueClient = () =>
  mockBlueChain(CbbtcUsdcBlue, { allowance: 0n, authorized: false, spent: ['loanToken'] }).client;

function midnightClient() {
  const handle = createMockClient(base);
  mockRead(handle, {
    address: midnightAddresses.loanToken,
    abi: erc20Abi,
    functionName: 'allowance',
    result: 0n,
  });
  mockRead(handle, {
    address: getChainAddress(base.id, 'midnight'),
    abi: midnightAbi,
    functionName: 'isAuthorized',
    result: false,
  });
  return handle.client;
}

const offer = Offer.create(midnightBaseOffer());
const chain = BigInt(midnightChainId);
const rootRatification = (ratifier: 'priceRatifierV1' | 'rateRatifierV1') => ({
  ratifier: getChainAddress(midnightChainId, ratifier),
  maker: midnightAddresses.maker,
  root: `0x${'ab'.repeat(32)}` as const,
  isRatified: true,
});

const plan = () => prepareBlueSupply(blueClient(), blueSupplyPlanInput);

/** Standalone prerequisites, EIP-712 payloads and TransactionPlan stages. */
export const requirementFixtures: readonly BuilderFixture[] = [
  {
    // The default deadline counts from the explicit time.
    operation: 'Signature requirements without a deadline',
    now,
    builders: {
      encodeBlueSignatureAuthorization: () =>
        encodeBlueSignatureAuthorization(blueClient(), {
          owner: signerAddress,
          authorized: blueBundles,
          chainId,
          nonce: 7n,
          now,
        }),
      encodeErc20Permit: () =>
        encodeErc20Permit(blueClient(), {
          token,
          owner: signerAddress,
          spender: blueBundles,
          amount,
          chainId,
          nonce: 5n,
          now,
        }),
      getBlueAuthorizationRequirement: () =>
        getBlueAuthorizationRequirement({
          viemClient: blueClient(),
          chainId,
          userAddress: signerAddress,
          supportSignature: true,
          now,
        }),
    },
  },
  {
    operation: 'Signature requirements with a deadline',
    now,
    builders: {
      encodeErc20Permit2SignatureTransfer: () =>
        encodeErc20Permit2SignatureTransfer({
          token,
          spender: blueBundles,
          amount,
          chainId,
          nonce: 1n,
          deadline,
          now,
        }),
      encodeVaultSharesPermit: () =>
        encodeVaultSharesPermit({
          vault,
          version: 'vaultV1',
          spender: getChainAddress(chainId, 'bundles.vaultBundlesV1'),
          owner: signerAddress,
          chainId,
          nonce: 1n,
          deadline,
          now,
        }),
      getBundlesTokenRequirements: () =>
        getBundlesTokenRequirements(blueClient(), {
          token,
          spender: blueBundles,
          amount,
          owner: signerAddress,
          chainId,
          deadline,
          supportSignature: true,
          now,
        }),
      resolveBundlesTokenRequirements: () =>
        resolveBundlesTokenRequirements({
          token,
          spender: blueBundles,
          owner: signerAddress,
          chainId,
          amount,
          deadline,
          state: {
            type: 'permit2SignatureTransfer',
            permit2Allowance: 0n,
            permit2Nonce: 1n,
            nonceBitmap: 0n,
          },
          now,
        }),
    },
  },
  {
    operation: 'Transaction requirements',
    now,
    builders: {
      encodeErc20Approval: () =>
        encodeErc20Approval({ token, spender: blueBundles, amount, chainId }),
      getRequirementsApproval: () =>
        getRequirementsApproval({
          address: token,
          chainId,
          args: { spendAmount: amount, spender: blueBundles },
          allowances: 0n,
        }),
      getMidnightApprovalRequirements: () =>
        getMidnightApprovalRequirements({
          viemClient: midnightClient(),
          chainId: base.id,
          token: midnightAddresses.loanToken,
          owner: midnightAddresses.taker,
          spender: getChainAddress(base.id, 'midnight'),
          amount,
        }),
      getMidnightAuthorizationRequirement: () =>
        getMidnightAuthorizationRequirement({
          viemClient: midnightClient(),
          chainId: base.id,
          owner: midnightAddresses.taker,
          authorized: getChainAddress(base.id, 'midnightBundlesV2'),
        }),
    },
  },
  {
    operation: 'EIP-712 typed data',
    now,
    builders: {
      getAuthorizationTypedData: () =>
        getAuthorizationTypedData(
          {
            authorizer: signerAddress,
            authorized: blueBundles,
            isAuthorized: true,
            nonce: 7n,
            deadline,
          },
          chainId,
        ),
      getPermitTypedData: () =>
        getPermitTypedData(
          {
            erc20: vault,
            owner: signerAddress,
            spender: blueBundles,
            allowance: amount,
            nonce: 5n,
            deadline,
          },
          chainId,
        ),
      getPermit2PermitTypedData: () =>
        getPermit2PermitTypedData(
          { erc20: token, allowance: amount, nonce: 1, deadline, spender: blueBundles },
          chainId,
        ),
      getPermit2TransferFromTypedData: () =>
        getPermit2TransferFromTypedData(
          { erc20: token, allowance: amount, nonce: 1n, deadline, spender: blueBundles },
          chainId,
        ),
      'EcrecoverRatifier.typedData': () =>
        EcrecoverRatifier.typedData({
          tree: Tree.create({ type: 'ecrecover', entries: [offer] }),
          chainId: chain,
        }),
      'EcrecoverRatifierUtils.typedData': () =>
        EcrecoverRatifierUtils.typedData({ tree: Tree.create([offer]), chainId: chain }),
    },
  },
  {
    operation: 'Midnight root ratification',
    now,
    builders: {
      'PriceRatifierV1.encodeSetIsRootRatified': () =>
        PriceRatifierV1.encodeSetIsRootRatified(rootRatification('priceRatifierV1')),
      'RateRatifierV1.encodeSetIsRootRatified': () =>
        RateRatifierV1.encodeSetIsRootRatified(rootRatification('rateRatifierV1')),
    },
  },
  {
    operation: 'Transaction metadata',
    now,
    builders: {
      addTransactionMetadata: () =>
        addTransactionMetadata({ to: token, value: 0n, data: '0x1234' }, metadataAt(now)),
    },
  },
  {
    operation: 'TransactionPlan stages',
    now,
    builders: {
      getPendingSignatureRequests: async () => getPendingSignatureRequests(await plan()),
      applySignatures: async () => applySignatures(await signPlan(await plan()), []),
      parseTransactionPlan: async () =>
        parseTransactionPlan(serializeTransactionPlan(await plan())),
      buildTransactions: async () => buildTransactions(await signPlan(await plan())),
      buildTransaction: async () => {
        const signed = await signPlan(await plan());
        return signed.steps.map((step) => buildTransaction(signed, step));
      },
    },
  },
];
