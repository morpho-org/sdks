import type { AnvilTestClient } from '@morpho-org/test';

import { vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress, MathLib } from '@morpho-org/morpho-ts';
import {
  type Address,
  createWalletClient,
  custom,
  decodeFunctionData,
  erc20Abi,
  isAddressEqual,
  maxUint256,
  parseEventLogs,
  parseUnits,
} from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import { vaultExitBundlesV1Abi } from '../../../src/abis.js';
import {
  applySignatures,
  buildTransactions,
  isRequirementApproval,
  isRequirementSignature,
  morphoViemExtension,
  prepareVaultV2ForceWithdraw,
  previewVaultV2ForceWithdraw,
} from '../../../src/index.js';
import { CbbtcUsdcBlue, WbtcUsdcSourceMarket } from '../../fixtures/blue.js';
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
import { withChainTimestamp } from '../../helpers/time.js';
import { setUpSingleAdapterVaultV2 } from '../../helpers/vaultV2.js';

const USDC: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const ONE_PERCENT = parseUnits('0.01', 18);
const EXIT_ASSETS = parseUnits('900', 6);

const balanceOf = (client: AnvilTestClient, erc20: Address, owner: Address) =>
  client.readContract({ address: erc20, abi: erc20Abi, functionName: 'balanceOf', args: [owner] });

/**
 * Deploys a two-market Vault V2 with a force-deallocate penalty, moves all of the deposit's shares to
 * the contract wallet. The reference time is the fork's own, so every run gets the same quote.
 */
const setUpWalletShares = async (client: AnvilTestClient) => {
  const { vault, adapter, depositAndAllocate } = await setUpSingleAdapterVaultV2(client, {
    asset: USDC,
    markets: [CbbtcUsdcBlue, WbtcUsdcSourceMarket],
    forceDeallocatePenalty: ONE_PERCENT,
  });
  await depositAndAllocate({
    assets: parseUnits('1000', 6),
    perMarket: [
      { market: CbbtcUsdcBlue, assets: parseUnits('600', 6) },
      { market: WbtcUsdcSourceMarket, assets: parseUnits('400', 6) },
    ],
  });
  const shares = await balanceOf(client, vault, client.account.address);
  await client.waitForTransactionReceipt({
    hash: await client.writeContract({
      address: vault,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [WALLET, shares],
    }),
  });
  const now = await client.timestamp();
  return { vault, adapter, shares, now, deadline: now + 7_200n };
};

