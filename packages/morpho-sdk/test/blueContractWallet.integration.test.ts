import type { AnvilTestClient } from '@morpho-org/test';

import { getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, createWalletClient, custom, maxUint256, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import { fetchAccrualPosition, fetchMarket } from '../src/blue/fetch.js';
import { morphoViemExtension } from '../src/client/index.js';
import {
  applySignatures,
  buildTransactions,
  isRequirementSignature,
  prepareBlueBorrow,
  prepareBlueSupply,
  prepareBlueSupplyCollateral,
  prepareBlueSupplyCollateralBorrow,
  prepareBlueWithdraw,
  prepareBlueWithdrawCollateral,
} from '../src/index.js';
import { CbbtcUsdcBlue } from './fixtures/blue.js';
import { seedDeadSupply } from './helpers/blue.js';
import {
  CONTRACT_WALLET as WALLET,
  contractSignatures,
  contractWalletAccount,
  contractWalletTest as test,
  expectRejection,
  expectWalletAcceptedSignature,
  sendFromWallet,
  type WalletTx,
} from './helpers/contractWallet.js';

const SUPPLY = parseUnits('1000', 6);
const COLLATERAL = parseUnits('0.01', 8);
const BORROW = parseUnits('100', 6);

type Flow =
  | 'supply'
  | 'supplyCollateral'
  | 'withdraw'
  | 'withdrawCollateral'
  | 'borrow'
  | 'supplyCollateralBorrow';
type Surface = 'entity' | 'plan';
const position = (client: AnvilTestClient) =>
  fetchAccrualPosition(WALLET, CbbtcUsdcBlue.id, client);

/** Returns the prerequisite step types and the transactions to send in order, built with supportSignature false. */
const prepare = async (
  client: AnvilTestClient,
  { surface, flow }: { readonly surface: Surface; readonly flow: Flow },
): Promise<{ prerequisites: string[]; txs: WalletTx[] }> => {
  const market = await fetchMarket(CbbtcUsdcBlue.id, client);
  const positionData = await position(client);
  if (surface === 'entity') {
    const blue = client
      .extend(morphoViemExtension({ supportSignature: false }))
      .morpho.blue(CbbtcUsdcBlue, mainnet.id);
    const common = { userAddress: WALLET, deadline: maxUint256 };
    const action = (() => {
      switch (flow) {
        case 'supply':
          return blue.supply({ ...common, marketData: market, assets: SUPPLY });
        case 'supplyCollateral':
          return blue.supplyCollateral({ ...common, collateralAssets: COLLATERAL });
        case 'withdraw':
          return blue.withdraw({ ...common, positionData, shares: positionData.supplyShares });
        case 'withdrawCollateral':
          return blue.withdrawCollateral({
            ...common,
            positionData,
            collateralAssets: positionData.collateral,
          });
        case 'borrow':
          return blue.borrow({ ...common, positionData, borrowAssets: BORROW });
        case 'supplyCollateralBorrow':
          return blue.supplyCollateralBorrow({
            ...common,
            positionData,
            collateralAssets: COLLATERAL,
            borrowAssets: BORROW,
          });
      }
    })();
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
  const common = {
    chainId: mainnet.id,
    account: WALLET,
    marketId: market.id,
    marketData: { chainId: mainnet.id, market },
    supportSignature: false,
    now: (await client.getBlock()).timestamp,
  };
  const positionSnapshot = { chainId: mainnet.id, position: positionData };
  const plan = await (() => {
    switch (flow) {
      case 'supply':
        return prepareBlueSupply(client, { ...common, assets: SUPPLY });
      case 'supplyCollateral':
        return prepareBlueSupplyCollateral(client, { ...common, collateralAssets: COLLATERAL });
      case 'withdraw':
        return prepareBlueWithdraw(client, {
          ...common,
          positionData: positionSnapshot,
          shares: positionData.supplyShares,
        });
      case 'withdrawCollateral':
        return prepareBlueWithdrawCollateral(client, {
          ...common,
          positionData: positionSnapshot,
          collateralAssets: positionData.collateral,
        });
      case 'borrow':
        return prepareBlueBorrow(client, {
          ...common,
          positionData: positionSnapshot,
          borrowAssets: BORROW,
        });
      case 'supplyCollateralBorrow':
        return prepareBlueSupplyCollateralBorrow(client, {
          ...common,
          positionData: positionSnapshot,
          collateralAssets: COLLATERAL,
          borrowAssets: BORROW,
        });
    }
  })();
  expect(plan.signatureRequests).toEqual([]);
  return {
    prerequisites: plan.steps.slice(0, -1).map(({ action }) => action.type),
    txs: [...buildTransactions(plan)],
  };
};

const balance = (client: AnvilTestClient, erc20: Address) =>
  client.balanceOf({ erc20, owner: WALLET });

describe.each(['entity', 'plan'] as const)('%s', (surface) => {
  const authorization = surface === 'entity' ? 'blueAuthorization' : 'morphoAuthorization';

  test('contract wallet with supportSignature false: supply then withdraw by approval and on-chain authorization', async ({
    client,
  }) => {
    const usdc = CbbtcUsdcBlue.loanToken;
    await seedDeadSupply({
      client,
      chainId: mainnet.id,
      market: CbbtcUsdcBlue,
    });
    await client.deal({ erc20: usdc, account: WALLET, amount: SUPPLY });

    const supply = await prepare(client, { surface, flow: 'supply' });
    expect(supply.prerequisites).toEqual(['erc20Approval']);
    await sendFromWallet(client, supply.txs);
    const supplied = await position(client);
    expect(supplied.supplyShares).toBeGreaterThan(0n);
    expect(supplied.supplyAssets).toBeGreaterThanOrEqual(SUPPLY - 1n);
    expect(await balance(client, usdc)).toBe(0n);

    const withdraw = await prepare(client, { surface, flow: 'withdraw' });
    expect(withdraw.prerequisites).toEqual([authorization]);
    await sendFromWallet(client, withdraw.txs);
    expect((await position(client)).supplyShares).toBe(0n);
    expect(await balance(client, usdc)).toBeGreaterThanOrEqual(SUPPLY - 1n);
  });

  test('contract wallet with supportSignature false: supplyCollateral then withdrawCollateral', async ({
    client,
  }) => {
    const cbbtc = CbbtcUsdcBlue.collateralToken;
    await client.deal({ erc20: cbbtc, account: WALLET, amount: COLLATERAL });

    const supply = await prepare(client, { surface, flow: 'supplyCollateral' });
    expect(supply.prerequisites).toEqual(['erc20Approval']);
    await sendFromWallet(client, supply.txs);
    expect((await position(client)).collateral).toBe(COLLATERAL);
    expect(await balance(client, cbbtc)).toBe(0n);

    const withdraw = await prepare(client, {
      surface,
      flow: 'withdrawCollateral',
    });
    expect(withdraw.prerequisites).toEqual([authorization]);
    await sendFromWallet(client, withdraw.txs);
    expect((await position(client)).collateral).toBe(0n);
    expect(await balance(client, cbbtc)).toBe(COLLATERAL);
  });

  test.for(contractSignatures)(
    'contract wallet with supportSignature true: supply rejects the permit signed by $wallet before any transaction',
    async ({ wrap, rejects }, { client }) => {
      const usdc = CbbtcUsdcBlue.loanToken;
      await seedDeadSupply({
        client,
        chainId: mainnet.id,
        market: CbbtcUsdcBlue,
      });
      await client.deal({ erc20: usdc, account: WALLET, amount: SUPPLY });
      const walletAccount = contractWalletAccount(wrap);
      const blockBefore = await client.getBlockNumber({ cacheTime: 0 });

      let rejection: unknown;
      if (surface === 'entity') {
        const blue = client
          .extend(morphoViemExtension({ supportSignature: true }))
          .morpho.blue(CbbtcUsdcBlue, mainnet.id);
        const action = blue.supply({
          userAddress: WALLET,
          marketData: await blue.getMarketData(),
          assets: SUPPLY,
          deadline: maxUint256,
        });
        const requirements = await action.getRequirements();
        expect(requirements.map(({ action: step }) => step.type)).toEqual(['permit']);
        const [permit] = requirements;
        assert(permit !== undefined && isRequirementSignature(permit));
        const walletClient = createWalletClient({
          account: walletAccount,
          chain: mainnet,
          transport: custom(client),
        });
        rejection = await permit.sign(walletClient, WALLET).catch((cause: unknown) => cause);
        await expectWalletAcceptedSignature(client, walletAccount, permit.action.typedData);
      } else {
        const market = await fetchMarket(CbbtcUsdcBlue.id, client);
        const plan = await prepareBlueSupply(client, {
          chainId: mainnet.id,
          account: WALLET,
          marketId: market.id,
          marketData: { chainId: mainnet.id, market },
          assets: SUPPLY,
          supportSignature: true,
          now: (await client.getBlock()).timestamp,
        });
        expect(plan.steps.map(({ action }) => action.type)).toEqual(['blueSupply']);
        const [permit] = plan.signatureRequests;
        assert(permit?.kind === 'permit');
        expect(permit.args.spender).toBe(getChainAddress(mainnet.id, 'bundles.blueBundlesV1'));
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
      expect(await balance(client, usdc)).toBe(SUPPLY);
    },
  );
  test('contract wallet with supportSignature false: supplyCollateralBorrow by approval and on-chain authorization, then borrow more', async ({
    client,
  }) => {
    const { collateralToken: cbbtc, loanToken: usdc } = CbbtcUsdcBlue;
    await client.deal({ erc20: cbbtc, account: WALLET, amount: COLLATERAL });

    const supplyBorrow = await prepare(client, { surface, flow: 'supplyCollateralBorrow' });
    expect(supplyBorrow.prerequisites).toEqual(['erc20Approval', authorization]);
    await sendFromWallet(client, supplyBorrow.txs);
    const opened = await position(client);
    expect(opened.collateral).toBe(COLLATERAL);
    expect(opened.borrowShares).toBeGreaterThan(0n);
    expect(await balance(client, cbbtc)).toBe(0n);
    expect(await balance(client, usdc)).toBe(BORROW);

    const borrow = await prepare(client, { surface, flow: 'borrow' });
    expect(borrow.prerequisites).toEqual([]);
    await sendFromWallet(client, borrow.txs);
    expect((await position(client)).borrowShares).toBeGreaterThan(opened.borrowShares);
    expect(await balance(client, usdc)).toBe(2n * BORROW);
  });

  test('contract wallet with supportSignature false: supplyCollateral then borrow by on-chain authorization', async ({
    client,
  }) => {
    const { collateralToken: cbbtc, loanToken: usdc } = CbbtcUsdcBlue;
    await client.deal({ erc20: cbbtc, account: WALLET, amount: COLLATERAL });
    await sendFromWallet(
      client,
      (await prepare(client, { surface, flow: 'supplyCollateral' })).txs,
    );

    const borrow = await prepare(client, { surface, flow: 'borrow' });
    expect(borrow.prerequisites).toEqual([authorization]);
    await sendFromWallet(client, borrow.txs);
    const borrowed = await position(client);
    expect(borrowed.collateral).toBe(COLLATERAL);
    expect(borrowed.borrowShares).toBeGreaterThan(0n);
    expect(borrowed.borrowAssets).toBeGreaterThanOrEqual(BORROW);
    expect(await balance(client, usdc)).toBe(BORROW);
  });

  test.for(contractSignatures)(
    'contract wallet with supportSignature true: borrow rejects the Morpho authorization signed by $wallet before any transaction',
    async ({ wrap, rejects }, { client }) => {
      const { collateralToken: cbbtc, loanToken: usdc } = CbbtcUsdcBlue;
      await client.deal({ erc20: cbbtc, account: WALLET, amount: COLLATERAL });
      await sendFromWallet(
        client,
        (await prepare(client, { surface, flow: 'supplyCollateral' })).txs,
      );
      const walletAccount = contractWalletAccount(wrap);
      const positionData = await position(client);
      const blockBefore = await client.getBlockNumber({ cacheTime: 0 });

      let rejection: unknown;
      if (surface === 'entity') {
        const blue = client
          .extend(morphoViemExtension({ supportSignature: true }))
          .morpho.blue(CbbtcUsdcBlue, mainnet.id);
        const action = blue.borrow({
          userAddress: WALLET,
          positionData,
          borrowAssets: BORROW,
          deadline: maxUint256,
        });
        const requirements = await action.getRequirements();
        expect(requirements.map(({ action: step }) => step.type)).toEqual(['authorization']);
        const [signatureRequirement] = requirements;
        assert(signatureRequirement !== undefined && isRequirementSignature(signatureRequirement));
        const walletClient = createWalletClient({
          account: walletAccount,
          chain: mainnet,
          transport: custom(client),
        });
        rejection = await signatureRequirement
          .sign(walletClient, WALLET)
          .catch((cause: unknown) => cause);
        await expectWalletAcceptedSignature(
          client,
          walletAccount,
          signatureRequirement.action.typedData,
        );
      } else {
        const market = await fetchMarket(CbbtcUsdcBlue.id, client);
        const plan = await prepareBlueBorrow(client, {
          chainId: mainnet.id,
          account: WALLET,
          marketId: market.id,
          marketData: { chainId: mainnet.id, market },
          positionData: { chainId: mainnet.id, position: positionData },
          borrowAssets: BORROW,
          supportSignature: true,
          now: (await client.getBlock()).timestamp,
        });
        expect(plan.steps.map(({ action }) => action.type)).toEqual(['blueBorrow']);
        const [request] = plan.signatureRequests;
        assert(request?.kind === 'morphoAuthorization');
        const signature = await walletAccount.signTypedData(request.typedData);
        try {
          applySignatures(plan, [{ id: request.id, signature }]);
        } catch (cause) {
          rejection = cause;
        }
        await expectWalletAcceptedSignature(client, walletAccount, request.typedData);
      }

      expectRejection(rejection, rejects[surface]);
      expect(await client.getBlockNumber({ cacheTime: 0 })).toBe(blockBefore);
      expect((await position(client)).borrowShares).toBe(0n);
      expect(await balance(client, usdc)).toBe(0n);
    },
  );
});
