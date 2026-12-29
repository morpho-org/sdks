import type { Address, Hex } from 'viem';

/**
 * Swap a ZeroExLeverageBundlesV1 action needs from 0x, which fixes the direction of the tokens and the quote mode.
 *
 * - `lever`: buy exactly the collateral to buy with loan tokens (exact output).
 * - `delever`: sell exactly the collateral to sell for loan tokens (exact input).
 * - `deleverExactOutput`: buy exactly `amount` of loan token with collateral (exact output), the least the Delever
 *   repays: the swap of `closeKeepCollateral`, sized to a partial repay.
 * - `closeKeepCollateral`: buy exactly the debt plus its interest buffer with collateral (exact output).
 *
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L61
 * @example
 * ```ts
 * import type { ZeroExLeverageSwapKind } from "@morpho-org/morpho-sdk";
 *
 * const kind: ZeroExLeverageSwapKind = "lever";
 * ```
 */
export type ZeroExLeverageSwapKind =
  | 'lever'
  | 'delever'
  | 'deleverExactOutput'
  | 'closeKeepCollateral';

/**
 * 0x quote mode: `exactInput` sells exactly the requested amount (0x `sellAmount`), `exactOutput` buys exactly
 * the requested amount (0x `buyAmount`).
 *
 * @example
 * ```ts
 * import type { ZeroExQuoteMode } from "@morpho-org/morpho-sdk";
 *
 * const mode: ZeroExQuoteMode = "exactOutput";
 * ```
 */
export type ZeroExQuoteMode = 'exactInput' | 'exactOutput';

/**
 * Transaction a 0x allowance-holder quote asks the taker to send: an AllowanceHolder `exec` call.
 *
 * @example
 * ```ts
 * import type { ZeroExQuoteTransaction } from "@morpho-org/morpho-sdk";
 *
 * const transaction: ZeroExQuoteTransaction = {
 *   to: "0x0000000000001fF3684f28c67538d4D072C22734",
 *   data: "0x",
 *   value: 0n,
 * };
 * ```
 */
export interface ZeroExQuoteTransaction {
  /** Contract the quote calls; must be AllowanceHolder. */
  readonly to: Address;
  /** AllowanceHolder `exec` calldata: the bundle's `swapData`. */
  readonly data: Hex;
  /** Native value the quote sends; must be zero, because the bundle's entry points are not payable. */
  readonly value: bigint;
}

/**
 * Integrator fee 0x takes inside a leverage swap, paid in the token the swap sells (the loan token on a Lever, the
 * collateral on a Delever or a Close) on the whole swap input: `floor(swapInput * pct / WAD)`, where the swap input is
 * the amount the bundle approves for the swap (an exact-output quote's `maxSellAmount`, an exact-input quote's
 * `sellAmount`).
 *
 * @example
 * ```ts
 * import type { ZeroExSwapFee } from "@morpho-org/morpho-sdk";
 *
 * const swapFee: ZeroExSwapFee = {
 *   pct: 5_000_000_000_000_000n, // 0.5%
 *   recipient: "0x3333333333333333333333333333333333333333",
 * };
 * ```
 */
export interface ZeroExSwapFee {
  /** Share of the swap input, WAD-scaled: a positive multiple of `1e12` (0x takes whole parts per million), at most 10%. */
  readonly pct: bigint;
  /** Account 0x pays the fee to. */
  readonly recipient: Address;
}

/**
 * Integrator swap fee a built leverage action pays, as reported in the action's `args.swapFee`.
 *
 * @example
 * ```ts
 * import type { LeverageActionSwapFee } from "@morpho-org/morpho-sdk";
 *
 * declare const swapFee: LeverageActionSwapFee;
 * console.log(`${swapFee.assets} of ${swapFee.token} to ${swapFee.recipient}`);
 * ```
 */
export interface LeverageActionSwapFee {
  /** Account 0x pays the fee to. */
  readonly recipient: Address;
  /** Token the fee is paid in: the token the swap sells. */
  readonly token: Address;
  /**
   * Fee, in `token` base units: `floor(swapInput * pct / WAD)`, the most the fee takes from the swap input whatever
   * the swap spends. Settler pays its share of the balance it holds minus one unit, so the recipient receives exactly
   * this amount when the Settler already holds its usual one unit of the token, one unit less at most when it holds
   * none, and more only out of tokens someone else left in the Settler.
   */
  readonly assets: bigint;
  /** Fee share of the swap input, WAD-scaled. */
  readonly pct: bigint;
}

