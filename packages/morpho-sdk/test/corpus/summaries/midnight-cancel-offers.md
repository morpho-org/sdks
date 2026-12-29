# Midnight cancel offers

Generated from [`midnight-cancel-offers.json`](../calldata/midnight-cancel-offers.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 1 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: Takers may no longer fill the offers of the account in group `0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`.
- Call 1: Takers may no longer fill the offers of the account in group `0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`.

## Permissions left open after the action

None.

## Tokens

None.

## Positions

None.

## Limits

None.

## Every argument

- Call 1: `multicall` on `midnight`
  - 1: `setConsumed` on `midnight`
    - group: `0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`
    - amount: maxUint128
    - onBehalf: the account
  - 2: `setConsumed` on `midnight`
    - group: `0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`
    - amount: maxUint128
    - onBehalf: the account
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

None.

## Addresses

- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
