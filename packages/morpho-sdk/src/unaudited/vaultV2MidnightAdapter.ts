import { MarketUtils, midnightAbi } from '@morpho-org/midnight-sdk';
import { Time } from '@morpho-org/morpho-ts';
import { midnightAdapterAbi, vaultV2Abi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  type Client,
  erc20Abi,
  type Hex,
  isAddressEqual,
  maxUint256,
  zeroAddress,
} from 'viem';
import { getBlockNumber, getBytecode, readContract } from 'viem/actions';

import { createChainCheck } from '../actions/requirements/chainCheck.js';
import { validateTakeDeadlineWindow } from '../entities/midnight/parse.js';
import { validateChainId, validateReferenceTime } from '../helpers/validate.js';
import { validateMidnightAddress } from '../helpers/validateMidnightAccount.js';
import {
  type ActionOutput,
  type ActionRequirement,
  ExpiredDeadlineError,
  type MidnightSellTarget,
  MidnightTakeableOffersNotFillableError,
  MissingContractCodeError,
  type ReferenceTimestampParams,
} from '../types/index.js';
import {
  MidnightAdapterBundleNotAllocatorError,
  MidnightAdapterInsufficientCreditError,
  MidnightAdapterInsufficientIdleError,
  MidnightAdapterInsufficientParLiquidityError,
  MidnightAdapterNotAllocatorError,
  MidnightAdapterSenderNotAllocatorError,
  MidnightAdapterTooManyMarketsError,
  MidnightAdapterVaultMismatchError,
  MidnightAdapterZeroAddressError,
} from './errors.js';
import {
  type MidnightAdapterBuyAction,
  type MidnightAdapterBuyParams,
  midnightAdapterBuy,
} from './midnightAdapterBuy.js';
import {
  type MidnightAdapterSellAction,
  type MidnightAdapterSellParams,
  midnightAdapterSell,
} from './midnightAdapterSell.js';

/**
 * Vault V2 role read for the adapter: it allocates for each offer a buy takes, and deallocates for each offer a sell
 * takes, which an allocator or a sentinel may do.
 */
type AdapterRole = 'isAllocator' | 'isSentinel';

/**
 * Balance an order spends, checked after the roles: the adapter's Midnight credit on the order's market for a sell,
 * or the vault's idle loan-token balance for a buy of exact assets funded from idle assets.
 */
type BalanceCheck =
  | {
      readonly type: 'credit';
      readonly market: ReturnType<typeof MarketUtils.toStruct>;
      readonly marketId: Hex;
      readonly required: bigint;
      /** A sell without offers, which fills only from credit withdrawable at par. */
      readonly parOnly: boolean;
      /** A sell of all the credit, which a par-only fill must withdraw in full. */
      readonly sellAll: boolean;
    }
  | {
      readonly type: 'idle';
      readonly token: Address;
      readonly required: bigint;
    };

/** A {@link BalanceCheck} with the balance read at the pinned block. */
type BalanceRead = BalanceCheck & { readonly available: bigint };

/** What `getRequirements()` checks for one order. */
interface OrderCheck {
  readonly userAddress: Address;
  readonly deadline: bigint;
  readonly now: bigint | undefined;
  readonly adapterRoles: readonly AdapterRole[];
  readonly offerExpiries?: readonly bigint[];
  /** Market a buy enters, checked against the adapter's `maxMarkets`; sells never enter a market. */
  readonly enteredMarketId?: Hex;
  readonly balance: BalanceCheck | undefined;
}

/**
 * Credit units a sell needs: `target.units` for a finite units target, `target.assets` for an assets target, and
 * `target.minSellerAssets` for a sell of all the credit, since a unit sells for at most one asset.
 */
const requiredCredit = (target: MidnightSellTarget) => {
  if (target.type === 'assets') {
    return target.assets;
  }
  return target.units === maxUint256 ? target.minSellerAssets : target.units;
};

/** Returns a settled read's value, or rethrows the read's own failure. */
const settledValue = <T>(result: PromiseSettledResult<T>): T => {
  if (result.status === 'rejected') {
    throw result.reason;
  }
  return result.value;
};

