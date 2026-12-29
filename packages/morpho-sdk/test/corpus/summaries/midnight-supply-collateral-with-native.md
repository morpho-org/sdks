# Midnight supply collateral with native

Generated from [`midnight-supply-collateral-with-native.json`](../calldata/midnight-supply-collateral-with-native.json) by `bun run calldata-corpus:update`. Don't edit it.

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

## Positions

- Call 3: Collateral on Midnight market 1: plus exactly 100 base units of `wNative`.

## Limits

- Call 3: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `approve` on `wNative`
  - spender: `midnightBundlesV2`
  - amount: maxUint256
- Call 2: `setIsAuthorized` on `midnight`
  - authorized: `midnightBundlesV2`
  - newIsAuthorized: yes
  - onBehalf: the account
- Call 3: `midnightBundlesV2CancelAndMake` on `midnightBundlesV2`
  - native value: 40 wei
  - blueMarket: empty, every field is zero
  - assetsToPark: 0
  - callbackSalt: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - market: Midnight market 1
  - collateralSupplies: 1
    - 1: struct
      - collateralIndex: 0
      - assets: 100
  - ratifier: the zero address
  - newRoot: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - signatureHeight: 0
  - signatureNonce: 0
  - signatureDeadline: 0
  - v: 0
  - r: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - s: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - groupsToCancel: none
  - payload: empty
  - deadline: 1970-01-01 00:26:40 UTC (1600)
  - wrappedNative: `wNative`
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

- Midnight market 1
  - Id: `0x93bde5139f21b9020a0ba87e9f44aef5104aca08feda74782ae95202f376b5e3`
  - Chain: 8453
  - Midnight contract: `midnight`
  - Loan token: `0x0000…6000`
  - Collateral 0: `wNative`, oracle `0x0000…8000`, LLTV 77%, liquidation cursor 25%
  - Maturity: 1970-01-01 00:33:20 UTC (2000)
  - RCF threshold: 0
  - Enter gate: the zero address
  - Liquidator gate: the zero address

## Addresses

- `wNative`: `0x4200000000000000000000000000000000000006`
- `midnightBundlesV2`: `0x0bF30B530f816a619C3F28a3b9f44C441122555D`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
