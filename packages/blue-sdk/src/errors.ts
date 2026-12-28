export {
  _try,
  DivisionByZeroError,
  type ErrorClass,
  IncompleteChainRegistryError,
  InvalidAddressError,
  InvalidBitLengthError,
  InvalidPositionAccrualStateError,
  InvalidPositionLossFactorError,
  RegistryValueAlreadyRegisteredError,
  UnknownAddressError,
  UnsupportedChainIdError,
} from '@morpho-org/morpho-ts';

import { formatUnits, type Hex } from 'viem';

import type { Address, Hash, MarketId } from './types.js';

/** Thrown when interest projection is requested for an unsupported nonzero IRM. */
export class UnsupportedMarketIrmError extends Error {
  /**
   * @param marketId - Market whose interest cannot be projected.
   * @param irm - Unsupported interest-rate-model address.
   */
  constructor(
    public readonly marketId: MarketId,
    public readonly irm: Address,
  ) {
    super(
      `Market "${marketId}" uses unsupported IRM "${irm}". Interest cannot be projected without a supported rate model.`,
    );
    this.name = 'UnsupportedMarketIrmError';
  }
}

/** Error thrown when bytes cannot be decoded into valid Morpho Blue market params. */
export class InvalidMarketParamsError extends Error {
  constructor(public readonly data: Hex) {
    super(`cannot decode valid MarketParams from "${data}"`);
  }
}

/** Base error for optional data lookups that were not available. */
export class UnknownDataError extends Error {}

/** Error thrown when token metadata is unavailable for an address. */
export class UnknownTokenError extends UnknownDataError {
  constructor(public readonly address: Address) {
    super(`unknown token ${address}`);
  }
}

/** Error thrown when a token price is unavailable for an address. */
export class UnknownTokenPriceError extends UnknownDataError {
  constructor(public readonly address: Address) {
    super(`unknown price of token ${address}`);
  }
}

/** Error thrown when market params are unavailable for a market id. */
export class UnknownMarketParamsError extends UnknownDataError {
  constructor(public readonly marketId: MarketId) {
    super(`unknown config for market ${marketId}`);
  }
}

/** Error thrown when vault config is unavailable for a vault address. */
export class UnknownVaultConfigError extends UnknownDataError {
  constructor(public readonly vault: Address) {
    super(`unknown config for vault ${vault}`);
  }
}

/** Error thrown when a vault withdraw queue references a market without an allocation. */
export class UnknownMarketAllocationError extends UnknownDataError {
  constructor(public readonly marketId: MarketId) {
    super(`unknown allocation for market ${marketId}`);
  }
}

/**
 * Error thrown when no default pre-liquidation params exist for an LLTV.
 *
 * @deprecated Pre-liquidation support is deprecated and will be removed in the next major.
 */
export class UnsupportedPreLiquidationParamsError extends Error {
  constructor(public readonly lltv: bigint) {
    super(`unsupported pre liquidation params for lltv ${formatUnits(lltv, 16)}%`);
  }
}

/**
 * Error thrown when a Vault V2 adapter address is not supported by the SDK: no factory this SDK
 * version registers for the chain created it, or a recognized adapter is configured or used in a
 * way the SDK cannot handle. The Vault V2 fetchers in `@morpho-org/blue-sdk-viem` add to the
 * message how to fix the read.
 */
export class UnsupportedVaultV2AdapterError extends Error {
  /**
   * @param address - Adapter address.
   * @param factory - The address the adapter's own `factory()` returns, when it could be read;
   *   `undefined` otherwise. Unverified: nothing confirms the adapter was deployed by it.
   */
  constructor(
    public readonly address: Address,
    public readonly factory?: Address,
  ) {
    super(
      `Vault V2 adapter "${address}"${factory == null ? '' : ` reporting factory "${factory}"`} is not supported by this SDK version.`,
    );
  }
}

/** Error thrown when Midnight adapter market ids, data, and positions do not correspond one-to-one. */
export class InvalidVaultV2MidnightAdapterMarketsError extends Error {
  constructor(public readonly marketId: Hash) {
    super(
      `Midnight adapter market "${marketId}" must appear exactly once in marketIds, marketData and markets. Provide one position entry per held market id.`,
    );
    this.name = 'InvalidVaultV2MidnightAdapterMarketsError';
  }
}

/** Morpho Blue protocol simulation errors. */
export namespace BlueErrors {
  /** Error thrown when an operation would exceed a market total's uint128 limit. */
  export class TotalOverflow extends Error {
    constructor(
      public readonly total: string,
      public readonly value: bigint,
    ) {
      super(
        `Market total "${total}" would be "${value}", exceeding uint128. Reduce the operation amount, or project to an earlier timestamp when interest accrual alone overflows.`,
      );
    }
  }

  /** Error thrown when a value that must be set once is already set. */
  export class AlreadySet extends Error {
    constructor(
      public readonly name: string,
      public readonly value: string,
    ) {
      super(`${name} is already set to ${value}`);
    }
  }

  /**
   * Legacy market accrual error retained for compatibility.
   * Accrual at or before `lastUpdate` now returns an unchanged snapshot instead.
   * @deprecated Never thrown by the SDK and will be removed in the next major.
   */
  export class InvalidInterestAccrual extends Error {
    // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
    constructor(
      public readonly marketId: MarketId,
      public readonly timestamp: bigint,
      public readonly lastUpdate: bigint,
    ) {
      super(
        `invalid interest accrual on market ${marketId}: accrual timestamp ${timestamp} can't be prior to last update ${lastUpdate}`,
      );
    }
  }