/**
 * One entry of the `fees` summary of a 0x quote response, as 0x reports it.
 *
 * @example
 * ```ts
 * import type { ZeroExQuoteFee } from "@morpho-org/morpho-sdk";
 *
 * const fee: ZeroExQuoteFee = {
 *   amount: 10_100_000n,
 *   token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
 *   type: "volume",
 * };
 * ```
 */
export interface ZeroExQuoteFee {
  /** Fee, in `token` base units. */
  readonly amount: bigint;
  /** Token the fee is paid in. */
  readonly token: Address;
  /** Fee type as 0x names it: `"volume"` for a share of the swap, `"gas"` for a gas fee. */
  readonly type: string;
}

/**
 * Fees a 0x quote response reports, each `null` when 0x reports none. The leverage builders sign the quote's amounts
 * and add none of these fees on top.
 *
 * @example
 * ```ts
 * import type { ZeroExQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExQuote;
 * console.log(quote.fees?.integratorFee?.amount, quote.fees?.zeroExFee?.amount);
 * ```
 */
export interface ZeroExQuoteFees {
  /**
   * Integrator fee, from 0x's `integratorFee` or its single `integratorFees` entry. `fetchZeroExQuote` checks it
   * against the requested `swapFee`: same token, the sell token, and an amount of `floor(swapInput * pct / WAD)` or one
   * unit more, as 0x rounds. `null` when no fee was requested. The built action's `args.swapFee.assets` is the amount
   * the calldata caps.
   */
  readonly integratorFee: ZeroExQuoteFee | null;
  /** 0x's own fee, of type `"volume"`. Its token and nominal amount constrain the allowed 0x payout in calldata. */
  readonly zeroExFee: ZeroExQuoteFee | null;
  /**
   * Gas fee charged in a token, of type `"gas"`, as reported by 0x; not checked against the calldata. 0x documents it
   * only on exact-input quotes and charges it through its Gasless API, so an allowance-holder quote reports it as
   * `null`, and an exact-output one omits it, read as `null`.
   */
  readonly gasFee: ZeroExQuoteFee | null;
}

/**
 * Ed25519 public key 0x signs API responses with: the JWK 0x publishes (`kty: "OKP"`, `crv: "Ed25519"`, `x` the
 * base64url public key, and optionally `kid`, which must then equal the key id it is trusted under), or the same 32
 * bytes as hex.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures#public-keys
 * @example
 * ```ts
 * import type { ZeroExSigningKey } from "@morpho-org/morpho-sdk";
 *
 * // The key 0x published on 2026-12-11, which `ZERO_EX_SIGNING_KEYS` ships.
 * const key: ZeroExSigningKey = {
 *   kty: "OKP",
 *   crv: "Ed25519",
 *   kid: "0x-signing-key-prod-24092026",
 *   x: "19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0",
 * };
 * ```
 */
export type ZeroExSigningKey =
  | Hex
  | {
      readonly kty: 'OKP';
      readonly crv: 'Ed25519';
      /** Public key, base64url without padding. */
      readonly x: string;
      /** Key id; when present it must equal the id the key is trusted under. */
      readonly kid?: string;
    };

/**
 * 0x signing keys a caller trusts, by the key id a signature names (`keyid`). The SDK trusts `ZERO_EX_SIGNING_KEYS` by
 * default. 0x rotates its signing keys, publishes the next one beside the current one before a rotation, and removes a
 * retired one; a set passed as `trustedSigningKeys` replaces the default, so a caller can trust a new key before an SDK
 * release ships it. Trust several keys at once to cross a rotation without downtime. An empty set trusts no key and
 * refuses every response.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures#key-rotation
 * @example
 * ```ts
 * import { ZERO_EX_SIGNING_KEYS, type ZeroExTrustedSigningKeys } from "@morpho-org/morpho-sdk";
 *
 * // The next key 0x publishes before a rotation, here as 32 bytes of hex; its key id is the one 0x gives it.
 * declare const nextPublicKey: `0x${string}`;
 *
 * // The keys the SDK ships, plus the announced one, until an SDK release ships it.
 * const trustedSigningKeys: ZeroExTrustedSigningKeys = {
 *   ...ZERO_EX_SIGNING_KEYS,
 *   "0x-signing-key-prod-next": nextPublicKey,
 * };
 * ```
 */
export type ZeroExTrustedSigningKeys = Readonly<Record<string, ZeroExSigningKey>>;

