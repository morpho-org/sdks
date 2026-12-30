import type { Address, Hex } from 'viem';

import type { ActionsDeprecation } from './actionsVersion.js';

type ReferralFee = {
  /** Requested rate in basis points; encoded fees must not exceed this or `max_fee_bps`. */
  readonly bps: number;
  readonly recipient: Address;
};

type Funding =
  | { readonly type: 'erc20' }
  | {
      readonly type: 'native' | 'auto';
      readonly max_native_assets: string;
    };

type Amount<U extends 'assets' | 'shares' | 'units'> = {
  readonly unit: U;
  readonly value: string;
};

type All = { readonly unit: 'all' };

interface CommonIntent {
  readonly chain_id: number;
  readonly account: Address;
  readonly max_fee_bps: number;
  /**
   * 4-byte origin tag the request asked for. When set, the action's own transaction must carry it after its
   * arguments, behind the 4-byte timestamp the API writes first. Not checked for
   * `midnight.*` and Midnight adapter market orders; the tag does not change what a call does.
   */
  readonly calldata_origin?: Hex;
}

interface VaultIntent extends CommonIntent {
  readonly vault: Address;
  /** Trusted underlying token. The verifier checks encoded token addresses but does not read `vault.asset()`. */
  readonly asset: Address;
}

interface PreparedIntent extends CommonIntent {
  /**
   * Expiry the request asked for, in Unix seconds. When set, a signature deadline and the deadline a vault or Blue
   * bundle call encodes must not be later. A force withdrawal of `all` encodes no deadline, so none is compared.
   */
  readonly expires_at?: number;
  readonly signature_mode?: 'none' | 'auto';
}

type PreparedVaultIntent = PreparedIntent & VaultIntent;

type WithApprovalLimit = {
  /**
   * Most of the funding token the bundle may be approved for, as a nonzero decimal string below uint256-max in base
   * units, chosen by the caller and never taken from the response. An ERC-20 approval above it throws. Without it a
   * larger or unlimited approval passes. Permits are bounded by the requested amount and do not read it.
   */
  readonly max_approval_assets?: string;
};

type WithMinShares = {
  /**
   * Fewest vault shares a withdrawal of `all` may redeem, as a nonzero decimal string below uint256-max, read from
   * the account's own balance and never from the response. Only for `all`; an amount in assets or shares refuses it.
   * A force withdrawal of `all` first burns penalty shares, so its floor is the balance net of them.
   */
  readonly min_shares?: string;
};

type Deposit<A> = PreparedVaultIntent &
  WithApprovalLimit & {
    readonly action: A;
    readonly amount: Amount<'assets'>;
    readonly funding: Funding;
    readonly referral_fee?: ReferralFee;
    /**
     * Highest share price the deposit may accept, as a nonzero RAY-scaled decimal string below uint256-max, derived
     * from trusted vault data and never from the response. The encoded ceiling must not exceed it.
     */
    readonly max_share_price?: string;
    /**
     * The verifier rejects zero and uint256-max deposit share-price ceilings but
     * does not check this tolerance. To enforce it, set `max_share_price` to
     * a RAY-scaled ceiling derived from pinned vault data using the
     * SDK's fee-net assets and share previews rounded down. Use a projection
     * deadline from your original request or local policy, not the API response,
     * and reject decoded `args[6]` if it is later than that deadline.
     */
    readonly slippage_bps?: number;
  };

type Withdraw<A> = PreparedVaultIntent & {
  readonly action: A;
  readonly referral_fee?: ReferralFee;
} & (
    | { readonly amount: Amount<'assets'>; readonly slippage_bps?: number }
    | ({ readonly amount: Amount<'shares'> | All; readonly slippage_bps?: never } & WithMinShares)
  );

/**
 * Onchain penalty of one vault adapter, read by the caller at a pinned block and never taken from the response.
 * When an intent lists penalties, every adapter its calls exit must be listed at a rate of at most
 * `max_penalty_bps`; the intent must then carry that cap.
 */
type ForceDeallocatePenalty = {
  readonly adapter: Address;
  /** WAD-scaled `forceDeallocatePenalty(adapter)` of the vault, as a decimal string. */
  readonly penalty: string;
};

