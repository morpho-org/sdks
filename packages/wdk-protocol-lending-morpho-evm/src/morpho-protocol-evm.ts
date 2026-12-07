import {
  type InputMarketParams,
  type MarketId,
  MarketParams,
} from "@morpho-org/blue-sdk";
import { fetchMarket } from "@morpho-org/blue-sdk-viem";
import {
  AddressMismatchError,
  type AuthorizationRequirementSignature,
  type BlueAuthorizationAction,
  type BundlesTokenRequirementSignature,
  ChainIdMismatchError,
  type ERC20ApprovalAction,
  type Erc2612RequirementSignature,
  type Metadata,
  MixedBundlesFundingError,
  type MorphoClientType,
  morphoViemExtension,
  NegativeInputError,
  NonPositiveInputError,
  type Requirement,
  type RequirementSignature,
  type Transaction,
  VaultAssetMismatchError,
  type VaultV2BlueReallocation,
} from "@morpho-org/morpho-sdk";
import {
  MaximumFeeExceededError,
  UnsupportedOperationError,
} from "@tetherto/wdk-wallet";
import type {
  BorrowResult,
  RepayResult,
  SupplyResult,
  WithdrawOptions,
  WithdrawResult,
} from "@tetherto/wdk-wallet/protocols";
import { LendingProtocol } from "@tetherto/wdk-wallet/protocols";
import type {
  EvmTransaction,
  WalletAccountReadOnlyEvm,
} from "@tetherto/wdk-wallet-evm";
import { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
import type {
  EvmErc4337WalletNativeCoinsConfig,
  EvmErc4337WalletPaymasterTokenConfig,
  EvmErc4337WalletSponsorshipPolicyConfig,
} from "@tetherto/wdk-wallet-evm-erc-4337";
import {
  WalletAccountEvmErc4337,
  WalletAccountReadOnlyEvmErc4337,
} from "@tetherto/wdk-wallet-evm-erc-4337";
import {
  type Address,
  BaseError,
  type Chain,
  type Client,
  createClient,
  custom,
  erc20Abi,
  erc4626Abi,
  type Hash,
  HttpRequestError,
  isAddress,
  isAddressEqual,
  isHex,
  keccak256,
  maxUint256,
  type PublicActions,
  parseAbi,
  parseTransaction,
  publicActions,
  RpcRequestError,
  serializeTransaction,
  TimeoutError,
  TransactionNotFoundError,
  type Transport,
  zeroAddress,
} from "viem";
import { readContract } from "viem/actions";
import { arbitrum, base, mainnet, optimism, polygon } from "viem/chains";
import {
  BlueBundlesV1DeadlineExceedsWindowError,
  InsufficientTokenBalanceError,
  InvalidAddressError,
  InvalidAmountTypeError,
  InvalidProtocolOptionError,
  InvalidTransactionHashError,
  InvalidTransactionMaxFeeError,
  MarketTokenMismatchError,
  MissingMorphoTargetError,
  MissingWalletProviderError,
  PaymasterApprovalGuardUnavailableError,
  PaymasterApprovalSpenderMismatchError,
  ReadOnlyAccountError,
  UnconfirmedBroadcastError,
  UnsafeAmountError,
} from "./errors.js";
import {
  type MarketPresetKey,
  MORPHO_MARKET_PRESETS,
  MORPHO_VAULT_PRESETS,
  type VaultPresetKey,
} from "./morpho-presets.js";

/** @internal */
export const GAS_PRICE_ORACLE_ABI = parseAbi([
  "function getL1Fee(bytes data) view returns (uint256)",
  "function getOperatorFee(uint256 gasUsed) view returns (uint256)",
]);

/** An EVM wallet account (read-only, signer, or ERC-4337) usable with the Morpho protocol methods. */
export type MorphoEvmAccount =
  | WalletAccountReadOnlyEvm
  | WalletAccountReadOnlyEvmErc4337
  | WalletAccountEvm
  | WalletAccountEvmErc4337;

/**
 * Minimal EIP-1193 provider shape the adapter needs to construct a viem
 * `custom()` transport. Mirrors the surface `ethers.Eip1193Provider`
 * exposes; redeclared locally so we don't pull `ethers` into this
 * package's typing surface.
 */
export interface Eip1193Provider {
  request(args: {
    method: string;
    params?: readonly unknown[] | object;
  }): Promise<unknown>;
}

type WdkProvider = {
  request?: Eip1193Provider["request"];
  send?: (
    method: string,
    params: readonly unknown[] | object,
  ) => Promise<unknown>;
};

type WdkRequestBody = Parameters<Eip1193Provider["request"]>[0];

type ViemPublicClient = Client<Transport, Chain> &
  PublicActions<Transport, Chain>;

const WDK_ACCOUNT_PROVIDER_URL = "wdk-account-provider";

const NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

const GATEWAY_UNCERTAIN_STATUSES = new Set([502, 504, 524]);

// Serializes EOA sends per chain and address: concurrent sends would otherwise read the same pending nonce.
const eoaSendQueues = new Map<string, Promise<void>>();

/** Mirrors the default `retries` of WDK's `FailoverProvider` (@tetherto/wdk-wallet-evm). */
const DEFAULT_RETRIES = 3;

/** Optional ERC-4337 (account abstraction) transaction configuration overrides per call. */
export type Erc4337TransactionConfig = Partial<
  | EvmErc4337WalletPaymasterTokenConfig
  | EvmErc4337WalletSponsorshipPolicyConfig
  | EvmErc4337WalletNativeCoinsConfig
>;

/** An ERC-20 approval transaction returned before a token-funded action. */
export type RequirementApproval = Readonly<Transaction<ERC20ApprovalAction>>;
/** A Morpho authorization transaction returned before an operator action. */
export type RequirementAuthorization = Readonly<
  Transaction<BlueAuthorizationAction>
>;
/** A signable Morpho SDK requirement that resolves to the selected signature kind. */
export type RequirementSignatureRequest<
  TSignature extends RequirementSignature = RequirementSignature,
> = Requirement<TSignature>;
/** A bundle token approval or ERC-2612 request. */
export type BundlesApprovalOrSignatureRequirement =
  | RequirementApproval
  | RequirementSignatureRequest<BundlesTokenRequirementSignature>;
/** An unlimited vault-share approval or ERC-2612 permit request for a prepared withdrawal. */
export type VaultSharesApprovalOrSignatureRequirement =
  | RequirementApproval
  | RequirementSignatureRequest<Erc2612RequirementSignature>;
/** A Blue authorization transaction or authorization-signature request. */
export type AuthorizationOrSignatureRequirement =
  | RequirementAuthorization
  | RequirementSignatureRequest<AuthorizationRequirementSignature>;

/** Thrown when Blue collateral funding mixes ERC-20 and native amounts. */
export class MixedBlueCollateralFundingError extends Error {
  constructor() {
    super(
      "Morpho Blue collateral supply accepts either 'amount' or 'nativeAmount', not both.",
    );
    this.name = "MixedBlueCollateralFundingError";
  }
}

/**
 * Thrown when an unsigned vault withdrawal or quote still has unresolved VaultBundlesV1 share
 * requirements, so execution would fail when the share allowance is insufficient.
 */
export class UnresolvedVaultWithdrawRequirementsError extends Error {
  constructor(
    /** Number of requirements the SDK still expects to be satisfied. */
    readonly requirementCount: number,
  ) {
    super(
      `Vault withdrawal has unresolved VaultBundlesV1 share-allowance requirements (count ${requirementCount}). Use prepareWithdraw() to satisfy them, then quote or submit through that prepared handle.`,
    );
    this.name = "UnresolvedVaultWithdrawRequirementsError";
  }
}

/** Controls token-signature selection for prepared vault deposits and Blue loan and collateral writes. */
export interface RequirementOptions {
  /** Prefer ERC-2612 when signatures are supported (default true); false forces direct ERC-20 approvals. */
  readonly useSimplePermit?: boolean;
  /**
   * @deprecated Ignored. The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals.
   */
  readonly permit2Nonce?: bigint;
}

/** Fields shared by ERC-20 and native Morpho Vault supply operations. */
interface MorphoSupplyCommonOptions {
  /** The ERC-20 token address to supply. */
  readonly token: string;
  /** The address on behalf of which the supply operation should be performed. Must match the wallet account address when set. */
  readonly onBehalfOf?: string;
  /** Optional Morpho SDK slippage tolerance in WAD precision. */
  readonly slippageTolerance?: bigint;
}

/** Morpho Vault supply options with mutually exclusive ERC-20 or native funding. */
export type MorphoExclusiveSupplyOptions = MorphoSupplyCommonOptions &
  (
    | {
        /** ERC-20 amount to supply, in base units. */
        readonly amount: number | bigint;
        readonly nativeAmount?: never;
      }
    | {
        readonly amount?: never;
        /** Native amount to wrap and supply, in base units. */
        readonly nativeAmount: number | bigint;
      }
  );

/** Blue collateral supply options with mutually exclusive ERC-20 and native funding. */
export type MorphoCollateralSupplyOptions =
  | (Omit<MorphoSupplyCommonOptions, "nativeAmount" | "slippageTolerance"> & {
      readonly amount: number | bigint;
      readonly nativeAmount?: never;
      readonly requirementSignature?: BundlesTokenRequirementSignature;
      readonly slippageTolerance?: never;
    })
  | (Omit<MorphoSupplyCommonOptions, "amount" | "slippageTolerance"> & {
      readonly nativeAmount: number | bigint;
      readonly amount?: never;
      readonly requirementSignature?: never;
      readonly slippageTolerance?: never;
    });

/** Options for borrowing through BlueBundlesV1 with optional Vault V2 reallocations. */
export interface MorphoBorrowOptions {
  /** The address of the token to borrow. */
  readonly token: string;
  /** The amount of tokens to borrow, in base units. */
  readonly amount: number | bigint;
  /** The address on behalf of which the borrow operation should be performed. Must match the wallet account address when set. */
  readonly onBehalfOf?: string;
  /** Optional Vault V2 BluePublicAllocator reallocations to include in the borrow action. */
  readonly reallocations?: readonly VaultV2BlueReallocation[];
  /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
  readonly maxPenalty?: bigint;
  /** Signature returned by a Morpho SDK BlueBundlesV1 authorization requirement. */
  readonly requirementSignature?: AuthorizationRequirementSignature;
}

/** Options for an exact or full-share BlueBundlesV1 repayment. */
export interface MorphoRepayOptions {
  /** The address of the token to repay. */
  readonly token: string;
  /** The repayment amount, in base units, or `"max"` to repay all current borrow shares. */
  readonly amount: number | bigint | "max";
  /** The address on behalf of which the repay operation should be performed. Must match the wallet account address when set. */
  readonly onBehalfOf?: string;
  /** Signature returned by a Morpho SDK approval requirement. */
  readonly requirementSignature?: BundlesTokenRequirementSignature;
}

/**
 * Options for withdrawing collateral through Morpho BlueBundlesV1.
 *
 * Extends WDK's withdraw options with the authorization signature returned by
 * {@link MorphoProtocolEvm.getWithdrawCollateralRequirements}.
 */
export type MorphoWithdrawCollateralOptions = Readonly<
  WithdrawOptions & {
    /** Signature returned by a Morpho SDK authorization requirement. */
    requirementSignature?: AuthorizationRequirementSignature;
  }
>;

/** Vault withdrawal intent. Use {@link PreparedMorphoWithdraw} to attach a signed share permit. */
export type MorphoWithdrawOptions = Readonly<
  WithdrawOptions & {
    readonly requirementSignature?: never;
  }
>;

/**
 * A prepared vault deposit whose requirements and transaction share one SDK operation handle.
 * Every method rechecks the provider chain and throws `ChainIdMismatchError` after a switch
 * away from the configured vault chain.
 */
export interface PreparedMorphoSupply {
  /**
   * Resolves approvals or token signature requirements using live allowances and nonces.
   *
   * Submit and confirm approval transactions before depositing. Sign token requirements with
   * the funding wallet, then pass the signature to this handle's submit or quote method.
   * Each settled call refreshes the requirements; concurrent calls share the pending read.
   *
   * @param requirementOptions - Optional token requirement preferences.
   * @param requirementOptions.useSimplePermit - Defaults to true when signatures are supported; false forces approvals. Unsupported
   *   tokens fall back to direct approval.
   * @param requirementOptions.permit2Nonce - Deprecated and ignored.
   * @returns Ordered approval transactions and/or signable token requirements; an empty array
   *   for native funding or an already sufficient direct allowance.
   * @throws {ChainIdMismatchError} when the provider has switched away from the vault chain.
   * @throws {ExpiredDeadlineError} when the prepared deposit's execution deadline has passed.
   * @throws {UnknownTokenError} when the token's `decimals()` reverts, has no code, returns
   *   undecodable data, or is out of range.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless
   *   `supportDeployless` is `false`, when the deployless query reports malformed
   *   `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address.
   * @throws {viem.BaseError} when a required chain, allowance, nonce, or token metadata read fails.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * export async function getUsdtDepositRequirements(account: WalletAccountReadOnlyEvm) {
   *   const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *   const morpho = new MorphoProtocolEvm(account, {
   *     presets: { earn: "sky-money-usdt-savings" },
   *     supportSignature: false,
   *   });
   *   const prepared = await morpho.prepareSupply({ token: USDT, amount: 1_000_000n });
   *   const requirements = await prepared.getRequirements();
   *   // requirements satisfies readonly BundlesApprovalOrSignatureRequirement[]
   *   return requirements;
   * }
   * ```
   */
  readonly getRequirements: (
    requirementOptions?: RequirementOptions,
  ) => Promise<readonly BundlesApprovalOrSignatureRequirement[]>;
  /**
   * Submits this prepared deposit after rechecking the provider chain and ERC-20 balance.
   *
   * @param requirementSignature - Optional ERC-2612 or Permit2 SignatureTransfer signature
   *   produced from this handle's latest resolved getRequirements call. Omit for native funding
   *   or direct approval; prerequisite approvals must already be confirmed.
   * @param config - Optional ERC-4337 transaction configuration override; ignored for EOA wallets.
   * @returns The WDK supply result containing the transaction hash and fee, denominated
   *   according to the wallet's payment configuration.
   * @throws {ChainIdMismatchError} when the provider has switched away from the vault chain.
   * @throws {UnexpectedRequirementSignatureError} when an unsupported signature kind is supplied.
   * @throws {BundlesPermitMismatchError} when no matching signature requirement was resolved,
   *   including native funding, or its kind, spender, amount, deadline, or nonce differs.
   * @throws {DepositOwnerMismatchError} when the signed owner is not the funding wallet.
   * @throws {DepositAssetMismatchError} when the signed asset is not the vault asset.
   * @throws {BundlesRequirementSignatureMismatchError} when the token signature is malformed.
   * @throws {viem.BaseError} when a required provider read or transaction encoding fails.
   * @throws {ReadOnlyAccountError} when the WDK account is read-only.
   * @throws {InsufficientTokenBalanceError} when the ERC-20 balance is insufficient.
   * @throws {Error} when the wallet rejects or fails to submit the transaction.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import { createPublicClient, http, type Hash } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * export async function submitUsdtDeposit(account: WalletAccountEvm) {
   *   const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *   const client = createPublicClient({ chain: mainnet, transport: http() });
   *   const morpho = new MorphoProtocolEvm(account, {
   *     presets: { earn: "sky-money-usdt-savings" },
   *     supportSignature: false,
   *   });
   *   const prepared = await morpho.prepareSupply({ token: USDT, amount: 1_000_000n });
   *   for (const requirement of await prepared.getRequirements()) {
   *     if ("sign" in requirement) continue; // Signature support is disabled above.
   *     const { hash } = await account.sendTransaction({
   *       to: requirement.to, value: requirement.value, data: requirement.data,
   *     });
   *     await client.waitForTransactionReceipt({ hash: hash as Hash });
   *   }
   *   const result = await prepared.submit();
   *   // result satisfies SupplyResult: { hash: string, fee: bigint }
   *   return result;
   * }
   * ```
   */
  readonly submit: (
    requirementSignature?: BundlesTokenRequirementSignature,
    config?: Erc4337TransactionConfig,
  ) => Promise<SupplyResult>;
  /**
   * Quotes this prepared deposit through the wallet after rechecking the provider chain.
   *
   * Read-only accounts may quote; balances and prerequisite approvals must satisfy the wallet's
   * simulation. This method does not submit the deposit or sign its token requirement.
   *
   * @param requirementSignature - Optional ERC-2612 or Permit2 SignatureTransfer signature
   *   produced from this handle's latest resolved getRequirements call. Omit for native funding
   *   or direct approval.
   * @param config - Optional ERC-4337 quote configuration override; ignored for EOA wallets.
   * @returns The WDK fee quote as { fee: bigint }, denominated according to the wallet's
   *   payment configuration, without a transaction hash.
   * @throws {ChainIdMismatchError} when the provider has switched away from the vault chain.
   * @throws {UnexpectedRequirementSignatureError} when an unsupported signature kind is supplied.
   * @throws {BundlesPermitMismatchError} when no matching signature requirement was resolved,
   *   including native funding, or its kind, spender, amount, deadline, or nonce differs.
   * @throws {DepositOwnerMismatchError} when the signed owner is not the funding wallet.
   * @throws {DepositAssetMismatchError} when the signed asset is not the vault asset.
   * @throws {BundlesRequirementSignatureMismatchError} when the token signature is malformed.
   * @throws {viem.BaseError} when a required provider read or transaction encoding fails.
   * @throws {Error} when the wallet's fee estimation or transaction simulation fails.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * export async function quoteUsdtDeposit(account: WalletAccountReadOnlyEvm) {
   *   const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *   const morpho = new MorphoProtocolEvm(account, {
   *     presets: { earn: "sky-money-usdt-savings" },
   *     supportSignature: false,
   *   });
   *   // The account must already hold USDT and have approved VaultBundlesV1.
   *   const prepared = await morpho.prepareSupply({ token: USDT, amount: 1_000_000n });
   *   const quote = await prepared.quote();
   *   // quote satisfies Omit<SupplyResult, "hash">: { fee: bigint }
   *   return quote;
   * }
   * ```
   */
  readonly quote: (
    requirementSignature?: BundlesTokenRequirementSignature,
    config?: Erc4337TransactionConfig,
  ) => Promise<Omit<SupplyResult, "hash">>;
}

/**
 * A prepared vault withdrawal whose requirements and transaction share one SDK operation handle.
 * Every method rechecks the provider chain and throws `ChainIdMismatchError` after a switch
 * away from the configured vault chain.
 */
export interface PreparedMorphoWithdraw {
  /**
   * Resolves the share approval or ERC-2612 permit requirement for this prepared withdrawal.
   *
   * @returns No requirements when the share allowance meets or exceeds the required share amount, otherwise an approval
   *   transaction or ERC-2612 request whose signed result can be passed directly to `submit` or `quote`.
   * @throws {ChainIdMismatchError} when the provider has switched away from the vault chain.
   * @throws {ExpiredDeadlineError} when requirement resolution happens after the deadline.
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address.
   * @throws {viem.BaseError} when a vault, allowance, or permit-nonce read fails.
   * @example
   * ```ts
   * import type { PreparedMorphoWithdraw } from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { createWalletClient, custom, type EIP1193Provider } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * export async function quoteWithPermit(prepared: PreparedMorphoWithdraw, provider: EIP1193Provider): Promise<{ fee: bigint }> {
   *   const wallet = createWalletClient({ chain: mainnet, transport: custom(provider) });
   *   const [owner] = await wallet.requestAddresses();
   *   if (!owner) throw new Error("Connect the wallet used to prepare this withdrawal.");
   *   for (const requirement of await prepared.getRequirements()) {
   *     if ("sign" in requirement) {
   *       const signature = await requirement.sign(wallet, owner);
   *       return prepared.quote(signature); // Resolves to { fee: bigint }.
   *     }
   *   }
   *   // Confirm any approval transactions before quoting without a permit.
   *   return prepared.quote();
   * }
   * ```
   */
  readonly getRequirements: () => Promise<
    readonly VaultSharesApprovalOrSignatureRequirement[]
  >;
  /**
   * Submits this prepared withdrawal with its optional signed share permit. When no signature is
   * given, re-resolves the current VaultBundlesV1 share allowance and rejects only when it is
   * insufficient.
   *
   * @param requirementSignature - Optional ERC-2612 share permit signed from this handle's
   *   resolved requirements.
   * @param config - Optional ERC-4337 transaction configuration override; ignored for EOA wallets.
   * @returns The WDK withdrawal result containing the transaction hash and fee, denominated
   *   according to the wallet's payment configuration.
   * @throws {ChainIdMismatchError} when the provider has switched away from the vault chain.
   * @throws {UnresolvedVaultWithdrawRequirementsError} when no signature is given and the current
   *   share allowance is below the prepared required share amount.
   * @throws {MissingContractCodeError} when no signature is given and a fixed bundles or protocol
   *   contract has no code during requirement resolution.
   * @throws {ExpiredDeadlineError} when unsigned requirement resolution happens after the deadline.
   * @throws {BundlesPermitMismatchError} when the supplied permit does not match this handle.
   * @throws {viem.BaseError} when a vault, allowance, or permit-nonce read or encoding fails.
   * @throws {ReadOnlyAccountError} when the account is read-only.
   * @throws {Error} when the wallet rejects or fails to submit.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @example
   * ```ts
   * import MorphoProtocolEvm, { type WithdrawResult } from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import { createPublicClient, http, type Hash } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * export async function submitUsdtWithdrawal(
   *   account: WalletAccountEvm,
   * ): Promise<WithdrawResult | undefined> {
   *   const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *   const client = createPublicClient({ chain: mainnet, transport: http() });
   *   const morpho = new MorphoProtocolEvm(account, {
   *     presets: { earn: "sky-money-usdt-savings" },
   *     supportSignature: false,
   *   });
   *   const prepared = await morpho.prepareWithdraw({ token: USDT, amount: 1_000_000n });
   *   for (const requirement of await prepared.getRequirements()) {
   *     if ("sign" in requirement) continue; // Signature support is disabled above.
   *     const { hash } = await account.sendTransaction({
   *       to: requirement.to, value: requirement.value, data: requirement.data,
   *     });
   *     const receipt = await client.waitForTransactionReceipt({ hash: hash as Hash });
   *     if (receipt.status !== "success") return; // Stop if the approval reverts.
   *   }
   *   const result = await prepared.submit();
   *   // result satisfies WithdrawResult: { hash: string, fee: bigint }
   *   return result;
   * }
   * ```
   */
  readonly submit: (
    requirementSignature?: Erc2612RequirementSignature,
    config?: Erc4337TransactionConfig,
  ) => Promise<WithdrawResult>;
  /**
   * Quotes this prepared withdrawal with its optional signed share permit. Without a signature,
   * re-reads the share allowance and requires it to meet the prepared required share amount before estimating gas.
   *
   * @param requirementSignature - Optional share permit signed from this handle's requirements.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The withdrawal fee quote without a transaction hash.
   * @throws {ChainIdMismatchError} when the provider has switched away from the vault chain.
   * @throws {UnresolvedVaultWithdrawRequirementsError} when no signature is given and the share
   *   allowance is below the prepared required share amount. Satisfy this handle's requirements before quoting again.
   * @throws {MissingContractCodeError} when no signature is given and a fixed bundles or protocol
   *   contract has no code during requirement resolution.
   * @throws {ExpiredDeadlineError} when unsigned requirement resolution happens after the deadline.
   * @throws {BundlesPermitMismatchError} when the supplied permit does not match this handle.
   * @throws {viem.BaseError} when a vault, allowance, or permit-nonce read fails.
   * @throws {Error} when the wallet's fee estimation or transaction simulation fails.
   * @example
   * ```ts
   * import MorphoProtocolEvm, { type WithdrawResult } from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import { createPublicClient, http, type Hash } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * export async function quoteUsdtWithdrawal(
   *   account: WalletAccountEvm,
   * ): Promise<Omit<WithdrawResult, "hash"> | undefined> {
   *   const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *   const client = createPublicClient({ chain: mainnet, transport: http() });
   *   const morpho = new MorphoProtocolEvm(account, {
   *     presets: { earn: "sky-money-usdt-savings" },
   *     supportSignature: false,
   *   });
   *   const prepared = await morpho.prepareWithdraw({ token: USDT, amount: 1_000_000n });
   *   for (const requirement of await prepared.getRequirements()) {
   *     if ("sign" in requirement) continue; // Signature support is disabled above.
   *     const { hash } = await account.sendTransaction({
   *       to: requirement.to, value: requirement.value, data: requirement.data,
   *     });
   *     const receipt = await client.waitForTransactionReceipt({ hash: hash as Hash });
   *     if (receipt.status !== "success") return; // Stop if the approval reverts.
   *   }
   *   const result = await prepared.quote();
   *   // result satisfies Omit<WithdrawResult, "hash">: { fee: bigint }
   *   return result;
   * }
   * ```
   */
  readonly quote: (
    requirementSignature?: Erc2612RequirementSignature,
    config?: Erc4337TransactionConfig,
  ) => Promise<Omit<WithdrawResult, "hash">>;
}

/** Curated Morpho vault and market preset keys selecting the instance's earn and borrow targets. */
export interface Presets {
  /** Key of a curated Morpho Vault V2 preset in `MORPHO_VAULT_PRESETS`. */
  earn?: VaultPresetKey | string;
  /** Key of a curated Morpho Blue market preset in `MORPHO_MARKET_PRESETS`. */
  borrow?: MarketPresetKey | string;
}

/** The account's position in the configured Morpho vault. */
export interface VaultPosition {
  /** The account's vault share balance. */
  shares: bigint;
  /** The account's vault position converted to underlying assets using current vault data. */
  assets: bigint;
  /** The configured vault address. */
  vaultAddress: Address;
}

/** The account's position in the configured Morpho Blue market. */
export interface MarketPosition {
  /** The account's Morpho market supply shares. */
  supplyShares: bigint;
  /** The account's Morpho market borrow shares. */
  borrowShares: bigint;
  /** The account's current borrow assets after accrual. */
  borrowAssets: bigint;
  /** The account's collateral supplied to the market. */
  collateral: bigint;
  /** The configured market id. */
  marketId: string;
}

/** Aggregated vault and market positions for the account. */
export interface AccountData {
  /** The account's configured vault share balance. */
  vaultShares: bigint;
  /** The account's configured vault balance in underlying assets. */
  vaultAssets: bigint;
  /** The account's configured market supply shares. */
  marketSupplyShares: bigint;
  /** The account's configured market borrow shares. */
  marketBorrowShares: bigint;
  /** The account's configured market borrow assets. */
  marketBorrowAssets: bigint;
  /** The account's configured market collateral. */
  collateral: bigint;
  /** The configured vault address. */
  vaultAddress: Address;
  /** The configured market id. */
  marketId: string;
}

/** Constructor options for {@link MorphoProtocolEvm}. */
export interface MorphoProtocolOptions {
  /** Explicit Morpho vault address. Takes priority over `presets.earn`. */
  earnVaultAddress?: string;
  /** Explicit market id. If `borrowMarketParams` is not provided, params are fetched on-chain. */
  borrowMarketId?: string;
  /** Explicit Morpho Blue market params. Takes priority over `borrowMarketId` and `presets.borrow`. */
  borrowMarketParams?: InputMarketParams;
  /** Curated target names for Ethereum USDT earn/borrow. */
  presets?: Presets;
  /** Required with explicit Morpho targets; validates reads, requirements, quotes, and sends against chain mismatches and switches. */
  chainId?: number | bigint;
  /** Optional Morpho SDK slippage tolerance in WAD precision for vault flows. */
  slippageTolerance?: bigint;
  /** Enable Morpho SDK ERC-2612 permit requirements (default: false). */
  supportSignature?: boolean;
  /** Use Morpho SDK deployless reads. When unset, the SDK's deployless default applies; set `false` for direct reads only. */
  supportDeployless?: boolean;
  /** Optional Morpho SDK metadata propagated to action encoders. */
  metadata?: Metadata;
}

type NormalizedMorphoProtocolOptions = Readonly<
  Omit<MorphoProtocolOptions, "chainId" | "presets" | "borrowMarketParams"> & {
    chainId: number | undefined;
    presets: Readonly<Presets> | undefined;
    borrowMarketParams: Readonly<InputMarketParams> | undefined;
  }
>;

interface VaultTarget {
  readonly address: Address;
  readonly chainId: number | undefined;
}

type MarketTarget =
  | {
      readonly marketParams: InputMarketParams;
      readonly chainId: number | undefined;
    }
  | { readonly marketId: string; readonly chainId: number | undefined };

interface WdkTransaction extends EvmTransaction {
  to: Address;
  value: bigint;
  data: `0x${string}`;
}

interface ChainContext {
  readonly chainId: number;
  readonly revision: number;
  readonly previousChainId: number | undefined;
}

interface PreparedTransaction {
  readonly context: ChainContext;
  readonly transaction: WdkTransaction;
}

const SUPPORTED_CHAINS: Record<number, Chain> = {
  [mainnet.id]: mainnet,
  [base.id]: base,
  [arbitrum.id]: arbitrum,
  [optimism.id]: optimism,
  [polygon.id]: polygon,
};

const MARKET_ID_REGEX = /^0x[0-9a-fA-F]{64}$/;
const BLUE_BUNDLES_V1_DEADLINE_WINDOW_SECONDS = 7_200n;
const BLUE_BUNDLES_V1_DEADLINE_SKEW_ALLOWANCE_SECONDS = 300n;

function getBlueBundlesV1Deadline(
  signature?:
    | BundlesTokenRequirementSignature
    | AuthorizationRequirementSignature,
): bigint {
  const maxDeadline =
    BigInt(Math.floor(Date.now() / 1_000)) +
    BLUE_BUNDLES_V1_DEADLINE_WINDOW_SECONDS;
  const deadline = signature?.args.deadline;
  if (
    deadline != null &&
    deadline > maxDeadline + BLUE_BUNDLES_V1_DEADLINE_SKEW_ALLOWANCE_SECONDS
  ) {
    throw new BlueBundlesV1DeadlineExceedsWindowError(
      deadline,
      maxDeadline + BLUE_BUNDLES_V1_DEADLINE_SKEW_ALLOWANCE_SECONDS,
    );
  }

  return deadline ?? maxDeadline;
}

function isNonZeroAddress(address: string): address is Address {
  return isAddress(address) && !isAddressEqual(address as Address, zeroAddress);
}

function isMarketId(value: string): boolean {
  return MARKET_ID_REGEX.test(value);
}

function normalizeAmount(amount: number | bigint, field = "amount"): bigint {
  if (typeof amount !== "bigint" && typeof amount !== "number") {
    throw new InvalidAmountTypeError(field);
  }

  if (typeof amount === "number" && !Number.isSafeInteger(amount)) {
    throw new UnsafeAmountError(field);
  }

  if (amount <= 0) {
    throw new NonPositiveInputError(field, BigInt(amount));
  }

  return BigInt(amount);
}

type NormalizedDepositAmounts =
  | { readonly amount: bigint; readonly nativeAmount?: never }
  | { readonly nativeAmount: bigint; readonly amount?: never };

function snapshotRequirementSignature<TSignature extends RequirementSignature>(
  signature: TSignature | undefined,
): TSignature | undefined {
  if (signature === undefined) {
    return undefined;
  }

  return {
    ...signature,
    ...(signature.args === undefined ? {} : { args: { ...signature.args } }),
    ...(signature.action === undefined
      ? {}
      : {
          action: {
            ...signature.action,
            ...(signature.action.args === undefined
              ? {}
              : { args: { ...signature.action.args } }),
          },
        }),
  } as TSignature;
}

function normalizeDepositAmounts({
  amount,
  nativeAmount,
}: Pick<
  MorphoExclusiveSupplyOptions,
  "amount" | "nativeAmount"
>): NormalizedDepositAmounts {
  if (amount !== undefined && nativeAmount !== undefined) {
    throw new MixedBundlesFundingError();
  }
  for (const [field, value] of [
    ["amount", amount],
    ["nativeAmount", nativeAmount],
  ] as const) {
    if (value === 0 || value === 0n) {
      throw new NonPositiveInputError(field, 0n);
    }
    if (
      value !== undefined &&
      value < 0 &&
      (typeof value === "bigint" || Number.isSafeInteger(value))
    ) {
      throw new NegativeInputError(field, BigInt(value));
    }
  }
  if (amount !== undefined) {
    return { amount: normalizeAmount(amount) };
  }
  if (nativeAmount !== undefined) {
    return { nativeAmount: normalizeAmount(nativeAmount, "nativeAmount") };
  }
  throw new NonPositiveInputError("amount or nativeAmount", 0n);
}

function snapshotRequirementSignatureOptions<
  TOptions extends { readonly requirementSignature?: RequirementSignature },
>(options: TOptions): TOptions {
  if (options.requirementSignature === undefined) {
    return { ...options };
  }

  return {
    ...options,
    requirementSignature: snapshotRequirementSignature(
      options.requirementSignature,
    ),
  };
}

function normalizeBorrowOptions(
  options: MorphoBorrowOptions,
): MorphoBorrowOptions {
  return {
    ...options,
    requirementSignature: snapshotRequirementSignature(
      options.requirementSignature,
    ),
    reallocations: options.reallocations?.map((reallocation) => ({
      ...reallocation,
      from:
        reallocation.from.type === "market"
          ? {
              ...reallocation.from,
              marketParams: new MarketParams(reallocation.from.marketParams),
            }
          : { ...reallocation.from },
      to: { ...reallocation.to },
    })),
  };
}

function normalizeTransactionConfig(
  config: Erc4337TransactionConfig | undefined,
): Erc4337TransactionConfig | undefined {
  if (config === undefined) {
    return undefined;
  }

  return "paymasterToken" in config && config.paymasterToken !== undefined
    ? { ...config, paymasterToken: { ...config.paymasterToken } }
    : { ...config };
}

function normalizeOptions(
  options: MorphoProtocolOptions,
): NormalizedMorphoProtocolOptions {
  const normalized: NormalizedMorphoProtocolOptions = {
    ...options,
    chainId:
      options.chainId === undefined ? undefined : Number(options.chainId),
    presets:
      options.presets === undefined
        ? undefined
        : Object.freeze({ ...options.presets }),
    borrowMarketParams:
      options.borrowMarketParams === undefined
        ? undefined
        : Object.freeze({ ...options.borrowMarketParams }),
    metadata:
      options.metadata === undefined
        ? undefined
        : Object.freeze({ ...options.metadata }),
  };

  return Object.freeze(normalized);
}

function toWdkTransaction(tx: {
  to: Address;
  value?: bigint;
  data: `0x${string}`;
}): WdkTransaction {
  return {
    to: tx.to,
    value: tx.value ?? 0n,
    data: tx.data,
  };
}

function createWdkProvider(accountProvider: WdkProvider): Eip1193Provider {
  return {
    async request(args) {
      const body = { method: args.method, params: args.params ?? [] };
      try {
        const currentRequest = accountProvider.request;
        if (currentRequest !== undefined) {
          return await currentRequest.call(accountProvider, args);
        }
        const currentSend = accountProvider.send as NonNullable<
          WdkProvider["send"]
        >;
        return await currentSend.call(
          accountProvider,
          args.method,
          args.params ?? [],
        );
      } catch (error) {
        throw normalizeWdkProviderError(error, body);
      }
    },
  };
}

function normalizeWdkProviderError(
  error: unknown,
  body: WdkRequestBody,
): unknown {
  if (
    error instanceof BaseError ||
    typeof error !== "object" ||
    error === null
  ) {
    return error;
  }
  const errorMessage: unknown = Reflect.get(error, "message");
  const providerError =
    error instanceof Error
      ? error
      : Object.assign(
          new Error(
            typeof errorMessage === "string"
              ? errorMessage
              : "WDK account provider rejection",
          ),
          { cause: error },
        );
  const errorCode: unknown = Reflect.get(error, "code");
  const isDomException =
    typeof DOMException !== "undefined" && error instanceof DOMException;
  const isTimeout =
    (isDomException &&
      (error.name === "TimeoutError" || error.name === "AbortError")) ||
    errorCode === "TIMEOUT";
  if (isTimeout) {
    const timeoutError = new TimeoutError({
      body,
      url: WDK_ACCOUNT_PROVIDER_URL,
    });
    Object.defineProperty(timeoutError, "cause", {
      value: providerError,
      configurable: true,
      writable: true,
    });
    return timeoutError;
  }
  if (isDomException) {
    return error;
  }

  const context = { body, providerError, errorCode, errorMessage };
  return (
    getWdkRpcError(error, context) ?? getWdkHttpError(error, context) ?? error
  );
}

function getWdkRpcError(
  error: object,
  {
    body,
    providerError,
    errorCode,
    errorMessage,
  }: {
    body: WdkRequestBody;
    providerError: Error;
    errorCode: unknown;
    errorMessage: unknown;
  },
): RpcRequestError | undefined {
  const info: unknown = Reflect.get(error, "info");
  const infoError: unknown =
    typeof info === "object" && info !== null
      ? Reflect.get(info, "error")
      : undefined;
  const nestedError: unknown = Reflect.get(error, "error") ?? infoError;
  const nestedCode: unknown =
    typeof nestedError === "object" && nestedError !== null
      ? Reflect.get(nestedError, "code")
      : undefined;
  const nestedMessage: unknown =
    typeof nestedError === "object" && nestedError !== null
      ? Reflect.get(nestedError, "message")
      : undefined;
  for (const candidate of [
    { source: nestedError, code: nestedCode, message: nestedMessage },
    { source: error, code: errorCode, message: errorMessage },
  ]) {
    if (
      typeof candidate.source !== "object" ||
      candidate.source === null ||
      typeof candidate.code !== "number" ||
      !Number.isInteger(candidate.code) ||
      typeof candidate.message !== "string"
    ) {
      continue;
    }
    const data: unknown = Reflect.get(candidate.source, "data");
    const rpcError = new RpcRequestError({
      body,
      error: {
        code: candidate.code,
        message: candidate.message,
        ...(data === undefined ? {} : { data }),
      },
      url: WDK_ACCOUNT_PROVIDER_URL,
    });
    // viem's RpcRequestError constructor doesn't accept a `cause`.
    Object.defineProperty(rpcError, "cause", {
      value: providerError,
      configurable: true,
      writable: true,
    });
    return rpcError;
  }
  return undefined;
}

function getWdkHttpError(
  error: object,
  {
    body,
    providerError,
    errorCode,
  }: {
    body: WdkRequestBody;
    providerError: Error;
    errorCode: unknown;
  },
): HttpRequestError | undefined {
  const cause: unknown = Reflect.get(error, "cause");
  const causeCode: unknown =
    typeof cause === "object" && cause !== null
      ? Reflect.get(cause, "code")
      : undefined;
  const errorName: unknown = Reflect.get(error, "name");
  const details =
    typeof errorCode === "string"
      ? `WDK account provider error (${errorCode})`
      : `WDK account provider error (${typeof errorName === "string" ? errorName : "unknown"})`;
  if (
    errorCode === "NETWORK_ERROR" ||
    [errorCode, causeCode].some(
      (code) =>
        typeof code === "string" &&
        (NETWORK_ERROR_CODES.has(code) || code.startsWith("UND_ERR_")),
    )
  ) {
    return new HttpRequestError({
      body,
      cause: providerError,
      details,
      url: WDK_ACCOUNT_PROVIDER_URL,
    });
  }

  const response: unknown = Reflect.get(error, "response");
  const responseStatus: unknown =
    typeof response === "object" && response !== null
      ? Reflect.get(response, "status")
      : undefined;
  const responseStatusCode: unknown =
    typeof response === "object" && response !== null
      ? Reflect.get(response, "statusCode")
      : undefined;
  const status = [
    Reflect.get(error, "status"),
    Reflect.get(error, "statusCode"),
    responseStatus,
    responseStatusCode,
  ].find((value): value is number => typeof value === "number");
  return status === undefined
    ? undefined
    : new HttpRequestError({
        body,
        cause: providerError,
        details,
        status,
        url: WDK_ACCOUNT_PROVIDER_URL,
      });
}

function getEoaTransactionMaxFee(
  account: WalletAccountEvm,
): bigint | undefined {
  const walletConfig: unknown = Reflect.get(account, "_config");
  if (typeof walletConfig !== "object" || walletConfig === null) {
    throw new InvalidTransactionMaxFeeError(walletConfig);
  }
  const fee: unknown = Reflect.get(walletConfig, "transactionMaxFee");
  if (fee === undefined || fee === null) {
    return undefined;
  }
  if (typeof fee === "bigint" && fee >= 0n) {
    return fee;
  }
  if (typeof fee === "number" && Number.isInteger(fee) && fee >= 0) {
    return BigInt(fee);
  }
  throw new InvalidTransactionMaxFeeError(fee);
}

/**
 * Morpho lending protocol adapter for WDK-compatible EVM wallet accounts.
 *
 * Wraps `@morpho-org/morpho-sdk` to expose Morpho Vault V2 earn flows and
 * Morpho Blue market borrow/repay flows through the WDK
 * {@link LendingProtocol} contract. Concurrent EOA sends are serialized per
 * chain and address within one loaded copy of this package.
 */
export default class MorphoProtocolEvm extends LendingProtocol {
  /**
   * Narrowed handle on the constructor-supplied account. The inherited
   * `_account: IWalletAccount` field is too narrow (it cannot represent
   * `WalletAccountReadOnly*` variants), so the adapter tracks its own
   * typed reference alongside the base class.
   */
  private readonly _evmAccount: MorphoEvmAccount;
  private readonly _options: NormalizedMorphoProtocolOptions;
  private readonly _provider: Eip1193Provider;
  private readonly _sendMayRetry: boolean;
  private readonly _accountConfiguredChainId: number | undefined;
  private _chainContext: ChainContext | undefined = undefined;
  private _latestChainObservation: Promise<ChainContext> | undefined =
    undefined;

  /**
   * Creates a new interface to the Morpho protocol for EVM blockchains.
   *
   * Accepts both read-only and writable WDK wallet accounts. Read-only
   * accounts can read on-chain state and quote transactions; write methods
   * (`supply`, `withdraw`, `borrow`, `repay`, `supplyCollateral`,
   * `withdrawCollateral`) require a writable account.
   *
   * @param account - The wallet account to use to interact with the protocol.
   * @param options - The Morpho target configuration.
   * @throws {MissingWalletProviderError} when the account has no provider or an empty provider list.
   * @throws {InvalidProtocolOptionError} when protocol options are invalid.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * const account = new WalletAccountReadOnlyEvm(
   *   "0x405005C7c4422390F4B334F64Cf20E0b767131d0",
   *   { provider: "https://<your-mainnet-rpc>" },
   * );
   * const morpho = new MorphoProtocolEvm(account, {
   *   presets: { earn: "sky-money-usdt-savings", borrow: "wsteth" },
   * });
   * // morpho satisfies MorphoProtocolEvm
   * ```
   */
  constructor(account: MorphoEvmAccount, options: MorphoProtocolOptions = {}) {
    // `LendingProtocol`'s constructor is overloaded to accept either an
    // `IWalletAccountReadOnly` or an `IWalletAccount`. Its inherited
    // `_account` field is typed `IWalletAccount`, which is too narrow
    // for the read-only variants this adapter also accepts. The cast
    // matches the overload at runtime; `_evmAccount` keeps the precise
    // narrowed type for the adapter's own use.
    super(account as ConstructorParameters<typeof LendingProtocol>[0]);
    this._evmAccount = account;

    // WDK exposes its provider config and active failover provider only through
    // protected runtime fields. Absorb that unstable boundary locally.
    const walletConfig: unknown = Reflect.get(account, "_config");
    const config =
      typeof walletConfig === "object" && walletConfig !== null
        ? walletConfig
        : {};
    const provider: unknown =
      "provider" in config ? config.provider : undefined;
    const retries: unknown = "retries" in config ? config.retries : undefined;

    if (!provider || (Array.isArray(provider) && provider.length === 0)) {
      throw new MissingWalletProviderError();
    }

    const normalizedOptions = normalizeOptions(options);

    this._validateOptions(normalizedOptions);

    this._options = normalizedOptions;
    this._sendMayRetry =
      Array.isArray(provider) &&
      (typeof retries === "number" ? retries : DEFAULT_RETRIES) > 0;
    const accountProvider = Reflect.get(account, "_provider") as WdkProvider;
    this._provider = createWdkProvider(accountProvider);

    const accountChainId = "chainId" in config ? config.chainId : undefined;
    this._accountConfiguredChainId =
      typeof accountChainId === "number" ? accountChainId : undefined;
  }

  /**
   * Supplies approved ERC-20 assets or native currency through VaultBundlesV1.
   *
   * Use {@link prepareSupply} to discover requirements or sign a token permit before submission.
   *
   * @param options.token - Address of the configured vault's asset.
   * @param options.amount - ERC-20 amount to deposit, in the asset's base units, exclusive with `nativeAmount`.
   * @param options.nativeAmount - Native amount in wei to wrap and deposit, exclusive with `amount`.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.slippageTolerance - Optional WAD-scaled override of the constructor tolerance.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The submitted deposit hash and fee.
   * @throws {MixedBundlesFundingError} when both funding amounts are supplied.
   * @throws {NonPositiveInputError} when funding is missing or zero.
   * @throws {NegativeInputError} when funding or slippage tolerance is negative.
   * @throws {InputExceedsMaxError} when funding exceeds uint256.
   * @throws {VaultAssetMismatchError} when the token differs from the configured vault asset.
   * @throws {UnsupportedBlueMarketIrmError} when a positive-debt vault market uses an unsupported IRM.
   * @throws {ChainIdMismatchError} when the provider is connected to another chain.
   * @throws {UnknownAddressError} when VaultBundlesV1 is not registered on the chain.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {NativeAmountOnNonWNativeVaultError} when native funding targets another vault asset.
   * @throws {ExcessiveSlippageToleranceError} when slippage exceeds the SDK maximum.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {InsufficientTokenBalanceError} when the wallet cannot fund the operation.
   * @throws {ReadOnlyAccountError} when submission requires a writable account.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * async function supplyApprovedUsdt(account: WalletAccountEvm) {
   *   const morpho = new MorphoProtocolEvm(account, { presets: { earn: "sky-money-usdt-savings" } });
   *   // Approve VaultBundlesV1 before calling; the result contains the deposit hash and fee.
   *   return morpho.supply({ token: "0xdAC17F958D2ee523a2206206994597C13D831ec7", amount: 1_000_000n });
   * }
   * ```
   */
  async supply(
    options: MorphoExclusiveSupplyOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<SupplyResult> {
    this._assertWritable("supply(options)");
    return await (await this.prepareSupply(options)).submit(undefined, config);
  }

  /**
   * Quotes a VaultBundlesV1 deposit using existing approvals or native funding.
   *
   * Use {@link prepareSupply} and its `quote` method when the deposit needs a signed token permit.
   *
   * @param options.token - Address of the configured vault's asset.
   * @param options.amount - ERC-20 amount to deposit, in the asset's base units, exclusive with `nativeAmount`.
   * @param options.nativeAmount - Native amount in wei to wrap and deposit, exclusive with `amount`.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.slippageTolerance - Optional WAD-scaled override of the constructor tolerance.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The deposit fee quote.
   * @throws {MixedBundlesFundingError} when both funding amounts are supplied.
   * @throws {NonPositiveInputError} when funding is missing or zero.
   * @throws {NegativeInputError} when funding or slippage tolerance is negative.
   * @throws {InputExceedsMaxError} when funding exceeds uint256.
   * @throws {VaultAssetMismatchError} when the token differs from the configured vault asset.
   * @throws {UnsupportedBlueMarketIrmError} when a positive-debt vault market uses an unsupported IRM.
   * @throws {ChainIdMismatchError} when the provider is connected to another chain.
   * @throws {UnknownAddressError} when VaultBundlesV1 is not registered on the chain.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {NativeAmountOnNonWNativeVaultError} when native funding targets another vault asset.
   * @throws {ExcessiveSlippageToleranceError} when slippage exceeds the SDK maximum.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * async function quoteApprovedUsdt(account: WalletAccountEvm) {
   *   const morpho = new MorphoProtocolEvm(account, { presets: { earn: "sky-money-usdt-savings" } });
   *   // Requires VaultBundlesV1 approval; returns the estimated deposit fee.
   *   return morpho.quoteSupply({ token: "0xdAC17F958D2ee523a2206206994597C13D831ec7", amount: 1_000_000n });
   * }
   * ```
   */
  async quoteSupply(
    options: MorphoExclusiveSupplyOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<Omit<SupplyResult, "hash">> {
    return await (await this.prepareSupply(options)).quote(undefined, config);
  }

  /**
   * Prepares a vault deposit once for requirement discovery, signing, quoting, and submission.
   *
   * The handle snapshots the validated token and funding amounts, so mutating `options` after this
   * method resolves cannot retarget the balance check or the built transaction.
   *
   * @param options.token - Address of the configured vault's asset.
   * @param options.amount - ERC-20 amount to deposit, in the asset's base units, exclusive with `nativeAmount`.
   * @param options.nativeAmount - Native amount in wei to wrap and deposit, exclusive with `amount`.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.slippageTolerance - Optional WAD-scaled override of the constructor tolerance.
   * @returns An immutable operation handle that retains the SDK action and its derived share-price bound.
   * @throws {MixedBundlesFundingError} when ERC-20 and native funding are both supplied.
   * @throws {NonPositiveInputError} when neither funding amount is supplied or the selected amount is zero.
   * @throws {NegativeInputError} when the selected funding amount is negative.
   * @throws {ChainIdMismatchError} when the wallet client is connected to another chain.
   * @throws {VaultAssetMismatchError} when the token differs from the configured vault asset.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import type { BundlesTokenRequirementSignature } from "@morpho-org/morpho-sdk";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import { createPublicClient, createWalletClient, custom, http, type Address } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * const USDT: Address = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *
   * export async function depositUsdt(
   *   account: WalletAccountEvm,
   *   provider: { request(args: { method: string; params?: readonly unknown[] }): Promise<unknown> },
   * ) {
   *   const userAddress = (await account.getAddress()) as Address;
   *   const publicClient = createPublicClient({ chain: mainnet, transport: http() });
   *   const walletClient = createWalletClient({
   *     account: userAddress,
   *     chain: mainnet,
   *     transport: custom(provider),
   *   });
   *
   *   const morpho = new MorphoProtocolEvm(account, {
   *     presets: { earn: "sky-money-usdt-savings" },
   *     supportSignature: true,
   *   });
   *   const prepared = await morpho.prepareSupply({ token: USDT, amount: 1_000_000n });
   *   const requirements = await prepared.getRequirements({
   *     useSimplePermit: true,
   *   });
   *
   *   let signature: BundlesTokenRequirementSignature | undefined;
   *   for (const requirement of requirements) {
   *     if ("sign" in requirement) {
   *       // Signable permit: folded into the deposit call instead of a separate transaction.
   *       signature = await requirement.sign(walletClient, userAddress);
   *     } else {
   *       // Plain approval: it must land on-chain before the deposit is submitted.
   *       const { hash } = await account.sendTransaction({
   *         to: requirement.to,
   *         value: requirement.value,
   *         data: requirement.data,
   *       });
   *       await publicClient.waitForTransactionReceipt({ hash: hash as `0x${string}` });
   *     }
   *   }
   *
   *   const result = await prepared.submit(signature);
   *   // result satisfies SupplyResult
   *   return result;
   * }
   * ```
   */
  async prepareSupply(
    options: MorphoExclusiveSupplyOptions,
  ): Promise<PreparedMorphoSupply> {
    const depositAmounts = normalizeDepositAmounts(options);
    // Snapshot the token before returning: the handle outlives this call, and rereading
    // `options.token` at submission time would let a caller mutating its own options
    // object check the balance of one token while the action deposits another.
    const operationOptions = { ...options };
    const { token } = operationOptions;
    const context = await this._getVaultContext();
    const action = await this._getSupplyAction(context, operationOptions);
    await this._revalidate(context);
    return Object.freeze({
      getRequirements: async (requirementOptions?: RequirementOptions) => {
        const operationRequirementOptions =
          requirementOptions === undefined
            ? undefined
            : {
                useSimplePermit: requirementOptions.useSimplePermit,
              };
        // Recheck the live chain before using the captured SDK action.
        await this._revalidate(context);
        const requirements = (await action.getRequirements(
          operationRequirementOptions,
        )) as readonly BundlesApprovalOrSignatureRequirement[];
        await this._revalidate(context);
        return requirements;
      },
      submit: async (
        requirementSignature?: BundlesTokenRequirementSignature,
        config?: Erc4337TransactionConfig,
      ) => {
        const operationSignature =
          snapshotRequirementSignature(requirementSignature);
        const operationConfig = normalizeTransactionConfig(config);
        // Recheck the live chain before balance checks or submission, including native funding.
        await this._revalidate(context);
        this._assertWritable("preparedSupply.submit()");
        if (depositAmounts.amount != null) {
          await this._assertTokenBalance(context, {
            token,
            amount: depositAmounts.amount,
          });
        }
        return await this._sendTransaction(
          {
            context,
            transaction: toWdkTransaction(
              action.buildTx(
                operationSignature ? [operationSignature] : undefined,
              ),
            ),
          },
          operationConfig,
        );
      },
      quote: async (
        requirementSignature?: BundlesTokenRequirementSignature,
        config?: Erc4337TransactionConfig,
      ) => {
        const operationSignature =
          snapshotRequirementSignature(requirementSignature);
        const operationConfig = normalizeTransactionConfig(config);
        // Recheck the live chain before quoting the captured SDK action.
        await this._revalidate(context);
        return await this._quoteTransaction(
          {
            context,
            transaction: toWdkTransaction(
              action.buildTx(
                operationSignature ? [operationSignature] : undefined,
              ),
            ),
          },
          operationConfig,
        );
      },
    });
  }

  private async _getSupplyAction(
    context: ChainContext,
    {
      token,
      amount,
      nativeAmount,
      onBehalfOf,
      slippageTolerance,
    }: MorphoExclusiveSupplyOptions,
  ) {
    const depositAmounts = normalizeDepositAmounts({ amount, nativeAmount });
    this._assertAddress("token", token);
    this._assertOptionalAddress("onBehalfOf", onBehalfOf);

    const userAddress = await this._getSdkUserAddress(onBehalfOf);
    const vault = await this._getVault(context);
    const accrualVault = await vault.entity.getData();

    if (!isAddressEqual(accrualVault.asset, token as Address)) {
      throw new VaultAssetMismatchError(accrualVault.asset, token as Address);
    }

    return vault.entity.deposit({
      ...depositAmounts,
      userAddress,
      vaultData: accrualVault,
      slippageTolerance: slippageTolerance ?? this._options.slippageTolerance,
    });
  }

  /**
   * Withdraws assets from the configured Morpho vault.
   *
   * The withdrawal is routed through VaultBundlesV1, which burns the account's vault shares. This
   * method resolves the prepared withdrawal's requirements first and submits only when the share
   * allowance meets the derived required share amount. Use {@link prepareWithdraw} otherwise, so requirement
   * resolution and submission share one immutable prepared-operation handle.
   *
   * @param options.token - Address of the configured vault's underlying asset.
   * @param options.amount - Asset amount to withdraw, in base units.
   * @param options.to - Optional asset recipient; when set, it must equal the wallet account address.
   * @param config - ERC-4337 transaction config override.
   * @returns The withdraw result.
   * @throws {AddressMismatchError} when `options.to` differs from the wallet account address.
   * @throws {VaultAssetMismatchError} when `options.token` differs from the configured vault asset.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {UnresolvedVaultWithdrawRequirementsError} when the share allowance is below the
   *   derived required share amount, so the withdrawal must go through {@link prepareWithdraw}.
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address during requirement resolution.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {ReadOnlyAccountError} when submission requires a writable account.
   * @example
   * ```ts
   * import MorphoProtocolEvm, { type WithdrawResult } from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * async function withdrawUsdt(account: WalletAccountEvm): Promise<WithdrawResult> {
   *   const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
   *   const morpho = new MorphoProtocolEvm(account, { presets: { earn: "sky-money-usdt-savings" } });
   *   // Requires a sufficient VaultBundlesV1 share allowance; use prepareWithdraw() otherwise.
   *   return morpho.withdraw({ token: USDT, amount: 1_000_000n });
   * }
   * ```
   */
  async withdraw(
    options: MorphoWithdrawOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<WithdrawResult> {
    this._assertWritable("withdraw(options)");
    const prepared = await this.prepareWithdraw(options);
    const requirements = await prepared.getRequirements();
    if (requirements.length > 0) {
      throw new UnresolvedVaultWithdrawRequirementsError(requirements.length);
    }
    return await prepared.submit(undefined, config);
  }

  /**
   * Quotes a vault withdrawal after checking its share-allowance requirement.
   *
   * If an approval or permit is needed, use {@link prepareWithdraw}, satisfy its requirements,
   * and call that same handle's `quote()` or `quote(signedPermit)`.
   *
   * @param options.token - Address of the configured vault's underlying asset.
   * @param options.amount - Asset amount to withdraw, in base units.
   * @param options.to - Optional asset recipient; when set, it must equal the wallet account address.
   * @param config - ERC-4337 transaction config override.
   * @returns The fee quote.
   * @throws {AddressMismatchError} when `options.to` differs from the wallet account address.
   * @throws {VaultAssetMismatchError} when `options.token` differs from the configured vault asset.
   * @throws {ChainIdMismatchError} when the provider is on another chain.
   * @throws {UnresolvedVaultWithdrawRequirementsError} when the VaultBundlesV1 share allowance is
   *   below the SDK-derived minimum share amount.
   * @throws {ExpiredDeadlineError} when requirement resolution happens after the action deadline.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless
   *   `supportDeployless` is `false`, when the deployless query reports malformed
   *   `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address during requirement resolution.
   * @throws {viem.BaseError} when a vault, allowance, or permit-nonce read fails.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import type { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * export async function quoteWithdrawal(account: WalletAccountReadOnlyEvm) {
   *   const morpho = new MorphoProtocolEvm(account, { presets: { earn: "sky-money-usdt-savings" } });
   *   // Requires a sufficient share allowance to be in place.
   *   return morpho.quoteWithdraw({ token: "0xdAC17F958D2ee523a2206206994597C13D831ec7", amount: 1_000_000n });
   *   // Resolves to { fee: bigint }.
   * }
   * ```
   */
  async quoteWithdraw(
    options: MorphoWithdrawOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<Omit<WithdrawResult, "hash">> {
    return await (await this.prepareWithdraw(options)).quote(undefined, config);
  }

  private async _getWithdrawAction(
    context: ChainContext,
    { token, amount, to }: MorphoWithdrawOptions,
  ) {
    const normalizedAmount = normalizeAmount(amount);
    this._assertAddress("token", token);
    this._assertOptionalAddress("to", to);

    const userAddress = (await this._evmAccount.getAddress()) as Address;
    if (to !== undefined && !isAddressEqual(to as Address, userAddress)) {
      throw new AddressMismatchError(userAddress, to as Address);
    }

    const vault = await this._getVault(context);
    const accrualVault = await vault.entity.getData();

    if (!isAddressEqual(accrualVault.asset, token as Address)) {
      throw new VaultAssetMismatchError(accrualVault.asset, token as Address);
    }

    return vault.entity.withdraw({
      amount: normalizedAmount,
      userAddress,
      vaultData: accrualVault,
      slippageTolerance: this._options.slippageTolerance,
    });
  }

  /**
   * Prepares a vault withdrawal once for requirement discovery, signing, quoting, and submission.
   *
   * @param options.token - Address of the configured vault's underlying asset.
   * @param options.amount - Asset amount to withdraw, in base units.
   * @param options.to - Optional asset recipient; when set, it must equal the wallet account address.
   * @returns An immutable operation handle that retains the minimum required vault-share amount.
   * @throws {AddressMismatchError} when `options.to` differs from the wallet account address.
   * @throws {VaultAssetMismatchError} when `options.token` differs from the configured vault asset.
   * @throws {ChainIdMismatchError} when the wallet client is connected to another chain.
   * @throws {ExpiredDeadlineError} when requirement resolution happens after the action deadline.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {viem.BaseError} when a vault, allowance, or permit-nonce read fails.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function prepareWithdrawal(account: WalletAccountEvm) {
   *   const vault = "0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB";
   *   const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
   *   const morpho = new MorphoProtocolEvm(account, {
   *     earnVaultAddress: vault,
   *     chainId: mainnet.id,
   *     supportSignature: true,
   *   });
   *   return morpho.prepareWithdraw({ token: usdc, amount: 1_000_000n });
   * }
   * ```
   */
  async prepareWithdraw(
    options: MorphoWithdrawOptions,
  ): Promise<PreparedMorphoWithdraw> {
    const operationOptions = { ...options };
    const context = await this._getVaultContext();
    const action = await this._getWithdrawAction(context, operationOptions);
    await this._revalidate(context);
    return Object.freeze({
      getRequirements: async () => {
        // Recheck the live chain before using the captured SDK action.
        await this._revalidate(context);
        const requirements =
          (await action.getRequirements()) as readonly VaultSharesApprovalOrSignatureRequirement[];
        await this._revalidate(context);
        return requirements;
      },
      submit: async (
        requirementSignature?: Erc2612RequirementSignature,
        config?: Erc4337TransactionConfig,
      ) => {
        const operationSignature =
          snapshotRequirementSignature(requirementSignature);
        const operationConfig = normalizeTransactionConfig(config);
        // Recheck the live chain before validating requirements or submitting the captured action.
        await this._revalidate(context);
        this._assertWritable("preparedWithdraw.submit()");
        if (operationSignature == null) {
          const requirements = await action.getRequirements();
          if (requirements.length > 0) {
            throw new UnresolvedVaultWithdrawRequirementsError(
              requirements.length,
            );
          }
        }
        return await this._sendTransaction(
          {
            context,
            transaction: toWdkTransaction(
              action.buildTx(
                operationSignature ? [operationSignature] : undefined,
              ),
            ),
          },
          operationConfig,
        );
      },
      quote: async (
        requirementSignature?: Erc2612RequirementSignature,
        config?: Erc4337TransactionConfig,
      ) => {
        const operationSignature =
          snapshotRequirementSignature(requirementSignature);
        const operationConfig = normalizeTransactionConfig(config);
        // Recheck the live chain before reading requirements or estimating the captured action.
        await this._revalidate(context);
        if (operationSignature == null) {
          const requirements = await action.getRequirements();
          if (requirements.length > 0) {
            throw new UnresolvedVaultWithdrawRequirementsError(
              requirements.length,
            );
          }
        }
        return await this._quoteTransaction(
          {
            context,
            transaction: toWdkTransaction(
              action.buildTx(
                operationSignature ? [operationSignature] : undefined,
              ),
            ),
          },
          operationConfig,
        );
      },
    });
  }

  /**
   * Borrows assets from the configured Morpho Blue market.
   *
   * Call `getBorrowRequirements(options)` first and satisfy every returned
   * requirement. When
   * offchain signatures are enabled (`supportSignature: true`), sign the returned
   * authorization requirement and pass it via `options.requirementSignature` to
   * fold `setAuthorizationWithSig` into the BlueBundlesV1 call; otherwise submit
   * the returned authorization transaction separately first.
   *
   * @param options.token - Address of the configured market's loan token.
   * @param options.amount - Loan-token amount to borrow, in base units.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.reallocations - Optional Vault V2 BluePublicAllocator reallocations.
   * @param options.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
   * @param options.requirementSignature - Optional signed BlueBundlesV1 authorization returned by
   *   {@link getBorrowRequirements}.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK borrow result, including the submitted transaction hash and fee data.
   * @throws {NegativeInputError} when maxPenalty is negative.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {InputExceedsMaxError} when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ChainIdMismatchError} when the wallet client is connected to another chain.
   * @throws {NonPositiveInputError} when the amount or a reallocation amount is not positive.
   * @throws {BorrowExceedsSafeLtvError} when the resulting position exceeds buffered LLTV.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @throws {ReadOnlyAccountError} when submission requires a writable account.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function borrowUsdt(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const result = await morpho.borrow({ token: market.loanToken, amount: 1_000_000n });
   *   // result satisfies BorrowResult
   *   return result;
   * }
   * ```
   */
  async borrow(
    options: MorphoBorrowOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<BorrowResult> {
    this._assertWritable("borrow(options)");
    const operationOptions = normalizeBorrowOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const context = await this._getMarketContext();
    const tx = await this._getBorrowTransaction(context, operationOptions);

    return await this._sendTransaction(tx, operationConfig);
  }

  /**
   * Returns Morpho SDK authorization requirements for a BlueBundlesV1 borrow.
   *
   * @param options.token - Address of the configured market's loan token.
   * @param options.amount - Loan-token amount to borrow, in base units.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.reallocations - Optional Vault V2 BluePublicAllocator reallocations.
   * @param options.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
   * @param options.requirementSignature - Optional previously signed authorization whose deadline
   *   is reused while resolving a fresh requirement set.
   * @returns A readonly list containing a BlueBundlesV1 authorization transaction or signable
   *   authorization requirement when one is needed.
   * @throws {NegativeInputError} when maxPenalty is negative.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {InputExceedsMaxError} when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ChainIdMismatchError} when the wallet client is connected to another chain.
   * @throws {BorrowExceedsSafeLtvError} when the resulting position exceeds buffered LLTV.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered on the target chain.
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address.
   * @throws {viem.BaseError} when a market, position, or authorization read fails.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function getBorrowRequirements(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const requirements = await morpho.getBorrowRequirements({
   *     token: market.loanToken,
   *     amount: 1_000_000n,
   *   });
   *   // requirements satisfies readonly AuthorizationOrSignatureRequirement[]
   *   return requirements;
   * }
   * ```
   */
  getBorrowRequirements(
    options: MorphoBorrowOptions,
  ): Promise<readonly AuthorizationOrSignatureRequirement[]>;
  async getBorrowRequirements(options: MorphoBorrowOptions) {
    const operationOptions = normalizeBorrowOptions(options);
    const context = await this._getMarketContext();
    const action = await this._getBorrowAction(context, operationOptions);
    const requirements = await action.getRequirements();
    await this._revalidate(context);

    return requirements;
  }

  /**
   * Quotes the cost of a borrow transaction.
   *
   * @param options.token - Address of the configured market's loan token.
   * @param options.amount - Loan-token amount to borrow, in base units.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.reallocations - Optional Vault V2 BluePublicAllocator reallocations.
   * @param options.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
   * @param options.requirementSignature - Optional signed BlueBundlesV1 authorization.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK borrow fee quote without a transaction hash.
   * @throws {NegativeInputError} when maxPenalty is negative.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {InputExceedsMaxError} when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ChainIdMismatchError} when the wallet client is connected to another chain.
   * @throws {BorrowExceedsSafeLtvError} when the resulting position exceeds buffered LLTV.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function quoteBorrowUsdt(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const quote = await morpho.quoteBorrow({ token: market.loanToken, amount: 1_000_000n });
   *   // quote satisfies Omit<BorrowResult, "hash">
   *   return quote;
   * }
   * ```
   */
  async quoteBorrow(
    options: MorphoBorrowOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<Omit<BorrowResult, "hash">> {
    const operationOptions = normalizeBorrowOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const context = await this._getMarketContext();
    const tx = await this._getBorrowTransaction(context, operationOptions);

    return await this._quoteTransaction(tx, operationConfig);
  }

  private async _getBorrowAction(
    context: ChainContext,
    {
      token,
      amount,
      onBehalfOf,
      reallocations,
      maxPenalty,
      requirementSignature,
    }: MorphoBorrowOptions,
  ) {
    const normalizedAmount = normalizeAmount(amount);
    this._assertAddress("token", token);
    this._assertOptionalAddress("onBehalfOf", onBehalfOf);

    const userAddress = await this._getSdkUserAddress(onBehalfOf);
    const market = await this._getMarket(context);

    if (!isAddressEqual(market.params.loanToken, token as Address)) {
      throw new MarketTokenMismatchError({
        token,
        expectedToken: market.params.loanToken,
        kind: "loan",
      });
    }

    const positionData = await market.entity.getPositionData(userAddress);

    return market.entity.borrow({
      userAddress,
      borrowAssets: normalizedAmount,
      positionData,
      reallocations,
      maxPenalty,
      deadline: getBlueBundlesV1Deadline(requirementSignature),
    });
  }

  private async _getBorrowTransaction(
    context: ChainContext,
    options: MorphoBorrowOptions,
  ): Promise<PreparedTransaction> {
    const action = await this._getBorrowAction(context, options);

    return {
      context,
      transaction: toWdkTransaction(
        action.buildTx(
          options.requirementSignature
            ? [options.requirementSignature]
            : undefined,
        ),
      ),
    };
  }

  /**
   * Repays assets to the configured Morpho Blue market.
   *
   * Pass `amount: "max"` to use BlueBundlesV1's saturated full-repay mode.
   *
   * @param options.token - Address of the configured market's loan token.
   * @param options.amount - Assets to repay, in loan token base units, or `"max"` to repay all current borrow shares.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional BlueBundlesV1 token-funding signature returned by
   *   {@link getRepayRequirements}.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK repay result, including the submitted transaction hash and fee data.
   * @throws {RepayExceedsDebtError} when an exact asset repayment exceeds the live debt.
   * @throws {InputExceedsMaxError} when the full-share repayment deadline exceeds its quote horizon.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {ChainIdMismatchError} when the provider chain changes or conflicts with the configured target.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @throws {InsufficientTokenBalanceError} when the wallet cannot fund the operation.
   * @throws {ReadOnlyAccountError} when submission requires a writable account.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function repayUsdt(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const result = await morpho.repay({ token: market.loanToken, amount: 1_000_000n });
   *   // result satisfies RepayResult
   *   return result;
   * }
   * ```
   */
  async repay(
    options: MorphoRepayOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<RepayResult> {
    this._assertWritable("repay(options)");
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const amount =
      operationOptions.amount === "max"
        ? "max"
        : normalizeAmount(operationOptions.amount);
    const context = await this._getMarketContext();

    if (amount !== "max") {
      await this._assertTokenBalance(context, {
        token: operationOptions.token,
        amount,
      });
    }

    const tx = await this._getRepayTransaction(context, operationOptions);

    return await this._sendTransaction(tx, operationConfig);
  }

  /**
   * Returns Morpho SDK requirements for a repay.
   *
   * Classic approvals are unlimited, subject to the token-specific approval cap.
   *
   * @param options.token - Address of the configured market's loan token.
   * @param options.amount - Assets to repay, in loan token base units, or `"max"` to repay all current borrow shares.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional previously signed token requirement whose
   *   deadline is reused while resolving a fresh requirement set.
   * @param requirementOptions.useSimplePermit - Prefer ERC-2612 when the token supports it.
   * @param requirementOptions.permit2Nonce - Deprecated and ignored.
   * @returns A readonly list of BlueBundlesV1 loan-token approvals or signable token requirements.
   * @throws {InputExceedsMaxError} when a nonce or full-share quote deadline exceeds its bound.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {ChainIdMismatchError} when the provider chain changes or conflicts with the configured target.
   * @throws {UnknownTokenError} when the token's `decimals()` reverts, has no code, returns
   *   undecodable data, or is out of range.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless
   *   `supportDeployless` is `false`, when the deployless query reports malformed
   *   `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address.
   * @throws {viem.BaseError} when a position, allowance, or nonce read fails.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function getRepayRequirements(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const requirements = await morpho.getRepayRequirements({
   *     token: market.loanToken,
   *     amount: 1_000_000n,
   *   });
   *   // requirements satisfies readonly BundlesApprovalOrSignatureRequirement[]
   *   return requirements;
   * }
   * ```
   */
  getRepayRequirements(
    options: MorphoRepayOptions,
    requirementOptions?: RequirementOptions,
  ): Promise<readonly BundlesApprovalOrSignatureRequirement[]>;
  async getRepayRequirements(
    options: MorphoRepayOptions,
    requirementOptions?: RequirementOptions,
  ) {
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationRequirementOptions =
      requirementOptions === undefined ? undefined : { ...requirementOptions };
    const context = await this._getMarketContext();
    const action = await this._getRepayAction(context, operationOptions);
    const requirements = await action.getRequirements(
      operationRequirementOptions,
    );
    await this._revalidate(context);

    return requirements;
  }

  /**
   * Quotes the cost of a repay transaction.
   *
   * @param options.token - Address of the configured market's loan token.
   * @param options.amount - Assets to repay, in loan token base units, or `"max"` to repay all current borrow shares.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional BlueBundlesV1 token-funding signature.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK repay fee quote without a transaction hash.
   * @throws {RepayExceedsDebtError} when an exact asset repayment exceeds the live debt.
   * @throws {InputExceedsMaxError} when the full-share repayment deadline exceeds its quote horizon.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {ChainIdMismatchError} when the provider chain changes or conflicts with the configured target.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function quoteRepayUsdt(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const quote = await morpho.quoteRepay({ token: market.loanToken, amount: 1_000_000n });
   *   // quote satisfies Omit<RepayResult, "hash">
   *   return quote;
   * }
   * ```
   */
  async quoteRepay(
    options: MorphoRepayOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<Omit<RepayResult, "hash">> {
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const context = await this._getMarketContext();
    const tx = await this._getRepayTransaction(context, operationOptions);

    return await this._quoteTransaction(tx, operationConfig);
  }

  private async _getRepayAction(
    context: ChainContext,
    { token, amount, onBehalfOf, requirementSignature }: MorphoRepayOptions,
  ) {
    const normalizedAmount = amount === "max" ? "max" : normalizeAmount(amount);
    this._assertAddress("token", token);
    this._assertOptionalAddress("onBehalfOf", onBehalfOf);

    const userAddress = await this._getSdkUserAddress(onBehalfOf);
    const market = await this._getMarket(context);

    if (!isAddressEqual(market.params.loanToken, token as Address)) {
      throw new MarketTokenMismatchError({
        token,
        expectedToken: market.params.loanToken,
        kind: "loan",
      });
    }

    const positionData = await market.entity.getPositionData(userAddress);
    const repayAmount =
      normalizedAmount === "max"
        ? { repayShares: maxUint256 }
        : { repayAssets: normalizedAmount };

    return market.entity.repay({
      ...repayAmount,
      userAddress,
      positionData,
      deadline: getBlueBundlesV1Deadline(requirementSignature),
    });
  }

  private async _getRepayTransaction(
    context: ChainContext,
    options: MorphoRepayOptions,
  ): Promise<PreparedTransaction> {
    const action = await this._getRepayAction(context, options);

    return {
      context,
      transaction: toWdkTransaction(
        action.buildTx(
          options.requirementSignature
            ? [options.requirementSignature]
            : undefined,
        ),
      ),
    };
  }

  /**
   * Supplies collateral to the configured Morpho Blue market.
   *
   * Use `getSupplyCollateralRequirements(options)` first if the account has
   * not approved BlueBundlesV1 as the required spender.
   *
   * For direct ERC-20 approvals, use `WalletAccountEvm#approve` or
   * `WalletAccountEvmErc4337#approve` before calling this method.
   * BlueBundlesV1 collateral funding is either ERC-20 or native, not both.
   *
   * @param options.token - Address of the configured market's collateral token.
   * @param options.amount - ERC-20 collateral amount, in collateral token base units, exclusive with `nativeAmount`.
   * @param options.nativeAmount - Native collateral amount in wei, exclusive with `amount`.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional BlueBundlesV1 token-funding signature returned by
   *   {@link getSupplyCollateralRequirements}; unavailable for native funding.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK collateral-supply result, including the transaction hash and fee data.
   * @throws {MixedBlueCollateralFundingError} when ERC-20 and native funding are both supplied.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets a non-wrapped-native token.
   * @throws {NonPositiveInputError} when the selected collateral amount is not positive.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @throws {InsufficientTokenBalanceError} when the wallet cannot fund the operation.
   * @throws {ReadOnlyAccountError} when submission requires a writable account.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function supplyWstEthCollateral(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const result = await morpho.supplyCollateral({
   *     token: market.collateralToken,
   *     amount: 10n ** 18n,
   *   });
   *   // result satisfies SupplyResult
   *   return result;
   * }
   * ```
   */
  async supplyCollateral(
    options: MorphoCollateralSupplyOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<SupplyResult> {
    this._assertWritable("supplyCollateral(options)");
    if (options.amount !== undefined && options.nativeAmount !== undefined) {
      throw new MixedBlueCollateralFundingError();
    }
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const depositAmounts = normalizeDepositAmounts(operationOptions);
    const context = await this._getMarketContext();
    if (depositAmounts.amount == null) {
      this._assertAddress("token", operationOptions.token);
    } else {
      await this._assertTokenBalance(context, {
        token: operationOptions.token,
        amount: depositAmounts.amount,
      });
    }

    const tx = await this._getSupplyCollateralTransaction(
      context,
      operationOptions,
    );

    return await this._sendTransaction(tx, operationConfig);
  }

  /**
   * Returns Morpho SDK requirements for supplying collateral.
   *
   * @param options.token - Address of the configured market's collateral token.
   * @param options.amount - ERC-20 collateral amount, in collateral token base units, exclusive with `nativeAmount`.
   * @param options.nativeAmount - Native collateral amount in wei, exclusive with `amount`.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional previously signed token requirement whose
   *   deadline is reused while resolving a fresh requirement set.
   * @param requirementOptions.useSimplePermit - Prefer ERC-2612 when the token supports it.
   * @param requirementOptions.permit2Nonce - Deprecated and ignored.
   * @returns A readonly list of BlueBundlesV1 collateral-token approvals or signable requirements;
   *   native funding returns an empty list.
   * @throws {MixedBlueCollateralFundingError} when ERC-20 and native funding are both supplied.
   * @throws {UnknownTokenError} when the token's `decimals()` reverts, has no code, returns
   *   undecodable data, or is out of range.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless
   *   `supportDeployless` is `false`, when the deployless query reports malformed
   *   `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address.
   * @throws {viem.BaseError} when an allowance, nonce, or token-metadata read fails.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function getCollateralRequirements(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const requirements = await morpho.getSupplyCollateralRequirements({
   *     token: market.collateralToken,
   *     amount: 10n ** 18n,
   *   });
   *   // requirements satisfies readonly BundlesApprovalOrSignatureRequirement[]
   *   return requirements;
   * }
   * ```
   */
  getSupplyCollateralRequirements(
    options: MorphoCollateralSupplyOptions,
    requirementOptions?: RequirementOptions,
  ): Promise<readonly BundlesApprovalOrSignatureRequirement[]>;
  async getSupplyCollateralRequirements(
    options: MorphoCollateralSupplyOptions,
    requirementOptions?: RequirementOptions,
  ) {
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationRequirementOptions =
      requirementOptions === undefined ? undefined : { ...requirementOptions };
    const context = await this._getMarketContext();
    const action = await this._getSupplyCollateralAction(
      context,
      operationOptions,
    );
    const requirements = await action.getRequirements(
      operationRequirementOptions,
    );
    await this._revalidate(context);

    return requirements;
  }

  /**
   * Quotes the cost of supplying collateral.
   *
   * @param options.token - Address of the configured market's collateral token.
   * @param options.amount - ERC-20 collateral amount, in collateral token base units, exclusive with `nativeAmount`.
   * @param options.nativeAmount - Native collateral amount in wei, exclusive with `amount`.
   * @param options.onBehalfOf - Optional position owner; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional BlueBundlesV1 token-funding signature.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK collateral-supply fee quote without a transaction hash.
   * @throws {MixedBlueCollateralFundingError} when ERC-20 and native funding are both supplied.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets a non-wrapped-native token.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function quoteWstEthCollateral(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const quote = await morpho.quoteSupplyCollateral({
   *     token: market.collateralToken,
   *     amount: 10n ** 18n,
   *   });
   *   // quote satisfies Omit<SupplyResult, "hash">
   *   return quote;
   * }
   * ```
   */
  async quoteSupplyCollateral(
    options: MorphoCollateralSupplyOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<Omit<SupplyResult, "hash">> {
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const context = await this._getMarketContext();
    const tx = await this._getSupplyCollateralTransaction(
      context,
      operationOptions,
    );

    return await this._quoteTransaction(tx, operationConfig);
  }

  private async _getSupplyCollateralAction(
    context: ChainContext,
    {
      token,
      amount,
      nativeAmount,
      onBehalfOf,
      requirementSignature,
    }: MorphoCollateralSupplyOptions,
  ) {
    if (amount !== undefined && nativeAmount !== undefined) {
      throw new MixedBlueCollateralFundingError();
    }
    const normalizedAmounts = normalizeDepositAmounts({ amount, nativeAmount });
    this._assertAddress("token", token);
    this._assertOptionalAddress("onBehalfOf", onBehalfOf);

    const userAddress = await this._getSdkUserAddress(onBehalfOf);
    const market = await this._getMarket(context);

    if (!isAddressEqual(market.params.collateralToken, token as Address)) {
      throw new MarketTokenMismatchError({
        token,
        expectedToken: market.params.collateralToken,
        kind: "collateral",
      });
    }

    const collateralAssets =
      normalizedAmounts.nativeAmount ?? normalizedAmounts.amount;

    return market.entity.supplyCollateral({
      collateralAssets,
      nativeAmount: normalizedAmounts.nativeAmount,
      userAddress,
      deadline: getBlueBundlesV1Deadline(requirementSignature),
    });
  }

  private async _getSupplyCollateralTransaction(
    context: ChainContext,
    options: MorphoCollateralSupplyOptions,
  ): Promise<PreparedTransaction> {
    const action = await this._getSupplyCollateralAction(context, options);

    return {
      context,
      transaction: toWdkTransaction(
        action.buildTx(
          options.requirementSignature
            ? [options.requirementSignature]
            : undefined,
        ),
      ),
    };
  }

  /**
   * Withdraws collateral from the configured Morpho Blue market.
   *
   * @param options.token - Address of the configured market's collateral token.
   * @param options.amount - Collateral amount to withdraw, in base units.
   * @param options.to - Optional recipient; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional signed BlueBundlesV1 authorization returned by
   *   {@link getWithdrawCollateralRequirements}.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK collateral-withdrawal result, including the transaction hash and fee data.
   * @throws {WithdrawExceedsCollateralError} when the amount exceeds the live collateral balance.
   * @throws {MissingMarketPriceError} when the post-withdrawal health check has no oracle price.
   * @throws {WithdrawMakesPositionUnhealthyError} when withdrawal would exceed buffered LLTV.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {MaximumFeeExceededError} when the wallet's transactionMaxFee is set and execution, L1 data, and operator fees on Optimism or Base exceed it.
   * @throws {InvalidTransactionMaxFeeError} when the EOA wallet's transaction fee configuration is invalid.
   * @throws {UnconfirmedBroadcastError} for EOA sends when a timeout, transport
   *   failure without an HTTP status, or HTTP 502/504/524 leaves delivery uncertain;
   *   also when a reconciliation lookup fails or a retrying failover provider's
   *   rejected send is not found. ERC-4337 bundler errors are rethrown unchanged.
   * @throws {InvalidTransactionHashError} when the wallet returns a malformed hash; ERC-4337 errors
   *   include a hint when the user operation may already be in flight.
   * @throws {PaymasterApprovalSpenderMismatchError} when an ERC-4337 token-paymaster quote names a
   *   fee-token spender other than the configured `paymasterAddress`.
   * @throws {UnsupportedOperationError} when the installed WDK lacks the signing hook
   *   needed to revalidate the chain before ERC-4337 signing and submission.
   * @throws {PaymasterApprovalGuardUnavailableError} when an ERC-4337 token-paymaster
   *   write runs against a WDK or AbstractionKit that no longer exposes the hook
   *   the approval check relies on.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @throws {ReadOnlyAccountError} when submission requires a writable account.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function withdrawWstEthCollateral(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const result = await morpho.withdrawCollateral({
   *     token: market.collateralToken,
   *     amount: 10n ** 17n,
   *   });
   *   // result satisfies WithdrawResult
   *   return result;
   * }
   * ```
   */
  async withdrawCollateral(
    options: MorphoWithdrawCollateralOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<WithdrawResult> {
    this._assertWritable("withdrawCollateral(options)");
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const context = await this._getMarketContext();
    const tx = await this._getWithdrawCollateralTransaction(
      context,
      operationOptions,
    );

    return await this._sendTransaction(tx, operationConfig);
  }

  /**
   * Returns Morpho SDK authorization requirements for withdrawing collateral.
   *
   * Submit a returned authorization transaction before withdrawing, or sign a
   * returned signature request and pass it as `requirementSignature`.
   *
   * @param options.token - Address of the configured market's collateral token.
   * @param options.amount - Collateral amount to withdraw, in base units.
   * @param options.to - Optional recipient; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional previously signed authorization whose deadline
   *   is reused while resolving a fresh requirement set.
   * @returns A readonly list containing a BlueBundlesV1 authorization transaction or signable
   *   authorization requirement when one is needed.
   * @throws {WithdrawExceedsCollateralError} when the amount exceeds the live collateral balance.
   * @throws {MissingMarketPriceError} when the post-withdrawal health check has no oracle price.
   * @throws {WithdrawMakesPositionUnhealthyError} when withdrawal would exceed buffered LLTV.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered on the target chain.
   * @throws {MissingContractCodeError} when a fixed bundles or protocol contract has no code
   *   at its registered address.
   * @throws {viem.BaseError} when a position or authorization read fails.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function getCollateralWithdrawalRequirements(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const requirements = await morpho.getWithdrawCollateralRequirements({
   *     token: market.collateralToken,
   *     amount: 10n ** 17n,
   *   });
   *   // requirements satisfies readonly AuthorizationOrSignatureRequirement[]
   *   return requirements;
   * }
   * ```
   */
  getWithdrawCollateralRequirements(
    options: MorphoWithdrawCollateralOptions,
  ): Promise<readonly AuthorizationOrSignatureRequirement[]>;
  async getWithdrawCollateralRequirements(
    options: MorphoWithdrawCollateralOptions,
  ) {
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const context = await this._getMarketContext();
    const action = await this._getWithdrawCollateralAction(
      context,
      operationOptions,
    );
    const requirements = await action.getRequirements();
    await this._revalidate(context);

    return requirements;
  }

  /**
   * Quotes the cost of withdrawing collateral.
   *
   * @param options.token - Address of the configured market's collateral token.
   * @param options.amount - Collateral amount to withdraw, in base units.
   * @param options.to - Optional recipient; when set, it must equal the wallet address.
   * @param options.requirementSignature - Optional signed BlueBundlesV1 authorization.
   * @param config - Optional ERC-4337 transaction configuration override.
   * @returns The WDK collateral-withdrawal fee quote without a transaction hash.
   * @throws {WithdrawExceedsCollateralError} when the amount exceeds the live collateral balance.
   * @throws {MissingMarketPriceError} when the post-withdrawal health check has no oracle price.
   * @throws {WithdrawMakesPositionUnhealthyError} when withdrawal would exceed buffered LLTV.
   * @throws {BlueBundlesV1DeadlineExceedsWindowError} when `options.requirementSignature` carries a deadline beyond the bounded execution window.
   * @throws {InvalidAmountTypeError} when an amount is not a number or bigint.
   * @throws {UnsafeAmountError} when a numeric amount is not a safe integer.
   * @throws {NonPositiveInputError} when an amount is zero or negative.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {AddressMismatchError} when the owner or collateral recipient differs from the wallet.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @throws {MarketTokenMismatchError} when a token differs from the configured market token.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import type { WalletAccountEvm } from "@tetherto/wdk-wallet-evm";
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { mainnet } from "viem/chains";
   *
   * export async function quoteWstEthWithdrawal(account: WalletAccountEvm) {
   *   const market = markets[mainnet.id].usdt_wstEth;
   *   const morpho = new MorphoProtocolEvm(account, {
   *     borrowMarketParams: market,
   *     chainId: mainnet.id,
   *   });
   *   const quote = await morpho.quoteWithdrawCollateral({
   *     token: market.collateralToken,
   *     amount: 10n ** 17n,
   *   });
   *   // quote satisfies Omit<WithdrawResult, "hash">
   *   return quote;
   * }
   * ```
   */
  async quoteWithdrawCollateral(
    options: MorphoWithdrawCollateralOptions,
    config?: Erc4337TransactionConfig,
  ): Promise<Omit<WithdrawResult, "hash">> {
    const operationOptions = snapshotRequirementSignatureOptions(options);
    const operationConfig = normalizeTransactionConfig(config);
    const context = await this._getMarketContext();
    const tx = await this._getWithdrawCollateralTransaction(
      context,
      operationOptions,
    );

    return await this._quoteTransaction(tx, operationConfig);
  }

  private async _getWithdrawCollateralTransaction(
    context: ChainContext,
    options: MorphoWithdrawCollateralOptions,
  ): Promise<PreparedTransaction> {
    const action = await this._getWithdrawCollateralAction(context, options);

    return {
      context,
      transaction: toWdkTransaction(
        action.buildTx(
          options.requirementSignature
            ? [options.requirementSignature]
            : undefined,
        ),
      ),
    };
  }

  private async _getWithdrawCollateralAction(
    context: ChainContext,
    {
      token,
      amount,
      to,
      requirementSignature,
    }: MorphoWithdrawCollateralOptions,
  ) {
    const normalizedAmount = normalizeAmount(amount);
    this._assertAddress("token", token);
    this._assertOptionalAddress("to", to);

    const userAddress = (await this._evmAccount.getAddress()) as Address;
    const market = await this._getMarket(context);

    if (!isAddressEqual(market.params.collateralToken, token as Address)) {
      throw new MarketTokenMismatchError({
        token,
        expectedToken: market.params.collateralToken,
        kind: "collateral",
      });
    }

    if (to !== undefined && !isAddressEqual(to as Address, userAddress)) {
      throw new AddressMismatchError(userAddress, to as Address);
    }

    const positionData = await market.entity.getPositionData(userAddress);

    return market.entity.withdrawCollateral({
      userAddress,
      positionData,
      collateralAssets: normalizedAmount,
      deadline: getBlueBundlesV1Deadline(requirementSignature),
    });
  }

  /**
   * Returns this or another account's configured vault position.
   *
   * @param account - If set, returns the vault position for the given address.
   * @returns The vault position.
   * @throws {ChainIdMismatchError} when provider chain context changes mid-operation or conflicts
   *   with configured target or cached ERC-4337 account context.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * const account = new WalletAccountReadOnlyEvm(
   *   "0x405005C7c4422390F4B334F64Cf20E0b767131d0",
   *   { provider: "https://<your-mainnet-rpc>" },
   * );
   * const morpho = new MorphoProtocolEvm(account, {
   *   presets: { earn: "sky-money-usdt-savings" },
   * });
   * const position = await morpho.getVaultPosition();
   * // position satisfies VaultPosition
   * ```
   */
  async getVaultPosition(account?: string): Promise<VaultPosition> {
    const context = await this._getVaultContext();
    const position = await this._getVaultPosition(context, account);
    await this._revalidate(context);

    return position;
  }

  private async _getVaultPosition(
    context: ChainContext,
    account?: string,
  ): Promise<VaultPosition> {
    this._assertOptionalAddress("account", account);

    const userAddress =
      (account as Address | undefined) ??
      ((await this._evmAccount.getAddress()) as Address);
    const vault = await this._getVault(context);
    const data = await vault.entity.getData();
    const client = await this._getViemClient(context);
    const shares = await client.readContract({
      address: vault.address,
      abi: erc4626Abi,
      functionName: "balanceOf",
      args: [userAddress],
    });

    return {
      shares,
      assets: data.toAssets(shares),
      vaultAddress: vault.address,
    };
  }

  /**
   * Returns this or another account's configured market position.
   *
   * @param account - If set, returns the market position for the given address.
   * @returns The market position.
   * @throws {ChainIdMismatchError} when provider chain context changes mid-operation or conflicts
   *   with configured target or cached ERC-4337 account context.
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * const account = new WalletAccountReadOnlyEvm(
   *   "0x405005C7c4422390F4B334F64Cf20E0b767131d0",
   *   { provider: "https://<your-mainnet-rpc>" },
   * );
   * const morpho = new MorphoProtocolEvm(account, {
   *   presets: { borrow: "wsteth" },
   * });
   * const position = await morpho.getMarketPosition();
   * // position satisfies MarketPosition
   * ```
   */
  async getMarketPosition(account?: string): Promise<MarketPosition> {
    const context = await this._getMarketContext();
    const position = await this._getMarketPosition(context, account);
    await this._revalidate(context);

    return position;
  }

  private async _getMarketPosition(
    context: ChainContext,
    account?: string,
  ): Promise<MarketPosition> {
    this._assertOptionalAddress("account", account);

    const userAddress =
      (account as Address | undefined) ??
      ((await this._evmAccount.getAddress()) as Address);
    const market = await this._getMarket(context);
    const position = await market.entity.getPositionData(userAddress);

    return {
      supplyShares: position.supplyShares,
      borrowShares: position.borrowShares,
      borrowAssets: position.borrowAssets,
      collateral: position.collateral,
      marketId: market.params.id,
    };
  }

  /**
   * Returns this or another account's configured vault and market data.
   *
   * @param account - If set, returns the data for the given address.
   * @returns The account data.
   * @throws {ChainIdMismatchError} when provider chain context changes mid-operation or conflicts
   *   with configured target or cached ERC-4337 account context.
   * @throws {UnknownTokenError} when the vault share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or, unless `supportDeployless` is `false`, when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {InvalidAddressError} when an address input is invalid.
   * @throws {MissingMorphoTargetError} when the required vault or market is not configured.
   * @example
   * ```ts
   * import MorphoProtocolEvm from "@morpho-org/wdk-protocol-lending-morpho-evm";
   * import { WalletAccountReadOnlyEvm } from "@tetherto/wdk-wallet-evm";
   *
   * const account = new WalletAccountReadOnlyEvm(
   *   "0x405005C7c4422390F4B334F64Cf20E0b767131d0",
   *   { provider: "https://<your-mainnet-rpc>" },
   * );
   * const morpho = new MorphoProtocolEvm(account, {
   *   presets: { earn: "sky-money-usdt-savings", borrow: "wsteth" },
   * });
   * const data = await morpho.getAccountData();
   * // data satisfies AccountData
   * ```
   */
  async getAccountData(account?: string): Promise<AccountData> {
    const context = await this._getChainContext();
    this._assertTargetChain(this._resolveVaultTarget(), context);
    this._assertTargetChain(this._resolveMarketTarget(), context);
    const [vault, market] = await Promise.all([
      this._getVaultPosition(context, account),
      this._getMarketPosition(context, account),
    ]);
    await this._revalidate(context);

    return {
      vaultShares: vault.shares,
      vaultAssets: vault.assets,
      marketSupplyShares: market.supplyShares,
      marketBorrowShares: market.borrowShares,
      marketBorrowAssets: market.borrowAssets,
      collateral: market.collateral,
      vaultAddress: vault.vaultAddress,
      marketId: market.marketId,
    };
  }

  /**
   * Returns the configured vault address.
   *
   * @returns The configured vault address.
   * @throws {MissingMorphoTargetError} when no earn vault is configured.
   */
  getVaultAddress(): Address {
    return this._resolveVaultTarget().address;
  }

  /**
   * Returns the configured borrow market id, computed locally when possible.
   *
   * @returns The configured market id.
   * @throws {MissingMorphoTargetError} when no borrow market is configured.
   */
  getBorrowMarketId(): string {
    const target = this._resolveMarketTarget();

    if ("marketParams" in target) {
      return new MarketParams(target.marketParams).id;
    }

    return target.marketId;
  }

  private async _getVault(context: ChainContext): Promise<{
    address: Address;
    entity: ReturnType<MorphoClientType["vaultV2"]>;
  }> {
    const target = this._resolveVaultTarget();
    const { address } = target;
    this._assertTargetChain(target, context);
    const client = await this._getMorphoClient(context);
    const entity = client.vaultV2(address, context.chainId);

    return { address, entity };
  }

  private async _getMarket(context: ChainContext): Promise<{
    params: MarketParams;
    entity: ReturnType<MorphoClientType["blue"]>;
  }> {
    const params = await this._getMarketParams(context);
    const client = await this._getMorphoClient(context);

    return {
      params,
      entity: client.blue(params, context.chainId),
    };
  }

  private async _getMarketParams(context: ChainContext): Promise<MarketParams> {
    const target = this._resolveMarketTarget();

    this._assertTargetChain(target, context);

    if ("marketParams" in target) {
      const value =
        target.marketParams instanceof MarketParams
          ? target.marketParams
          : new MarketParams(target.marketParams);
      return value;
    }

    const client = await this._getViemClient(context);
    const market = await fetchMarket(target.marketId as MarketId, client, {
      deployless: this._options.supportDeployless,
    });
    await this._revalidate(context);

    const value =
      market.params instanceof MarketParams
        ? market.params
        : new MarketParams(market.params);

    return value;
  }

  private async _getMorphoClient(
    context: ChainContext,
  ): Promise<MorphoClientType> {
    const viemClient = await this._getViemClient(context);

    return viemClient.extend(
      morphoViemExtension({
        supportSignature: this._options.supportSignature ?? false,
        supportDeployless: this._options.supportDeployless,
        metadata: this._options.metadata,
      }),
    ).morpho;
  }

  private _getViemTransport(): Transport {
    return custom(this._provider);
  }

  private _getViemChain(chainId: number): Chain {
    const known = SUPPORTED_CHAINS[chainId];
    if (known) {
      return known;
    }

    return {
      id: chainId,
      name: `Chain ${chainId}`,
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: {
        default: {
          http: [],
        },
      },
    } satisfies Chain;
  }

  private async _getViemClient(
    context: ChainContext,
  ): Promise<ViemPublicClient> {
    const address = (await this._evmAccount.getAddress()) as Address;

    return createClient({
      account: address,
      chain: this._getViemChain(context.chainId),
      transport: this._getViemTransport(),
    }).extend(publicActions) as ViemPublicClient;
  }

  private async _getChainContext(): Promise<ChainContext> {
    const observedChain = createClient({ transport: this._getViemTransport() })
      .extend(publicActions)
      .getChainId()
      .then(
        (chainId) => ({ type: "success" as const, chainId: Number(chainId) }),
        (error: unknown) => ({ type: "failure" as const, error }),
      );
    const previousObservation = this._latestChainObservation;
    const observation = (async () => {
      await previousObservation?.catch(() => undefined);
      const result = await observedChain;
      if (result.type === "failure") {
        throw result.error;
      }

      const observedChainId = result.chainId;
      const context =
        this._chainContext?.chainId === observedChainId
          ? this._chainContext
          : Object.freeze({
              chainId: observedChainId,
              revision: (this._chainContext?.revision ?? 0) + 1,
              previousChainId: this._chainContext?.chainId,
            });
      this._chainContext = context;
      return context;
    })();
    this._latestChainObservation = observation;
    const context = await observation;
    this._assertErc4337Context(context);
    return context;
  }

  private async _getVaultContext(): Promise<ChainContext> {
    const context = await this._getChainContext();
    this._assertTargetChain(this._resolveVaultTarget(), context);
    return context;
  }

  private async _getMarketContext(): Promise<ChainContext> {
    const context = await this._getChainContext();
    this._assertTargetChain(this._resolveMarketTarget(), context);
    return context;
  }

  private async _revalidate(context: ChainContext): Promise<void> {
    const current = await this._getChainContext();
    // A provider that lies about eth_chainId, or a fork with the same id, is not detectable here. See THREAT_MODEL.md, RPC.
    if (
      current.chainId !== context.chainId ||
      current.revision !== context.revision
    ) {
      throw new ChainIdMismatchError(
        current.chainId === context.chainId
          ? current.previousChainId
          : current.chainId,
        context.chainId,
      );
    }
  }

  private _assertErc4337Context(context: ChainContext): void {
    if (!(this._evmAccount instanceof WalletAccountReadOnlyEvmErc4337)) {
      return;
    }

    const cachedChainId: unknown = Reflect.get(this._evmAccount, "_chainId");
    const accountChainId =
      typeof cachedChainId === "bigint" ? Number(cachedChainId) : undefined;
    const expectedChainId = this._accountConfiguredChainId ?? accountChainId;

    if (
      expectedChainId !== undefined &&
      accountChainId !== undefined &&
      accountChainId !== expectedChainId
    ) {
      throw new ChainIdMismatchError(accountChainId, expectedChainId);
    }

    if (expectedChainId !== undefined && context.chainId !== expectedChainId) {
      throw new ChainIdMismatchError(context.chainId, expectedChainId);
    }
  }

  private _resolveVaultTarget(): VaultTarget {
    if (this._options.earnVaultAddress) {
      return {
        address: this._options.earnVaultAddress as Address,
        chainId: this._options.chainId,
      };
    }

    if (this._options.presets?.earn) {
      const preset =
        MORPHO_VAULT_PRESETS[this._options.presets.earn as VaultPresetKey];
      if (preset) {
        return { address: preset.address, chainId: preset.chainId };
      }
    }

    throw new MissingMorphoTargetError(
      "No Morpho earn vault configured. Set earnVaultAddress or presets.earn.",
    );
  }

  private _resolveMarketTarget(): MarketTarget {
    if (this._options.borrowMarketParams) {
      return {
        marketParams: this._options.borrowMarketParams,
        chainId: this._options.chainId,
      };
    }

    if (this._options.borrowMarketId) {
      return {
        marketId: this._options.borrowMarketId,
        chainId: this._options.chainId,
      };
    }

    if (this._options.presets?.borrow) {
      const preset =
        MORPHO_MARKET_PRESETS[this._options.presets.borrow as MarketPresetKey];
      if (preset) {
        return { marketId: preset.marketId, chainId: preset.chainId };
      }
    }

    throw new MissingMorphoTargetError(
      "No Morpho borrow market configured. Set borrowMarketParams, borrowMarketId, or presets.borrow.",
    );
  }

  private _assertTargetChain(
    target: { chainId: number | undefined },
    context: ChainContext,
  ): void {
    if (target.chainId !== undefined && target.chainId !== context.chainId) {
      throw new ChainIdMismatchError(context.chainId, target.chainId);
    }
  }

  private _validateOptions(options: NormalizedMorphoProtocolOptions): void {
    if (
      options.chainId !== undefined &&
      (!Number.isSafeInteger(options.chainId) || options.chainId <= 0)
    ) {
      throw new InvalidProtocolOptionError(
        "'chainId' must be a positive safe integer.",
      );
    }

    const hasExplicitTarget =
      options.earnVaultAddress !== undefined ||
      options.borrowMarketId !== undefined ||
      options.borrowMarketParams !== undefined;

    if (hasExplicitTarget && options.chainId === undefined) {
      throw new InvalidProtocolOptionError(
        "'chainId' must be configured when using explicit Morpho targets.",
      );
    }

    if (
      options.earnVaultAddress !== undefined &&
      !isAddress(options.earnVaultAddress)
    ) {
      throw new InvalidProtocolOptionError(
        "'earnVaultAddress' must be a valid address.",
      );
    }

    if (
      options.borrowMarketId !== undefined &&
      !isMarketId(options.borrowMarketId)
    ) {
      throw new InvalidProtocolOptionError(
        "'borrowMarketId' must be a 66-character hex string.",
      );
    }

    if (
      options.presets?.earn !== undefined &&
      !MORPHO_VAULT_PRESETS[options.presets.earn as VaultPresetKey]
    ) {
      throw new InvalidProtocolOptionError(
        `Unknown Morpho earn preset '${options.presets.earn}'.`,
      );
    }

    if (
      options.presets?.borrow !== undefined &&
      !MORPHO_MARKET_PRESETS[options.presets.borrow as MarketPresetKey]
    ) {
      throw new InvalidProtocolOptionError(
        `Unknown Morpho borrow preset '${options.presets.borrow}'.`,
      );
    }

    if (
      options.slippageTolerance !== undefined &&
      (typeof options.slippageTolerance !== "bigint" ||
        options.slippageTolerance < 0n)
    ) {
      throw new InvalidProtocolOptionError(
        "'slippageTolerance' must be a non-negative bigint.",
      );
    }
  }

  private _assertWritable(method: string): void {
    if (
      !(
        this._evmAccount instanceof WalletAccountEvm ||
        this._evmAccount instanceof WalletAccountEvmErc4337
      )
    ) {
      throw new ReadOnlyAccountError(
        `The '${method}' method requires the protocol to be initialized with a non read-only account.`,
      );
    }
  }

  private _assertAddress(
    field: string,
    value: string | undefined,
  ): asserts value is Address {
    if (!value || !isAddress(value)) {
      throw new InvalidAddressError(field);
    }
  }

  private _assertOptionalAddress(
    field: string,
    value: string | undefined,
  ): void {
    if (value !== undefined && !isNonZeroAddress(value)) {
      throw new InvalidAddressError(field, true);
    }
  }

  private async _getSdkUserAddress(
    onBehalfOf: string | undefined,
  ): Promise<Address> {
    const address = (await this._evmAccount.getAddress()) as Address;

    if (
      onBehalfOf !== undefined &&
      !isAddressEqual(onBehalfOf as Address, address)
    ) {
      throw new AddressMismatchError(address, onBehalfOf as Address);
    }

    return address;
  }

  private async _assertTokenBalance(
    context: ChainContext,
    { token, amount }: { token: string; amount: bigint },
  ): Promise<void> {
    this._assertAddress("token", token);
    let balance: bigint;
    if (this._evmAccount instanceof WalletAccountReadOnlyEvmErc4337) {
      const client = await this._getViemClient(context);
      const userAddress = await this._getSdkUserAddress(undefined);
      balance = await client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [userAddress],
      });
    } else {
      balance = await this._evmAccount.getTokenBalance(token);
    }

    if (balance < amount) {
      throw new InsufficientTokenBalanceError();
    }
  }

  private async _sendTransaction(
    prepared: PreparedTransaction,
    config?: Erc4337TransactionConfig,
  ): Promise<SupplyResult> {
    if (this._evmAccount instanceof WalletAccountEvmErc4337) {
      return await this._sendErc4337Transaction(
        { account: this._evmAccount, prepared },
        config,
      );
    }
    if (this._evmAccount instanceof WalletAccountEvm) {
      return await this._sendEoaTransaction(this._evmAccount, prepared);
    }
    throw new ReadOnlyAccountError(
      "The method requires the protocol to be initialized with a non read-only account.",
    );
  }

  private async _sendErc4337Transaction(
    {
      account,
      prepared,
    }: { account: WalletAccountEvmErc4337; prepared: PreparedTransaction },
    config?: Erc4337TransactionConfig,
  ): Promise<SupplyResult> {
    if (typeof Reflect.get(account, "_signUserOperation") !== "function") {
      throw new UnsupportedOperationError(
        "_signUserOperation (install the pinned @tetherto/wdk-wallet-evm-erc-4337 version to restore chain revalidation before signing and submission)",
      );
    }
    const walletConfig: unknown = Reflect.get(account, "_config");
    const effectiveConfig = {
      ...(typeof walletConfig === "object" && walletConfig !== null
        ? walletConfig
        : {}),
      ...config,
    };
    const isTokenPaymaster =
      !(
        "useNativeCoins" in effectiveConfig && effectiveConfig.useNativeCoins
      ) && !("isSponsored" in effectiveConfig && effectiveConfig.isSponsored);
    if (
      isTokenPaymaster &&
      typeof Reflect.get(account, "_getSmartAccount") !== "function"
    ) {
      throw new PaymasterApprovalGuardUnavailableError("_getSmartAccount");
    }
    const hasNonceLane =
      ("nonceKey" in effectiveConfig &&
        effectiveConfig.nonceKey !== undefined &&
        effectiveConfig.nonceKey !== null) ||
      ("parallel" in effectiveConfig && effectiveConfig.parallel === true);
    await this._revalidate(prepared.context);

    // WDK's quote cache omits config; a nonce lane forces a fresh build.
    const operationConfig = hasNonceLane ? config : { ...config, nonceKey: 0n };
    const paymasterAddress =
      "paymasterAddress" in effectiveConfig
        ? effectiveConfig.paymasterAddress
        : undefined;
    // WDK reads these protected hooks while signing. Bind the chain to the
    // validated context so a provider switch cannot change the signature
    // domain, and the fee-token approval to the configured paymaster.
    const chainBoundAccount = new Proxy(account, {
      // biome-ignore lint/complexity/useMaxParams: standard Proxy trap signature
      get: (target, property, receiver) => {
        if (property === "_getChainId") {
          return async () => BigInt(prepared.context.chainId);
        }
        const value: unknown = Reflect.get(target, property, receiver);
        if (property === "_signUserOperation" && typeof value === "function") {
          return async (...args: unknown[]) => {
            // Reject switches during WDK's build before it signs.
            await this._revalidate(prepared.context);
            const signed: unknown = await Reflect.apply(value, receiver, args);
            // WDK calls the bundler immediately after this hook returns.
            await this._revalidate(prepared.context);
            return signed;
          };
        }
        if (property !== "_getSmartAccount" || typeof value !== "function") {
          return value;
        }
        return async (...args: unknown[]) => {
          const smartAccount: unknown = await Reflect.apply(
            value,
            receiver,
            args,
          );
          if (typeof smartAccount !== "object" || smartAccount === null) {
            if (isTokenPaymaster) {
              throw new PaymasterApprovalGuardUnavailableError(
                "_getSmartAccount",
              );
            }
            return smartAccount;
          }
          if (
            isTokenPaymaster &&
            typeof Reflect.get(
              smartAccount,
              "prependTokenPaymasterApproveToCallData",
            ) !== "function"
          ) {
            throw new PaymasterApprovalGuardUnavailableError(
              "prependTokenPaymasterApproveToCallData",
            );
          }
          // AbstractionKit takes the approval spender from the paymaster quote.
          return new Proxy(smartAccount, {
            // biome-ignore lint/complexity/useMaxParams: standard Proxy trap signature
            get(innerTarget, innerProperty, innerReceiver) {
              const method: unknown = Reflect.get(
                innerTarget,
                innerProperty,
                innerReceiver,
              );
              if (
                innerProperty !== "prependTokenPaymasterApproveToCallData" ||
                typeof method !== "function"
              ) {
                return method;
              }
              return (...approveArgs: unknown[]) => {
                const spender = approveArgs[2];
                if (
                  !(
                    typeof spender === "string" &&
                    typeof paymasterAddress === "string" &&
                    isAddress(spender, { strict: false }) &&
                    isAddress(paymasterAddress, { strict: false }) &&
                    isAddressEqual(spender, paymasterAddress)
                  )
                ) {
                  throw new PaymasterApprovalSpenderMismatchError(
                    typeof spender === "string" ? spender : undefined,
                    typeof paymasterAddress === "string"
                      ? paymasterAddress
                      : undefined,
                  );
                }
                return Reflect.apply(method, innerReceiver, approveArgs);
              };
            },
          });
        };
      },
    });

    const result = await chainBoundAccount.sendTransaction(
      prepared.transaction,
      operationConfig,
    );
    if (!(isHex(result.hash, { strict: true }) && result.hash.length === 66)) {
      throw new InvalidTransactionHashError(result.hash);
    }
    return result;
  }

  private async _sendEoaTransaction(
    account: WalletAccountEvm,
    prepared: PreparedTransaction,
  ): Promise<SupplyResult> {
    const address = (await account.getAddress()) as Address;
    const key = `${prepared.context.chainId}:${address.toLowerCase()}`;
    const previous = eoaSendQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entry = previous.then(() => tail);
    eoaSendQueues.set(key, entry);
    try {
      await previous;
      return await this._signAndBroadcastEoaTransaction(
        { account, prepared },
        address,
      );
    } finally {
      release();
      if (eoaSendQueues.get(key) === entry) {
        eoaSendQueues.delete(key);
      }
    }
  }

  private async _signAndBroadcastEoaTransaction(
    {
      account,
      prepared,
    }: { account: WalletAccountEvm; prepared: PreparedTransaction },
    address: Address,
  ): Promise<SupplyResult> {
    const maxFee = getEoaTransactionMaxFee(account);
    const { fee } = await account.quoteSendTransaction(prepared.transaction);
    const client = await this._getViemClient(prepared.context);
    const transaction = await client.prepareTransactionRequest({
      account: address,
      chainId: prepared.context.chainId,
      to: prepared.transaction.to,
      value: prepared.transaction.value,
      data: prepared.transaction.data,
    });
    const gasPriceOracle = client.chain?.contracts?.gasPriceOracle;
    const gasPriceOracleAddress =
      gasPriceOracle !== undefined && "address" in gasPriceOracle
        ? gasPriceOracle.address
        : undefined;
    const feeParameters =
      transaction.gasPrice === undefined
        ? {
            maxFeePerGas: transaction.maxFeePerGas,
            maxPriorityFeePerGas: transaction.maxPriorityFeePerGas,
          }
        : { gasPrice: transaction.gasPrice };
    if (maxFee !== undefined && gasPriceOracleAddress !== undefined) {
      // Optimism and Base define the GasPriceOracle; WDK's cap omits L1 data and operator fees.
      const serialized = serializeTransaction({
        chainId: prepared.context.chainId,
        to: transaction.to,
        value: transaction.value,
        data: transaction.data,
        gas: transaction.gas,
        nonce: transaction.nonce,
        ...feeParameters,
      });
      const [l1Fee, operatorFee] = await Promise.all([
        readContract(client, {
          address: gasPriceOracleAddress,
          abi: GAS_PRICE_ORACLE_ABI,
          functionName: "getL1Fee",
          args: [serialized],
        }),
        readContract(client, {
          address: gasPriceOracleAddress,
          abi: GAS_PRICE_ORACLE_ABI,
          functionName: "getOperatorFee",
          args: [transaction.gas],
        }),
      ]);
      const executionFeePerGas =
        transaction.maxFeePerGas ?? transaction.gasPrice;
      const executionFee =
        executionFeePerGas === undefined
          ? fee
          : transaction.gas * executionFeePerGas;
      const execution = fee > executionFee ? fee : executionFee;
      const totalFee = execution + l1Fee + operatorFee;
      if (totalFee > maxFee) {
        throw new MaximumFeeExceededError(
          `Transaction fee "${totalFee}" (execution "${execution}" + L1 "${l1Fee}" + operator "${operatorFee}") exceeds transactionMaxFee "${maxFee}". Raise transactionMaxFee or retry when L1 fees are lower.`,
          {},
        );
      }
    }
    const signed = await account.signTransaction({
      ...prepared.transaction,
      chainId: prepared.context.chainId,
      gasLimit: transaction.gas,
      nonce: transaction.nonce,
      ...feeParameters,
    });
    await this._revalidate(prepared.context);
    const serializedTransaction = signed as `0x${string}`;
    const signedChainId = parseTransaction(serializedTransaction).chainId;
    if (signedChainId !== prepared.context.chainId) {
      throw new ChainIdMismatchError(signedChainId, prepared.context.chainId);
    }
    const hash = await this._broadcastEoaTransaction(
      client,
      serializedTransaction,
    );
    return { hash, fee };
  }

  private async _broadcastEoaTransaction(
    client: ViemPublicClient,
    serializedTransaction: `0x${string}`,
  ): Promise<Hash> {
    let hash: Hash;
    try {
      // The returned hash is shape-checked but not compared with the signed bytes (accepted gap). See THREAT_MODEL.md, RPC.
      hash = await client.sendRawTransaction({
        serializedTransaction,
      });
    } catch (error) {
      if (
        error instanceof BaseError &&
        error.walk(
          (cause) =>
            cause instanceof TimeoutError ||
            (cause instanceof HttpRequestError &&
              (cause.status === undefined ||
                GATEWAY_UNCERTAIN_STATUSES.has(cause.status))),
        )
      ) {
        throw new UnconfirmedBroadcastError(
          keccak256(serializedTransaction),
          serializedTransaction,
          error,
        );
      }
      hash = await this._reconcileEoaBroadcast(client, {
        serializedTransaction,
        error,
      });
    }
    if (!(isHex(hash, { strict: true }) && hash.length === 66)) {
      throw new InvalidTransactionHashError(hash, {
        localHash: keccak256(serializedTransaction),
        serializedTransaction,
      });
    }

    return hash;
  }

  private async _reconcileEoaBroadcast(
    client: ViemPublicClient,
    {
      serializedTransaction,
      error,
    }: { serializedTransaction: `0x${string}`; error: unknown },
  ): Promise<Hash> {
    const isReconciliationError =
      error instanceof BaseError &&
      error.walk(
        (cause) =>
          cause instanceof RpcRequestError ||
          (cause instanceof HttpRequestError && cause.status !== undefined),
      );
    // When a failover provider (array `provider` with retries) rejects or fails a send
    // that an earlier endpoint may have accepted, reconcile even unrecognized errors.
    if (!this._sendMayRetry && !isReconciliationError) {
      throw error;
    }
    const localHash = keccak256(serializedTransaction);
    let transactionFound = false;
    try {
      const foundTransaction = await client.getTransaction({
        hash: localHash,
      });
      transactionFound = foundTransaction !== null;
    } catch (lookupError) {
      if (!(lookupError instanceof TransactionNotFoundError)) {
        throw new UnconfirmedBroadcastError(
          localHash,
          serializedTransaction,
          new AggregateError(
            [error, lookupError],
            "Broadcast and reconciliation lookup both failed",
          ),
        );
      }
    }
    if (!transactionFound) {
      if (this._sendMayRetry) {
        throw new UnconfirmedBroadcastError(
          localHash,
          serializedTransaction,
          error,
        );
      }
      throw error;
    }
    return localHash;
  }

  private async _quoteTransaction(
    prepared: PreparedTransaction,
    config?: Erc4337TransactionConfig,
  ): Promise<{ fee: bigint }> {
    const { fee } =
      this._evmAccount instanceof WalletAccountReadOnlyEvmErc4337
        ? await this._evmAccount.quoteSendTransaction(
            prepared.transaction,
            config,
          )
        : await this._evmAccount.quoteSendTransaction(prepared.transaction);
    await this._revalidate(prepared.context);

    return { fee };
  }
}
