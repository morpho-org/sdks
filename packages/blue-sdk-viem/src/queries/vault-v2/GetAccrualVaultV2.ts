/** @internal Deployless `GetAccrualVaultV2` query ABI. */
export const abi = [
  {
    inputs: [
      {
        internalType: 'address',
        name: 'factory',
        type: 'address',
      },
      {
        internalType: 'address',
        name: 'vault',
        type: 'address',
      },
    ],
    name: 'UnknownOfFactory',
    type: 'error',
  },
  {
    inputs: [
      {
        internalType: 'address',
        name: 'adapter',
        type: 'address',
      },
    ],
    name: 'UnsupportedVaultV2Adapter',
    type: 'error',
  },
  {
    inputs: [
      {
        internalType: 'contract IVaultV2',
        name: 'vault',
        type: 'address',
      },
      {
        internalType: 'contract IVaultV2Factory',
        name: 'vaultV2Factory',
        type: 'address',
      },
      {
        internalType: 'contract IMorphoVaultV1AdapterFactory',
        name: 'morphoVaultV1AdapterFactory',
        type: 'address',
      },
      {
        internalType: 'contract IMorphoMarketV1AdapterFactory',
        name: 'morphoMarketV1AdapterFactory',
        type: 'address',
      },
      {
        internalType: 'contract IMorphoMarketV1AdapterV2Factory',
        name: 'morphoMarketV1AdapterV2Factory',
        type: 'address',
      },
      {
        internalType: 'contract IMidnightAdapterFactory',
        name: 'midnightAdapterFactory',
        type: 'address',
      },
      {
        internalType: 'contract IMorpho',
        name: 'morpho',
        type: 'address',
      },
      {
        internalType: 'contract IAdaptiveCurveIrm',
        name: 'adaptiveCurveIrm',
        type: 'address',
      },
    ],
    name: 'query',
    outputs: [
      {
        components: [
          {
            components: [
              {
                internalType: 'address',
                name: 'asset',
                type: 'address',
              },
              {
                internalType: 'string',
                name: 'symbol',
                type: 'string',
              },
              {
                internalType: 'string',
                name: 'name',
                type: 'string',
              },
              {
                internalType: 'uint256',
                name: 'decimals',
                type: 'uint256',
              },
            ],
            internalType: 'struct Token',
            name: 'token',
            type: 'tuple',
          },
          {
            internalType: 'address',
            name: 'asset',
            type: 'address',
          },
          {
            internalType: 'uint128',
            name: '_totalAssets',
            type: 'uint128',
          },
          {
            internalType: 'uint256',
            name: 'totalSupply',
            type: 'uint256',
          },
          {
            internalType: 'uint256',
            name: 'virtualShares',
            type: 'uint256',
          },
          {
            internalType: 'uint64',
            name: 'maxRate',
            type: 'uint64',
          },
          {
            internalType: 'uint64',
            name: 'lastUpdate',
            type: 'uint64',
          },
          {
            internalType: 'address',
            name: 'liquidityAdapter',
            type: 'address',
          },
          {
            internalType: 'bytes',
            name: 'liquidityData',
            type: 'bytes',
          },
          {
            internalType: 'bool',
            name: 'isLiquidityAdapterKnown',
            type: 'bool',
          },
          {
            components: [
              {
                internalType: 'bytes32',
                name: 'id',
                type: 'bytes32',
              },
              {
                internalType: 'uint256',
                name: 'absoluteCap',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'relativeCap',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'allocation',
                type: 'uint256',
              },
            ],
            internalType: 'struct VaultV2Allocation[]',
            name: 'liquidityAllocations',
            type: 'tuple[]',
          },
          {
            internalType: 'uint96',
            name: 'performanceFee',
            type: 'uint96',
          },
          {
            internalType: 'uint96',
            name: 'managementFee',
            type: 'uint96',
          },
          {
            internalType: 'address',
            name: 'performanceFeeRecipient',
            type: 'address',
          },
          {
            internalType: 'address',
            name: 'managementFeeRecipient',
            type: 'address',
          },
          {
            internalType: 'bool',
            name: 'performanceFeeRecipientCanReceiveShares',
            type: 'bool',
          },
          {
            internalType: 'bool',
            name: 'managementFeeRecipientCanReceiveShares',
            type: 'bool',
          },
          {
            internalType: 'uint256',
            name: 'assetBalance',
            type: 'uint256',
          },
          {
            internalType: 'bool',
            name: 'hasLiquidityAdapter',
            type: 'bool',
          },
          {
            components: [
              {
                internalType: 'address',
                name: 'adapter',
                type: 'address',
              },
              {
                internalType: 'uint8',
                name: 'adapterType',
                type: 'uint8',
              },
              {
                internalType: 'address',
                name: 'parentVault',
                type: 'address',
              },
              {
                internalType: 'address',
                name: 'skimRecipient',
                type: 'address',
              },
              {
                internalType: 'uint256',
                name: 'forceDeallocatePenalty',
                type: 'uint256',
              },
              {
                internalType: 'address',
                name: 'morphoVaultV1',
                type: 'address',
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: 'address',
                        name: 'asset',
                        type: 'address',
                      },
                      {
                        internalType: 'string',
                        name: 'symbol',
                        type: 'string',
                      },
                      {
                        internalType: 'string',
                        name: 'name',
                        type: 'string',
                      },
                      {
                        internalType: 'uint256',
                        name: 'decimals',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'decimalsOffset',
                        type: 'uint256',
                      },
                      {
                        components: [
                          {
                            internalType: 'bytes1',
                            name: 'fields',
                            type: 'bytes1',
                          },
                          {
                            internalType: 'string',
                            name: 'name',
                            type: 'string',
                          },
                          {
                            internalType: 'string',
                            name: 'version',
                            type: 'string',
                          },
                          {
                            internalType: 'uint256',
                            name: 'chainId',
                            type: 'uint256',
                          },
                          {
                            internalType: 'address',
                            name: 'verifyingContract',
                            type: 'address',
                          },
                          {
                            internalType: 'bytes32',
                            name: 'salt',
                            type: 'bytes32',
                          },
                          {
                            internalType: 'uint256[]',
                            name: 'extensions',
                            type: 'uint256[]',
                          },
                        ],
                        internalType: 'struct Eip5267Domain',
                        name: 'eip5267Domain',
                        type: 'tuple',
                      },
                    ],
                    internalType: 'struct VaultV1Config',
                    name: 'config',
                    type: 'tuple',
                  },
                  {
                    internalType: 'address',
                    name: 'owner',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'curator',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'guardian',
                    type: 'address',
                  },
                  {
                    internalType: 'uint256',
                    name: 'timelock',
                    type: 'uint256',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint192',
                        name: 'value',
                        type: 'uint192',
                      },
                      {
                        internalType: 'uint64',
                        name: 'validAt',
                        type: 'uint64',
                      },
                    ],
                    internalType: 'struct PendingUint192',
                    name: 'pendingTimelock',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        internalType: 'address',
                        name: 'value',
                        type: 'address',
                      },
                      {
                        internalType: 'uint64',
                        name: 'validAt',
                        type: 'uint64',
                      },
                    ],
                    internalType: 'struct PendingAddress',
                    name: 'pendingGuardian',
                    type: 'tuple',
                  },
                  {
                    internalType: 'address',
                    name: 'pendingOwner',
                    type: 'address',
                  },
                  {
                    internalType: 'uint256',
                    name: 'fee',
                    type: 'uint256',
                  },
                  {
                    internalType: 'address',
                    name: 'feeRecipient',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'skimRecipient',
                    type: 'address',
                  },
                  {
                    internalType: 'uint256',
                    name: 'totalSupply',
                    type: 'uint256',
                  },
                  {
                    internalType: 'uint256',
                    name: 'lastTotalAssets',
                    type: 'uint256',
                  },
                  {
                    internalType: 'bool',
                    name: 'hasLostAssets',
                    type: 'bool',
                  },
                  {
                    internalType: 'uint256',
                    name: 'lostAssets',
                    type: 'uint256',
                  },
                  {
                    internalType: 'Id[]',
                    name: 'supplyQueue',
                    type: 'bytes32[]',
                  },
                  {
                    internalType: 'Id[]',
                    name: 'withdrawQueue',
                    type: 'bytes32[]',
                  },
                  {
                    internalType: 'uint256',
                    name: 'deadShares',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct VaultV1Response',
                name: 'vaultV1',
                type: 'tuple',
              },
              {
                components: [
                  {
                    internalType: 'uint256',
                    name: 'cap',
                    type: 'uint256',
                  },
                  {
                    internalType: 'bool',
                    name: 'enabled',
                    type: 'bool',
                  },
                  {
                    internalType: 'uint64',
                    name: 'removableAt',
                    type: 'uint64',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint192',
                        name: 'value',
                        type: 'uint192',
                      },
                      {
                        internalType: 'uint64',
                        name: 'validAt',
                        type: 'uint64',
                      },
                    ],
                    internalType: 'struct PendingUint192',
                    name: 'pendingCap',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint256',
                        name: 'supplyShares',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint128',
                        name: 'borrowShares',
                        type: 'uint128',
                      },
                      {
                        internalType: 'uint128',
                        name: 'collateral',
                        type: 'uint128',
                      },
                    ],
                    internalType: 'struct Position',
                    name: 'position',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: 'address',
                            name: 'loanToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'collateralToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'oracle',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'irm',
                            type: 'address',
                          },
                          {
                            internalType: 'uint256',
                            name: 'lltv',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MarketParams',
                        name: 'marketParams',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastUpdate',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'fee',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct Market',
                        name: 'market',
                        type: 'tuple',
                      },
                      {
                        internalType: 'bool',
                        name: 'hasPrice',
                        type: 'bool',
                      },
                      {
                        internalType: 'uint256',
                        name: 'price',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'rateAtTarget',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'deadSupplyShares',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketResponse',
                    name: 'market',
                    type: 'tuple',
                  },
                ],
                internalType: 'struct VaultV1MarketAllocation[]',
                name: 'vaultV1Allocations',
                type: 'tuple[]',
              },
              {
                internalType: 'uint256',
                name: 'vaultV1Shares',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'vaultV1ParentAllocation',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'underlyingVaultV2Assets',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'adapterAbsoluteCap',
                type: 'uint256',
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: 'address',
                        name: 'loanToken',
                        type: 'address',
                      },
                      {
                        internalType: 'address',
                        name: 'collateralToken',
                        type: 'address',
                      },
                      {
                        internalType: 'address',
                        name: 'oracle',
                        type: 'address',
                      },
                      {
                        internalType: 'address',
                        name: 'irm',
                        type: 'address',
                      },
                      {
                        internalType: 'uint256',
                        name: 'lltv',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketParams',
                    name: 'marketParams',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint256',
                        name: 'supplyShares',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint128',
                        name: 'borrowShares',
                        type: 'uint128',
                      },
                      {
                        internalType: 'uint128',
                        name: 'collateral',
                        type: 'uint128',
                      },
                    ],
                    internalType: 'struct Position',
                    name: 'position',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: 'address',
                            name: 'loanToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'collateralToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'oracle',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'irm',
                            type: 'address',
                          },
                          {
                            internalType: 'uint256',
                            name: 'lltv',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MarketParams',
                        name: 'marketParams',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastUpdate',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'fee',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct Market',
                        name: 'market',
                        type: 'tuple',
                      },
                      {
                        internalType: 'bool',
                        name: 'hasPrice',
                        type: 'bool',
                      },
                      {
                        internalType: 'uint256',
                        name: 'price',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'rateAtTarget',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'deadSupplyShares',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketResponse',
                    name: 'market',
                    type: 'tuple',
                  },
                  {
                    internalType: 'uint256',
                    name: 'absoluteCap',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct MarketV1Position[]',
                name: 'marketV1Positions',
                type: 'tuple[]',
              },
              {
                internalType: 'address',
                name: 'adaptiveCurveIrm',
                type: 'address',
              },
              {
                components: [
                  {
                    internalType: 'bytes32',
                    name: 'marketId',
                    type: 'bytes32',
                  },
                  {
                    internalType: 'uint256',
                    name: 'supplyShares',
                    type: 'uint256',
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: 'address',
                            name: 'loanToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'collateralToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'oracle',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'irm',
                            type: 'address',
                          },
                          {
                            internalType: 'uint256',
                            name: 'lltv',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MarketParams',
                        name: 'marketParams',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastUpdate',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'fee',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct Market',
                        name: 'market',
                        type: 'tuple',
                      },
                      {
                        internalType: 'bool',
                        name: 'hasPrice',
                        type: 'bool',
                      },
                      {
                        internalType: 'uint256',
                        name: 'price',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'rateAtTarget',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'deadSupplyShares',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketResponse',
                    name: 'market',
                    type: 'tuple',
                  },
                  {
                    internalType: 'uint256',
                    name: 'absoluteCap',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct MarketV1V2Allocation[]',
                name: 'marketV1V2Allocations',
                type: 'tuple[]',
              },
              {
                components: [
                  {
                    internalType: 'address',
                    name: 'parentVault',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'asset',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'skimRecipient',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'midnight',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'enterGateFactory',
                    type: 'address',
                  },
                  {
                    internalType: 'uint128',
                    name: 'maxTtm',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint128',
                    name: 'minNetBuyRate',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint128',
                    name: 'maxNetSellRate',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint128',
                    name: 'shortfallAllowance',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint256',
                    name: 'maxMarkets',
                    type: 'uint256',
                  },
                  {
                    internalType: 'uint256[]',
                    name: 'durations',
                    type: 'uint256[]',
                  },
                  {
                    internalType: 'uint256[]',
                    name: 'durationAllocations',
                    type: 'uint256[]',
                  },
                  {
                    components: [
                      {
                        internalType: 'bytes32',
                        name: 'id',
                        type: 'bytes32',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'netCredit',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint64',
                            name: 'netRate',
                            type: 'uint64',
                          },
                          {
                            internalType: 'uint40',
                            name: 'maturity',
                            type: 'uint40',
                          },
                          {
                            internalType: 'uint8',
                            name: 'index',
                            type: 'uint8',
                          },
                          {
                            internalType: 'bool',
                            name: 'forceSellable',
                            type: 'bool',
                          },
                          {
                            internalType: 'bool',
                            name: 'forceRemoved',
                            type: 'bool',
                          },
                          {
                            internalType: 'uint256',
                            name: 'minNetForceSellPrice',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MidnightAdapterMarketData',
                        name: 'marketData',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'credit',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'pendingFee',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastLossFactor',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastAccrual',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct MidnightAdapterPosition',
                        name: 'position',
                        type: 'tuple',
                      },
                      {
                        internalType: 'uint128',
                        name: 'lossFactor',
                        type: 'uint128',
                      },
                      {
                        internalType: 'uint128',
                        name: 'withdrawable',
                        type: 'uint128',
                      },
                    ],
                    internalType: 'struct MidnightAdapterMarketResponse[]',
                    name: 'markets',
                    type: 'tuple[]',
                  },
                  {
                    internalType: 'uint256',
                    name: 'timestamp',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct VaultV2MidnightAdapterResponse',
                name: 'midnightAdapter',
                type: 'tuple',
              },
            ],
            internalType: 'struct AdapterResponse',
            name: 'liquidityAdapterInfo',
            type: 'tuple',
          },
          {
            components: [
              {
                internalType: 'address',
                name: 'adapter',
                type: 'address',
              },
              {
                internalType: 'uint8',
                name: 'adapterType',
                type: 'uint8',
              },
              {
                internalType: 'address',
                name: 'parentVault',
                type: 'address',
              },
              {
                internalType: 'address',
                name: 'skimRecipient',
                type: 'address',
              },
              {
                internalType: 'uint256',
                name: 'forceDeallocatePenalty',
                type: 'uint256',
              },
              {
                internalType: 'address',
                name: 'morphoVaultV1',
                type: 'address',
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: 'address',
                        name: 'asset',
                        type: 'address',
                      },
                      {
                        internalType: 'string',
                        name: 'symbol',
                        type: 'string',
                      },
                      {
                        internalType: 'string',
                        name: 'name',
                        type: 'string',
                      },
                      {
                        internalType: 'uint256',
                        name: 'decimals',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'decimalsOffset',
                        type: 'uint256',
                      },
                      {
                        components: [
                          {
                            internalType: 'bytes1',
                            name: 'fields',
                            type: 'bytes1',
                          },
                          {
                            internalType: 'string',
                            name: 'name',
                            type: 'string',
                          },
                          {
                            internalType: 'string',
                            name: 'version',
                            type: 'string',
                          },
                          {
                            internalType: 'uint256',
                            name: 'chainId',
                            type: 'uint256',
                          },
                          {
                            internalType: 'address',
                            name: 'verifyingContract',
                            type: 'address',
                          },
                          {
                            internalType: 'bytes32',
                            name: 'salt',
                            type: 'bytes32',
                          },
                          {
                            internalType: 'uint256[]',
                            name: 'extensions',
                            type: 'uint256[]',
                          },
                        ],
                        internalType: 'struct Eip5267Domain',
                        name: 'eip5267Domain',
                        type: 'tuple',
                      },
                    ],
                    internalType: 'struct VaultV1Config',
                    name: 'config',
                    type: 'tuple',
                  },
                  {
                    internalType: 'address',
                    name: 'owner',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'curator',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'guardian',
                    type: 'address',
                  },
                  {
                    internalType: 'uint256',
                    name: 'timelock',
                    type: 'uint256',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint192',
                        name: 'value',
                        type: 'uint192',
                      },
                      {
                        internalType: 'uint64',
                        name: 'validAt',
                        type: 'uint64',
                      },
                    ],
                    internalType: 'struct PendingUint192',
                    name: 'pendingTimelock',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        internalType: 'address',
                        name: 'value',
                        type: 'address',
                      },
                      {
                        internalType: 'uint64',
                        name: 'validAt',
                        type: 'uint64',
                      },
                    ],
                    internalType: 'struct PendingAddress',
                    name: 'pendingGuardian',
                    type: 'tuple',
                  },
                  {
                    internalType: 'address',
                    name: 'pendingOwner',
                    type: 'address',
                  },
                  {
                    internalType: 'uint256',
                    name: 'fee',
                    type: 'uint256',
                  },
                  {
                    internalType: 'address',
                    name: 'feeRecipient',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'skimRecipient',
                    type: 'address',
                  },
                  {
                    internalType: 'uint256',
                    name: 'totalSupply',
                    type: 'uint256',
                  },
                  {
                    internalType: 'uint256',
                    name: 'lastTotalAssets',
                    type: 'uint256',
                  },
                  {
                    internalType: 'bool',
                    name: 'hasLostAssets',
                    type: 'bool',
                  },
                  {
                    internalType: 'uint256',
                    name: 'lostAssets',
                    type: 'uint256',
                  },
                  {
                    internalType: 'Id[]',
                    name: 'supplyQueue',
                    type: 'bytes32[]',
                  },
                  {
                    internalType: 'Id[]',
                    name: 'withdrawQueue',
                    type: 'bytes32[]',
                  },
                  {
                    internalType: 'uint256',
                    name: 'deadShares',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct VaultV1Response',
                name: 'vaultV1',
                type: 'tuple',
              },
              {
                components: [
                  {
                    internalType: 'uint256',
                    name: 'cap',
                    type: 'uint256',
                  },
                  {
                    internalType: 'bool',
                    name: 'enabled',
                    type: 'bool',
                  },
                  {
                    internalType: 'uint64',
                    name: 'removableAt',
                    type: 'uint64',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint192',
                        name: 'value',
                        type: 'uint192',
                      },
                      {
                        internalType: 'uint64',
                        name: 'validAt',
                        type: 'uint64',
                      },
                    ],
                    internalType: 'struct PendingUint192',
                    name: 'pendingCap',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint256',
                        name: 'supplyShares',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint128',
                        name: 'borrowShares',
                        type: 'uint128',
                      },
                      {
                        internalType: 'uint128',
                        name: 'collateral',
                        type: 'uint128',
                      },
                    ],
                    internalType: 'struct Position',
                    name: 'position',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: 'address',
                            name: 'loanToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'collateralToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'oracle',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'irm',
                            type: 'address',
                          },
                          {
                            internalType: 'uint256',
                            name: 'lltv',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MarketParams',
                        name: 'marketParams',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastUpdate',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'fee',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct Market',
                        name: 'market',
                        type: 'tuple',
                      },
                      {
                        internalType: 'bool',
                        name: 'hasPrice',
                        type: 'bool',
                      },
                      {
                        internalType: 'uint256',
                        name: 'price',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'rateAtTarget',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'deadSupplyShares',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketResponse',
                    name: 'market',
                    type: 'tuple',
                  },
                ],
                internalType: 'struct VaultV1MarketAllocation[]',
                name: 'vaultV1Allocations',
                type: 'tuple[]',
              },
              {
                internalType: 'uint256',
                name: 'vaultV1Shares',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'vaultV1ParentAllocation',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'underlyingVaultV2Assets',
                type: 'uint256',
              },
              {
                internalType: 'uint256',
                name: 'adapterAbsoluteCap',
                type: 'uint256',
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: 'address',
                        name: 'loanToken',
                        type: 'address',
                      },
                      {
                        internalType: 'address',
                        name: 'collateralToken',
                        type: 'address',
                      },
                      {
                        internalType: 'address',
                        name: 'oracle',
                        type: 'address',
                      },
                      {
                        internalType: 'address',
                        name: 'irm',
                        type: 'address',
                      },
                      {
                        internalType: 'uint256',
                        name: 'lltv',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketParams',
                    name: 'marketParams',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        internalType: 'uint256',
                        name: 'supplyShares',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint128',
                        name: 'borrowShares',
                        type: 'uint128',
                      },
                      {
                        internalType: 'uint128',
                        name: 'collateral',
                        type: 'uint128',
                      },
                    ],
                    internalType: 'struct Position',
                    name: 'position',
                    type: 'tuple',
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: 'address',
                            name: 'loanToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'collateralToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'oracle',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'irm',
                            type: 'address',
                          },
                          {
                            internalType: 'uint256',
                            name: 'lltv',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MarketParams',
                        name: 'marketParams',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastUpdate',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'fee',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct Market',
                        name: 'market',
                        type: 'tuple',
                      },
                      {
                        internalType: 'bool',
                        name: 'hasPrice',
                        type: 'bool',
                      },
                      {
                        internalType: 'uint256',
                        name: 'price',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'rateAtTarget',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'deadSupplyShares',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketResponse',
                    name: 'market',
                    type: 'tuple',
                  },
                  {
                    internalType: 'uint256',
                    name: 'absoluteCap',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct MarketV1Position[]',
                name: 'marketV1Positions',
                type: 'tuple[]',
              },
              {
                internalType: 'address',
                name: 'adaptiveCurveIrm',
                type: 'address',
              },
              {
                components: [
                  {
                    internalType: 'bytes32',
                    name: 'marketId',
                    type: 'bytes32',
                  },
                  {
                    internalType: 'uint256',
                    name: 'supplyShares',
                    type: 'uint256',
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: 'address',
                            name: 'loanToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'collateralToken',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'oracle',
                            type: 'address',
                          },
                          {
                            internalType: 'address',
                            name: 'irm',
                            type: 'address',
                          },
                          {
                            internalType: 'uint256',
                            name: 'lltv',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MarketParams',
                        name: 'marketParams',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalSupplyShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowAssets',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'totalBorrowShares',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastUpdate',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'fee',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct Market',
                        name: 'market',
                        type: 'tuple',
                      },
                      {
                        internalType: 'bool',
                        name: 'hasPrice',
                        type: 'bool',
                      },
                      {
                        internalType: 'uint256',
                        name: 'price',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'rateAtTarget',
                        type: 'uint256',
                      },
                      {
                        internalType: 'uint256',
                        name: 'deadSupplyShares',
                        type: 'uint256',
                      },
                    ],
                    internalType: 'struct MarketResponse',
                    name: 'market',
                    type: 'tuple',
                  },
                  {
                    internalType: 'uint256',
                    name: 'absoluteCap',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct MarketV1V2Allocation[]',
                name: 'marketV1V2Allocations',
                type: 'tuple[]',
              },
              {
                components: [
                  {
                    internalType: 'address',
                    name: 'parentVault',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'asset',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'skimRecipient',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'midnight',
                    type: 'address',
                  },
                  {
                    internalType: 'address',
                    name: 'enterGateFactory',
                    type: 'address',
                  },
                  {
                    internalType: 'uint128',
                    name: 'maxTtm',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint128',
                    name: 'minNetBuyRate',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint128',
                    name: 'maxNetSellRate',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint128',
                    name: 'shortfallAllowance',
                    type: 'uint128',
                  },
                  {
                    internalType: 'uint256',
                    name: 'maxMarkets',
                    type: 'uint256',
                  },
                  {
                    internalType: 'uint256[]',
                    name: 'durations',
                    type: 'uint256[]',
                  },
                  {
                    internalType: 'uint256[]',
                    name: 'durationAllocations',
                    type: 'uint256[]',
                  },
                  {
                    components: [
                      {
                        internalType: 'bytes32',
                        name: 'id',
                        type: 'bytes32',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'netCredit',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint64',
                            name: 'netRate',
                            type: 'uint64',
                          },
                          {
                            internalType: 'uint40',
                            name: 'maturity',
                            type: 'uint40',
                          },
                          {
                            internalType: 'uint8',
                            name: 'index',
                            type: 'uint8',
                          },
                          {
                            internalType: 'bool',
                            name: 'forceSellable',
                            type: 'bool',
                          },
                          {
                            internalType: 'bool',
                            name: 'forceRemoved',
                            type: 'bool',
                          },
                          {
                            internalType: 'uint256',
                            name: 'minNetForceSellPrice',
                            type: 'uint256',
                          },
                        ],
                        internalType: 'struct MidnightAdapterMarketData',
                        name: 'marketData',
                        type: 'tuple',
                      },
                      {
                        components: [
                          {
                            internalType: 'uint128',
                            name: 'credit',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'pendingFee',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastLossFactor',
                            type: 'uint128',
                          },
                          {
                            internalType: 'uint128',
                            name: 'lastAccrual',
                            type: 'uint128',
                          },
                        ],
                        internalType: 'struct MidnightAdapterPosition',
                        name: 'position',
                        type: 'tuple',
                      },
                      {
                        internalType: 'uint128',
                        name: 'lossFactor',
                        type: 'uint128',
                      },
                      {
                        internalType: 'uint128',
                        name: 'withdrawable',
                        type: 'uint128',
                      },
                    ],
                    internalType: 'struct MidnightAdapterMarketResponse[]',
                    name: 'markets',
                    type: 'tuple[]',
                  },
                  {
                    internalType: 'uint256',
                    name: 'timestamp',
                    type: 'uint256',
                  },
                ],
                internalType: 'struct VaultV2MidnightAdapterResponse',
                name: 'midnightAdapter',
                type: 'tuple',
              },
            ],
            internalType: 'struct AdapterResponse[]',
            name: 'adapters',
            type: 'tuple[]',
          },
          {
            internalType: 'uint256',
            name: 'deadShares',
            type: 'uint256',
          },
          {
            internalType: 'uint256',
            name: 'deadAssets',
            type: 'uint256',
          },
        ],
        internalType: 'struct AccrualVaultV2Response',
        name: 'res',
        type: 'tuple',
      },
    ],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