type ForceWithdraw =
  | (PreparedVaultIntent & {
      readonly action: 'vault_v2.force_withdraw';
      readonly amount: Amount<'assets'>;
      readonly referral_fee?: ReferralFee;
      /**
       * Lowest share price the exit may accept, as a nonzero RAY-scaled decimal string below uint256-max, derived
       * from trusted vault data and never from the response. The encoded floor must not be below it.
       */
      readonly min_share_price?: string;
      /**
       * The verifier rejects a zero force-withdraw share-price floor but does not
       * check this tolerance. To enforce it, set `min_share_price` to
       * the RAY-scaled `action.args.minSharePriceE27.toString()` from the public
       * Morpho SDK vault's `forceWithdraw(...).buildTx()`. Set
       * `slippage_bps` explicitly in your request instead of relying on a
       * default, and pass `BigInt(slippage_bps) * 10n ** 14n` as the SDK's
       * WAD-scaled `slippageTolerance`. Use pinned vault data and a deadline
       * from your request or local policy; reject a later decoded `args[7]`.
       * The SDK accounts for penalties and fee
       * shares minted to the signer, which reduce the net burn. The bundle
       * skips its floor check when `totalSharesBurnt == 0`.
       */
      readonly slippage_bps?: number;
      readonly max_penalty_bps?: never;
      readonly force_deallocate_penalties?: never;
      /** Vault adapter the user chose to exit. When set, a call that exits another adapter throws. */
      readonly exit_adapter?: Address;
      readonly min_shares?: never;
    })
  | (VaultIntent &
      WithMinShares & {
        readonly action: 'vault_v2.force_withdraw';
        /** Checks deallocation structure, account and positive amounts; simulation must bound their total using the onchain position and share price. */
        readonly amount: All;
        /**
         * Penalty cap in basis points; checked only against `force_deallocate_penalties`, for every adapter the
         * calls deallocate from. The rate can still change before execution.
         * Simulation can separately bound penalty assets and market deallocations.
         * If a leg emits no matching Blue `Withdraw` event (for example, a Vault V1
         * adapter or a non-Blue leg with empty adapter data), simulation fails closed
         * when `quote.deallocations` is supplied; use `quote.penalty` to bound the
         * penalty cost across all legs, or derive your own per-leg limits.
         */
        readonly max_penalty_bps: number;
        readonly force_deallocate_penalties?: readonly ForceDeallocatePenalty[];
        readonly expires_at?: never;
        readonly signature_mode?: never;
        readonly referral_fee?: never;
        readonly slippage_bps?: never;
        readonly min_share_price?: never;
        readonly exit_adapter?: never;
      });

type InKindRedeem = PreparedVaultIntent & {
  readonly action: 'vault_v2.redeem_in_kind';
  readonly amount: Amount<'assets'>;
  readonly market: `${number}:${Hex}`;
  /**
   * Optional Actions API penalty cap in basis points; checked only against `force_deallocate_penalties`, for the
   * adapter the call exits. A cap of `0` requires zero penalty. The rate can still change before execution.
   * For in-kind redemption, evm-simulation rejects `quote.penalty`.
   * Minimum `quote.positions` or `quote.assetsReceived` bounds check proceeds, not the rate;
   * `quote.assetsReceived` measures only idle assets paid to the wallet.
   */
  readonly max_penalty_bps?: number;
  readonly force_deallocate_penalties?: readonly ForceDeallocatePenalty[];
};

/** @internal */
export type VaultCalldataIntent =
  | Deposit<'vault_v1.deposit'>
  | Deposit<'vault_v2.deposit'>
  | Withdraw<'vault_v1.withdraw'>
  | Withdraw<'vault_v2.withdraw'>
  | ForceWithdraw
  | InKindRedeem;

type MarketSelector = `${number}:${Hex}`;
type MarketAmount = Amount<'assets' | 'shares'> | All;
/** Blue market parameters, as the Actions API names them. */
export interface BlueMarketParams {
  readonly loan_token: Address;
  readonly collateral_token: Address;
  readonly oracle: Address;
  readonly irm: Address;
  /** WAD-scaled liquidation LTV, as a decimal string. */
  readonly lltv: string;
}

type BlueMarketIntent = PreparedIntent & {
  readonly market: Hex;
  /**
   * Trusted parameters of `market`; their id must equal `market`. Required to check the token of a
   * permit a `signature_required` response asks for; without them that response throws.
   */
  readonly market_params?: BlueMarketParams;
};
type WithFunding = { readonly funding: Funding };
type WithReferral = { readonly referral_fee?: ReferralFee };
type WithReallocationPenalty = {
  /**
   * Maximum Public Allocator penalty rate per reallocation leg, as an integer
   * from 0 to 200 basis points. Defaults to zero. Does not cap the sum of the
   * penalties in loan-token base units.
   */
  readonly max_reallocation_penalty_bps?: number;
  /**
   * Most loan token all Public Allocator reallocations may move together, as a decimal string below uint256-max in
   * base units, computed from your own market state and never from the response. `0` refuses any reallocation.
   * Without it the total is not bounded. With `max_reallocation_penalty_bps` it bounds the total penalty paid.
   */
  readonly max_reallocation_assets?: string;
};
type WithMinWithdrawal = {
  /**
   * Least a withdrawal of `all` may take, as nonzero decimal strings below uint256-max, computed from your own position
   * and never from the response. The call encodes shares for a full exit and assets when liquidity limits it: a call in
   * shares is checked against `min_shares` and one in assets against `min_assets`, in loan-token base units. When only
   * one is set, a call encoded in the other unit throws. An amount in assets or shares refuses both.
   */
  readonly min_shares?: string;
  readonly min_assets?: string;
};
type WithMaxLtv = {
  /**
   * Highest `maxLtv` the call may sign, as a WAD-scaled decimal string below uint256-max, computed from your own
   * position and oracle price and never from the response. `0` accepts only an exit that leaves no debt. Without it only the market's LLTV caps the value.
   */
  readonly max_ltv?: string;
};
type WithAmount<A extends MarketAmount> = { readonly amount: A };
type WithCollateralAmount = { readonly collateral_amount: Amount<'assets'> };