/**
 * Throws when a par-only sell needs more credit than the bundle can withdraw at par: the smaller of the adapter's
 * credit and the market's `withdrawable`. A sell of all the credit needs the whole credit.
 */
const assertParLiquidity = (
  read: Extract<BalanceRead, { readonly type: 'credit' }> & {
    readonly withdrawable: bigint;
  },
  context: { readonly adapter: Address; readonly chainId: number },
) => {
  const required = read.sellAll ? read.available : read.required;
  const available = read.withdrawable < read.available ? read.withdrawable : read.available;
  if (available < required) {
    throw new MidnightAdapterInsufficientParLiquidityError({
      ...context,
      marketId: read.marketId,
      required,
      available,
    });
  }
};

/** Throws the typed error when the balance read is below what the order needs. */
const assertBalance = (
  read: BalanceRead | undefined,
  context: {
    readonly adapter: Address;
    readonly vault: Address;
    readonly chainId: number;
  },
) => {
  if (read === undefined) {
    return;
  }
  const { adapter, vault, chainId } = context;
  const { required, available } = read;
  if (read.type === 'credit') {
    if (available < required) {
      throw new MidnightAdapterInsufficientCreditError({
        adapter,
        marketId: read.marketId,
        required,
        available,
        chainId,
      });
    }
    return;
  }
  if (available >= required) {
    return;
  }
  throw new MidnightAdapterInsufficientIdleError({
    vault,
    token: read.token,
    required,
    available,
    chainId,
  });
};

/**
 * Rejects a buy whose offers have all expired by `now`, as the Midnight take entities do: a buy has no par fallback,
 * so it would revert. Sells pass no expiries because repaid credit can fill them at par.
 */
const assertSomeOfferLive = (offerExpiries: readonly bigint[] | undefined, now: bigint) => {
  if (offerExpiries === undefined || offerExpiries.some((expiry) => expiry >= now)) {
    return;
  }
  throw new MidnightTakeableOffersNotFillableError(
    offerExpiries.map((_, index) => ({ index, reason: 'expired' })),
  );
};

/**
 * A Vault V2 MidnightAdapter whose MidnightAdapterBundlesV1 market orders check allocator roles before they are sent.
 *
 * `sell` and `buy` build the order with the pure builder when called, reject a deadline that is not after `now`,
 * and return a lazy handle. Its `getRequirements()` checks the deadline again, reads the latest block number, then
 * makes every read at that block: the registered bundle's code, the adapter's parent vault, which must be the
 * entity's `vault`, the three roles the contracts require, and, once the roles pass, the balance the order spends.
 * The sender and the bundle must be allocators of the vault, and the adapter, which allocates or deallocates for each
 * offer taken, must be an allocator for a buy and an allocator or sentinel for a sell that takes offers. A sell needs
 * credit on the order's market, and a sell without offers needs that credit withdrawable at par; a buy of exact
 * assets funded from idle assets needs that much idle loan token in the vault. It resolves to no requirements:
 * the vault pays and receives through the adapter, so the order needs no approval or signature. Await it before
 * sending `buildTx()`. The checks mirror the contracts' own and never replace them: the roles and balances can change
 * before the order executes.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
 *
 * @example
 * ```ts
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 * import { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/unaudited";
 * import type { Address } from "viem";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 * import type { MidnightAdapterSellParams } from "@morpho-org/morpho-sdk/unaudited";
 *
 * declare const adapter: Address;
 * declare const vault: Address;
 * declare const allocator: Address; // An allocator of the vault.
 * declare const market: MarketInput;
 * declare const target: MidnightAdapterSellParams["target"];
 * declare const takeableOffers: MidnightAdapterSellParams["takeableOffers"];
 * const client = createPublicClient({ chain: base, transport: http() });
 * const midnightAdapter = new MorphoVaultV2MidnightAdapter(client, { chainId: base.id, adapter, vault });
 * const { timestamp: now } = await client.getBlock();
 * const order = midnightAdapter.sell({
 *   userAddress: allocator,
 *   market,
 *   target,
 *   takeableOffers,
 *   deadline: now + 600n,
 *   now,
 * });
 * await order.getRequirements(); // [] once the vault, role and credit checks pass
 * const tx = order.buildTx();
 * ```
 */
