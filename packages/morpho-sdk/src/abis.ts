import type { Abi } from 'viem';

/** Numeric permit kinds consumed by `TokenLib.pullToken`. */
export const BundlesPermitKind = {
  None: 0,
  ERC2612: 1,
  Permit2: 2,
} as const;

/** A numeric permit kind consumed by `TokenLib.pullToken`. */
export type BundlesPermitKind = (typeof BundlesPermitKind)[keyof typeof BundlesPermitKind];

/** ABI parameters for nonempty `TokenLib` token permit payloads. */
export const bundlesPermitParameters = {
  [BundlesPermitKind.ERC2612]: [
    { type: 'uint256', name: 'deadline' },
    { type: 'uint8', name: 'v' },
    { type: 'bytes32', name: 'r' },
    { type: 'bytes32', name: 's' },
  ],
  [BundlesPermitKind.Permit2]: [
    { type: 'uint256', name: 'nonce' },
    { type: 'uint256', name: 'deadline' },
    { type: 'bytes', name: 'signature' },
  ],
} as const;

export { marketParamsAbi as blueMarketParamsAbi } from '@morpho-org/blue-sdk';
export {
  adaptiveCurveIrmAbi as blueAdaptiveCurveIrmAbi,
  blueAbi,
  blueOracleAbi,
  erc2612Abi,
  erc3643Abi,
  erc3643IdentityRegistryAbi,
  erc5267Abi,
  metaMorphoAbi,
  metaMorphoFactoryAbi,
  midnightAdapterAbi,
  midnightAdapterFactoryAbi,
  midnightAdapterPriceRatifierV1Abi,
  midnightAdapterRateRatifierV1Abi,
  morphoMarketV1AdapterAbi,
  morphoMarketV1AdapterFactoryAbi,
  morphoMarketV1AdapterV2Abi,
  morphoMarketV1AdapterV2FactoryAbi,
  morphoVaultV1AdapterAbi,
  morphoVaultV1AdapterFactoryAbi,
  permissionedErc20WrapperAbi,
  permit2Abi,
  /** @deprecated Pre-liquidation support is deprecated and will be removed in the next major. */
  preLiquidationAbi as bluePreLiquidationAbi,
  /** @deprecated Pre-liquidation support is deprecated and will be removed in the next major. */
  preLiquidationFactoryAbi as bluePreLiquidationFactoryAbi,
  vaultV2Abi,
  vaultV2BluePublicAllocatorAbi,
  vaultV2FactoryAbi,
  whitelistControllerAggregatorV2Abi,
  wrappedBackedTokenAbi,
  wstEthAbi,
} from '@morpho-org/blue-sdk-viem';
export {
  blueBuyCallbackAbi as midnightBlueBuyCallbackAbi,
  blueBuyCallbackFactoryAbi as midnightBlueBuyCallbackFactoryAbi,
  blueFallbackRollingAbi as midnightBlueFallbackRollingAbi,
  ecrecoverAuthorizerAbi as midnightEcrecoverAuthorizerAbi,
  ecrecoverRatifierAbi as midnightEcrecoverRatifierAbi,
  midnightAbi,
  midnightBundlesV2Abi,
  midnightEventsAbi,
  priceRatifierV1Abi as midnightPriceRatifierV1Abi,
  rateRatifierV1Abi as midnightRateRatifierV1Abi,
  setterRatifierAbi as midnightSetterRatifierAbi,
} from '@morpho-org/midnight-sdk';