/** @internal */
export type BlueCalldataIntent = BlueMarketIntent &
  (
    | ({ readonly action: 'blue.supply' } & WithAmount<Amount<'assets'>> &
        WithFunding &
        WithApprovalLimit &
        WithReferral)
    | ({ readonly action: 'blue.withdraw' } & WithAmount<MarketAmount> &
        WithMinWithdrawal &
        WithReferral &
        WithReallocationPenalty)
    | ({ readonly action: 'blue.supply_collateral' } & WithAmount<Amount<'assets'>> &
        WithFunding &
        WithApprovalLimit)
    | ({ readonly action: 'blue.withdraw_collateral' } & WithAmount<Amount<'assets'>> & WithMaxLtv)
    | ({ readonly action: 'blue.borrow' } & WithAmount<Amount<'assets'>> &
        WithReferral &
        WithReallocationPenalty &
        WithMaxLtv &
        (
          | {
              readonly collateral_amount?: never;
              readonly funding?: never;
              readonly max_approval_assets?: never;
            }
          | (WithCollateralAmount & WithFunding & WithApprovalLimit)
        ))
    | ({
        readonly action: 'blue.repay';
        /**
         * Most loan token the repay may pull, referral fee included, as a nonzero decimal string below
         * uint256-max in base units. Compute it from your own market state, never from the response:
         * the bundle pulls its whole `maxRepayAssets` and refunds the rest. When set, a permit or an encoded
         * `maxRepayAssets` above it throws. A permit for a repay in `shares` or `all` requires it; without it
         * the encoded `maxRepayAssets` of those repays is not bounded.
         */
        readonly max_repay_assets?: string;
      } & WithAmount<MarketAmount> &
        WithFunding &
        WithApprovalLimit &
        WithReferral &
        /** `max_ltv` applies only to a repay that withdraws collateral; without `collateral_amount` it is refused. */
        WithMaxLtv &
        Partial<WithCollateralAmount>)
    | ({
        readonly action: 'blue.refinance';
        readonly destination_market: MarketSelector;
      } & WithReferral &
        WithReallocationPenalty &
        WithMaxLtv)
  );

/**
 * A ZeroExLeverageBundlesV1 call on a Blue market for the transaction sender. Every amount is a decimal string in
 * base units and must equal the signed argument; the bundle acts on `msg.sender`, so submit the verified calls from
 * `account`.
 */
type BlueLeverageMarketIntent = CommonIntent & {
  readonly market: Hex;
  /** Deadline the call signs, in Unix seconds; every time bound of the 0x swap must reach it. */
  readonly deadline: string;
  /**
   * Integrator fee the 0x swap pays. It must come from the fee terms the signer approved, never from the response
   * being verified: the intent is the only reference the check has. A signer that built the action locally with the
   * SDK converts its `args.swapFee`: `ppm` is its `pct / 1e12` as a number, `assets` its `assets` as a decimal string,
   * `recipient` and `token` are copied. Omit it, or pass `null`, for a swap without an integrator fee.
   */
  readonly swap_fee?: LeverageSwapFee | null;
  /**
   * Expected 0x fee from the quote the signer independently approved, not the response being verified. Omit it or
   * pass `null` to disallow that payout. The amount is a decimal string in the fee token's base units.
   */
  readonly zero_ex_fee?: {
    readonly token: Address;
    readonly amount: string;
    /**
     * The approved quote's `buyAmount` in buy-token base units, for a buy-token fee. Required for a Delever:
     * an exact-input one signs an output floor below it, and the intent does not say which mode was approved. For a
     * Lever and a Close the signed floor is that amount and is the default.
     */
    readonly buy_amount?: string;
  } | null;
};

/**
 * Integrator fee of a leverage swap, paid by the 0x Settler out of the swap input before it swaps the rest. Not
 * bounded by `max_fee_bps`, which caps the bundles' referral fee: this fee has its own cap of 100,000 `ppm` (10%).
 */
type LeverageSwapFee = {
  /** Fee rate in parts per million of the swap input: an integer from 1 to 100,000 (10%). */
  readonly ppm: number;
  /** Account the Settler pays the fee to: not the zero address, the leverage bundle or the Settler. */
  readonly recipient: Address;
  /** Token the fee is paid in: the token the swap sells (loan token for a Lever, collateral for a Delever or Close). */
  readonly token: Address;
  /**
   * Most the fee takes from the swap input, as a decimal string in `token` base units: the swap input times `ppm`
   * over 1,000,000, rounded down. Not the recipient's exact payout, which depends on the Settler's balance.
   */
  readonly assets: string;
};

