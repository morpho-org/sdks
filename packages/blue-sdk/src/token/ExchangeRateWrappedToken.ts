import type { Address } from '../types.js';
import type { IToken } from './Token.js';

import { MathLib, type RoundingDirection } from '../math/index.js';
import { WrappedToken } from './WrappedToken.js';

/** Represents a wrapped token whose conversion uses a WAD-scaled exchange rate. */
export class ExchangeRateWrappedToken extends WrappedToken {
  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  constructor(
    token: IToken,
    readonly underlying: Address,
    public wrappedTokenExchangeRate: bigint,
  ) {
    super(token, underlying);
  }

  protected _wrap(amount: bigint, rounding: RoundingDirection) {
    return MathLib.wDiv(amount, this.wrappedTokenExchangeRate, rounding);
  }

  protected _unwrap(amount: bigint, rounding: RoundingDirection) {
    return MathLib.wMul(amount, this.wrappedTokenExchangeRate, rounding);
  }
}