/**
 * Signature options of `fetchZeroExQuote`. With neither option, the response is verified against
 * `ZERO_EX_SIGNING_KEYS`; `trustedSigningKeys` replaces that set; `unsafeSkipSignatureVerification: true` accepts the
 * response without proof of origin or request binding. When JavaScript passes both, keys win.
 *
 * @example
 * ```ts
 * import type { ZeroExSignatureVerification, ZeroExTrustedSigningKeys } from "@morpho-org/morpho-sdk";
 *
 * declare const trustedSigningKeys: ZeroExTrustedSigningKeys;
 * const verifiedByDefault: ZeroExSignatureVerification = {};
 * const verified: ZeroExSignatureVerification = { trustedSigningKeys };
 * const unverified: ZeroExSignatureVerification = { unsafeSkipSignatureVerification: true };
 * ```
 */
export type ZeroExSignatureVerification =
  | {
      /** 0x signing keys to trust, by key id, instead of `ZERO_EX_SIGNING_KEYS`. */
      readonly trustedSigningKeys?: ZeroExTrustedSigningKeys;
      readonly unsafeSkipSignatureVerification?: false;
    }
  | {
      readonly trustedSigningKeys?: undefined;
      /** Security downgrade: accept the response without requesting or checking its signature. */
      readonly unsafeSkipSignatureVerification: true;
    };

/**
 * What `verifyZeroExResponseSignature` read from a signature it accepted.
 *
 * @example
 * ```ts
 * import type { ZeroExVerifiedSignature } from "@morpho-org/morpho-sdk";
 *
 * declare const verified: ZeroExVerifiedSignature;
 * console.log(verified.keyId, verified.created, verified.components);
 * ```
 */
export interface ZeroExVerifiedSignature {
  /** Key id of the trusted key that signed the response. */
  readonly keyId: string;
  /** Time 0x signed the response, in Unix seconds. */
  readonly created: number;
  /** Components the signature covers, in signing order, each with its `;req` flag when it comes from the request. */
  readonly components: readonly string[];
}

/**
 * Signed 0x response a quote was parsed from, kept so another verifier can check the same signature: the request URL
 * the SDK sent, and the status, signature headers and exact body bytes 0x answered. It holds no API key. A second
 * verification must run within 60 seconds of `created`. The proof shows only that `body` is what 0x answered for
 * `url`: a verifier that receives it from another party must not trust a quote forwarded beside it. It either
 * replays the proof through `fetchZeroExQuote`, as below, which rebuilds the URL from the action's parameters and parses
 * the quote from the verified bytes, or calls `verifyZeroExResponseSignature` and itself checks that `url` is the request
 * its action needs and parses the quote from `body`.
 *
 * @example
 * ```ts
 * import { fetchZeroExQuote, ZERO_EX_SIGNING_KEYS, type ZeroExSignedResponse } from "@morpho-org/morpho-sdk";
 * import { hexToBytes } from "viem";
 *
 * declare const proof: ZeroExSignedResponse; // received from another service
 * // The parameters of the action the verifier is asked to act on, never ones read from the proof.
 * declare const action: Omit<Parameters<typeof fetchZeroExQuote>[0], "apiKey" | "trustedSigningKeys" | "unsafeSkipSignatureVerification" | "fetch">;
 *
 * // No request is sent: the recorded response is verified against the URL these parameters build, then parsed.
 * const quote = await fetchZeroExQuote({
 *   ...action,
 *   apiKey: "",
 *   // Set after the spread, so fields slipped into the received data cannot change the signature policy.
 *   trustedSigningKeys: ZERO_EX_SIGNING_KEYS, // or the verifier's own key set
 *   unsafeSkipSignatureVerification: false,
 *   fetch: async () =>
 *     new Response(Uint8Array.from(hexToBytes(proof.body)), { status: proof.status, headers: proof.headers }),
 * });
 * ```
 */
export interface ZeroExSignedResponse extends ZeroExVerifiedSignature {
  /** URL of the request, as sent: the signature covers its host, path and query. */
  readonly url: string;
  /** HTTP status of the response. */
  readonly status: number;
  /**
   * Response headers the verification reads, by lowercase name: `signature-input`, `signature`, and every response
   * header the signature covers (`content-digest`, `content-type`).
   */
  readonly headers: Readonly<Record<string, string>>;
  /** Exact bytes of the response body, as hex. */
  readonly body: Hex;
}