/** @internal */
export type BlueLeverageCalldataIntent = BlueLeverageMarketIntent &
  (
    | {
        readonly action: 'blue.lever';
        /** Collateral the bundle pulls from `account` and supplies. */
        readonly collateral_assets: string;
        /** Loan token the bundle pulls from `account` and swaps. */
        readonly loan_assets: string;
        /** Least collateral the swap must buy: the bundle's `minCollateralToBuy`. */
        readonly min_collateral_to_buy: string;
        /** Most the bundle borrows, reallocation penalties included. */
        readonly max_borrow_assets: string;
        /** Highest WAD-scaled `maxLtv` the Lever may sign, as a decimal string. Omitted, only the market's cap applies. */
        readonly max_ltv?: string;
        /** Native value the bundle may wrap into the chain's wNative before the pulls; ERC-20 only when omitted. */
        readonly funding?: Funding;
      }
    | {
        readonly action: 'blue.delever';
        /** Collateral withdrawn and sold at most. */
        readonly max_collateral_to_sell: string;
        /** Least debt repaid from the swap. */
        readonly min_repay_assets: string;
        /** WAD-scaled LTV the position must not exceed after the Delever. */
        readonly max_ltv: string;
      }
    | {
        readonly action: 'blue.close';
        /** Collateral sold at most to buy the debt. */
        readonly max_collateral_in: string;
        /** Least loan token bought: the debt plus its interest buffer. Must be positive. */
        readonly min_loan_out: string;
      }
  );

/**
 * A leverage request as the Actions API takes it, with the caller's `limits` on what the 0x quote decides. The call
 * must encode the requested amounts exactly and stay within every limit. Compute the limits from your own oracle price,
 * position and slippage tolerance, never from the response.
 */
type LeverageRequest = CommonIntent & {
  readonly market: Hex;
  /** Not checked: `limits` carries the bounds derived from it. */
  readonly slippage_bps?: number;
  /** Not checked. */
  readonly tx_origin?: Address;
  /** Integrator fee the request asked for, from 1 to 1,000 basis points of the swap input. */
  readonly swap_fee?: { readonly bps: number; readonly recipient: Address } | null;
};

type LeverageLimits = {
  /**
   * Latest deadline the call may sign, in Unix seconds, as a decimal string. SDK-built calls sign one hour after the
   * block they were prepared at, so allow that hour plus a small clock margin.
   */
  readonly max_deadline: string;
  /**
   * Highest 0x fee rate to accept, from 0 to 1,000 basis points of the token it is paid in. The rate
   * the swap encodes must fit it, and the swap must pay the fee the signed response reports and no other. Zero accepts
   * no 0x fee.
   */
  readonly max_zero_ex_fee_bps: number;
};

/** @internal */
export type BlueLeverageRequestIntent = LeverageRequest &
  (
    | {
        readonly action: 'blue.lever';
        /** Exact collateral to buy. */
        readonly collateral_to_buy: Amount<'assets'>;
        readonly collateral_assets?: Amount<'assets'>;
        readonly loan_assets?: Amount<'assets'>;
        readonly funding?: Funding;
        readonly limits: LeverageLimits & {
          /** Most the bundle may borrow, reallocation penalties included, as a decimal string. */
          readonly max_borrow_assets: string;
          /** Highest WAD-scaled `maxLtv` the Lever may sign, as a decimal string. Omitted, only the market's cap applies. */
          readonly max_ltv?: string;
        };
      }
    | {
        readonly action: 'blue.delever';
        /** Exact collateral to sell. */
        readonly collateral_to_sell: Amount<'assets'>;
        readonly loan_assets_to_repay?: never;
        readonly limits: LeverageLimits & {
          /** Least debt the swap must repay, as a nonzero decimal string. */
          readonly min_repay_assets: string;
          /** Highest WAD-scaled LTV the call may allow after the Delever, as a decimal string. */
          readonly max_ltv: string;
        };
      }
    | {
        readonly action: 'blue.delever';
        readonly collateral_to_sell?: never;
        /** Exact debt to repay. */
        readonly loan_assets_to_repay: Amount<'assets'>;
        readonly limits: LeverageLimits & {
          /** Most collateral the swap may sell, as a decimal string. */
          readonly max_collateral_to_sell: string;
          /** Highest WAD-scaled LTV the call may allow after the Delever, as a decimal string. */
          readonly max_ltv: string;
        };
      }
    | {
        readonly action: 'blue.close';
        readonly limits: LeverageLimits & {
          /** Most collateral the swap may sell, as a decimal string. */
          readonly max_collateral_in: string;
          /** Least loan token the swap must buy, normally the current debt, as a nonzero decimal string. */
          readonly min_loan_out: string;
        };
      }
  );

