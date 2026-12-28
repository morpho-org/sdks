import { addressesRegistry, ChainId, getChainAddresses } from '@morpho-org/blue-sdk';
import { E2E_FORK_BLOCKS } from '@morpho-org/morpho-test';
import { erc2612Abi } from '@morpho-org/morpho-ts/abis';
import { getErpcForkUrl, testAccount } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Chain, defineChain, maxUint256, parseSignature } from 'viem';
import * as viemChains from 'viem/chains';
import { describe, expect, test } from 'vitest';

import { fetchToken } from '../src/fetch/Token.js';
import { getPermitTypedData } from '../src/signatures/permit.js';

interface TokenFork {
  /** Block after the chain's registered USDC and EURC were deployed. Defaults to its E2E fork block. */
  readonly block?: bigint;
  /** Public node to fork, for a chain the Morpho eRPC doesn't serve. Its tests run nightly, not on each push. */
  readonly rpcUrl?: string;
  /**
   * Set when the chain's blocks lack the blob gas fields Anvil's default hardfork reads. `block` must
   * then predate the test account's EIP-7702 code, which Anvil can't clear before Prague.
   */
  readonly hardfork?: 'Shanghai';
}

const FORKS: { readonly [chainId: number]: TokenFork } = {
  [ChainId.EthMainnet]: {},
  [ChainId.OptimismMainnet]: {},
  [ChainId.CronosMainnet]: { rpcUrl: 'https://evm.cronos.org' },
  [ChainId.XdcMainnet]: {
    block: 110_000_000n,
    rpcUrl: 'https://earpc.xinfin.network',
    hardfork: 'Shanghai',
  },
  [ChainId.Unichain]: {},
  [ChainId.PolygonMainnet]: {},
  [ChainId.MonadMainnet]: {},
  [ChainId.SonicMainnet]: { block: 84_000_000n, rpcUrl: 'https://rpc.soniclabs.com' },
  [ChainId.XLayerMainnet]: { block: 79_500_000n },
  [ChainId.WorldChainMainnet]: {},
  [ChainId.HyperliquidMainnet]: {},
  [ChainId.PharosMainnet]: { block: 26_700_000n },
  [ChainId.SoneiumMainnet]: { block: 32_000_000n, rpcUrl: 'https://rpc.soneium.org' },
  [ChainId.MorphMainnet]: { block: 22_000_000n, hardfork: 'Shanghai' },
  [ChainId.ArcMainnet]: {},
  [ChainId.BaseMainnet]: {},
  [ChainId.ArbitrumMainnet]: {},
  [ChainId.CeloMainnet]: { block: 86_000_000n, rpcUrl: 'https://forno.celo.org' },
  [ChainId.HemiMainnet]: { block: 6_000_000n, rpcUrl: 'https://rpc.hemi.network/rpc' },
  [ChainId.InkMainnet]: { block: 62_200_607n, rpcUrl: 'https://rpc-gel.inkonchain.com' },
  [ChainId.LineaMainnet]: { block: 32_716_430n, rpcUrl: 'https://rpc.linea.build' },
  [ChainId.PlumeMainnet]: { block: 90_000_000n, hardfork: 'Shanghai' },
  [ChainId.ScrollMainnet]: {
    block: 37_000_000n,
    rpcUrl: 'https://rpc.scroll.io',
    hardfork: 'Shanghai',
  },
};

/** Why no pinned Anvil fork can check a chain's registered tokens. */
const UNFORKABLE: { readonly [chainId: number]: string } = {
  [ChainId.LiskMainnet]: 'no public node serves its state',
  [ChainId.SeiMainnet]: 'neither the Morpho eRPC nor a public node keeps old state',
  [ChainId.AbstractMainnet]: "Anvil can't run EraVM bytecode",
  [ChainId.BitlayerMainnet]: 'no public node keeps old state',
  [ChainId.CornMainnet]: 'no public node serves its state',
  [ChainId.CampMainnet]: 'no public node serves its state',
};