describe.each(['entity', 'plan'] as const)(
  'MorphoVaultV2.forceWithdraw contract wallet: %s',
  (surface) => {
    test('supportSignature false: approves shares from the wallet, then force-withdraws to it', async ({
      client,
    }) => {
      const bundle = getChainAddress(mainnet.id, 'bundles.vaultExitBundlesV1');
      const {
        vault: vaultAddress,
        adapter,
        shares,
        now,
        deadline,
      } = await setUpWalletShares(client);
      const vault = client
        .extend(morphoViemExtension({ supportSignature: false }))
        .morpho.vaultV2(vaultAddress, mainnet.id);
      const vaultData = await vault.getData();

      let prerequisites: string[];
      let txs: WalletTx[];
      let minSharePriceE27: bigint;
      if (surface === 'entity') {
        const exit = withChainTimestamp(now, () =>
          vault.forceWithdraw({
            exitAssets: EXIT_ASSETS,
            vaultData,
            userAddress: WALLET,
            deadline,
            now,
          }),
        );
        const requirements = await withChainTimestamp(now, () => exit.getRequirements());
        expect(requirements.some(isRequirementSignature)).toBe(false);
        const [approval] = requirements;
        assert(requirements.length === 1 && isRequirementApproval(approval));
        expect(isAddressEqual(approval.to, vaultAddress)).toBe(true);
        expect(isAddressEqual(approval.action.args.spender, bundle)).toBe(true);
        expect(approval.action.args.amount).toBe(maxUint256);
        const tx = exit.buildTx();
        expect(isAddressEqual(tx.to, bundle)).toBe(true);
        prerequisites = requirements.map(({ action }) => action.type);
        txs = [approval, tx];
        minSharePriceE27 = tx.action.args.minSharePriceE27;
      } else {
        const plan = await prepareVaultV2ForceWithdraw(client, {
          chainId: mainnet.id,
          account: WALLET,
          assets: EXIT_ASSETS,
          vault: vaultData,
          expiresAt: Number(deadline),
          supportSignature: false,
          now,
        });
        expect(plan.signatureRequests).toEqual([]);
        expect(plan.steps.map(({ action }) => action.type)).toEqual([
          'erc20Approval',
          'vaultV2ForceWithdraw',
        ]);
        expect(plan.steps[0]?.action).toMatchObject({
          inputs: { spender: bundle, shares: maxUint256 },
        });
        const exitStep = plan.steps[1]?.action;
        assert(exitStep?.type === 'vaultV2ForceWithdraw');
        expect(isAddressEqual(exitStep.inputs.account, WALLET)).toBe(true);
        prerequisites = plan.steps.slice(0, -1).map(({ action }) => action.type);
        txs = [...buildTransactions(plan)];
        minSharePriceE27 = exitStep.inputs.minSharePriceE27;
      }
      expect(prerequisites).toEqual(['erc20Approval']);
      const exitTx = txs.at(-1);
      assert(exitTx !== undefined);
      const forwarded = decodeFunctionData({ abi: vaultExitBundlesV1Abi, data: exitTx.data });
      assert(forwarded.functionName === 'vaultExitBundlesV1ForceWithdrawVaultV2');
      expect(forwarded.args[3]).toBeGreaterThan(0n);
      expect(forwarded.args[3]).toBe(minSharePriceE27);

      const preview = previewVaultV2ForceWithdraw(vaultData, {
        requestedExitAssets: EXIT_ASSETS,
        timestamp: now,
      });
      assert(preview != null);
      const ownerAssetsBefore = await balanceOf(client, USDC, client.account.address);
      const [, exitReceipt] = await sendFromWallet(client, txs);
      assert(exitReceipt !== undefined);

      const deallocations = parseEventLogs({
        abi: vaultV2Abi,
        logs: exitReceipt.logs,
        eventName: 'ForceDeallocate',
      });
      expect(deallocations.length).toBeGreaterThan(0);
      expect(deallocations.every(({ args }) => isAddressEqual(args.adapter, adapter))).toBe(true);
      expect(deallocations.every(({ args }) => isAddressEqual(args.onBehalf, WALLET))).toBe(true);
      expect(deallocations.reduce((total, { args }) => total + args.assets, 0n)).toBe(
        EXIT_ASSETS - preview.penaltyAssets,
      );

      const sharesBurnt = shares - (await balanceOf(client, vaultAddress, WALLET));
      expect(sharesBurnt).toBeGreaterThan(0n);
      expect(await balanceOf(client, USDC, WALLET)).toBe(preview.netAssets);
      expect(await balanceOf(client, USDC, client.account.address)).toBe(ownerAssetsBefore);
      expect((preview.netAssets * MathLib.RAY) / sharesBurnt).toBeGreaterThanOrEqual(
        minSharePriceE27,
      );
    });

    test.for(contractSignatures)(
      'supportSignature true: rejects the share permit signed by $wallet before any transaction',
      async ({ wrap, rejects }, { client }) => {
        const bundle = getChainAddress(mainnet.id, 'bundles.vaultExitBundlesV1');
        const { vault: vaultAddress, shares, now, deadline } = await setUpWalletShares(client);
        const vault = client
          .extend(morphoViemExtension({ supportSignature: true }))
          .morpho.vaultV2(vaultAddress, mainnet.id);
        const vaultData = await vault.getData();
        const walletAccount = contractWalletAccount(wrap);
        const blockBefore = await client.getBlockNumber({ cacheTime: 0 });

        let rejection: unknown;
        if (surface === 'entity') {
          const exit = withChainTimestamp(now, () =>
            vault.forceWithdraw({
              exitAssets: EXIT_ASSETS,
              vaultData,
              userAddress: WALLET,
              deadline,
              now,
            }),
          );
          const requirements = await withChainTimestamp(now, () => exit.getRequirements());
          expect(requirements.map(({ action }) => action.type)).toEqual(['permit']);
          const [permit] = requirements;
          assert(permit !== undefined && isRequirementSignature(permit));
          expect(permit.action).toMatchObject({ type: 'permit', args: { spender: bundle } });
          const walletClient = createWalletClient({
            account: walletAccount,
            chain: mainnet,
            transport: custom(client),
          });
          rejection = await withChainTimestamp(now, () => permit.sign(walletClient, WALLET)).catch(
            (cause: unknown) => cause,
          );
          await expectWalletAcceptedSignature(client, walletAccount, permit.action.typedData);
        } else {
          const plan = await prepareVaultV2ForceWithdraw(client, {
            chainId: mainnet.id,
            account: WALLET,
            assets: EXIT_ASSETS,
            vault: vaultData,
            expiresAt: Number(deadline),
            supportSignature: true,
            now,
          });
          expect(plan.steps.map(({ action }) => action.type)).toEqual(['vaultV2ForceWithdraw']);
          const [permit] = plan.signatureRequests;
          assert(permit?.kind === 'permit');
          expect(isAddressEqual(permit.args.spender, bundle)).toBe(true);
          expect(isAddressEqual(permit.typedData.message.owner as Address, WALLET)).toBe(true);
          const signature = await walletAccount.signTypedData(permit.typedData);
          try {
            applySignatures(plan, [{ id: permit.id, signature }]);
          } catch (cause) {
            rejection = cause;
          }
          await expectWalletAcceptedSignature(client, walletAccount, permit.typedData);
        }

        expectRejection(rejection, rejects[surface]);
        expect(await client.getBlockNumber({ cacheTime: 0 })).toBe(blockBefore);
        expect(await balanceOf(client, vaultAddress, WALLET)).toBe(shares);
        expect(await balanceOf(client, USDC, WALLET)).toBe(0n);
      },
    );
  },
);
