# Vault V2 withdraw, prerequisites as transactions

Generated from [`vault-v2-withdraw-prerequisites-as-transactions.json`](../calldata/vault-v2-withdraw-prerequisites-as-transactions.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 2 call(s) and signs 0 message(s) on chain 1.

## Permissions given or taken back

- Call 1: `vaultBundlesV1` may take **UNLIMITED** `0x0000…1001`.

## Permissions left open after the action

- `vaultBundlesV1` may still take **UNLIMITED** `0x0000…1001`.

## Tokens

- Call 2: The account receives exactly 100 base units of the asset of vault `0x0000…1001` (the calldata doesn't name it).

## Positions

- Call 2: Shares of vault `0x0000…1001`: minus an unknown number, with no maximum: what exactly 100 base units of its asset cost onchain.

## Limits

- Call 2: No limit on the share price.
- Call 2: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `approve` on `0x0000…1001`
  - spender: `vaultBundlesV1`
  - amount: maxUint256
- Call 2: `vaultBundlesV1Withdraw` on `vaultBundlesV1`
  - vault: `0x0000…1001`
  - assets: 100
  - shares: 0
  - sharesPermit: struct
    - value: 0
    - nonce: 0
    - deadline: 2027-01-15 10:00:00 UTC (1800007200)
    - v: 0
    - r: `0x0000000000000000000000000000000000000000000000000000000000000000`
    - s: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`

## Markets

None.

## Addresses

- `0x0000…1001`: `0x0000000000000000000000000000000000001001`
- `vaultBundlesV1`: `0x02912516d49dE997db75B9D7858faAE59209650B`