interface ZeroExQuoteBase {
  /** Chain the quote was requested for, copied from the request rather than read from the calldata. */
  readonly chainId: number;
  /** Taker the quote was requested for, the leverage bundle, copied from the request rather than read from the calldata. */
  readonly taker: Address;
  /** txOrigin the quote was requested for, the action's `txOrigin` or the user by default, copied from the request rather than read from the calldata. */
  readonly txOrigin: Address;
  /** Slippage tolerance passed to 0x, WAD-scaled. */
  readonly slippage: bigint;
  /** Token the swap sells. */
  readonly sellToken: Address;
  /** Token the swap buys. */
  readonly buyToken: Address;
  /** Block at which 0x sampled liquidity. */
  readonly blockNumber: bigint;
  /** 0x request identifier. */
  readonly zid: string;
  /** Transaction the quote asks the taker to send. */
  readonly transaction: ZeroExQuoteTransaction;
  /**
   * Integrator fee the quote was requested with, copied from the request rather than read from the calldata; absent
   * when none was requested. `validateZeroExQuote` checks the calldata against it.
   */
  readonly swapFee?: ZeroExSwapFee;
  /** Fees the 0x response reports. Set by `fetchZeroExQuote`; absent on a quote built another way. */
  readonly fees?: ZeroExQuoteFees;
  /**
   * Signed response the quote was parsed from. Set by `fetchZeroExQuote` when it verified the signature; absent on a
   * quote fetched with `unsafeSkipSignatureVerification` or built another way, which nothing proves to come from 0x.
   */
  readonly signedResponse?: ZeroExSignedResponse;
}

/**
 * 0x exact-input allowance-holder quote for exactly `sellAmount`. `validateZeroExQuote` checks the calldata against
 * two of its amounts: the AllowanceHolder `exec` amount must equal `sellAmount`, and the Settler's decoded minimum
 * must be at least `minBuyAmount` unless the slippage struct is all zero. `buyAmount` is 0x's estimate and is not
 * checked. The checked limits, each when its call decodes, are `swapInput` and `settlerMinAmountOut` on
 * {@link ValidatedZeroExSwap}.
 *
 * @example
 * ```ts
 * import type { ZeroExExactInputQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExExactInputQuote;
 * console.log(quote.minBuyAmount);
 * ```
 */
export interface ZeroExExactInputQuote extends ZeroExQuoteBase {
  readonly mode: 'exactInput';
  /** Exact amount of `sellToken` sold. */
  readonly sellAmount: bigint;
  /** Expected amount of `buyToken` bought, as reported by 0x; an estimate, not checked against the calldata. */
  readonly buyAmount: bigint;
  /**
   * Smallest amount of `buyToken` after slippage, as reported by 0x. `validateZeroExQuote` requires the Settler's
   * decoded minimum to be at least this amount, unless the slippage struct is all zero.
   */
  readonly minBuyAmount: bigint;
}

/**
 * 0x exact-output allowance-holder quote for exactly `buyAmount`. `validateZeroExQuote` checks the calldata against
 * two of its amounts: the AllowanceHolder `exec` amount must equal `maxSellAmount`, and the Settler's decoded minimum
 * must be at least `buyAmount` unless the slippage struct is all zero. `estimatedNetSellAmount` is 0x's estimate
 * and is not checked. The checked limits, each when its call decodes, are `swapInput` and `settlerMinAmountOut` on
 * {@link ValidatedZeroExSwap}.
 *
 * @see https://docs.0x.org/evm/0x-swap-api/additional-topics/exact-buy
 * @example
 * ```ts
 * import type { ZeroExExactOutputQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExExactOutputQuote;
 * console.log(quote.maxSellAmount);
 * ```
 */
export interface ZeroExExactOutputQuote extends ZeroExQuoteBase {
  readonly mode: 'exactOutput';
  /**
   * Exact amount of `buyToken` bought. `validateZeroExQuote` requires the Settler's decoded minimum to be at least this
   * amount, unless the slippage struct is all zero.
   */
  readonly buyAmount: bigint;
  /**
   * Largest amount of `sellToken` the swap may spend, as reported by 0x. `validateZeroExQuote` requires the
   * AllowanceHolder `exec` amount to equal it.
   */
  readonly maxSellAmount: bigint;
  /** Expected amount of `sellToken` spent after the refund route, as reported by 0x; an estimate, not checked. */
  readonly estimatedNetSellAmount: bigint;
}