  /** Error thrown when asset and share inputs describe inconsistent values. */
  export class InconsistentInput extends Error {
    constructor(
      public readonly assets: bigint,
      public readonly shares: bigint,
    ) {
      super(`inconsistent input assets "${assets}" and shares "${shares}"`);
    }
  }

  /** Error thrown when a market has insufficient liquidity for an operation. */
  export class InsufficientLiquidity extends Error {
    constructor(public readonly marketId: MarketId) {
      super(`insufficient liquidity on market ${marketId}`);
    }
  }

  /** Error thrown when a market oracle price is unavailable. */
  export class UnknownOraclePrice extends Error {
    constructor(public readonly marketId: MarketId) {
      super(`unknown oracle price of market "${marketId}"`);
    }
  }

  /** Error thrown when a user position is too small for an operation. */
  export class InsufficientPosition extends Error {
    constructor(
      public readonly user: Address,
      public readonly marketId: MarketId,
    ) {
      super(`insufficient position for user ${user} on market ${marketId}`);
    }
  }

  /** Error thrown when a user position lacks required collateral. */
  export class InsufficientCollateral extends Error {
    constructor(
      public readonly user: Address,
      public readonly marketId: MarketId,
    ) {
      super(`insufficient collateral for user ${user} on market ${marketId}`);
    }
  }

  /** Error thrown when a signature deadline has expired. */
  export class ExpiredSignature extends Error {
    constructor(public readonly deadline: bigint) {
      super(`expired signature deadline "${deadline}"`);
    }
  }
}

/** Morpho Vault V2 simulation errors. */
export namespace VaultV2Errors {
  /**
   * Legacy Vault V2 accrual error retained for compatibility.
   * Accrual before `lastUpdate` returns an unchanged snapshot; at `lastUpdate`, losses are still
   * reconciled.
   * @deprecated Never thrown by the SDK and will be removed in the next major.
   */
  export class InvalidInterestAccrual extends Error {
    // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
    constructor(
      public readonly vault: Address,
      public readonly timestamp: bigint,
      public readonly lastUpdate: bigint,
    ) {
      super(
        `invalid interest accrual on vault ${vault}: accrual timestamp ${timestamp} can't be prior to last update ${lastUpdate}`,
      );
    }
  }

  /** Thrown when a Midnight adapter duration-bucket count is not an integer in `[0, durations.length]`. */
  export class InvalidMidnightDurationsLength extends Error {
    /**
     * @param length - Requested number of duration buckets.
     * @param durationsLength - Number of available durations.
     */
    constructor(
      public readonly length: number,
      public readonly durationsLength: number,
    ) {
      super(
        `Duration bucket length "${length}" must be an integer between 0 and "${durationsLength}". Pass the adapter's durations length or a smaller non-negative integer.`,
      );
      this.name = 'InvalidMidnightDurationsLength';
    }
  }

  /** Thrown when Midnight adapter market data carries neither `minNetForceSellPrice` nor the deprecated `minForceSellPrice`. */
  export class MissingMidnightMinNetForceSellPrice extends Error {
    /**
     * @param marketId - Midnight market id whose data lacks the price.
     */
    constructor(public readonly marketId: Hash) {
      super(
        `Midnight adapter market data for "${marketId}" has no minNetForceSellPrice. Pass the adapter's marketData(id).minNetForceSellPrice.`,
      );
      this.name = 'MissingMidnightMinNetForceSellPrice';
    }
  }

  /**
   * Error thrown when `AccrualVaultV2.maxDeposit` has no hydrated liquidity adapter or no
   * liquidity-cap allocations for it. The Vault V2 fetchers load those allocations only for
   * `MorphoVaultV1Adapter`, `MorphoMarketV1AdapterV2` and Midnight adapter liquidity adapters; a
   * first-generation `MorphoMarketV1Adapter` liquidity adapter is not supported.
   */
  export class UnsupportedLiquidityAdapter extends Error {
    /**
     * @param address - Liquidity adapter address.
     * @param factory - Factory that created the adapter, when known: the Vault V2 fetchers in
     *   `@morpho-org/blue-sdk-viem` set it for a first-generation `MorphoMarketV1Adapter`, after
     *   checking it against the chain's registered `morphoMarketV1AdapterFactory`. `undefined`
     *   otherwise.
     */
    constructor(
      public readonly address: Address,
      public readonly factory?: Address,
    ) {
      super(
        factory == null
          ? `unsupported liquidity adapter "${address}"`
          : `unsupported liquidity adapter "${address}" created by factory "${factory}". The SDK doesn't load liquidity caps for adapters from this factory, so it can't compute maxDeposit.`,
      );
    }
  }

  /** Error thrown when accessing MetaMorpho state on an adapter that wraps a Vault V2. */
  export class UnderlyingVaultIsVaultV2 extends Error {
    constructor(public readonly vault: Address) {
      super(
        `Underlying vault "${vault}" is a Vault V2. Use the adapter's Vault V2 asset snapshot instead.`,
      );
    }
  }
}

/** Error thrown when a factory address is unavailable. */
export class UnknownFactory extends Error {
  constructor() {
    super(`unknown factory`);
  }
}

/** Error thrown when an address is not deployed by the expected factory. */
export class UnknownOfFactory extends Error {
  constructor(
    public readonly factory: Address,
    public readonly address: Address,
  ) {
    super(`address "${address}" is not from the ${factory} factory`);
  }
}
