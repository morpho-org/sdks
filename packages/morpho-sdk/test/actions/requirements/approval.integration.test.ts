import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress, getChainAddresses } from '@morpho-org/morpho-ts';
import { type Address, maxUint256, parseUnits, zeroAddress } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import { isRequirementApproval, morphoViemExtension } from '../../../src/index.js';
import { Re7UsdtVaultV2 } from '../../fixtures/vaultV2.js';
import { satisfyBlueBundlesV1Requirements } from '../../helpers/blueBundlesV1.js';
import { testInvariants } from '../../helpers/invariants.js';
import { vaultBundlesV1Test as test } from '../../helpers/vaultBundlesV1.js';
import { seedVaultV2DeadDeposits } from '../../helpers/vaultV2.js';

/** With signatures enabled, supplies a token that no Blue market uses, expecting an approval. */
const supplyWithApproval = async (
  client: AnvilTestClient<typeof mainnet>,
  { token, collateralAssets }: { readonly token: Address; readonly collateralAssets: bigint },
) => {
  const marketParams = new MarketParams({
    loanToken: Re7UsdtVaultV2.asset,
    collateralToken: token,
    oracle: zeroAddress,
    irm: zeroAddress,
    lltv: 0n,
  });
  await client.writeContract({
    address: getChainAddresses(mainnet.id).blue,
    abi: blueAbi,
    functionName: 'createMarket',
    args: [marketParams],
  });

  const market = client
    .extend(morphoViemExtension({ supportSignature: true }))
    .morpho.blue(marketParams, mainnet.id);
  const supply = market.supplyCollateral({
    userAddress: client.account.address,
    collateralAssets,
    deadline: maxUint256,
  });

  const requirements = await supply.getRequirements();
  expect(requirements.map(({ action }) => action.type)).toEqual(['erc20Approval']);

  await satisfyBlueBundlesV1Requirements(client, { requirements });
  await client.sendTransaction(supply.buildTx());

  const { collateral } = await market.getPositionData(client.account.address);
  expect(collateral).toBe(collateralAssets);
};

describe('Approval', () => {
  test('should approve once for USDT vaultV2 with allowance 0', async ({ client }) => {
    const morpho = client.extend(morphoViemExtension()).morpho;

    const amount = parseUnits('1000', 18);
    await client.deal({
      erc20: Re7UsdtVaultV2.asset,
      amount: amount,
    });
    await seedVaultV2DeadDeposits(
      client,
      client.extend(morphoViemExtension()).morpho.vaultV2(Re7UsdtVaultV2.address, mainnet.id),
    );

    const vaultBundlesV1 = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');

    await testInvariants({
      client,
      params: {
        vaults: { Re7UsdtVaultV2 },
      },
      actionFn: async () => {
        const vault = morpho.vaultV2(Re7UsdtVaultV2.address, mainnet.id);
        const vaultData = await vault.getData();
        const deposit = vault.deposit({
          userAddress: client.account.address,
          amount: amount,
          vaultData,
        });

        const requirements = await deposit.getRequirements();

        expect(requirements.length).toBe(1);

        if (!isRequirementApproval(requirements[0])) {
          throw new Error('Approve transaction is not an approval transaction');
        }

        expect(requirements[0].action.args.spender).toBe(vaultBundlesV1);
        expect(requirements[0].action.args.amount).toBe(maxUint256);

        await client.sendTransaction(requirements[0]);

        const tx = deposit.buildTx();

        await client.sendTransaction(tx);
      },
    });
  });

  test('should reset approval before approving for USDT flow', async ({ client }) => {
    const morpho = client.extend(morphoViemExtension()).morpho;

    const amount = parseUnits('1000', 18);
    await client.deal({
      erc20: Re7UsdtVaultV2.asset,
      amount: amount,
    });
    await seedVaultV2DeadDeposits(
      client,
      client.extend(morphoViemExtension()).morpho.vaultV2(Re7UsdtVaultV2.address, mainnet.id),
    );

    const vaultBundlesV1 = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');

    await client.approve({
      address: Re7UsdtVaultV2.asset,
      args: [vaultBundlesV1, 1n],
    });

    await testInvariants({
      client,
      params: {
        vaults: { Re7UsdtVaultV2 },
      },
      actionFn: async () => {
        const vault = morpho.vaultV2(Re7UsdtVaultV2.address, mainnet.id);
        const vaultData = await vault.getData();
        const deposit = vault.deposit({
          userAddress: client.account.address,
          amount: amount,
          vaultData,
        });

        const requirements = await deposit.getRequirements();

        expect(requirements.length).toBe(2);

        if (!isRequirementApproval(requirements[0]) || !isRequirementApproval(requirements[1])) {
          throw new Error('Approve transaction is not an approval transaction');
        }

        expect(requirements[0].action.args.spender).toBe(vaultBundlesV1);
        expect(requirements[0].action.args.amount).toBe(0n);
        expect(requirements[1].action.args.spender).toBe(vaultBundlesV1);
        expect(requirements[1].action.args.amount).toBe(maxUint256);

        await client.sendTransaction(requirements[0]);
        await client.sendTransaction(requirements[1]);

        const tx = deposit.buildTx();

        await client.sendTransaction(tx);
      },
    });
  });

  test("should approve USDD, whose permit is DAI's, when signatures are enabled", async ({
    client,
  }) => {
    const token = '0x4f8e5DE400DE08B164E7421B3EE387f461beCD1A';
    const collateralAssets = parseUnits('1000', 18);
    await client.deal({ erc20: token, amount: collateralAssets });
    await supplyWithApproval(client, { token, collateralAssets });
  });

  test('should approve stETH, whose eip712Domain() is malformed, when signatures are enabled', async ({
    client,
  }) => {
    const token = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84';
    // `deal` can't set a rebasing balance, so stake ETH.
    await client.sendTransaction({ to: token, value: parseUnits('2', 18) });
    await supplyWithApproval(client, { token, collateralAssets: parseUnits('1', 18) });
  });
});
