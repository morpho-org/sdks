# Blue refinance, prerequisites as signatures

Generated from [`blue-refinance-prerequisites-as-signatures.json`](../calldata/blue-refinance-prerequisites-as-signatures.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` sends 1 call(s) and signs 1 message(s) on chain 1.

## Permissions given or taken back

- Call 1, with signature 1, valid until 2027-01-15 10:00:00 UTC (1800007200): `blueBundlesV1` **MAY ACT** on every Morpho Blue position of the account.

## Permissions left open after the action

- `blueBundlesV1` **MAY ACT** on every Morpho Blue position of the account.

## Tokens

- Call 1: The account pays and receives nothing.

## Positions

- Call 1: Collateral on Blue market 1: minus all of it, moved to Blue market 2.
- Call 1: Debt on Blue market 1: minus all of it.
- Call 1: Debt on Blue market 2: plus an unknown amount of `usdc`, with no maximum: what the source debt is worth onchain.

## Limits

- Call 1: The LTV on Blue market 2 must end at or below 0.0001010117620209%.
- Call 1: The bundle call reverts after 2027-01-15 10:00:00 UTC (1800007200).

## Every argument

- Call 1: `blueBundlesV1MigrateBorrowPosition` on `blueBundlesV1`
  - sourceMarketParams: Blue market 1
  - destMarketParams: Blue market 2
  - maxLtv: 0.0001010117620209%
  - signedAuthorization: struct
    - signature: struct
      - v: 28
      - r: `0xa2e19696ac8cbe0caa8551a2af2026131156db216b76fac35bbc07e8fa1ac63a`
      - s: `0x702dcdd952ed58be039c71a8d5c4563d7f45f2437617461906a7379665c8d631`
    - nonce: 7
    - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - reallocations: none
  - referralFeePct: 0%
  - referralFeeRecipient: the zero address
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Signature 1: `Authorization` for `blue`
  - domain
    - chainId: `1`
    - verifyingContract: `blue`
  - authorizer: the account
  - authorized: `blueBundlesV1`
  - isAuthorized: yes
  - nonce: 7
  - deadline: 2027-01-15 10:00:00 UTC (1800007200)

## Markets

- Blue market 1
  - Id: `0x64d65c9a2d91c36d56fbc42d69e979335320169b3df63bf92789e2c8883fcc64`
  - Loan token: `usdc`
  - Collateral token: `0xcbB7…33Bf`
  - Oracle: `0xA6D6…182a`
  - Interest rate model: `adaptiveCurveIrm`
  - LLTV: 86%
- Blue market 2
  - Id: `0x43b04ea84ac0b22c27560e91c732862d5461588ee4fb8592e7409ef09ed0d03d`
  - Loan token: `usdc`
  - Collateral token: `0xcbB7…33Bf`
  - Oracle: `0x0000…0023`
  - Interest rate model: `adaptiveCurveIrm`
  - LLTV: 86%

## Addresses

- `blueBundlesV1`: `0x38B0C12AB81976e9417D4ebfe2A34DB6DF22e6AD`
- `usdc`: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`
- `0xcbB7…33Bf`: `0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf`
- `0xA6D6…182a`: `0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a`
- `adaptiveCurveIrm`: `0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC`
- `0x0000…0023`: `0x0000000000000000000000000000000000000023`
- `blue`: `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`