type MidnightAmount = Amount<'assets' | 'units'>;
type MidnightCollateral<A> = {
  readonly collateral: { readonly address: Address };
  readonly amount: A;
};
type MidnightSlippageGuard = {
  readonly type: 'slippage';
  readonly bps: number;
};
type MidnightBoundGuard<T extends string> = {
  readonly type: T;
  readonly value: string;
};
type MidnightBuyGuard =
  | MidnightSlippageGuard
  | MidnightBoundGuard<'min_units' | 'max_assets' | 'min_rate'>;
type MidnightSellGuard =
  | MidnightSlippageGuard
  | MidnightBoundGuard<'max_units' | 'min_assets' | 'max_rate'>;
type MidnightMarketParams = {
  readonly loan_token: Address;
  readonly maturity: number;
  readonly rcf_threshold: string;
  readonly enter_gate: Address;
  readonly liquidator_gate: Address;
  readonly collaterals: readonly {
    readonly token: Address;
    readonly lltv: string;
    readonly liquidation_cursor: string;
    readonly oracle: Address;
  }[];
};
type MidnightMarket = CommonIntent & {
  readonly market: Hex;
  readonly expires_at?: number;
};
type MidnightWithdrawals = {
  readonly collateral_withdrawals: readonly MidnightCollateral<Amount<'assets'> | All>[];
};

type WithContinuousFeeLimit = {
  /**
   * Largest market continuous fee per second the order may accept, as a decimal string below uint256-max, chosen from
   * your own market read and never from the response. The encoded `maxContinuousFee` must not exceed it; `"0"` accepts
   * none. Omitted, the encoded fee is not checked.
   */
  readonly max_continuous_fee?: string;
};

/** @internal */
export type MidnightMarketIntent = MidnightMarket &
  (
    | ({
        readonly action: 'midnight.borrow';
        readonly amount: MidnightAmount;
        readonly guard?: MidnightSellGuard;
        readonly market_params?: MidnightMarketParams;
      } & WithReferral &
        (
          | { readonly collateral_supplies?: never; readonly funding?: never }
          | (WithFunding & {
              readonly collateral_supplies: readonly MidnightCollateral<Amount<'assets'>>[];
            })
        ))
    | ({
        readonly action: 'midnight.lend';
        readonly amount: MidnightAmount;
        readonly guard?: MidnightBuyGuard;
        readonly market_params?: MidnightMarketParams;
      } & WithFunding &
        WithReferral &
        WithContinuousFeeLimit)
    | ({
        readonly action: 'midnight.repay';
        readonly type: 'direct';
        readonly amount: Amount<'assets'> | All;
      } & WithFunding &
        Partial<MidnightWithdrawals>)
    | ({
        readonly action: 'midnight.market_repay';
        readonly type: 'market';
        readonly amount: MidnightAmount;
        readonly guard?: MidnightBuyGuard;
      } & WithFunding &
        WithContinuousFeeLimit &
        Partial<MidnightWithdrawals>)
    | ({ readonly action: 'midnight.withdraw' | 'midnight.redeem' } & (
        | (WithReferral & {
            readonly amount: MidnightAmount;
            readonly guard?: MidnightSellGuard;
            readonly allow_partial?: never;
          })
        | {
            readonly amount: All;
            readonly allow_partial?: boolean;
            readonly guard?: never;
            readonly referral_fee?: never;
          }
      ))
    | ({
        readonly action: 'midnight.supply_collateral';
        readonly funding?: Funding;
      } & MidnightCollateral<Amount<'assets'>>)
    | ({
        readonly action: 'midnight.withdraw_collateral';
      } & MidnightWithdrawals)
  );

type MidnightOfferRequest = CommonIntent & {
  readonly expires_at?: number;
  readonly p2p?: boolean;
};

type MidnightOfferEntry = {
  readonly market_id: Hex;
  readonly starts_at: number;
  readonly expires_at: number;
};

type MidnightMakerRequest = MidnightOfferRequest & {
  readonly offers:
    | {
        readonly type: 'price';
        readonly entries: readonly (MidnightOfferEntry & {
          readonly tick: string;
        })[];
      }
    | {
        readonly type: 'rate';
        readonly entries: readonly (MidnightOfferEntry & {
          readonly rate_wad: string;
          readonly tick?: string;
        })[];
      };
};

type MidnightMakeIntent = MidnightMakerRequest &
  (
    | {
        readonly action: 'midnight.make_borrow';
        readonly amount: Amount<'assets'>;
        readonly market_params?: readonly MidnightMarketParams[];
        readonly collateral_supplies?: readonly MidnightCollateral<Amount<'assets'>>[];
        readonly funding?: Funding;
      }
    | {
        readonly action: 'midnight.make_lend';
        readonly amount: Amount<'assets'>;
        readonly market_params?: readonly MidnightMarketParams[];
        readonly funding_source?:
          | { readonly type: 'wallet' }
          | { readonly type: 'variable_rate_market'; readonly market_id: Hex };
        readonly funding?: Funding;
      }
    | {
        readonly action: 'midnight.make_repay' | 'midnight.make_withdraw';
        readonly amount: Amount<'units'>;
      }
  );