/** @internal Deployless `GetAccrualVaultV2` query bytecode. */
export const code =
  '0x60808060405234601557614f16908161001a8239f35b5f80fdfe60806040526004361015610011575f80fd5b5f3560e01c630f0d54d814610024575f80fd5b34610b9557610100366003190112610b95576004356001600160a01b0381169003610b95576024356001600160a01b0381169003610b95576044356001600160a01b0381169003610b95576064356001600160a01b0381169003610b95576084356001600160a01b0381169003610b955760a4356001600160a01b0381169003610b955760c4356001600160a01b0381169003610b955760e4356001600160a01b0381169003610b95576103606040526040516100e081611ebd565b5f8082526060602083018190526040830181905280830182905260809290925260a081905260c081905260e08190526101008190526101208190526101408190526101608190526101808290526101a08190526101c0919091526101e08190526102008190526102208190526102408190526102608190526102808190526102a08190526102c052610170612122565b6102e0526060610300525f61032081905261034052604051635edec50d60e01b81526001600160a01b0360048035821690830152602090829060249082908235165afa908115610ba1575f916116b7575b501561168e576040516338d52e0f60e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611654575b506040516395d89b4160e01b81525f8160048181356001600160a01b03165afa908115610ba1575f9161163a575b506040516306fdde0360e01b8152905f8260048181356001600160a01b03165afa918215610ba1575f92611616575b5060405163313ce56760e01b81529160208360048181356001600160a01b03165afa918215610ba1575f926115da575b60ff93506040519461029386611ebd565b60018060a01b03168552602085015260408401521660608201526080526040516338d52e0f60e01b815260208160048160018060a01b038235165afa908115610ba1575f916115a0575b506001600160a01b0390811660a05260405163ce04bebb60e01b815290602090829060049082908235165afa8015610ba1575f90611560575b6001600160801b031660c052506040516318160ddd60e01b815260208160048181356001600160a01b03165afa908115610ba1575f9161152e575b5060e0526040516331c6651b60e21b815260208160048181356001600160a01b03165afa908115610ba1575f916114fc575b506101005260405163ece1d6e560e01b815260208160048181356001600160a01b03165afa8015610ba1575f906114bc575b6001600160401b0316610120525060405163c046371160e01b815260208160048181356001600160a01b03165afa8015610ba1575f9061147c575b6001600160401b0316610140525060405163ad468d1160e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611442575b506001600160a01b03908116610160526040516305c0524560e31b8152905f90829060049082908235165afa908115610ba1575f916113ea575b50610180526040516343bc43c160e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f916113cb575b50166101e05260405163537bfaeb60e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f9161139c575b50166102005260405163ed27f7c960e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611362575b506001600160a01b03908116610220526040516306d9a30160e41b815290602090829060049082908235165afa908115610ba1575f91611328575b506001600160a01b0316610240526101e0516001600160601b03161561132157610220516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112e7575b505b151561026052610200516001600160601b0316156112e057610240516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112a6575b505b15156102805260a0516040516370a0823160e01b81526001600160a01b0360048035821690830152909160209183916024918391165afa908115610ba1575f91611274575b506102a0526040516370a0823160e01b815261dead60048083019190915260209082906024908290356001600160a01b03165afa908115610ba1575f91611242575b50806102a060800152604051906303d1689d60e11b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91611210575b50610340526044356001600160a01b031615158061118f575b6084356001600160a01b031615158061110e575b6101605161071a906001600160a01b031660a435612402565b918080611101575b6110de578081156110d7575b80156110d0575b15156101a05215610eed57505061074a612360565b6101c052610160516040516107c191602082019190610786908290610778906001600160a01b0316856122c2565b03601f198101835282611f5f565b5190206040519061079682611ebd565b81525f60208201525f60408201525f606082015261014060800151906107bb82612307565b52612307565b505b6101c051515f5b818110610d8757610160516001600160a01b031680610bf5575b50604051630b54457960e31b815260208160048181356001600160a01b03165afa908115610ba1575f91610bc3575b5061081d816122f0565b61082a6040519182611f5f565b818152601f19610839836122f0565b015f5b818110610bac575050610300525f5b818110610ad857604051602081528061093b6080516102e0602084015260018060a01b0381511661030084015260606108b061089860208401516080610320880152610380870190611705565b60408401518682036102ff1901610340880152611705565b91015161036084015260a080516001600160a01b03908116604086015260c080516001600160801b0316606087015260e08051608088015261010080519488019490945261012080516001600160401b03908116938901939093526101405190921690870152610160519091169185019190915261018051848303601f190191850191909152611705565b6101a05115156101408301526101c051828203601f19016101608401528051808352602092830192909101905f5b818110610a9e57505050610a20906001600160601b0361016060800151166101808401526001600160601b0361018060800151166101a084015260018060a01b036101a060800151166101c084015260018060a01b036101c060800151166101e08401526101e06080015115156102008401526102006080015115156102208401526102206080015161024084015261024060800151151561026084015261026060800151601f1984830301610280850152611827565b61030051601f19838303016102a084015280518083526020600582901b8401810193928101925f918101905b838310610a6d57610320516102c0880152610340516102e088015286860387f35b919395509193602080610a8c600193601f198682030187528951611827565b97019301930190928695949293610a4c565b9193509160206080600192606087518051835284810151858401526040810151604084015201516060820152019401910191849392610969565b604051906313bd406b60e21b825280600483015260208260248160018060a01b03600435165afa918215610ba1575f92610b58575b50610b5181610b3c60019460e4359060c4359060a43590608435906064359060443590602435906004356125d7565b6103005190610b4b8383612328565b52612328565b500161084b565b91506020823d8211610b99575b81610b7260209383611f5f565b81010312610b9557610b5181610b3c610b8c6001956121c6565b94505050610b0d565b5f80fd5b3d9150610b65565b6040513d5f823e3d90fd5b602090610bb7612122565b8282860101520161083c565b90506020813d602011610bed575b81610bde60209383611f5f565b81010312610b95575181610813565b3d9150610bd1565b60016102c0526040516368c18beb60e01b81526004808201929092529060209082906024908290356001600160a01b03165afa908115610ba1575f91610d4d575b5080610d2e575b15610cf75761016080516102e080516001600160a01b03928316905251600460209182015291516040519283019291610c7d9183916107789116856122c2565b51902060405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610cc5575b506102e05161016001525b806107e4565b90506020813d602011610cef575b81610ce060209383611f5f565b81010312610b95575181610cb4565b3d9150610cd3565b610d2560e43560c43560a43560843560643560443560243560018060a01b0360e060800151166004356125d7565b6102e052610cbf565b5061016051610d48906001600160a01b031660a435612402565b610c3d565b90506020813d602011610d7f575b81610d6860209383611f5f565b81010312610b9557610d79906121b9565b81610c36565b3d9150610d5b565b610d978161014060800151612328565b5190815160405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610ebc575b50602083015281516040519063a68bafa360e01b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610e8b575b5060408301528151916040519263c69507dd60e01b8452600484015260208360248160018060a01b03600435165afa928315610ba1575f93610e57575b509160606001930152016107ca565b92506020833d8211610e83575b81610e7160209383611f5f565b81010312610b95579151916060610e48565b3d9150610e64565b90506020813d8211610eb4575b81610ea560209383611f5f565b81010312610b9557515f610e0b565b3d9150610e98565b90506020813d8211610ee5575b81610ed660209383611f5f565b81010312610b9557515f610dcf565b3d9150610ec9565b1561108f5750610f0c61010060800151602080825183010191016123a0565b6101605160405163cc3802bf60e01b8152915f91839160a49183916001600160a01b0390911690610f4190600484019061175c565b5afa908115610ba1575f91610fff575b508051610f5d816122f0565b90610f6b6040519283611f5f565b808252610f7a601f19916122f0565b015f5b818110610fe85750506101c0525f5b8151811015610fe15780610fda81610fa660019486612328565b5160405190610fb482611ebd565b81525f60208201525f60408201525f60608201526101406080015190610b4b8383612328565b5001610f8c565b50506107c3565b602090610ff361233c565b82828601015201610f7d565b90503d805f833e6110108183611f5f565b810190602081830312610b95578051906001600160401b038211610b9557019080601f83011215610b95578151611046816122f0565b926110546040519485611f5f565b81845260208085019260051b820101928311610b9557602001905b82821061107f575050505f610f51565b815181526020918201910161106f565b156107c35761109c612360565b6101c052610160516040516110ca91602082019190610786908290610778906001600160a01b0316856122c2565b506107c3565b5082610735565b508161072e565b61016051636364223f60e01b5f9081526001600160a01b03909116600452602490fd5b5061018051511515610722565b50610160516040516335abafe560e21b81526001600160a01b0391821660048201529060209082906024908290608435165afa908115610ba1575f91611155575b50610701565b90506020813d602011611187575b8161117060209383611f5f565b81010312610b9557611181906121b9565b5f61114f565b3d9150611163565b5061016051604051632c77566560e01b81526001600160a01b0391821660048201529060209082906024908290604435165afa908115610ba1575f916111d6575b506106ed565b90506020813d602011611208575b816111f160209383611f5f565b81010312610b9557611202906121b9565b5f6111d0565b3d91506111e4565b90506020813d60201161123a575b8161122b60209383611f5f565b81010312610b9557515f6106d4565b3d915061121e565b90506020813d60201161126c575b8161125d60209383611f5f565b81010312610b9557515f610697565b3d9150611250565b90506020813d60201161129e575b8161128f60209383611f5f565b81010312610b9557515f610655565b3d9150611282565b90506020813d6020116112d8575b816112c160209383611f5f565b81010312610b95576112d2906121b9565b5f61060e565b3d91506112b4565b6001610610565b90506020813d602011611319575b8161130260209383611f5f565b81010312610b9557611313906121b9565b5f6105b0565b3d91506112f5565b60016105b2565b90506020813d60201161135a575b8161134360209383611f5f565b81010312610b9557611354906121c6565b5f61054c565b3d9150611336565b90506020813d602011611394575b8161137d60209383611f5f565b81010312610b955761138e906121c6565b5f610511565b3d9150611370565b6113be915060203d6020116113c4575b6113b68183611f5f565b8101906122a3565b5f6104dd565b503d6113ac565b6113e4915060203d6020116113c4576113b68183611f5f565b5f6104a1565b3d9150815f823e6113fb8282611f5f565b6020818381010312610b95578051906001600160401b038211610b9557828101601f838301011215610b9557602061143c93820192808301519201016121f5565b5f610466565b90506020813d602011611474575b8161145d60209383611f5f565b81010312610b955761146e906121c6565b5f61042c565b3d9150611450565b506020813d6020116114b4575b8161149660209383611f5f565b81010312610b95576114af6001600160401b039161228f565b6103f0565b3d9150611489565b506020813d6020116114f4575b816114d660209383611f5f565b81010312610b95576114ef6001600160401b039161228f565b6103b5565b3d91506114c9565b90506020813d602011611526575b8161151760209383611f5f565b81010312610b9557515f610383565b3d915061150a565b90506020813d602011611558575b8161154960209383611f5f565b81010312610b9557515f610351565b3d915061153c565b506020813d602011611598575b8161157a60209383611f5f565b81010312610b95576115936001600160801b039161227b565b610316565b3d915061156d565b90506020813d6020116115d2575b816115bb60209383611f5f565b81010312610b95576115cc906121c6565b5f6102dd565b3d91506115ae565b91506020833d60201161160e575b816115f560209383611f5f565b81010312610b955761160860ff9361226d565b91610282565b3d91506115e8565b6116339192503d805f833e61162b8183611f5f565b810190612248565b905f610252565b61164e91503d805f833e61162b8183611f5f565b5f610223565b90506020813d602011611686575b8161166f60209383611f5f565b81010312610b9557611680906121c6565b5f6101f5565b3d9150611662565b63634ba39d60e11b5f908152602480356001600160a01b03908116600490815235169052604490fd5b90506020813d6020116116e9575b816116d260209383611f5f565b81010312610b95576116e3906121b9565b5f6101c1565b3d91506116c5565b634e487b7160e01b5f52604160045260245ffd5b805180835260209291819084018484015e5f828201840152601f01601f1916010190565b90602080835192838152019201905f5b8181106117465750505090565b8251845260209384019390920191600101611739565b80516001600160a01b03908116835260208083015182169084015260408083015182169084015260608083015190911690830152608090810151910152565b60a06101c0916117ac84825161175c565b6001600160801b0382602083015182815116828801528260208201511660c08801528260408201511660e0880152826060820151166101008801528260808201511661012088015201511661014085015260408101511515610160850152606081015161018085015260808101516101a08501520151910152565b60018060a01b03815116825260ff602082015116602083015260018060a01b03604082015116604083015260018060a01b0360608201511660608301526080810151608083015260018060a01b0360a08201511660a083015260c08101519061020060c0840152610220611aab611a92611986855161028061020089015260018060a01b0381511661048089015260a06118ed6118d5602084015160c06104a08d01526105408c0190611705565b60408401518b820361047f19016104c08d0152611705565b9160608101516104e08b015260808101516105008b015201519061047f19898203016105208a015260ff60f81b825116815260c061194f61193d602085015160e0602086015260e0850190611705565b60408501518482036040860152611705565b926060810151606084015260018060a01b03608082015116608084015260a081015160a084015201519060c0818403910152611729565b6020868101516001600160a01b0390811689870152604088015181166102408a0152606088015116610260890152608087015161028089015260a087015180516001600160c01b03166102a08a015201516001600160401b03166102c088015260c086015180516001600160a01b039081166102e08a01526020909101516001600160401b031661030089015260e087015181166103208901526101008701516103408901526101208701518116610360890152610140870151166103808801526101608601516103a08801526101808601516103c08801526101a086015115156103e08801526101c08601516104008801526101e08601516101ff1988830301610420890152611729565b6102008501518682036101ff1901610440880152611729565b92015161046084015260e08101519183810360e0850152602080845192838152019301905f5b818110611e155750505061010081015161010084015261012081015161012084015261014081015161014084015261016081015161016084015261018081015191838103610180850152602080845192838152019301905f5b818110611da55750505060018060a01b036101a0820151166101a08401526101c0810151918381036101c0850152602080845192838152019301905f5b818110611d65575050506101e00151916101e081830391015260018060a01b03825116815260018060a01b03602083015116602082015260018060a01b03604083015116604082015260018060a01b03606083015116606082015260018060a01b0360808301511660808201526001600160801b0360a08301511660a08201526001600160801b0360c08301511660c08201526001600160801b0360e08301511660e08201526001600160801b0361010083015116610100820152610120820151610120820152611c62611c4e6101408401516101c06101408501526101c0840190611729565b610160840151838203610160850152611729565b9161018081015192828103610180840152602080855192838152019401905f5b818110611c99575050506101a08091015191015290565b90919460206101c06001926001600160801b0360808a518051845260c08682015184815116888701526001600160401b038882015116604087015264ffffffffff604082015116606087015260ff6060820151168487015283810151151560a087015260a0810151151582870152015160e085015282606060408301518281511661010088015282898201511661012088015282604082015116610140880152015116610160850152826060820151166101808501520151166101a08201520196019101919091611c82565b909193602061024060019260608851805183528481015185840152611d926040820151604085019061179b565b0151610220820152019501929101611b67565b909193602061030060019260608851611dbf83825161175c565b611def8582015160a08501906001600160801b036040809280518552826020820151166020860152015116910152565b611e02604082015161010085019061179b565b01516102e0820152019501929101611b2a565b90919360206102e0600192611eb260a0895180518452858101511515868501526001600160401b036040820151166040850152611e75606082015160608601906001600160401b036020809260018060c01b038151168552015116910152565b611ea56080820151838601906001600160801b036040809280518552826020820151166020860152015116910152565b015161010083019061179b565b019501929101611ad1565b608081019081106001600160401b038211176116f157604052565b60e081019081106001600160401b038211176116f157604052565b604081019081106001600160401b038211176116f157604052565b60c081019081106001600160401b038211176116f157604052565b60a081019081106001600160401b038211176116f157604052565b606081019081106001600160401b038211176116f157604052565b90601f801991011681019081106001600160401b038211176116f157604052565b60405190611f8d82611ed8565b606060c0835f81528260208201528260408201525f838201525f60808201525f60a08201520152565b6040519061024082018281106001600160401b038211176116f1576040525f61022083604051611fe581611f0e565b838152606060208201526060604082015283606082015283608082015261200a611f80565b60a0820152815282602082015282604082015282606082015282608082015260405161203581611ef3565b83815283602082015260a082015260405161204f81611ef3565b83815283602082015260c08201528260e08201528261010082015282610120820152826101408201528261016082015282610180820152826101a0820152826101c082015260606101e082015260606102008201520152565b604051906101c082018281106001600160401b038211176116f1576040525f6101a0838281528260208201528260408201528260608201528260808201528260a08201528260c08201528260e082015282610100820152826101208201526060610140820152606061016082015260606101808201520152565b6040519061020082018281106001600160401b038211176116f157604052815f81525f60208201525f60408201525f60608201525f60808201525f60a082015261216a611fb6565b60c0820152606060e08201525f6101008201525f6101208201525f6101408201525f61016082015260606101808201525f6101a082015260606101c08201526101e06121b46120a8565b910152565b51908115158203610b9557565b51906001600160a01b0382168203610b9557565b6001600160401b0381116116f157601f01601f191660200190565b929192612201826121da565b9161220f6040519384611f5f565b829481845281830111610b95578281602093845f96015e010152565b9080601f83011215610b95578151612245926020016121f5565b90565b90602082820312610b955781516001600160401b038111610b9557612245920161222b565b519060ff82168203610b9557565b51906001600160801b0382168203610b9557565b51906001600160401b0382168203610b9557565b90816020910312610b9557516001600160601b0381168103610b955790565b6040808252600490820152637468697360e01b60608201526001600160a01b03909116602082015260800190565b6001600160401b0381116116f15760051b60200190565b8051156123145760200190565b634e487b7160e01b5f52603260045260245ffd5b80518210156123145760209160051b010190565b6040519061234982611ebd565b5f6060838281528260208201528260408201520152565b604080519091906123718382611f5f565b6001815291601f1901825f5b82811061238957505050565b60209061239461233c565b8282850101520161237d565b908160a0910312610b95576080604051916123ba83611f29565b6123c3816121c6565b83526123d1602082016121c6565b60208401526123e2604082016121c6565b60408401526123f3606082016121c6565b60608401520151608082015290565b6001600160a01b03169081158015612497575b61249157604051637c01394b60e11b81526001600160a01b03909116600482015290602090829060249082905afa5f9181612455575b5061224557505f90565b9091506020813d602011612489575b8161247160209383611f5f565b81010312610b9557612482906121b9565b905f61244b565b3d9150612464565b50505f90565b50813b15612415565b604051906124ad82611f29565b5f6080838281528260208201528260408201528260608201520152565b604051906124d782611f0e565b5f60a0836124e36124a0565b81526040516124f181611f0e565b838152836020820152836040820152836060820152836080820152838382015260208201528260408201528260608201528260808201520152565b6040519061253982611f44565b5f6040838281528260208201520152565b90816060910312610b9557612581604080519261256684611f44565b805184526125766020820161227b565b60208501520161227b565b604082015290565b6040519061259682611f0e565b815f81525f60208201525f60408201526040516125b281611ef3565b5f81525f602082015260608201526125c861252c565b608082015260a06121b46124ca565b9498979695909193986125e8612122565b6001600160a01b038481168083526040516399e9918360e01b815260048101829052929c90989091169590916020816024818a5afa908115610ba1575f91614a4d575b5060808d015260405160208101906126478161077889856122c2565b51902060405190632f0374dd60e21b825260048201526020816024818a5afa908115610ba1575f91614a1b575b506101608d01526001600160a01b031680151590816149ac575b50156136ba5750505050506020860190600182526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f91613680575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f91613646575b506001600160a01b0316606088015260405163e4baaddf60e01b8152602081600481875afa908115610ba1575f9161360c575b506001600160a01b031660a088018181526040516370a0823160e01b8152600481018690529091602090829060249082905afa908115610ba1575f916135da575b50610100890152604051634450bdef60e11b815290602082600481885afa8015610ba1575f906135a7575b6101208a015251604051635edec50d60e01b81526001600160a01b039182166004820152926020925083916024918391165afa908115610ba1575f9161356d575b5061350057505060a08401516001600160a01b0316906127f9611fb6565b926040516338d52e0f60e01b8152602081600481875afa908115610ba1575f916134c6575b506040516395d89b4160e01b81525f81600481885afa908115610ba1575f916134ac575b506040516306fdde0360e01b81525f81600481895afa908115610ba1575f91613492575b5060405163313ce56760e01b81526020816004818a5afa908115610ba1575f91613458575b50604051632ba9c2b360e21b8152906020826004818b5afa918215610ba1575f9261341c575b506128ba611f80565b505f8060405160208101906342580cb760e11b8252600481526128de602482611f5f565b51908b5afa906128ec614e7f565b91156133e157815182019360e08360208701960312610b955760208301516001600160f81b031981169690879003610b955760408401516001600160401b038111610b95578660206129409287010161222b565b9660608501516001600160401b038111610b95578760206129639288010161222b565b608086015160a08701516001600160a01b0381169190829003610b955760c08801519260e08901519b6001600160401b038d11610b95576129af60ff9c60206129ba9f8f9d0101614a7f565b956040519d8e611ed8565b8d5260208d015260408c015260608b015260808a015260a089015260c0880152604051976129e789611f0e565b60018060a01b031688526020880152604087015216606085015216608083015260a08201528452604051638da5cb5b60e01b8152602081600481875afa908115610ba1575f916133a7575b506001600160a01b031660208581019190915260405163e66f53b760e01b81529081600481875afa908115610ba1575f9161336d575b506001600160a01b031660408581019190915251630229549960e51b8152602081600481875afa908115610ba1575f91613333575b506001600160a01b031660608501526040516334cc866d60e21b8152602081600481875afa908115610ba1575f91613301575b50608085015260408051637cc4d9a160e01b81529081600481875afa908115610ba1575f916132e2575b5060a085015260408051633b1618dd60e11b81529081600481875afa908115610ba1575f91613289575b5060c0850152604051631c61872f60e31b8152602081600481875afa908115610ba1575f9161324f575b506001600160a01b031660e085015260405163ddca3f4360e01b8152602081600481875afa8015610ba1576001600160601b03915f91613230575b501661010085015260405163011a412160e61b8152602081600481875afa908115610ba1575f916131f6575b506001600160a01b031661012085015260405163388af5b560e01b8152602081600481875afa908115610ba1575f916131bc575b506001600160a01b03166101408501526040516318160ddd60e01b8152602081600481875afa908115610ba1575f9161318a575b5061016085015260405163568efc0760e01b8152602081600481875afa908115610ba1575f91613158575b506101808501526040516370a0823160e01b815261dead6004820152602081602481875afa908115610ba1575f91613126575b506102208501525f806040516020810190630872d2c560e21b825260048152612ca5602482611f5f565b5190865afa612cb2614e7f565b908061311a575b6130f1575b50604051630a17b31360e41b8152602081600481875afa908115610ba1575f916130bf575b50612ced81614eae565b6101e086019081525f5b82811061304c5750506040516333f91ebb60e01b81529050602081600481875afa908115610ba1575f9161301a575b50612d3081614eae565b9061020086019182525f5b818110612fa757505060c08701948552515192612d57846122f0565b94612d656040519687611f5f565b848652601f19612d74866122f0565b015f5b818110612f9057505060e088019586525f5b858110612d995750505050505050565b612da98161020084510151612328565b5190612db3612589565b91604051636638c7bb60e11b8152816004820152606081602481895afa908115610ba1575f91612f13575b5080516001600160b81b031684526020808201511515908501526040908101516001600160401b031684820152805163518df2eb60e11b8152600481018390529081602481895afa908115610ba1575f91612ee5575b506060848101919091526040516349e2903160e11b8152600481018390526001600160a01b0387166024820152919082806044810103816001600160a01b038c165afa938415610ba157612e9e888593600197612eb0965f91612eb7575b5060808501528b614b46565b60a08201528a5190610b4b8383612328565b5001612d89565b612ed8915060603d8111612ede575b612ed08183611f5f565b81019061254a565b5f612e92565b503d612ec6565b612f06915060403d8111612f0c575b612efe8183611f5f565b810190614e3f565b5f612e34565b503d612ef4565b90506060813d8211612f88575b81612f2d60609383611f5f565b81010312610b9557604051612f4181611f44565b8151906001600160b81b0382168203610b9557612f7d60406001600160401b039481948452612f72602082016121b9565b60208501520161228f565b828201529150612dde565b3d9150612f20565b602090612f9b612589565b82828b01015201612d77565b6040516362518ddf60e01b815260048101829052906020826024818a5afa8015610ba1575f90612fe8575b60019250612fe1828651612328565b5201612d3b565b506020823d8211613012575b8161300160209383611f5f565b81010312610b955760019151612fd2565b3d9150612ff4565b90506020813d602011613044575b8161303560209383611f5f565b81010312610b9557515f612d26565b3d9150613028565b60405163f7d1852160e01b815260048101829052906020826024818a5afa8015610ba1575f9061308d575b60019250613086828551612328565b5201612cf7565b506020823d82116130b7575b816130a660209383611f5f565b81010312610b955760019151613077565b3d9150613099565b90506020813d6020116130e9575b816130da60209383611f5f565b81010312610b9557515f612ce3565b3d91506130cd565b60016101a086015260208151918180820193849201010312610b9557516101c08501525f612cbe565b50602081511015612cb9565b90506020813d602011613150575b8161314160209383611f5f565b81010312610b9557515f612c7b565b3d9150613134565b90506020813d602011613182575b8161317360209383611f5f565b81010312610b9557515f612c48565b3d9150613166565b90506020813d6020116131b4575b816131a560209383611f5f565b81010312610b9557515f612c1d565b3d9150613198565b90506020813d6020116131ee575b816131d760209383611f5f565b81010312610b95576131e8906121c6565b5f612be9565b3d91506131ca565b90506020813d602011613228575b8161321160209383611f5f565b81010312610b9557613222906121c6565b5f612bb5565b3d9150613204565b613249915060203d6020116113c4576113b68183611f5f565b5f612b89565b90506020813d602011613281575b8161326a60209383611f5f565b81010312610b955761327b906121c6565b5f612b4e565b3d915061325d565b90506040813d6040116132da575b816132a460409383611f5f565b81010312610b95576132cf6020604051926132be84611ef3565b6132c7816121c6565b84520161228f565b60208201525f612b24565b3d9150613297565b6132fb915060403d604011612f0c57612efe8183611f5f565b5f612afa565b90506020813d60201161332b575b8161331c60209383611f5f565b81010312610b9557515f612ad0565b3d915061330f565b90506020813d602011613365575b8161334e60209383611f5f565b81010312610b955761335f906121c6565b5f612a9d565b3d9150613341565b90506020813d60201161339f575b8161338860209383611f5f565b81010312610b9557613399906121c6565b5f612a68565b3d915061337b565b90506020813d6020116133d9575b816133c260209383611f5f565b81010312610b95576133d3906121c6565b5f612a32565b3d91506133b5565b60405162461bcd60e51b8152602060048201526013602482015272195a5c0dcc4c911bdb585a5b8819985a5b1959606a1b6044820152606490fd5b9091506020813d602011613450575b8161343860209383611f5f565b81010312610b95576134499061226d565b905f6128b1565b3d915061342b565b90506020813d60201161348a575b8161347360209383611f5f565b81010312610b95576134849061226d565b5f61288b565b3d9150613466565b6134a691503d805f833e61162b8183611f5f565b5f612866565b6134c091503d805f833e61162b8183611f5f565b5f612842565b90506020813d6020116134f8575b816134e160209383611f5f565b81010312610b95576134f2906121c6565b5f61281e565b3d91506134d4565b600590526040516356c0757360e01b8152939493925060209150829060049082905afa908115610ba1575f9161353b575b5061014082015290565b90506020813d602011613565575b8161355660209383611f5f565b81010312610b9557515f613531565b3d9150613549565b90506020813d60201161359f575b8161358860209383611f5f565b81010312610b9557613599906121b9565b5f6127db565b3d915061357b565b506020823d6020116135d2575b816135c160209383611f5f565b81010312610b95576020915161279a565b3d91506135b4565b90506020813d602011613604575b816135f560209383611f5f565b81010312610b9557515f61276f565b3d91506135e8565b90506020813d60201161363e575b8161362760209383611f5f565b81010312610b9557613638906121c6565b5f61272e565b3d915061361a565b90506020813d602011613678575b8161366160209383611f5f565b81010312610b9557613672906121c6565b5f6126fb565b3d9150613654565b90506020813d6020116136b2575b8161369b60209383611f5f565b81010312610b95576136ac906121c6565b5f6126c6565b3d915061368e565b93979296945091929091906001600160a01b0316801515908161493d575b5015613a5a575050600260208801526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f91613a20575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f916139e6575b506001600160a01b0316606088015260405163b045ff5b60e01b815293602085600481875afa948515610ba1575f956139b2575b5061377e856122f0565b9361378c6040519586611f5f565b858552601f1961379b876122f0565b015f5b81811061396e57505061018089019485525f5b8681106137c2575050505050505050565b604051631f1a892160e11b81526004810182905260a081602481865afa908115610ba1575f91613940575b506040516020810190613800828461175c565b60a0815261380f60c082611f5f565b519020908061381f848a51612328565b51526040516349e2903160e11b8152600481018390526001600160a01b0386166024820152606081806044810103816001600160a01b038c165afa908115610ba1576138a19361388b92868c8b945f93613917575b506020916138829151612328565b51015289614b46565b6040613898858b51612328565b51015284614ddd565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f906138e5575b6001925060606138dc838a51612328565b510152016137b1565b506020823d821161390f575b816138fe60209383611f5f565b81010312610b9557600191516138cb565b3d91506138f1565b6138829193509161393760209360603d8111612ede57612ed08183611f5f565b93915091613874565b613961915060a03d8111613967575b6139598183611f5f565b8101906123a0565b5f6137ed565b503d61394f565b60209060405161397d81611ebd565b6139856124a0565b815261398f61252c565b8382015261399b6124ca565b60408201525f606082015282828a0101520161379e565b9094506020813d6020116139de575b816139ce60209383611f5f565b81010312610b955751935f613774565b3d91506139c1565b90506020813d602011613a18575b81613a0160209383611f5f565b81010312610b9557613a12906121c6565b5f613740565b3d91506139f4565b90506020813d602011613a52575b81613a3b60209383611f5f565b81010312610b9557613a4c906121c6565b5f61370b565b3d9150613a2e565b9194929392916001600160a01b031680151590816148ce575b5015613e315750600360208801526040516307f1b29b60e11b8152602081600481865afa908115610ba1575f91613df7575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481865afa908115610ba1575f91613dbd575b506001600160a01b03166060880152604051630399e3a560e41b8152602081600481865afa908115610ba1575f91613d83575b506001600160a01b03166101a088015260405163ace48b4560e01b815293602085600481865afa948515610ba1575f95613d4f575b50613b4c856122f0565b93613b5a6040519586611f5f565b858552601f19613b69876122f0565b015f5b818110613d195750506101c089019485525f5b868110613b90575050505050505050565b60405163779a968360e01b815260048101829052602081602481895afa908115610ba1575f91613ce8575b5080613bc8838951612328565b5152604051630dd5aa9b60e31b8152600481018290526020816024818a5afa8015610ba15785915f91613cb2575b5091613c12926020613c09868c51612328565b51015284614b46565b6040613c1f838951612328565b510152613c3c6040613c32838951612328565b5101515185614ddd565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f90613c80575b600192506060613c77838a51612328565b51015201613b7f565b506020823d8211613caa575b81613c9960209383611f5f565b81010312610b955760019151613c66565b3d9150613c8c565b9150506020813d8211613ce0575b81613ccd60209383611f5f565b81010312610b9557518490613c12613bf6565b3d9150613cc0565b90506020813d8211613d11575b81613d0260209383611f5f565b81010312610b9557515f613bbb565b3d9150613cf5565b602090604051613d2881611ebd565b5f81525f83820152613d386124ca565b60408201525f606082015282828a01015201613b6c565b9094506020813d602011613d7b575b81613d6b60209383611f5f565b81010312610b955751935f613b42565b3d9150613d5e565b90506020813d602011613db5575b81613d9e60209383611f5f565b81010312610b9557613daf906121c6565b5f613b0d565b3d9150613d91565b90506020813d602011613def575b81613dd860209383611f5f565b81010312610b9557613de9906121c6565b5f613ada565b3d9150613dcb565b90506020813d602011613e29575b81613e1260209383611f5f565b81010312610b9557613e23906121c6565b5f613aa5565b3d9150613e05565b9194509150613e409250612402565b156148bc5760046020840152613e546120a8565b6040516307f1b29b60e11b8152602081600481865afa908115610ba1575f91614882575b506001600160a01b031681526040516338d52e0f60e01b8152602081600481865afa908115610ba1575f91614848575b506001600160a01b031660208281019190915260405163388af5b560e01b8152929083600481845afa928315610ba1575f9361480c575b506001600160a01b039092166040828101918252516339b900a760e11b8152909290602081600481855afa908115610ba1575f916147d2575b506001600160a01b031660608301908152604051636d35302960e11b8152602081600481865afa908115610ba1575f91614798575b506001600160a01b03166080840152604051634844f97b60e01b8152602081600481865afa8015610ba1575f90614758575b6001600160801b031660a08501525060405163d978fcf960e01b8152602081600481865afa8015610ba1575f90614718575b6001600160801b031660c0850152506040516354b542cd60e01b8152602081600481865afa8015610ba1575f906146d8575b6001600160801b031660e085015250604051633ee02e4b60e21b8152602081600481865afa8015610ba1575f90614698575b6001600160801b03166101008501525060405163a8095fe360e01b8152602081600481865afa5f9181614664575b5061465957506040516220871b60e91b8152602081600481865afa908115610ba1575f91614627575b506101208401525b604051634a41d89d60e01b81525f81600481865afa908115610ba1575f9161460d575b50806101408501525160405190630102263b60e11b825260048201525f81602481865afa908115610ba1575f916145eb575b5061016084015260405163ace48b4560e01b815290602082600481865afa918215610ba1575f926145b7575b506140ff826122f0565b9061410d6040519283611f5f565b828252601f1961411c846122f0565b015f5b8181106145745750506101808501918252516001600160a01b0316905f5b838110614173575050426101a08501525050506101e08401819052516001600160a01b0390811660408501529051166060830152565b60405163779a968360e01b81526004810182905290602082602481895afa918215610ba1575f92614541575b506141a8614b01565b604051636972bc9160e01b81526004810184905260e0816024818b5afa8015610ba1575f905f925f915f915f915f915f9161448d575b5060c0880152151560a08701521515608086015260ff16606085015264ffffffffff1660408401526001600160401b0390911660208301526001600160801b0316815261422961233c565b6040516349e2903160e11b815284600482015288602482015260c0816044818a5afa8015610ba1575f905f905f935f916143fd575b50906001600160801b0380948180941660608801521660408601521660208401521681526040519063ead29b0b60e01b82528460048301526101a0826024818a5afa928315610ba1575f925f946142fe575b506142f7936001600160801b038694600198948294604051966142d288611f29565b875260208701526040860152166060840152166080820152855190610b4b8383612328565b500161413d565b9591925092506101a0853d82116143f5575b8161431e6101a09383611f5f565b81010312610b955761432f8561227b565b5061433c6020860161227b565b6143486040870161227b565b936143556060880161227b565b5061436260808801614b37565b5061436f60a08801614b37565b5061437c60c08801614b37565b5061438960e08801614b37565b506143976101008801614b37565b506143a56101208801614b37565b506143b36101408801614b37565b5061016087015163ffffffff811603610b95576001600160801b036142f795879582946143e561018060019c0161226d565b50919750949850945050906142b0565b3d9150614310565b935050505060c0813d8211614485575b8161441a60c09383611f5f565b81010312610b9557806001600160801b03614435819361227b565b816144426020850161227b565b93816144506040830161227b565b9361447660a06144626060860161227b565b9461446f6080820161227b565b500161227b565b5095939193945050945061425e565b3d915061440d565b965050505050505060e0813d8211614539575b816144ad60e09383611f5f565b81010312610b95576144be8161227b565b906144cb6020820161228f565b90604081015164ffffffffff81168103610b955764ffffffffff8260ff6001600160801b039661450560606001600160401b03970161226d565b92614512608082016121b9565b9160c061452160a084016121b9565b920151909896949291909350939650935093966141de565b3d91506144a0565b9091506020813d821161456c575b8161455c60209383611f5f565b81010312610b955751905f61419f565b3d915061454f565b60209060405161458381611f29565b5f815261458e614b01565b8382015261459a61233c565b60408201525f60608201525f60808201528282870101520161411f565b9091506020813d6020116145e3575b816145d360209383611f5f565b81010312610b955751905f6140f5565b3d91506145c6565b61460791503d805f833e6145ff8183611f5f565b810190614adc565b5f6140c9565b61462191503d805f833e6145ff8183611f5f565b5f614097565b90506020813d602011614651575b8161464260209383611f5f565b81010312610b9557515f61406c565b3d9150614635565b610120840152614074565b9091506020813d602011614690575b8161468060209383611f5f565b81010312610b955751905f614043565b3d9150614673565b506020813d6020116146d0575b816146b260209383611f5f565b81010312610b95576146cb6001600160801b039161227b565b614015565b3d91506146a5565b506020813d602011614710575b816146f260209383611f5f565b81010312610b955761470b6001600160801b039161227b565b613fe3565b3d91506146e5565b506020813d602011614750575b8161473260209383611f5f565b81010312610b955761474b6001600160801b039161227b565b613fb1565b3d9150614725565b506020813d602011614790575b8161477260209383611f5f565b81010312610b955761478b6001600160801b039161227b565b613f7f565b3d9150614765565b90506020813d6020116147ca575b816147b360209383611f5f565b81010312610b95576147c4906121c6565b5f613f4d565b3d91506147a6565b90506020813d602011614804575b816147ed60209383611f5f565b81010312610b95576147fe906121c6565b5f613f18565b3d91506147e0565b9092506020813d602011614840575b8161482860209383611f5f565b81010312610b9557614839906121c6565b915f613edf565b3d915061481b565b90506020813d60201161487a575b8161486360209383611f5f565b81010312610b9557614874906121c6565b5f613ea8565b3d9150614856565b90506020813d6020116148b4575b8161489d60209383611f5f565b81010312610b95576148ae906121c6565b5f613e78565b3d9150614890565b636364223f60e01b5f5260045260245ffd5b60249150602090604051928380926335abafe560e21b82528860048301525afa908115610ba1575f91614903575b505f613a73565b90506020813d602011614935575b8161491e60209383611f5f565b81010312610b955761492f906121b9565b5f6148fc565b3d9150614911565b602491506020906040519283809263230dbab560e01b82528a60048301525afa908115610ba1575f91614972575b505f6136d8565b90506020813d6020116149a4575b8161498d60209383611f5f565b81010312610b955761499e906121b9565b5f61496b565b3d9150614980565b6024915060209060405192838092632c77566560e01b82528c60048301525afa908115610ba1575f916149e1575b505f61268e565b90506020813d602011614a13575b816149fc60209383611f5f565b81010312610b9557614a0d906121b9565b5f6149da565b3d91506149ef565b90506020813d602011614a45575b81614a3660209383611f5f565b81010312610b9557515f612674565b3d9150614a29565b90506020813d602011614a77575b81614a6860209383611f5f565b81010312610b9557515f61262b565b3d9150614a5b565b9080601f83011215610b95578151614a96816122f0565b92614aa46040519485611f5f565b81845260208085019260051b820101928311610b9557602001905b828210614acc5750505090565b8151815260209182019101614abf565b90602082820312610b955781516001600160401b038111610b95576122459201614a7f565b60405190614b0e82611ed8565b5f60c0838281528260208201528260408201528260608201528260808201528260a08201520152565b519061ffff82168203610b9557565b929190614b516124ca565b604051632c3c915760e01b81526004810183905290946001600160a01b03169060a081602481855afa908115610ba1575f91614dbe575b508552604051632e3071cd60e11b81526004810183905260c081602481855afa908115610ba1575f91614d1b575b506044916060916020880152604051928380926349e2903160e11b825286600483015261dead60248301525afa908115610ba1575f91614cfc575b505160a08501528351604001516001600160a01b031680614c90575b508351606001516001600160a01b0392831692168214614c2b575050565b6020906024604051809481936301977b5760e01b835260048301525afa908115610ba1575f91614c5e575b506080830152565b90506020813d602011614c88575b81614c7960209383611f5f565b81010312610b9557515f614c56565b3d9150614c6c565b60206004916040519283809263501ad8ff60e11b82525afa5f9181614cc8575b5015614c0d576001604086015260608501525f614c0d565b9091506020813d602011614cf4575b81614ce460209383611f5f565b81010312610b955751905f614cb0565b3d9150614cd7565b614d15915060603d606011612ede57612ed08183611f5f565b5f614bf1565b905060c0813d60c011614db6575b81614d3660c09383611f5f565b81010312610b9557604491606091614da960a060405192614d5684611f0e565b614d5f8161227b565b8452614d6d6020820161227b565b6020850152614d7e6040820161227b565b6040850152614d8e86820161227b565b86850152614d9e6080820161227b565b60808501520161227b565b60a0820152915091614bb6565b3d9150614d29565b614dd7915060a03d60a011613967576139598183611f5f565b5f614b88565b90614e2860405191602083019360e08552601161010085015270746869732f6d61726b6574506172616d7360781b61012085015260018060a01b03166040840152606083019061175c565b6101208152614e3961014082611f5f565b51902090565b90816040910312610b955760405190614e5782611ef3565b80516001600160c01b0381168103610b95578252614e779060200161228f565b602082015290565b3d15614ea9573d90614e90826121da565b91614e9e6040519384611f5f565b82523d5f602084013e565b606090565b90614eb8826122f0565b614ec56040519182611f5f565b8281528092614ed6601f19916122f0565b019060203691013756fea2646970667358221220c521a5c3f84fcf34da0c4516bd2508cde556f04ef0a482e38779f9ddece29ad364736f6c63430008240033';

