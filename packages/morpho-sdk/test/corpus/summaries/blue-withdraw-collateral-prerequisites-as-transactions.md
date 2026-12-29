# Blue withdraw collateral, prerequisites as transactions

Generated from [`blue-withdraw-collateral-prerequisites-as-transactions.json`](../calldata/blue-withdraw-collateral-prerequisites-as-transactions.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 2 call(s) and signs 0 message(s) on chain 1.

## Permissions given or taken back

- Call 1: `blueBundlesV1` **MAY ACT** on every Morpho Blue position of the account.

## Permissions left open after the action

- `blueBundlesV1` **MAY ACT** on every Morpho Blue position of the account.

## Tokens

- Call 2: The account receives exactly 1,000,000,000,000,000,000 base units of `0xcbB7…33Bf`.

## Positions

- Call 2: Collateral on Blue market 1: minus exactly 1,000,000,000,000,000,000 base units of `0xcbB7…33Bf`.

## Limits

- Call 2: The LTV on Blue market 1 must end at or below 0.0001010118630327%.
- Call 2: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `setAuthorization` on `blue`
  - authorized: `blueBundlesV1`
  - newIsAuthorized: yes
- Call 2: `blueBundlesV1RepayAndWithdrawCollateral` on `blueBundlesV1`
  - marketParams: Blue market 1
  - repayAssets: 0
  - repayShares: 0
  - maxRepayAssets: 0
  - collateralAssets: 1,000,000,000,000,000,000
  - maxLtv: 0.0001010118630327%
  - loanTokenPermit: empty, every field is zero
  - signedAuthorization: empty, every field is zero
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`

## Markets

- Blue market 1
  - Id: `0x64d65c9a2d91c36d56fbc42d69e979335320169b3df63bf92789e2c8883fcc64`
  - Loan token: `usdc`
  - Collateral token: `0xcbB7…33Bf`
  - Oracle: `0xA6D6…182a`
  - Interest rate model: `adaptiveCurveIrm`
  - LLTV: 86%

## Addresses

- `blue`: `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`
- `blueBundlesV1`: `0x38B0C12AB81976e9417D4ebfe2A34DB6DF22e6AD`
- `usdc`: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`
- `0xcbB7…33Bf`: `0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf`
- `0xA6D6…182a`: `0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a`
- `adaptiveCurveIrm`: `0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC`
