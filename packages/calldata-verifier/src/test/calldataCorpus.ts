import { type IMarketParams, MarketUtils } from '@morpho-org/midnight-sdk';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import { readdirSync, readFileSync } from 'node:fs';

import type { CalldataCall, CalldataIntent } from '../types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataRecipientError,
  CalldataUnsupportedError,
} from '../errors.js';

type Address = `0x${string}`;
type Hex = `0x${string}`;

interface BlueParams {
  readonly id: Hex;
  readonly loanToken: Address;
  readonly collateralToken: Address;
  readonly oracle: Address;
  readonly irm: Address;
  readonly lltv: string;
}

interface Offer {
  readonly market: IMarketParams;
  readonly start: string;
  readonly expiry: string;
  readonly tick: string;
  readonly group: Hex;
  readonly maxAssets: string;
  readonly maxUnits: string;
}

interface IndexedAssets {
  readonly collateralIndex: string;
  readonly assets: string;
}

interface Snapshot {
  readonly marketId: Hex;
  readonly marketData: { readonly market: { readonly params: BlueParams } };
}

interface Vault {
  readonly address: Address;
  readonly asset: Address;
}

/** The stored inputs the intents read. Each action stores the ones its preparer takes. */
interface Inputs extends Snapshot {
  readonly chainId: number;
  readonly source: Snapshot;
  readonly destination: Snapshot;
  readonly assets: string;
  readonly borrowAssets: string;
  readonly collateralAssets: string;
  readonly loanAssets: string;
  readonly repayShares: string;
  readonly mode: { readonly amount: string };
  readonly callbackAddress: Address;
  readonly quote: Readonly<
    Record<'sellAmount' | 'buyAmount' | 'maxSellAmount' | 'minBuyAmount', string>
  >;
  readonly marketParams: BlueParams;
  readonly shares: string;
  readonly shareToken: Vault;
  readonly marketParamsList: readonly BlueParams[];
  readonly vaultAddress: Address;
  readonly deallocations: readonly { readonly marketParams: BlueParams }[];
  readonly adapter: Address;
  readonly market: IMarketParams;
  readonly creditUnits: string;
  readonly maxContinuousFee: string;
  readonly group: Hex;
  readonly asset: Address;
  readonly maxAssets: string;
  readonly isSubRatifier: boolean;
  readonly legs: readonly (Pick<Offer, 'market' | 'start' | 'expiry'> & {
    readonly rate: string;
  })[];
  readonly target: Readonly<
    Record<
      | 'assets'
      | 'units'
      | 'minUnits'
      | 'maxUnits'
      | 'minSellerPrice'
      | 'maxBuyerAssets'
      | 'maxBuyerPrice'
      | 'maxUnfilledUnits',
      string
    >
  >;
  readonly takeableOffers: readonly { readonly marketId: Hex; readonly offer: Offer }[];
  readonly collateralSupplies: readonly IndexedAssets[];
  readonly collateralWithdrawals: readonly IndexedAssets[];
  readonly nativeAmount: string;
  readonly positionData: { readonly market: { readonly params: IMarketParams } };
  readonly groups: readonly Hex[];
  readonly midnightMarket: Hex & IMarketParams;
  readonly blueMarket: Hex & BlueParams;
  readonly blueMarketParams: BlueParams;
  readonly enabled: boolean;
  readonly user: Address;
  readonly config: Readonly<
    Record<'start' | 'end' | 'incentiveAtStart' | 'incentiveAtEnd' | 'minRollableAssets', string>
  >;
  readonly offers: { readonly entries: readonly { readonly offer: Offer }[] };
  readonly assetsToPark: string;
  readonly collateral: {
    readonly market: IMarketParams;
    readonly supplies: readonly IndexedAssets[];
  };
}

/** Inputs of an action on a market the SDK snapshots with its parameters. */
type MidnightInputs = Inputs & {
  readonly marketData: { readonly params: IMarketParams };
  readonly vault: Address;
};
type VaultInputs = Inputs & { readonly vault: Vault };

