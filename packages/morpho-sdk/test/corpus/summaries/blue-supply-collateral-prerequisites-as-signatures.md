# Blue supply collateral, prerequisites as signatures

Generated from [`blue-supply-collateral-prerequisites-as-signatures.json`](../calldata/blue-supply-collateral-prerequisites-as-signatures.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 1 call(s) and signs 1 message(s) on chain 1.

## Permissions given or taken back

- Call 1, with signature 1, valid until 2027-01-15 10:00:00 UTC (1800007200) (not checked here: the token's name and version and the permit's nonce): `blueBundlesV1` may take exactly 1,000,000,000,000,000,000 base units of `0xcbB7…33Bf`.

## Permissions left open after the action

None.

## Tokens

- Call 1: The account pays exactly 1,000,000,000,000,000,000 base units of `0xcbB7…33Bf`.

## Positions

- Call 1: Collateral on Blue market 1: plus exactly 1,000,000,000,000,000,000 base units of `0xcbB7…33Bf`.

## Limits

- Call 1: No LTV check on Blue market 1: the call neither borrows nor withdraws collateral, so an unhealthy position doesn't block it.
- Call 1: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `blueBundlesV1SupplyCollateralAndBorrow` on `blueBundlesV1`
  - marketParams: Blue market 1
  - collateralAssets: 1,000,000,000,000,000,000
  - borrowAssets: 0
  - maxLtv: maxUint256
  - collateralPermit: struct
    - kind: ERC2612
    - data: permit
      - deadline: 2027-01-15 10:00:00 UTC (1800007200)
      - v: 28
      - r: `0x7735ee4a876db3651e0c5a4c79f8ec4f15514bc58c0811282815c77674f8addc`
      - s: `0x7711f91ae329532ca9c7e94698ec0f84e66335f7f7e138932de5db6a753f2cfa`
  - signedAuthorization: empty, every field is zero
  - reallocations: none
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Signature 1: `Permit` for `0xcbB7…33Bf`
  - domain
    - name: `Token`
    - version: `1`
    - chainId: `1`
    - verifyingContract: `0xcbB7…33Bf`
  - owner: the account
  - spender: `blueBundlesV1`
  - value: 1,000,000,000,000,000,000
  - nonce: 5
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)

## Markets

- Blue market 1
  - Id: `0x64d65c9a2d91c36d56fbc42d69e979335320169b3df63bf92789e2c8883fcc64`
  - Loan token: `usdc`
  - Collateral token: `0xcbB7…33Bf`
  - Oracle: `0xA6D6…182a`
  - Interest rate model: `adaptiveCurveIrm`
  - LLTV: 86%

## Addresses

- `blueBundlesV1`: `0x38B0C12AB81976e9417D4ebfe2A34DB6DF22e6AD`
- `usdc`: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`
- `0xcbB7…33Bf`: `0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf`
- `0xA6D6…182a`: `0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a`
- `adaptiveCurveIrm`: `0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC`