/** @internal Deployless `GetAccrualVaultV2` query runtime bytecode. */
export const deployedCode =
  '0x60806040526004361015610011575f80fd5b5f3560e01c630f0d54d814610024575f80fd5b34610b9557610100366003190112610b95576004356001600160a01b0381169003610b95576024356001600160a01b0381169003610b95576044356001600160a01b0381169003610b95576064356001600160a01b0381169003610b95576084356001600160a01b0381169003610b955760a4356001600160a01b0381169003610b955760c4356001600160a01b0381169003610b955760e4356001600160a01b0381169003610b95576103606040526040516100e081611ebd565b5f8082526060602083018190526040830181905280830182905260809290925260a081905260c081905260e08190526101008190526101208190526101408190526101608190526101808290526101a08190526101c0919091526101e08190526102008190526102208190526102408190526102608190526102808190526102a08190526102c052610170612122565b6102e0526060610300525f61032081905261034052604051635edec50d60e01b81526001600160a01b0360048035821690830152602090829060249082908235165afa908115610ba1575f916116b7575b501561168e576040516338d52e0f60e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611654575b506040516395d89b4160e01b81525f8160048181356001600160a01b03165afa908115610ba1575f9161163a575b506040516306fdde0360e01b8152905f8260048181356001600160a01b03165afa918215610ba1575f92611616575b5060405163313ce56760e01b81529160208360048181356001600160a01b03165afa918215610ba1575f926115da575b60ff93506040519461029386611ebd565b60018060a01b03168552602085015260408401521660608201526080526040516338d52e0f60e01b815260208160048160018060a01b038235165afa908115610ba1575f916115a0575b506001600160a01b0390811660a05260405163ce04bebb60e01b815290602090829060049082908235165afa8015610ba1575f90611560575b6001600160801b031660c052506040516318160ddd60e01b815260208160048181356001600160a01b03165afa908115610ba1575f9161152e575b5060e0526040516331c6651b60e21b815260208160048181356001600160a01b03165afa908115610ba1575f916114fc575b506101005260405163ece1d6e560e01b815260208160048181356001600160a01b03165afa8015610ba1575f906114bc575b6001600160401b0316610120525060405163c046371160e01b815260208160048181356001600160a01b03165afa8015610ba1575f9061147c575b6001600160401b0316610140525060405163ad468d1160e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611442575b506001600160a01b03908116610160526040516305c0524560e31b8152905f90829060049082908235165afa908115610ba1575f916113ea575b50610180526040516343bc43c160e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f916113cb575b50166101e05260405163537bfaeb60e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f9161139c575b50166102005260405163ed27f7c960e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611362575b506001600160a01b03908116610220526040516306d9a30160e41b815290602090829060049082908235165afa908115610ba1575f91611328575b506001600160a01b0316610240526101e0516001600160601b03161561132157610220516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112e7575b505b151561026052610200516001600160601b0316156112e057610240516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112a6575b505b15156102805260a0516040516370a0823160e01b81526001600160a01b0360048035821690830152909160209183916024918391165afa908115610ba1575f91611274575b506102a0526040516370a0823160e01b815261dead60048083019190915260209082906024908290356001600160a01b03165afa908115610ba1575f91611242575b50806102a060800152604051906303d1689d60e11b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91611210575b50610340526044356001600160a01b031615158061118f575b6084356001600160a01b031615158061110e575b6101605161071a906001600160a01b031660a435612402565b918080611101575b6110de578081156110d7575b80156110d0575b15156101a05215610eed57505061074a612360565b6101c052610160516040516107c191602082019190610786908290610778906001600160a01b0316856122c2565b03601f198101835282611f5f565b5190206040519061079682611ebd565b81525f60208201525f60408201525f606082015261014060800151906107bb82612307565b52612307565b505b6101c051515f5b818110610d8757610160516001600160a01b031680610bf5575b50604051630b54457960e31b815260208160048181356001600160a01b03165afa908115610ba1575f91610bc3575b5061081d816122f0565b61082a6040519182611f5f565b818152601f19610839836122f0565b015f5b818110610bac575050610300525f5b818110610ad857604051602081528061093b6080516102e0602084015260018060a01b0381511661030084015260606108b061089860208401516080610320880152610380870190611705565b60408401518682036102ff1901610340880152611705565b91015161036084015260a080516001600160a01b03908116604086015260c080516001600160801b0316606087015260e08051608088015261010080519488019490945261012080516001600160401b03908116938901939093526101405190921690870152610160519091169185019190915261018051848303601f190191850191909152611705565b6101a05115156101408301526101c051828203601f19016101608401528051808352602092830192909101905f5b818110610a9e57505050610a20906001600160601b0361016060800151166101808401526001600160601b0361018060800151166101a084015260018060a01b036101a060800151166101c084015260018060a01b036101c060800151166101e08401526101e06080015115156102008401526102006080015115156102208401526102206080015161024084015261024060800151151561026084015261026060800151601f1984830301610280850152611827565b61030051601f19838303016102a084015280518083526020600582901b8401810193928101925f918101905b838310610a6d57610320516102c0880152610340516102e088015286860387f35b919395509193602080610a8c600193601f198682030187528951611827565b97019301930190928695949293610a4c565b9193509160206080600192606087518051835284810151858401526040810151604084015201516060820152019401910191849392610969565b604051906313bd406b60e21b825280600483015260208260248160018060a01b03600435165afa918215610ba1575f92610b58575b50610b5181610b3c60019460e4359060c4359060a43590608435906064359060443590602435906004356125d7565b6103005190610b4b8383612328565b52612328565b500161084b565b91506020823d8211610b99575b81610b7260209383611f5f565b81010312610b9557610b5181610b3c610b8c6001956121c6565b94505050610b0d565b5f80fd5b3d9150610b65565b6040513d5f823e3d90fd5b602090610bb7612122565b8282860101520161083c565b90506020813d602011610bed575b81610bde60209383611f5f565b81010312610b95575181610813565b3d9150610bd1565b60016102c0526040516368c18beb60e01b81526004808201929092529060209082906024908290356001600160a01b03165afa908115610ba1575f91610d4d575b5080610d2e575b15610cf75761016080516102e080516001600160a01b03928316905251600460209182015291516040519283019291610c7d9183916107789116856122c2565b51902060405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610cc5575b506102e05161016001525b806107e4565b90506020813d602011610cef575b81610ce060209383611f5f565b81010312610b95575181610cb4565b3d9150610cd3565b610d2560e43560c43560a43560843560643560443560243560018060a01b0360e060800151166004356125d7565b6102e052610cbf565b5061016051610d48906001600160a01b031660a435612402565b610c3d565b90506020813d602011610d7f575b81610d6860209383611f5f565b81010312610b9557610d79906121b9565b81610c36565b3d9150610d5b565b610d978161014060800151612328565b5190815160405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610ebc575b50602083015281516040519063a68bafa360e01b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610e8b575b5060408301528151916040519263c69507dd60e01b8452600484015260208360248160018060a01b03600435165afa928315610ba1575f93610e57575b509160606001930152016107ca565b92506020833d8211610e83575b81610e7160209383611f5f565b81010312610b95579151916060610e48565b3d9150610e64565b90506020813d8211610eb4575b81610ea560209383611f5f565b81010312610b9557515f610e0b565b3d9150610e98565b90506020813d8211610ee5575b81610ed660209383611f5f565b81010312610b9557515f610dcf565b3d9150610ec9565b1561108f5750610f0c61010060800151602080825183010191016123a0565b6101605160405163cc3802bf60e01b8152915f91839160a49183916001600160a01b0390911690610f4190600484019061175c565b5afa908115610ba1575f91610fff575b508051610f5d816122f0565b90610f6b6040519283611f5f565b808252610f7a601f19916122f0565b015f5b818110610fe85750506101c0525f5b8151811015610fe15780610fda81610fa660019486612328565b5160405190610fb482611ebd565b81525f60208201525f60408201525f60608201526101406080015190610b4b8383612328565b5001610f8c565b50506107c3565b602090610ff361233c565b82828601015201610f7d565b90503d805f833e6110108183611f5f565b810190602081830312610b95578051906001600160401b038211610b9557019080601f83011215610b95578151611046816122f0565b926110546040519485611f5f565b81845260208085019260051b820101928311610b9557602001905b82821061107f575050505f610f51565b815181526020918201910161106f565b156107c35761109c612360565b6101c052610160516040516110ca91602082019190610786908290610778906001600160a01b0316856122c2565b506107c3565b5082610735565b508161072e565b61016051636364223f60e01b5f9081526001600160a01b03909116600452602490fd5b5061018051511515610722565b50610160516040516335abafe560e21b81526001600160a01b0391821660048201529060209082906024908290608435165afa908115610ba1575f91611155575b50610701565b90506020813d602011611187575b8161117060209383611f5f565b81010312610b9557611181906121b9565b5f61114f565b3d9150611163565b5061016051604051632c77566560e01b81526001600160a01b0391821660048201529060209082906024908290604435165afa908115610ba1575f916111d6575b506106ed565b90506020813d602011611208575b816111f160209383611f5f565b81010312610b9557611202906121b9565b5f6111d0565b3d91506111e4565b90506020813d60201161123a575b8161122b60209383611f5f565b81010312610b9557515f6106d4565b3d915061121e565b90506020813d60201161126c575b8161125d60209383611f5f565b81010312610b9557515f610697565b3d9150611250565b90506020813d60201161129e575b8161128f60209383611f5f565b81010312610b9557515f610655565b3d9150611282565b90506020813d6020116112d8575b816112c160209383611f5f565b81010312610b95576112d2906121b9565b5f61060e565b3d91506112b4565b6001610610565b90506020813d602011611319575b8161130260209383611f5f565b81010312610b9557611313906121b9565b5f6105b0565b3d91506112f5565b60016105b2565b90506020813d60201161135a575b8161134360209383611f5f565b81010312610b9557611354906121c6565b5f61054c565b3d9150611336565b90506020813d602011611394575b8161137d60209383611f5f565b81010312610b955761138e906121c6565b5f610511565b3d9150611370565b6113be915060203d6020116113c4575b6113b68183611f5f565b8101906122a3565b5f6104dd565b503d6113ac565b6113e4915060203d6020116113c4576113b68183611f5f565b5f6104a1565b3d9150815f823e6113fb8282611f5f565b6020818381010312610b95578051906001600160401b038211610b9557828101601f838301011215610b9557602061143c93820192808301519201016121f5565b5f610466565b90506020813d602011611474575b8161145d60209383611f5f565b81010312610b955761146e906121c6565b5f61042c565b3d9150611450565b506020813d6020116114b4575b8161149660209383611f5f565b81010312610b95576114af6001600160401b039161228f565b6103f0565b3d9150611489565b506020813d6020116114f4575b816114d660209383611f5f565b81010312610b95576114ef6001600160401b039161228f565b6103b5565b3d91506114c9565b90506020813d602011611526575b8161151760209383611f5f565b81010312610b9557515f610383565b3d915061150a565b90506020813d602011611558575b8161154960209383611f5f565b81010312610b9557515f610351565b3d915061153c565b506020813d602011611598575b8161157a60209383611f5f565b81010312610b95576115936001600160801b039161227b565b610316565b3d915061156d565b90506020813d6020116115d2575b816115bb60209383611f5f565b81010312610b95576115cc906121c6565b5f6102dd565b3d91506115ae565b91506020833d60201161160e575b816115f560209383611f5f565b81010312610b955761160860ff9361226d565b91610282565b3d91506115e8565b6116339192503d805f833e61162b8183611f5f565b810190612248565b905f610252565b61164e91503d805f833e61162b8183611f5f565b5f610223565b90506020813d602011611686575b8161166f60209383611f5f565b81010312610b9557611680906121c6565b5f6101f5565b3d9150611662565b63634ba39d60e11b5f908152602480356001600160a01b03908116600490815235169052604490fd5b90506020813d6020116116e9575b816116d260209383611f5f565b81010312610b95576116e3906121b9565b5f6101c1565b3d91506116c5565b634e487b7160e01b5f52604160045260245ffd5b805180835260209291819084018484015e5f828201840152601f01601f1916010190565b90602080835192838152019201905f5b8181106117465750505090565b8251845260209384019390920191600101611739565b80516001600160a01b03908116835260208083015182169084015260408083015182169084015260608083015190911690830152608090810151910152565b60a06101c0916117ac84825161175c565b6001600160801b0382602083015182815116828801528260208201511660c08801528260408201511660e0880152826060820151166101008801528260808201511661012088015201511661014085015260408101511515610160850152606081015161018085015260808101516101a08501520151910152565b60018060a01b03815116825260ff602082015116602083015260018060a01b03604082015116604083015260018060a01b0360608201511660608301526080810151608083015260018060a01b0360a08201511660a083015260c08101519061020060c0840152610220611aab611a92611986855161028061020089015260018060a01b0381511661048089015260a06118ed6118d5602084015160c06104a08d01526105408c0190611705565b60408401518b820361047f19016104c08d0152611705565b9160608101516104e08b015260808101516105008b015201519061047f19898203016105208a015260ff60f81b825116815260c061194f61193d602085015160e0602086015260e0850190611705565b60408501518482036040860152611705565b926060810151606084015260018060a01b03608082015116608084015260a081015160a084015201519060c0818403910152611729565b6020868101516001600160a01b0390811689870152604088015181166102408a0152606088015116610260890152608087015161028089015260a087015180516001600160c01b03166102a08a015201516001600160401b03166102c088015260c086015180516001600160a01b039081166102e08a01526020909101516001600160401b031661030089015260e087015181166103208901526101008701516103408901526101208701518116610360890152610140870151166103808801526101608601516103a08801526101808601516103c08801526101a086015115156103e08801526101c08601516104008801526101e08601516101ff1988830301610420890152611729565b6102008501518682036101ff1901610440880152611729565b92015161046084015260e08101519183810360e0850152602080845192838152019301905f5b818110611e155750505061010081015161010084015261012081015161012084015261014081015161014084015261016081015161016084015261018081015191838103610180850152602080845192838152019301905f5b818110611da55750505060018060a01b036101a0820151166101a08401526101c0810151918381036101c0850152602080845192838152019301905f5b818110611d65575050506101e00151916101e081830391015260018060a01b03825116815260018060a01b03602083015116602082015260018060a01b03604083015116604082015260018060a01b03606083015116606082015260018060a01b0360808301511660808201526001600160801b0360a08301511660a08201526001600160801b0360c08301511660c08201526001600160801b0360e08301511660e08201526001600160801b0361010083015116610100820152610120820151610120820152611c62611c4e6101408401516101c06101408501526101c0840190611729565b610160840151838203610160850152611729565b9161018081015192828103610180840152602080855192838152019401905f5b818110611c99575050506101a08091015191015290565b90919460206101c06001926001600160801b0360808a518051845260c08682015184815116888701526001600160401b038882015116604087015264ffffffffff604082015116606087015260ff6060820151168487015283810151151560a087015260a0810151151582870152015160e085015282606060408301518281511661010088015282898201511661012088015282604082015116610140880152015116610160850152826060820151166101808501520151166101a08201520196019101919091611c82565b909193602061024060019260608851805183528481015185840152611d926040820151604085019061179b565b0151610220820152019501929101611b67565b909193602061030060019260608851611dbf83825161175c565b611def8582015160a08501906001600160801b036040809280518552826020820151166020860152015116910152565b611e02604082015161010085019061179b565b01516102e0820152019501929101611b2a565b90919360206102e0600192611eb260a0895180518452858101511515868501526001600160401b036040820151166040850152611e75606082015160608601906001600160401b036020809260018060c01b038151168552015116910152565b611ea56080820151838601906001600160801b036040809280518552826020820151166020860152015116910152565b015161010083019061179b565b019501929101611ad1565b608081019081106001600160401b038211176116f157604052565b60e081019081106001600160401b038211176116f157604052565b604081019081106001600160401b038211176116f157604052565b60c081019081106001600160401b038211176116f157604052565b60a081019081106001600160401b038211176116f157604052565b606081019081106001600160401b038211176116f157604052565b90601f801991011681019081106001600160401b038211176116f157604052565b60405190611f8d82611ed8565b606060c0835f81528260208201528260408201525f838201525f60808201525f60a08201520152565b6040519061024082018281106001600160401b038211176116f1576040525f61022083604051611fe581611f0e565b838152606060208201526060604082015283606082015283608082015261200a611f80565b60a0820152815282602082015282604082015282606082015282608082015260405161203581611ef3565b83815283602082015260a082015260405161204f81611ef3565b83815283602082015260c08201528260e08201528261010082015282610120820152826101408201528261016082015282610180820152826101a0820152826101c082015260606101e082015260606102008201520152565b604051906101c082018281106001600160401b038211176116f1576040525f6101a0838281528260208201528260408201528260608201528260808201528260a08201528260c08201528260e082015282610100820152826101208201526060610140820152606061016082015260606101808201520152565b6040519061020082018281106001600160401b038211176116f157604052815f81525f60208201525f60408201525f60608201525f60808201525f60a082015261216a611fb6565b60c0820152606060e08201525f6101008201525f6101208201525f6101408201525f61016082015260606101808201525f6101a082015260606101c08201526101e06121b46120a8565b910152565b51908115158203610b9557565b51906001600160a01b0382168203610b9557565b6001600160401b0381116116f157601f01601f191660200190565b929192612201826121da565b9161220f6040519384611f5f565b829481845281830111610b95578281602093845f96015e010152565b9080601f83011215610b95578151612245926020016121f5565b90565b90602082820312610b955781516001600160401b038111610b9557612245920161222b565b519060ff82168203610b9557565b51906001600160801b0382168203610b9557565b51906001600160401b0382168203610b9557565b90816020910312610b9557516001600160601b0381168103610b955790565b6040808252600490820152637468697360e01b60608201526001600160a01b03909116602082015260800190565b6001600160401b0381116116f15760051b60200190565b8051156123145760200190565b634e487b7160e01b5f52603260045260245ffd5b80518210156123145760209160051b010190565b6040519061234982611ebd565b5f6060838281528260208201528260408201520152565b604080519091906123718382611f5f565b6001815291601f1901825f5b82811061238957505050565b60209061239461233c565b8282850101520161237d565b908160a0910312610b95576080604051916123ba83611f29565b6123c3816121c6565b83526123d1602082016121c6565b60208401526123e2604082016121c6565b60408401526123f3606082016121c6565b60608401520151608082015290565b6001600160a01b03169081158015612497575b61249157604051637c01394b60e11b81526001600160a01b03909116600482015290602090829060249082905afa5f9181612455575b5061224557505f90565b9091506020813d602011612489575b8161247160209383611f5f565b81010312610b9557612482906121b9565b905f61244b565b3d9150612464565b50505f90565b50813b15612415565b604051906124ad82611f29565b5f6080838281528260208201528260408201528260608201520152565b604051906124d782611f0e565b5f60a0836124e36124a0565b81526040516124f181611f0e565b838152836020820152836040820152836060820152836080820152838382015260208201528260408201528260608201528260808201520152565b6040519061253982611f44565b5f6040838281528260208201520152565b90816060910312610b9557612581604080519261256684611f44565b805184526125766020820161227b565b60208501520161227b565b604082015290565b6040519061259682611f0e565b815f81525f60208201525f60408201526040516125b281611ef3565b5f81525f602082015260608201526125c861252c565b608082015260a06121b46124ca565b9498979695909193986125e8612122565b6001600160a01b038481168083526040516399e9918360e01b815260048101829052929c90989091169590916020816024818a5afa908115610ba1575f91614a4d575b5060808d015260405160208101906126478161077889856122c2565b51902060405190632f0374dd60e21b825260048201526020816024818a5afa908115610ba1575f91614a1b575b506101608d01526001600160a01b031680151590816149ac575b50156136ba5750505050506020860190600182526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f91613680575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f91613646575b506001600160a01b0316606088015260405163e4baaddf60e01b8152602081600481875afa908115610ba1575f9161360c575b506001600160a01b031660a088018181526040516370a0823160e01b8152600481018690529091602090829060249082905afa908115610ba1575f916135da575b50610100890152604051634450bdef60e11b815290602082600481885afa8015610ba1575f906135a7575b6101208a015251604051635edec50d60e01b81526001600160a01b039182166004820152926020925083916024918391165afa908115610ba1575f9161356d575b5061350057505060a08401516001600160a01b0316906127f9611fb6565b926040516338d52e0f60e01b8152602081600481875afa908115610ba1575f916134c6575b506040516395d89b4160e01b81525f81600481885afa908115610ba1575f916134ac575b506040516306fdde0360e01b81525f81600481895afa908115610ba1575f91613492575b5060405163313ce56760e01b81526020816004818a5afa908115610ba1575f91613458575b50604051632ba9c2b360e21b8152906020826004818b5afa918215610ba1575f9261341c575b506128ba611f80565b505f8060405160208101906342580cb760e11b8252600481526128de602482611f5f565b51908b5afa906128ec614e7f565b91156133e157815182019360e08360208701960312610b955760208301516001600160f81b031981169690879003610b955760408401516001600160401b038111610b95578660206129409287010161222b565b9660608501516001600160401b038111610b95578760206129639288010161222b565b608086015160a08701516001600160a01b0381169190829003610b955760c08801519260e08901519b6001600160401b038d11610b95576129af60ff9c60206129ba9f8f9d0101614a7f565b956040519d8e611ed8565b8d5260208d015260408c015260608b015260808a015260a089015260c0880152604051976129e789611f0e565b60018060a01b031688526020880152604087015216606085015216608083015260a08201528452604051638da5cb5b60e01b8152602081600481875afa908115610ba1575f916133a7575b506001600160a01b031660208581019190915260405163e66f53b760e01b81529081600481875afa908115610ba1575f9161336d575b506001600160a01b031660408581019190915251630229549960e51b8152602081600481875afa908115610ba1575f91613333575b506001600160a01b031660608501526040516334cc866d60e21b8152602081600481875afa908115610ba1575f91613301575b50608085015260408051637cc4d9a160e01b81529081600481875afa908115610ba1575f916132e2575b5060a085015260408051633b1618dd60e11b81529081600481875afa908115610ba1575f91613289575b5060c0850152604051631c61872f60e31b8152602081600481875afa908115610ba1575f9161324f575b506001600160a01b031660e085015260405163ddca3f4360e01b8152602081600481875afa8015610ba1576001600160601b03915f91613230575b501661010085015260405163011a412160e61b8152602081600481875afa908115610ba1575f916131f6575b506001600160a01b031661012085015260405163388af5b560e01b8152602081600481875afa908115610ba1575f916131bc575b506001600160a01b03166101408501526040516318160ddd60e01b8152602081600481875afa908115610ba1575f9161318a575b5061016085015260405163568efc0760e01b8152602081600481875afa908115610ba1575f91613158575b506101808501526040516370a0823160e01b815261dead6004820152602081602481875afa908115610ba1575f91613126575b506102208501525f806040516020810190630872d2c560e21b825260048152612ca5602482611f5f565b5190865afa612cb2614e7f565b908061311a575b6130f1575b50604051630a17b31360e41b8152602081600481875afa908115610ba1575f916130bf575b50612ced81614eae565b6101e086019081525f5b82811061304c5750506040516333f91ebb60e01b81529050602081600481875afa908115610ba1575f9161301a575b50612d3081614eae565b9061020086019182525f5b818110612fa757505060c08701948552515192612d57846122f0565b94612d656040519687611f5f565b848652601f19612d74866122f0565b015f5b818110612f9057505060e088019586525f5b858110612d995750505050505050565b612da98161020084510151612328565b5190612db3612589565b91604051636638c7bb60e11b8152816004820152606081602481895afa908115610ba1575f91612f13575b5080516001600160b81b031684526020808201511515908501526040908101516001600160401b031684820152805163518df2eb60e11b8152600481018390529081602481895afa908115610ba1575f91612ee5575b506060848101919091526040516349e2903160e11b8152600481018390526001600160a01b0387166024820152919082806044810103816001600160a01b038c165afa938415610ba157612e9e888593600197612eb0965f91612eb7575b5060808501528b614b46565b60a08201528a5190610b4b8383612328565b5001612d89565b612ed8915060603d8111612ede575b612ed08183611f5f565b81019061254a565b5f612e92565b503d612ec6565b612f06915060403d8111612f0c575b612efe8183611f5f565b810190614e3f565b5f612e34565b503d612ef4565b90506060813d8211612f88575b81612f2d60609383611f5f565b81010312610b9557604051612f4181611f44565b8151906001600160b81b0382168203610b9557612f7d60406001600160401b039481948452612f72602082016121b9565b60208501520161228f565b828201529150612dde565b3d9150612f20565b602090612f9b612589565b82828b01015201612d77565b6040516362518ddf60e01b815260048101829052906020826024818a5afa8015610ba1575f90612fe8575b60019250612fe1828651612328565b5201612d3b565b506020823d8211613012575b8161300160209383611f5f565b81010312610b955760019151612fd2565b3d9150612ff4565b90506020813d602011613044575b8161303560209383611f5f565b81010312610b9557515f612d26565b3d9150613028565b60405163f7d1852160e01b815260048101829052906020826024818a5afa8015610ba1575f9061308d575b60019250613086828551612328565b5201612cf7565b506020823d82116130b7575b816130a660209383611f5f565b81010312610b955760019151613077565b3d9150613099565b90506020813d6020116130e9575b816130da60209383611f5f565b81010312610b9557515f612ce3565b3d91506130cd565b60016101a086015260208151918180820193849201010312610b9557516101c08501525f612cbe565b50602081511015612cb9565b90506020813d602011613150575b8161314160209383611f5f565b81010312610b9557515f612c7b565b3d9150613134565b90506020813d602011613182575b8161317360209383611f5f565b81010312610b9557515f612c48565b3d9150613166565b90506020813d6020116131b4575b816131a560209383611f5f565b81010312610b9557515f612c1d565b3d9150613198565b90506020813d6020116131ee575b816131d760209383611f5f565b81010312610b95576131e8906121c6565b5f612be9565b3d91506131ca565b90506020813d602011613228575b8161321160209383611f5f565b81010312610b9557613222906121c6565b5f612bb5565b3d9150613204565b613249915060203d6020116113c4576113b68183611f5f565b5f612b89565b90506020813d602011613281575b8161326a60209383611f5f565b81010312610b955761327b906121c6565b5f612b4e565b3d915061325d565b90506040813d6040116132da575b816132a460409383611f5f565b81010312610b95576132cf6020604051926132be84611ef3565b6132c7816121c6565b84520161228f565b60208201525f612b24565b3d9150613297565b6132fb915060403d604011612f0c57612efe8183611f5f565b5f612afa565b90506020813d60201161332b575b8161331c60209383611f5f565b81010312610b9557515f612ad0565b3d915061330f565b90506020813d602011613365575b8161334e60209383611f5f565b81010312610b955761335f906121c6565b5f612a9d565b3d9150613341565b90506020813d60201161339f575b8161338860209383611f5f565b81010312610b9557613399906121c6565b5f612a68565b3d915061337b565b90506020813d6020116133d9575b816133c260209383611f5f565b81010312610b95576133d3906121c6565b5f612a32565b3d91506133b5565b60405162461bcd60e51b8152602060048201526013602482015272195a5c0dcc4c911bdb585a5b8819985a5b1959606a1b6044820152606490fd5b9091506020813d602011613450575b8161343860209383611f5f565b81010312610b95576134499061226d565b905f6128b1565b3d915061342b565b90506020813d60201161348a575b8161347360209383611f5f565b81010312610b95576134849061226d565b5f61288b565b3d9150613466565b6134a691503d805f833e61162b8183611f5f565b5f612866565b6134c091503d805f833e61162b8183611f5f565b5f612842565b90506020813d6020116134f8575b816134e160209383611f5f565b81010312610b95576134f2906121c6565b5f61281e565b3d91506134d4565b600590526040516356c0757360e01b8152939493925060209150829060049082905afa908115610ba1575f9161353b575b5061014082015290565b90506020813d602011613565575b8161355660209383611f5f565b81010312610b9557515f613531565b3d9150613549565b90506020813d60201161359f575b8161358860209383611f5f565b81010312610b9557613599906121b9565b5f6127db565b3d915061357b565b506020823d6020116135d2575b816135c160209383611f5f565b81010312610b95576020915161279a565b3d91506135b4565b90506020813d602011613604575b816135f560209383611f5f565b81010312610b9557515f61276f565b3d91506135e8565b90506020813d60201161363e575b8161362760209383611f5f565b81010312610b9557613638906121c6565b5f61272e565b3d915061361a565b90506020813d602011613678575b8161366160209383611f5f565b81010312610b9557613672906121c6565b5f6126fb565b3d9150613654565b90506020813d6020116136b2575b8161369b60209383611f5f565b81010312610b95576136ac906121c6565b5f6126c6565b3d915061368e565b93979296945091929091906001600160a01b0316801515908161493d575b5015613a5a575050600260208801526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f91613a20575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f916139e6575b506001600160a01b0316606088015260405163b045ff5b60e01b815293602085600481875afa948515610ba1575f956139b2575b5061377e856122f0565b9361378c6040519586611f5f565b858552601f1961379b876122f0565b015f5b81811061396e57505061018089019485525f5b8681106137c2575050505050505050565b604051631f1a892160e11b81526004810182905260a081602481865afa908115610ba1575f91613940575b506040516020810190613800828461175c565b60a0815261380f60c082611f5f565b519020908061381f848a51612328565b51526040516349e2903160e11b8152600481018390526001600160a01b0386166024820152606081806044810103816001600160a01b038c165afa908115610ba1576138a19361388b92868c8b945f93613917575b506020916138829151612328565b51015289614b46565b6040613898858b51612328565b51015284614ddd565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f906138e5575b6001925060606138dc838a51612328565b510152016137b1565b506020823d821161390f575b816138fe60209383611f5f565b81010312610b9557600191516138cb565b3d91506138f1565b6138829193509161393760209360603d8111612ede57612ed08183611f5f565b93915091613874565b613961915060a03d8111613967575b6139598183611f5f565b8101906123a0565b5f6137ed565b503d61394f565b60209060405161397d81611ebd565b6139856124a0565b815261398f61252c565b8382015261399b6124ca565b60408201525f606082015282828a0101520161379e565b9094506020813d6020116139de575b816139ce60209383611f5f565b81010312610b955751935f613774565b3d91506139c1565b90506020813d602011613a18575b81613a0160209383611f5f565b81010312610b9557613a12906121c6565b5f613740565b3d91506139f4565b90506020813d602011613a52575b81613a3b60209383611f5f565b81010312610b9557613a4c906121c6565b5f61370b565b3d9150613a2e565b9194929392916001600160a01b031680151590816148ce575b5015613e315750600360208801526040516307f1b29b60e11b8152602081600481865afa908115610ba1575f91613df7575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481865afa908115610ba1575f91613dbd575b506001600160a01b03166060880152604051630399e3a560e41b8152602081600481865afa908115610ba1575f91613d83575b506001600160a01b03166101a088015260405163ace48b4560e01b815293602085600481865afa948515610ba1575f95613d4f575b50613b4c856122f0565b93613b5a6040519586611f5f565b858552601f19613b69876122f0565b015f5b818110613d195750506101c089019485525f5b868110613b90575050505050505050565b60405163779a968360e01b815260048101829052602081602481895afa908115610ba1575f91613ce8575b5080613bc8838951612328565b5152604051630dd5aa9b60e31b8152600481018290526020816024818a5afa8015610ba15785915f91613cb2575b5091613c12926020613c09868c51612328565b51015284614b46565b6040613c1f838951612328565b510152613c3c6040613c32838951612328565b5101515185614ddd565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f90613c80575b600192506060613c77838a51612328565b51015201613b7f565b506020823d8211613caa575b81613c9960209383611f5f565b81010312610b955760019151613c66565b3d9150613c8c565b9150506020813d8211613ce0575b81613ccd60209383611f5f565b81010312610b9557518490613c12613bf6565b3d9150613cc0565b90506020813d8211613d11575b81613d0260209383611f5f565b81010312610b9557515f613bbb565b3d9150613cf5565b602090604051613d2881611ebd565b5f81525f83820152613d386124ca565b60408201525f606082015282828a01015201613b6c565b9094506020813d602011613d7b575b81613d6b60209383611f5f565b81010312610b955751935f613b42565b3d9150613d5e565b90506020813d602011613db5575b81613d9e60209383611f5f565b81010312610b9557613daf906121c6565b5f613b0d565b3d9150613d91565b90506020813d602011613def575b81613dd860209383611f5f565b81010312610b9557613de9906121c6565b5f613ada565b3d9150613dcb565b90506020813d602011613e29575b81613e1260209383611f5f565b81010312610b9557613e23906121c6565b5f613aa5565b3d9150613e05565b9194509150613e409250612402565b156148bc5760046020840152613e546120a8565b6040516307f1b29b60e11b8152602081600481865afa908115610ba1575f91614882575b506001600160a01b031681526040516338d52e0f60e01b8152602081600481865afa908115610ba1575f91614848575b506001600160a01b031660208281019190915260405163388af5b560e01b8152929083600481845afa928315610ba1575f9361480c575b506001600160a01b039092166040828101918252516339b900a760e11b8152909290602081600481855afa908115610ba1575f916147d2575b506001600160a01b031660608301908152604051636d35302960e11b8152602081600481865afa908115610ba1575f91614798575b506001600160a01b03166080840152604051634844f97b60e01b8152602081600481865afa8015610ba1575f90614758575b6001600160801b031660a08501525060405163d978fcf960e01b8152602081600481865afa8015610ba1575f90614718575b6001600160801b031660c0850152506040516354b542cd60e01b8152602081600481865afa8015610ba1575f906146d8575b6001600160801b031660e085015250604051633ee02e4b60e21b8152602081600481865afa8015610ba1575f90614698575b6001600160801b03166101008501525060405163a8095fe360e01b8152602081600481865afa5f9181614664575b5061465957506040516220871b60e91b8152602081600481865afa908115610ba1575f91614627575b506101208401525b604051634a41d89d60e01b81525f81600481865afa908115610ba1575f9161460d575b50806101408501525160405190630102263b60e11b825260048201525f81602481865afa908115610ba1575f916145eb575b5061016084015260405163ace48b4560e01b815290602082600481865afa918215610ba1575f926145b7575b506140ff826122f0565b9061410d6040519283611f5f565b828252601f1961411c846122f0565b015f5b8181106145745750506101808501918252516001600160a01b0316905f5b838110614173575050426101a08501525050506101e08401819052516001600160a01b0390811660408501529051166060830152565b60405163779a968360e01b81526004810182905290602082602481895afa918215610ba1575f92614541575b506141a8614b01565b604051636972bc9160e01b81526004810184905260e0816024818b5afa8015610ba1575f905f925f915f915f915f915f9161448d575b5060c0880152151560a08701521515608086015260ff16606085015264ffffffffff1660408401526001600160401b0390911660208301526001600160801b0316815261422961233c565b6040516349e2903160e11b815284600482015288602482015260c0816044818a5afa8015610ba1575f905f905f935f916143fd575b50906001600160801b0380948180941660608801521660408601521660208401521681526040519063ead29b0b60e01b82528460048301526101a0826024818a5afa928315610ba1575f925f946142fe575b506142f7936001600160801b038694600198948294604051966142d288611f29565b875260208701526040860152166060840152166080820152855190610b4b8383612328565b500161413d565b9591925092506101a0853d82116143f5575b8161431e6101a09383611f5f565b81010312610b955761432f8561227b565b5061433c6020860161227b565b6143486040870161227b565b936143556060880161227b565b5061436260808801614b37565b5061436f60a08801614b37565b5061437c60c08801614b37565b5061438960e08801614b37565b506143976101008801614b37565b506143a56101208801614b37565b506143b36101408801614b37565b5061016087015163ffffffff811603610b95576001600160801b036142f795879582946143e561018060019c0161226d565b50919750949850945050906142b0565b3d9150614310565b935050505060c0813d8211614485575b8161441a60c09383611f5f565b81010312610b9557806001600160801b03614435819361227b565b816144426020850161227b565b93816144506040830161227b565b9361447660a06144626060860161227b565b9461446f6080820161227b565b500161227b565b5095939193945050945061425e565b3d915061440d565b965050505050505060e0813d8211614539575b816144ad60e09383611f5f565b81010312610b95576144be8161227b565b906144cb6020820161228f565b90604081015164ffffffffff81168103610b955764ffffffffff8260ff6001600160801b039661450560606001600160401b03970161226d565b92614512608082016121b9565b9160c061452160a084016121b9565b920151909896949291909350939650935093966141de565b3d91506144a0565b9091506020813d821161456c575b8161455c60209383611f5f565b81010312610b955751905f61419f565b3d915061454f565b60209060405161458381611f29565b5f815261458e614b01565b8382015261459a61233c565b60408201525f60608201525f60808201528282870101520161411f565b9091506020813d6020116145e3575b816145d360209383611f5f565b81010312610b955751905f6140f5565b3d91506145c6565b61460791503d805f833e6145ff8183611f5f565b810190614adc565b5f6140c9565b61462191503d805f833e6145ff8183611f5f565b5f614097565b90506020813d602011614651575b8161464260209383611f5f565b81010312610b9557515f61406c565b3d9150614635565b610120840152614074565b9091506020813d602011614690575b8161468060209383611f5f565b81010312610b955751905f614043565b3d9150614673565b506020813d6020116146d0575b816146b260209383611f5f565b81010312610b95576146cb6001600160801b039161227b565b614015565b3d91506146a5565b506020813d602011614710575b816146f260209383611f5f565b81010312610b955761470b6001600160801b039161227b565b613fe3565b3d91506146e5565b506020813d602011614750575b8161473260209383611f5f565b81010312610b955761474b6001600160801b039161227b565b613fb1565b3d9150614725565b506020813d602011614790575b8161477260209383611f5f565b81010312610b955761478b6001600160801b039161227b565b613f7f565b3d9150614765565b90506020813d6020116147ca575b816147b360209383611f5f565b81010312610b95576147c4906121c6565b5f613f4d565b3d91506147a6565b90506020813d602011614804575b816147ed60209383611f5f565b81010312610b95576147fe906121c6565b5f613f18565b3d91506147e0565b9092506020813d602011614840575b8161482860209383611f5f565b81010312610b9557614839906121c6565b915f613edf565b3d915061481b565b90506020813d60201161487a575b8161486360209383611f5f565b81010312610b9557614874906121c6565b5f613ea8565b3d9150614856565b90506020813d6020116148b4575b8161489d60209383611f5f565b81010312610b95576148ae906121c6565b5f613e78565b3d9150614890565b636364223f60e01b5f5260045260245ffd5b60249150602090604051928380926335abafe560e21b82528860048301525afa908115610ba1575f91614903575b505f613a73565b90506020813d602011614935575b8161491e60209383611f5f565b81010312610b955761492f906121b9565b5f6148fc565b3d9150614911565b602491506020906040519283809263230dbab560e01b82528a60048301525afa908115610ba1575f91614972575b505f6136d8565b90506020813d6020116149a4575b8161498d60209383611f5f565b81010312610b955761499e906121b9565b5f61496b565b3d9150614980565b6024915060209060405192838092632c77566560e01b82528c60048301525afa908115610ba1575f916149e1575b505f61268e565b90506020813d602011614a13575b816149fc60209383611f5f565b81010312610b9557614a0d906121b9565b5f6149da565b3d91506149ef565b90506020813d602011614a45575b81614a3660209383611f5f565b81010312610b9557515f612674565b3d9150614a29565b90506020813d602011614a77575b81614a6860209383611f5f565b81010312610b9557515f61262b565b3d9150614a5b565b9080601f83011215610b95578151614a96816122f0565b92614aa46040519485611f5f565b81845260208085019260051b820101928311610b9557602001905b828210614acc5750505090565b8151815260209182019101614abf565b90602082820312610b955781516001600160401b038111610b95576122459201614a7f565b60405190614b0e82611ed8565b5f60c0838281528260208201528260408201528260608201528260808201528260a08201520152565b519061ffff82168203610b9557565b929190614b516124ca565b604051632c3c915760e01b81526004810183905290946001600160a01b03169060a081602481855afa908115610ba1575f91614dbe575b508552604051632e3071cd60e11b81526004810183905260c081602481855afa908115610ba1575f91614d1b575b506044916060916020880152604051928380926349e2903160e11b825286600483015261dead60248301525afa908115610ba1575f91614cfc575b505160a08501528351604001516001600160a01b031680614c90575b508351606001516001600160a01b0392831692168214614c2b575050565b6020906024604051809481936301977b5760e01b835260048301525afa908115610ba1575f91614c5e575b506080830152565b90506020813d602011614c88575b81614c7960209383611f5f565b81010312610b9557515f614c56565b3d9150614c6c565b60206004916040519283809263501ad8ff60e11b82525afa5f9181614cc8575b5015614c0d576001604086015260608501525f614c0d565b9091506020813d602011614cf4575b81614ce460209383611f5f565b81010312610b955751905f614cb0565b3d9150614cd7565b614d15915060603d606011612ede57612ed08183611f5f565b5f614bf1565b905060c0813d60c011614db6575b81614d3660c09383611f5f565b81010312610b9557604491606091614da960a060405192614d5684611f0e565b614d5f8161227b565b8452614d6d6020820161227b565b6020850152614d7e6040820161227b565b6040850152614d8e86820161227b565b86850152614d9e6080820161227b565b60808501520161227b565b60a0820152915091614bb6565b3d9150614d29565b614dd7915060a03d60a011613967576139598183611f5f565b5f614b88565b90614e2860405191602083019360e08552601161010085015270746869732f6d61726b6574506172616d7360781b61012085015260018060a01b03166040840152606083019061175c565b6101208152614e3961014082611f5f565b51902090565b90816040910312610b955760405190614e5782611ef3565b80516001600160c01b0381168103610b95578252614e779060200161228f565b602082015290565b3d15614ea9573d90614e90826121da565b91614e9e6040519384611f5f565b82523d5f602084013e565b606090565b90614eb8826122f0565b614ec56040519182611f5f565b8281528092614ed6601f19916122f0565b019060203691013756fea2646970667358221220c521a5c3f84fcf34da0c4516bd2508cde556f04ef0a482e38779f9ddece29ad364736f6c63430008240033';