interface StoredEntry {
  readonly operation: string;
  readonly chainId: number;
  readonly sender: Address;
  readonly inputs: Inputs;
  readonly calls: readonly {
    readonly only?: 'entity' | 'plan';
    readonly to: Address;
    readonly value: string;
    readonly data: readonly string[];
  }[];
  readonly typedData: readonly {
    readonly primaryType: string;
    readonly message: Readonly<Record<string, unknown>>;
  }[];
}

const erc20 = { type: 'erc20' };
const assets = (value: string) => ({ unit: 'assets', value });
const shares = (value: string) => ({ unit: 'shares', value });
const units = (value: string) => ({ unit: 'units', value });
const guard = (type: string, value: string) => ({ type, value });
const blueId = (params: BlueParams) =>
  new MarketParams({ ...params, lltv: BigInt(params.lltv) }).id;
const midnightId = (params: IMarketParams) => MarketUtils.toId(params);

const blue = ({ marketId, marketData }: Snapshot) => {
  const { loanToken, collateralToken, oracle, irm, lltv } = marketData.market.params;
  return {
    market: marketId,
    market_params: { loan_token: loanToken, collateral_token: collateralToken, oracle, irm, lltv },
  };
};
const vaultOf = ({ address, asset }: Vault) => ({ vault: address, asset });
const adapterOf = ({ vault, adapter, asset, market }: MidnightInputs) => ({
  vault,
  adapter,
  asset: asset ?? market.loanToken,
});
const collateral = (market: IMarketParams, transfers: readonly IndexedAssets[]) =>
  transfers.map((transfer) => ({
    collateral: { address: market.collateralParams[Number(transfer.collateralIndex)]?.token },
    amount: assets(transfer.assets),
  }));
const take = ({ takeableOffers: [first] }: Inputs) => ({
  market_id: first?.marketId,
  group: first?.offer.group,
});
const rolling = ({ config }: Inputs) => ({
  config: {
    start: config.start,
    end: config.end,
    incentive_at_start: config.incentiveAtStart,
    incentive_at_end: config.incentiveAtEnd,
    min_rollable_assets: config.minRollableAssets,
  },
});
const window = ({ market, start, expiry }: Pick<Offer, 'market' | 'start' | 'expiry'>) => ({
  market_id: midnightId(market),
  starts_at: Number(start),
  expires_at: Number(expiry),
});
const priceOffers = ({ offers }: Inputs) => ({
  offers: {
    type: 'price',
    entries: offers.entries.map(({ offer }) => ({ ...window(offer), tick: offer.tick })),
  },
});
const capOf = ({ offers }: Inputs, cap: 'maxAssets' | 'maxUnits') =>
  offers.entries[0]?.offer[cap] ?? '';

/** Deadline of the leverage fixtures, one hour after their data block. */
const LEVERAGE_DEADLINE = '1800003600';

/**
 * The Actions API request behind each stored action, from its stored inputs. An operation's variants,
 * after the comma in its name, share one request.
 */