/** @internal */
export type MidnightTakeIntent = MidnightOfferRequest & {
  readonly group: Hex;
  readonly market_id?: Hex;
  readonly maker?: Address;
  readonly amount: MidnightAmount;
} & WithReferral &
  (
    | {
        readonly action: 'midnight.take_borrow';
        readonly guard: MidnightSellGuard;
      }
    | {
        readonly action: 'midnight.supply_collateral_take_borrow';
        readonly guard: MidnightSellGuard;
        readonly collateral_supplies: readonly MidnightCollateral<Amount<'assets'>>[];
        readonly funding?: Funding;
      }
    | ({
        readonly action: 'midnight.take_lend';
        readonly guard: MidnightBuyGuard;
      } & WithFunding &
        WithContinuousFeeLimit)
  );

/** @internal */
export type MidnightOfferManagementIntent =
  | (CommonIntent & {
      readonly action: 'midnight.cancel_offers';
      readonly expires_at?: number;
      readonly groups: readonly Hex[];
    })
  | (CommonIntent & {
      readonly action: 'midnight.withdraw_funding';
      readonly expires_at?: number;
      readonly funding_address: Address;
      readonly funding_market: Hex;
    })
  | MidnightMakeIntent;

/**
 * Sell of a Vault V2 MidnightAdapter's Midnight credit through MidnightAdapterBundlesV1, sent by an allocator
 * (`account`) of the adapter's parent vault (`vault`). `asset` is the market's loan token.
 *
 * @internal
 */
export type MidnightAdapterSellIntent = PreparedVaultIntent & {
  readonly action: 'vault_v2.midnight_adapter_sell';
  readonly adapter: Address;
  readonly market_id: Hex;
  readonly group: Hex;
  readonly maker?: Address;
} & MidnightAdapterSellTarget;

/**
 * Sell amount, where `all` sells all the adapter's credit, with its price guard and accepted shortfall. `min_price` is
 * the lowest average loan assets received per unit sold, WAD-scaled.
 *
 * @internal
 */
type MidnightAdapterSellTarget = {
  readonly amount: Amount<'assets' | 'units'> | All;
  readonly guard: MidnightBoundGuard<'min_price'>;
  /**
   * Largest shortfall below the target the order may accept, as a decimal string in the amount's unit (units for
   * `all`). Omit it to require a full fill.
   */
  readonly max_unfilled?: string;
};

/**
 * Source of the loan assets a Midnight adapter buy pays, encoded as `takerCallbackData`. `midnight_market` withdraws
 * repaid credit through the order's own adapter; the adapter variants deallocate from another adapter of the vault.
 *
 */
type MidnightAdapterBuyFunding =
  | { readonly type: 'idle' }
  | {
      readonly type: 'midnight_market';
      /** Midnight market whose repaid credit the order's adapter withdraws. */
      readonly market_id: Hex;
    }
  | {
      readonly type: 'morpho_market_v1_adapter';
      readonly adapter: Address;
      /** Morpho Blue market the MorphoMarketV1Adapter deallocates from. */
      readonly market_id: Hex;
    }
  | {
      readonly type: 'midnight_adapter';
      readonly adapter: Address;
      /** Midnight market whose repaid credit the funding MidnightAdapter withdraws. */
      readonly market_id: Hex;
    }
  | { readonly type: 'morpho_vault_v1_adapter'; readonly adapter: Address };

/**
 * Buy of Midnight credit for a Vault V2 MidnightAdapter through MidnightAdapterBundlesV1, sent by an allocator
 * (`account`) of the adapter's parent vault (`vault`), which pays from `funding`. `asset` is the market's loan
 * token.
 *
 * @internal
 */
export type MidnightAdapterBuyIntent = PreparedVaultIntent & {
  readonly action: 'vault_v2.midnight_adapter_buy';
  readonly adapter: Address;
  readonly market_id: Hex;
  readonly group: Hex;
  readonly maker?: Address;
  readonly funding: MidnightAdapterBuyFunding;
  /**
   * Largest market continuous fee per second the order may accept, as a decimal string chosen independently of the
   * calldata. The encoded `maxContinuousFee` must not exceed it.
   */
  readonly max_continuous_fee: string;
} & MidnightAdapterBuyTarget;

/**
 * Buy amount with its price guard and accepted shortfall. `max_price` is the highest average loan assets paid per unit
 * bought, WAD-scaled and settlement fee included.
 *
 * @internal
 */
type MidnightAdapterBuyTarget = {
  readonly amount: Amount<'assets' | 'units'>;
  readonly guard: MidnightBoundGuard<'max_price'>;
  /**
   * Largest shortfall below the target the order may accept, as a decimal string in the amount's unit. Omit it to
   * require a full fill.
   */
  readonly max_unfilled?: string;
};

