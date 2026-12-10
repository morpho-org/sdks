import { ChainId, getChainAddress } from '@morpho-org/morpho-ts';
import { BASE_LEVERAGE_FORK_BLOCK, MAINNET_LEVERAGE_FORK_BLOCK } from '@morpho-org/test';
import { readdirSync, readFileSync } from 'node:fs';
import { type Address, getAddress } from 'viem';

import type { ZeroExLeverageSwapKind } from '../../src/types/zeroEx.js';
import type { RecordedZeroExRoute } from './zeroExRecordedRoutes.js';
import type { RecordedZeroExSwapFeeQuote } from './zeroExSwapFeeQuotes.js';

/**
 * Real 0x allowance-holder quotes recorded on 2026-12-10 from `GET /swap/allowance-holder/quote` (0x-version v2,
 * slippagePpm 5000, the SDK's `excludedSources`), stored verbatim with their request in `zeroExRegistryQuotes/`.
 * Their taker and recipient is the ZeroExLeverageBundlesV1 the registry ships on the chain, deployed on
 * 2026-12-09, and their txOrigin is `user`, so the leverage fork tests replay them against the deployed bundle.
 *
 * Every chain has one fork block: all 38 Ethereum quotes were recorded at `forkBlock`; the 33 Base quotes were
 * recorded over the 20 blocks (about 4 s) ending at `forkBlock`, since 0x's rate limits keep them from sharing a
 * Base block. `m-` and `b-` files were recorded with a key 0x charges no fee; `zx-m-` and `zx-b-` files with a key it
 * charges its own volume fee. `-fee<ppm>` files asked for an integrator fee as `fetchZeroExQuote` does
 * (`swapFeePpm`, in the sell token); `-fee100-` and `-fee1000-` files as `swapFeeBps` with the named token. The
 * `s29` files exclude every source but Uniswap V3; their `-mover` files name `mover` as taker. No API key is stored.
 */
export const zeroExRegistryRecording = {
  user: getAddress('0x2222222222222222222222222222222222222222'),
  /** Taker, recipient and txOrigin of the S-29 mover quotes: an account unrelated to the leverage user. */
  mover: getAddress('0x3333333333333333333333333333333333333333'),
  /** Recipient of the integrator fee the `-fee` quotes asked for. */
  feeRecipient: getAddress('0x3333333333333333333333333333333333333333'),
  slippage: 5_000_000_000_000_000n,
  [ChainId.EthMainnet]: {
    bundle: getChainAddress(ChainId.EthMainnet, 'bundles.zeroExLeverageBundlesV1'),
    forkBlock: MAINNET_LEVERAGE_FORK_BLOCK,
    usdc: getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'),
    weth: getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'),
    wsteth: getAddress('0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'),
  },
  [ChainId.BaseMainnet]: {
    bundle: getChainAddress(ChainId.BaseMainnet, 'bundles.zeroExLeverageBundlesV1'),
    forkBlock: BASE_LEVERAGE_FORK_BLOCK,
    usdc: getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'),
    weth: getAddress('0x4200000000000000000000000000000000000006'),
    wsteth: getAddress('0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452'),
  },
} as const;

const directory = new URL('./zeroExRegistryQuotes/', import.meta.url);

interface RegistryRecording {
  readonly request: Readonly<Record<string, string>>;
  readonly response: RecordedZeroExRoute['response'] & RecordedZeroExSwapFeeQuote['response'];
}

const read = (name: string): RegistryRecording =>
  JSON.parse(readFileSync(new URL(`${name}.json`, directory), 'utf8'));

/** Names of every recording in `zeroExRegistryQuotes/`. */
export const zeroExRegistryQuoteNames: readonly string[] = readdirSync(directory)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length));

/** The verbatim 0x response of the recording `name`. */
export const readZeroExRegistryResponse = (name: string) => read(name).response;

// The chain a request names: only the two chains of the recordings are accepted.
function readChainId(name: string, chainId: string | undefined) {
  if (chainId === '1') {
    return 1;
  }
  if (chainId === '8453') {
    return 8453;
  }
  throw new TypeError(`Recording ${name} names the unsupported chain ${chainId}.`);
}

// The single fee rate a request asked for, through `swapFeePpm` or `swapFeeBps`.
function readRequestedPpm(request: Readonly<Record<string, string>>) {
  if (request.swapFeePpm !== undefined) {
    return BigInt(request.swapFeePpm);
  }
  return request.swapFeeBps === undefined ? undefined : BigInt(request.swapFeeBps) * 100n;
}

/**
 * Reads the recording `name` with its request. `kind` is the leverage swap it stands for: a Close and a Delever sized
 * by its repay ask 0x for the same swap, so an `-exit-out` recording serves both.
 */
export function readZeroExRegistryQuote(
  name: string,
  kind: ZeroExLeverageSwapKind,
): RecordedZeroExSwapFeeQuote & {
  readonly taker: Address;
  readonly response: RegistryRecording['response'];
} {
  const { request, response } = read(name);
  const sellToken = getAddress(request.sellToken as string);
  const buyToken = getAddress(request.buyToken as string);
  const lever = kind === 'lever';
  return {
    name,
    chainId: readChainId(name, request.chainId),
    kind,
    marketParams: {
      loanToken: lever ? sellToken : buyToken,
      collateralToken: lever ? buyToken : sellToken,
    },
    amount: BigInt((request.buyAmount ?? request.sellAmount) as string),
    deadline: BigInt(request.deadline as string),
    ppm: readRequestedPpm(request),
    request,
    feeToken: request.swapFeeToken === undefined ? undefined : getAddress(request.swapFeeToken),
    taker: getAddress(request.taker as string),
    response,
  };
}
