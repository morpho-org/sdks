# Vault V1 withdraw, prerequisites as signatures

Generated from [`vault-v1-withdraw-prerequisites-as-signatures.json`](../calldata/vault-v1-withdraw-prerequisites-as-signatures.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 1 call(s) and signs 1 message(s) on chain 1.

## Permissions given or taken back

- Call 1, with signature 1, valid until 2027-01-15 10:00:00 UTC (1800007200) (not checked here: the token's name and version): `vaultBundlesV1` may take **UNLIMITED** `0x0000…1001` (vault shares).

## Permissions left open after the action

- `vaultBundlesV1` may still take **UNLIMITED** `0x0000…1001` (vault shares).

## Tokens

- Call 1: The account receives exactly 100 base units of the asset of vault `0x0000…1001` (the calldata doesn't name it).

## Positions

- Call 1: Shares of vault `0x0000…1001`: minus an unknown number, with no maximum: what exactly 100 base units of its asset cost onchain.

## Limits

- Call 1: No limit on the share price.
- Call 1: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `vaultBundlesV1Withdraw` on `vaultBundlesV1`
  - vault: `0x0000…1001`
  - assets: 100
  - shares: 0
  - sharesPermit: struct
    - value: maxUint256
    - nonce: 7
    - deadline: 2027-01-15 10:00:00 UTC (1800007200)
    - v: 28
    - r: `0xcea70bd31b1cbf7a660981afa81acc146332b4c878fa6c5596ee6006438b6c5c`
    - s: `0x68837a0ec480a9148738c9c29f8606b90735f5c6da0584c9609c0b1e76fea5f3`
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Signature 1: `Permit` for `0x0000…1001`
  - domain
    - name: `In Kind V1`
    - version: `1`
    - chainId: `1`
    - verifyingContract: `0x0000…1001`
  - owner: the account
  - spender: `vaultBundlesV1`
  - value: maxUint256
  - nonce: 7
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)

## Markets

None.

## Addresses

- `vaultBundlesV1`: `0x02912516d49dE997db75B9D7858faAE59209650B`
- `0x0000…1001`: `0x0000000000000000000000000000000000001001`
