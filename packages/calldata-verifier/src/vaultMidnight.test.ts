import { MarketUtils, Payload } from '@morpho-org/midnight-sdk';
import {
  buildTransactions,
  vaultV2MidnightCancel,
  vaultV2MidnightMakeLend,
  vaultV2MidnightRedeem,
} from '@morpho-org/morpho-sdk';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import { midnightAdapterRateRatifierV1Abi } from '@morpho-org/morpho-ts/abis';
import { encodeFunctionData, concatHex, type Hex, zeroHash } from 'viem';
import { expect, test } from 'vitest';

import { verifyCalldata } from './index.js';
import { account, chainId, market as fixture, maker, collateral } from './test/midnightSdk.js';
import { sdkCall } from './test/sdkCall.js';

const market = {
  ...fixture,
  maturity: 1_767_279_600n,
  collateralParams: [
    { ...fixture.collateralParams[0], liquidationCursor: 250_000_000_000_000_000n },
  ],
};
const vault = '0x4000000000000000000000000000000000000004';
const adapter = '0x3000000000000000000000000000000000000003';
const asset = market.loanToken;
const context = { chainId, account, vault, adapter } as const;
const request = { chain_id: chainId, account, vault, adapter, asset, max_fee_bps: 0 } as const;
const origin = '0xaabbccdd';
const attribution = '0x69000000aabbccdd11223344';
const group = MarketUtils.toId(market) as Hex;
test('deallocates adapter credit only to the parent vault for the resolved units', () => {
  const tx = vaultV2MidnightRedeem({
    ...context,
    market,
    creditUnits: 150n,
    withdrawable: 100n,
    allowPartial: true,
  });
  const call = sdkCall(tx);
  const intent = {
    ...request,
    action: 'vault_v2.midnight_deallocate',
    market_id: group,
    units: '100',
  } as const;
  expect(verifyCalldata(intent, [call])[0]?.functionName).toBe('deallocate');
  for (const calldata_origin of ['', null]) {
    // @ts-expect-error Malformed origin from JSON.
    expect(() => verifyCalldata({ ...intent, calldata_origin }, [call])).toThrow();
  }
  expect(() => verifyCalldata({ ...intent, calldata_origin: '0x' }, [call])).toThrow();
  expect(() => verifyCalldata({ ...intent, calldata_origin: origin }, [call])).toThrow();
  const [built] = buildTransactions({
    version: 2,
    account,
    chainId,
    expiresAt: 1767003600,
    calldataOrigin: attribution,
    signatureRequests: [],
    steps: [
      {
        id: 'redeem',
        label: 'Redeem',
        action: {
          type: 'vaultV2MidnightRedeem',
          inputs: { ...context, market: MarketUtils.toStruct(market), units: 100n },
        },
      },
    ],
  });
  if (!built) {
    throw new Error('Missing redemption');
  }
  const tagged = sdkCall(built);
  expect(tagged.data).toBe(concatHex([call.data, attribution]));
  expect(verifyCalldata({ ...intent, calldata_origin: origin }, [tagged])[0]?.call.data).toBe(
    tagged.data,
  );
  expect(() => verifyCalldata({ ...intent, calldata_origin: '0x12345678' }, [tagged])).toThrow();
  expect(() => verifyCalldata({ ...intent, units: '150' }, [call])).toThrow();
  expect(() => verifyCalldata({ ...intent, market_id: zeroHash }, [call])).toThrow();
  expect(() => verifyCalldata({ ...intent, adapter: maker }, [call])).toThrow();
  expect(() => verifyCalldata(intent, [{ ...call, to: adapter }])).toThrow();
});
test('cancels exactly one group through the adapter', () => {
  const call = sdkCall(vaultV2MidnightCancel({ ...context, group }));
  const intent = { ...request, action: 'vault_v2.midnight_cancel', group } as const;
  expect(verifyCalldata(intent, [call])[0]?.functionName).toBe('setConsumed');
  expect(() => verifyCalldata({ ...intent, calldata_origin: '0x' }, [call])).toThrow();
  expect(() => verifyCalldata({ ...intent, calldata_origin: origin }, [call])).toThrow();
  const tagged = { ...call, data: concatHex([call.data, '0x69000000aabbccdd']) };
  expect(verifyCalldata({ ...intent, calldata_origin: origin }, [tagged])[0]?.call.data).toBe(
    tagged.data,
  );
  expect(() =>
    verifyCalldata(intent, [{ ...call, data: concatHex([call.data, '0xab']) }]),
  ).toThrow();
  expect(() => verifyCalldata({ ...intent, group: zeroHash }, [call])).toThrow();
  expect(() => verifyCalldata(intent, [call, call])).toThrow();
  expect(() => verifyCalldata(intent, [{ ...call, value: '1' }])).toThrow();
  expect(() =>
    verifyCalldata(intent, [{ ...call, data: `${call.data.slice(0, -1)}0` as Hex }]),
  ).toThrow();
});
test.each([false, true])(
  'checks adapter rate publication with isSubRatifier=%s',
  async (isSubRatifier) => {
    const leg = {
      market,
      tickSpacing: 4n,
      start: 1_767_000_000n,
      expiry: 1_767_200_000n,
      rate: 1_000_000_000n,
    };
    const legs = isSubRatifier
      ? [
          leg,
          {
            ...leg,
            market: { ...market, maturity: market.maturity + 86400n },
            rate: 2_000_000_000n,
          },
        ]
      : [leg];
    const marketParams = new MarketParams({
      loanToken: asset,
      collateralToken: collateral,
      oracle: maker,
      irm: maker,
      lltv: 770000000000000000n,
    });
    const funding = isSubRatifier
      ? ({ type: 'morphoMarketV1Adapter', adapter: maker, marketParams } as const)
      : ({ type: 'idle' } as const);
    const result = await vaultV2MidnightMakeLend({
      ...context,
      asset,
      maxAssets: 100n,
      legs,
      funding,
      isSubRatifier,
    });
    // Fixed commitments from the Actions API buildVaultMidnightPublication fixtures.
    const expected = isSubRatifier
      ? {
          group: '0xcb143a4bfb5fa63d9575d728b114363840b94efa62a6bc45a2f6218618655422',
          root: '0x51c9a77fa3d243f8e67b938cbe5df45de9dded6401cb0da0187986127ea49247',
        }
      : {
          group: '0x8f0844df23bca2a29a979b741654cb16aac13f2c7a3f4da4d670f6dd36e8e08a',
          root: '0x93b64a0d7cb82ecb50ce6675a1556bc80ac33718bff2b2e80d97e519e1743346',
        };
    expect(result).toMatchObject(expected);
    const calls = result.transactions.map(sdkCall);
    const entries = legs.map((l, index) => ({
      tick: index === 0 ? '5012' : '4816',
      market_id: MarketUtils.toId(l.market) as Hex,
      rate_wad: String(l.rate),
      starts_at: Number(l.start),
      expires_at: Number(l.expiry),
    }));
    const intent = {
      ...request,
      action: 'vault_v2.midnight_make_lend',
      is_sub_ratifier: isSubRatifier,
      amount: { unit: 'assets', value: '100' },
      offers: { type: 'rate', entries },
      funding_source: isSubRatifier
        ? ({
            type: 'variable_rate_market',
            adapter: maker,
            market_id: marketParams.id as Hex,
          } as const)
        : ({ type: 'idle' } as const),
    } as const;
    expect(verifyCalldata(intent, calls).map((c) => c.functionName)).toEqual([
      ...(isSubRatifier ? [] : ['setIsSubRatifier']),
      'setIsRootRatified',
      'post',
    ]);
    expect(() => verifyCalldata({ ...intent, is_sub_ratifier: !isSubRatifier }, calls)).toThrow();
    expect(() => verifyCalldata({ ...intent, account: maker }, calls)).toThrow();
    expect(() =>
      verifyCalldata({ ...intent, amount: { unit: 'assets', value: '101' } }, calls),
    ).toThrow();
    expect(() =>
      verifyCalldata(
        {
          ...intent,
          offers: { type: 'rate', entries: entries.map((e) => ({ ...e, rate_wad: '0' })) },
        },
        calls,
      ),
    ).toThrow();
    expect(() => verifyCalldata(intent, calls.toReversed())).toThrow();
    const approve = calls.at(-2)!;
    const post = calls.at(-1)!;
    const data = encodeFunctionData({
      abi: midnightAdapterRateRatifierV1Abi,
      functionName: 'setIsRootRatified',
      args: [adapter, zeroHash, true, account],
    });
    expect(() =>
      verifyCalldata(intent, [...calls.slice(0, -2), { ...approve, data }, post]),
    ).toThrow();
    const items = await Payload.decode(post.data);
    const changedTick = await Payload.encode(
      items.map(({ offer, ratifierData }) => ({
        ratifierData,
        offer: { ...offer, tick: BigInt(offer.tick) - 4n },
      })),
    );
    expect(() =>
      verifyCalldata(intent, [...calls.slice(0, -1), { ...post, data: changedTick }]),
    ).toThrow();
    expect(() =>
      verifyCalldata(
        {
          ...intent,
          offers: { type: 'rate', entries: entries.map((entry) => ({ ...entry, tick: '' })) },
        },
        calls,
      ),
    ).toThrow();
    const tagged = { ...post, data: concatHex([post.data, attribution]) };
    const attributed = [...calls.slice(0, -1), tagged];
    expect(
      verifyCalldata({ ...intent, calldata_origin: origin }, attributed).at(-1)?.call.data,
    ).toBe(tagged.data);
    expect(() =>
      verifyCalldata({ ...intent, calldata_origin: '0xff112233' }, attributed),
    ).toThrow();
    expect(() =>
      verifyCalldata(intent, [
        ...calls.slice(0, -1),
        { ...post, data: concatHex([post.data, '0xff']) },
      ]),
    ).toThrow();
    const malformed = await Payload.encode(
      items.map((item) => ({ ...item, offer: { ...item.offer, callbackData: '0x12' as Hex } })),
    );
    expect(() =>
      verifyCalldata(intent, [...calls.slice(0, -1), { ...post, data: malformed }]),
    ).toThrow();
    const bound = await Payload.encode(
      items.map(({ offer, ratifierData }) => ({
        ratifierData,
        offer: {
          ...offer,
          callbackData: concatHex([
            offer.callbackData.slice(0, 154) as Hex,
            maker,
            `0x${offer.callbackData.slice(194)}`,
          ]),
        },
      })),
    );
    expect(() =>
      verifyCalldata(intent, [...calls.slice(0, -1), { ...post, data: bound }]),
    ).toThrow();
    const edited = await Payload.encode(
      items.map((item) => ({ ...item, ratifierData: '0x12' as Hex })),
    );
    expect(() =>
      verifyCalldata(intent, [...calls.slice(0, -1), { ...post, data: edited }]),
    ).toThrow();
    if (isSubRatifier) {
      expect(() =>
        verifyCalldata({ ...intent, funding_source: { type: 'idle' } }, calls),
      ).toThrow();
    }
  },
);
