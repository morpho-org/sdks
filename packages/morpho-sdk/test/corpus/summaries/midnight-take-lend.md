# Midnight take lend

Generated from [`midnight-take-lend.json`](../calldata/midnight-take-lend.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 3 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `midnightBundlesV2` may take **UNLIMITED** `0x0000…6000`.
- Call 2: `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.

## Permissions left open after the action

- `midnightBundlesV2` may still take **UNLIMITED** `0x0000…6000`.
- `midnightBundlesV2` **MAY ACT** on every Midnight position of the account.

## Tokens

- Call 3: The account pays exactly 100 base units of `0x0000…6000`.

## Positions

- Call 3: Debt on Midnight market 1 falls, then credit rises, by at least 100 units in total.

## Limits

- Call 3: Fill 1: at most 100 units of the sell offer of `0x0000…9000` at tick 5000 (price 99.97025%), before Midnight's settlement fee.
- Call 3: The market's continuous fee must be at most 0 (WAD per second).
- Call 3: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `approve` on `0x0000…6000`
  - spender: `midnightBundlesV2`
  - amount: maxUint256
- Call 2: `setIsAuthorized` on `midnight`
  - authorized: `midnightBundlesV2`
  - newIsAuthorized: yes
  - onBehalf: the account
- Call 3: `midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral` on `midnightBundlesV2`
  - market: Midnight market 1
  - targetBuyerAssets: 100
  - minUnits: 100
  - reduceOnly: no
  - repayEnabled: no
  - offerFills: 1
    - 1: struct
      - offer: struct
        - market: Midnight market 1
        - buy: no
        - maker: `0x0000…9000`
        - start: 0
        - expiry: 1970-01-01 00:35:00 UTC (2100)
        - tick: 5000 (price 99.97025%)
        - group: `0x6fc1dd62218f9929f1af43ccb2e8c0803a9032a5e17e59c553c8d0c5eee2563f`
        - callback: the zero address
        - callbackData: empty
        - receiverIfMakerIsSeller: `0x0000…9000`
        - ratifier: `ecrecoverRatifier`
        - reduceOnly: no
        - maxUnits: 100
        - maxAssets: 0
        - continuousFeeCap: 0
      - ratifierData: **NOT DECODED**, 2 bytes, `0x1234`
      - units: 100
  - collateralWithdrawals: none
  - collateralReceiver: the zero address
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - maxContinuousFee: 0
  - deadline: 1970-01-01 00:26:40 UTC (1600)
  - wrappedNative: the zero address
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

- Midnight market 1
  - Id: `0x994ce88b951db7a30742bb05a4dedd42dd42ce6633884ea82d7d525b1a56ed1f`
  - Chain: 8453
  - Midnight contract: `midnight`
  - Loan token: `0x0000…6000`
  - Collateral 0: `0x0000…7000`, oracle `0x0000…8000`, LLTV 77%, liquidation cursor 25%
  - Maturity: 1970-01-01 00:33:20 UTC (2000)
  - RCF threshold: 0
  - Enter gate: the zero address
  - Liquidator gate: the zero address

## Addresses

- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `midnightBundlesV2`: `0x0bF30B530f816a619C3F28a3b9f44C441122555D`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `0x0000…9000`: `0x0000000000000000000000000000000000009000`
- `ecrecoverRatifier`: `0xd6e70365C8E8DDa9a4ca662C07bbE663b017755E`
