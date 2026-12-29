# Vault V2 withdraw, prerequisites as signatures

Generated from [`vault-v2-withdraw-prerequisites-as-signatures.json`](../calldata/vault-v2-withdraw-prerequisites-as-signatures.json) by `bun run calldata-corpus:update`. Don't edit it.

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
    - v: 27
    - r: `0xdb4db18585624db5d6a461650e357aeb7449a0dc844873638be083d1107f1d3e`
    - s: `0x37cc502aa9d12000e79c818faac344fd4be7b32b72aa7d7a09a4ac8bee5dd0fa`
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Signature 1: `Permit` for `0x0000…1001`
  - domain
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
