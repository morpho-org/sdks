# Midnight adapter buy

Generated from [`midnight-adapter-buy.json`](../calldata/midnight-adapter-buy.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x0000000000000000000000000000000000005e11` sends 1 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

None.

## Permissions left open after the action

None.

## Tokens

- Call 1: The vault behind adapter `0x0000…ada0` pays an average price of at most 0.99 base units of `0x0000…6000` per unit filled. The account pays and receives nothing.

## Positions

- Call 1: Credit of adapter `0x0000…ada0` on Midnight market 1: plus up to 1,000 units.

## Limits

- Call 1: Up to 900 units of the target may remain unfilled.
- Call 1: Fill 1: at most 100 units of the sell offer of `0x0000…9000` at tick 5000 (price 99.97025%), before Midnight's settlement fee.
- Call 1: The market's continuous fee must be at most 7 (WAD per second).
- Call 1: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `midnightAdapterBundlesV1BuyWithUnitsTarget` on `midnightAdapterBundlesV1`
  - adapter: `0x0000…ada0`
  - market: Midnight market 1
  - targetUnits: 1,000
  - maxUnfilledUnits: 900
  - maxBuyerPrice: 99%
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
  - takerCallbackData: 1
    - 1: funded by the vault's idle assets
  - maxContinuousFee: 7
  - deadline: 1970-01-01 00:26:40 UTC (1600)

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

- `midnightAdapterBundlesV1`: `0x2370E8311b9C9e23931faC3b5B2DA068e61eb4E7`
- `0x0000…ada0`: `0x000000000000000000000000000000000000ada0`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `0x0000…9000`: `0x0000000000000000000000000000000000009000`
- `ecrecoverRatifier`: `0xd6e70365C8E8DDa9a4ca662C07bbE663b017755E`
