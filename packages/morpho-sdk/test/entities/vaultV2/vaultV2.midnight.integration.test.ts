import { CapacityLimitReason, ChainId, getChainAddress, MathLib } from '@morpho-org/blue-sdk';
import { midnightAdapterAbi, vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import {
  MarketUtils,
  MarketParams as MidnightMarketParams,
  midnightAbi,
  Offer,
  OfferUtils,
  SetterRatifierUtils,
  setterRatifierAbi,
  Tree,
} from '@morpho-org/midnight-sdk';
import { Time } from '@morpho-org/morpho-ts';
import { midnightMarketAbi } from '@morpho-org/morpho-ts/abis/midnight';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import { testAccount } from '@morpho-org/test/fixtures';
import {
  advanceVaultV2MidnightFixtureTime,
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
  MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA,
  takeVaultV2MidnightAdapterOffer,
} from '@morpho-org/test/midnight';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  concatHex,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  type Hash,
  type Hex,
  maxUint128,
  maxUint256,
  padHex,
  parseEther,
  parseUnits,
  toFunctionSelector,
  toHex,
  zeroAddress,
} from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import { fetchAccrualVault, fetchAccrualVaultV2 } from '../../../src/fetch.js';
import {
  type ActionRequirement,
  InputExceedsMaxError,
  isRequirementApproval,
  morphoViemExtension,
  prepareVaultV1MigrateToV2,
  type Transaction,
  VaultV2SingleAdapterRequiredError,
  VaultV2UnsupportedExitAdapterError,
  vaultV1MigrateToV2,
} from '../../../src/index.js';
import { withChainTimestamp } from '../../helpers/time.js';
import {
  deployMorphoMarketV1AdapterV2,
  submitAndAcceptVaultV2Call,
} from '../../helpers/vaultV2.js';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  redactForkUrl: true,
});

const usdc = getChainAddress(ChainId.BaseMainnet, 'usdc');
/** Steakhouse USDC, a Base Vault V1 with USDC liquidity at the pinned block. */
const steakhouseUsdcVaultV1: Address = '0xbeeF010f9cb27031ad51e3333f9aF9C6B1228183';
const salt = (value: bigint): Hash => padHex(toHex(value), { size: 32 });

/** Creates a Vault V2 holding one Midnight adapter and one MorphoMarketV1AdapterV2. */
const setUpMixedVault = async (
  client: AnvilTestClient<typeof base>,
  markets?: readonly MidnightMarketParams[],
) => {
  const { vault, adapters } = await createVaultV2MidnightAdapterFixture({
    client,
    asset: usdc,
    salts: [salt(1n)],
    markets,
  });
  const blueAdapter = await deployMorphoMarketV1AdapterV2(client as AnvilTestClient, vault);
  await submitAndAcceptVaultV2Call(client as AnvilTestClient, {
    vault,
    data: encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'addAdapter',
      args: [blueAdapter],
    }),
  });

  return { vault, midnightAdapter: adapters[0]!.address };
};

const vaultEntity = (client: AnvilTestClient<typeof base>, vault: Address) =>
  client.extend(morphoViemExtension()).morpho.vaultV2(vault, base.id);

const execute = async (
  client: AnvilTestClient<typeof base>,
  action: {
    readonly getRequirements: () => Promise<readonly ActionRequirement[]>;
    readonly buildTx: () => Transaction;
  },
) => {
  for (const requirement of await action.getRequirements()) {
    if (!isRequirementApproval(requirement))
      throw new Error(`Unexpected requirement "${requirement.action.type}"`);
    await client.sendTransaction(requirement);
  }
  await client.sendTransaction(action.buildTx());
};

const midnight = getChainAddress(ChainId.BaseMainnet, 'midnight');
const setterRatifier = getChainAddress(ChainId.BaseMainnet, 'setterRatifier');
const wNative = getChainAddress(ChainId.BaseMainnet, 'wNative');
const midnightOracle: Address = '0x0000000000000000000000000000000000080000';

const readMidnightLiquidity = async (
  client: AnvilTestClient<typeof base>,
  market: MidnightMarketParams,
  adapter: Address,
) => {
  const marketId = MarketUtils.toId(market);
  const [[credit], [, , withdrawable], realAssets] = await Promise.all([
    client.readContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'updatePositionView',
      args: [MarketUtils.toStruct(market), marketId, adapter],
    }),
    client.readContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'marketState',
      args: [marketId],
    }),
    client.readContract({
      address: adapter,
      abi: midnightAdapterAbi,
      functionName: 'realAssets',
    }),
  ]);
  return { credit, withdrawable, realAssets };
};