export class MorphoVaultV2MidnightAdapter {
  private readonly chainId: number;
  private readonly adapter: Address;
  private readonly vault: Address;

  /**
   * Validates `vault` and copies `chainId`, `adapter` and `vault` from `params`; later changes to `params`, and any
   * other field on it, have no effect. `sell` and `buy` validate `adapter` when they build an order.
   *
   * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
   *
   * @param client - Viem client of the adapter's chain; the entity reads through it and never creates one.
   * @param params.chainId - Chain of the adapter, used to resolve `bundles.midnightAdapterBundlesV1`.
   * @param params.adapter - Vault V2 MidnightAdapter that places the orders.
   * @param params.vault - Vault V2 the orders allocate for; `getRequirements()` rejects an adapter whose
   *   `parentVault()` is another vault.
   * @throws {MidnightCalldataEncodingError} when `vault` is not a 20-byte hex address with a valid checksum when
   *   mixed-case.
   * @throws {MidnightAdapterZeroAddressError} when `vault` is the zero address, with `field: "vault"`.
   * @example
   * ```ts
   * import { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/unaudited";
   * import type { Address, PublicClient } from "viem";
   *
   * declare const client: PublicClient;
   * declare const adapter: Address;
   * declare const vault: Address;
   * const midnightAdapter = new MorphoVaultV2MidnightAdapter(client, { chainId: 8453, adapter, vault });
   * ```
   */
  public constructor(
    private readonly client: Client,
    params: {
      readonly chainId: number;
      readonly adapter: Address;
      readonly vault: Address;
    },
  ) {
    validateMidnightAddress('vault', params.vault);
    if (isAddressEqual(params.vault, zeroAddress)) {
      throw new MidnightAdapterZeroAddressError('vault');
    }
    this.chainId = params.chainId;
    this.adapter = params.adapter;
    this.vault = params.vault;
  }

