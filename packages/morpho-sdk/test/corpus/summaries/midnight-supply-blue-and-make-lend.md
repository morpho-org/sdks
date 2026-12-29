# Midnight supply Blue and make lend

Generated from [`midnight-supply-blue-and-make-lend.json`](../calldata/midnight-supply-blue-and-make-lend.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x0000000000000000000000000000000000009000` sends 3 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `midnightBundlesV2` may take **UNLIMITED** `0x0000…6000`.
- Call 2: `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.
- Call 3: `priceRatifierV1` **MAY ACT** on every Midnight position of the account.
- Call 3: Takers may fill every offer of the account under root `0x4b3e89871388e02af3aa0fd715a081b879e0b52cf54ae44e4f550e65529458cf`, as checked by `priceRatifierV1`.

## Permissions left open after the action

- `midnightBundlesV2` may still take **UNLIMITED** `0x0000…6000`.
- `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.
- `priceRatifierV1` **MAY ACT** on every Midnight position of the account.
- Takers may fill every offer of the account under root `0x4b3e89871388e02af3aa0fd715a081b879e0b52cf54ae44e4f550e65529458cf`, as checked by `priceRatifierV1`.

## Tokens

- Call 3: The account pays exactly 100 base units of `0x0000…6000`.
- Call 3: Offer 1: when takers fill it, the account pays the price of at most 100 units of Midnight market 1, in `0x0000…6000`, funded by its callback `0x4543…994B`.

## Positions

- Call 3: Supply of the account's Blue buy callback on Blue market 1: plus exactly 100 base units of `0x0000…6000`, to fund its offers.
- Call 3: Offer 1: when takers fill it, on Midnight market 1, the account buys units: its debt decreases, then its credit increases. The amount depends on the fills.

## Limits

- Call 3: Offer 1: tick 5000 (price 99.97025%), from 1970-01-01 00:16:40 UTC (1000) to 1970-01-01 00:30:00 UTC (1800), group `0x0000000000000000000000000000000000000000000000000000000000000001`.
- Call 3: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `approve` on `0x0000…6000`
  - spender: `midnightBundlesV2`
  - amount: maxUint256
- Call 2: `setIsAuthorized` on `midnight`
  - authorized: `midnightBundlesV2`
  - newIsAuthorized: yes
  - onBehalf: the account
- Call 3: `midnightBundlesV2CancelAndMake` on `midnightBundlesV2`
  - blueMarket: Blue market 1
  - assetsToPark: 100
  - callbackSalt: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - market: empty, every field is zero
  - collateralSupplies: none
  - ratifier: `priceRatifierV1`
  - newRoot: `0x4b3e89871388e02af3aa0fd715a081b879e0b52cf54ae44e4f550e65529458cf`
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
        - buy: yes
        - maker: the account
        - start: 1970-01-01 00:16:40 UTC (1000)
        - expiry: 1970-01-01 00:30:00 UTC (1800)
        - tick: 5000 (price 99.97025%)
        - group: `0x0000000000000000000000000000000000000000000000000000000000000001`
        - callback: `0x4543…994B`
        - callbackData: Blue market 1
        - receiverIfMakerIsSeller: the zero address
        - ratifier: `priceRatifierV1`
        - reduceOnly: no
        - maxUnits: 100
        - maxAssets: 0
        - continuousFeeCap: 0
      - ratifierData: proves the offer is under this root
        - root: `0x4b3e89871388e02af3aa0fd715a081b879e0b52cf54ae44e4f550e65529458cf`
        - leafIndex: 0
        - proof: none
        - allowedTaker: anyone
    - Hash of the compressed bytes: `0xff843fde6800e0c2fdaaac70ff16c0f04954883a0c3d98dd82e6770e03cec809`
  - deadline: 1970-01-01 00:26:40 UTC (1600)
  - wrappedNative: the zero address
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

- Blue market 1
  - Id: `0x1d0f051f25806be8e4518c8dcc6f3d8ce85a89087e7d141151b3479a02f77ddb`
  - Loan token: `0x0000…6000`
  - Collateral token: `0x0000…7000`
  - Oracle: `0x0000…8000`
  - Interest rate model: the zero address
  - LLTV: 77%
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

- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `midnightBundlesV2`: `0x0bF30B530f816a619C3F28a3b9f44C441122555D`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `priceRatifierV1`: `0x08a0e69772315652165921D722B3caAea4C326e6`
- `0x4543…994B`: `0x4543194bdAba65CA262F51D47809126A1Bcb994B`
