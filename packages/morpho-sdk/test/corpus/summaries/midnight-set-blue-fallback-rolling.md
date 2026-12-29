# Midnight set Blue fallback rolling

Generated from [`midnight-set-blue-fallback-rolling.json`](../calldata/midnight-set-blue-fallback-rolling.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 3 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `blueFallbackRolling` **MAY ACT** on every Midnight position of the account.
- Call 2: `blueFallbackRolling` **MAY ACT** on every Morpho Blue position of the account.
- Call 3: Anyone may roll the debt of the account from Midnight market `0x994ce88b951db7a30742bb05a4dedd42dd42ce6633884ea82d7d525b1a56ed1f` to Blue market `0x72995a9ecac7dc2dc04d5d2482a77b6e7044ae90aa0efe4f4b6e247f4a3091c5`, from 1970-01-01 00:16:40 UTC (1000) to 1970-01-01 00:33:20 UTC (2000), for an incentive from 0.0000000000000001% to 0.0000000000000002% added to that debt, at least 5 base units at a time or the whole debt at once.

## Permissions left open after the action

- `blueFallbackRolling` **MAY ACT** on every Midnight position of the account.
- `blueFallbackRolling` **MAY ACT** on every Morpho Blue position of the account.
- Anyone may roll the debt of the account from Midnight market `0x994ce88b951db7a30742bb05a4dedd42dd42ce6633884ea82d7d525b1a56ed1f` to Blue market `0x72995a9ecac7dc2dc04d5d2482a77b6e7044ae90aa0efe4f4b6e247f4a3091c5`, from 1970-01-01 00:16:40 UTC (1000) to 1970-01-01 00:33:20 UTC (2000), for an incentive from 0.0000000000000001% to 0.0000000000000002% added to that debt, at least 5 base units at a time or the whole debt at once.

## Tokens

None.

## Positions

None.

## Limits

None.

## Every argument

- Call 1: `setIsAuthorized` on `midnight`
  - authorized: `blueFallbackRolling`
  - newIsAuthorized: yes
  - onBehalf: the account
- Call 2: `setAuthorization` on `blue`
  - authorized: `blueFallbackRolling`
  - newIsAuthorized: yes
- Call 3: `setConfig` on `blueFallbackRolling`
  - user: the account
  - midnightId: `0x994ce88b951db7a30742bb05a4dedd42dd42ce6633884ea82d7d525b1a56ed1f`
  - blueId: `0x72995a9ecac7dc2dc04d5d2482a77b6e7044ae90aa0efe4f4b6e247f4a3091c5`
  - start: 1970-01-01 00:16:40 UTC (1000)
  - end: 1970-01-01 00:33:20 UTC (2000)
  - incentiveAtStart: 0.0000000000000001%
  - incentiveAtEnd: 0.0000000000000002%
  - minRollableAssets: 5
  - enabled: yes
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

None.

## Addresses

- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `blueFallbackRolling`: `0x7bfA8207B818cc0e23a7aBdCBe56572fAbCa831F`
- `blue`: `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`