/**
 * A BlueFallbackRolling call, checked by exact match against these trusted values. Every amount is a decimal string
 * in base units.
 *
 * - `midnight.set_blue_fallback_rolling` registers (`enabled: true`) or removes (`enabled: false`) one rolling configuration for
 *   `account`. Enabling may first authorize BlueFallbackRolling on Midnight and Morpho Blue.
 * - `midnight.roll` rolls `user`'s Midnight debt and collateral into the Blue market under a configuration `user`
 *   registered. Anyone may send it, so `account` is only the sender.
 * - `midnight.roll_to_blue` registers a fixed configuration and rolls the sender’s own debt.
 *
 * @internal
 */
type RollingMarkets = CommonIntent & {
  /** Midnight market id the debt is rolled from. */
  readonly market: Hex;
  /** Trusted Morpho Blue market id the debt is rolled into; the verifier does not derive it. */
  readonly blue_market: Hex;
  readonly expires_at?: number;
};

type RollingConfig = {
  /** Configuration the signer approved: the window in Unix seconds, WAD-scaled caller incentives and the minimum roll size. */
  readonly config: {
    readonly start: string;
    readonly end: string;
    readonly incentive_at_start: string;
    readonly incentive_at_end: string;
    readonly min_rollable_assets: string;
  };
};

/** @internal Manual rolls derive the configuration from a single trusted start time. */
export type MidnightRollToBlueIntent = RollingMarkets & {
  readonly action: 'midnight.roll_to_blue';
  /** Start of the 900-second window in Unix seconds. */
  readonly start: string;
  /** Full Midnight debt in loan-token base units. */
  readonly assets: string;
};

/** @internal Standalone calls use the caller's exact configuration. */
export type MidnightRollingIntent = RollingMarkets &
  RollingConfig &
  (
    | { readonly action: 'midnight.set_blue_fallback_rolling'; readonly enabled: boolean }
    | {
        readonly action: 'midnight.roll';
        /** Borrower whose position is rolled. */
        readonly user: Address;
        /** Midnight debt repaid and borrowed on Blue, before the caller incentive. */
        readonly assets: string;
      }
  );

/**
 * Original action request, with its chain, target and caller-approved fee ceiling.
 *
 */
export type CalldataIntent =
  | VaultCalldataIntent
  | BlueCalldataIntent
  | BlueLeverageCalldataIntent
  | BlueLeverageRequestIntent
  | MidnightMarketIntent
  | MidnightTakeIntent
  | MidnightOfferManagementIntent
  | MidnightRollingIntent
  | MidnightRollToBlueIntent
  | MidnightAdapterSellIntent
  | VaultMidnightIntent
  | MidnightAdapterBuyIntent;

/** Exact HTTP exchange and independently trusted key set for Actions API proof verification. */
export interface ActionProofInput {
  /** The `Morpho-Action-Proof` response header. */
  readonly header: string;
  /** Trusted Morpho JWKS for the expected issuer; never take it from the action response. */
  readonly jwks: unknown;
  /** HTTP request as sent, before any parsing or reserialization. */
  readonly request: {
    readonly method: string;
    readonly path: string;
    readonly contentType: string;
    readonly body: Uint8Array;
  };
  /** HTTP response metadata and decompressed body bytes before JSON parsing. */
  readonly response: {
    readonly status: number;
    readonly contentType: string;
    readonly requestId: string;
    readonly body: Uint8Array;
  };
  /** Trusted expected issuer. Defaults to `https://api.morpho.org/v0/actions`. */
  readonly issuer?: string;
  /** Current verification time in Unix seconds, supplied by the caller. */
  readonly now: number;
}

/** @internal */
export type ActionProofDecision = 'approved' | 'signature_required' | 'unsimulated' | 'rejected';

/**
 * Response headers as received: a Fetch `Headers` object, or a plain object whose keys are matched
 * case-insensitively. Only `Morpho-Action-Proof`, `Content-Type` and `X-Request-Id` are read.
 */
export type ActionResponseHeaders =
  | { get(name: string): string | null }
  | Readonly<Record<string, string | undefined>>;

/** An Actions API exchange to verify against the request the user approved. */
export interface ActionResponseInput {
  /** Original request plus action, target, chain and fee limit, built from what the user approved, never from the response. */
  readonly intent: CalldataIntent;
  /** HTTP request as sent, before any parsing or reserialization. `path` is the exact request target (path and query as sent). */
  readonly request: ActionProofInput['request'];
  /** HTTP response status, headers and decompressed body bytes before JSON parsing. */
  readonly response: {
    readonly status: number;
    readonly headers: ActionResponseHeaders;
    readonly body: Uint8Array;
  };
  /** Trusted Morpho JWKS fetched from the trusted Actions origin; never take it from the action response. */
  readonly jwks: unknown;
  /** Current verification time in Unix seconds, supplied by the caller. */
  readonly now: number;
  /** Trusted expected issuer. Defaults to `https://api.morpho.org/v0/actions`. */
  readonly issuer?: string;
}

