import { readFileSync } from 'node:fs';
import { type Address, getAddress, type Hex } from 'viem';

import type { ZeroExLeverageSwapKind } from '../../src/types/zeroEx.js';

/**
 * Real 0x allowance-holder quotes recorded on 2026-12-07 from `GET /swap/allowance-holder/quote` (0x-version v2,
 * slippagePpm 5000, the SDK's `excludedSources`), stored verbatim with their request in `zeroExSwapFeeQuotes/`. They
 * were requested with `swapFeeRecipient`, `swapFeeBps` and `swapFeeToken`, with the recording's substitute bundle as
 * taker and recipient and its substitute user as txOrigin (see `zeroExRecordedQuotes.ts`). `-loan` and `-coll` name
 * the market token the fee was requested in; `-nofee` files are the controls fetched just before. The Ethereum
 * quotes are all at block 26579856. The `sdk-*` files were recorded later the same day (block 26580418) with the
 * fee parameters `fetchZeroExQuote` sends: `swapFeePpm`, and the token the swap sells as `swapFeeToken`.
 * The `markets-base-*` files are Base Lever quotes recorded on 2026-12-08 using the Markets API key, with a 0x fee
 * both without and with an integrator fee. The `zx-*` files were recorded on 2026-12-09 with a key that is charged
 * 0x's own volume fee, on Ethereum (`zx-m-`, blocks 26591832 and 26591833) and Base (`zx-b-`), with the query
 * `fetchZeroExQuote` sends and, for `-fee2500`, a 25 bps integrator fee. Every one reports `fees.zeroExFee` and pays
 * it by one Settler `BASIC` of 1,500 parts per million. No API key is stored.
 */
export const zeroExSwapFeeRecording = {
  recipient: getAddress('0x3333333333333333333333333333333333333333'),
  secondRecipient: getAddress('0x4444444444444444444444444444444444444444'),
} as const;

/** One recorded fee quote, with the leverage swap it was requested for. */
export interface RecordedZeroExSwapFeeQuote {
  readonly name: string;
  /** Ethereum or Base. */
  readonly chainId: 1 | 8453;
  readonly kind: ZeroExLeverageSwapKind;
  readonly marketParams: {
    readonly loanToken: Address;
    readonly collateralToken: Address;
  };
  /** Requested amount: the buy amount for an exact-output quote, the sell amount otherwise. */
  readonly amount: bigint;
  /** Permit deadline the quote was requested with, in seconds. */
  readonly deadline: bigint;
  /** Fee the request asked for, in parts per million, or `undefined` for a control. */
  readonly ppm: bigint | undefined;
  /** Query parameters the quote was requested with. */
  readonly request: Readonly<Record<string, string>>;
  /** Token the request asked the fee in. */
  readonly feeToken: Address | undefined;
  readonly response: {
    readonly blockNumber: string;
    readonly buyAmount: string;
    readonly minBuyAmount?: string;
    readonly maxSellAmount?: string;
    readonly sellAmount?: string;
    readonly transaction: { readonly data: Hex };
  };
}

// The single fee rate a request asked for, through `swapFeePpm` or `swapFeeBps`.
function readRequestedPpm(request: Readonly<Record<string, string>>) {
  if (request.swapFeePpm !== undefined) {
    return BigInt(request.swapFeePpm);
  }
  return request.swapFeeBps === undefined || request.swapFeeBps.includes(',')
    ? undefined
    : BigInt(request.swapFeeBps) * 100n;
}

/**
 * Reads a recorded fee quote. `kind` is the leverage swap it stands for: a Close and a Delever sized by its repay ask
 * 0x for the same swap, so a `-close-` recording serves both.
 */
export function readZeroExSwapFeeQuote(
  name: string,
  kind: ZeroExLeverageSwapKind,
): RecordedZeroExSwapFeeQuote {
  const { request, response } = JSON.parse(
    readFileSync(new URL(`./zeroExSwapFeeQuotes/${name}.json`, import.meta.url), 'utf8'),
  ) as {
    readonly request: Readonly<Record<string, string>>;
    readonly response: RecordedZeroExSwapFeeQuote['response'];
  };
  const sellToken = getAddress(request.sellToken as string);
  const buyToken = getAddress(request.buyToken as string);
  const lever = kind === 'lever';
  return {
    name,
    chainId: request.chainId === '1' ? 1 : 8453,
    kind,
    marketParams: {
      loanToken: lever ? sellToken : buyToken,
      collateralToken: lever ? buyToken : sellToken,
    },
    amount: BigInt((request.buyAmount ?? request.sellAmount) as string),
    deadline: BigInt(request.deadline as string),
    ppm: readRequestedPpm(request),
    request,
    feeToken:
      request.swapFeeToken === undefined || request.swapFeeToken.includes(',')
        ? undefined
        : getAddress(request.swapFeeToken),
    response,
  };
}
