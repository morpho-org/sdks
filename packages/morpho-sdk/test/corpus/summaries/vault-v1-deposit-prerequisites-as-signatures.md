# Vault V1 deposit, prerequisites as signatures

Generated from [`vault-v1-deposit-prerequisites-as-signatures.json`](../calldata/vault-v1-deposit-prerequisites-as-signatures.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 1 call(s) and signs 1 message(s) on chain 1.

## Permissions given or taken back

- Call 1, with signature 1, valid until 2027-01-15 10:00:00 UTC (1800007200) (not checked here: that `0x0000…1003`, the token it is signed for, is the vault's asset, the token's name and version and the permit's nonce): `vaultBundlesV1` may take exactly 100 base units of the asset of vault `0x0000…1001` (the calldata doesn't name it).

## Permissions left open after the action

None.

## Tokens

- Call 1: The account pays exactly 100 base units of the asset of vault `0x0000…1001` (the calldata doesn't name it).

## Positions

- Call 1: Shares of vault `0x0000…1001`: plus an unknown number, bounded by the share price below: what exactly 100 base units of its asset buy onchain.

## Limits

- Call 1: The deposit must pay at most 1.0003 assets per share.
- Call 1: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `vaultBundlesV1Deposit` on `vaultBundlesV1`
  - vault: `0x0000…1001`
  - assets: 100
  - maxSharePriceE27: 1.0003 assets per share
  - assetPermit: struct
    - kind: ERC2612
    - data: permit
      - deadline: 2027-01-15 10:00:00 UTC (1800007200)
      - v: 27
      - r: `0xe4c95a55427ec3dd58d10b3fcfe8954fd90585ccd8305e0a00bf612e19849ea7`
      - s: `0x30de9dfff82bf14f4138c40b29d82ba6ba4867c8c798c8e68efa950e95a74f87`
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Signature 1: `Permit` for `0x0000…1003`
  - domain
    - name: `Token`
    - version: `1`
    - chainId: `1`
    - verifyingContract: `0x0000…1003`
  - owner: the account
  - spender: `vaultBundlesV1`
  - value: 100
  - nonce: 7
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)

## Markets

None.

## Addresses

- `vaultBundlesV1`: `0x02912516d49dE997db75B9D7858faAE59209650B`
- `0x0000…1001`: `0x0000000000000000000000000000000000001001`
- `0x0000…1003`: `0x0000000000000000000000000000000000001003`