const requests: Readonly<Record<string, (inputs: never) => { readonly action: string }>> = {
  'Blue supply': (i: Inputs) => ({
    action: 'blue.supply',
    ...blue(i),
    amount: assets(i.assets),
    funding: erc20,
  }),
  'Blue withdraw': (i: Inputs) => ({
    action: 'blue.withdraw',
    ...blue(i),
    amount: assets(i.assets),
  }),
  'Blue supply collateral': (i: Inputs) => ({
    action: 'blue.supply_collateral',
    ...blue(i),
    amount: assets(i.collateralAssets),
    funding: erc20,
  }),
  'Blue withdraw collateral': (i: Inputs) => ({
    action: 'blue.withdraw_collateral',
    ...blue(i),
    amount: assets(i.collateralAssets),
  }),
  'Blue borrow': (i: Inputs) => ({
    action: 'blue.borrow',
    ...blue(i),
    amount: assets(i.borrowAssets),
  }),
  'Blue full repay': (i: Inputs) => ({
    action: 'blue.repay',
    ...blue(i),
    amount: shares(i.mode.amount),
    funding: erc20,
  }),
  'Blue full repay and withdraw collateral': (i: Inputs) => ({
    action: 'blue.repay',
    ...blue(i),
    amount: shares(i.repayShares),
    collateral_amount: assets(i.collateralAssets),
    funding: erc20,
  }),
  'Blue supply collateral and borrow': (i: Inputs) => ({
    action: 'blue.borrow',
    ...blue(i),
    amount: assets(i.borrowAssets),
    collateral_amount: assets(i.collateralAssets),
    funding: erc20,
  }),
  'Blue refinance': (i: Inputs) => ({
    action: 'blue.refinance',
    ...blue(i.source),
    destination_market: `${i.chainId}:${i.destination.marketId}`,
  }),
  'Blue withdraw from a buy callback': (i: Inputs) => ({
    action: 'midnight.withdraw_funding',
    funding_address: i.callbackAddress,
    funding_market: i.marketId,
  }),
  'Blue lever': (i: Inputs) => ({
    action: 'blue.lever',
    market: i.marketParams.id,
    deadline: LEVERAGE_DEADLINE,
    collateral_assets: i.collateralAssets,
    loan_assets: i.loanAssets,
    min_collateral_to_buy: i.quote.buyAmount,
    max_borrow_assets: String(BigInt(i.quote.maxSellAmount) - BigInt(i.loanAssets)),
  }),
  'Blue delever': (i: Inputs) => ({
    action: 'blue.delever',
    market: i.marketParams.id,
    deadline: LEVERAGE_DEADLINE,
    max_collateral_to_sell: i.quote.sellAmount,
    min_repay_assets: i.quote.minBuyAmount,
    // The SDK derives this bound from the position, so no stored input holds it.
    max_ltv: '786756453535353536',
  }),
  'Blue close': (i: Inputs) => ({
    action: 'blue.close',
    market: i.marketParams.id,
    deadline: LEVERAGE_DEADLINE,
    max_collateral_in: i.quote.maxSellAmount,
    min_loan_out: i.quote.buyAmount,
  }),
  'Vault V1 deposit': (i: VaultInputs) => ({
    action: 'vault_v1.deposit',
    ...vaultOf(i.vault),
    amount: assets(i.assets),
    funding: erc20,
  }),
  'Vault V1 withdraw': (i: VaultInputs) => ({
    action: 'vault_v1.withdraw',
    ...vaultOf(i.vault),
    amount: assets(i.assets),
  }),
  'Vault V1 redeem': (i: Inputs) => ({
    action: 'vault_v1.withdraw',
    ...vaultOf(i.shareToken),
    amount: shares(i.shares),
  }),
  'Vault V2 deposit': (i: VaultInputs) => ({
    action: 'vault_v2.deposit',
    ...vaultOf(i.vault),
    amount: assets(i.assets),
    funding: erc20,
  }),
  'Vault V2 withdraw': (i: VaultInputs) => ({
    action: 'vault_v2.withdraw',
    ...vaultOf(i.vault),
    amount: assets(i.assets),
  }),
  'Vault V2 redeem': (i: Inputs) => ({
    action: 'vault_v2.withdraw',
    ...vaultOf(i.shareToken),
    amount: shares(i.shares),
  }),
  'Vault V2 in-kind redeem': (i: VaultInputs) => ({
    action: 'vault_v2.redeem_in_kind',
    ...vaultOf(i.vault),
    amount: assets(i.assets),
    market: `${i.chainId}:${i.marketParamsList[0]?.id}`,
  }),
  'Vault V2 force withdraw': (i: VaultInputs) => ({
    action: 'vault_v2.force_withdraw',
    ...vaultOf(i.vault),
    amount: assets(i.assets),
  }),
  'Vault V2 force redeem': (i: Inputs) => ({
    action: 'vault_v2.force_withdraw',
    vault: i.vaultAddress,
    asset: i.deallocations[0]?.marketParams.loanToken,
    amount: { unit: 'all' },
    max_penalty_bps: 0,
  }),
  'Vault V2 Midnight redeem': (i: MidnightInputs) => ({
    action: 'vault_v2.midnight_deallocate',
    ...adapterOf(i),
    market_id: midnightId(i.market),
    units: i.creditUnits,
  }),
  'Vault V2 Midnight cancel': (i: MidnightInputs) => ({
    action: 'vault_v2.midnight_cancel',
    vault: i.vault,
    adapter: i.adapter,
    group: i.group,
  }),
  'Vault V2 Midnight make lend': (i: MidnightInputs) => ({
    action: 'vault_v2.midnight_make_lend',
    ...adapterOf(i),
    amount: assets(i.maxAssets),
    offers: {
      type: 'rate',
      // The SDK derives the tick from the rate and the market's spacing.
      entries: i.legs.map((leg) => ({ ...window(leg), rate_wad: leg.rate, tick: '5012' })),
    },
    funding_source: { type: 'idle' },
    is_sub_ratifier: i.isSubRatifier,
  }),
  'Midnight adapter sell': (i: MidnightInputs) => ({
    action: 'vault_v2.midnight_adapter_sell',
    ...adapterOf(i),
    ...take(i),
    amount: units(i.target.units),
    guard: guard('min_price', i.target.minSellerPrice),
    max_unfilled: i.target.maxUnfilledUnits,
  }),
  'Midnight adapter buy': (i: MidnightInputs) => ({
    action: 'vault_v2.midnight_adapter_buy',
    ...adapterOf(i),
    ...take(i),
    amount: units(i.target.units),
    guard: guard('max_price', i.target.maxBuyerPrice),
    max_unfilled: i.target.maxUnfilledUnits,
    max_continuous_fee: i.maxContinuousFee,
    funding: { type: 'idle' },
  }),
  'Midnight take lend': (i: MidnightInputs) => ({
    action: 'midnight.lend',
    market: midnightId(i.marketData.params),
    amount: assets(i.target.assets),
    guard: guard('min_units', i.target.minUnits),
    funding: erc20,
  }),
  'Midnight take borrow': (i: MidnightInputs) => ({
    action: 'midnight.borrow',
    market: midnightId(i.marketData.params),
    amount: assets(i.target.assets),
    guard: guard('max_units', i.target.maxUnits),
  }),
  'Midnight supply collateral and take borrow': (i: MidnightInputs) => ({
    action: 'midnight.borrow',
    market: midnightId(i.marketData.params),
    amount: assets(i.target.assets),
    guard: guard('max_units', i.target.maxUnits),
    collateral_supplies: collateral(i.marketData.params, i.collateralSupplies),
    funding: { type: 'auto', max_native_assets: i.nativeAmount },
  }),
  'Midnight take withdraw': (i: MidnightInputs) => ({
    action: 'midnight.withdraw',
    market: midnightId(i.marketData.params),
    amount: assets(i.target.assets),
    guard: guard('max_units', i.target.maxUnits),
  }),
  'Midnight take repay and withdraw collateral': (i: MidnightInputs) => ({
    action: 'midnight.market_repay',
    type: 'market',
    market: midnightId(i.marketData.params),
    amount: units(i.target.units),
    guard: guard('max_assets', i.target.maxBuyerAssets),
    collateral_withdrawals: collateral(i.marketData.params, i.collateralWithdrawals),
    funding: erc20,
  }),
  'Midnight full repay and withdraw collateral': (i: MidnightInputs) => ({
    action: 'midnight.repay',
    type: 'direct',
    market: midnightId(i.marketData.params),
    amount: { unit: 'all' },
    collateral_withdrawals: collateral(i.marketData.params, i.collateralWithdrawals),
    funding: erc20,
  }),
  'Midnight redeem all credit': (i: Inputs) => ({
    action: 'midnight.redeem',
    market: midnightId(i.positionData.market.params),
    amount: { unit: 'all' },
  }),
  'Midnight supply collateral': (i: Inputs) => ({
    action: 'midnight.supply_collateral',
    market: midnightId(i.market),
    ...collateral(i.market, [{ collateralIndex: '0', assets: i.collateralAssets }])[0],
  }),
  'Midnight supply collateral with native': (i: Inputs) => ({
    action: 'midnight.supply_collateral',
    market: midnightId(i.market),
    ...collateral(i.market, [{ collateralIndex: '0', assets: i.collateralAssets }])[0],
    funding: { type: 'auto', max_native_assets: i.nativeAmount },
  }),
  'Midnight withdraw collateral': (i: MidnightInputs) => ({
    action: 'midnight.withdraw_collateral',
    market: midnightId(i.marketData.params),
    collateral_withdrawals: collateral(i.marketData.params, [
      { collateralIndex: '0', assets: i.assets },
    ]),
  }),
  'Midnight withdraw collateral batch': (i: MidnightInputs) => ({
    action: 'midnight.withdraw_collateral',
    market: midnightId(i.marketData.params),
    collateral_withdrawals: collateral(i.marketData.params, i.collateralWithdrawals),
  }),
  'Midnight cancel offers': (i: Inputs) => ({
    action: 'midnight.cancel_offers',
    groups: i.groups,
  }),
  'Midnight set Blue fallback rolling': (i: Inputs) => ({
    action: 'midnight.set_blue_fallback_rolling',
    market: i.midnightMarket,
    blue_market: i.blueMarket,
    enabled: i.enabled,
    ...rolling(i),
  }),
  'Midnight roll to Blue': (i: Inputs) => ({
    action: 'midnight.roll',
    market: midnightId(i.midnightMarket),
    blue_market: blueId(i.blueMarketParams),
    user: i.user,
    assets: i.assets,
    ...rolling(i),
  }),
  'Midnight make lend': (i: Inputs) => ({
    action: 'midnight.make_lend',
    ...priceOffers(i),
    amount: assets(capOf(i, 'maxAssets')),
    funding: erc20,
  }),
  'Midnight make repay': (i: Inputs) => ({
    action: 'midnight.make_repay',
    ...priceOffers(i),
    amount: units(capOf(i, 'maxUnits')),
  }),
  'Midnight make borrow': (i: Inputs) => ({
    action: 'midnight.make_borrow',
    ...priceOffers(i),
    amount: assets(capOf(i, 'maxUnits')),
  }),
  'Midnight make withdraw': (i: Inputs) => ({
    action: 'midnight.make_withdraw',
    ...priceOffers(i),
    amount: units(capOf(i, 'maxUnits')),
  }),
  'Midnight supply Blue and make lend': (i: Inputs) => ({
    action: 'midnight.make_lend',
    ...priceOffers(i),
    amount: assets(i.assetsToPark),
    funding_source: { type: 'variable_rate_market', market_id: i.blueMarket.id },
    funding: erc20,
  }),
  'Midnight supply collateral and make borrow': (i: Inputs) => ({
    action: 'midnight.make_borrow',
    ...priceOffers(i),
    amount: assets(capOf(i, 'maxUnits')),
    collateral_supplies: collateral(i.collateral.market, i.collateral.supplies),
    funding: erc20,
  }),
};