/**
 * The `data` object of an authenticated Actions API response without its `calls` and `signatures`,
 * deeply frozen. Morpho signed these bytes, but only the fields `verifyActionResponse` documents as
 * checked were compared with the intent. Only the result's checked `calls` may be sent to a wallet.
 */
export type ActionResponseData = Readonly<Record<string, unknown>>;

/** Result of `verifyActionResponse`, discriminated by the decision Morpho signed. */
export type ActionResponseVerification =
  | {
      /** Prepared response with a successful simulation: its calls passed every check and may be sent in order. */
      readonly decision: 'approved';
      /** Checked calls with their decoded arguments, in transaction order. */
      readonly calls: readonly DecodedCalldataCall[];
      /** Authenticated body; `expires_at` was checked to be a safe integer after `now`. */
      readonly data: ActionResponseData & { readonly expires_at: number };
      /** Signed sunset notice when the API version that answered is deprecated, else `null`. */
      readonly deprecation: ActionsDeprecation | null;
    }
  | {
      /** The action needs EIP-712 signatures first; every request passed the signature rules. */
      readonly decision: 'signature_required';
      /** Checked signature requests, in response order. Sign each `typedData` with the intent's account. */
      readonly signatures: readonly ActionSignatureRequest[];
      /** Authenticated body; `expires_at` was checked to be a safe integer after `now`, and `continuation` to be a nonempty string. */
      readonly data: ActionResponseData & {
        readonly expires_at: number;
        readonly continuation: string;
      };
      /** Signed sunset notice when the API version that answered is deprecated, else `null`. */
      readonly deprecation: ActionsDeprecation | null;
    }
  | {
      /** `unsimulated`: the simulation was unavailable; `rejected`: any other non-approved response. No calls may be sent. */
      readonly decision: 'unsimulated' | 'rejected';
      readonly data: ActionResponseData;
      /** Signed sunset notice when the API version that answered is deprecated, else `null`. */
      readonly deprecation: ActionsDeprecation | null;
    };

/**
 * EIP-712 typed data of a checked signature request, ready for viem's `signTypedData`: unsigned
 * integers are `bigint`, `domain.chainId` is a number.
 */
export interface SignatureTypedData {
  readonly domain: {
    readonly name?: string;
    readonly version?: string;
    readonly chainId: number;
    readonly verifyingContract: Address;
    readonly salt?: Hex;
  };
  readonly types: Readonly<
    Record<string, readonly { readonly name: string; readonly type: string }[]>
  >;
  readonly primaryType: 'Permit' | 'Authorization';
  readonly message: Readonly<Record<string, Address | bigint | boolean>>;
}

/** A signature request of a `signature_required` response that passed every signature rule. */
export interface ActionSignatureRequest {
  /** API requirement id; send the signature back under it. */
  readonly id: string;
  /** `permit`: an EIP-2612 `Permit`; `authorization`: a Morpho Blue `Authorization` for BlueBundlesV1. */
  readonly kind: 'permit' | 'authorization';
  readonly typedData: SignatureTypedData;
}

/** An Actions API call to review; `kind` does not select verification rules. */
export interface CalldataCall {
  /** API call identifier, for error reporting. */
  readonly id: string;
  /** Untrusted API description of the call. */
  readonly kind: string;
  /** Transaction target. */
  readonly to: Address;
  /** Transaction calldata. */
  readonly data: Hex;
  /** Native transaction value, in base units as a decimal string. */
  readonly value: string;
}

/** A checked call and its decoded ABI arguments. */
export interface DecodedCalldataCall {
  /** Original verified call. */
  readonly call: Readonly<CalldataCall>;
  /** Name of the ABI function. */
  readonly functionName: string;
  /** ABI arguments. */
  readonly args: readonly unknown[];
  /** Checked nested calls if this is a multicall. */
  readonly calls?: readonly DecodedCalldataCall[];
}

/** Trusted Vault V2 allocator request. Supply the resolved units and sub-ratifier state independently. @internal */
export type VaultMidnightIntent = VaultIntent & { readonly adapter: Address } & (
    | {
        readonly action: 'vault_v2.midnight_deallocate';
        readonly market_id: Hex;
        readonly units: string;
      }
    | { readonly action: 'vault_v2.midnight_cancel'; readonly group: Hex }
    | {
        readonly action: 'vault_v2.midnight_make_lend';
        readonly amount: Amount<'assets'>;
        readonly offers: {
          readonly type: 'rate';
          /** Resolve the expected tick from the rate, start, maturity and trusted market spacing. */
          readonly entries: readonly (MidnightOfferEntry & {
            readonly rate_wad: string;
            readonly tick: string;
          })[];
        };
        readonly funding_source:
          | { readonly type: 'idle' }
          | {
              readonly type: 'variable_rate_market';
              readonly adapter: Address;
              readonly market_id: Hex;
            };
        readonly is_sub_ratifier: boolean;
      }
  );
