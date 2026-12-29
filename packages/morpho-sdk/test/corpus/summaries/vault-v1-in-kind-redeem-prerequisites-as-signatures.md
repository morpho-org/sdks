# Vault V1 in-kind redeem, prerequisites as signatures

Generated from [`vault-v1-in-kind-redeem-prerequisites-as-signatures.json`](../calldata/vault-v1-in-kind-redeem-prerequisites-as-signatures.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 1 call(s) and signs 1 message(s) on chain 1.

## Permissions given or taken back

- Call 1, with signature 1, valid until 2027-01-15 10:00:00 UTC (1800007200) (not checked here: the token's name and version): `vaultExitBundlesV1` may take **UNLIMITED** `0x0000…1001` (vault shares).

## Permissions left open after the action

- `vaultExitBundlesV1` may still take **UNLIMITED** `0x0000…1001` (vault shares).

## Tokens

- Call 1: The account receives no token, only the supply positions below.

## Positions

- Call 1: Shares of vault `0x0000…1001`: minus an unknown number, with no maximum but the allowance: what 100 base units of its asset cost onchain.
- Call 1: Supply on Blue market 1: plus exactly 100 base units in total, taken in that order; the split depends on the vault's allocation onchain.

## Limits

- Call 1: No limit on the share price.
- Call 1: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `vaultExitBundlesV1InKindRedemptionVaultV1` on `vaultExitBundlesV1`
  - vault: `0x0000…1001`
  - marketParamsList: 1
    - 1: Blue market 1
  - exitAssets: 100
  - sharesPermit: struct
    - value: maxUint256
    - nonce: 7
    - deadline: 2027-01-15 10:00:00 UTC (1800007200)
    - v: 28
    - r: `0xdb32d3c3d3e3aa5ebf20c3ec947ab0e44b76bd88248796d5f9490aeb5e9675df`
    - s: `0x453caf62cefe7c3b33689d034df853f3fbf5eefb66c52a74ea2a2dbdd31829de`
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Signature 1: `Permit` for `0x0000…1001`
  - domain
    - name: `In Kind V1`
    - version: `1`
    - chainId: `1`
    - verifyingContract: `0x0000…1001`
  - owner: the account
  - spender: `vaultExitBundlesV1`
  - value: maxUint256
  - nonce: 7
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)

## Markets

- Blue market 1
  - Id: `0x68578a98918c99ba6b05e717033fe7fcc14d1fadc13dc733a19eff64e11213a8`
  - Loan token: `0x0000…1003`
  - Collateral token: `0x0000…1006`
  - Oracle: `0x0000…1007`
  - Interest rate model: `0x0000…1008`
  - LLTV: 86%

## Addresses

- `vaultExitBundlesV1`: `0xaf85aF286637A033BE7d59ED8cC566afa3309B02`
- `0x0000…1001`: `0x0000000000000000000000000000000000001001`
- `0x0000…1003`: `0x0000000000000000000000000000000000001003`
- `0x0000…1006`: `0x0000000000000000000000000000000000001006`
- `0x0000…1007`: `0x0000000000000000000000000000000000001007`
- `0x0000…1008`: `0x0000000000000000000000000000000000001008`
