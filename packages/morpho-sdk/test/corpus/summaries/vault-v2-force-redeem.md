# Vault V2 force redeem

Generated from [`vault-v2-force-redeem.json`](../calldata/vault-v2-force-redeem.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 1 call(s) and signs 0 message(s) on chain 1.

## Permissions given or taken back

None.

## Permissions left open after the action

None.

## Tokens

- Call 1: The force-deallocation moves assets inside the vault only.
- Call 1: The account receives an unknown amount of the asset of vault `0x0000…1001` (the calldata doesn't name it), with no minimum: it depends on the share price onchain.

## Positions

- Call 1: Vault `0x0000…1001` takes back exactly 50 base units of its asset from adapter `0x0000…1002`.
- Call 1: Shares of vault `0x0000…1001` held by the account: minus an unknown number, the force-deallocation penalty set onchain.
- Call 1: Shares of vault `0x0000…1001` held by the account: minus exactly 100.

## Limits

None.

## Every argument

- Call 1: `multicall` on `0x0000…1001`
  - 1: `forceDeallocate` on `0x0000…1001`
    - adapter: `0x0000…1002`
    - data: Blue market 1
    - assets: 50
    - onBehalf: the account
  - 2: `redeem` on `0x0000…1001`
    - shares: 100
    - receiver: the account
    - onBehalf: the account
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`

## Markets

- Blue market 1
  - Id: `0x68578a98918c99ba6b05e717033fe7fcc14d1fadc13dc733a19eff64e11213a8`
  - Loan token: `0x0000…1003`
  - Collateral token: `0x0000…1006`
  - Oracle: `0x0000…1007`
  - Interest rate model: `0x0000…1008`
  - LLTV: 86%

## Addresses

- `0x0000…1001`: `0x0000000000000000000000000000000000001001`
- `0x0000…1002`: `0x0000000000000000000000000000000000001002`
- `0x0000…1003`: `0x0000000000000000000000000000000000001003`
- `0x0000…1006`: `0x0000000000000000000000000000000000001006`
- `0x0000…1007`: `0x0000000000000000000000000000000000001007`
- `0x0000…1008`: `0x0000000000000000000000000000000000001008`
