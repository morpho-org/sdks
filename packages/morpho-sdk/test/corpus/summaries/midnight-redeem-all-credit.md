# Midnight redeem all credit

Generated from [`midnight-redeem-all-credit.json`](../calldata/midnight-redeem-all-credit.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 1 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

None.

## Permissions left open after the action

None.

## Tokens

- Call 1: The account receives exactly 240 base units of `0x0000…6000`.

## Positions

- Call 1: Credit of the account on Midnight market 1: minus exactly 240 units.

## Limits

None.

## Every argument

- Call 1: `withdraw` on `midnight`
  - market: Midnight market 1
  - units: 240
  - onBehalf: the account
  - receiver: the account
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

- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
