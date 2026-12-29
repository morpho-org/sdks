# Midnight supply collateral

Generated from [`midnight-supply-collateral.json`](../calldata/midnight-supply-collateral.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 2 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `midnight` may take **UNLIMITED** `0x0000…7000`.

## Permissions left open after the action

- `midnight` may still take **UNLIMITED** `0x0000…7000`.

## Tokens

- Call 2: The account pays exactly 100 base units of `0x0000…7000`.

## Positions

- Call 2: Collateral of the account on Midnight market 1: plus exactly 100 base units of `0x0000…7000`.

## Limits

None.

## Every argument

- Call 1: `approve` on `0x0000…7000`
  - spender: `midnight`
  - amount: maxUint256
- Call 2: `supplyCollateral` on `midnight`
  - market: Midnight market 1
  - collateralIndex: 0
  - assets: 100
  - onBehalf: the account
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

- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
