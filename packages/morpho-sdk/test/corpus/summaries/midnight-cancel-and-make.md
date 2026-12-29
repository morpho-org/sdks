# Midnight cancel and make

Generated from [`midnight-cancel-and-make.json`](../calldata/midnight-cancel-and-make.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x0000000000000000000000000000000000009000` sends 1 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: Takers may no longer fill the offers of the account in group `0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`.

## Permissions left open after the action

None.

## Tokens

None.

## Positions

None.

## Limits

- Call 1: Group `0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` must have at most 42 consumed before it is cancelled.
- Call 1: The bundle call reverts after 1970-01-01 00:26:40 UTC (1600).

## Every argument

- Call 1: `midnightBundlesV2CancelAndMake` on `midnightBundlesV2`
  - blueMarket: empty, every field is zero
  - assetsToPark: 0
  - callbackSalt: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - market: empty, every field is zero
  - collateralSupplies: none
  - ratifier: the zero address
  - newRoot: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - signatureHeight: 0
  - signatureNonce: 0
  - signatureDeadline: 0
  - v: 0
  - r: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - s: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - groupsToCancel: 1
    - 1: struct
      - group: `0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`
      - maxConsumed: 42
  - payload: empty
  - deadline: 1970-01-01 00:26:40 UTC (1600)
  - wrappedNative: the zero address
  - Bytes after the end, which nothing onchain reads: `0x000003e8cafe`

## Markets

None.

## Addresses

- `midnightBundlesV2`: `0x0bF30B530f816a619C3F28a3b9f44C441122555D`
