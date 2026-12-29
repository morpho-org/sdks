# Vault V2 in-kind redeem, prerequisites as transactions

Generated from [`vault-v2-in-kind-redeem-prerequisites-as-transactions.json`](../calldata/vault-v2-in-kind-redeem-prerequisites-as-transactions.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 2 call(s) and signs 0 message(s) on chain 1.

## Permissions given or taken back

- Call 1: `vaultExitBundlesV1` may take **UNLIMITED** `0x0000…1001`.

## Permissions left open after the action

- `vaultExitBundlesV1` may still take **UNLIMITED** `0x0000…1001`.

## Tokens

- Call 2: The account receives at most 100 base units of the asset of vault `0x0000…1001` (the calldata doesn't name it): the vault's idle assets, unknown here.

## Positions

- Call 2: Shares of vault `0x0000…1001`: minus an unknown number, with no maximum but the allowance: what 100 base units of its asset cost onchain, force-deallocation penalty included.
- Call 2: Supply on Blue market 1: plus at most 100 base units in total, taken in that order; the split depends on the vault's allocation onchain.

## Limits

- Call 2: No limit on the share price.
- Call 2: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `approve` on `0x0000…1001`
  - spender: `vaultExitBundlesV1`
  - amount: maxUint256
- Call 2: `vaultExitBundlesV1InKindRedemptionVaultV2` on `vaultExitBundlesV1`
  - vault: `0x0000…1001`
  - adapter: `0x0000…1002`
  - marketParamsList: 1
    - 1: Blue market 1
  - exitAssets: 100
  - sharesPermit: struct
    - value: 0
    - nonce: 0
    - deadline: 2027-01-15 10:00:00 UTC (1800007200)
    - v: 0
    - r: `0x0000000000000000000000000000000000000000000000000000000000000000`
    - s: `0x0000000000000000000000000000000000000000000000000000000000000000`
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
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
- `vaultExitBundlesV1`: `0xaf85aF286637A033BE7d59ED8cC566afa3309B02`
- `0x0000…1002`: `0x0000000000000000000000000000000000001002`
- `0x0000…1003`: `0x0000000000000000000000000000000000001003`
- `0x0000…1006`: `0x0000000000000000000000000000000000001006`
- `0x0000…1007`: `0x0000000000000000000000000000000000001007`
- `0x0000…1008`: `0x0000000000000000000000000000000000001008`