/**
 * Creates a Blue + Midnight vault whose SDK deposit the Midnight adapter partly lends to a borrower,
 * who then repays `repaid` of its debt so the adapter's credit becomes withdrawable. The vault then
 * routes its liquidity through the Midnight adapter on that market.
 */
const setUpWithdrawableMidnightVault = async (
  client: AnvilTestClient<typeof base>,
  repaid: 'full' | 'half',
) => {
  const market = new MidnightMarketParams({
    chainId: base.id,
    midnight,
    loanToken: usdc,
    collateralParams: [
      {
        token: wNative,
        lltv: 770000000000000000n,
        liquidationCursor: 300000000000000000n,
        oracle: midnightOracle,
      },
    ],
    maturity: (await client.timestamp()) + Time.s.from.d(30n),
    rcfThreshold: 0n,
    enterGate: zeroAddress,
    liquidatorGate: zeroAddress,
  });
  const { vault, midnightAdapter } = await setUpMixedVault(client, [market]);
  const entity = vaultEntity(client, vault);
  const userAddress = client.account.address;
  const deposited = parseUnits('100', 6);
  await client.deal({ erc20: usdc, amount: deposited });
  await execute(
    client,
    entity.deposit({ amount: deposited, userAddress, vaultData: await entity.getData() }),
  );

  // A borrower sells 50 USDC of fixed-rate credit, which the adapter buys from the vault's idle assets.
  const borrower = testAccount(1);
  const collateral = parseEther('10');
  await client.setCode({
    address: midnightOracle,
    bytecode: concatHex(['0x7f', padHex(toHex(10n ** 36n), { size: 32 }), '0x60005260206000f3']),
  });
  await client.setBalance({ address: borrower.address, value: parseEther('1') });
  await client.deal({ erc20: wNative, account: borrower.address, amount: collateral });
  await client.writeContract({
    account: borrower,
    address: wNative,
    abi: erc20Abi,
    functionName: 'approve',
    args: [midnight, collateral],
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(market), 0n, collateral, borrower.address],
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'setIsAuthorized',
    args: [setterRatifier, true, borrower.address],
  });
  const units = parseUnits('50', 6);
  const tree = Tree.create([
    Offer.create({
      market,
      buy: false,
      maker: borrower.address,
      expiry: market.maturity,
      tick: 5_000n,
      ratifier: setterRatifier,
      maxUnits: units,
    }),
  ]);
  await client.writeContract({
    account: borrower,
    address: setterRatifier,
    abi: setterRatifierAbi,
    functionName: 'setIsRootRatified',
    args: [borrower.address, tree.root, true],
  });
  const item = SetterRatifierUtils.ratify({ tree })[0]!;
  await takeVaultV2MidnightAdapterOffer({
    client,
    adapter: midnightAdapter,
    args: [
      OfferUtils.toStruct({ offer: item.offer }),
      item.ratifierData,
      units,
      MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA,
    ],
  });

  // Repaid debt becomes the market's withdrawable liquidity for credit holders such as the adapter.
  const debt = await client.readContract({
    address: midnight,
    abi: midnightAbi,
    functionName: 'debt',
    args: [MarketUtils.toId(market), borrower.address],
  });
  const repayment = repaid === 'full' ? debt : debt / 2n;
  await client.deal({ erc20: usdc, account: borrower.address, amount: repayment });
  await client.writeContract({
    account: borrower,
    address: usdc,
    abi: erc20Abi,
    functionName: 'approve',
    args: [midnight, repayment],
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'repay',
    args: [MarketUtils.toStruct(market), repayment, borrower.address, zeroAddress, '0x'],
  });

  // `withdrawToVault` decodes the liquidity data as the Midnight market to withdraw from.
  const liquidityData: Hex = encodeAbiParameters(
    [midnightMarketAbi],
    [MarketUtils.toStruct(market)],
  );
  await client.writeContract({
    address: vault,
    abi: vaultV2Abi,
    functionName: 'setLiquidityAdapterAndData',
    args: [midnightAdapter, liquidityData],
  });

  return { vault, midnightAdapter, market, liquidityData, entity, userAddress };
};

