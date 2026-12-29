# Midnight roll to Blue

Generated from [`midnight-roll-to-blue.json`](../calldata/midnight-roll-to-blue.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x0000000000000000000000000000000000009000` sends 1 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

None.

## Permissions left open after the action

None.

## Tokens

- Call 1: The account receives at most 0 base units of `0x0000…6000` as the rolling incentive, which grows with time.

## Positions

- Call 1: Debt of `0x0000…A000` on Midnight market 1: minus exactly 1,000 units.
- Call 1: Debt of `0x0000…A000` on Blue market 1: plus at least 1,000 base units of `0x0000…6000`, and the incentive.
- Call 1: Collateral of `0x0000…A000`: the same share of it moves between the two markets; the amount depends on its position onchain.

## Limits

- Call 1: The roll only runs from 1970-01-01 00:16:40 UTC (1000) to 1970-01-01 00:33:20 UTC (2000), and only if `0x0000…A000` set this exact configuration.

## Every argument

- Call 1: `roll` on `blueFallbackRolling`
  - midnightMarket: Midnight market 1
  - blueMarketParams: Blue market 1
  - user: `0x0000…A000`
  - start: 1970-01-01 00:16:40 UTC (1000)
  - end: 1970-01-01 00:33:20 UTC (2000)
  - incentiveAtStart: 0.0000000000000001%
  - incentiveAtEnd: 0.0000000000000002%
  - minRollableAssets: 5
  - assets: 1,000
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
- Blue market 1
  - Id: `0x72995a9ecac7dc2dc04d5d2482a77b6e7044ae90aa0efe4f4b6e247f4a3091c5`
  - Loan token: `0x0000…6000`
  - Collateral token: `0x0000…7000`
  - Oracle: `0x0000…8000`
  - Interest rate model: `adaptiveCurveIrm`
  - LLTV: 77%

## Addresses

- `blueFallbackRolling`: `0x7bfA8207B818cc0e23a7aBdCBe56572fAbCa831F`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `adaptiveCurveIrm`: `0x46415998764C29aB2a25CbeA6254146D50D22687`
- `0x0000…A000`: `0x000000000000000000000000000000000000A000`
