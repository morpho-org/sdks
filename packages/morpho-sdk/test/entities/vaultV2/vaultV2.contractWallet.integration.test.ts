import type { AnvilTestClient } from '@morpho-org/test';

import { Token } from '@morpho-org/blue-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import {
  type Address,
  createWalletClient,
  custom,
  erc20Abi,
  isAddressEqual,
  parseUnits,
} from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import { fetchAccrualVaultV2 } from '../../../src/fetch.js';
import {
  applySignatures,
  buildTransactions,
  isRequirementSignature,
  morphoViemExtension,
  prepareVaultV2Deposit,
  prepareVaultV2Redeem,
  prepareVaultV2Withdraw,
  type TransactionPlan,
} from '../../../src/index.js';
import { KeyrockUsdcVaultV2 } from '../../fixtures/vaultV2.js';
import {
  CONTRACT_WALLET as WALLET,
  contractSignatures,
  contractWalletAccount,
  contractWalletTest as test,
  expectRejection,
  expectWalletAcceptedSignature,
  sendFromWallet,
  type WalletTx,
} from '../../helpers/contractWallet.js';

const { address: VAULT, asset: USDC } = KeyrockUsdcVaultV2;
const DEPOSIT = parseUnits('100', 6);
const WITHDRAWAL = parseUnits('40', 6);

type Surface = 'entity' | 'plan';
type Flow =
  | { readonly type: 'deposit'; readonly assets: bigint }
  | { readonly type: 'withdraw'; readonly assets: bigint }
  | { readonly type: 'redeem'; readonly shares: bigint };
const balance = (client: AnvilTestClient, erc20: Address) =>
  client.readContract({ address: erc20, abi: erc20Abi, functionName: 'balanceOf', args: [WALLET] });

const entityAction = (client: AnvilTestClient, supportSignature: boolean, flow: Flow) => {
  const vault = client
    .extend(morphoViemExtension({ supportSignature }))
    .morpho.vaultV2(VAULT, mainnet.id);
  return {
    vault,
    build: async () => {
      const now = await client.timestamp();
      switch (flow.type) {
        case 'deposit':
          return vault.deposit({
            userAddress: WALLET,
            vaultData: await vault.getData(),
            amount: flow.assets,
            now,
          });
        case 'withdraw':
          return vault.withdraw({
            userAddress: WALLET,
            vaultData: await vault.getData(),
            amount: flow.assets,
            now,
          });
        case 'redeem':
          return vault.redeem({ userAddress: WALLET, shares: flow.shares, now });
      }
    },
  };
};

const preparePlan = async (
  client: AnvilTestClient,
  supportSignature: boolean,
  flow: Flow,
): Promise<TransactionPlan> => {
  const common = {
    chainId: mainnet.id,
    account: WALLET,
    supportSignature,
    now: await client.timestamp(),
  };
  switch (flow.type) {
    case 'deposit':
      return prepareVaultV2Deposit(client, {
        ...common,
        vault: await fetchAccrualVaultV2(VAULT, client),
        assets: flow.assets,
      });
    case 'withdraw':
      return prepareVaultV2Withdraw(client, {
        ...common,
        vault: await fetchAccrualVaultV2(VAULT, client),
        assets: flow.assets,
      });
    case 'redeem':
      return prepareVaultV2Redeem(client, {
        ...common,
        shareToken: new Token({ address: VAULT }),
        shares: flow.shares,
      });
  }
};

/** Returns the prerequisite step types and the transactions to send in order, built with supportSignature false. */
const prepare = async (
  client: AnvilTestClient,
  surface: Surface,
  flow: Flow,
): Promise<{ prerequisites: string[]; txs: WalletTx[] }> => {
  if (surface === 'entity') {
    const action = await entityAction(client, false, flow).build();
    const requirements = await action.getRequirements();
    expect(requirements.some(isRequirementSignature)).toBe(false);
    return {
      prerequisites: requirements.map(({ action: step }) => step.type),
      txs: [
        ...requirements.flatMap((requirement) =>
          isRequirementSignature(requirement) ? [] : [requirement],
        ),
        action.buildTx(),
      ],
    };
  }
  const plan = await preparePlan(client, false, flow);
  expect(plan.signatureRequests).toEqual([]);
  return {
    prerequisites: plan.steps.slice(0, -1).map(({ action }) => action.type),
    txs: [...buildTransactions(plan)],
  };
};

/** Funds the wallet and deposits through it by approval, returning the shares it holds. */
const depositFromWallet = async (client: AnvilTestClient, surface: Surface) => {
  await client.deal({ erc20: USDC, account: WALLET, amount: DEPOSIT });
  const deposit = await prepare(client, surface, { type: 'deposit', assets: DEPOSIT });
  expect(deposit.prerequisites).toEqual(['erc20Approval']);
  await sendFromWallet(client, deposit.txs);
  expect(await balance(client, USDC)).toBe(0n);
  const shares = await balance(client, VAULT);
  expect(shares).toBeGreaterThan(0n);
  return shares;
};

