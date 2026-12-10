import { ChainId } from '@morpho-org/morpho-ts';
import { describe, expect, test } from 'vitest';

import {
  readZeroExRegistryQuote,
  zeroExRegistryQuoteNames,
  zeroExRegistryRecording,
} from './zeroExRegistryQuotes.js';

/** Blocks before the chain's fork block a quote may have been recorded at. */
const maxBlocksBeforeFork = { [ChainId.EthMainnet]: 0n, [ChainId.BaseMainnet]: 19n } as const;

describe('zeroExRegistryQuotes', () => {
  test('default: holds the 38 Ethereum and 33 Base recordings', () => {
    const chains = zeroExRegistryQuoteNames.map((name) => readZeroExRegistryQuote(name, 'lever'));
    expect(chains.filter(({ chainId }) => chainId === ChainId.EthMainnet)).toHaveLength(38);
    expect(chains.filter(({ chainId }) => chainId === ChainId.BaseMainnet)).toHaveLength(33);
  });

  test.each(zeroExRegistryQuoteNames)(
    "behavior: %s names the registry's deployed bundle, or the mover, and was recorded at the chain's fork block",
    (name) => {
      const { chainId, taker, request, response } = readZeroExRegistryQuote(name, 'lever');
      const { bundle, forkBlock } = zeroExRegistryRecording[chainId];
      const mover = name.endsWith('-mover');
      expect(taker).toBe(mover ? zeroExRegistryRecording.mover : bundle);
      expect(request.recipient).toBe(taker);
      expect(request.txOrigin).toBe(
        mover ? zeroExRegistryRecording.mover : zeroExRegistryRecording.user,
      );
      const block = BigInt(response.blockNumber);
      expect(block).toBeLessThanOrEqual(forkBlock);
      expect(forkBlock - block).toBeLessThanOrEqual(maxBlocksBeforeFork[chainId]);
    },
  );

  test('behavior: the highest recorded block of each chain is its fork block', () => {
    for (const chainId of [ChainId.EthMainnet, ChainId.BaseMainnet] as const) {
      const blocks = zeroExRegistryQuoteNames
        .map((name) => readZeroExRegistryQuote(name, 'lever'))
        .filter((quote) => quote.chainId === chainId)
        .map(({ response }) => BigInt(response.blockNumber));
      expect(blocks.reduce((max, block) => (block > max ? block : max))).toBe(
        zeroExRegistryRecording[chainId].forkBlock,
      );
    }
  });
});