/** Stored actions no Actions API request describes, so the verifier has no rule for them. */
export const ACTIONS_WITHOUT_RULE = [
  'Midnight authorization',
  'Midnight cancel and make',
  'Midnight supply collateral batch',
  'Vault V1 in-kind redeem',
  'Vault V1 migrate to V2',
];

interface Refusal {
  readonly constructor: abstract new (...args: never) => Error;
  readonly field: string;
}

/**
 * Stored calls the verifier refuses, with the error: their fixtures use an SDK option the Actions API
 * request can't express, and the verifier accepts only what the request states.
 */
const callRefusals: Readonly<Record<string, Refusal>> = {
  // The collateral goes to another account than the sender.
  'Midnight full repay and withdraw collateral': {
    constructor: CalldataRecipientError,
    field: 'collateral_receiver',
  },
  // The part no offer fills is repaid directly.
  'Midnight take repay and withdraw collateral': {
    constructor: CalldataCallError,
    field: 'repay',
  },
  // The publication also cancels a group.
  'Midnight make lend': { constructor: CalldataCallError, field: 'cancellations' },
  // The offers are capped in units; the API caps new lends and borrows in assets.
  'Midnight make borrow': { constructor: CalldataAmountError, field: 'amount' },
  'Midnight supply collateral and make borrow': {
    constructor: CalldataAmountError,
    field: 'amount',
  },
  'Midnight supply Blue and make lend': { constructor: CalldataAmountError, field: 'amount' },
};

