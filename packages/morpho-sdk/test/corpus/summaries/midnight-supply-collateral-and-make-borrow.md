# Midnight supply collateral and make borrow

Generated from [`midnight-supply-collateral-and-make-borrow.json`](../calldata/midnight-supply-collateral-and-make-borrow.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x0000000000000000000000000000000000009000` sends 3 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `midnightBundlesV2` may take **UNLIMITED** `0x0000…7000`.
- Call 2: `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.
- Call 3: `priceRatifierV1` **MAY ACT** on every Midnight position of the account.
- Call 3: Takers may fill every offer of the account under root `0xd70e92c0800b3ee3a05a94b8c2ffd8856a14cdf0c11750a0257a5718d0c016f9`, as checked by `priceRatifierV1`.

## Permissions left open after the action

- `midnightBundlesV2` may still take **UNLIMITED** `0x0000…7000`.
- `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.
- `priceRatifierV1` **MAY ACT** on every Midnight position of the account.
- Takers may fill every offer of the account under root `0xd70e92c0800b3ee3a05a94b8c2ffd8856a14cdf0c11750a0257a5718d0c016f9`, as checked by `priceRatifierV1`.

## Tokens

- Call 3: The account pays exactly 100 base units of `0x0000…7000`.
- Call 3: Offer 1: when takers fill it, the account receives the price of at most 100 units of Midnight market 1, in `0x0000…6000`.

## Positions

- Call 3: Collateral on Midnight market 1: plus exactly 100 base units of `0x0000…7000`.
- Call 3: Offer 1: when takers fill it, on Midnight market 1, the account sells units: its credit decreases, then its debt increases. The amount depends on the fills.

## Limits

- Call 3: Offer 1: tick 5000 (price 99.97025%), from 1970-01-01 00:16:40 UTC (1000) to 1970-01-01 00:30:00 UTC (1800), group `0x0000000000000000000000000000000000000000000000000000000000000001`.
- Call 3: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `approve` on `0x0000…7000`
  - spender: `midnightBundlesV2`
  - amount: maxUint256
- Call 2: `setIsAuthorized` on `midnight`
  - authorized: `midnightBundlesV2`
  - newIsAuthorized: yes
  - onBehalf: the account
- Call 3: `midnightBundlesV2CancelAndMake` on `midnightBundlesV2`
  - blueMarket: empty, every field is zero
  - assetsToPark: 0
  - callbackSalt: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - market: Midnight market 1
  - collateralSupplies: 1
    - 1: struct
      - collateralIndex: 0
      - assets: 100
  - ratifier: `priceRatifierV1`
  - newRoot: `0xd70e92c0800b3ee3a05a94b8c2ffd8856a14cdf0c11750a0257a5718d0c016f9`
  - signatureHeight: 0
  - signatureNonce: 0
  - signatureDeadline: 0
  - v: 0
  - r: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - s: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - groupsToCancel: none
  - payload: 1 offer(s) published
    - Offer 1
      - offer: struct
        - market: Midnight market 1
        - buy: no
        - maker: the account
        - start: 1970-01-01 00:16:40 UTC (1000)
        - expiry: 1970-01-01 00:30:00 UTC (1800)
        - tick: 5000 (price 99.97025%)
        - group: `0x0000000000000000000000000000000000000000000000000000000000000001`
        - callback: the zero address
        - callbackData: empty
        - receiverIfMakerIsSeller: the account
        - ratifier: `priceRatifierV1`
        - reduceOnly: no
        - maxUnits: 100
        - maxAssets: 0
        - continuousFeeCap: 0
      - ratifierData: proves the offer is under this root
        - root: `0xd70e92c0800b3ee3a05a94b8c2ffd8856a14cdf0c11750a0257a5718d0c016f9`
        - leafIndex: 0
        - proof: none
        - allowedTaker: anyone
    - Hash of the compressed bytes: `0xfffa62ed270e56c4f36b9b51d4bf5e678ea8bc6d62df513333d086d9f7a06f3a`
  - deadline: 1970-01-01 00:26:40 UTC (1600)
  - wrappedNative: the zero address
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

- Midnight market 1
  - Id: `0x10df57f65e1e0b06fbefb835586a93b543122c7c4f7e83f63c3f5ea728724774`
  - Chain: 8453
  - Midnight contract: `midnight`
  - Loan token: `0x0000…6000`
  - Collateral 0: `0x0000…7000`, oracle `0x0000…8000`, LLTV 77%, liquidation cursor 25%
  - Maturity: 1970-01-01 15:00:00 UTC (54000)
  - RCF threshold: 0
  - Enter gate: the zero address
  - Liquidator gate: the zero address

## Addresses

- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `midnightBundlesV2`: `0x0bF30B530f816a619C3F28a3b9f44C441122555D`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `priceRatifierV1`: `0x08a0e69772315652165921D722B3caAea4C326e6`