/** Chains that Circle's USDC and EURC address lists leave out. */
const WITHOUT_TOKEN: readonly number[] = [
  ChainId.FlareMainnet,
  ChainId.BscMainnet,
  ChainId.TacMainnet,
  ChainId.FraxtalMainnet,
  ChainId.EdenMainnet,
  ChainId.StableMainnet,
  ChainId.TempoMainnet,
  ChainId.MegaEthMainnet,
  ChainId.RobinhoodMainnet,
  ChainId.KaiaMainnet,
  ChainId.ZeroGMainnet,
  ChainId.AlpenMainnet,
  ChainId.ModeMainnet,
  ChainId.EtherlinkMainnet,
  ChainId.GensynMainnet,
  ChainId.KatanaMainnet,
];

const registeredTokens = (chainId: number) => {
  const addresses = getChainAddresses(chainId);
  return (['usdc', 'eurc'] as const).flatMap((label) => {
    const address = addresses[label];
    return address == null ? [] : [{ label, address }];
  });
};

const chains: readonly Chain[] = Object.values(viemChains);

describe('registered USDC and EURC', () => {
  test('behavior: covers every registry chain', () => {
    const registersToken = Object.keys(addressesRegistry).map((chainId) => [
      chainId,
      registeredTokens(Number(chainId)).length > 0,
    ]);

    expect(
      Object.fromEntries(registersToken),
      'Register the USDC and EURC that Circle lists for the chain and pin a fork in FORKS, or add the chain to WITHOUT_TOKEN',
    ).toStrictEqual(
      Object.fromEntries([
        ...Object.keys({ ...FORKS, ...UNFORKABLE }).map((chainId) => [chainId, true]),
        ...WITHOUT_TOKEN.map((chainId) => [chainId, false]),
      ]),
    );
  });

  for (const [chainId, reason] of Object.entries(UNFORKABLE)) {
    test.skip(`${ChainId[Number(chainId)]} (${chainId}): ${reason}`);
  }

  for (const [id, { rpcUrl, hardfork, ...fork }] of Object.entries(FORKS)) {
    const chainId = Number(id);
    const block = fork.block ?? E2E_FORK_BLOCKS[chainId];
    if (block == null) {
      throw new Error(`Pin a fork block for chain ${chainId} in FORKS or E2E_FORK_BLOCKS`);
    }
    const chain =
      chains.find((candidate) => candidate.id === chainId) ??
      defineChain({
        id: chainId,
        name: ChainId[chainId]!,
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: { default: { http: [] } },
      });
    const forkUrl =
      rpcUrl ?? getErpcForkUrl(chainId, process.env.ERPC_SECRET) ?? chain.rpcUrls.default.http[0];

    describe.skipIf(forkUrl == null)(`${ChainId[chainId]} (${chainId}) @ ${block}`, () => {
      const forkTest = createViemTest(chain, { forkUrl, forkBlockNumber: block, hardfork });

      for (const { label, address } of registeredTokens(chainId)) {
        forkTest(
          `${label} accepts the permit the SDK signs`,
          { tags: rpcUrl == null ? [] : ['nightly'] },
          async ({ client }) => {
            const owner = client.account.address;
            const spender = testAccount(1).address;

            const token = await fetchToken(address, client);
            // A proxy's implementation accepts the permit too, but it has no symbol or decimals.
            expect(token).toMatchObject({
              symbol: expect.stringMatching(new RegExp(`^${label}`, 'i')),
              decimals: 6,
            });

            const nonce = await client.readContract({
              address,
              abi: erc2612Abi,
              functionName: 'nonces',
              args: [owner],
            });
            const { r, s, v } = parseSignature(
              await client.signTypedData(
                getPermitTypedData(
                  { erc20: token, owner, spender, allowance: 1n, nonce, deadline: maxUint256 },
                  chainId,
                ),
              ),
            );
            await client.writeContract({
              address,
              abi: erc2612Abi,
              functionName: 'permit',
              args: [owner, spender, 1n, maxUint256, Number(v), r, s],
            });

            expect(await client.allowance({ erc20: address, spender })).toBe(1n);
          },
        );
      }
    });
  }
});