const permitFlows = [
  { flow: 'deposit', token: 'USDC', planAction: 'vaultV2Deposit' },
  { flow: 'withdraw', token: 'share', planAction: 'vaultV2Withdraw' },
  { flow: 'redeem', token: 'share', planAction: 'vaultV2Redeem' },
] as const;

describe.each(['entity', 'plan'] as const)('MorphoVaultV2 contract wallet: %s', (surface) => {
  test('supportSignature false: deposit by approval, withdraw by share approval, then redeem the rest', async ({
    client,
  }) => {
    const shares = await depositFromWallet(client, surface);

    const withdraw = await prepare(client, surface, { type: 'withdraw', assets: WITHDRAWAL });
    expect(withdraw.prerequisites).toEqual(['erc20Approval']);
    await sendFromWallet(client, withdraw.txs);
    expect(await balance(client, USDC)).toBe(WITHDRAWAL);
    const remaining = await balance(client, VAULT);
    expect(remaining).toBeGreaterThan(0n);
    expect(remaining).toBeLessThan(shares);
    expect(
      await client.readContract({
        address: VAULT,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [WALLET, getChainAddress(mainnet.id, 'bundles.vaultBundlesV1')],
      }),
    ).toBeGreaterThan(0n);

    const redeem = await prepare(client, surface, { type: 'redeem', shares: remaining });
    expect(redeem.prerequisites).toEqual([]);
    await sendFromWallet(client, redeem.txs);
    expect(await balance(client, VAULT)).toBe(0n);
    expect(await balance(client, USDC)).toBeGreaterThanOrEqual(DEPOSIT - 2n);
  });

  test('supportSignature false: deposit, then redeem all shares by share approval', async ({
    client,
  }) => {
    const shares = await depositFromWallet(client, surface);

    const redeem = await prepare(client, surface, { type: 'redeem', shares });
    expect(redeem.prerequisites).toEqual(['erc20Approval']);
    await sendFromWallet(client, redeem.txs);
    expect(await balance(client, VAULT)).toBe(0n);
    expect(await balance(client, USDC)).toBeGreaterThanOrEqual(DEPOSIT - 2n);
  });

  describe.each(permitFlows)('$flow', ({ flow: flowType, token, planAction }) => {
    test.for(contractSignatures)(
      `supportSignature true: rejects the ${token} permit signed by $wallet before any transaction`,
      async ({ wrap, rejects }, { client }) => {
        let shares = 0n;
        if (flowType === 'deposit') {
          await client.deal({ erc20: USDC, account: WALLET, amount: DEPOSIT });
        } else {
          shares = await depositFromWallet(client, surface);
        }
        const flow: Flow =
          flowType === 'redeem'
            ? { type: 'redeem', shares }
            : { type: flowType, assets: flowType === 'deposit' ? DEPOSIT : WITHDRAWAL };
        const permitToken = flowType === 'deposit' ? USDC : VAULT;
        const spender = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');
        const walletAccount = contractWalletAccount(wrap);
        const before = {
          block: await client.getBlockNumber({ cacheTime: 0 }),
          usdc: await balance(client, USDC),
          shares: await balance(client, VAULT),
        };

        let rejection: unknown;
        if (surface === 'entity') {
          const action = await entityAction(client, true, flow).build();
          const requirements = await action.getRequirements();
          expect(requirements.map(({ action: step }) => step.type)).toEqual(['permit']);
          const [permit] = requirements;
          assert(permit !== undefined && isRequirementSignature(permit));
          expect(permit.action).toMatchObject({ type: 'permit', args: { spender } });
          expect(permit.action.typedData.domain?.verifyingContract).toBe(permitToken);
          const walletClient = createWalletClient({
            account: walletAccount,
            chain: mainnet,
            transport: custom(client),
          });
          rejection = await permit.sign(walletClient, WALLET).catch((cause: unknown) => cause);
          await expectWalletAcceptedSignature(client, walletAccount, permit.action.typedData);
        } else {
          const plan = await preparePlan(client, true, flow);
          expect(plan.steps.map(({ action }) => action.type)).toEqual([planAction]);
          const [permit] = plan.signatureRequests;
          assert(permit?.kind === 'permit');
          expect(isAddressEqual(permit.args.spender, spender)).toBe(true);
          expect(permit.typedData.domain?.verifyingContract).toBe(permitToken);
          const signature = await walletAccount.signTypedData(permit.typedData);
          try {
            applySignatures(plan, [{ id: permit.id, signature }]);
          } catch (cause) {
            rejection = cause;
          }
          await expectWalletAcceptedSignature(client, walletAccount, permit.typedData);
        }

        expectRejection(rejection, rejects[surface]);
        expect(await client.getBlockNumber({ cacheTime: 0 })).toBe(before.block);
        expect(await balance(client, USDC)).toBe(before.usdc);
        expect(await balance(client, VAULT)).toBe(before.shares);
      },
    );
  });
});