describe('MorphoVaultV2 on a vault holding a Midnight adapter', () => {
  test('default: deposit, withdraw and redeem on a Blue + Midnight vault match the preview', async ({
    client,
  }) => {
    const { vault } = await setUpMixedVault(client);
    const entity = vaultEntity(client, vault);
    const vaultData = await entity.getData();
    const userAddress = client.account.address;
    const amount = parseUnits('100', 6);
    await client.deal({ erc20: usdc, amount });

    expect(vaultData.accrualAdapters.map(({ type }) => type).sort()).toEqual([
      'VaultV2MidnightAdapter',
      'VaultV2MorphoMarketV1AdapterV2',
    ]);
    await execute(client, entity.deposit({ amount, userAddress, vaultData }));
    const { timestamp } = await client.getBlock();
    expect(await client.balanceOf({ erc20: vault })).toBe(
      vaultData.accrueInterest(timestamp).vault.toShares(amount),
    );

    const withdrawn = parseUnits('40', 6);
    await execute(
      client,
      entity.withdraw({
        amount: withdrawn,
        userAddress,
        vaultData: await entity.getData(),
      }),
    );
    expect(await client.balanceOf({ erc20: usdc })).toBe(withdrawn);

    const shares = await client.balanceOf({ erc20: vault });
    const redeemedAssets = (await entity.getData()).toAssets(shares);
    await execute(client, entity.redeem({ shares, userAddress }));
    expect(await client.balanceOf({ erc20: vault })).toBe(0n);
    expect(await client.balanceOf({ erc20: usdc })).toBe(withdrawn + redeemedAssets);
  });

  test('behavior: the previewed share price matches onchain after Midnight credit accrues', async ({
    client,
  }) => {
    const market = new MidnightMarketParams({
      chainId: base.id,
      midnight,
      loanToken: usdc,
      collateralParams: [
        {
          token: wNative,
          lltv: 770000000000000000n,
          liquidationCursor: 300000000000000000n,
          oracle: midnightOracle,
        },
      ],
      maturity: 1_800_000_000n,
      rcfThreshold: 0n,
      enterGate: zeroAddress,
      liquidatorGate: zeroAddress,
    });
    const { vault, midnightAdapter } = await setUpMixedVault(client, [market]);
    const entity = vaultEntity(client, vault);
    const userAddress = client.account.address;
    await client.writeContract({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'setMaxRate',
      args: [MathLib.WAD / Time.s.from.y(1n)],
    });
    const initialVaultData = await entity.getData();
    const amount = parseUnits('100', 6);
    await client.deal({ erc20: usdc, amount: 2n * amount });
    await execute(
      client,
      entity.deposit({
        amount,
        userAddress,
        vaultData: initialVaultData,
      }),
    );

    // A maker sells 50 USDC of fixed-rate credit, which the adapter buys from the vault's idle assets.
    const maker = testAccount(1);
    const collateral = parseEther('10');
    await client.setBalance({ address: maker.address, value: parseEther('1') });
    await client.deal({
      erc20: wNative,
      account: maker.address,
      amount: collateral,
    });
    await client.writeContract({
      account: maker,
      address: wNative,
      abi: erc20Abi,
      functionName: 'approve',
      args: [midnight, collateral],
    });
    await client.setCode({
      address: midnightOracle,
      bytecode: concatHex(['0x7f', padHex(toHex(10n ** 36n), { size: 32 }), '0x60005260206000f3']),
    });
    await client.writeContract({
      account: maker,
      address: midnight,
      abi: midnightAbi,
      functionName: 'supplyCollateral',
      args: [MarketUtils.toStruct(market), 0n, collateral, maker.address],
    });
    await client.writeContract({
      account: maker,
      address: midnight,
      abi: midnightAbi,
      functionName: 'setIsAuthorized',
      args: [setterRatifier, true, maker.address],
    });
    const units = parseUnits('50', 6);
    const tree = Tree.create([
      Offer.create({
        market,
        buy: false,
        maker: maker.address,
        expiry: market.maturity,
        tick: 5_000n,
        ratifier: setterRatifier,
        maxUnits: units,
      }),
    ]);
    await client.writeContract({
      account: maker,
      address: setterRatifier,
      abi: setterRatifierAbi,
      functionName: 'setIsRootRatified',
      args: [maker.address, tree.root, true],
    });
    const item = SetterRatifierUtils.ratify({ tree })[0]!;
    await takeVaultV2MidnightAdapterOffer({
      client,
      adapter: midnightAdapter,
      args: [
        OfferUtils.toStruct({ offer: item.offer }),
        item.ratifierData,
        units,
        MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA,
      ],
    });

    const vaultData = await entity.getData();
    expect(vaultData.assetBalance).toBeLessThan(amount);
    await advanceVaultV2MidnightFixtureTime({
      client,
      seconds: Time.s.from.d(1n),
    });
    const sharesBefore = await client.balanceOf({ erc20: vault });
    // The SDK checks the deadline against the wall clock, the chain against the block timestamp.
    const chainNow = await client.timestamp();
    const wallNow = Time.timestamp();
    await execute(
      client,
      entity.deposit({
        amount,
        userAddress,
        vaultData,
        deadline: (chainNow > wallNow ? chainNow : wallNow) + Time.s.from.h(2n),
      }),
    );

    const accrued = vaultData.accrueInterest((await client.getBlock()).timestamp).vault;
    expect(accrued._totalAssets).toBeGreaterThan(vaultData._totalAssets);
    expect(
      await client.readContract({
        address: vault,
        abi: vaultV2Abi,
        functionName: 'totalAssets',
      }),
    ).toBe(accrued._totalAssets + amount);
    expect((await client.balanceOf({ erc20: vault })) - sharesBefore).toBe(
      accrued.toShares(amount),
    );
  });

  test('error: InputExceedsMaxError before submission through a Midnight liquidity adapter', async ({
    client,
  }) => {
    const { vault, midnightAdapter } = await setUpMixedVault(client);
    const entity = vaultEntity(client, vault);
    const userAddress = client.account.address;
    const idle = parseUnits('10', 6);
    await client.deal({ erc20: usdc, amount: 2n * idle });
    await client.approve({ address: usdc, args: [vault, 2n * idle] });
    await client.writeContract({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'deposit',
      args: [idle, userAddress],
    });
    await client.writeContract({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'setLiquidityAdapterAndData',
      args: [midnightAdapter, '0x'],
    });

    await expect(
      client.simulateContract({
        address: vault,
        abi: [...vaultV2Abi, ...midnightAdapterAbi.filter(({ type }) => type === 'error')],
        functionName: 'deposit',
        args: [idle, userAddress],
      }),
    ).rejects.toThrow('SelfAllocationOnly');

    const vaultData = await entity.getData();
    expect(vaultData.accrualLiquidityAdapter?.type).toBe('VaultV2MidnightAdapter');
    expect(() => entity.deposit({ amount: idle, userAddress, vaultData })).toThrow(
      InputExceedsMaxError,
    );
    expect(() => entity.withdraw({ amount: idle + 1n, userAddress, vaultData })).toThrow(
      InputExceedsMaxError,
    );
    const shares = await client.balanceOf({ erc20: vault });
    await expect(
      entity.redeem({ shares: 2n * shares, userAddress }).getRequirements(),
    ).rejects.toBeInstanceOf(InputExceedsMaxError);

    // Exits within idle assets never call the Midnight adapter.
    const withdrawn = idle / 2n;
    await execute(client, entity.withdraw({ amount: withdrawn, userAddress, vaultData }));
    expect(await client.balanceOf({ erc20: usdc })).toBe(idle + withdrawn);
  });

  test('behavior: SDK withdraw beyond idle assets is served through the Midnight liquidity adapter', async ({
    client,
  }) => {
    const { vault, midnightAdapter, market, liquidityData, entity, userAddress } =
      await setUpWithdrawableMidnightVault(client, 'half');
    const vaultData = await entity.getData();
    const idle = vaultData.assetBalance;
    const before = await readMidnightLiquidity(client, market, midnightAdapter);
    const adapterLiquidity = vaultData.accrualLiquidityAdapter!.maxWithdraw(liquidityData).value;
    expect(vaultData.accrualLiquidityAdapter?.type).toBe('VaultV2MidnightAdapter');
    expect(adapterLiquidity).toBe(MathLib.min(before.credit, before.withdrawable));
    expect(adapterLiquidity).toBeGreaterThan(0n);
    const shares = await client.balanceOf({ erc20: vault });
    // Half the debt is repaid, so the vault's liquidity, not the user's position, bounds the exit.
    expect(vaultData.toAssets(shares)).toBeGreaterThan(idle + adapterLiquidity);
    expect(vaultData.maxWithdraw(shares)).toEqual({
      value: idle + adapterLiquidity,
      limiter: CapacityLimitReason.liquidity,
    });

    const fromAdapter = adapterLiquidity / 2n;
    const amount = idle + fromAdapter;
    const assetsBefore = await client.balanceOf({ erc20: usdc });
    await execute(client, entity.withdraw({ amount, userAddress, vaultData }));

    const { timestamp } = await client.getBlock();
    expect((await client.balanceOf({ erc20: usdc })) - assetsBefore).toBe(amount);
    expect(shares - (await client.balanceOf({ erc20: vault }))).toBe(
      vaultData.accrueInterest(timestamp).vault.toShares(amount, 'Up'),
    );
    expect(await client.balanceOf({ erc20: usdc, owner: vault })).toBe(0n);
    const after = await readMidnightLiquidity(client, market, midnightAdapter);
    expect(after.credit).toBe(before.credit - fromAdapter);
    expect(after.withdrawable).toBe(before.withdrawable - fromAdapter);
    // Midnight values the remaining credit with time discounting, so only credit drops one for one.
    expect(after.realAssets).toBeLessThan(before.realAssets);
    expect((await entity.getData()).accrualLiquidityAdapter!.realAssets(timestamp)).toBe(
      after.realAssets,
    );
    expect(
      await client.readContract({ address: vault, abi: vaultV2Abi, functionName: 'totalAssets' }),
    ).toBe(vaultData.accrueInterest(timestamp).vault._totalAssets - amount);
  });

  test('behavior: SDK redeem of all shares exits through idle assets and the Midnight liquidity adapter', async ({
    client,
  }) => {
    const { vault, midnightAdapter, market, liquidityData, entity, userAddress } =
      await setUpWithdrawableMidnightVault(client, 'full');
    const vaultData = await entity.getData();
    const shares = await client.balanceOf({ erc20: vault });
    const before = await readMidnightLiquidity(client, market, midnightAdapter);
    const adapterLiquidity = vaultData.accrualLiquidityAdapter!.maxWithdraw(liquidityData).value;
    expect(adapterLiquidity).toBe(MathLib.min(before.credit, before.withdrawable));
    // The full exit needs Midnight liquidity: the user's assets exceed the vault's idle assets.
    expect(vaultData.toAssets(shares)).toBeGreaterThan(vaultData.assetBalance);
    expect(vaultData.maxWithdraw(shares).limiter).toBe(CapacityLimitReason.balance);

    const assetsBefore = await client.balanceOf({ erc20: usdc });
    await execute(client, entity.redeem({ shares, userAddress }));

    const { timestamp } = await client.getBlock();
    const preview = vaultData.accrueInterest(timestamp).vault.toAssets(shares);
    expect(await client.balanceOf({ erc20: vault })).toBe(0n);
    expect((await client.balanceOf({ erc20: usdc })) - assetsBefore).toBe(preview);
    const fromAdapter = preview - vaultData.assetBalance;
    const after = await readMidnightLiquidity(client, market, midnightAdapter);
    expect(fromAdapter).toBeGreaterThan(0n);
    expect(after.credit).toBe(before.credit - fromAdapter);
    expect(await client.balanceOf({ erc20: usdc, owner: vault })).toBe(0n);
  });

  test('error: InputExceedsMaxError for a withdraw just above idle plus withdrawable Midnight liquidity', async ({
    client,
  }) => {
    const { vault, liquidityData, entity, userAddress } = await setUpWithdrawableMidnightVault(
      client,
      'half',
    );
    const vaultData = await entity.getData();
    const max =
      vaultData.assetBalance + vaultData.accrualLiquidityAdapter!.maxWithdraw(liquidityData).value;
    expect(vaultData.toAssets(await client.balanceOf({ erc20: vault }))).toBeGreaterThan(max);

    expect(() => entity.withdraw({ amount: max + 1n, userAddress, vaultData })).toThrow(
      InputExceedsMaxError,
    );
    // The SDK bound is tight: the vault serves exactly `max`, and one unit above it the pull from
    // Midnight exceeds the withdrawable liquidity and panics with an arithmetic underflow (0x11).
    const revert = await client
      .simulateContract({
        address: vault,
        abi: vaultV2Abi,
        functionName: 'withdraw',
        args: [max + 1n, userAddress, userAddress],
      })
      .catch((error: unknown) => error);
    expect(revert).toBeInstanceOf(ContractFunctionExecutionError);
    const reverted = (revert as ContractFunctionExecutionError).cause;
    expect(reverted).toBeInstanceOf(ContractFunctionRevertedError);
    expect((reverted as ContractFunctionRevertedError).data).toMatchObject({
      errorName: 'Panic',
      args: [0x11n],
    });
    const assetsBefore = await client.balanceOf({ erc20: usdc });
    await execute(client, entity.withdraw({ amount: max, userAddress, vaultData }));
    expect((await client.balanceOf({ erc20: usdc })) - assetsBefore).toBe(max);
  });

  test('error: exits reject Blue + Midnight and sole-Midnight vaults', async ({ client }) => {
    const userAddress = client.account.address;
    const { vault: mixedVault } = await setUpMixedVault(client);
    const { vault: midnightVault } = await createVaultV2MidnightAdapterFixture({
      client,
      asset: usdc,
      vaultSalt: salt(2n),
      salts: [salt(3n)],
    });

    for (const [vault, error] of [
      [mixedVault, VaultV2SingleAdapterRequiredError],
      [midnightVault, VaultV2UnsupportedExitAdapterError],
    ] as const) {
      const entity = vaultEntity(client, vault);
      const vaultData = await entity.getData();
      expect(() =>
        entity.inKindRedeem({
          amount: 1n,
          marketParamsList: [],
          vaultData,
          userAddress,
        }),
      ).toThrow(error);
      expect(() => entity.forceWithdraw({ exitAssets: 1n, vaultData, userAddress })).toThrow(error);
    }
  });
});

