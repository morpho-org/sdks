import type { Address, BigIntish } from '../types.js';
import type { IToken } from './Token.js';

import { MathLib, type RoundingDirection } from '../math/index.js';
import { WrappedToken } from './WrappedToken.js';

/** Represents a wrapped token with a constant decimals-based conversion rate. */
export class ConstantWrappedToken extends WrappedToken {
  public readonly underlyingDecimals;

  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  constructor(token: IToken, underlying: Address, underlyingDecimals: BigIntish = 0) {
    super(token, underlying);

    this.underlyingDecimals = BigInt(underlyingDecimals);
  }

  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  public override toWrappedExactAmountIn(
    unwrappedAmount: bigint,
    _slippage?: bigint,
    rounding: RoundingDirection = 'Down',
  ) {
    return super.toWrappedExactAmountIn(unwrappedAmount, 0n, rounding);
  }

  /** The amount of unwrappedTokens that should be wrapped to receive `wrappedAmount` */
  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  public toWrappedExactAmountOut(
    wrappedAmount: bigint,
    _slippage?: bigint,
    rounding: RoundingDirection = 'Up',
  ) {
    return super.toWrappedExactAmountOut(wrappedAmount, 0n, rounding);
  }

  /** The expected amount when unwrapping `wrappedAmount` */
  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  public toUnwrappedExactAmountIn(
    wrappedAmount: bigint,
    _slippage?: bigint,
    rounding: RoundingDirection = 'Down',
  ) {
    return super.toUnwrappedExactAmountIn(wrappedAmount, 0n, rounding);
  }

  /** The amount of wrappedTokens that should be unwrapped to receive `unwrappedAmount` */
  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  public toUnwrappedExactAmountOut(
    unwrappedAmount: bigint,
    _slippage?: bigint,
    rounding: RoundingDirection = 'Up',
  ) {
    return super.toUnwrappedExactAmountOut(unwrappedAmount, 0n, rounding);
  }

  protected _wrap(amount: bigint, rounding: RoundingDirection) {
    return MathLib.mulDiv(
      amount,
      10n ** BigInt(this.decimals),
      10n ** this.underlyingDecimals,
      rounding,
    );
  }

  protected _unwrap(amount: bigint, rounding: RoundingDirection) {
    return MathLib.mulDiv(
      amount,
      10n ** this.underlyingDecimals,
      10n ** BigInt(this.decimals),
      rounding,
    );
  }
}