/**
 * Stored typed data the verifier refuses: a permit for a repay in shares, whose assets the request
 * doesn't state.
 */
const sharesPermit = { constructor: CalldataUnsupportedError, field: 'amount.unit' };
const signatureRefusals: Readonly<Record<string, Refusal>> = {
  'Blue full repay': sharesPermit,
  'Blue full repay and withdraw collateral': sharesPermit,
};

const directory = new URL('../../../morpho-sdk/test/corpus/calldata/', import.meta.url);

// Bun lists files in file system order, which differs between machines.
const entries = readdirSync(directory)
  .toSorted()
  .map((file) => JSON.parse(readFileSync(new URL(file, directory), 'utf8')) as StoredEntry);

/** The action of an operation, without its variant. */
const actionOf = ({ operation }: StoredEntry) => operation.split(',')[0] ?? operation;

/** Every action the SDK's calldata corpus stores. */
export const corpusActions = [...new Set(entries.map(actionOf))].toSorted();

/** The stored calls and typed data of each action with a rule, and the request they answer. */
export const corpusCases = entries.flatMap((entry) => {
  const request = requests[actionOf(entry)];
  if (request === undefined) {
    return [];
  }
  const intent = {
    chain_id: entry.chainId,
    account: entry.sender,
    max_fee_bps: 0,
    ...request(entry.inputs as never),
  } as unknown as CalldataIntent;
  const signatures = entry.typedData.map((typedData, index) => ({
    id: `signature_${index}`,
    kind: typedData.primaryType === 'Permit' ? 'permit' : 'authorization',
    typed_data: typedData,
  }));
  const paths = entry.calls.some(({ only }) => only !== undefined)
    ? (['entity', 'plan'] as const)
    : [undefined];
  return paths.map((path) => ({
    name: path === undefined ? entry.operation : `${entry.operation}, ${path} path`,
    intent,
    callRefusal: callRefusals[actionOf(entry)],
    signatureRefusal: signatureRefusals[actionOf(entry)],
    signatures,
    calls: entry.calls
      .filter(({ only }) => only === undefined || only === path)
      .map(({ to, value, data }, index): CalldataCall => ({
        id: `call_${index}`,
        kind: actionOf(entry),
        to,
        value,
        data: data.join('') as Hex,
      })),
  }));
});

/** Reference time of the cases with typed data, in Unix seconds. */
export const SIGNATURE_NOW = 1_800_000_000;

/**
 * Each case with typed data as the `signature_required` response asking for it, and the error of a
 * refused one. It is plain JSON: the Go port's tests read the same cases.
 */
export const corpusSignatureVectors = corpusCases
  .filter(({ signatures }) => signatures.length > 0)
  .map(({ name, intent, signatures, signatureRefusal }) => ({
    name,
    intent,
    response: {
      action: intent.action,
      action_id: 'act_1',
      account: intent.account,
      chain_id: intent.chain_id,
      expires_at: SIGNATURE_NOW + 7_200,
      status: 'signature_required',
      continuation: 'next',
      signatures,
    },
    ...(signatureRefusal && {
      error: { type: signatureRefusal.constructor.name, field: signatureRefusal.field },
    }),
  }));
