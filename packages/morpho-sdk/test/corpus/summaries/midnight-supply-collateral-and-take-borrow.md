# Midnight supply collateral and take borrow

Generated from [`midnight-supply-collateral-and-take-borrow.json`](../calldata/midnight-supply-collateral-and-take-borrow.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 3 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `midnightBundlesV2` may take **UNLIMITED** `wNative`.
- Call 2: `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.

## Permissions left open after the action

- `midnightBundlesV2` may still take **UNLIMITED** `wNative`.
- `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.

## Tokens

- Call 3: The account sends 40 wei of native currency and gets it back as `wNative` first, so it funds the payments in `wNative` below and isn't added to them.
- Call 3: The account pays exactly 100 base units of `wNative`.
- Call 3: The account receives exactly 50 base units of `0x0000…6000`.

## Positions

- Call 3: Collateral on Midnight market 1: plus exactly 100 base units of `wNative`.
- Call 3: Credit on Midnight market 1 falls, then debt rises, by at most 55 units in total.

## Limits

- Call 3: Fill 1: at most 100 units of the buy offer of `0x0000…9000` at tick 6744 (price 100%), before Midnight's settlement fee.
- Call 3: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `approve` on `wNative`
  - spender: `midnightBundlesV2`
  - amount: maxUint256
- Call 2: `setIsAuthorized` on `midnight`
  - authorized: `midnightBundlesV2`
  - newIsAuthorized: yes
  - onBehalf: the account
- Call 3: `midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget` on `midnightBundlesV2`
  - native value: 40 wei
  - market: Midnight market 1
  - targetSellerAssets: 50
  - maxUnits: 55
  - reduceOnly: no
  - receiver: the account
  - collateralSupplies: 1
    - 1: struct
      - collateralIndex: 0
      - assets: 100
  - offerFills: 1
    - 1: struct
      - offer: struct
        - market: Midnight market 1
        - buy: yes
        - maker: `0x0000…9000`
        - start: 0
        - expiry: 1970-01-01 00:35:00 UTC (2100)
        - tick: 6744 (price 100%)
        - group: `0xd274256ed2ecae09fdfc029344fa202f6d7b55c56aa27f49efc9b4961d755ef4`
        - callback: the zero address
        - callbackData: empty
        - receiverIfMakerIsSeller: the zero address
        - ratifier: `ecrecoverRatifier`
        - reduceOnly: no
        - maxUnits: 100
        - maxAssets: 0
        - continuousFeeCap: 0
      - ratifierData: **NOT DECODED**, 2 bytes, `0x1234`
      - units: 100
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 1970-01-01 00:26:40 UTC (1600)
  - wrappedNative: `wNative`
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

- Midnight market 1
  - Id: `0x41eaa65d492dc0115882410e3f9ce90a54b7fbbd4470aaeb0b27e25b01236b72`
  - Chain: 8453
  - Midnight contract: `midnight`
  - Loan token: `0x0000…6000`
  - Collateral 0: `wNative`, oracle `0x0000…8000`, LLTV 77%, liquidation cursor 25%
  - Maturity: 1970-01-01 03:16:40 UTC (11800)
  - RCF threshold: 0
  - Enter gate: the zero address
  - Liquidator gate: the zero address

## Addresses

- `wNative`: `0x4200000000000000000000000000000000000006`
- `midnightBundlesV2`: `0x0bF30B530f816a619C3F28a3b9f44C441122555D`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `0x0000…9000`: `0x0000000000000000000000000000000000009000`
- `ecrecoverRatifier`: `0xd6e70365C8E8DDa9a4ca662C07bbE663b017755E`
