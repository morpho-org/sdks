# Blue delever

Generated from [`blue-delever.json`](../calldata/blue-delever.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000a11c` sends 3 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: `zeroExLeverageBundlesV1` **MAY ACT** on every Morpho Blue position of the account.
- Call 3 (plan only): `zeroExLeverageBundlesV1` may no longer act on every Morpho Blue position of the account.

## Permissions left open after the action

- After the entity method's calls
  - `zeroExLeverageBundlesV1` **MAY ACT** on every Morpho Blue position of the account.
- After the plan's calls: none

## Tokens

- Call 2: The account pays nothing, and receives `usdc` only if the swap buys more than its whole debt.
- Call 2: 0x swap: `0x0000…5E77` may take at most 1,000,000 base units of `0xcbB7…33Bf` from the bundle, and must send at least 990,000,000 base units of `usdc` to `zeroExLeverageBundlesV1`.
- Call 2: 0x swap: `0x0000…5E77` then sends 100% of the `0xcbB7…33Bf` it holds to `zeroExLeverageBundlesV1`.

## Positions

- Call 2: Collateral on Blue market 1: minus at most 1,000,000 base units of `0xcbB7…33Bf`; what the swap doesn't sell goes back.
- Call 2: Debt on Blue market 1: minus at least 990,000,000 base units of `usdc`.

## Limits

- Call 2: The swap must spend at most 1,000,000 base units of `0xcbB7…33Bf` and buy at least 990,000,000 base units of `usdc`.
- Call 2: The LTV on Blue market 1 must end at or below 78.6756453535353536%.
- Call 2: The bundle call reverts after 2027-01-15 09:00:00 UTC (1800003600).

## Every argument

- Call 1: `setAuthorization` on `blue`
  - authorized: `zeroExLeverageBundlesV1`
  - newIsAuthorized: yes
- Call 2: `zeroExLeverageBundlesV1Delever` on `zeroExLeverageBundlesV1`
  - marketParams: Blue market 1
  - maxCollateralToSell: 1,000,000
  - minRepayAssets: 990,000,000
  - swapData: `exec`
    - operator: `0x0000…5E77`
    - token: `0xcbB7…33Bf`
    - amount: 1,000,000
    - target: `0x0000…5E77`
    - data: `execute`
      - slippage: struct
        - recipient: `zeroExLeverageBundlesV1`
        - buyToken: `usdc`
        - minAmountOut: 990,000,000
      - actions: 2
        - 1: `TRANSFER_FROM`
          - recipient: `0x0000…5E77`
          - permit: struct
            - permitted: struct
              - token: `0xcbB7…33Bf`
              - amount: 1,000,000
            - nonce: 0
            - deadline: 2027-01-15 09:00:00 UTC (1800003600)
          - sig: **NOT DECODED**, 224 bytes, keccak256 `0x868e09d528a16744c1f38ea3c10cc2251e01a456434f91172247695087d129b7`
        - 2: `BASIC`
          - sellToken: `0xcbB7…33Bf`
          - ppm: 1,000,000 (100%)
          - pool: `0xcbB7…33Bf`
          - offset: 36
          - data: `transfer`
            - recipient: `zeroExLeverageBundlesV1`
            - amount: 0
      - (unnamed): `0xabababababababababababababababababababababababababababababababab`
  - maxLtv: 78.6756453535353536%
  - deadline: 2027-01-15 09:00:00 UTC (1800003600)
  - Bytes after the end, which nothing onchain reads: `0x6b49d200cafe`
- Call 3 (plan only): `setAuthorization` on `blue`
  - authorized: `zeroExLeverageBundlesV1`
  - newIsAuthorized: no

## Markets

- Blue market 1
  - Id: `0x87652c8bb98bc7c3f250b562637ed151b93ca4c7e69913c90116fb81cc0f46e6`
  - Loan token: `usdc`
  - Collateral token: `0xcbB7…33Bf`
  - Oracle: `0x0000…0001`
  - Interest rate model: the zero address
  - LLTV: 86%

## Addresses

- `blue`: `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`
- `zeroExLeverageBundlesV1`: `0xb693602B277174b5D5808395820885d4C5Ae75FB`
- `usdc`: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
- `0xcbB7…33Bf`: `0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf`
- `0x0000…0001`: `0x0000000000000000000000000000000000000001`
- `0x0000…5E77`: `0x0000000000000000000000000000000000005E77`
