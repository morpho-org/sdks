import type { MarketParams } from '@morpho-org/blue-sdk';

import {
  type MarketInput,
  Offer,
  Payload,
  RateRatifierV1,
  TickLib,
} from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { marketParamsAbi } from '@morpho-org/morpho-ts/abis';
import { type Address, type Hex, encodeAbiParameters, isAddressEqual, zeroAddress } from 'viem';

import {
  type VaultV2MidnightContext,
  assembleVaultMidnightLend,
  vaultAddress,
  vaultContext,
  vaultAmount,
} from '../../actions/vaultV2/midnight.js';
import { wrapMidnightEncoding } from '../../helpers/encodeMidnightCalldata.js';
import { parseMidnightMarket } from '../../helpers/parseMidnight.js';
import { validatePositiveInput } from '../../helpers/validatePositiveInput.js';
import {
  InvalidVaultV2MidnightInputError,
  InvalidBigIntInputError,
  NonBooleanInputError,
} from '../../types/index.js';

/** One rate commitment per market. Times are Unix seconds and rate is WAD per second. */
export type VaultV2MidnightMakeLendParams = VaultV2MidnightContext & {
  readonly asset: Address;
  readonly maxAssets: bigint;
  /** Current isSubRatifier value for the registered adapter rate ratifier. */
  readonly isSubRatifier: boolean;
  readonly legs: readonly {
    readonly market: MarketInput;
    readonly tickSpacing: bigint;
    readonly start: bigint;
    readonly expiry: bigint;
    readonly rate: bigint;
  }[];
  readonly funding:
    | { readonly type: 'idle' }
    | {
        readonly type: 'morphoMarketV1Adapter';
        readonly adapter: Address;
        readonly marketParams: MarketParams;
      };
};

function envelope(address: Address, data: Hex) {
  return encodeAbiParameters([{ type: 'address' }, { type: 'bytes' }], [address, data]);
}
function fundingCallback(adapter: Address, data: Hex) {
  return encodeAbiParameters(
    [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
    [adapter, data, zeroAddress],
  );
}

function encodeFunding(
  funding: VaultV2MidnightMakeLendParams['funding'],
  context: { asset: Address; adapter: Address },
) {
  if (funding.type === 'idle') {
    return fundingCallback(zeroAddress, '0x');
  }
  if (funding.type !== 'morphoMarketV1Adapter') {
    throw new InvalidVaultV2MidnightInputError('funding');
  }
  const adapter = vaultAddress('funding.adapter', funding.adapter);
  const loanToken = vaultAddress('funding.marketParams.loanToken', funding.marketParams.loanToken);
  if (!isAddressEqual(loanToken, context.asset) || isAddressEqual(adapter, context.adapter)) {
    throw new InvalidVaultV2MidnightInputError('funding');
  }
  return fundingCallback(
    adapter,
    wrapMidnightEncoding('funding.marketParams', () =>
      encodeAbiParameters([marketParamsAbi], [funding.marketParams]),
    ),
  );
}

/**
 * Prepare an adapter's rate-only lend publication from resolved market legs. The caller checks
 * that both sender and adapter are allocators and supplies the vault asset and funding snapshot.
 * Each offer must last at least five minutes and expire at least twelve hours before maturity.
 * Submit transactions in order from account. The last transaction posts the raw mempool payload.
 * @param params - Snapshot and one shared asset cap for all markets.
 * @returns The cancellable group, approved root and frozen transactions.
 * @throws {InvalidVaultV2MidnightInputError} When markets repeat, assets disagree, the leg count is outside 1–16,
 * or a leg lasts under 300 seconds or expires less than 12 hours before maturity.
 * @throws {NonBooleanInputError} When isSubRatifier is not a boolean.
 * @example
 * ```ts
 * import {vaultV2MidnightMakeLend,type VaultV2MidnightMakeLendParams} from '@morpho-org/morpho-sdk';
 * declare const order: VaultV2MidnightMakeLendParams;
 * const {transactions,group}=await vaultV2MidnightMakeLend(order);
 * ```
 */
export async function vaultV2MidnightMakeLend(params: VaultV2MidnightMakeLendParams) {
  const { context, isSubRatifier, group, root, items } = resolveVaultMidnightPublication(params);
  const payload = await Payload.encode(items);
  return assembleVaultMidnightLend(context, { isSubRatifier, group, root, payload });
}

/** @internal Build the exact adapter commitments and payload items before asynchronous compression. */
export function resolveVaultMidnightPublication(params: VaultV2MidnightMakeLendParams) {
  const context = vaultContext(params);
  const { chainId, adapter } = context;
  const { legs, isSubRatifier } = params;
  const asset = vaultAddress('asset', params.asset);
  const maxAssets = vaultAmount('maxAssets', params.maxAssets);
  // A group with no cap cannot be published.
  validatePositiveInput('maxAssets', maxAssets);
  if (typeof isSubRatifier !== 'boolean') {
    throw new NonBooleanInputError('isSubRatifier', isSubRatifier);
  }
  if (legs.length === 0 || legs.length > 16) {
    throw new InvalidVaultV2MidnightInputError('legs');
  }
  const ratifier = getChainAddress(chainId, 'midnightAdapterRateRatifierV1');

  const callbackData = encodeFunding(params.funding, { asset, adapter });
  const seen = new Set<Hex>();
  const entries = Array.from(legs, ({ market, tickSpacing, start, expiry, rate }) => {
    for (const [field, value] of Object.entries({ tickSpacing, start, expiry, rate })) {
      if (typeof value !== 'bigint') {
        throw new InvalidBigIntInputError(field, value);
      }
    }
    const { id, struct } = parseMidnightMarket(market, chainId);
    if (seen.has(id) || !isAddressEqual(struct.loanToken, asset)) {
      throw new InvalidVaultV2MidnightInputError('legs.market');
    }
    if (expiry > struct.maturity - 43_200n || expiry - start < 300n) {
      throw new InvalidVaultV2MidnightInputError('legs.expiry');
    }
    seen.add(id);
    const bound = RateRatifierV1.priceBound({
      rate,
      timeToMaturity: struct.maturity - start,
      buy: true,
    });
    const ceiling = TickLib.priceToTick(bound, tickSpacing);
    // A lender must round down so the offer price never exceeds its rate bound.
    const tick = TickLib.tickToPrice(ceiling) > bound ? ceiling - tickSpacing : ceiling;
    if (tick < RateRatifierV1.MIN_TICK) {
      throw new InvalidVaultV2MidnightInputError('legs.rate');
    }
    const offer = Offer.create({
      market: struct,
      tick,
      tickSpacing,
      start,
      expiry,
      buy: true,
      maker: adapter,
      callback: adapter,
      callbackData,
      ratifier: adapter,
      maxAssets,
    });
    return { offer, rate };
  });
  const group = RateRatifierV1.groupId(entries);
  const tree = RateRatifierV1.buildDescriptor(
    entries.map(({ offer, rate }) => ({ offer: Offer.from({ ...offer, group }), rate })),
  );
  const { root } = tree;
  const items = RateRatifierV1.ratify({ tree }).map(({ offer, ratifierData }) => ({
    offer,
    ratifierData: envelope(ratifier, ratifierData),
  }));
  return { context, isSubRatifier, group, root, items };
}
