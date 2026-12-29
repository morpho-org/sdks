import { blueAbi, metaMorphoAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { type Address, erc20Abi, type Hex } from 'viem';
import { base, mainnet } from 'viem/chains';
import { vi } from 'vitest';

import {
  morphoViemExtension,
  prepareVaultV1Deposit,
  prepareVaultV1InKindRedeem,
  prepareVaultV1MigrateToV2,
  prepareVaultV1Redeem,
  prepareVaultV1Withdraw,
  prepareVaultV2Deposit,
  prepareVaultV2ForceRedeem,
  prepareVaultV2ForceWithdraw,
  prepareVaultV2InKindRedeem,
  prepareVaultV2MidnightCancel,
  prepareVaultV2MidnightMakeLend,
  prepareVaultV2MidnightRedeem,
  prepareVaultV2Redeem,
  prepareVaultV2Withdraw,
  vaultV1Deposit,
  vaultV1InKindRedeem,
  vaultV1MigrateToV2,
  vaultV1Redeem,
  vaultV1Withdraw,
  vaultV2Deposit,
  vaultV2ForceRedeem,
  vaultV2ForceWithdraw,
  vaultV2InKindRedeem,
  vaultV2MidnightCancel,
  vaultV2MidnightMakeLend,
  vaultV2MidnightRedeem,
  vaultV2Redeem,
  vaultV2Withdraw,
} from '../../../src/index.js';
import { mockPermitDomain, mockSpending } from '../../helpers/parity.js';
import { signerAddress } from '../../helpers/signer.js';
import { withChainTimestamp } from '../../helpers/time.js';
import {
  IN_KIND_ADAPTER,
  IN_KIND_ASSET,
  IN_KIND_USER,
  IN_KIND_VAULT,
  inKindMarketParams,
  inKindVaultV1Data,
  inKindVaultV2Data,
} from '../inKindRedeem.js';
import { midnightAddresses, midnightMarket } from '../midnight.js';
import { type BuilderFixture, calldataOriginAt, fixtureMetadata, metadataAt } from './types.js';

const now = 1_800_000_000n;
const chainId = mainnet.id;
const vaultBundles = getChainAddress(chainId, 'bundles.vaultBundlesV1');
const vaultExitBundles = getChainAddress(chainId, 'bundles.vaultExitBundlesV1');
const targetVault: Address = '0x0000000000000000000000000000000000002001';
const marketParamsList = [inKindMarketParams];

// These snapshots stamp the device clock, so pin it to an hour before the operations' time.
const [vaultV1Data, vaultV2Data, targetVaultData, penaltyVaultData] = withChainTimestamp(
  now - 3_600n,
  () => [
    inKindVaultV1Data(),
    inKindVaultV2Data(),
    inKindVaultV2Data({ address: targetVault }),
    inKindVaultV2Data({ penalty: 20_000_000_000_000_000n }),
  ],
);

/** A mainnet client whose account has approved nothing to `spender`. */
function clientFor(token: Address, spender: Address) {
  const handle = createMockClient(mainnet);
  mockSpending(handle, { token, owner: signerAddress, spender, allowance: 0n });
  mockPermitDomain(handle, { token, permitDomain: 'eip712Domain' });
  mockRead(handle, {
    address: IN_KIND_ASSET,
    abi: erc20Abi,
    functionName: 'balanceOf',
    result: 10_000n,
  });
  mockRead(handle, {
    address: IN_KIND_VAULT,
    abi: metaMorphoAbi,
    functionName: 'MORPHO',
    result: getChainAddress(chainId, 'blue'),
  });
  mockRead(handle, {
    address: getChainAddress(chainId, 'blue'),
    abi: blueAbi,
    functionName: 'feeRecipient',
    result: IN_KIND_USER,
  });
  return handle.client;
}

function vaultOperations(supportSignature: boolean): readonly BuilderFixture[] {
  const morphoFor = (token: Address, spender: Address) =>
    clientFor(token, spender).extend(
      morphoViemExtension({
        supportSignature,
        metadata: fixtureMetadata,
      }),
    ).morpho;
  const vaultV1For = (token: Address, spender: Address) =>
    morphoFor(token, spender).vaultV1(IN_KIND_VAULT, chainId);
  const vaultV2For = (token: Address, spender: Address) =>
    morphoFor(token, spender).vaultV2(IN_KIND_VAULT, chainId);

  // Deadlines are left to the SDK, whose default counts from the explicit time.
  const entityIntent = { userAddress: signerAddress, now };
  const planIntent = {
    chainId,
    account: signerAddress,
    now,
    supportSignature,
    calldataOrigin: calldataOriginAt(now),
  };
  const vault = { chainId, address: IN_KIND_VAULT, asset: IN_KIND_ASSET };
  const actionArgs = { userAddress: signerAddress, deadline: now + 7_200n };
  const metadata = metadataAt(now);
  const maxSharePrice = 10n ** 27n;
  const amount = 100n;
  const name = (operation: string) =>
    `${operation}, prerequisites as ${supportSignature ? 'signatures' : 'transactions'}`;

  return [
    {
      operation: name('Vault V1 deposit'),
      now,
      builders: {
        'MorphoVaultV1.deposit': () =>
          vaultV1For(IN_KIND_ASSET, vaultBundles).deposit({
            ...entityIntent,
            amount,
            vaultData: vaultV1Data,
          }),
        prepareVaultV1Deposit: () =>
          prepareVaultV1Deposit(clientFor(IN_KIND_ASSET, vaultBundles), {
            ...planIntent,
            vault: vaultV1Data,
            assets: amount,
          }),
        vaultV1Deposit: () =>
          vaultV1Deposit({ vault, args: { ...actionArgs, amount, maxSharePrice }, metadata }),
      },
    },
    {
      operation: name('Vault V1 withdraw'),
      now,
      builders: {
        'MorphoVaultV1.withdraw': () =>
          vaultV1For(IN_KIND_VAULT, vaultBundles).withdraw({
            ...entityIntent,
            amount,
            vaultData: vaultV1Data,
          }),
        prepareVaultV1Withdraw: () =>
          prepareVaultV1Withdraw(clientFor(IN_KIND_VAULT, vaultBundles), {
            ...planIntent,
            vault: vaultV1Data,
            assets: amount,
          }),
        vaultV1Withdraw: () =>
          vaultV1Withdraw({ vault, args: { ...actionArgs, amount }, metadata }),
      },
    },
    {
      operation: name('Vault V1 redeem'),
      now,
      builders: {
        'MorphoVaultV1.redeem': () => {
          const entity = vaultV1For(IN_KIND_VAULT, vaultBundles);
          serveSnapshot(entity, vaultV1Data);
          return entity.redeem({ ...entityIntent, shares: amount });
        },
        prepareVaultV1Redeem: () =>
          prepareVaultV1Redeem(clientFor(IN_KIND_VAULT, vaultBundles), {
            ...planIntent,
            shareToken: vaultV1Data,
            shares: amount,
          }),
        vaultV1Redeem: () =>
          vaultV1Redeem({ vault, args: { ...actionArgs, shares: amount }, metadata }),
      },
    },
    {
      operation: name('Vault V1 migrate to V2'),
      now,
      builders: {
        'MorphoVaultV1.migrateToV2': () =>
          vaultV1For(IN_KIND_VAULT, vaultBundles).migrateToV2({
            ...entityIntent,
            sourceVault: vaultV1Data,
            targetVault: targetVaultData,
            assets: amount,
          }),
        prepareVaultV1MigrateToV2: () =>
          prepareVaultV1MigrateToV2(clientFor(IN_KIND_VAULT, vaultBundles), {
            ...planIntent,
            sourceVault: vaultV1Data,
            targetVault: targetVaultData,
            assets: amount,
          }),
        vaultV1MigrateToV2: () =>
          vaultV1MigrateToV2({
            vault,
            args: {
              ...actionArgs,
              targetVault,
              targetAsset: IN_KIND_ASSET,
              maxSharePriceVaultV2: maxSharePrice,
              assets: amount,
            },
            metadata,
          }),
      },
    },
    {
      operation: name('Vault V1 in-kind redeem'),
      now,
      builders: {
        'MorphoVaultV1.inKindRedeem': () =>
          vaultV1For(IN_KIND_VAULT, vaultExitBundles).inKindRedeem({
            ...entityIntent,
            vaultData: vaultV1Data,
            marketParamsList,
            amount,
          }),
        prepareVaultV1InKindRedeem: () =>
          prepareVaultV1InKindRedeem(clientFor(IN_KIND_VAULT, vaultExitBundles), {
            ...planIntent,
            vault: vaultV1Data,
            marketParamsList,
            assets: amount,
          }),
        vaultV1InKindRedeem: () =>
          vaultV1InKindRedeem({
            vault,
            args: { ...actionArgs, amount, marketParamsList },
            metadata,
          }),
      },
    },
    {
      operation: name('Vault V2 deposit'),
      now,
      builders: {
        'MorphoVaultV2.deposit': () =>
          vaultV2For(IN_KIND_ASSET, vaultBundles).deposit({
            ...entityIntent,
            amount,
            vaultData: vaultV2Data,
          }),
        prepareVaultV2Deposit: () =>
          prepareVaultV2Deposit(clientFor(IN_KIND_ASSET, vaultBundles), {
            ...planIntent,
            vault: vaultV2Data,
            assets: amount,
          }),
        vaultV2Deposit: () =>
          vaultV2Deposit({ vault, args: { ...actionArgs, amount, maxSharePrice }, metadata }),
      },
    },
    {
      operation: name('Vault V2 withdraw'),
      now,
      builders: {
        'MorphoVaultV2.withdraw': () =>
          vaultV2For(IN_KIND_VAULT, vaultBundles).withdraw({
            ...entityIntent,
            amount,
            vaultData: vaultV2Data,
          }),
        prepareVaultV2Withdraw: () =>
          prepareVaultV2Withdraw(clientFor(IN_KIND_VAULT, vaultBundles), {
            ...planIntent,
            vault: vaultV2Data,
            assets: amount,
          }),
        vaultV2Withdraw: () =>
          vaultV2Withdraw({ vault, args: { ...actionArgs, amount }, metadata }),
      },
    },
    {
      operation: name('Vault V2 redeem'),
      now,
      builders: {
        'MorphoVaultV2.redeem': () => {
          const entity = vaultV2For(IN_KIND_VAULT, vaultBundles);
          serveSnapshot(entity, vaultV2Data);
          return entity.redeem({ ...entityIntent, shares: amount });
        },
        prepareVaultV2Redeem: () =>
          prepareVaultV2Redeem(clientFor(IN_KIND_VAULT, vaultBundles), {
            ...planIntent,
            shareToken: vaultV2Data,
            shares: amount,
          }),
        vaultV2Redeem: () =>
          vaultV2Redeem({ vault, args: { ...actionArgs, shares: amount }, metadata }),
      },
    },
    {
      operation: name('Vault V2 in-kind redeem'),
      now,
      builders: {
        'MorphoVaultV2.inKindRedeem': () =>
          vaultV2For(IN_KIND_VAULT, vaultExitBundles).inKindRedeem({
            ...entityIntent,
            vaultData: vaultV2Data,
            marketParamsList,
            amount,
          }),
        prepareVaultV2InKindRedeem: () =>
          prepareVaultV2InKindRedeem(clientFor(IN_KIND_VAULT, vaultExitBundles), {
            ...planIntent,
            vault: vaultV2Data,
            marketParamsList,
            assets: amount,
          }),
        vaultV2InKindRedeem: () =>
          vaultV2InKindRedeem({
            vault,
            args: { ...actionArgs, adapter: IN_KIND_ADAPTER, amount, marketParamsList },
            metadata,
          }),
      },
    },
    {
      operation: name('Vault V2 force withdraw'),
      now,
      builders: {
        'MorphoVaultV2.forceWithdraw': () =>
          vaultV2For(IN_KIND_VAULT, vaultExitBundles).forceWithdraw({
            ...entityIntent,
            vaultData: penaltyVaultData,
            exitAssets: amount,
          }),
        prepareVaultV2ForceWithdraw: () =>
          prepareVaultV2ForceWithdraw(clientFor(IN_KIND_VAULT, vaultExitBundles), {
            ...planIntent,
            vault: penaltyVaultData,
            assets: amount,
          }),
        vaultV2ForceWithdraw: () =>
          vaultV2ForceWithdraw({
            vault,
            args: {
              ...actionArgs,
              adapter: IN_KIND_ADAPTER,
              exitAssets: amount,
              minSharePriceE27: 9n * 10n ** 26n,
            },
            metadata,
          }),
      },
    },
  ];
}

/** Serves `vaultData` where `redeem` fetches the vault, so the plan and the entity share a snapshot. */
function serveSnapshot(entity: object, vaultData: unknown) {
  vi.spyOn(
    entity as { getDataWithChainCheck: () => Promise<unknown> },
    'getDataWithChainCheck',
  ).mockResolvedValue(vaultData);
}

const forceRedeem = {
  deallocations: [{ adapter: IN_KIND_ADAPTER, amount: 50n, marketParams: inKindMarketParams }],
  shares: 100n,
};

const midnightNow = 1_767_000_000n;
const midnightVault = {
  chainId: base.id,
  account: midnightAddresses.taker,
  adapter: midnightAddresses.maker,
  vault: midnightAddresses.oracle,
};
const midnightPlan = {
  ...midnightVault,
  now: midnightNow,
  calldataOrigin: '0x69000000aabbccdd11223344',
} as const;
const vaultMarket = { ...midnightMarket, maturity: midnightNow + 279_600n };
const group: Hex = `0x${'aa'.repeat(32)}`;
const redeemCredit = { market: vaultMarket, creditUnits: 123n, withdrawable: 200n };
const lendOrder = {
  asset: midnightMarket.loanToken,
  maxAssets: 100n,
  legs: [
    {
      market: vaultMarket,
      tickSpacing: 4n,
      start: midnightNow,
      expiry: midnightNow + 200_000n,
      rate: 1_000_000_000n,
    },
  ],
  funding: { type: 'idle' },
  isSubRatifier: true,
} as const;

/** Vault V1 and V2 operations, plus a Vault V2 curator's Midnight adapter operations. */
export const vaultFixtures: readonly BuilderFixture[] = [
  ...vaultOperations(true),
  ...vaultOperations(false),
  {
    operation: 'Vault V2 force redeem',
    now,
    builders: {
      'MorphoVaultV2.forceRedeem': () =>
        clientFor(IN_KIND_VAULT, vaultBundles)
          .extend(morphoViemExtension({ metadata: fixtureMetadata }))
          .morpho.vaultV2(IN_KIND_VAULT, chainId)
          .forceRedeem({
            deallocations: forceRedeem.deallocations,
            redeem: { shares: forceRedeem.shares },
            userAddress: signerAddress,
            now,
          }),
      prepareVaultV2ForceRedeem: () =>
        prepareVaultV2ForceRedeem(clientFor(IN_KIND_VAULT, vaultBundles), {
          vaultAddress: IN_KIND_VAULT,
          chainId,
          account: signerAddress,
          shares: forceRedeem.shares,
          deallocations: forceRedeem.deallocations.map(({ amount: assets, ...deallocation }) => ({
            ...deallocation,
            assets,
          })),
          now,
          calldataOrigin: calldataOriginAt(now),
        }),
      vaultV2ForceRedeem: () =>
        vaultV2ForceRedeem({
          vault: { address: IN_KIND_VAULT },
          args: {
            deallocations: forceRedeem.deallocations,
            redeem: { shares: forceRedeem.shares, recipient: signerAddress },
            onBehalf: signerAddress,
          },
          metadata: metadataAt(now),
        }),
    },
  },
  {
    operation: 'Vault V2 Midnight redeem',
    now: midnightNow,
    builders: {
      prepareVaultV2MidnightRedeem: () =>
        prepareVaultV2MidnightRedeem(createMockClient(base).client, {
          ...midnightPlan,
          ...redeemCredit,
        }),
      vaultV2MidnightRedeem: () => vaultV2MidnightRedeem({ ...midnightVault, ...redeemCredit }),
    },
  },
  {
    operation: 'Vault V2 Midnight cancel',
    now: midnightNow,
    builders: {
      prepareVaultV2MidnightCancel: () =>
        prepareVaultV2MidnightCancel(createMockClient(base).client, { ...midnightPlan, group }),
      vaultV2MidnightCancel: () => vaultV2MidnightCancel({ ...midnightVault, group }),
    },
  },
  {
    operation: 'Vault V2 Midnight make lend',
    now: midnightNow,
    builders: {
      prepareVaultV2MidnightMakeLend: () =>
        prepareVaultV2MidnightMakeLend(createMockClient(base).client, {
          ...midnightPlan,
          ...lendOrder,
        }),
      vaultV2MidnightMakeLend: () => vaultV2MidnightMakeLend({ ...midnightVault, ...lendOrder }),
    },
  },
];