/** ABI for the VaultExitBundlesV1 periphery contract. */
export const vaultExitBundlesV1Abi = [
  {
    type: 'constructor',
    inputs: [{ name: '_blue', type: 'address', internalType: 'address' }],
    stateMutability: 'nonpayable',
  },
  { type: 'error', name: 'AdapterNotPartOfVault', inputs: [] },
  { type: 'error', name: 'AlreadyInitiated', inputs: [] },
  { type: 'error', name: 'ApproveReturnedFalse', inputs: [] },
  { type: 'error', name: 'DeadlinePassed', inputs: [] },
  { type: 'error', name: 'InvalidAdaptersLength', inputs: [] },
  { type: 'error', name: 'MorphoMismatch', inputs: [] },
  { type: 'error', name: 'NoCode', inputs: [] },
  { type: 'error', name: 'PctExceeded', inputs: [] },
  { type: 'error', name: 'SlippageExceeded', inputs: [] },
  { type: 'error', name: 'TransferReturnedFalse', inputs: [] },
  { type: 'error', name: 'UnauthorizedCallback', inputs: [] },
  {
    type: 'function',
    name: 'BLUE',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'initiator',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'onMorphoFlashLoan',
    inputs: [
      { name: 'exitAssets', type: 'uint256', internalType: 'uint256' },
      { name: 'data', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'onMorphoSupply',
    inputs: [
      { name: 'assets', type: 'uint256', internalType: 'uint256' },
      { name: 'data', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'vaultExitBundlesV1ForceWithdrawVaultV2',
    inputs: [
      { name: 'vault', type: 'address', internalType: 'address' },
      { name: 'adapter', type: 'address', internalType: 'address' },
      { name: 'exitAssets', type: 'uint256', internalType: 'uint256' },
      { name: 'minSharePriceE27', type: 'uint256', internalType: 'uint256' },
      {
        name: 'sharesPermit',
        type: 'tuple',
        internalType: 'struct Permit',
        components: [
          { name: 'value', type: 'uint256', internalType: 'uint256' },
          { name: 'nonce', type: 'uint256', internalType: 'uint256' },
          { name: 'deadline', type: 'uint256', internalType: 'uint256' },
          { name: 'v', type: 'uint8', internalType: 'uint8' },
          { name: 'r', type: 'bytes32', internalType: 'bytes32' },
          { name: 's', type: 'bytes32', internalType: 'bytes32' },
        ],
      },
      { name: 'referralFeePct', type: 'uint256', internalType: 'uint256' },
      {
        name: 'referralFeeRecipient',
        type: 'address',
        internalType: 'address',
      },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'vaultExitBundlesV1InKindRedemptionVaultV1',
    inputs: [
      { name: 'vault', type: 'address', internalType: 'address' },
      {
        name: 'marketParamsList',
        type: 'tuple[]',
        internalType: 'struct MarketParams[]',
        components: [
          { name: 'loanToken', type: 'address', internalType: 'address' },
          {
            name: 'collateralToken',
            type: 'address',
            internalType: 'address',
          },
          { name: 'oracle', type: 'address', internalType: 'address' },
          { name: 'irm', type: 'address', internalType: 'address' },
          { name: 'lltv', type: 'uint256', internalType: 'uint256' },
        ],
      },
      { name: 'exitAssets', type: 'uint256', internalType: 'uint256' },
      {
        name: 'sharesPermit',
        type: 'tuple',
        internalType: 'struct Permit',
        components: [
          { name: 'value', type: 'uint256', internalType: 'uint256' },
          { name: 'nonce', type: 'uint256', internalType: 'uint256' },
          { name: 'deadline', type: 'uint256', internalType: 'uint256' },
          { name: 'v', type: 'uint8', internalType: 'uint8' },
          { name: 'r', type: 'bytes32', internalType: 'bytes32' },
          { name: 's', type: 'bytes32', internalType: 'bytes32' },
        ],
      },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'vaultExitBundlesV1InKindRedemptionVaultV2',
    inputs: [
      { name: 'vault', type: 'address', internalType: 'address' },
      { name: 'adapter', type: 'address', internalType: 'address' },
      {
        name: 'marketParamsList',
        type: 'tuple[]',
        internalType: 'struct MarketParams[]',
        components: [
          { name: 'loanToken', type: 'address', internalType: 'address' },
          {
            name: 'collateralToken',
            type: 'address',
            internalType: 'address',
          },
          { name: 'oracle', type: 'address', internalType: 'address' },
          { name: 'irm', type: 'address', internalType: 'address' },
          { name: 'lltv', type: 'uint256', internalType: 'uint256' },
        ],
      },
      { name: 'exitAssets', type: 'uint256', internalType: 'uint256' },
      {
        name: 'sharesPermit',
        type: 'tuple',
        internalType: 'struct Permit',
        components: [
          { name: 'value', type: 'uint256', internalType: 'uint256' },
          { name: 'nonce', type: 'uint256', internalType: 'uint256' },
          { name: 'deadline', type: 'uint256', internalType: 'uint256' },
          { name: 'v', type: 'uint8', internalType: 'uint8' },
          { name: 'r', type: 'bytes32', internalType: 'bytes32' },
          { name: 's', type: 'bytes32', internalType: 'bytes32' },
        ],
      },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI for the VaultBundlesV1 entrypoints used by Vault V1 and Vault V2 actions.
 *
 * Sourced from `morpho-org/bundles` commit
 * `f27e7bcf744310303e24faa522b71d702e696686`.
 */
export const vaultBundlesV1Abi = [
  { type: 'error', name: 'AlreadyInitiated', inputs: [] },
  { type: 'error', name: 'DeadlinePassed', inputs: [] },
  { type: 'error', name: 'InconsistentAssets', inputs: [] },
  { type: 'error', name: 'NotExactlyOneZero', inputs: [] },
  { type: 'error', name: 'PctExceeded', inputs: [] },
  { type: 'error', name: 'SlippageExceeded', inputs: [] },
  {
    type: 'function',
    name: 'initiator',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'vaultBundlesV1Deposit',
    inputs: [
      { name: 'vault', type: 'address', internalType: 'address' },
      { name: 'assets', type: 'uint256', internalType: 'uint256' },
      {
        name: 'maxSharePriceE27',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'assetPermit',
        type: 'tuple',
        internalType: 'struct TokenPermit',
        components: [
          { name: 'kind', type: 'uint8', internalType: 'enum PermitKind' },
          { name: 'data', type: 'bytes', internalType: 'bytes' },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
        internalType: 'address',
      },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'payable',
  },
  {
    type: 'function',
    name: 'vaultBundlesV1Withdraw',
    inputs: [
      { name: 'vault', type: 'address', internalType: 'address' },
      { name: 'assets', type: 'uint256', internalType: 'uint256' },
      { name: 'shares', type: 'uint256', internalType: 'uint256' },
      {
        name: 'sharesPermit',
        type: 'tuple',
        internalType: 'struct Permit',
        components: [
          { name: 'value', type: 'uint256', internalType: 'uint256' },
          { name: 'nonce', type: 'uint256', internalType: 'uint256' },
          { name: 'deadline', type: 'uint256', internalType: 'uint256' },
          { name: 'v', type: 'uint8', internalType: 'uint8' },
          { name: 'r', type: 'bytes32', internalType: 'bytes32' },
          { name: 's', type: 'bytes32', internalType: 'bytes32' },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
        internalType: 'address',
      },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'vaultBundlesV1Migrate',
    inputs: [
      { name: 'sourceVault', type: 'address', internalType: 'address' },
      { name: 'destVault', type: 'address', internalType: 'address' },
      {
        name: 'assetsWithdrawn',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'sharesRedeemed',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'destMaxSharePriceE27',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'sharesPermit',
        type: 'tuple',
        internalType: 'struct Permit',
        components: [
          { name: 'value', type: 'uint256', internalType: 'uint256' },
          { name: 'nonce', type: 'uint256', internalType: 'uint256' },
          { name: 'deadline', type: 'uint256', internalType: 'uint256' },
          { name: 'v', type: 'uint8', internalType: 'uint8' },
          { name: 'r', type: 'bytes32', internalType: 'bytes32' },
          { name: 's', type: 'bytes32', internalType: 'bytes32' },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
        internalType: 'address',
      },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the five BlueBundlesV1 entrypoints used by high-level Morpho Blue writes.
 *
 * Source: `morpho-org/bundles` commit `dceb05da1c730424e6b36caf445dff808a2d5007`,
 * `src/blue/interfaces/IBlueBundlesV1.sol`, with `Signature` pinned by that commit's
 * `morpho-blue` submodule at `1478e9cfe1b4d514f80682b3b60e4e12ff3ee45a` (`v` is `uint8`).
 *
 * @see https://github.com/morpho-org/bundles/blob/dceb05da1c730424e6b36caf445dff808a2d5007/src/blue/interfaces/IBlueBundlesV1.sol
 * @example
 * ```ts
 * import { blueBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
 *
 * console.log(blueBundlesV1Abi.length);
 * ```
 */
export const blueBundlesV1Abi = [
  {
    type: 'function',
    name: 'blueBundlesV1SupplyCollateralAndBorrow',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        components: [
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
          },
          {
            name: 'irm',
            type: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'collateralAssets',
        type: 'uint256',
      },
      {
        name: 'borrowAssets',
        type: 'uint256',
      },
      {
        name: 'maxLtv',
        type: 'uint256',
      },
      {
        name: 'collateralPermit',
        type: 'tuple',
        components: [
          {
            name: 'kind',
            type: 'uint8',
          },
          {
            name: 'data',
            type: 'bytes',
          },
        ],
      },
      {
        name: 'signedAuthorization',
        type: 'tuple',
        components: [
          {
            name: 'signature',
            type: 'tuple',
            components: [
              {
                name: 'v',
                type: 'uint8',
              },
              {
                name: 'r',
                type: 'bytes32',
              },
              {
                name: 's',
                type: 'bytes32',
              },
            ],
          },
          {
            name: 'nonce',
            type: 'uint256',
          },
          {
            name: 'deadline',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'reallocations',
        type: 'tuple[]',
        components: [
          {
            name: 'vault',
            type: 'address',
          },
          {
            name: 'adapter',
            type: 'address',
          },
          {
            name: 'marketParams',
            type: 'tuple',
            components: [
              {
                name: 'loanToken',
                type: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
              },
              {
                name: 'irm',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'fromIdle',
            type: 'bool',
          },
          {
            name: 'sourceAdapter',
            type: 'address',
          },
          {
            name: 'sourceMarketParams',
            type: 'tuple',
            components: [
              {
                name: 'loanToken',
                type: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
              },
              {
                name: 'irm',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'assets',
            type: 'uint128',
          },
          {
            name: 'penalty',
            type: 'uint64',
          },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'blueBundlesV1RepayAndWithdrawCollateral',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        components: [
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
          },
          {
            name: 'irm',
            type: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'repayAssets',
        type: 'uint256',
      },
      {
        name: 'repayShares',
        type: 'uint256',
      },
      {
        name: 'maxRepayAssets',
        type: 'uint256',
      },
      {
        name: 'collateralAssets',
        type: 'uint256',
      },
      {
        name: 'maxLtv',
        type: 'uint256',
      },
      {
        name: 'loanTokenPermit',
        type: 'tuple',
        components: [
          {
            name: 'kind',
            type: 'uint8',
          },
          {
            name: 'data',
            type: 'bytes',
          },
        ],
      },
      {
        name: 'signedAuthorization',
        type: 'tuple',
        components: [
          {
            name: 'signature',
            type: 'tuple',
            components: [
              {
                name: 'v',
                type: 'uint8',
              },
              {
                name: 'r',
                type: 'bytes32',
              },
              {
                name: 's',
                type: 'bytes32',
              },
            ],
          },
          {
            name: 'nonce',
            type: 'uint256',
          },
          {
            name: 'deadline',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'blueBundlesV1Supply',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        components: [
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
          },
          {
            name: 'irm',
            type: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'assets',
        type: 'uint256',
      },
      {
        name: 'loanTokenPermit',
        type: 'tuple',
        components: [
          {
            name: 'kind',
            type: 'uint8',
          },
          {
            name: 'data',
            type: 'bytes',
          },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'blueBundlesV1Withdraw',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        components: [
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
          },
          {
            name: 'irm',
            type: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'withdrawAssets',
        type: 'uint256',
      },
      {
        name: 'withdrawShares',
        type: 'uint256',
      },
      {
        name: 'signedAuthorization',
        type: 'tuple',
        components: [
          {
            name: 'signature',
            type: 'tuple',
            components: [
              {
                name: 'v',
                type: 'uint8',
              },
              {
                name: 'r',
                type: 'bytes32',
              },
              {
                name: 's',
                type: 'bytes32',
              },
            ],
          },
          {
            name: 'nonce',
            type: 'uint256',
          },
          {
            name: 'deadline',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'reallocations',
        type: 'tuple[]',
        components: [
          {
            name: 'vault',
            type: 'address',
          },
          {
            name: 'adapter',
            type: 'address',
          },
          {
            name: 'marketParams',
            type: 'tuple',
            components: [
              {
                name: 'loanToken',
                type: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
              },
              {
                name: 'irm',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'fromIdle',
            type: 'bool',
          },
          {
            name: 'sourceAdapter',
            type: 'address',
          },
          {
            name: 'sourceMarketParams',
            type: 'tuple',
            components: [
              {
                name: 'loanToken',
                type: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
              },
              {
                name: 'irm',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'assets',
            type: 'uint128',
          },
          {
            name: 'penalty',
            type: 'uint64',
          },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'blueBundlesV1MigrateBorrowPosition',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'sourceMarketParams',
        type: 'tuple',
        components: [
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
          },
          {
            name: 'irm',
            type: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'destMarketParams',
        type: 'tuple',
        components: [
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
          },
          {
            name: 'irm',
            type: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'maxLtv',
        type: 'uint256',
      },
      {
        name: 'signedAuthorization',
        type: 'tuple',
        components: [
          {
            name: 'signature',
            type: 'tuple',
            components: [
              {
                name: 'v',
                type: 'uint8',
              },
              {
                name: 'r',
                type: 'bytes32',
              },
              {
                name: 's',
                type: 'bytes32',
              },
            ],
          },
          {
            name: 'nonce',
            type: 'uint256',
          },
          {
            name: 'deadline',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'reallocations',
        type: 'tuple[]',
        components: [
          {
            name: 'vault',
            type: 'address',
          },
          {
            name: 'adapter',
            type: 'address',
          },
          {
            name: 'marketParams',
            type: 'tuple',
            components: [
              {
                name: 'loanToken',
                type: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
              },
              {
                name: 'irm',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'fromIdle',
            type: 'bool',
          },
          {
            name: 'sourceAdapter',
            type: 'address',
          },
          {
            name: 'sourceMarketParams',
            type: 'tuple',
            components: [
              {
                name: 'loanToken',
                type: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
              },
              {
                name: 'irm',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'assets',
            type: 'uint128',
          },
          {
            name: 'penalty',
            type: 'uint64',
          },
        ],
      },
      {
        name: 'referralFeePct',
        type: 'uint256',
      },
      {
        name: 'referralFeeRecipient',
        type: 'address',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
  },
] as const satisfies Abi;

/**
 * Pinned ABI for the ZeroExLeverageBundlesV1 periphery contract: Morpho Blue lever, delever and close in one
 * transaction, swapping through 0x AllowanceHolder.
 *
 * Generated with `forge inspect` from `morpho-org/bundles` commit `9fc07a30ec2b490dcde8e2289e4e11351bba9f82`,
 * `src/leverage/ZeroExLeverageBundlesV1.sol`: its constructor, getters, Morpho callbacks, three entry points,
 * `PublicAllocations` struct and custom errors, including those raised by `TokenLib`.
 * The ABI retains the published parameter names for compatibility with consumers
 * that look up decoded arguments by name rather than position.
 *
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol
 * @example
 * ```ts
 * import { zeroExLeverageBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
 *
 * console.log(zeroExLeverageBundlesV1Abi.length);
 * ```
 */
export const zeroExLeverageBundlesV1Abi = [
  {
    type: 'constructor',
    inputs: [
      {
        name: '_blue',
        type: 'address',
        internalType: 'address',
      },
      {
        name: '_publicAllocator',
        type: 'address',
        internalType: 'address',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'error',
    name: 'ApproveReturnedFalse',
    inputs: [],
  },
  {
    type: 'error',
    name: 'DeadlinePassed',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ExcessiveInput',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentBorrowInput',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentPenaltyAssets',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentTokens',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InsufficientOutput',
    inputs: [],
  },
  {
    type: 'error',
    name: 'LtvExceeded',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NoCode',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Reentrancy',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TransferFromReturnedFalse',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TransferReturnedFalse',
    inputs: [],
  },
  {
    type: 'error',
    name: 'UnauthorizedCallback',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ZeroMinCollateralToBuy',
    inputs: [],
  },
  {
    type: 'function',
    name: 'ALLOWANCE_HOLDER',
    inputs: [],
    outputs: [
      {
        name: '',
        type: 'address',
        internalType: 'address',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'BLUE',
    inputs: [],
    outputs: [
      {
        name: '',
        type: 'address',
        internalType: 'address',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'PUBLIC_ALLOCATOR',
    inputs: [],
    outputs: [
      {
        name: '',
        type: 'address',
        internalType: 'address',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'onMorphoFlashLoan',
    inputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'flashLoanData',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'onMorphoRepay',
    inputs: [
      {
        name: 'assets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'repayData',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'onMorphoSupplyCollateral',
    inputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'leverData',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'zeroExLeverageBundlesV1Close',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        internalType: 'struct MarketParams',
        components: [
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'irm',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'maxCollateralIn',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minLoanOut',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'swapData',
        type: 'bytes',
        internalType: 'bytes',
      },
      {
        name: 'deadline',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'zeroExLeverageBundlesV1Delever',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        internalType: 'struct MarketParams',
        components: [
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'irm',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'maxCollateralToSell',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minRepayAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'swapData',
        type: 'bytes',
        internalType: 'bytes',
      },
      {
        name: 'maxLtv',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'deadline',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'zeroExLeverageBundlesV1Lever',
    inputs: [
      {
        name: 'marketParams',
        type: 'tuple',
        internalType: 'struct MarketParams',
        components: [
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'oracle',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'irm',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'lltv',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'collateralAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'loanAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minCollateralToBuy',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'maxBorrowAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'swapData',
        type: 'bytes',
        internalType: 'bytes',
      },
      {
        name: 'maxLtv',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'reallocations',
        type: 'tuple[]',
        internalType: 'struct PublicAllocations[]',
        components: [
          {
            name: 'vault',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'adapter',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'marketParams',
            type: 'tuple',
            internalType: 'struct MarketParams',
            components: [
              {
                name: 'loanToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'irm',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
            ],
          },
          {
            name: 'fromIdle',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'sourceAdapter',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'sourceMarketParams',
            type: 'tuple',
            internalType: 'struct MarketParams',
            components: [
              {
                name: 'loanToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'collateralToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'irm',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
            ],
          },
          {
            name: 'assets',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'penalty',
            type: 'uint64',
            internalType: 'uint64',
          },
        ],
      },
      {
        name: 'penaltyAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'deadline',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'wrappedNative',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'payable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragment for 0x AllowanceHolder `exec`, the call a 0x allowance-holder quote's `transaction.data` encodes.
 *
 * Source: `0xProject/0x-settler` commit `f7340e6237146b2dfd40a40b3efeea527e4eb689`,
 * `src/allowanceholder/IAllowanceHolder.sol`.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/allowanceholder/IAllowanceHolder.sol
 * @example
 * ```ts
 * import { zeroExAllowanceHolderAbi } from "@morpho-org/morpho-sdk/abis";
 * import { decodeFunctionData, encodeFunctionData, zeroAddress } from "viem";
 *
 * // A 0x allowance-holder quote's `transaction.data` has this shape.
 * const data = encodeFunctionData({
 *   abi: zeroExAllowanceHolderAbi,
 *   functionName: "exec",
 *   args: [zeroAddress, zeroAddress, 1n, zeroAddress, "0x"],
 * });
 * const { args } = decodeFunctionData({ abi: zeroExAllowanceHolderAbi, data });
 * // args: [operator, token, amount, target, data], here [zeroAddress, zeroAddress, 1n, zeroAddress, "0x"]
 * ```
 */
export const zeroExAllowanceHolderAbi = [
  {
    type: 'function',
    name: 'exec',
    inputs: [
      { name: 'operator', type: 'address', internalType: 'address' },
      { name: 'token', type: 'address', internalType: 'address' },
      { name: 'amount', type: 'uint256', internalType: 'uint256' },
      { name: 'target', type: 'address', internalType: 'address payable' },
      { name: 'data', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [{ name: 'result', type: 'bytes', internalType: 'bytes' }],
    stateMutability: 'payable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragment for the taker-submitted 0x Settler `execute`, the call AllowanceHolder forwards to Settler.
 *
 * Source: `0xProject/0x-settler` commit `f7340e6237146b2dfd40a40b3efeea527e4eb689`,
 * `src/interfaces/ISettlerTakerSubmitted.sol` and the `AllowedSlippage` struct of `src/interfaces/ISettlerBase.sol`.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/interfaces/ISettlerTakerSubmitted.sol
 * @example
 * ```ts
 * import { zeroExSettlerAbi } from "@morpho-org/morpho-sdk/abis";
 * import { decodeFunctionData, encodeFunctionData, zeroAddress, zeroHash } from "viem";
 *
 * // The `data` argument of AllowanceHolder `exec` carries a Settler call of this shape.
 * const settlerCalldata = encodeFunctionData({
 *   abi: zeroExSettlerAbi,
 *   functionName: "execute",
 *   args: [{ recipient: zeroAddress, buyToken: zeroAddress, minAmountOut: 1n }, [], zeroHash],
 * });
 * const { args } = decodeFunctionData({ abi: zeroExSettlerAbi, data: settlerCalldata });
 * // args[0]: { recipient, buyToken, minAmountOut }, here minAmountOut === 1n
 * ```
 */
export const zeroExSettlerAbi = [
  {
    type: 'function',
    name: 'execute',
    inputs: [
      {
        name: 'slippage',
        type: 'tuple',
        internalType: 'struct ISettlerBase.AllowedSlippage',
        components: [
          {
            name: 'recipient',
            type: 'address',
            internalType: 'address payable',
          },
          {
            name: 'buyToken',
            type: 'address',
            internalType: 'contract IERC20',
          },
          { name: 'minAmountOut', type: 'uint256', internalType: 'uint256' },
        ],
      },
      { name: 'actions', type: 'bytes[]', internalType: 'bytes[]' },
      { name: '', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'payable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragment for the 0x Settler revert when a swap receives less than its minimum output.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/core/SettlerErrors.sol#L40-L49
 */
export const zeroExSettlerErrorsAbi = [
  {
    type: 'error',
    name: 'TooMuchSlippage',
    inputs: [
      { name: 'token', type: 'address', internalType: 'contract IERC20' },
      { name: 'expected', type: 'uint256', internalType: 'uint256' },
      { name: 'actual', type: 'uint256', internalType: 'uint256' },
    ],
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragments for the 0x Settler entry points ZeroExLeverageBundlesV1 cannot use: `executeWithPermit` and
 * `executeMetaTxn`. Calldata that decodes as one of them is a decoded inconsistency, which `validateZeroExQuote`
 * refuses, not an undecodable layer.
 *
 * Source: `0xProject/0x-settler` commit `f7340e6237146b2dfd40a40b3efeea527e4eb689`,
 * `src/interfaces/ISettlerTakerSubmitted.sol` (`executeWithPermit`, implemented at `src/Settler.sol:134`) and
 * `src/interfaces/ISettlerMetaTxn.sol` (`executeMetaTxn`, implemented at `src/SettlerMetaTxn.sol:155`).
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/interfaces/ISettlerMetaTxn.sol
 * @example
 * ```ts
 * import { zeroExSettlerOtherEntryPointsAbi } from "@morpho-org/morpho-sdk/abis";
 * import { decodeFunctionData, encodeFunctionData, zeroAddress, zeroHash } from "viem";
 *
 * const settlerCalldata = encodeFunctionData({
 *   abi: zeroExSettlerOtherEntryPointsAbi,
 *   functionName: "executeWithPermit",
 *   args: [{ recipient: zeroAddress, buyToken: zeroAddress, minAmountOut: 1n }, [], zeroHash, "0x"],
 * });
 * const { functionName } = decodeFunctionData({ abi: zeroExSettlerOtherEntryPointsAbi, data: settlerCalldata });
 * // "executeWithPermit"; calldata for the other entry point decodes as "executeMetaTxn"
 * ```
 */
export const zeroExSettlerOtherEntryPointsAbi = [
  {
    type: 'function',
    name: 'executeWithPermit',
    inputs: [
      {
        name: 'slippage',
        type: 'tuple',
        internalType: 'struct ISettlerBase.AllowedSlippage',
        components: [
          {
            name: 'recipient',
            type: 'address',
            internalType: 'address payable',
          },
          {
            name: 'buyToken',
            type: 'address',
            internalType: 'contract IERC20',
          },
          { name: 'minAmountOut', type: 'uint256', internalType: 'uint256' },
        ],
      },
      { name: 'actions', type: 'bytes[]', internalType: 'bytes[]' },
      { name: '', type: 'bytes32', internalType: 'bytes32' },
      { name: 'permitData', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'payable',
  },
  {
    type: 'function',
    name: 'executeMetaTxn',
    inputs: [
      {
        name: 'slippage',
        type: 'tuple',
        internalType: 'struct ISettlerBase.AllowedSlippage',
        components: [
          {
            name: 'recipient',
            type: 'address',
            internalType: 'address payable',
          },
          {
            name: 'buyToken',
            type: 'address',
            internalType: 'contract IERC20',
          },
          { name: 'minAmountOut', type: 'uint256', internalType: 'uint256' },
        ],
      },
      { name: 'actions', type: 'bytes[]', internalType: 'bytes[]' },
      { name: '', type: 'bytes32', internalType: 'bytes32' },
      { name: 'msgSender', type: 'address', internalType: 'address' },
      { name: 'sig', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'nonpayable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragment for the 0x Settler `SELECT` action, which runs the first of several candidate action lists that
 * delivers enough. `validateZeroExQuote` decodes it to refuse an RFQ fill in any of its candidates.
 *
 * Source: `0xProject/0x-settler` commit `243fb921232caedc27eb84f1f5820e84618dcd8b`, `src/ISettlerActions.sol:274`.
 *
 * @see https://github.com/0xProject/0x-settler/blob/243fb921232caedc27eb84f1f5820e84618dcd8b/src/ISettlerActions.sol#L274
 * @example
 * ```ts
 * import { zeroExSettlerSelectAbi } from "@morpho-org/morpho-sdk/abis";
 * import { decodeFunctionData, encodeFunctionData, zeroAddress } from "viem";
 *
 * const action = encodeFunctionData({
 *   abi: zeroExSettlerSelectAbi,
 *   functionName: "SELECT",
 *   args: [500_000n, zeroAddress, [1n], [["0x"]]],
 * });
 * const [, , , candidates] = decodeFunctionData({ abi: zeroExSettlerSelectAbi, data: action }).args;
 * // action starts with "0x42032aef"; candidates is [["0x"]]
 * ```
 */
export const zeroExSettlerSelectAbi = [
  {
    type: 'function',
    name: 'SELECT',
    inputs: [
      { name: 'trialGasLimit', type: 'uint256', internalType: 'uint256' },
      { name: 'token', type: 'address', internalType: 'address' },
      { name: 'targets', type: 'uint256[]', internalType: 'uint256[]' },
      { name: 'candidates', type: 'bytes[][]', internalType: 'bytes[][]' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragments for the 0x Settler `BASIC` and `BASIC_PUSH` actions, opaque calls to a venue.
 * `validateZeroExQuote` decodes them to scan the inner call's data for a word that looks like a short deadline.
 *
 * Source: `0xProject/0x-settler` commit `243fb921232caedc27eb84f1f5820e84618dcd8b`, `src/ISettlerActions.sol:240`
 * and `:244`.
 *
 * @see https://github.com/0xProject/0x-settler/blob/243fb921232caedc27eb84f1f5820e84618dcd8b/src/ISettlerActions.sol#L240
 * @example
 * ```ts
 * import { zeroExSettlerBasicAbi } from "@morpho-org/morpho-sdk/abis";
 * import { decodeFunctionData, encodeFunctionData, zeroAddress } from "viem";
 *
 * const action = encodeFunctionData({
 *   abi: zeroExSettlerBasicAbi,
 *   functionName: "BASIC",
 *   args: [zeroAddress, 10_000n, zeroAddress, 4n, "0x"],
 * });
 * const [, , , , data] = decodeFunctionData({ abi: zeroExSettlerBasicAbi, data: action }).args;
 * // action starts with "0x38c9c147"; data is "0x"
 * ```
 */
export const zeroExSettlerBasicAbi = [
  {
    type: 'function',
    name: 'BASIC',
    inputs: [
      { name: 'sellToken', type: 'address', internalType: 'address' },
      { name: 'ppm', type: 'uint256', internalType: 'uint256' },
      { name: 'pool', type: 'address', internalType: 'address' },
      { name: 'offset', type: 'uint256', internalType: 'uint256' },
      { name: 'data', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'BASIC_PUSH',
    inputs: [
      { name: 'sellToken', type: 'address', internalType: 'address' },
      { name: 'ppm', type: 'uint256', internalType: 'uint256' },
      { name: 'pool', type: 'address', internalType: 'address' },
      { name: 'offset', type: 'uint256', internalType: 'uint256' },
      { name: 'data', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const satisfies Abi;

/**
 * Pinned ABI fragment for the 0x Settler deployer and registry: `ownerOf(feature)` returns the current Settler and
 * reverts while the feature is paused, `prev(feature)` returns the Settler 0x API may still target during a rotation.
 *
 * Source: `0xProject/0x-settler` commit `f7340e6237146b2dfd40a40b3efeea527e4eb689`, `src/deployer/IDeployer.sol`,
 * where `Feature` is a `uint128` user-defined value type.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/deployer/IDeployer.sol
 * @example
 * ```ts
 * import { zeroExSettlerRegistryAbi } from "@morpho-org/morpho-sdk/abis";
 * import { ZERO_EX_SETTLER_REGISTRY_ADDRESS, ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE } from "@morpho-org/morpho-sdk/addresses";
 * import { createPublicClient, http } from "viem";
 * import { readContract } from "viem/actions";
 * import { mainnet } from "viem/chains";
 *
 * const client = createPublicClient({ chain: mainnet, transport: http() }); // use your own RPC URL
 *
 * const settler = await readContract(client, {
 *   address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
 *   abi: zeroExSettlerRegistryAbi,
 *   functionName: "ownerOf",
 *   args: [ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE],
 * });
 * ```
 */
export const zeroExSettlerRegistryAbi = [
  {
    type: 'function',
    name: 'ownerOf',
    inputs: [{ name: 'tokenId', type: 'uint256', internalType: 'uint256' }],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'prev',
    inputs: [{ name: '', type: 'uint128', internalType: 'Feature' }],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
] as const satisfies Abi;

/**
 * Pinned ABI for the MidnightAdapterBundlesV1 periphery contract: Midnight market orders that a Vault V2
 * allocator takes for the vault through its MidnightAdapter, buying or selling with a units or an assets target.
 *
 * Generated with `forge build` from `morpho-org/bundles` commit `a1f71b7baef4aeb1213db30a4d40e22299f4ff09`,
 * the build deployed on every Midnight chain, `src/midnight-adapter/MidnightAdapterBundlesV1.sol`: its constructor,
 * `MIDNIGHT` and `LOG` getters, five entry points, event and custom errors, including those raised by Midnight's
 * libraries. The builders cover the four market orders, not `midnightAdapterBundlesV1CancelAndMake`. The bundle calls `take`
 * on MidnightAdapter, which returns `(buyerAssets, sellerAssets)` since morpho-org/vault-v2#1430. Adapters
 * whose `take` returns nothing, such as those built before that pull request, are not supported.
 *
 * @see https://github.com/morpho-org/bundles/blob/a1f71b7baef4aeb1213db30a4d40e22299f4ff09/src/midnight-adapter/MidnightAdapterBundlesV1.sol
 * @example
 * ```ts
 * import { midnightAdapterBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
 *
 * console.log(midnightAdapterBundlesV1Abi.length);
 * ```
 */
export const midnightAdapterBundlesV1Abi = [
  {
    type: 'constructor',
    inputs: [
      {
        name: '_midnight',
        type: 'address',
      },
      {
        name: '_log',
        type: 'address',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'LOG',
    inputs: [],
    outputs: [
      {
        name: '',
        type: 'address',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'MIDNIGHT',
    inputs: [],
    outputs: [
      {
        name: '',
        type: 'address',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'midnightAdapterBundlesV1BuyWithAssetsTarget',
    inputs: [
      {
        name: 'adapter',
        type: 'address',
      },
      {
        name: 'market',
        type: 'tuple',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            components: [
              {
                name: 'token',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
          },
        ],
      },
      {
        name: 'targetBuyerAssets',
        type: 'uint256',
      },
      {
        name: 'maxUnfilledBuyerAssets',
        type: 'uint256',
      },
      {
        name: 'maxBuyerPrice',
        type: 'uint256',
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            components: [
              {
                name: 'market',
                type: 'tuple',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'takerCallbackData',
        type: 'bytes[]',
      },
      {
        name: 'maxContinuousFee',
        type: 'uint256',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'midnightAdapterBundlesV1BuyWithUnitsTarget',
    inputs: [
      {
        name: 'adapter',
        type: 'address',
      },
      {
        name: 'market',
        type: 'tuple',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            components: [
              {
                name: 'token',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
          },
        ],
      },
      {
        name: 'targetUnits',
        type: 'uint256',
      },
      {
        name: 'maxUnfilledUnits',
        type: 'uint256',
      },
      {
        name: 'maxBuyerPrice',
        type: 'uint256',
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            components: [
              {
                name: 'market',
                type: 'tuple',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'takerCallbackData',
        type: 'bytes[]',
      },
      {
        name: 'maxContinuousFee',
        type: 'uint256',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'midnightAdapterBundlesV1CancelAndMake',
    inputs: [
      {
        name: 'adapter',
        type: 'address',
      },
      {
        name: 'subRatifier',
        type: 'address',
      },
      {
        name: 'newRoot',
        type: 'bytes32',
      },
      {
        name: 'groupsToCancel',
        type: 'tuple[]',
        components: [
          {
            name: 'group',
            type: 'bytes32',
          },
          {
            name: 'maxConsumed',
            type: 'uint128',
          },
        ],
      },
      {
        name: 'payload',
        type: 'bytes',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'midnightAdapterBundlesV1SellWithAssetsTarget',
    inputs: [
      {
        name: 'adapter',
        type: 'address',
      },
      {
        name: 'market',
        type: 'tuple',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            components: [
              {
                name: 'token',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
          },
        ],
      },
      {
        name: 'targetSellerAssets',
        type: 'uint256',
      },
      {
        name: 'maxUnfilledSellerAssets',
        type: 'uint256',
      },
      {
        name: 'minSellerPrice',
        type: 'uint256',
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            components: [
              {
                name: 'market',
                type: 'tuple',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'midnightAdapterBundlesV1SellWithUnitsTarget',
    inputs: [
      {
        name: 'adapter',
        type: 'address',
      },
      {
        name: 'market',
        type: 'tuple',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            components: [
              {
                name: 'token',
                type: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
          },
        ],
      },
      {
        name: 'targetUnits',
        type: 'uint256',
      },
      {
        name: 'maxUnfilledUnits',
        type: 'uint256',
      },
      {
        name: 'minSellerPrice',
        type: 'uint256',
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            components: [
              {
                name: 'market',
                type: 'tuple',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
          },
        ],
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'MarketOrder',
    inputs: [
      {
        name: 'adapter',
        type: 'address',
        indexed: true,
      },
      {
        name: 'allocator',
        type: 'address',
        indexed: true,
      },
    ],
    anonymous: false,
  },
  {
    type: 'error',
    name: 'BuyerPriceTooHigh',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ConsumedAboveMax',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ContinuousFeeAboveMax',
    inputs: [],
  },
  {
    type: 'error',
    name: 'DeadlinePassed',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentLength',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentMarket',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentMidnight',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentSide',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidRatifierResponse',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OutOfOffers',
    inputs: [],
  },
  {
    type: 'error',
    name: 'PriceGreaterThanOne',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SellerPriceTooLow',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TickOutOfRange',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Unauthorized',
    inputs: [],
  },
] as const satisfies Abi;
