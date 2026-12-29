import type { AnvilTestClient } from '@morpho-org/test';

import { DEFAULT_SLIPPAGE_TOLERANCE, MathLib, marketParamsAbi } from '@morpho-org/blue-sdk';
import { blueAbi, vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import { type Address, encodeAbiParameters, erc4626Abi, maxUint256, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import {
  type ActionRequirement,
  computeVaultMaxShareAllowance,
  InputExceedsMaxError,
  isRequirementApproval,
  MAX_SLIPPAGE_TOLERANCE,
  morphoViemExtension,
} from '../../src/index.js';
import { CbbtcUsdcBlue } from '../fixtures/blue.js';
import { SteakhouseUsdcVaultV1 } from '../fixtures/vaultV1.js';
import { vaultBundlesV1Test as test } from '../helpers/vaultBundlesV1.js';
import { seedVaultV2DeadDeposits, setUpSingleAdapterVaultV2 } from '../helpers/vaultV2.js';
import { expectRevert, mover, pct, warpTo } from './drift.js';

const usdc = SteakhouseUsdcVaultV1.asset;
const amount = parseUnits('1000', 6);
const blue = getChainAddress(mainnet.id, 'blue');

const sendApprovals = async (
  client: AnvilTestClient,
  requirements: readonly ActionRequirement[],
) => {
  for (const requirement of requirements) {
    if (!isRequirementApproval(requirement)) {
      throw new Error('Expected only approvals');
    }
    await client.sendTransaction(requirement);
  }
};

/** Raises a Vault V1's share price by the WAD-scaled fraction `rise`: `mover` supplies its first market on its behalf. */
const raiseVaultV1Price = async (
  client: AnvilTestClient,
  { vault, rise }: { readonly vault: Address; readonly rise: bigint },
) => {
  const data = await client
    .extend(morphoViemExtension())
    .morpho.vaultV1(vault, mainnet.id)
    .getData();
  const { timestamp } = await client.getBlock();
  // The vault mints its performance fee on the donation, so grow it for the price to rise by `rise` net of the fee.
  const assets = MathLib.mulDivUp(
    data.accrueInterest(timestamp).totalAssets,
    rise,
    MathLib.WAD - data.fee,
  );
  const allocation = [...data.allocations.values()].find(
    ({ position }) => position.supplyShares > 0n && position.market.totalBorrowAssets > 0n,
  );
  if (allocation === undefined) {
    throw new Error('Expected a vault with a supplied market');
  }
  await client.impersonateAccount({ address: mover });
  await client.setBalance({ address: mover, value: parseUnits('1', 18) });
  await client.deal({ erc20: data.asset, account: mover, amount: assets });
  await client.approve({ account: mover, address: data.asset, args: [blue, maxUint256] });
  await client.writeContract({
    account: mover,
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [allocation.position.market.params, assets, 0n, vault, '0x'],
  });
};

/** The highest growth rate a Vault V2 accepts, 200% a year, so a donation raises its price within hours. */
const maxRate = parseUnits('2', 18) / Time.s.from.d(365n);

/** Deploys a Vault V2 where the test account holds 2,000 USDC, `idle` of it unallocated. */
const setUpVaultV2 = async (
  client: AnvilTestClient,
  {
    idle,
    forceDeallocatePenalty,
  }: { readonly idle: bigint; readonly forceDeallocatePenalty?: bigint },
) => {
  const {
    vault: address,
    adapter,
    depositAndAllocate,
  } = await setUpSingleAdapterVaultV2(client, {
    asset: usdc,
    markets: [CbbtcUsdcBlue],
    maxRate,
    forceDeallocatePenalty,
  });
  await depositAndAllocate({
    assets: amount * 2n,
    perMarket: [{ market: CbbtcUsdcBlue, assets: amount * 2n - idle }],
  });
  const vault = client.extend(morphoViemExtension()).morpho.vaultV2(address, mainnet.id);
  return { address, adapter, vault };
};

/** Adds the WAD-scaled `share` of a Vault V2's total assets to its idle balance, or removes it when negative. */
const changeAssets = async (
  client: AnvilTestClient,
  { vault, share }: { readonly vault: Address; readonly share: bigint },
) => {
  const [idle, totalAssets] = await Promise.all([
    client.balanceOf({ erc20: usdc, owner: vault }),
    client.readContract({ address: vault, abi: erc4626Abi, functionName: 'totalAssets' }),
  ]);
  await client.deal({
    erc20: usdc,
    account: vault,
    amount: idle + (totalAssets * share) / MathLib.WAD,
  });
};

const defaultTolerance = {
  constant: 'DEFAULT_SLIPPAGE_TOLERANCE',
  slippageTolerance: undefined,
  within: '0.028',
  beyond: '0.032',
} as const;
const maxTolerance = {
  constant: 'MAX_SLIPPAGE_TOLERANCE',
  slippageTolerance: MAX_SLIPPAGE_TOLERANCE,
  within: '9.9',
  beyond: '10.1',
} as const;

describe('deposit', () => {
  for (const { constant, slippageTolerance, within, beyond } of [defaultTolerance, maxTolerance]) {
    test(`[${constant}] a Vault V1 deposit lands after a ${within}% share-price rise and reverts with SlippageExceeded after ${beyond}%`, async ({
      client,
    }) => {
      const vault = client
        .extend(morphoViemExtension())
        .morpho.vaultV1(SteakhouseUsdcVaultV1.address, mainnet.id);
      const { timestamp: now } = await client.getBlock();
      await client.deal({ erc20: usdc, amount });
      const deposit = vault.deposit({
        now,
        amount,
        userAddress: client.account.address,
        vaultData: await vault.getData(),
        deadline: now + 60n,
        slippageTolerance,
      });
      await sendApprovals(client, await deposit.getRequirements());
      const tx = deposit.buildTx();
      const snapshot = await client.snapshot();

      await raiseVaultV1Price(client, { vault: SteakhouseUsdcVaultV1.address, rise: pct(beyond) });
      await expectRevert(client, { tx, error: 'SlippageExceeded()' });

      await client.revert({ id: snapshot });
      await raiseVaultV1Price(client, { vault: SteakhouseUsdcVaultV1.address, rise: pct(within) });
      await client.sendTransaction(tx);
    });
  }

  test('[VAULT_DEPOSIT_MAX_DEADLINE_SECONDS] a Vault V1 deposit at the default tolerance lands after a week of interest, and reverts with DeadlinePassed one second later', async ({
    client,
  }) => {
    const vault = client
      .extend(morphoViemExtension())
      .morpho.vaultV1(SteakhouseUsdcVaultV1.address, mainnet.id);
    const { timestamp: now } = await client.getBlock();
    const deadline = now + Time.s.from.d(7n);
    await client.deal({ erc20: usdc, amount });
    const params = {
      now,
      amount,
      userAddress: client.account.address,
      vaultData: await vault.getData(),
      deadline,
    };
    expect(() => vault.deposit({ ...params, deadline: deadline + 1n })).toThrow(
      InputExceedsMaxError,
    );
    const deposit = vault.deposit(params);
    await sendApprovals(client, await deposit.getRequirements());
    const tx = deposit.buildTx();
    const snapshot = await client.snapshot();

    await warpTo(client, deadline + 1n);
    await expectRevert(client, { tx, error: 'DeadlinePassed()' });

    await client.revert({ id: snapshot });
    await client.setNextBlockTimestamp({ timestamp: deadline });
    await client.sendTransaction(tx);
  });

  for (const flow of ['deposit', 'migrateToV2'] as const) {
    const { constant, within, beyond } = defaultTolerance;
    test(`[${constant}] a ${flow} into a Vault V2 lands after a ${within}% share-price rise and reverts with SlippageExceeded after ${beyond}%`, async ({
      client,
    }) => {
      const { address, vault } = await setUpVaultV2(client, { idle: amount });
      const targetVault = await seedVaultV2DeadDeposits(client, vault);
      const { timestamp: now } = await client.getBlock();
      const common = {
        now,
        userAddress: client.account.address,
        deadline: now + Time.s.from.d(1n),
      };
      const source = client
        .extend(morphoViemExtension())
        .morpho.vaultV1(SteakhouseUsdcVaultV1.address, mainnet.id);
      const shares = parseUnits('500', 18);
      await client.deal(
        flow === 'deposit'
          ? { erc20: usdc, amount }
          : { erc20: SteakhouseUsdcVaultV1.address, amount: shares },
      );
      const action =
        flow === 'deposit'
          ? vault.deposit({ ...common, amount, vaultData: targetVault })
          : source.migrateToV2({
              ...common,
              shares,
              sourceVault: await source.getData(),
              targetVault,
            });
      await sendApprovals(client, await action.getRequirements());
      const tx = action.buildTx();
      const snapshot = await client.snapshot();

      await changeAssets(client, { vault: address, share: pct(beyond) });
      await warpTo(client, common.deadline);
      await expectRevert(client, { tx, error: 'SlippageExceeded()' });

      await client.revert({ id: snapshot });
      await changeAssets(client, { vault: address, share: pct(within) });
      await client.setNextBlockTimestamp({ timestamp: common.deadline });
      await client.sendTransaction(tx);
    });
  }
});

describe('exit', () => {
  const { constant, within, beyond } = defaultTolerance;

  test(`[${constant}] a Vault V2 withdraw on the smallest accepted allowance lands after a ${within}% share-price drop and runs out of allowance after ${beyond}%`, async ({
    client,
  }) => {
    const { address, vault } = await setUpVaultV2(client, { idle: amount * 2n });
    const { timestamp: now } = await client.getBlock();
    const vaultData = await vault.getData();
    const deadline = now + Time.s.from.h(2n);
    const withdraw = vault.withdraw({
      now,
      amount,
      vaultData,
      userAddress: client.account.address,
      deadline,
    });
    const tx = withdraw.buildTx();
    await client.approve({
      address,
      args: [
        tx.to,
        computeVaultMaxShareAllowance({
          vaultData,
          deadline,
          assets: amount,
          slippageTolerance: DEFAULT_SLIPPAGE_TOLERANCE,
        }),
      ],
    });
    await expect(withdraw.getRequirements()).resolves.toEqual([]);
    const snapshot = await client.snapshot();

    await changeAssets(client, { vault: address, share: -pct(beyond) });
    // The share token has no allowance error: the subtraction underflows.
    await expectRevert(client, { tx, error: 'Panic(17)' });

    await client.revert({ id: snapshot });
    await changeAssets(client, { vault: address, share: -pct(within) });
    await client.sendTransaction(tx);
  });

  test(`[${constant}] a Vault V2 forceWithdraw lands after a ${within}% share-price drop and reverts with SlippageExceeded after ${beyond}%`, async ({
    client,
  }) => {
    const { address, vault } = await setUpVaultV2(client, {
      idle: amount,
      forceDeallocatePenalty: pct('1'),
    });
    const { timestamp: now } = await client.getBlock();
    const exit = vault.forceWithdraw({
      now,
      exitAssets: (amount * 3n) / 2n,
      vaultData: await vault.getData(),
      userAddress: client.account.address,
    });
    await sendApprovals(client, await exit.getRequirements());
    const tx = exit.buildTx();
    const snapshot = await client.snapshot();

    await changeAssets(client, { vault: address, share: -pct(beyond) });
    await expectRevert(client, { tx, error: 'SlippageExceeded()' });

    await client.revert({ id: snapshot });
    await changeAssets(client, { vault: address, share: -pct(within) });
    await client.sendTransaction(tx);
  });

  test(`[${constant}] a Vault V2 forceWithdraw at a 1% penalty lands after 2.8% of the exit loses its penalty-free liquidity and reverts with SlippageExceeded after 3.2%`, async ({
    client,
  }) => {
    const { address, adapter, vault } = await setUpVaultV2(client, {
      idle: amount,
      forceDeallocatePenalty: pct('1'),
    });
    const { timestamp: now } = await client.getBlock();
    const exit = vault.forceWithdraw({
      now,
      exitAssets: amount,
      vaultData: await vault.getData(),
      userAddress: client.account.address,
    });
    await sendApprovals(client, await exit.getRequirements());
    const tx = exit.buildTx();
    // The vault's allocator moves idle assets into the market, where taking them back costs the penalty.
    const allocateIdle = (share: bigint) =>
      client.writeContract({
        address,
        abi: vaultV2Abi,
        functionName: 'allocate',
        args: [
          adapter,
          encodeAbiParameters([marketParamsAbi], [CbbtcUsdcBlue]),
          MathLib.wMulDown(amount, share),
        ],
      });
    const snapshot = await client.snapshot();

    await allocateIdle(pct('3.2'));
    await expectRevert(client, { tx, error: 'SlippageExceeded()' });

    await client.revert({ id: snapshot });
    await allocateIdle(pct('2.8'));
    await client.sendTransaction(tx);
  });
});
