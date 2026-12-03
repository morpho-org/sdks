import { readFileSync } from "node:fs";
import type { ChainId } from "@morpho-org/morpho-ts";
import { type Address, getAddress } from "viem";
import type { ZeroExLeverageSwapKind } from "../../src/types/zeroEx.js";

/** One recorded 0x quote and the leverage swap it was requested for. */
export interface RecordedZeroExRoute {
  readonly label: string;
  readonly chainId: ChainId.EthMainnet | ChainId.BaseMainnet;
  readonly kind: ZeroExLeverageSwapKind;
  readonly marketParams: {
    readonly loanToken: Address;
    readonly collateralToken: Address;
  };
  /** Requested amount: the buy amount for an exact-output quote, the sell amount otherwise. */
  readonly amount: bigint;
  readonly response: {
    readonly blockNumber: string;
    readonly sellToken: string;
    readonly buyToken: string;
    readonly sellAmount?: string;
    readonly maxSellAmount?: string;
    readonly buyAmount: string;
    readonly minBuyAmount?: string;
    readonly transaction: { readonly to: string; readonly data: string };
  };
}

const readRecorded = (name: string): RecordedZeroExRoute["response"] =>
  JSON.parse(
    readFileSync(
      new URL(`./zeroExRecordedQuotes/${name}.json`, import.meta.url),
      "utf8",
    ),
  );

const baseCbbtcUsdcIn = readRecorded("b-cbbtc-usdc-in");
const baseCbbtcUsdcOut = readRecorded("b-cbbtc-usdc-out");
const baseWethUsdcInSmall = readRecorded("b-weth-usdc-in-small");
const baseWstethWethOut = readRecorded("b-wsteth-weth-out");
const mainnetCbbtcUsdcInSmall = readRecorded("m-cbbtc-usdc-in-small");
const mainnetUsdtWethOut = readRecorded("m-usdt-weth-out");
const mainnetWbtcUsdcIn = readRecorded("m-wbtc-usdc-in");
const mainnetWethUsdcInLarge = readRecorded("m-weth-usdc-in-large");
const mainnetWstethWethIn = readRecorded("m-wsteth-weth-in");
const mainnetWstethWethOut = readRecorded("m-wsteth-weth-out");

const route = ({
  label,
  chainId,
  response,
}: Pick<
  RecordedZeroExRoute,
  "label" | "chainId" | "response"
>): RecordedZeroExRoute => {
  const sellToken = getAddress(response.sellToken);
  const buyToken = getAddress(response.buyToken);
  if (response.maxSellAmount !== undefined) {
    return {
      label,
      chainId,
      kind: "lever",
      marketParams: { loanToken: sellToken, collateralToken: buyToken },
      amount: BigInt(response.buyAmount),
      response,
    };
  }
  return {
    label,
    chainId,
    kind: "delever",
    marketParams: { loanToken: buyToken, collateralToken: sellToken },
    amount: BigInt(response.sellAmount ?? "0"),
    response,
  };
};

/**
 * Ten real 0x allowance-holder quotes recorded on 2026-11-29 from `GET /swap/allowance-holder/quote` (0x-version v2,
 * slippagePpm 5000), stored verbatim as JSON next to this file, with the substitute bundle and user of
 * `zeroExRecording` as taker, recipient and txOrigin. Exact-output quotes buy collateral with the loan token, as for a
 * Lever; exact-input quotes sell collateral for the loan token, as for a Delever. Every quote routes through the
 * Settler named in `zeroExRecording` (Ethereum 26521803, Base 63878229 to 63878248).
 */
export const recordedZeroExRoutes: readonly RecordedZeroExRoute[] = [
  route({
    label: "Ethereum wstETH to WETH exact input (5 fills)",
    chainId: 1 satisfies ChainId.EthMainnet,
    response: mainnetWstethWethIn,
  }),
  route({
    label: "Ethereum WETH to wstETH exact output",
    chainId: 1 satisfies ChainId.EthMainnet,
    response: mainnetWstethWethOut,
  }),
  route({
    label: "Ethereum WBTC to USDC exact input (5 fills)",
    chainId: 1 satisfies ChainId.EthMainnet,
    response: mainnetWbtcUsdcIn,
  }),
  route({
    label: "Ethereum USDT to WETH exact output",
    chainId: 1 satisfies ChainId.EthMainnet,
    response: mainnetUsdtWethOut,
  }),
  route({
    label: "Ethereum cbBTC to USDC small exact input (RFQ)",
    chainId: 1 satisfies ChainId.EthMainnet,
    response: mainnetCbbtcUsdcInSmall,
  }),
  route({
    label: "Ethereum 500 WETH to USDC exact input (11 fills)",
    chainId: 1 satisfies ChainId.EthMainnet,
    response: mainnetWethUsdcInLarge,
  }),
  route({
    label: "Base cbBTC to USDC exact input",
    chainId: 8453 satisfies ChainId.BaseMainnet,
    response: baseCbbtcUsdcIn,
  }),
  route({
    label: "Base USDC to cbBTC exact output",
    chainId: 8453 satisfies ChainId.BaseMainnet,
    response: baseCbbtcUsdcOut,
  }),
  route({
    label: "Base WETH to wstETH exact output",
    chainId: 8453 satisfies ChainId.BaseMainnet,
    response: baseWstethWethOut,
  }),
  route({
    label: "Base WETH to USDC small exact input",
    chainId: 8453 satisfies ChainId.BaseMainnet,
    response: baseWethUsdcInSmall,
  }),
];
