# Vault V1 deposit, prerequisites as transactions

Generated from [`vault-v1-deposit-prerequisites-as-transactions.json`](../calldata/vault-v1-deposit-prerequisites-as-transactions.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 2 call(s) and signs 0 message(s) on chain 1.

## Permissions given or taken back

- Call 1: `vaultBundlesV1` may take **UNLIMITED** `0x0000…1003`.

## Permissions left open after the action

- `vaultBundlesV1` may still take **UNLIMITED** `0x0000…1003`.

## Tokens

- Call 2: The account pays exactly 100 base units of the asset of vault `0x0000…1001` (the calldata doesn't name it).

## Positions

- Call 2: Shares of vault `0x0000…1001`: plus an unknown number, bounded by the share price below: what exactly 100 base units of its asset buy onchain.

## Limits

- Call 2: The deposit must pay at most 1.0003 assets per share.
- Call 2: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `approve` on `0x0000…1003`
  - spender: `vaultBundlesV1`
  - amount: maxUint256
- Call 2: `vaultBundlesV1Deposit` on `vaultBundlesV1`
  - vault: `0x0000…1001`
  - assets: 100
  - maxSharePriceE27: 1.0003 assets per share
  - assetPermit: empty, every field is zero
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`

## Markets

None.

## Addresses

- `0x0000…1003`: `0x0000000000000000000000000000000000001003`
- `vaultBundlesV1`: `0x02912516d49dE997db75B9D7858faAE59209650B`
- `0x0000…1001`: `0x0000000000000000000000000000000000001001`