describe('Vault V1 migration into a vault with a Midnight liquidity adapter', () => {
  test('error: InputExceedsMaxError before any approval through a Midnight liquidity adapter', async ({
    client,
  }) => {
    const { vault, midnightAdapter } = await setUpMixedVault(client);
    const userAddress = client.account.address;
    const idle = parseUnits('10', 6);
    await client.deal({ erc20: usdc, amount: idle });
    await client.approve({ address: usdc, args: [vault, idle] });
    await client.writeContract({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'deposit',
      args: [idle, userAddress],
    });
    await client.writeContract({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'setLiquidityAdapterAndData',
      args: [midnightAdapter, '0x'],
    });
    const shares = parseUnits('10', 18);
    await client.deal({ erc20: steakhouseUsdcVaultV1, amount: shares });
    const spender = getChainAddress(base.id, 'bundles.vaultBundlesV1');
    await client.approve({
      address: steakhouseUsdcVaultV1,
      args: [spender, maxUint256],
    });
    const timestamp = await client.timestamp();
    const deadline = timestamp + 3_600n;

    // Without the SDK guard, the migration's destination deposit reverts onchain.
    await expect(
      client.call({
        account: userAddress,
        ...vaultV1MigrateToV2({
          vault: {
            chainId: base.id,
            address: steakhouseUsdcVaultV1,
            asset: usdc,
          },
          args: {
            shares,
            targetVault: vault,
            targetAsset: usdc,
            maxSharePriceVaultV2: maxUint128,
            userAddress,
            deadline,
          },
        }),
      }),
    ).rejects.toThrow(toFunctionSelector('SelfAllocationOnly()'));
    await client.approve({
      address: steakhouseUsdcVaultV1,
      args: [spender, 0n],
    });

    const sourceVault = await fetchAccrualVault(steakhouseUsdcVaultV1, client);
    const targetVault = await fetchAccrualVaultV2(vault, client);
    expect(targetVault.accrualLiquidityAdapter?.type).toBe('VaultV2MidnightAdapter');
    const vaultV1 = client
      .extend(morphoViemExtension({ supportSignature: true }))
      .morpho.vaultV1(steakhouseUsdcVaultV1, base.id);
    for (const amount of [{ shares }, { assets: idle }]) {
      expect(() =>
        withChainTimestamp(timestamp, () =>
          vaultV1.migrateToV2({
            userAddress,
            sourceVault,
            targetVault,
            deadline,
            ...amount,
          }),
        ),
      ).toThrow(InputExceedsMaxError);
      await expect(
        withChainTimestamp(timestamp, () =>
          prepareVaultV1MigrateToV2(client, {
            sourceVault,
            targetVault,
            ...amount,
            chainId: base.id,
            account: userAddress,
            supportSignature: true,
            expiresAt: Number(deadline),
          }),
        ),
      ).rejects.toBeInstanceOf(InputExceedsMaxError);
    }
    expect(
      await client.readContract({
        address: steakhouseUsdcVaultV1,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [userAddress, spender],
      }),
    ).toBe(0n);
  });
});
