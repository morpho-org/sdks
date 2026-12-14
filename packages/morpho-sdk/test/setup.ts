import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { mainnet } from 'viem/chains';

// Vault V1 adapter allocations used by the ForceRedeem fixtures.
const FORCE_REDEEM_FORK_BLOCK = 24_593_903n;

/**
 * This test will run on `mainnet`
 */
export const test: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(
  mainnet,
  {
    forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
    chainId: mainnet.id,
    forkBlockNumber: FORCE_REDEEM_FORK_BLOCK,
  },
  { reuseAnvil: true },
).extend<{ client: AnvilTestClient<typeof mainnet> }>({
  client: async ({ client }, use) => {
    // The test account (0xf39Fd6…) has EIP-7702 delegation code on mainnet at
    // this fork block signatureChecker sees code and attempts EIP-1271
    // validation instead of ecrecover, breaking all permit signatures.
    // The cleanup in createViemTest (signAuthorization → zeroAddress) doesn't
    // fully clear the bytecode, so we wipe it explicitly via anvil_setCode.
    await client.setCode({
      address: client.account.address,
      bytecode: '0x',
    });
    await use(client);
  },
});
