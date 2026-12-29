# Drift tests

A guard that passes when a transaction is built and executed on the same state can still fail a real user, because
prices, interest and liquidity move in between. Each test here builds a transaction, moves the market, then executes it:
it lands just inside the guard's tolerance and reverts with the expected error just past it.

## Adding or changing a limit

- Start the test title with the limit it covers, in brackets: `[DEFAULT_EXECUTION_LTV_BUFFER] …`. Searching for the
  constant's name in brackets must find its drift test.
- Put the test in this folder, in the file named after what moves or, for Midnight, after the protocol. A leverage test
  that replays a recorded 0x quote stays beside its fixtures, in `test/entities/blue/blue.*.roundTrip.integration.test.ts`.
- Test both sides of the limit, and assert the exact revert with `expectRevert`.
- Write the tolerance out (`pct('0.99')`) instead of importing the constant, so that changing the constant fails the test.
- When the caller sets the bound and the constant only caps it, such as `MIDNIGHT_MAX_TAKE_SLIPPAGE`, also assert that a
  looser bound is refused at build. Otherwise, widening the constant passes unnoticed.
- Before opening the PR, change the constant both ways and check that a test in brackets for it fails.

## Covered limits

| Limit                                   | Tolerance                                     | What moves                        | Test                                                                                         |
| --------------------------------------- | --------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- |
| `DEFAULT_EXECUTION_LTV_BUFFER`          | 1%                                            | Oracle, interest                  | `blueOracle`, `blueInterest`, `blue.lever.roundTrip`, `blue.delever.roundTrip` (S-13)        |
| `DEFAULT_EXECUTION_CAP_BUFFER`          | 0.25%                                         | Oracle                            | `blueOracle`                                                                                 |
| `DEFAULT_LLTV_BUFFER`                   | 0.5%                                          | Oracle                            | `blueOracle`, `midnight`                                                                     |
| `maxRepayAssets` of a full repay        | Interest at the built rate until the deadline | Interest                          | `blueInterest`                                                                               |
| `DEFAULT_ALLOCATOR_CAP_HEADROOM`        | 1% of the allocator cap                       | Other allocations                 | `blueLiquidity`                                                                              |
| `DEFAULT_CAP_ACCRUAL_BUFFER`            | 2 hours                                       | Interest                          | `blueLiquidity`                                                                              |
| `DEFAULT_SUPPLY_TARGET_UTILIZATION`     | 10% of supply left                            | Target market liquidity           | `blueLiquidity`                                                                              |
| `DEFAULT_WITHDRAWAL_TARGET_UTILIZATION` | 10% of supply left                            | Source market liquidity           | `blueLiquidity`                                                                              |
| `DEFAULT_MAX_REALLOCATION_PENALTY`      | None                                          | Vault penalty                     | `blueLiquidity`                                                                              |
| `DEFAULT_SLIPPAGE_TOLERANCE`            | 0.03%                                         | Vault share price, exit liquidity | `vaultSharePrice`                                                                            |
| `MAX_SLIPPAGE_TOLERANCE`                | 10%                                           | Vault share price                 | `vaultSharePrice`                                                                            |
| `VAULT_DEPOSIT_MAX_DEADLINE_SECONDS`    | 7 days                                        | Interest                          | `vaultSharePrice`                                                                            |
| `MIDNIGHT_MAX_TAKE_SLIPPAGE`            | 10%                                           | Offers, continuous fee            | `midnight`                                                                                   |
| `MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS`    | 1 hour                                        | Time                              | `midnight`                                                                                   |
| `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY`  | 2 hours before maturity                       | Time                              | `midnight`                                                                                   |
| `LEVERAGE_MAX_EXECUTION_LOSS`           | The caller's slippage, at most 10%            | Swap pool                         | `blue.lever.roundTrip`, `blue.delever.roundTrip`, `blue.deleverExactOutput.roundTrip` (S-29) |
| `LEVERAGE_DEADLINE_WINDOW`              | 1 hour                                        | Time                              | `blue.lever.roundTrip` (S-23), `blue.close.roundTrip`                                        |
| `LEVERAGE_CLOSE_INTEREST_BUFFER_FACTOR` | An hour of interest at 4 times the built rate | Debt                              | `blue.close.roundTrip`                                                                       |

The leverage tests older than this convention have no bracketed constant in their titles; the table is their index.

Limits that only refuse an input while the transaction is built, such as `LEVERAGE_MAX_ORACLE_DEVIATION`,
`LEVERAGE_MAX_REALLOCATION_PENALTY` and `MAX_ABSOLUTE_SHARE_PRICE`, need no drift test.