/**
 * 0x allowance-holder quote as returned by `fetchZeroExQuote`, with the request that produced it. It is
 * untrusted until `validateZeroExQuote` turns it into a {@link ValidatedZeroExSwap}.
 *
 * @example
 * ```ts
 * import type { ZeroExQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExQuote;
 * const exactAmount = quote.mode === "exactOutput" ? quote.buyAmount : quote.sellAmount;
 * ```
 */
export type ZeroExQuote = ZeroExExactInputQuote | ZeroExExactOutputQuote;

declare const validatedZeroExSwapBrand: unique symbol;

/**
 * 0x quote that `validateZeroExQuote` checked: its envelope, its AllowanceHolder `exec` call against the market's
 * tokens, the action's swap input cap and the quote's sell amount, and its Settler `execute` call and actions against
 * the leverage deadline. A Settler slippage's recipient (the leverage bundle), buy token and output floor are checked
 * only when the struct is nonzero; an all-zero struct, which 0x sends for single-pool routes, relies on the bundle's
 * onchain `minOut` check alone. Its user and chain checks are request-context checks on fields the fetch copies from
 * its request; nothing in the calldata ties the swap to the user. Only `validateZeroExQuote` creates one.
 *
 * @example
 * ```ts
 * import type { ValidatedZeroExSwap } from "@morpho-org/morpho-sdk";
 *
 * declare const swap: ValidatedZeroExSwap;
 * console.log(swap.settler, swap.swapInput, swap.swapData);
 * ```
 */
export type ValidatedZeroExSwap = ZeroExQuote & {
  /** Transaction data to pass to the bundle as `swapData`: the quote's AllowanceHolder call. */
  readonly swapData: Hex;
  /** Settler the swap runs through: the operator and target of the AllowanceHolder `exec` call. */
  readonly settler: Address;
  /** Amount of `sellToken` the AllowanceHolder `exec` call lets Settler pull from the bundle. */
  readonly swapInput: bigint;
  /** Smallest amount of `buyToken` Settler accepts: its `AllowedSlippage.minAmountOut`. */
  readonly settlerMinAmountOut: bigint;
  /**
   * Most the integrator fee takes from `swapInput`, in `sellToken`: `floor(swapInput * swapFee.pct / WAD)`, or zero
   * without a fee. It is part of `swapInput`, not on top of it, and not a guaranteed payout: the Settler pays from
   * the balance it holds at execution, so the recipient can receive one unit less, or more.
   */
  readonly swapFeeAssets: bigint;
  readonly [validatedZeroExSwapBrand]: true;
};

/**
 * What `validateZeroExSwapData` read from a ZeroExLeverageBundlesV1 call's `swapData` once every check passed: the
 * Settler it runs through, the amount it lets Settler pull, the Settler's own output floor and the integrator fee.
 *
 * @example
 * ```ts
 * import type { ValidatedZeroExSwapData } from "@morpho-org/morpho-sdk";
 *
 * declare const swap: ValidatedZeroExSwapData;
 * console.log(swap.settler, swap.swapInput, swap.settlerMinAmountOut, swap.swapFeeAssets);
 * ```
 */
export interface ValidatedZeroExSwapData {
  /** Token the swap sells, from the action's market: the token `swapInput` and `swapFeeAssets` are in. */
  readonly sellToken: Address;
  /** Settler the swap runs through: the operator and target of the AllowanceHolder `exec` call. */
  readonly settler: Address;
  /** Amount of the sell token the AllowanceHolder `exec` call lets Settler pull from the bundle. */
  readonly swapInput: bigint;
  /** Smallest amount of the buy token Settler accepts: its `AllowedSlippage.minAmountOut`, zero for an all-zero struct. */
  readonly settlerMinAmountOut: bigint;
  /**
   * Most the integrator fee takes from `swapInput`, in the sell token: `floor(swapInput × swapFeePct / WAD)`, zero
   * without a declared fee. Not a guaranteed payout: the Settler pays from the balance it holds at execution, so the
   * recipient can receive one unit less, or more; `simulate()` in `@morpho-org/evm-simulation` checks the payout.
   */
  readonly swapFeeAssets: bigint;
  /**
   * Rate of the matched 0x fee in parts per million, as the Settler transfer encodes it; absent when the swap pays
   * none. The amount a quote reports for a buy-token fee is an estimate, so compare a rate cap with this value.
   */
  readonly zeroExFeePpm?: bigint;
}