  /**
   * Prepares a MidnightAdapterBundlesV1 sell of the adapter's Midnight credit, built with {@link midnightAdapterSell}.
   *
   * Validates and builds the order and rejects a deadline that is not after `now` before returning, without RPC
   * calls. `getRequirements()` checks the deadline against the same `now`, or the device clock when `now` was
   * omitted, then sends one `eth_chainId` request, reads the latest block number, and makes every read at that
   * block: the bundle's code, the adapter's `parentVault()`, the vault's `isAllocator` for `userAddress` and for the
   * bundle, and, once those pass, the adapter's credit on the order's market with Midnight's `updatePositionView`.
   * When `takeableOffers` is not empty, it also reads the vault's `isAllocator` and `isSentinel` for the adapter,
   * which deallocates for each offer taken; when it is empty and the credit suffices, it then reads the market's
   * `withdrawable`. It throws, in this order, when the bundle has no code, when the parent vault is not the entity's
   * `vault`, when the sender or the bundle is not an allocator, when the adapter has neither role, when the credit is
   * too low, or when a sell without offers needs more than the bundle can withdraw at par. A sell without offers only
   * withdraws at par through the bundle, so it skips the adapter's roles. A sell with offers always checks them,
   * even when the par withdrawal could cover the whole target and no offer would be taken, because that depends on
   * the market's state at execution; pass an empty `takeableOffers` for a par-only sell. The credit read is the
   * adapter's whole position net of fees and losses, so it includes the repaid credit the bundle withdraws at par
   * first. Without offers the bundle withdraws only the smaller of that credit and the market's `withdrawable`, so a
   * par-only sell also needs the target within it. `buildTx()` returns the builder's transaction unchanged and reads
   * nothing.
   *
   * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
   *
   * @param params - The {@link MidnightAdapterSellParams} without `chainId`, `adapter` and `vault`, which come from
   *   the entity, plus `userAddress`.
   * @param params.userAddress - Account that will send the transaction; it must be an allocator of the vault.
   * @param params.now - Reference timestamp in seconds, normally the latest block's `timestamp`; `deadline` must be
   *   later. `getRequirements()` reuses it. Omitting it falls back to the device clock, as described on
   *   {@link ReferenceTimestampParams.now}.
   * @returns A lazy handle: `getRequirements()` runs the deadline, code, vault, role, credit and par liquidity
   *   checks and resolves to `[]`, and `buildTx()` returns the deep-frozen `Transaction<MidnightAdapterSellAction>`
   *   that {@link midnightAdapterSell} built.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when the chain has no `bundles.midnightAdapterBundlesV1`.
   * @throws {ChainIdMismatchError} when the client declares another chain, or from `getRequirements()` when its RPC
   *   reports one.
   * @throws {MidnightCalldataEncodingError} when `userAddress` is not a 20-byte hex address with a valid checksum when
   *   mixed-case, before any RPC call.
   * @throws {MidnightAdapterZeroAddressError} when `userAddress` is the zero address, before any RPC call.
   * @throws Every error {@link midnightAdapterSell} throws for the order fields, before any RPC call.
   * @throws {InvalidBigIntInputError} when `now` is not a bigint, before any RPC call.
   * @throws {MidnightTakeDeadlineTooFarError} when `deadline` is more than `MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS`
   *   (one hour) after `now`, before any RPC call, as for the other Midnight takes.
   * @throws {ExpiredDeadlineError} when `deadline` is not after `now`, before any RPC call. `getRequirements()`
   *   checks again against the same `now`, so it catches a deadline that passes after the handle is built only when
   *   `now` is omitted and the device clock is used. When you pass `now`, build a new handle with a fresh block
   *   timestamp before sending a delayed order.
   * @throws {MissingContractCodeError} from `getRequirements()` when the registered bundle has no code, before any
   *   allocator read.
   * @throws {MidnightAdapterVaultMismatchError} from `getRequirements()` when the adapter's `parentVault()` is not
   *   the entity's `vault`, before any role read.
   * @throws {MidnightAdapterSenderNotAllocatorError} from `getRequirements()` when `userAddress` is not an
   *   allocator of the parent vault.
   * @throws {MidnightAdapterBundleNotAllocatorError} from `getRequirements()` when the bundle is not an allocator of
   *   the parent vault.
   * @throws {MidnightAdapterNotAllocatorError} from `getRequirements()` when `takeableOffers` is not empty and the
   *   adapter is neither an allocator nor a sentinel of the parent vault.
   * @throws {MidnightAdapterInsufficientCreditError} from `getRequirements()` when the adapter's credit on the
   *   order's market is below `target.units` for a finite units target or below `target.assets` for an assets
   *   target, or below `target.minSellerAssets` for a sell of all the credit, since a unit sells for at most one
   *   asset.
   * @throws {MidnightAdapterInsufficientParLiquidityError} from `getRequirements()` when `takeableOffers` is empty and
   *   the smaller of the adapter's credit and the market's `withdrawable` is below the target, or below the whole
   *   credit for a sell of all the credit.
   * @throws {viem.BaseError} from `getRequirements()` when a read fails, such as for an address that is not a
   *   MidnightAdapter.
   * @example
   * ```ts
   * import { maxUint256 } from "viem";
   * import { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/unaudited";
   * import type { Account, Address, Chain, PublicClient, Transport, WalletClient } from "viem";
   * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
   *
   * declare const client: PublicClient;
   * declare const walletClient: WalletClient<Transport, Chain, Account>;
   * declare const adapter: Address;
   * declare const vault: Address;
   * declare const allocator: Address; // An allocator of the vault.
   * declare const marketData: Market;
   * declare const takeableOffers: Parameters<MorphoVaultV2MidnightAdapter["sell"]>[0]["takeableOffers"];
   * const midnightAdapter = new MorphoVaultV2MidnightAdapter(client, { chainId: 8453, adapter, vault });
   * const { timestamp: now } = await client.getBlock();
   * const order = midnightAdapter.sell({
   *   userAddress: allocator,
   *   market: marketData.params,
   *   target: { type: "units", units: maxUint256, minSellerAssets: 990_000n },
   *   // Non-reduce-only offers from one group and one maker other than the allocator, adapter or vault, or
   *   // calldata-verifier's vault_v2.midnight_adapter_sell rejects the call; getRequirements() does not check this.
   *   takeableOffers,
   *   deadline: now + 600n,
   *   now,
   * });
   * await order.getRequirements();
   * const tx = order.buildTx();
   * await walletClient.sendTransaction({ account: allocator, to: tx.to, data: tx.data, value: tx.value });
   * ```
   */
  public sell(
    params: Omit<MidnightAdapterSellParams, 'chainId' | 'adapter' | 'vault'> & {
      readonly userAddress: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<MidnightAdapterSellAction, undefined, undefined> {
    const { userAddress, now, ...order } = params;
    validateChainId(this.client.chain?.id, this.chainId);
    validateMidnightAddress('userAddress', userAddress);
    if (isAddressEqual(userAddress, zeroAddress)) {
      throw new MidnightAdapterZeroAddressError('userAddress');
    }
    const tx = midnightAdapterSell({
      ...order,
      chainId: this.chainId,
      vault: this.vault,
      adapter: this.adapter,
    });
    return this.handle(tx, {
      userAddress,
      deadline: order.deadline,
      now,
      adapterRoles: order.takeableOffers.length === 0 ? [] : ['isAllocator', 'isSentinel'],
      balance: {
        type: 'credit',
        market: MarketUtils.toStruct(order.market),
        marketId: tx.action.args.market,
        required: requiredCredit(order.target),
        parOnly: order.takeableOffers.length === 0,
        sellAll: order.target.type === 'units' && order.target.units === maxUint256,
      },
    });
  }

  /**
   * Prepares a MidnightAdapterBundlesV1 buy of Midnight credit for the adapter, built with {@link midnightAdapterBuy}.
   *
   * Validates and builds the order and rejects a deadline that is not after `now` before returning, without RPC
   * calls. `getRequirements()` checks the deadline against the same `now`, or the device clock when `now` was
   * omitted, then sends one `eth_chainId` request, reads the latest block number, and makes every read at that
   * block: the bundle's code, the adapter's `parentVault()` and the vault's `isAllocator` for `userAddress`, for the
   * bundle and for the adapter, which allocates for each offer taken. It then reads the adapter's `marketData` for the
   * order's market, `marketIdsLength()` and `maxMarkets()`. For an assets target with `{ type: "idle" }` funding, it
   * then reads the vault's balance of the market's loan token. It throws, in this order, when the bundle has no code,
   * when the parent vault is not the entity's `vault`, when any of the three is not an allocator, when the buy enters
   * a market the adapter does not hold while it holds `maxMarkets` markets, or when the idle balance is below
   * `target.assets`. A units target is not checked, since `maxBuyerAssets` is a cap,
   * and neither is other funding. `buildTx()` returns the builder's transaction unchanged and reads nothing.
   * The adapter must be built from vault-v2@d3fd441 (the deployed Base factory) or later: earlier adapters have no
   * `maxMarkets()`, so `getRequirements()` fails on that read, and they decode the callback data differently.
   *
   * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
   *
   * @param params - The {@link MidnightAdapterBuyParams} without `chainId`, `adapter` and `vault`, which come from
   *   the entity, plus `userAddress`.
   * @param params.userAddress - Account that will send the transaction; it must be an allocator of the vault.
   * @param params.now - Reference timestamp in seconds, normally the latest block's `timestamp`; `deadline` must be
   *   later. `getRequirements()` reuses it. Omitting it falls back to the device clock, as described on
   *   {@link ReferenceTimestampParams.now}.
   * @returns A lazy handle: `getRequirements()` runs the deadline, code, vault, role and idle balance checks and
   *   resolves to `[]`, and `buildTx()` returns the deep-frozen `Transaction<MidnightAdapterBuyAction>` that
   *   {@link midnightAdapterBuy} built.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when the chain has no `bundles.midnightAdapterBundlesV1`.
   * @throws {ChainIdMismatchError} when the client declares another chain, or from `getRequirements()` when its RPC
   *   reports one.
   * @throws {MidnightCalldataEncodingError} when `userAddress` is not a 20-byte hex address with a valid checksum when
   *   mixed-case, before any RPC call.
   * @throws {MidnightAdapterZeroAddressError} when `userAddress` is the zero address, before any RPC call.
   * @throws Every error {@link midnightAdapterBuy} throws for the order fields, before any RPC call.
   * @throws {InvalidBigIntInputError} when `now` is not a bigint, before any RPC call.
   * @throws {MidnightTakeableOffersNotFillableError} when every offer in `takeableOffers` has expired by `now`, with
   *   reason `"expired"` for each, before any RPC call, or from `getRequirements()` when they have by then: a buy
   *   has no par fallback.
   * @throws {MidnightTakeDeadlineTooFarError} when `deadline` is more than `MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS`
   *   (one hour) after `now`, before any RPC call, as for the other Midnight takes.
   * @throws {ExpiredDeadlineError} when `deadline` is not after `now`, before any RPC call. `getRequirements()`
   *   checks again against the same `now`, so it catches a deadline that passes after the handle is built only when
   *   `now` is omitted and the device clock is used. When you pass `now`, build a new handle with a fresh block
   *   timestamp before sending a delayed order.
   * @throws {MissingContractCodeError} from `getRequirements()` when the registered bundle has no code, before any
   *   allocator read.
   * @throws {MidnightAdapterVaultMismatchError} from `getRequirements()` when the adapter's `parentVault()` is not
   *   the entity's `vault`, before any role read.
   * @throws {MidnightAdapterSenderNotAllocatorError} from `getRequirements()` when `userAddress` is not an
   *   allocator of the parent vault.
   * @throws {MidnightAdapterBundleNotAllocatorError} from `getRequirements()` when the bundle is not an allocator of
   *   the parent vault.
   * @throws {MidnightAdapterNotAllocatorError} from `getRequirements()` when the adapter is not an allocator of the
   *   parent vault.
   * @throws {MidnightAdapterTooManyMarketsError} from `getRequirements()` when the adapter holds no credit in the
   *   order's market and already holds `maxMarkets` markets, which includes every buy of a new adapter before the
   *   curator raises `maxMarkets`.
   * @throws {MidnightAdapterInsufficientIdleError} from `getRequirements()` when `target` is an assets target,
   *   `funding` is `{ type: "idle" }` and the vault holds less than `target.assets` of the market's loan token.
   * @throws {viem.BaseError} from `getRequirements()` when a read fails, such as for an address that is not a
   *   MidnightAdapter.
   * @example
   * ```ts
   * import { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/unaudited";
   * import type { Account, Address, Chain, PublicClient, Transport, WalletClient } from "viem";
   * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
   *
   * declare const client: PublicClient;
   * declare const walletClient: WalletClient<Transport, Chain, Account>;
   * declare const adapter: Address;
   * declare const vault: Address;
   * declare const allocator: Address; // An allocator of the vault.
   * declare const marketData: Market;
   * declare const takeableOffers: Parameters<MorphoVaultV2MidnightAdapter["buy"]>[0]["takeableOffers"];
   * const midnightAdapter = new MorphoVaultV2MidnightAdapter(client, { chainId: 8453, adapter, vault });
   * const { timestamp: now } = await client.getBlock();
   * const order = midnightAdapter.buy({
   *   userAddress: allocator,
   *   market: marketData.params,
   *   target: { type: "assets", assets: 1_000_000n, minUnits: 1_010_000n },
   *   funding: { type: "idle" },
   *   // Non-reduce-only offers from one group and one maker other than the allocator, adapter or vault, or
   *   // calldata-verifier's vault_v2.midnight_adapter_buy rejects the call; getRequirements() does not check this.
   *   takeableOffers,
   *   maxContinuousFee: 0n,
   *   deadline: now + 600n,
   *   now,
   * });
   * await order.getRequirements();
   * const tx = order.buildTx();
   * await walletClient.sendTransaction({ account: allocator, to: tx.to, data: tx.data, value: tx.value });
   * ```
   */
  public buy(
    params: Omit<MidnightAdapterBuyParams, 'chainId' | 'adapter' | 'vault'> & {
      readonly userAddress: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<MidnightAdapterBuyAction, undefined, undefined> {
    const { userAddress, now, ...order } = params;
    validateChainId(this.client.chain?.id, this.chainId);
    validateMidnightAddress('userAddress', userAddress);
    if (isAddressEqual(userAddress, zeroAddress)) {
      throw new MidnightAdapterZeroAddressError('userAddress');
    }
    const tx = midnightAdapterBuy({
      ...order,
      chainId: this.chainId,
      vault: this.vault,
      adapter: this.adapter,
    });
    return this.handle(tx, {
      userAddress,
      deadline: order.deadline,
      now,
      adapterRoles: ['isAllocator'],
      offerExpiries: order.takeableOffers.map(({ offer }) => offer.expiry),
      enteredMarketId: tx.action.args.market,
      balance:
        order.target.type === 'assets' && order.funding.type === 'idle'
          ? {
              type: 'idle',
              token: MarketUtils.toStruct(order.market).loanToken,
              required: order.target.assets,
            }
          : undefined,
    });
  }

  /** Rejects a stale or too-distant deadline, then returns the lazy handle over the already-built `tx`. */
  private handle<TTx extends { readonly to: Address }>(tx: TTx, order: OrderCheck) {
    const createdAt = order.now ?? Time.timestamp();
    validateReferenceTime(createdAt);
    validateTakeDeadlineWindow(order.deadline, createdAt);
    assertSomeOfferLive(order.offerExpiries, createdAt);
    return {
      getRequirements: () => this.checkOrder(tx.to, order),
      buildTx: () => tx,
    };
  }

  /**
   * Checks, in this order: the deadline and offer expiries and the client's chain, then at one block number read
   * once, that `bundle`, the order's target, has code, that the adapter's parent vault is the entity's `vault`, that
   * `userAddress` and `bundle` are allocators of it, that the adapter holds one of `adapterRoles` when any is listed,
   * that a buy's market fits within the adapter's `maxMarkets`, and only then that the balance the order spends
   * covers it. Reading at one block keeps the checks consistent with
   * each other, and reading the balance last keeps a failing balance read from hiding a missing role.
   */
  private async checkOrder(
    bundle: Address,
    order: OrderCheck,
  ): Promise<readonly ActionRequirement[]> {
    const { chainId, adapter } = this;
    const { userAddress, deadline, adapterRoles, offerExpiries } = order;
    const now = order.now ?? Time.timestamp();
    if (deadline <= now) {
      throw new ExpiredDeadlineError(deadline, now);
    }
    assertSomeOfferLive(offerExpiries, now);
    await createChainCheck(this.client, chainId)();
    // A cached block number could predate state the caller just changed.
    const blockNumber = await getBlockNumber(this.client, { cacheTime: 0 });
    const code = await getBytecode(this.client, {
      address: bundle,
      blockNumber,
    });
    if (code === undefined || code === '0x') {
      throw new MissingContractCodeError(bundle, chainId, 'bundles.midnightAdapterBundlesV1');
    }
    const vault = await readContract(this.client, {
      address: adapter,
      abi: midnightAdapterAbi,
      functionName: 'parentVault',
      blockNumber,
    });
    if (!isAddressEqual(vault, this.vault)) {
      throw new MidnightAdapterVaultMismatchError({
        adapter,
        expected: this.vault,
        actual: vault,
        chainId,
      });
    }
    await this.assertRoles(bundle, {
      vault,
      blockNumber,
      userAddress,
      adapterRoles,
    });
    if (order.enteredMarketId !== undefined) {
      await this.assertMarketCapacity(order.enteredMarketId, blockNumber);
    }
    const balance = await this.readBalance(order.balance, {
      vault,
      blockNumber,
    });
    assertBalance(balance, { adapter, vault, chainId });
    if (balance?.type === 'credit' && balance.parOnly) {
      // Read only once the credit suffices, so a failing read cannot hide the credit error.
      const withdrawable = await readContract(this.client, {
        address: balance.market.midnight,
        abi: midnightAbi,
        functionName: 'withdrawable',
        args: [balance.marketId],
        blockNumber,
      });
      assertParLiquidity({ ...balance, withdrawable }, { adapter, chainId });
    }
    return [];
  }

  /**
   * Throws the first role the order lacks at `blockNumber`: `userAddress`, then `bundle`, must be allocators of
   * `vault`, and the adapter must hold one of `adapterRoles` when any is listed.
   */
  private async assertRoles(
    bundle: Address,
    {
      vault,
      blockNumber,
      userAddress,
      adapterRoles,
    }: {
      readonly vault: Address;
      readonly blockNumber: bigint;
      readonly userAddress: Address;
      readonly adapterRoles: readonly AdapterRole[];
    },
  ): Promise<void> {
    const { chainId, adapter } = this;
    const vaultRole = (functionName: AdapterRole, account: Address) =>
      readContract(this.client, {
        address: vault,
        abi: vaultV2Abi,
        functionName,
        args: [account],
        blockNumber,
      });
    const [senderRead, bundleRead, adapterRead] = await Promise.allSettled([
      vaultRole('isAllocator', userAddress),
      vaultRole('isAllocator', bundle),
      Promise.all(adapterRoles.map((role) => vaultRole(role, adapter))),
    ]);
    // Outcomes are inspected in the documented order, so a later failed read cannot hide an earlier denial.
    if (!settledValue(senderRead)) {
      throw new MidnightAdapterSenderNotAllocatorError({
        vault,
        account: userAddress,
        chainId,
      });
    }
    if (!settledValue(bundleRead)) {
      throw new MidnightAdapterBundleNotAllocatorError({
        vault,
        account: bundle,
        chainId,
      });
    }
    if (adapterRoles.length > 0 && !settledValue(adapterRead).includes(true)) {
      throw new MidnightAdapterNotAllocatorError({
        vault,
        account: adapter,
        chainId,
      });
    }
  }

  /**
   * Throws when the adapter does not hold `marketId` and already holds `maxMarkets` markets at `blockNumber`: its
   * `onBuy` then reverts with `TooManyMarkets`. A held market has a nonzero stored `netCredit`.
   */
  private async assertMarketCapacity(marketId: Hex, blockNumber: bigint): Promise<void> {
    const { chainId, adapter } = this;
    const read = <const T extends 'marketIdsLength' | 'maxMarkets'>(functionName: T) =>
      readContract(this.client, {
        address: adapter,
        abi: midnightAdapterAbi,
        functionName,
        blockNumber,
      });
    const [[netCredit], markets, maxMarkets] = await Promise.all([
      readContract(this.client, {
        address: adapter,
        abi: midnightAdapterAbi,
        functionName: 'marketData',
        args: [marketId],
        blockNumber,
      }),
      read('marketIdsLength'),
      read('maxMarkets'),
    ]);
    if (netCredit === 0n && markets >= maxMarkets) {
      throw new MidnightAdapterTooManyMarketsError({
        adapter,
        marketId,
        markets,
        maxMarkets,
        chainId,
      });
    }
  }

  /**
   * Reads the balance `check` names at `blockNumber`: the adapter's credit with Midnight's `updatePositionView`, net
   * of fees and losses and including repaid credit, or the vault's balance of the loan token.
   */
  private async readBalance(
    check: BalanceCheck | undefined,
    { vault, blockNumber }: { readonly vault: Address; readonly blockNumber: bigint },
  ): Promise<BalanceRead | undefined> {
    if (check === undefined) {
      return undefined;
    }
    if (check.type === 'credit') {
      const [credit] = await readContract(this.client, {
        address: check.market.midnight,
        abi: midnightAbi,
        functionName: 'updatePositionView',
        args: [check.market, check.marketId, this.adapter],
        blockNumber,
      });
      return { ...check, available: credit };
    }
    const available = await readContract(this.client, {
      address: check.token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [vault],
      blockNumber,
    });
    return { ...check, available };
  }
}
