/** @internal Deployless `GetAccrualVaultV2` query ABI. */
export const abi = [
  {
    inputs: [
      {
        internalType: "address",
        name: "factory",
        type: "address",
      },
      {
        internalType: "address",
        name: "vault",
        type: "address",
      },
    ],
    name: "UnknownOfFactory",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "address",
        name: "adapter",
        type: "address",
      },
    ],
    name: "UnsupportedVaultV2Adapter",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "contract IVaultV2",
        name: "vault",
        type: "address",
      },
      {
        internalType: "contract IVaultV2Factory",
        name: "vaultV2Factory",
        type: "address",
      },
      {
        internalType: "contract IMorphoVaultV1AdapterFactory",
        name: "morphoVaultV1AdapterFactory",
        type: "address",
      },
      {
        internalType: "contract IMorphoMarketV1AdapterFactory",
        name: "morphoMarketV1AdapterFactory",
        type: "address",
      },
      {
        internalType: "contract IMorphoMarketV1AdapterV2Factory",
        name: "morphoMarketV1AdapterV2Factory",
        type: "address",
      },
      {
        internalType: "contract IMidnightAdapterFactory",
        name: "midnightAdapterFactory",
        type: "address",
      },
      {
        internalType: "contract IMorpho",
        name: "morpho",
        type: "address",
      },
      {
        internalType: "contract IAdaptiveCurveIrm",
        name: "adaptiveCurveIrm",
        type: "address",
      },
    ],
    name: "query",
    outputs: [
      {
        components: [
          {
            components: [
              {
                internalType: "address",
                name: "asset",
                type: "address",
              },
              {
                internalType: "string",
                name: "symbol",
                type: "string",
              },
              {
                internalType: "string",
                name: "name",
                type: "string",
              },
              {
                internalType: "uint256",
                name: "decimals",
                type: "uint256",
              },
            ],
            internalType: "struct Token",
            name: "token",
            type: "tuple",
          },
          {
            internalType: "address",
            name: "asset",
            type: "address",
          },
          {
            internalType: "uint128",
            name: "_totalAssets",
            type: "uint128",
          },
          {
            internalType: "uint256",
            name: "totalSupply",
            type: "uint256",
          },
          {
            internalType: "uint256",
            name: "virtualShares",
            type: "uint256",
          },
          {
            internalType: "uint64",
            name: "maxRate",
            type: "uint64",
          },
          {
            internalType: "uint64",
            name: "lastUpdate",
            type: "uint64",
          },
          {
            internalType: "address",
            name: "liquidityAdapter",
            type: "address",
          },
          {
            internalType: "bytes",
            name: "liquidityData",
            type: "bytes",
          },
          {
            internalType: "bool",
            name: "isLiquidityAdapterKnown",
            type: "bool",
          },
          {
            components: [
              {
                internalType: "bytes32",
                name: "id",
                type: "bytes32",
              },
              {
                internalType: "uint256",
                name: "absoluteCap",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "relativeCap",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "allocation",
                type: "uint256",
              },
            ],
            internalType: "struct VaultV2Allocation[]",
            name: "liquidityAllocations",
            type: "tuple[]",
          },
          {
            internalType: "uint96",
            name: "performanceFee",
            type: "uint96",
          },
          {
            internalType: "uint96",
            name: "managementFee",
            type: "uint96",
          },
          {
            internalType: "address",
            name: "performanceFeeRecipient",
            type: "address",
          },
          {
            internalType: "address",
            name: "managementFeeRecipient",
            type: "address",
          },
          {
            internalType: "bool",
            name: "performanceFeeRecipientCanReceiveShares",
            type: "bool",
          },
          {
            internalType: "bool",
            name: "managementFeeRecipientCanReceiveShares",
            type: "bool",
          },
          {
            internalType: "uint256",
            name: "assetBalance",
            type: "uint256",
          },
          {
            internalType: "bool",
            name: "hasLiquidityAdapter",
            type: "bool",
          },
          {
            components: [
              {
                internalType: "address",
                name: "adapter",
                type: "address",
              },
              {
                internalType: "uint8",
                name: "adapterType",
                type: "uint8",
              },
              {
                internalType: "address",
                name: "parentVault",
                type: "address",
              },
              {
                internalType: "address",
                name: "skimRecipient",
                type: "address",
              },
              {
                internalType: "uint256",
                name: "forceDeallocatePenalty",
                type: "uint256",
              },
              {
                internalType: "address",
                name: "morphoVaultV1",
                type: "address",
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: "address",
                        name: "asset",
                        type: "address",
                      },
                      {
                        internalType: "string",
                        name: "symbol",
                        type: "string",
                      },
                      {
                        internalType: "string",
                        name: "name",
                        type: "string",
                      },
                      {
                        internalType: "uint256",
                        name: "decimals",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "decimalsOffset",
                        type: "uint256",
                      },
                      {
                        components: [
                          {
                            internalType: "bytes1",
                            name: "fields",
                            type: "bytes1",
                          },
                          {
                            internalType: "string",
                            name: "name",
                            type: "string",
                          },
                          {
                            internalType: "string",
                            name: "version",
                            type: "string",
                          },
                          {
                            internalType: "uint256",
                            name: "chainId",
                            type: "uint256",
                          },
                          {
                            internalType: "address",
                            name: "verifyingContract",
                            type: "address",
                          },
                          {
                            internalType: "bytes32",
                            name: "salt",
                            type: "bytes32",
                          },
                          {
                            internalType: "uint256[]",
                            name: "extensions",
                            type: "uint256[]",
                          },
                        ],
                        internalType: "struct Eip5267Domain",
                        name: "eip5267Domain",
                        type: "tuple",
                      },
                    ],
                    internalType: "struct VaultV1Config",
                    name: "config",
                    type: "tuple",
                  },
                  {
                    internalType: "address",
                    name: "owner",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "curator",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "guardian",
                    type: "address",
                  },
                  {
                    internalType: "uint256",
                    name: "timelock",
                    type: "uint256",
                  },
                  {
                    components: [
                      {
                        internalType: "uint192",
                        name: "value",
                        type: "uint192",
                      },
                      {
                        internalType: "uint64",
                        name: "validAt",
                        type: "uint64",
                      },
                    ],
                    internalType: "struct PendingUint192",
                    name: "pendingTimelock",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        internalType: "address",
                        name: "value",
                        type: "address",
                      },
                      {
                        internalType: "uint64",
                        name: "validAt",
                        type: "uint64",
                      },
                    ],
                    internalType: "struct PendingAddress",
                    name: "pendingGuardian",
                    type: "tuple",
                  },
                  {
                    internalType: "address",
                    name: "pendingOwner",
                    type: "address",
                  },
                  {
                    internalType: "uint256",
                    name: "fee",
                    type: "uint256",
                  },
                  {
                    internalType: "address",
                    name: "feeRecipient",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "skimRecipient",
                    type: "address",
                  },
                  {
                    internalType: "uint256",
                    name: "totalSupply",
                    type: "uint256",
                  },
                  {
                    internalType: "uint256",
                    name: "lastTotalAssets",
                    type: "uint256",
                  },
                  {
                    internalType: "bool",
                    name: "hasLostAssets",
                    type: "bool",
                  },
                  {
                    internalType: "uint256",
                    name: "lostAssets",
                    type: "uint256",
                  },
                  {
                    internalType: "Id[]",
                    name: "supplyQueue",
                    type: "bytes32[]",
                  },
                  {
                    internalType: "Id[]",
                    name: "withdrawQueue",
                    type: "bytes32[]",
                  },
                  {
                    internalType: "uint256",
                    name: "deadShares",
                    type: "uint256",
                  },
                ],
                internalType: "struct VaultV1Response",
                name: "vaultV1",
                type: "tuple",
              },
              {
                components: [
                  {
                    internalType: "uint256",
                    name: "cap",
                    type: "uint256",
                  },
                  {
                    internalType: "bool",
                    name: "enabled",
                    type: "bool",
                  },
                  {
                    internalType: "uint64",
                    name: "removableAt",
                    type: "uint64",
                  },
                  {
                    components: [
                      {
                        internalType: "uint192",
                        name: "value",
                        type: "uint192",
                      },
                      {
                        internalType: "uint64",
                        name: "validAt",
                        type: "uint64",
                      },
                    ],
                    internalType: "struct PendingUint192",
                    name: "pendingCap",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        internalType: "uint256",
                        name: "supplyShares",
                        type: "uint256",
                      },
                      {
                        internalType: "uint128",
                        name: "borrowShares",
                        type: "uint128",
                      },
                      {
                        internalType: "uint128",
                        name: "collateral",
                        type: "uint128",
                      },
                    ],
                    internalType: "struct Position",
                    name: "position",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: "address",
                            name: "loanToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "collateralToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "oracle",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "irm",
                            type: "address",
                          },
                          {
                            internalType: "uint256",
                            name: "lltv",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MarketParams",
                        name: "marketParams",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "totalSupplyAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalSupplyShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastUpdate",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "fee",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct Market",
                        name: "market",
                        type: "tuple",
                      },
                      {
                        internalType: "bool",
                        name: "hasPrice",
                        type: "bool",
                      },
                      {
                        internalType: "uint256",
                        name: "price",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "rateAtTarget",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "deadSupplyShares",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketResponse",
                    name: "market",
                    type: "tuple",
                  },
                ],
                internalType: "struct VaultV1MarketAllocation[]",
                name: "vaultV1Allocations",
                type: "tuple[]",
              },
              {
                internalType: "uint256",
                name: "vaultV1Shares",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "vaultV1ParentAllocation",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "underlyingVaultV2Assets",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "adapterAbsoluteCap",
                type: "uint256",
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: "address",
                        name: "loanToken",
                        type: "address",
                      },
                      {
                        internalType: "address",
                        name: "collateralToken",
                        type: "address",
                      },
                      {
                        internalType: "address",
                        name: "oracle",
                        type: "address",
                      },
                      {
                        internalType: "address",
                        name: "irm",
                        type: "address",
                      },
                      {
                        internalType: "uint256",
                        name: "lltv",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketParams",
                    name: "marketParams",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        internalType: "uint256",
                        name: "supplyShares",
                        type: "uint256",
                      },
                      {
                        internalType: "uint128",
                        name: "borrowShares",
                        type: "uint128",
                      },
                      {
                        internalType: "uint128",
                        name: "collateral",
                        type: "uint128",
                      },
                    ],
                    internalType: "struct Position",
                    name: "position",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: "address",
                            name: "loanToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "collateralToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "oracle",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "irm",
                            type: "address",
                          },
                          {
                            internalType: "uint256",
                            name: "lltv",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MarketParams",
                        name: "marketParams",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "totalSupplyAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalSupplyShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastUpdate",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "fee",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct Market",
                        name: "market",
                        type: "tuple",
                      },
                      {
                        internalType: "bool",
                        name: "hasPrice",
                        type: "bool",
                      },
                      {
                        internalType: "uint256",
                        name: "price",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "rateAtTarget",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "deadSupplyShares",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketResponse",
                    name: "market",
                    type: "tuple",
                  },
                  {
                    internalType: "uint256",
                    name: "absoluteCap",
                    type: "uint256",
                  },
                ],
                internalType: "struct MarketV1Position[]",
                name: "marketV1Positions",
                type: "tuple[]",
              },
              {
                internalType: "address",
                name: "adaptiveCurveIrm",
                type: "address",
              },
              {
                components: [
                  {
                    internalType: "bytes32",
                    name: "marketId",
                    type: "bytes32",
                  },
                  {
                    internalType: "uint256",
                    name: "supplyShares",
                    type: "uint256",
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: "address",
                            name: "loanToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "collateralToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "oracle",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "irm",
                            type: "address",
                          },
                          {
                            internalType: "uint256",
                            name: "lltv",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MarketParams",
                        name: "marketParams",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "totalSupplyAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalSupplyShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastUpdate",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "fee",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct Market",
                        name: "market",
                        type: "tuple",
                      },
                      {
                        internalType: "bool",
                        name: "hasPrice",
                        type: "bool",
                      },
                      {
                        internalType: "uint256",
                        name: "price",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "rateAtTarget",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "deadSupplyShares",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketResponse",
                    name: "market",
                    type: "tuple",
                  },
                  {
                    internalType: "uint256",
                    name: "absoluteCap",
                    type: "uint256",
                  },
                ],
                internalType: "struct MarketV1V2Allocation[]",
                name: "marketV1V2Allocations",
                type: "tuple[]",
              },
              {
                components: [
                  {
                    internalType: "address",
                    name: "parentVault",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "asset",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "skimRecipient",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "midnight",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "enterGateFactory",
                    type: "address",
                  },
                  {
                    internalType: "uint128",
                    name: "maxTtm",
                    type: "uint128",
                  },
                  {
                    internalType: "uint128",
                    name: "minNetBuyRate",
                    type: "uint128",
                  },
                  {
                    internalType: "uint128",
                    name: "maxNetSellRate",
                    type: "uint128",
                  },
                  {
                    internalType: "uint128",
                    name: "shortfallAllowance",
                    type: "uint128",
                  },
                  {
                    internalType: "uint256[]",
                    name: "durations",
                    type: "uint256[]",
                  },
                  {
                    internalType: "uint256[]",
                    name: "durationAllocations",
                    type: "uint256[]",
                  },
                  {
                    components: [
                      {
                        internalType: "bytes32",
                        name: "id",
                        type: "bytes32",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "netCredit",
                            type: "uint128",
                          },
                          {
                            internalType: "uint64",
                            name: "netRate",
                            type: "uint64",
                          },
                          {
                            internalType: "uint40",
                            name: "maturity",
                            type: "uint40",
                          },
                          {
                            internalType: "uint8",
                            name: "index",
                            type: "uint8",
                          },
                          {
                            internalType: "bool",
                            name: "forceSellable",
                            type: "bool",
                          },
                          {
                            internalType: "bool",
                            name: "forceRemoved",
                            type: "bool",
                          },
                          {
                            internalType: "uint256",
                            name: "minForceSellPrice",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MidnightAdapterMarketData",
                        name: "marketData",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "credit",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "pendingFee",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastLossFactor",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastAccrual",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct MidnightAdapterPosition",
                        name: "position",
                        type: "tuple",
                      },
                      {
                        internalType: "uint128",
                        name: "lossFactor",
                        type: "uint128",
                      },
                      {
                        internalType: "uint128",
                        name: "withdrawable",
                        type: "uint128",
                      },
                    ],
                    internalType: "struct MidnightAdapterMarketResponse[]",
                    name: "markets",
                    type: "tuple[]",
                  },
                  {
                    internalType: "uint256",
                    name: "timestamp",
                    type: "uint256",
                  },
                ],
                internalType: "struct VaultV2MidnightAdapterResponse",
                name: "midnightAdapter",
                type: "tuple",
              },
            ],
            internalType: "struct AdapterResponse",
            name: "liquidityAdapterInfo",
            type: "tuple",
          },
          {
            components: [
              {
                internalType: "address",
                name: "adapter",
                type: "address",
              },
              {
                internalType: "uint8",
                name: "adapterType",
                type: "uint8",
              },
              {
                internalType: "address",
                name: "parentVault",
                type: "address",
              },
              {
                internalType: "address",
                name: "skimRecipient",
                type: "address",
              },
              {
                internalType: "uint256",
                name: "forceDeallocatePenalty",
                type: "uint256",
              },
              {
                internalType: "address",
                name: "morphoVaultV1",
                type: "address",
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: "address",
                        name: "asset",
                        type: "address",
                      },
                      {
                        internalType: "string",
                        name: "symbol",
                        type: "string",
                      },
                      {
                        internalType: "string",
                        name: "name",
                        type: "string",
                      },
                      {
                        internalType: "uint256",
                        name: "decimals",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "decimalsOffset",
                        type: "uint256",
                      },
                      {
                        components: [
                          {
                            internalType: "bytes1",
                            name: "fields",
                            type: "bytes1",
                          },
                          {
                            internalType: "string",
                            name: "name",
                            type: "string",
                          },
                          {
                            internalType: "string",
                            name: "version",
                            type: "string",
                          },
                          {
                            internalType: "uint256",
                            name: "chainId",
                            type: "uint256",
                          },
                          {
                            internalType: "address",
                            name: "verifyingContract",
                            type: "address",
                          },
                          {
                            internalType: "bytes32",
                            name: "salt",
                            type: "bytes32",
                          },
                          {
                            internalType: "uint256[]",
                            name: "extensions",
                            type: "uint256[]",
                          },
                        ],
                        internalType: "struct Eip5267Domain",
                        name: "eip5267Domain",
                        type: "tuple",
                      },
                    ],
                    internalType: "struct VaultV1Config",
                    name: "config",
                    type: "tuple",
                  },
                  {
                    internalType: "address",
                    name: "owner",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "curator",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "guardian",
                    type: "address",
                  },
                  {
                    internalType: "uint256",
                    name: "timelock",
                    type: "uint256",
                  },
                  {
                    components: [
                      {
                        internalType: "uint192",
                        name: "value",
                        type: "uint192",
                      },
                      {
                        internalType: "uint64",
                        name: "validAt",
                        type: "uint64",
                      },
                    ],
                    internalType: "struct PendingUint192",
                    name: "pendingTimelock",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        internalType: "address",
                        name: "value",
                        type: "address",
                      },
                      {
                        internalType: "uint64",
                        name: "validAt",
                        type: "uint64",
                      },
                    ],
                    internalType: "struct PendingAddress",
                    name: "pendingGuardian",
                    type: "tuple",
                  },
                  {
                    internalType: "address",
                    name: "pendingOwner",
                    type: "address",
                  },
                  {
                    internalType: "uint256",
                    name: "fee",
                    type: "uint256",
                  },
                  {
                    internalType: "address",
                    name: "feeRecipient",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "skimRecipient",
                    type: "address",
                  },
                  {
                    internalType: "uint256",
                    name: "totalSupply",
                    type: "uint256",
                  },
                  {
                    internalType: "uint256",
                    name: "lastTotalAssets",
                    type: "uint256",
                  },
                  {
                    internalType: "bool",
                    name: "hasLostAssets",
                    type: "bool",
                  },
                  {
                    internalType: "uint256",
                    name: "lostAssets",
                    type: "uint256",
                  },
                  {
                    internalType: "Id[]",
                    name: "supplyQueue",
                    type: "bytes32[]",
                  },
                  {
                    internalType: "Id[]",
                    name: "withdrawQueue",
                    type: "bytes32[]",
                  },
                  {
                    internalType: "uint256",
                    name: "deadShares",
                    type: "uint256",
                  },
                ],
                internalType: "struct VaultV1Response",
                name: "vaultV1",
                type: "tuple",
              },
              {
                components: [
                  {
                    internalType: "uint256",
                    name: "cap",
                    type: "uint256",
                  },
                  {
                    internalType: "bool",
                    name: "enabled",
                    type: "bool",
                  },
                  {
                    internalType: "uint64",
                    name: "removableAt",
                    type: "uint64",
                  },
                  {
                    components: [
                      {
                        internalType: "uint192",
                        name: "value",
                        type: "uint192",
                      },
                      {
                        internalType: "uint64",
                        name: "validAt",
                        type: "uint64",
                      },
                    ],
                    internalType: "struct PendingUint192",
                    name: "pendingCap",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        internalType: "uint256",
                        name: "supplyShares",
                        type: "uint256",
                      },
                      {
                        internalType: "uint128",
                        name: "borrowShares",
                        type: "uint128",
                      },
                      {
                        internalType: "uint128",
                        name: "collateral",
                        type: "uint128",
                      },
                    ],
                    internalType: "struct Position",
                    name: "position",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: "address",
                            name: "loanToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "collateralToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "oracle",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "irm",
                            type: "address",
                          },
                          {
                            internalType: "uint256",
                            name: "lltv",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MarketParams",
                        name: "marketParams",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "totalSupplyAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalSupplyShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastUpdate",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "fee",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct Market",
                        name: "market",
                        type: "tuple",
                      },
                      {
                        internalType: "bool",
                        name: "hasPrice",
                        type: "bool",
                      },
                      {
                        internalType: "uint256",
                        name: "price",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "rateAtTarget",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "deadSupplyShares",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketResponse",
                    name: "market",
                    type: "tuple",
                  },
                ],
                internalType: "struct VaultV1MarketAllocation[]",
                name: "vaultV1Allocations",
                type: "tuple[]",
              },
              {
                internalType: "uint256",
                name: "vaultV1Shares",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "vaultV1ParentAllocation",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "underlyingVaultV2Assets",
                type: "uint256",
              },
              {
                internalType: "uint256",
                name: "adapterAbsoluteCap",
                type: "uint256",
              },
              {
                components: [
                  {
                    components: [
                      {
                        internalType: "address",
                        name: "loanToken",
                        type: "address",
                      },
                      {
                        internalType: "address",
                        name: "collateralToken",
                        type: "address",
                      },
                      {
                        internalType: "address",
                        name: "oracle",
                        type: "address",
                      },
                      {
                        internalType: "address",
                        name: "irm",
                        type: "address",
                      },
                      {
                        internalType: "uint256",
                        name: "lltv",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketParams",
                    name: "marketParams",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        internalType: "uint256",
                        name: "supplyShares",
                        type: "uint256",
                      },
                      {
                        internalType: "uint128",
                        name: "borrowShares",
                        type: "uint128",
                      },
                      {
                        internalType: "uint128",
                        name: "collateral",
                        type: "uint128",
                      },
                    ],
                    internalType: "struct Position",
                    name: "position",
                    type: "tuple",
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: "address",
                            name: "loanToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "collateralToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "oracle",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "irm",
                            type: "address",
                          },
                          {
                            internalType: "uint256",
                            name: "lltv",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MarketParams",
                        name: "marketParams",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "totalSupplyAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalSupplyShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastUpdate",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "fee",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct Market",
                        name: "market",
                        type: "tuple",
                      },
                      {
                        internalType: "bool",
                        name: "hasPrice",
                        type: "bool",
                      },
                      {
                        internalType: "uint256",
                        name: "price",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "rateAtTarget",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "deadSupplyShares",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketResponse",
                    name: "market",
                    type: "tuple",
                  },
                  {
                    internalType: "uint256",
                    name: "absoluteCap",
                    type: "uint256",
                  },
                ],
                internalType: "struct MarketV1Position[]",
                name: "marketV1Positions",
                type: "tuple[]",
              },
              {
                internalType: "address",
                name: "adaptiveCurveIrm",
                type: "address",
              },
              {
                components: [
                  {
                    internalType: "bytes32",
                    name: "marketId",
                    type: "bytes32",
                  },
                  {
                    internalType: "uint256",
                    name: "supplyShares",
                    type: "uint256",
                  },
                  {
                    components: [
                      {
                        components: [
                          {
                            internalType: "address",
                            name: "loanToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "collateralToken",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "oracle",
                            type: "address",
                          },
                          {
                            internalType: "address",
                            name: "irm",
                            type: "address",
                          },
                          {
                            internalType: "uint256",
                            name: "lltv",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MarketParams",
                        name: "marketParams",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "totalSupplyAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalSupplyShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowAssets",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "totalBorrowShares",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastUpdate",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "fee",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct Market",
                        name: "market",
                        type: "tuple",
                      },
                      {
                        internalType: "bool",
                        name: "hasPrice",
                        type: "bool",
                      },
                      {
                        internalType: "uint256",
                        name: "price",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "rateAtTarget",
                        type: "uint256",
                      },
                      {
                        internalType: "uint256",
                        name: "deadSupplyShares",
                        type: "uint256",
                      },
                    ],
                    internalType: "struct MarketResponse",
                    name: "market",
                    type: "tuple",
                  },
                  {
                    internalType: "uint256",
                    name: "absoluteCap",
                    type: "uint256",
                  },
                ],
                internalType: "struct MarketV1V2Allocation[]",
                name: "marketV1V2Allocations",
                type: "tuple[]",
              },
              {
                components: [
                  {
                    internalType: "address",
                    name: "parentVault",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "asset",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "skimRecipient",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "midnight",
                    type: "address",
                  },
                  {
                    internalType: "address",
                    name: "enterGateFactory",
                    type: "address",
                  },
                  {
                    internalType: "uint128",
                    name: "maxTtm",
                    type: "uint128",
                  },
                  {
                    internalType: "uint128",
                    name: "minNetBuyRate",
                    type: "uint128",
                  },
                  {
                    internalType: "uint128",
                    name: "maxNetSellRate",
                    type: "uint128",
                  },
                  {
                    internalType: "uint128",
                    name: "shortfallAllowance",
                    type: "uint128",
                  },
                  {
                    internalType: "uint256[]",
                    name: "durations",
                    type: "uint256[]",
                  },
                  {
                    internalType: "uint256[]",
                    name: "durationAllocations",
                    type: "uint256[]",
                  },
                  {
                    components: [
                      {
                        internalType: "bytes32",
                        name: "id",
                        type: "bytes32",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "netCredit",
                            type: "uint128",
                          },
                          {
                            internalType: "uint64",
                            name: "netRate",
                            type: "uint64",
                          },
                          {
                            internalType: "uint40",
                            name: "maturity",
                            type: "uint40",
                          },
                          {
                            internalType: "uint8",
                            name: "index",
                            type: "uint8",
                          },
                          {
                            internalType: "bool",
                            name: "forceSellable",
                            type: "bool",
                          },
                          {
                            internalType: "bool",
                            name: "forceRemoved",
                            type: "bool",
                          },
                          {
                            internalType: "uint256",
                            name: "minForceSellPrice",
                            type: "uint256",
                          },
                        ],
                        internalType: "struct MidnightAdapterMarketData",
                        name: "marketData",
                        type: "tuple",
                      },
                      {
                        components: [
                          {
                            internalType: "uint128",
                            name: "credit",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "pendingFee",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastLossFactor",
                            type: "uint128",
                          },
                          {
                            internalType: "uint128",
                            name: "lastAccrual",
                            type: "uint128",
                          },
                        ],
                        internalType: "struct MidnightAdapterPosition",
                        name: "position",
                        type: "tuple",
                      },
                      {
                        internalType: "uint128",
                        name: "lossFactor",
                        type: "uint128",
                      },
                      {
                        internalType: "uint128",
                        name: "withdrawable",
                        type: "uint128",
                      },
                    ],
                    internalType: "struct MidnightAdapterMarketResponse[]",
                    name: "markets",
                    type: "tuple[]",
                  },
                  {
                    internalType: "uint256",
                    name: "timestamp",
                    type: "uint256",
                  },
                ],
                internalType: "struct VaultV2MidnightAdapterResponse",
                name: "midnightAdapter",
                type: "tuple",
              },
            ],
            internalType: "struct AdapterResponse[]",
            name: "adapters",
            type: "tuple[]",
          },
          {
            internalType: "uint256",
            name: "deadShares",
            type: "uint256",
          },
          {
            internalType: "uint256",
            name: "deadAssets",
            type: "uint256",
          },
        ],
        internalType: "struct AccrualVaultV2Response",
        name: "res",
        type: "tuple",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** @internal Deployless `GetAccrualVaultV2` query bytecode. */
export const code =
  "0x60808060405234601557614e43908161001a8239f35b5f80fdfe60806040526004361015610011575f80fd5b5f3560e01c630f0d54d814610024575f80fd5b34610b9557610100366003190112610b95576004356001600160a01b0381169003610b95576024356001600160a01b0381169003610b95576044356001600160a01b0381169003610b95576064356001600160a01b0381169003610b95576084356001600160a01b0381169003610b955760a4356001600160a01b0381169003610b955760c4356001600160a01b0381169003610b955760e4356001600160a01b0381169003610b95576103606040526040516100e081611eb1565b5f8082526060602083018190526040830181905280830182905260809290925260a081905260c081905260e08190526101008190526101208190526101408190526101608190526101808290526101a08190526101c0919091526101e08190526102008190526102208190526102408190526102608190526102808190526102a08190526102c05261017061210f565b6102e0526060610300525f61032081905261034052604051635edec50d60e01b81526001600160a01b0360048035821690830152602090829060249082908235165afa908115610ba1575f916116b7575b501561168e576040516338d52e0f60e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611654575b506040516395d89b4160e01b81525f8160048181356001600160a01b03165afa908115610ba1575f9161163a575b506040516306fdde0360e01b8152905f8260048181356001600160a01b03165afa918215610ba1575f92611616575b5060405163313ce56760e01b81529160208360048181356001600160a01b03165afa918215610ba1575f926115da575b60ff93506040519461029386611eb1565b60018060a01b03168552602085015260408401521660608201526080526040516338d52e0f60e01b815260208160048160018060a01b038235165afa908115610ba1575f916115a0575b506001600160a01b0390811660a05260405163ce04bebb60e01b815290602090829060049082908235165afa8015610ba1575f90611560575b6001600160801b031660c052506040516318160ddd60e01b815260208160048181356001600160a01b03165afa908115610ba1575f9161152e575b5060e0526040516331c6651b60e21b815260208160048181356001600160a01b03165afa908115610ba1575f916114fc575b506101005260405163ece1d6e560e01b815260208160048181356001600160a01b03165afa8015610ba1575f906114bc575b6001600160401b0316610120525060405163c046371160e01b815260208160048181356001600160a01b03165afa8015610ba1575f9061147c575b6001600160401b0316610140525060405163ad468d1160e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611442575b506001600160a01b03908116610160526040516305c0524560e31b8152905f90829060049082908235165afa908115610ba1575f916113ea575b50610180526040516343bc43c160e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f916113cb575b50166101e05260405163537bfaeb60e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f9161139c575b50166102005260405163ed27f7c960e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611362575b506001600160a01b03908116610220526040516306d9a30160e41b815290602090829060049082908235165afa908115610ba1575f91611328575b506001600160a01b0316610240526101e0516001600160601b03161561132157610220516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112e7575b505b151561026052610200516001600160601b0316156112e057610240516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112a6575b505b15156102805260a0516040516370a0823160e01b81526001600160a01b0360048035821690830152909160209183916024918391165afa908115610ba1575f91611274575b506102a0526040516370a0823160e01b815261dead60048083019190915260209082906024908290356001600160a01b03165afa908115610ba1575f91611242575b50806102a060800152604051906303d1689d60e11b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91611210575b50610340526044356001600160a01b031615158061118f575b6084356001600160a01b031615158061110e575b6101605161071a906001600160a01b031660a4356123ef565b918080611101575b6110de578081156110d7575b80156110d0575b15156101a05215610eed57505061074a61234d565b6101c052610160516040516107c191602082019190610786908290610778906001600160a01b0316856122af565b03601f198101835282611f53565b5190206040519061079682611eb1565b81525f60208201525f60408201525f606082015261014060800151906107bb826122f4565b526122f4565b505b6101c051515f5b818110610d8757610160516001600160a01b031680610bf5575b50604051630b54457960e31b815260208160048181356001600160a01b03165afa908115610ba1575f91610bc3575b5061081d816122dd565b61082a6040519182611f53565b818152601f19610839836122dd565b015f5b818110610bac575050610300525f5b818110610ad857604051602081528061093b6080516102e0602084015260018060a01b0381511661030084015260606108b061089860208401516080610320880152610380870190611705565b60408401518682036102ff1901610340880152611705565b91015161036084015260a080516001600160a01b03908116604086015260c080516001600160801b0316606087015260e08051608088015261010080519488019490945261012080516001600160401b03908116938901939093526101405190921690870152610160519091169185019190915261018051848303601f190191850191909152611705565b6101a05115156101408301526101c051828203601f19016101608401528051808352602092830192909101905f5b818110610a9e57505050610a20906001600160601b0361016060800151166101808401526001600160601b0361018060800151166101a084015260018060a01b036101a060800151166101c084015260018060a01b036101c060800151166101e08401526101e06080015115156102008401526102006080015115156102208401526102206080015161024084015261024060800151151561026084015261026060800151601f1984830301610280850152611827565b61030051601f19838303016102a084015280518083526020600582901b8401810193928101925f918101905b838310610a6d57610320516102c0880152610340516102e088015286860387f35b919395509193602080610a8c600193601f198682030187528951611827565b97019301930190928695949293610a4c565b9193509160206080600192606087518051835284810151858401526040810151604084015201516060820152019401910191849392610969565b604051906313bd406b60e21b825280600483015260208260248160018060a01b03600435165afa918215610ba1575f92610b58575b50610b5181610b3c60019460e4359060c4359060a43590608435906064359060443590602435906004356125c4565b6103005190610b4b8383612315565b52612315565b500161084b565b91506020823d8211610b99575b81610b7260209383611f53565b81010312610b9557610b5181610b3c610b8c6001956121b3565b94505050610b0d565b5f80fd5b3d9150610b65565b6040513d5f823e3d90fd5b602090610bb761210f565b8282860101520161083c565b90506020813d602011610bed575b81610bde60209383611f53565b81010312610b95575181610813565b3d9150610bd1565b60016102c0526040516368c18beb60e01b81526004808201929092529060209082906024908290356001600160a01b03165afa908115610ba1575f91610d4d575b5080610d2e575b15610cf75761016080516102e080516001600160a01b03928316905251600460209182015291516040519283019291610c7d9183916107789116856122af565b51902060405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610cc5575b506102e05161016001525b806107e4565b90506020813d602011610cef575b81610ce060209383611f53565b81010312610b95575181610cb4565b3d9150610cd3565b610d2560e43560c43560a43560843560643560443560243560018060a01b0360e060800151166004356125c4565b6102e052610cbf565b5061016051610d48906001600160a01b031660a4356123ef565b610c3d565b90506020813d602011610d7f575b81610d6860209383611f53565b81010312610b9557610d79906121a6565b81610c36565b3d9150610d5b565b610d978161014060800151612315565b5190815160405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610ebc575b50602083015281516040519063a68bafa360e01b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610e8b575b5060408301528151916040519263c69507dd60e01b8452600484015260208360248160018060a01b03600435165afa928315610ba1575f93610e57575b509160606001930152016107ca565b92506020833d8211610e83575b81610e7160209383611f53565b81010312610b95579151916060610e48565b3d9150610e64565b90506020813d8211610eb4575b81610ea560209383611f53565b81010312610b9557515f610e0b565b3d9150610e98565b90506020813d8211610ee5575b81610ed660209383611f53565b81010312610b9557515f610dcf565b3d9150610ec9565b1561108f5750610f0c610100608001516020808251830101910161238d565b6101605160405163cc3802bf60e01b8152915f91839160a49183916001600160a01b0390911690610f4190600484019061175c565b5afa908115610ba1575f91610fff575b508051610f5d816122dd565b90610f6b6040519283611f53565b808252610f7a601f19916122dd565b015f5b818110610fe85750506101c0525f5b8151811015610fe15780610fda81610fa660019486612315565b5160405190610fb482611eb1565b81525f60208201525f60408201525f60608201526101406080015190610b4b8383612315565b5001610f8c565b50506107c3565b602090610ff3612329565b82828601015201610f7d565b90503d805f833e6110108183611f53565b810190602081830312610b95578051906001600160401b038211610b9557019080601f83011215610b95578151611046816122dd565b926110546040519485611f53565b81845260208085019260051b820101928311610b9557602001905b82821061107f575050505f610f51565b815181526020918201910161106f565b156107c35761109c61234d565b6101c052610160516040516110ca91602082019190610786908290610778906001600160a01b0316856122af565b506107c3565b5082610735565b508161072e565b61016051636364223f60e01b5f9081526001600160a01b03909116600452602490fd5b5061018051511515610722565b50610160516040516335abafe560e21b81526001600160a01b0391821660048201529060209082906024908290608435165afa908115610ba1575f91611155575b50610701565b90506020813d602011611187575b8161117060209383611f53565b81010312610b9557611181906121a6565b5f61114f565b3d9150611163565b5061016051604051632c77566560e01b81526001600160a01b0391821660048201529060209082906024908290604435165afa908115610ba1575f916111d6575b506106ed565b90506020813d602011611208575b816111f160209383611f53565b81010312610b9557611202906121a6565b5f6111d0565b3d91506111e4565b90506020813d60201161123a575b8161122b60209383611f53565b81010312610b9557515f6106d4565b3d915061121e565b90506020813d60201161126c575b8161125d60209383611f53565b81010312610b9557515f610697565b3d9150611250565b90506020813d60201161129e575b8161128f60209383611f53565b81010312610b9557515f610655565b3d9150611282565b90506020813d6020116112d8575b816112c160209383611f53565b81010312610b95576112d2906121a6565b5f61060e565b3d91506112b4565b6001610610565b90506020813d602011611319575b8161130260209383611f53565b81010312610b9557611313906121a6565b5f6105b0565b3d91506112f5565b60016105b2565b90506020813d60201161135a575b8161134360209383611f53565b81010312610b9557611354906121b3565b5f61054c565b3d9150611336565b90506020813d602011611394575b8161137d60209383611f53565b81010312610b955761138e906121b3565b5f610511565b3d9150611370565b6113be915060203d6020116113c4575b6113b68183611f53565b810190612290565b5f6104dd565b503d6113ac565b6113e4915060203d6020116113c4576113b68183611f53565b5f6104a1565b3d9150815f823e6113fb8282611f53565b6020818381010312610b95578051906001600160401b038211610b9557828101601f838301011215610b9557602061143c93820192808301519201016121e2565b5f610466565b90506020813d602011611474575b8161145d60209383611f53565b81010312610b955761146e906121b3565b5f61042c565b3d9150611450565b506020813d6020116114b4575b8161149660209383611f53565b81010312610b95576114af6001600160401b039161227c565b6103f0565b3d9150611489565b506020813d6020116114f4575b816114d660209383611f53565b81010312610b95576114ef6001600160401b039161227c565b6103b5565b3d91506114c9565b90506020813d602011611526575b8161151760209383611f53565b81010312610b9557515f610383565b3d915061150a565b90506020813d602011611558575b8161154960209383611f53565b81010312610b9557515f610351565b3d915061153c565b506020813d602011611598575b8161157a60209383611f53565b81010312610b95576115936001600160801b0391612268565b610316565b3d915061156d565b90506020813d6020116115d2575b816115bb60209383611f53565b81010312610b95576115cc906121b3565b5f6102dd565b3d91506115ae565b91506020833d60201161160e575b816115f560209383611f53565b81010312610b955761160860ff9361225a565b91610282565b3d91506115e8565b6116339192503d805f833e61162b8183611f53565b810190612235565b905f610252565b61164e91503d805f833e61162b8183611f53565b5f610223565b90506020813d602011611686575b8161166f60209383611f53565b81010312610b9557611680906121b3565b5f6101f5565b3d9150611662565b63634ba39d60e11b5f908152602480356001600160a01b03908116600490815235169052604490fd5b90506020813d6020116116e9575b816116d260209383611f53565b81010312610b95576116e3906121a6565b5f6101c1565b3d91506116c5565b634e487b7160e01b5f52604160045260245ffd5b805180835260209291819084018484015e5f828201840152601f01601f1916010190565b90602080835192838152019201905f5b8181106117465750505090565b8251845260209384019390920191600101611739565b80516001600160a01b03908116835260208083015182169084015260408083015182169084015260608083015190911690830152608090810151910152565b60a06101c0916117ac84825161175c565b6001600160801b0382602083015182815116828801528260208201511660c08801528260408201511660e0880152826060820151166101008801528260808201511661012088015201511661014085015260408101511515610160850152606081015161018085015260808101516101a08501520151910152565b60018060a01b03815116825260ff602082015116602083015260018060a01b03604082015116604083015260018060a01b0360608201511660608301526080810151608083015260018060a01b0360a08201511660a083015260c08101519061020060c0840152610220611aab611a92611986855161028061020089015260018060a01b0381511661048089015260a06118ed6118d5602084015160c06104a08d01526105408c0190611705565b60408401518b820361047f19016104c08d0152611705565b9160608101516104e08b015260808101516105008b015201519061047f19898203016105208a015260ff60f81b825116815260c061194f61193d602085015160e0602086015260e0850190611705565b60408501518482036040860152611705565b926060810151606084015260018060a01b03608082015116608084015260a081015160a084015201519060c0818403910152611729565b6020868101516001600160a01b0390811689870152604088015181166102408a0152606088015116610260890152608087015161028089015260a087015180516001600160c01b03166102a08a015201516001600160401b03166102c088015260c086015180516001600160a01b039081166102e08a01526020909101516001600160401b031661030089015260e087015181166103208901526101008701516103408901526101208701518116610360890152610140870151166103808801526101608601516103a08801526101808601516103c08801526101a086015115156103e08801526101c08601516104008801526101e08601516101ff1988830301610420890152611729565b6102008501518682036101ff1901610440880152611729565b92015161046084015260e08101519183810360e0850152602080845192838152019301905f5b818110611e095750505061010081015161010084015261012081015161012084015261014081015161014084015261016081015161016084015261018081015191838103610180850152602080845192838152019301905f5b818110611d995750505060018060a01b036101a0820151166101a08401526101c0810151918381036101c0850152602080845192838152019301905f5b818110611d59575050506101e00151916101e081830391015260018060a01b03825116815260018060a01b03602083015116602082015260018060a01b03604083015116604082015260018060a01b03606083015116606082015260018060a01b0360808301511660808201526001600160801b0360a08301511660a08201526001600160801b0360c08301511660c08201526001600160801b0360e08301511660e08201526001600160801b0361010083015116610100820152611c56611c426101208401516101a06101208501526101a0840190611729565b610140840151838203610140850152611729565b9161016081015192828103610160840152602080855192838152019401905f5b818110611c8d575050506101808091015191015290565b90919460206101c06001926001600160801b0360808a518051845260c08682015184815116888701526001600160401b038882015116604087015264ffffffffff604082015116606087015260ff6060820151168487015283810151151560a087015260a0810151151582870152015160e085015282606060408301518281511661010088015282898201511661012088015282604082015116610140880152015116610160850152826060820151166101808501520151166101a08201520196019101919091611c76565b909193602061024060019260608851805183528481015185840152611d866040820151604085019061179b565b0151610220820152019501929101611b67565b909193602061030060019260608851611db383825161175c565b611de38582015160a08501906001600160801b036040809280518552826020820151166020860152015116910152565b611df6604082015161010085019061179b565b01516102e0820152019501929101611b2a565b90919360206102e0600192611ea660a0895180518452858101511515868501526001600160401b036040820151166040850152611e69606082015160608601906001600160401b036020809260018060c01b038151168552015116910152565b611e996080820151838601906001600160801b036040809280518552826020820151166020860152015116910152565b015161010083019061179b565b019501929101611ad1565b608081019081106001600160401b038211176116f157604052565b60e081019081106001600160401b038211176116f157604052565b604081019081106001600160401b038211176116f157604052565b60c081019081106001600160401b038211176116f157604052565b60a081019081106001600160401b038211176116f157604052565b606081019081106001600160401b038211176116f157604052565b90601f801991011681019081106001600160401b038211176116f157604052565b60405190611f8182611ecc565b606060c0835f81528260208201528260408201525f838201525f60808201525f60a08201520152565b6040519061024082018281106001600160401b038211176116f1576040525f61022083604051611fd981611f02565b8381526060602082015260606040820152836060820152836080820152611ffe611f74565b60a0820152815282602082015282604082015282606082015282608082015260405161202981611ee7565b83815283602082015260a082015260405161204381611ee7565b83815283602082015260c08201528260e08201528261010082015282610120820152826101408201528261016082015282610180820152826101a0820152826101c082015260606101e082015260606102008201520152565b604051906101a082018281106001600160401b038211176116f1576040525f610180838281528260208201528260408201528260608201528260808201528260a08201528260c08201528260e0820152826101008201526060610120820152606061014082015260606101608201520152565b6040519061020082018281106001600160401b038211176116f157604052815f81525f60208201525f60408201525f60608201525f60808201525f60a0820152612157611faa565b60c0820152606060e08201525f6101008201525f6101208201525f6101408201525f61016082015260606101808201525f6101a082015260606101c08201526101e06121a161209c565b910152565b51908115158203610b9557565b51906001600160a01b0382168203610b9557565b6001600160401b0381116116f157601f01601f191660200190565b9291926121ee826121c7565b916121fc6040519384611f53565b829481845281830111610b95578281602093845f96015e010152565b9080601f83011215610b95578151612232926020016121e2565b90565b90602082820312610b955781516001600160401b038111610b95576122329201612218565b519060ff82168203610b9557565b51906001600160801b0382168203610b9557565b51906001600160401b0382168203610b9557565b90816020910312610b9557516001600160601b0381168103610b955790565b6040808252600490820152637468697360e01b60608201526001600160a01b03909116602082015260800190565b6001600160401b0381116116f15760051b60200190565b8051156123015760200190565b634e487b7160e01b5f52603260045260245ffd5b80518210156123015760209160051b010190565b6040519061233682611eb1565b5f6060838281528260208201528260408201520152565b6040805190919061235e8382611f53565b6001815291601f1901825f5b82811061237657505050565b602090612381612329565b8282850101520161236a565b908160a0910312610b95576080604051916123a783611f1d565b6123b0816121b3565b83526123be602082016121b3565b60208401526123cf604082016121b3565b60408401526123e0606082016121b3565b60608401520151608082015290565b6001600160a01b03169081158015612484575b61247e57604051637c01394b60e11b81526001600160a01b03909116600482015290602090829060249082905afa5f9181612442575b5061223257505f90565b9091506020813d602011612476575b8161245e60209383611f53565b81010312610b955761246f906121a6565b905f612438565b3d9150612451565b50505f90565b50813b15612402565b6040519061249a82611f1d565b5f6080838281528260208201528260408201528260608201520152565b604051906124c482611f02565b5f60a0836124d061248d565b81526040516124de81611f02565b838152836020820152836040820152836060820152836080820152838382015260208201528260408201528260608201528260808201520152565b6040519061252682611f38565b5f6040838281528260208201520152565b90816060910312610b955761256e604080519261255384611f38565b8051845261256360208201612268565b602085015201612268565b604082015290565b6040519061258382611f02565b815f81525f60208201525f604082015260405161259f81611ee7565b5f81525f602082015260608201526125b5612519565b608082015260a06121a16124b7565b9498979695909193986125d561210f565b6001600160a01b038481168083526040516399e9918360e01b815260048101829052929c90989091169590916020816024818a5afa908115610ba1575f9161497a575b5060808d015260405160208101906126348161077889856122af565b51902060405190632f0374dd60e21b825260048201526020816024818a5afa908115610ba1575f91614948575b506101608d01526001600160a01b031680151590816148d9575b50156136a75750505050506020860190600182526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f9161366d575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f91613633575b506001600160a01b0316606088015260405163e4baaddf60e01b8152602081600481875afa908115610ba1575f916135f9575b506001600160a01b031660a088018181526040516370a0823160e01b8152600481018690529091602090829060249082905afa908115610ba1575f916135c7575b50610100890152604051634450bdef60e11b815290602082600481885afa8015610ba1575f90613594575b6101208a015251604051635edec50d60e01b81526001600160a01b039182166004820152926020925083916024918391165afa908115610ba1575f9161355a575b506134ed57505060a08401516001600160a01b0316906127e6611faa565b926040516338d52e0f60e01b8152602081600481875afa908115610ba1575f916134b3575b506040516395d89b4160e01b81525f81600481885afa908115610ba1575f91613499575b506040516306fdde0360e01b81525f81600481895afa908115610ba1575f9161347f575b5060405163313ce56760e01b81526020816004818a5afa908115610ba1575f91613445575b50604051632ba9c2b360e21b8152906020826004818b5afa918215610ba1575f92613409575b506128a7611f74565b505f8060405160208101906342580cb760e11b8252600481526128cb602482611f53565b51908b5afa906128d9614dac565b91156133ce57815182019360e08360208701960312610b955760208301516001600160f81b031981169690879003610b955760408401516001600160401b038111610b955786602061292d92870101612218565b9660608501516001600160401b038111610b955787602061295092880101612218565b608086015160a08701516001600160a01b0381169190829003610b955760c08801519260e08901519b6001600160401b038d11610b955761299c60ff9c60206129a79f8f9d01016149ac565b956040519d8e611ecc565b8d5260208d015260408c015260608b015260808a015260a089015260c0880152604051976129d489611f02565b60018060a01b031688526020880152604087015216606085015216608083015260a08201528452604051638da5cb5b60e01b8152602081600481875afa908115610ba1575f91613394575b506001600160a01b031660208581019190915260405163e66f53b760e01b81529081600481875afa908115610ba1575f9161335a575b506001600160a01b031660408581019190915251630229549960e51b8152602081600481875afa908115610ba1575f91613320575b506001600160a01b031660608501526040516334cc866d60e21b8152602081600481875afa908115610ba1575f916132ee575b50608085015260408051637cc4d9a160e01b81529081600481875afa908115610ba1575f916132cf575b5060a085015260408051633b1618dd60e11b81529081600481875afa908115610ba1575f91613276575b5060c0850152604051631c61872f60e31b8152602081600481875afa908115610ba1575f9161323c575b506001600160a01b031660e085015260405163ddca3f4360e01b8152602081600481875afa8015610ba1576001600160601b03915f9161321d575b501661010085015260405163011a412160e61b8152602081600481875afa908115610ba1575f916131e3575b506001600160a01b031661012085015260405163388af5b560e01b8152602081600481875afa908115610ba1575f916131a9575b506001600160a01b03166101408501526040516318160ddd60e01b8152602081600481875afa908115610ba1575f91613177575b5061016085015260405163568efc0760e01b8152602081600481875afa908115610ba1575f91613145575b506101808501526040516370a0823160e01b815261dead6004820152602081602481875afa908115610ba1575f91613113575b506102208501525f806040516020810190630872d2c560e21b825260048152612c92602482611f53565b5190865afa612c9f614dac565b9080613107575b6130de575b50604051630a17b31360e41b8152602081600481875afa908115610ba1575f916130ac575b50612cda81614ddb565b6101e086019081525f5b8281106130395750506040516333f91ebb60e01b81529050602081600481875afa908115610ba1575f91613007575b50612d1d81614ddb565b9061020086019182525f5b818110612f9457505060c08701948552515192612d44846122dd565b94612d526040519687611f53565b848652601f19612d61866122dd565b015f5b818110612f7d57505060e088019586525f5b858110612d865750505050505050565b612d968161020084510151612315565b5190612da0612576565b91604051636638c7bb60e11b8152816004820152606081602481895afa908115610ba1575f91612f00575b5080516001600160b81b031684526020808201511515908501526040908101516001600160401b031684820152805163518df2eb60e11b8152600481018390529081602481895afa908115610ba1575f91612ed2575b506060848101919091526040516349e2903160e11b8152600481018390526001600160a01b0387166024820152919082806044810103816001600160a01b038c165afa938415610ba157612e8b888593600197612e9d965f91612ea4575b5060808501528b614a73565b60a08201528a5190610b4b8383612315565b5001612d76565b612ec5915060603d8111612ecb575b612ebd8183611f53565b810190612537565b5f612e7f565b503d612eb3565b612ef3915060403d8111612ef9575b612eeb8183611f53565b810190614d6c565b5f612e21565b503d612ee1565b90506060813d8211612f75575b81612f1a60609383611f53565b81010312610b9557604051612f2e81611f38565b8151906001600160b81b0382168203610b9557612f6a60406001600160401b039481948452612f5f602082016121a6565b60208501520161227c565b828201529150612dcb565b3d9150612f0d565b602090612f88612576565b82828b01015201612d64565b6040516362518ddf60e01b815260048101829052906020826024818a5afa8015610ba1575f90612fd5575b60019250612fce828651612315565b5201612d28565b506020823d8211612fff575b81612fee60209383611f53565b81010312610b955760019151612fbf565b3d9150612fe1565b90506020813d602011613031575b8161302260209383611f53565b81010312610b9557515f612d13565b3d9150613015565b60405163f7d1852160e01b815260048101829052906020826024818a5afa8015610ba1575f9061307a575b60019250613073828551612315565b5201612ce4565b506020823d82116130a4575b8161309360209383611f53565b81010312610b955760019151613064565b3d9150613086565b90506020813d6020116130d6575b816130c760209383611f53565b81010312610b9557515f612cd0565b3d91506130ba565b60016101a086015260208151918180820193849201010312610b9557516101c08501525f612cab565b50602081511015612ca6565b90506020813d60201161313d575b8161312e60209383611f53565b81010312610b9557515f612c68565b3d9150613121565b90506020813d60201161316f575b8161316060209383611f53565b81010312610b9557515f612c35565b3d9150613153565b90506020813d6020116131a1575b8161319260209383611f53565b81010312610b9557515f612c0a565b3d9150613185565b90506020813d6020116131db575b816131c460209383611f53565b81010312610b95576131d5906121b3565b5f612bd6565b3d91506131b7565b90506020813d602011613215575b816131fe60209383611f53565b81010312610b955761320f906121b3565b5f612ba2565b3d91506131f1565b613236915060203d6020116113c4576113b68183611f53565b5f612b76565b90506020813d60201161326e575b8161325760209383611f53565b81010312610b9557613268906121b3565b5f612b3b565b3d915061324a565b90506040813d6040116132c7575b8161329160409383611f53565b81010312610b95576132bc6020604051926132ab84611ee7565b6132b4816121b3565b84520161227c565b60208201525f612b11565b3d9150613284565b6132e8915060403d604011612ef957612eeb8183611f53565b5f612ae7565b90506020813d602011613318575b8161330960209383611f53565b81010312610b9557515f612abd565b3d91506132fc565b90506020813d602011613352575b8161333b60209383611f53565b81010312610b955761334c906121b3565b5f612a8a565b3d915061332e565b90506020813d60201161338c575b8161337560209383611f53565b81010312610b9557613386906121b3565b5f612a55565b3d9150613368565b90506020813d6020116133c6575b816133af60209383611f53565b81010312610b95576133c0906121b3565b5f612a1f565b3d91506133a2565b60405162461bcd60e51b8152602060048201526013602482015272195a5c0dcc4c911bdb585a5b8819985a5b1959606a1b6044820152606490fd5b9091506020813d60201161343d575b8161342560209383611f53565b81010312610b95576134369061225a565b905f61289e565b3d9150613418565b90506020813d602011613477575b8161346060209383611f53565b81010312610b95576134719061225a565b5f612878565b3d9150613453565b61349391503d805f833e61162b8183611f53565b5f612853565b6134ad91503d805f833e61162b8183611f53565b5f61282f565b90506020813d6020116134e5575b816134ce60209383611f53565b81010312610b95576134df906121b3565b5f61280b565b3d91506134c1565b600590526040516356c0757360e01b8152939493925060209150829060049082905afa908115610ba1575f91613528575b5061014082015290565b90506020813d602011613552575b8161354360209383611f53565b81010312610b9557515f61351e565b3d9150613536565b90506020813d60201161358c575b8161357560209383611f53565b81010312610b9557613586906121a6565b5f6127c8565b3d9150613568565b506020823d6020116135bf575b816135ae60209383611f53565b81010312610b955760209151612787565b3d91506135a1565b90506020813d6020116135f1575b816135e260209383611f53565b81010312610b9557515f61275c565b3d91506135d5565b90506020813d60201161362b575b8161361460209383611f53565b81010312610b9557613625906121b3565b5f61271b565b3d9150613607565b90506020813d602011613665575b8161364e60209383611f53565b81010312610b955761365f906121b3565b5f6126e8565b3d9150613641565b90506020813d60201161369f575b8161368860209383611f53565b81010312610b9557613699906121b3565b5f6126b3565b3d915061367b565b93979296945091929091906001600160a01b0316801515908161486a575b5015613a47575050600260208801526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f91613a0d575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f916139d3575b506001600160a01b0316606088015260405163b045ff5b60e01b815293602085600481875afa948515610ba1575f9561399f575b5061376b856122dd565b936137796040519586611f53565b858552601f19613788876122dd565b015f5b81811061395b57505061018089019485525f5b8681106137af575050505050505050565b604051631f1a892160e11b81526004810182905260a081602481865afa908115610ba1575f9161392d575b5060405160208101906137ed828461175c565b60a081526137fc60c082611f53565b519020908061380c848a51612315565b51526040516349e2903160e11b8152600481018390526001600160a01b0386166024820152606081806044810103816001600160a01b038c165afa908115610ba15761388e9361387892868c8b945f93613904575b5060209161386f9151612315565b51015289614a73565b6040613885858b51612315565b51015284614d0a565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f906138d2575b6001925060606138c9838a51612315565b5101520161379e565b506020823d82116138fc575b816138eb60209383611f53565b81010312610b9557600191516138b8565b3d91506138de565b61386f9193509161392460209360603d8111612ecb57612ebd8183611f53565b93915091613861565b61394e915060a03d8111613954575b6139468183611f53565b81019061238d565b5f6137da565b503d61393c565b60209060405161396a81611eb1565b61397261248d565b815261397c612519565b838201526139886124b7565b60408201525f606082015282828a0101520161378b565b9094506020813d6020116139cb575b816139bb60209383611f53565b81010312610b955751935f613761565b3d91506139ae565b90506020813d602011613a05575b816139ee60209383611f53565b81010312610b95576139ff906121b3565b5f61372d565b3d91506139e1565b90506020813d602011613a3f575b81613a2860209383611f53565b81010312610b9557613a39906121b3565b5f6136f8565b3d9150613a1b565b9194929392916001600160a01b031680151590816147fb575b5015613e1e5750600360208801526040516307f1b29b60e11b8152602081600481865afa908115610ba1575f91613de4575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481865afa908115610ba1575f91613daa575b506001600160a01b03166060880152604051630399e3a560e41b8152602081600481865afa908115610ba1575f91613d70575b506001600160a01b03166101a088015260405163ace48b4560e01b815293602085600481865afa948515610ba1575f95613d3c575b50613b39856122dd565b93613b476040519586611f53565b858552601f19613b56876122dd565b015f5b818110613d065750506101c089019485525f5b868110613b7d575050505050505050565b60405163779a968360e01b815260048101829052602081602481895afa908115610ba1575f91613cd5575b5080613bb5838951612315565b5152604051630dd5aa9b60e31b8152600481018290526020816024818a5afa8015610ba15785915f91613c9f575b5091613bff926020613bf6868c51612315565b51015284614a73565b6040613c0c838951612315565b510152613c296040613c1f838951612315565b5101515185614d0a565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f90613c6d575b600192506060613c64838a51612315565b51015201613b6c565b506020823d8211613c97575b81613c8660209383611f53565b81010312610b955760019151613c53565b3d9150613c79565b9150506020813d8211613ccd575b81613cba60209383611f53565b81010312610b9557518490613bff613be3565b3d9150613cad565b90506020813d8211613cfe575b81613cef60209383611f53565b81010312610b9557515f613ba8565b3d9150613ce2565b602090604051613d1581611eb1565b5f81525f83820152613d256124b7565b60408201525f606082015282828a01015201613b59565b9094506020813d602011613d68575b81613d5860209383611f53565b81010312610b955751935f613b2f565b3d9150613d4b565b90506020813d602011613da2575b81613d8b60209383611f53565b81010312610b9557613d9c906121b3565b5f613afa565b3d9150613d7e565b90506020813d602011613ddc575b81613dc560209383611f53565b81010312610b9557613dd6906121b3565b5f613ac7565b3d9150613db8565b90506020813d602011613e16575b81613dff60209383611f53565b81010312610b9557613e10906121b3565b5f613a92565b3d9150613df2565b9194509150613e2d92506123ef565b156147e95760046020840152613e4161209c565b6040516307f1b29b60e11b8152602081600481865afa908115610ba1575f916147af575b506001600160a01b031681526040516338d52e0f60e01b8152602081600481865afa908115610ba1575f91614775575b506001600160a01b031660208281019190915260405163388af5b560e01b8152929083600481845afa928315610ba1575f93614739575b506001600160a01b039092166040828101918252516339b900a760e11b8152909290602081600481855afa908115610ba1575f916146ff575b506001600160a01b031660608301908152604051636d35302960e11b8152602081600481865afa908115610ba1575f916146c5575b506001600160a01b03166080840152604051634844f97b60e01b8152602081600481865afa8015610ba1575f90614685575b6001600160801b031660a08501525060405163d978fcf960e01b8152602081600481865afa8015610ba1575f90614645575b6001600160801b031660c0850152506040516354b542cd60e01b8152602081600481865afa8015610ba1575f90614605575b6001600160801b031660e085015250604051633ee02e4b60e21b8152602081600481865afa8015610ba1575f906145c5575b6001600160801b031661010085015250604051634a41d89d60e01b81525f81600481865afa908115610ba1575f916145ab575b50806101208501525160405190630102263b60e11b825260048201525f81602481865afa908115610ba1575f91614589575b5061014084015260405163ace48b4560e01b815290602082600481865afa918215610ba1575f92614555575b5061409d826122dd565b906140ab6040519283611f53565b828252601f196140ba846122dd565b015f5b8181106145125750506101608501918252516001600160a01b0316905f5b838110614111575050426101808501525050506101e08401819052516001600160a01b0390811660408501529051166060830152565b60405163779a968360e01b81526004810182905290602082602481895afa918215610ba1575f926144df575b50614146614a2e565b604051636972bc9160e01b81526004810184905260e0816024818b5afa8015610ba1575f905f925f915f915f915f915f9161442b575b5060c0880152151560a08701521515608086015260ff16606085015264ffffffffff1660408401526001600160401b0390911660208301526001600160801b031681526141c7612329565b6040516349e2903160e11b815284600482015288602482015260c0816044818a5afa8015610ba1575f905f905f935f9161439b575b50906001600160801b0380948180941660608801521660408601521660208401521681526040519063ead29b0b60e01b82528460048301526101a0826024818a5afa928315610ba1575f925f9461429c575b50614295936001600160801b0386946001989482946040519661427088611f1d565b875260208701526040860152166060840152166080820152855190610b4b8383612315565b50016140db565b9591925092506101a0853d8211614393575b816142bc6101a09383611f53565b81010312610b95576142cd85612268565b506142da60208601612268565b6142e660408701612268565b936142f360608801612268565b5061430060808801614a64565b5061430d60a08801614a64565b5061431a60c08801614a64565b5061432760e08801614a64565b506143356101008801614a64565b506143436101208801614a64565b506143516101408801614a64565b5061016087015163ffffffff811603610b95576001600160801b03614295958795829461438361018060019c0161225a565b509197509498509450509061424e565b3d91506142ae565b935050505060c0813d8211614423575b816143b860c09383611f53565b81010312610b9557806001600160801b036143d38193612268565b816143e060208501612268565b93816143ee60408301612268565b9361441460a061440060608601612268565b9461440d60808201612268565b5001612268565b509593919394505094506141fc565b3d91506143ab565b965050505050505060e0813d82116144d7575b8161444b60e09383611f53565b81010312610b955761445c81612268565b906144696020820161227c565b90604081015164ffffffffff81168103610b955764ffffffffff8260ff6001600160801b03966144a360606001600160401b03970161225a565b926144b0608082016121a6565b9160c06144bf60a084016121a6565b9201519098969492919093509396509350939661417c565b3d915061443e565b9091506020813d821161450a575b816144fa60209383611f53565b81010312610b955751905f61413d565b3d91506144ed565b60209060405161452181611f1d565b5f815261452c614a2e565b83820152614538612329565b60408201525f60608201525f6080820152828287010152016140bd565b9091506020813d602011614581575b8161457160209383611f53565b81010312610b955751905f614093565b3d9150614564565b6145a591503d805f833e61459d8183611f53565b810190614a09565b5f614067565b6145bf91503d805f833e61459d8183611f53565b5f614035565b506020813d6020116145fd575b816145df60209383611f53565b81010312610b95576145f86001600160801b0391612268565b614002565b3d91506145d2565b506020813d60201161463d575b8161461f60209383611f53565b81010312610b95576146386001600160801b0391612268565b613fd0565b3d9150614612565b506020813d60201161467d575b8161465f60209383611f53565b81010312610b95576146786001600160801b0391612268565b613f9e565b3d9150614652565b506020813d6020116146bd575b8161469f60209383611f53565b81010312610b95576146b86001600160801b0391612268565b613f6c565b3d9150614692565b90506020813d6020116146f7575b816146e060209383611f53565b81010312610b95576146f1906121b3565b5f613f3a565b3d91506146d3565b90506020813d602011614731575b8161471a60209383611f53565b81010312610b955761472b906121b3565b5f613f05565b3d915061470d565b9092506020813d60201161476d575b8161475560209383611f53565b81010312610b9557614766906121b3565b915f613ecc565b3d9150614748565b90506020813d6020116147a7575b8161479060209383611f53565b81010312610b95576147a1906121b3565b5f613e95565b3d9150614783565b90506020813d6020116147e1575b816147ca60209383611f53565b81010312610b95576147db906121b3565b5f613e65565b3d91506147bd565b636364223f60e01b5f5260045260245ffd5b60249150602090604051928380926335abafe560e21b82528860048301525afa908115610ba1575f91614830575b505f613a60565b90506020813d602011614862575b8161484b60209383611f53565b81010312610b955761485c906121a6565b5f614829565b3d915061483e565b602491506020906040519283809263230dbab560e01b82528a60048301525afa908115610ba1575f9161489f575b505f6136c5565b90506020813d6020116148d1575b816148ba60209383611f53565b81010312610b95576148cb906121a6565b5f614898565b3d91506148ad565b6024915060209060405192838092632c77566560e01b82528c60048301525afa908115610ba1575f9161490e575b505f61267b565b90506020813d602011614940575b8161492960209383611f53565b81010312610b955761493a906121a6565b5f614907565b3d915061491c565b90506020813d602011614972575b8161496360209383611f53565b81010312610b9557515f612661565b3d9150614956565b90506020813d6020116149a4575b8161499560209383611f53565b81010312610b9557515f612618565b3d9150614988565b9080601f83011215610b955781516149c3816122dd565b926149d16040519485611f53565b81845260208085019260051b820101928311610b9557602001905b8282106149f95750505090565b81518152602091820191016149ec565b90602082820312610b955781516001600160401b038111610b955761223292016149ac565b60405190614a3b82611ecc565b5f60c0838281528260208201528260408201528260608201528260808201528260a08201520152565b519061ffff82168203610b9557565b929190614a7e6124b7565b604051632c3c915760e01b81526004810183905290946001600160a01b03169060a081602481855afa908115610ba1575f91614ceb575b508552604051632e3071cd60e11b81526004810183905260c081602481855afa908115610ba1575f91614c48575b506044916060916020880152604051928380926349e2903160e11b825286600483015261dead60248301525afa908115610ba1575f91614c29575b505160a08501528351604001516001600160a01b031680614bbd575b508351606001516001600160a01b0392831692168214614b58575050565b6020906024604051809481936301977b5760e01b835260048301525afa908115610ba1575f91614b8b575b506080830152565b90506020813d602011614bb5575b81614ba660209383611f53565b81010312610b9557515f614b83565b3d9150614b99565b60206004916040519283809263501ad8ff60e11b82525afa5f9181614bf5575b5015614b3a576001604086015260608501525f614b3a565b9091506020813d602011614c21575b81614c1160209383611f53565b81010312610b955751905f614bdd565b3d9150614c04565b614c42915060603d606011612ecb57612ebd8183611f53565b5f614b1e565b905060c0813d60c011614ce3575b81614c6360c09383611f53565b81010312610b9557604491606091614cd660a060405192614c8384611f02565b614c8c81612268565b8452614c9a60208201612268565b6020850152614cab60408201612268565b6040850152614cbb868201612268565b86850152614ccb60808201612268565b608085015201612268565b60a0820152915091614ae3565b3d9150614c56565b614d04915060a03d60a011613954576139468183611f53565b5f614ab5565b90614d5560405191602083019360e08552601161010085015270746869732f6d61726b6574506172616d7360781b61012085015260018060a01b03166040840152606083019061175c565b6101208152614d6661014082611f53565b51902090565b90816040910312610b955760405190614d8482611ee7565b80516001600160c01b0381168103610b95578252614da49060200161227c565b602082015290565b3d15614dd6573d90614dbd826121c7565b91614dcb6040519384611f53565b82523d5f602084013e565b606090565b90614de5826122dd565b614df26040519182611f53565b8281528092614e03601f19916122dd565b019060203691013756fea26469706673582212202b5125709d26b0a6743f7f2eccc5dfadfee3c8ccb2de76f81e5b8a67b346a33664736f6c63430008240033";

/** @internal Deployless `GetAccrualVaultV2` query runtime bytecode. */
export const deployedCode =
  "0x60806040526004361015610011575f80fd5b5f3560e01c630f0d54d814610024575f80fd5b34610b9557610100366003190112610b95576004356001600160a01b0381169003610b95576024356001600160a01b0381169003610b95576044356001600160a01b0381169003610b95576064356001600160a01b0381169003610b95576084356001600160a01b0381169003610b955760a4356001600160a01b0381169003610b955760c4356001600160a01b0381169003610b955760e4356001600160a01b0381169003610b95576103606040526040516100e081611eb1565b5f8082526060602083018190526040830181905280830182905260809290925260a081905260c081905260e08190526101008190526101208190526101408190526101608190526101808290526101a08190526101c0919091526101e08190526102008190526102208190526102408190526102608190526102808190526102a08190526102c05261017061210f565b6102e0526060610300525f61032081905261034052604051635edec50d60e01b81526001600160a01b0360048035821690830152602090829060249082908235165afa908115610ba1575f916116b7575b501561168e576040516338d52e0f60e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611654575b506040516395d89b4160e01b81525f8160048181356001600160a01b03165afa908115610ba1575f9161163a575b506040516306fdde0360e01b8152905f8260048181356001600160a01b03165afa918215610ba1575f92611616575b5060405163313ce56760e01b81529160208360048181356001600160a01b03165afa918215610ba1575f926115da575b60ff93506040519461029386611eb1565b60018060a01b03168552602085015260408401521660608201526080526040516338d52e0f60e01b815260208160048160018060a01b038235165afa908115610ba1575f916115a0575b506001600160a01b0390811660a05260405163ce04bebb60e01b815290602090829060049082908235165afa8015610ba1575f90611560575b6001600160801b031660c052506040516318160ddd60e01b815260208160048181356001600160a01b03165afa908115610ba1575f9161152e575b5060e0526040516331c6651b60e21b815260208160048181356001600160a01b03165afa908115610ba1575f916114fc575b506101005260405163ece1d6e560e01b815260208160048181356001600160a01b03165afa8015610ba1575f906114bc575b6001600160401b0316610120525060405163c046371160e01b815260208160048181356001600160a01b03165afa8015610ba1575f9061147c575b6001600160401b0316610140525060405163ad468d1160e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611442575b506001600160a01b03908116610160526040516305c0524560e31b8152905f90829060049082908235165afa908115610ba1575f916113ea575b50610180526040516343bc43c160e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f916113cb575b50166101e05260405163537bfaeb60e11b815260208160048181356001600160a01b03165afa8015610ba1576001600160601b03915f9161139c575b50166102005260405163ed27f7c960e01b815260208160048181356001600160a01b03165afa908115610ba1575f91611362575b506001600160a01b03908116610220526040516306d9a30160e41b815290602090829060049082908235165afa908115610ba1575f91611328575b506001600160a01b0316610240526101e0516001600160601b03161561132157610220516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112e7575b505b151561026052610200516001600160601b0316156112e057610240516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610ba1575f916112a6575b505b15156102805260a0516040516370a0823160e01b81526001600160a01b0360048035821690830152909160209183916024918391165afa908115610ba1575f91611274575b506102a0526040516370a0823160e01b815261dead60048083019190915260209082906024908290356001600160a01b03165afa908115610ba1575f91611242575b50806102a060800152604051906303d1689d60e11b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91611210575b50610340526044356001600160a01b031615158061118f575b6084356001600160a01b031615158061110e575b6101605161071a906001600160a01b031660a4356123ef565b918080611101575b6110de578081156110d7575b80156110d0575b15156101a05215610eed57505061074a61234d565b6101c052610160516040516107c191602082019190610786908290610778906001600160a01b0316856122af565b03601f198101835282611f53565b5190206040519061079682611eb1565b81525f60208201525f60408201525f606082015261014060800151906107bb826122f4565b526122f4565b505b6101c051515f5b818110610d8757610160516001600160a01b031680610bf5575b50604051630b54457960e31b815260208160048181356001600160a01b03165afa908115610ba1575f91610bc3575b5061081d816122dd565b61082a6040519182611f53565b818152601f19610839836122dd565b015f5b818110610bac575050610300525f5b818110610ad857604051602081528061093b6080516102e0602084015260018060a01b0381511661030084015260606108b061089860208401516080610320880152610380870190611705565b60408401518682036102ff1901610340880152611705565b91015161036084015260a080516001600160a01b03908116604086015260c080516001600160801b0316606087015260e08051608088015261010080519488019490945261012080516001600160401b03908116938901939093526101405190921690870152610160519091169185019190915261018051848303601f190191850191909152611705565b6101a05115156101408301526101c051828203601f19016101608401528051808352602092830192909101905f5b818110610a9e57505050610a20906001600160601b0361016060800151166101808401526001600160601b0361018060800151166101a084015260018060a01b036101a060800151166101c084015260018060a01b036101c060800151166101e08401526101e06080015115156102008401526102006080015115156102208401526102206080015161024084015261024060800151151561026084015261026060800151601f1984830301610280850152611827565b61030051601f19838303016102a084015280518083526020600582901b8401810193928101925f918101905b838310610a6d57610320516102c0880152610340516102e088015286860387f35b919395509193602080610a8c600193601f198682030187528951611827565b97019301930190928695949293610a4c565b9193509160206080600192606087518051835284810151858401526040810151604084015201516060820152019401910191849392610969565b604051906313bd406b60e21b825280600483015260208260248160018060a01b03600435165afa918215610ba1575f92610b58575b50610b5181610b3c60019460e4359060c4359060a43590608435906064359060443590602435906004356125c4565b6103005190610b4b8383612315565b52612315565b500161084b565b91506020823d8211610b99575b81610b7260209383611f53565b81010312610b9557610b5181610b3c610b8c6001956121b3565b94505050610b0d565b5f80fd5b3d9150610b65565b6040513d5f823e3d90fd5b602090610bb761210f565b8282860101520161083c565b90506020813d602011610bed575b81610bde60209383611f53565b81010312610b95575181610813565b3d9150610bd1565b60016102c0526040516368c18beb60e01b81526004808201929092529060209082906024908290356001600160a01b03165afa908115610ba1575f91610d4d575b5080610d2e575b15610cf75761016080516102e080516001600160a01b03928316905251600460209182015291516040519283019291610c7d9183916107789116856122af565b51902060405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610cc5575b506102e05161016001525b806107e4565b90506020813d602011610cef575b81610ce060209383611f53565b81010312610b95575181610cb4565b3d9150610cd3565b610d2560e43560c43560a43560843560643560443560243560018060a01b0360e060800151166004356125c4565b6102e052610cbf565b5061016051610d48906001600160a01b031660a4356123ef565b610c3d565b90506020813d602011610d7f575b81610d6860209383611f53565b81010312610b9557610d79906121a6565b81610c36565b3d9150610d5b565b610d978161014060800151612315565b5190815160405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610ebc575b50602083015281516040519063a68bafa360e01b8252600482015260208160248160018060a01b03600435165afa908115610ba1575f91610e8b575b5060408301528151916040519263c69507dd60e01b8452600484015260208360248160018060a01b03600435165afa928315610ba1575f93610e57575b509160606001930152016107ca565b92506020833d8211610e83575b81610e7160209383611f53565b81010312610b95579151916060610e48565b3d9150610e64565b90506020813d8211610eb4575b81610ea560209383611f53565b81010312610b9557515f610e0b565b3d9150610e98565b90506020813d8211610ee5575b81610ed660209383611f53565b81010312610b9557515f610dcf565b3d9150610ec9565b1561108f5750610f0c610100608001516020808251830101910161238d565b6101605160405163cc3802bf60e01b8152915f91839160a49183916001600160a01b0390911690610f4190600484019061175c565b5afa908115610ba1575f91610fff575b508051610f5d816122dd565b90610f6b6040519283611f53565b808252610f7a601f19916122dd565b015f5b818110610fe85750506101c0525f5b8151811015610fe15780610fda81610fa660019486612315565b5160405190610fb482611eb1565b81525f60208201525f60408201525f60608201526101406080015190610b4b8383612315565b5001610f8c565b50506107c3565b602090610ff3612329565b82828601015201610f7d565b90503d805f833e6110108183611f53565b810190602081830312610b95578051906001600160401b038211610b9557019080601f83011215610b95578151611046816122dd565b926110546040519485611f53565b81845260208085019260051b820101928311610b9557602001905b82821061107f575050505f610f51565b815181526020918201910161106f565b156107c35761109c61234d565b6101c052610160516040516110ca91602082019190610786908290610778906001600160a01b0316856122af565b506107c3565b5082610735565b508161072e565b61016051636364223f60e01b5f9081526001600160a01b03909116600452602490fd5b5061018051511515610722565b50610160516040516335abafe560e21b81526001600160a01b0391821660048201529060209082906024908290608435165afa908115610ba1575f91611155575b50610701565b90506020813d602011611187575b8161117060209383611f53565b81010312610b9557611181906121a6565b5f61114f565b3d9150611163565b5061016051604051632c77566560e01b81526001600160a01b0391821660048201529060209082906024908290604435165afa908115610ba1575f916111d6575b506106ed565b90506020813d602011611208575b816111f160209383611f53565b81010312610b9557611202906121a6565b5f6111d0565b3d91506111e4565b90506020813d60201161123a575b8161122b60209383611f53565b81010312610b9557515f6106d4565b3d915061121e565b90506020813d60201161126c575b8161125d60209383611f53565b81010312610b9557515f610697565b3d9150611250565b90506020813d60201161129e575b8161128f60209383611f53565b81010312610b9557515f610655565b3d9150611282565b90506020813d6020116112d8575b816112c160209383611f53565b81010312610b95576112d2906121a6565b5f61060e565b3d91506112b4565b6001610610565b90506020813d602011611319575b8161130260209383611f53565b81010312610b9557611313906121a6565b5f6105b0565b3d91506112f5565b60016105b2565b90506020813d60201161135a575b8161134360209383611f53565b81010312610b9557611354906121b3565b5f61054c565b3d9150611336565b90506020813d602011611394575b8161137d60209383611f53565b81010312610b955761138e906121b3565b5f610511565b3d9150611370565b6113be915060203d6020116113c4575b6113b68183611f53565b810190612290565b5f6104dd565b503d6113ac565b6113e4915060203d6020116113c4576113b68183611f53565b5f6104a1565b3d9150815f823e6113fb8282611f53565b6020818381010312610b95578051906001600160401b038211610b9557828101601f838301011215610b9557602061143c93820192808301519201016121e2565b5f610466565b90506020813d602011611474575b8161145d60209383611f53565b81010312610b955761146e906121b3565b5f61042c565b3d9150611450565b506020813d6020116114b4575b8161149660209383611f53565b81010312610b95576114af6001600160401b039161227c565b6103f0565b3d9150611489565b506020813d6020116114f4575b816114d660209383611f53565b81010312610b95576114ef6001600160401b039161227c565b6103b5565b3d91506114c9565b90506020813d602011611526575b8161151760209383611f53565b81010312610b9557515f610383565b3d915061150a565b90506020813d602011611558575b8161154960209383611f53565b81010312610b9557515f610351565b3d915061153c565b506020813d602011611598575b8161157a60209383611f53565b81010312610b95576115936001600160801b0391612268565b610316565b3d915061156d565b90506020813d6020116115d2575b816115bb60209383611f53565b81010312610b95576115cc906121b3565b5f6102dd565b3d91506115ae565b91506020833d60201161160e575b816115f560209383611f53565b81010312610b955761160860ff9361225a565b91610282565b3d91506115e8565b6116339192503d805f833e61162b8183611f53565b810190612235565b905f610252565b61164e91503d805f833e61162b8183611f53565b5f610223565b90506020813d602011611686575b8161166f60209383611f53565b81010312610b9557611680906121b3565b5f6101f5565b3d9150611662565b63634ba39d60e11b5f908152602480356001600160a01b03908116600490815235169052604490fd5b90506020813d6020116116e9575b816116d260209383611f53565b81010312610b95576116e3906121a6565b5f6101c1565b3d91506116c5565b634e487b7160e01b5f52604160045260245ffd5b805180835260209291819084018484015e5f828201840152601f01601f1916010190565b90602080835192838152019201905f5b8181106117465750505090565b8251845260209384019390920191600101611739565b80516001600160a01b03908116835260208083015182169084015260408083015182169084015260608083015190911690830152608090810151910152565b60a06101c0916117ac84825161175c565b6001600160801b0382602083015182815116828801528260208201511660c08801528260408201511660e0880152826060820151166101008801528260808201511661012088015201511661014085015260408101511515610160850152606081015161018085015260808101516101a08501520151910152565b60018060a01b03815116825260ff602082015116602083015260018060a01b03604082015116604083015260018060a01b0360608201511660608301526080810151608083015260018060a01b0360a08201511660a083015260c08101519061020060c0840152610220611aab611a92611986855161028061020089015260018060a01b0381511661048089015260a06118ed6118d5602084015160c06104a08d01526105408c0190611705565b60408401518b820361047f19016104c08d0152611705565b9160608101516104e08b015260808101516105008b015201519061047f19898203016105208a015260ff60f81b825116815260c061194f61193d602085015160e0602086015260e0850190611705565b60408501518482036040860152611705565b926060810151606084015260018060a01b03608082015116608084015260a081015160a084015201519060c0818403910152611729565b6020868101516001600160a01b0390811689870152604088015181166102408a0152606088015116610260890152608087015161028089015260a087015180516001600160c01b03166102a08a015201516001600160401b03166102c088015260c086015180516001600160a01b039081166102e08a01526020909101516001600160401b031661030089015260e087015181166103208901526101008701516103408901526101208701518116610360890152610140870151166103808801526101608601516103a08801526101808601516103c08801526101a086015115156103e08801526101c08601516104008801526101e08601516101ff1988830301610420890152611729565b6102008501518682036101ff1901610440880152611729565b92015161046084015260e08101519183810360e0850152602080845192838152019301905f5b818110611e095750505061010081015161010084015261012081015161012084015261014081015161014084015261016081015161016084015261018081015191838103610180850152602080845192838152019301905f5b818110611d995750505060018060a01b036101a0820151166101a08401526101c0810151918381036101c0850152602080845192838152019301905f5b818110611d59575050506101e00151916101e081830391015260018060a01b03825116815260018060a01b03602083015116602082015260018060a01b03604083015116604082015260018060a01b03606083015116606082015260018060a01b0360808301511660808201526001600160801b0360a08301511660a08201526001600160801b0360c08301511660c08201526001600160801b0360e08301511660e08201526001600160801b0361010083015116610100820152611c56611c426101208401516101a06101208501526101a0840190611729565b610140840151838203610140850152611729565b9161016081015192828103610160840152602080855192838152019401905f5b818110611c8d575050506101808091015191015290565b90919460206101c06001926001600160801b0360808a518051845260c08682015184815116888701526001600160401b038882015116604087015264ffffffffff604082015116606087015260ff6060820151168487015283810151151560a087015260a0810151151582870152015160e085015282606060408301518281511661010088015282898201511661012088015282604082015116610140880152015116610160850152826060820151166101808501520151166101a08201520196019101919091611c76565b909193602061024060019260608851805183528481015185840152611d866040820151604085019061179b565b0151610220820152019501929101611b67565b909193602061030060019260608851611db383825161175c565b611de38582015160a08501906001600160801b036040809280518552826020820151166020860152015116910152565b611df6604082015161010085019061179b565b01516102e0820152019501929101611b2a565b90919360206102e0600192611ea660a0895180518452858101511515868501526001600160401b036040820151166040850152611e69606082015160608601906001600160401b036020809260018060c01b038151168552015116910152565b611e996080820151838601906001600160801b036040809280518552826020820151166020860152015116910152565b015161010083019061179b565b019501929101611ad1565b608081019081106001600160401b038211176116f157604052565b60e081019081106001600160401b038211176116f157604052565b604081019081106001600160401b038211176116f157604052565b60c081019081106001600160401b038211176116f157604052565b60a081019081106001600160401b038211176116f157604052565b606081019081106001600160401b038211176116f157604052565b90601f801991011681019081106001600160401b038211176116f157604052565b60405190611f8182611ecc565b606060c0835f81528260208201528260408201525f838201525f60808201525f60a08201520152565b6040519061024082018281106001600160401b038211176116f1576040525f61022083604051611fd981611f02565b8381526060602082015260606040820152836060820152836080820152611ffe611f74565b60a0820152815282602082015282604082015282606082015282608082015260405161202981611ee7565b83815283602082015260a082015260405161204381611ee7565b83815283602082015260c08201528260e08201528261010082015282610120820152826101408201528261016082015282610180820152826101a0820152826101c082015260606101e082015260606102008201520152565b604051906101a082018281106001600160401b038211176116f1576040525f610180838281528260208201528260408201528260608201528260808201528260a08201528260c08201528260e0820152826101008201526060610120820152606061014082015260606101608201520152565b6040519061020082018281106001600160401b038211176116f157604052815f81525f60208201525f60408201525f60608201525f60808201525f60a0820152612157611faa565b60c0820152606060e08201525f6101008201525f6101208201525f6101408201525f61016082015260606101808201525f6101a082015260606101c08201526101e06121a161209c565b910152565b51908115158203610b9557565b51906001600160a01b0382168203610b9557565b6001600160401b0381116116f157601f01601f191660200190565b9291926121ee826121c7565b916121fc6040519384611f53565b829481845281830111610b95578281602093845f96015e010152565b9080601f83011215610b95578151612232926020016121e2565b90565b90602082820312610b955781516001600160401b038111610b95576122329201612218565b519060ff82168203610b9557565b51906001600160801b0382168203610b9557565b51906001600160401b0382168203610b9557565b90816020910312610b9557516001600160601b0381168103610b955790565b6040808252600490820152637468697360e01b60608201526001600160a01b03909116602082015260800190565b6001600160401b0381116116f15760051b60200190565b8051156123015760200190565b634e487b7160e01b5f52603260045260245ffd5b80518210156123015760209160051b010190565b6040519061233682611eb1565b5f6060838281528260208201528260408201520152565b6040805190919061235e8382611f53565b6001815291601f1901825f5b82811061237657505050565b602090612381612329565b8282850101520161236a565b908160a0910312610b95576080604051916123a783611f1d565b6123b0816121b3565b83526123be602082016121b3565b60208401526123cf604082016121b3565b60408401526123e0606082016121b3565b60608401520151608082015290565b6001600160a01b03169081158015612484575b61247e57604051637c01394b60e11b81526001600160a01b03909116600482015290602090829060249082905afa5f9181612442575b5061223257505f90565b9091506020813d602011612476575b8161245e60209383611f53565b81010312610b955761246f906121a6565b905f612438565b3d9150612451565b50505f90565b50813b15612402565b6040519061249a82611f1d565b5f6080838281528260208201528260408201528260608201520152565b604051906124c482611f02565b5f60a0836124d061248d565b81526040516124de81611f02565b838152836020820152836040820152836060820152836080820152838382015260208201528260408201528260608201528260808201520152565b6040519061252682611f38565b5f6040838281528260208201520152565b90816060910312610b955761256e604080519261255384611f38565b8051845261256360208201612268565b602085015201612268565b604082015290565b6040519061258382611f02565b815f81525f60208201525f604082015260405161259f81611ee7565b5f81525f602082015260608201526125b5612519565b608082015260a06121a16124b7565b9498979695909193986125d561210f565b6001600160a01b038481168083526040516399e9918360e01b815260048101829052929c90989091169590916020816024818a5afa908115610ba1575f9161497a575b5060808d015260405160208101906126348161077889856122af565b51902060405190632f0374dd60e21b825260048201526020816024818a5afa908115610ba1575f91614948575b506101608d01526001600160a01b031680151590816148d9575b50156136a75750505050506020860190600182526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f9161366d575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f91613633575b506001600160a01b0316606088015260405163e4baaddf60e01b8152602081600481875afa908115610ba1575f916135f9575b506001600160a01b031660a088018181526040516370a0823160e01b8152600481018690529091602090829060249082905afa908115610ba1575f916135c7575b50610100890152604051634450bdef60e11b815290602082600481885afa8015610ba1575f90613594575b6101208a015251604051635edec50d60e01b81526001600160a01b039182166004820152926020925083916024918391165afa908115610ba1575f9161355a575b506134ed57505060a08401516001600160a01b0316906127e6611faa565b926040516338d52e0f60e01b8152602081600481875afa908115610ba1575f916134b3575b506040516395d89b4160e01b81525f81600481885afa908115610ba1575f91613499575b506040516306fdde0360e01b81525f81600481895afa908115610ba1575f9161347f575b5060405163313ce56760e01b81526020816004818a5afa908115610ba1575f91613445575b50604051632ba9c2b360e21b8152906020826004818b5afa918215610ba1575f92613409575b506128a7611f74565b505f8060405160208101906342580cb760e11b8252600481526128cb602482611f53565b51908b5afa906128d9614dac565b91156133ce57815182019360e08360208701960312610b955760208301516001600160f81b031981169690879003610b955760408401516001600160401b038111610b955786602061292d92870101612218565b9660608501516001600160401b038111610b955787602061295092880101612218565b608086015160a08701516001600160a01b0381169190829003610b955760c08801519260e08901519b6001600160401b038d11610b955761299c60ff9c60206129a79f8f9d01016149ac565b956040519d8e611ecc565b8d5260208d015260408c015260608b015260808a015260a089015260c0880152604051976129d489611f02565b60018060a01b031688526020880152604087015216606085015216608083015260a08201528452604051638da5cb5b60e01b8152602081600481875afa908115610ba1575f91613394575b506001600160a01b031660208581019190915260405163e66f53b760e01b81529081600481875afa908115610ba1575f9161335a575b506001600160a01b031660408581019190915251630229549960e51b8152602081600481875afa908115610ba1575f91613320575b506001600160a01b031660608501526040516334cc866d60e21b8152602081600481875afa908115610ba1575f916132ee575b50608085015260408051637cc4d9a160e01b81529081600481875afa908115610ba1575f916132cf575b5060a085015260408051633b1618dd60e11b81529081600481875afa908115610ba1575f91613276575b5060c0850152604051631c61872f60e31b8152602081600481875afa908115610ba1575f9161323c575b506001600160a01b031660e085015260405163ddca3f4360e01b8152602081600481875afa8015610ba1576001600160601b03915f9161321d575b501661010085015260405163011a412160e61b8152602081600481875afa908115610ba1575f916131e3575b506001600160a01b031661012085015260405163388af5b560e01b8152602081600481875afa908115610ba1575f916131a9575b506001600160a01b03166101408501526040516318160ddd60e01b8152602081600481875afa908115610ba1575f91613177575b5061016085015260405163568efc0760e01b8152602081600481875afa908115610ba1575f91613145575b506101808501526040516370a0823160e01b815261dead6004820152602081602481875afa908115610ba1575f91613113575b506102208501525f806040516020810190630872d2c560e21b825260048152612c92602482611f53565b5190865afa612c9f614dac565b9080613107575b6130de575b50604051630a17b31360e41b8152602081600481875afa908115610ba1575f916130ac575b50612cda81614ddb565b6101e086019081525f5b8281106130395750506040516333f91ebb60e01b81529050602081600481875afa908115610ba1575f91613007575b50612d1d81614ddb565b9061020086019182525f5b818110612f9457505060c08701948552515192612d44846122dd565b94612d526040519687611f53565b848652601f19612d61866122dd565b015f5b818110612f7d57505060e088019586525f5b858110612d865750505050505050565b612d968161020084510151612315565b5190612da0612576565b91604051636638c7bb60e11b8152816004820152606081602481895afa908115610ba1575f91612f00575b5080516001600160b81b031684526020808201511515908501526040908101516001600160401b031684820152805163518df2eb60e11b8152600481018390529081602481895afa908115610ba1575f91612ed2575b506060848101919091526040516349e2903160e11b8152600481018390526001600160a01b0387166024820152919082806044810103816001600160a01b038c165afa938415610ba157612e8b888593600197612e9d965f91612ea4575b5060808501528b614a73565b60a08201528a5190610b4b8383612315565b5001612d76565b612ec5915060603d8111612ecb575b612ebd8183611f53565b810190612537565b5f612e7f565b503d612eb3565b612ef3915060403d8111612ef9575b612eeb8183611f53565b810190614d6c565b5f612e21565b503d612ee1565b90506060813d8211612f75575b81612f1a60609383611f53565b81010312610b9557604051612f2e81611f38565b8151906001600160b81b0382168203610b9557612f6a60406001600160401b039481948452612f5f602082016121a6565b60208501520161227c565b828201529150612dcb565b3d9150612f0d565b602090612f88612576565b82828b01015201612d64565b6040516362518ddf60e01b815260048101829052906020826024818a5afa8015610ba1575f90612fd5575b60019250612fce828651612315565b5201612d28565b506020823d8211612fff575b81612fee60209383611f53565b81010312610b955760019151612fbf565b3d9150612fe1565b90506020813d602011613031575b8161302260209383611f53565b81010312610b9557515f612d13565b3d9150613015565b60405163f7d1852160e01b815260048101829052906020826024818a5afa8015610ba1575f9061307a575b60019250613073828551612315565b5201612ce4565b506020823d82116130a4575b8161309360209383611f53565b81010312610b955760019151613064565b3d9150613086565b90506020813d6020116130d6575b816130c760209383611f53565b81010312610b9557515f612cd0565b3d91506130ba565b60016101a086015260208151918180820193849201010312610b9557516101c08501525f612cab565b50602081511015612ca6565b90506020813d60201161313d575b8161312e60209383611f53565b81010312610b9557515f612c68565b3d9150613121565b90506020813d60201161316f575b8161316060209383611f53565b81010312610b9557515f612c35565b3d9150613153565b90506020813d6020116131a1575b8161319260209383611f53565b81010312610b9557515f612c0a565b3d9150613185565b90506020813d6020116131db575b816131c460209383611f53565b81010312610b95576131d5906121b3565b5f612bd6565b3d91506131b7565b90506020813d602011613215575b816131fe60209383611f53565b81010312610b955761320f906121b3565b5f612ba2565b3d91506131f1565b613236915060203d6020116113c4576113b68183611f53565b5f612b76565b90506020813d60201161326e575b8161325760209383611f53565b81010312610b9557613268906121b3565b5f612b3b565b3d915061324a565b90506040813d6040116132c7575b8161329160409383611f53565b81010312610b95576132bc6020604051926132ab84611ee7565b6132b4816121b3565b84520161227c565b60208201525f612b11565b3d9150613284565b6132e8915060403d604011612ef957612eeb8183611f53565b5f612ae7565b90506020813d602011613318575b8161330960209383611f53565b81010312610b9557515f612abd565b3d91506132fc565b90506020813d602011613352575b8161333b60209383611f53565b81010312610b955761334c906121b3565b5f612a8a565b3d915061332e565b90506020813d60201161338c575b8161337560209383611f53565b81010312610b9557613386906121b3565b5f612a55565b3d9150613368565b90506020813d6020116133c6575b816133af60209383611f53565b81010312610b95576133c0906121b3565b5f612a1f565b3d91506133a2565b60405162461bcd60e51b8152602060048201526013602482015272195a5c0dcc4c911bdb585a5b8819985a5b1959606a1b6044820152606490fd5b9091506020813d60201161343d575b8161342560209383611f53565b81010312610b95576134369061225a565b905f61289e565b3d9150613418565b90506020813d602011613477575b8161346060209383611f53565b81010312610b95576134719061225a565b5f612878565b3d9150613453565b61349391503d805f833e61162b8183611f53565b5f612853565b6134ad91503d805f833e61162b8183611f53565b5f61282f565b90506020813d6020116134e5575b816134ce60209383611f53565b81010312610b95576134df906121b3565b5f61280b565b3d91506134c1565b600590526040516356c0757360e01b8152939493925060209150829060049082905afa908115610ba1575f91613528575b5061014082015290565b90506020813d602011613552575b8161354360209383611f53565b81010312610b9557515f61351e565b3d9150613536565b90506020813d60201161358c575b8161357560209383611f53565b81010312610b9557613586906121a6565b5f6127c8565b3d9150613568565b506020823d6020116135bf575b816135ae60209383611f53565b81010312610b955760209151612787565b3d91506135a1565b90506020813d6020116135f1575b816135e260209383611f53565b81010312610b9557515f61275c565b3d91506135d5565b90506020813d60201161362b575b8161361460209383611f53565b81010312610b9557613625906121b3565b5f61271b565b3d9150613607565b90506020813d602011613665575b8161364e60209383611f53565b81010312610b955761365f906121b3565b5f6126e8565b3d9150613641565b90506020813d60201161369f575b8161368860209383611f53565b81010312610b9557613699906121b3565b5f6126b3565b3d915061367b565b93979296945091929091906001600160a01b0316801515908161486a575b5015613a47575050600260208801526040516307f1b29b60e11b8152602081600481875afa908115610ba1575f91613a0d575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610ba1575f916139d3575b506001600160a01b0316606088015260405163b045ff5b60e01b815293602085600481875afa948515610ba1575f9561399f575b5061376b856122dd565b936137796040519586611f53565b858552601f19613788876122dd565b015f5b81811061395b57505061018089019485525f5b8681106137af575050505050505050565b604051631f1a892160e11b81526004810182905260a081602481865afa908115610ba1575f9161392d575b5060405160208101906137ed828461175c565b60a081526137fc60c082611f53565b519020908061380c848a51612315565b51526040516349e2903160e11b8152600481018390526001600160a01b0386166024820152606081806044810103816001600160a01b038c165afa908115610ba15761388e9361387892868c8b945f93613904575b5060209161386f9151612315565b51015289614a73565b6040613885858b51612315565b51015284614d0a565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f906138d2575b6001925060606138c9838a51612315565b5101520161379e565b506020823d82116138fc575b816138eb60209383611f53565b81010312610b9557600191516138b8565b3d91506138de565b61386f9193509161392460209360603d8111612ecb57612ebd8183611f53565b93915091613861565b61394e915060a03d8111613954575b6139468183611f53565b81019061238d565b5f6137da565b503d61393c565b60209060405161396a81611eb1565b61397261248d565b815261397c612519565b838201526139886124b7565b60408201525f606082015282828a0101520161378b565b9094506020813d6020116139cb575b816139bb60209383611f53565b81010312610b955751935f613761565b3d91506139ae565b90506020813d602011613a05575b816139ee60209383611f53565b81010312610b95576139ff906121b3565b5f61372d565b3d91506139e1565b90506020813d602011613a3f575b81613a2860209383611f53565b81010312610b9557613a39906121b3565b5f6136f8565b3d9150613a1b565b9194929392916001600160a01b031680151590816147fb575b5015613e1e5750600360208801526040516307f1b29b60e11b8152602081600481865afa908115610ba1575f91613de4575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481865afa908115610ba1575f91613daa575b506001600160a01b03166060880152604051630399e3a560e41b8152602081600481865afa908115610ba1575f91613d70575b506001600160a01b03166101a088015260405163ace48b4560e01b815293602085600481865afa948515610ba1575f95613d3c575b50613b39856122dd565b93613b476040519586611f53565b858552601f19613b56876122dd565b015f5b818110613d065750506101c089019485525f5b868110613b7d575050505050505050565b60405163779a968360e01b815260048101829052602081602481895afa908115610ba1575f91613cd5575b5080613bb5838951612315565b5152604051630dd5aa9b60e31b8152600481018290526020816024818a5afa8015610ba15785915f91613c9f575b5091613bff926020613bf6868c51612315565b51015284614a73565b6040613c0c838951612315565b510152613c296040613c1f838951612315565b5101515185614d0a565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610ba1575f90613c6d575b600192506060613c64838a51612315565b51015201613b6c565b506020823d8211613c97575b81613c8660209383611f53565b81010312610b955760019151613c53565b3d9150613c79565b9150506020813d8211613ccd575b81613cba60209383611f53565b81010312610b9557518490613bff613be3565b3d9150613cad565b90506020813d8211613cfe575b81613cef60209383611f53565b81010312610b9557515f613ba8565b3d9150613ce2565b602090604051613d1581611eb1565b5f81525f83820152613d256124b7565b60408201525f606082015282828a01015201613b59565b9094506020813d602011613d68575b81613d5860209383611f53565b81010312610b955751935f613b2f565b3d9150613d4b565b90506020813d602011613da2575b81613d8b60209383611f53565b81010312610b9557613d9c906121b3565b5f613afa565b3d9150613d7e565b90506020813d602011613ddc575b81613dc560209383611f53565b81010312610b9557613dd6906121b3565b5f613ac7565b3d9150613db8565b90506020813d602011613e16575b81613dff60209383611f53565b81010312610b9557613e10906121b3565b5f613a92565b3d9150613df2565b9194509150613e2d92506123ef565b156147e95760046020840152613e4161209c565b6040516307f1b29b60e11b8152602081600481865afa908115610ba1575f916147af575b506001600160a01b031681526040516338d52e0f60e01b8152602081600481865afa908115610ba1575f91614775575b506001600160a01b031660208281019190915260405163388af5b560e01b8152929083600481845afa928315610ba1575f93614739575b506001600160a01b039092166040828101918252516339b900a760e11b8152909290602081600481855afa908115610ba1575f916146ff575b506001600160a01b031660608301908152604051636d35302960e11b8152602081600481865afa908115610ba1575f916146c5575b506001600160a01b03166080840152604051634844f97b60e01b8152602081600481865afa8015610ba1575f90614685575b6001600160801b031660a08501525060405163d978fcf960e01b8152602081600481865afa8015610ba1575f90614645575b6001600160801b031660c0850152506040516354b542cd60e01b8152602081600481865afa8015610ba1575f90614605575b6001600160801b031660e085015250604051633ee02e4b60e21b8152602081600481865afa8015610ba1575f906145c5575b6001600160801b031661010085015250604051634a41d89d60e01b81525f81600481865afa908115610ba1575f916145ab575b50806101208501525160405190630102263b60e11b825260048201525f81602481865afa908115610ba1575f91614589575b5061014084015260405163ace48b4560e01b815290602082600481865afa918215610ba1575f92614555575b5061409d826122dd565b906140ab6040519283611f53565b828252601f196140ba846122dd565b015f5b8181106145125750506101608501918252516001600160a01b0316905f5b838110614111575050426101808501525050506101e08401819052516001600160a01b0390811660408501529051166060830152565b60405163779a968360e01b81526004810182905290602082602481895afa918215610ba1575f926144df575b50614146614a2e565b604051636972bc9160e01b81526004810184905260e0816024818b5afa8015610ba1575f905f925f915f915f915f915f9161442b575b5060c0880152151560a08701521515608086015260ff16606085015264ffffffffff1660408401526001600160401b0390911660208301526001600160801b031681526141c7612329565b6040516349e2903160e11b815284600482015288602482015260c0816044818a5afa8015610ba1575f905f905f935f9161439b575b50906001600160801b0380948180941660608801521660408601521660208401521681526040519063ead29b0b60e01b82528460048301526101a0826024818a5afa928315610ba1575f925f9461429c575b50614295936001600160801b0386946001989482946040519661427088611f1d565b875260208701526040860152166060840152166080820152855190610b4b8383612315565b50016140db565b9591925092506101a0853d8211614393575b816142bc6101a09383611f53565b81010312610b95576142cd85612268565b506142da60208601612268565b6142e660408701612268565b936142f360608801612268565b5061430060808801614a64565b5061430d60a08801614a64565b5061431a60c08801614a64565b5061432760e08801614a64565b506143356101008801614a64565b506143436101208801614a64565b506143516101408801614a64565b5061016087015163ffffffff811603610b95576001600160801b03614295958795829461438361018060019c0161225a565b509197509498509450509061424e565b3d91506142ae565b935050505060c0813d8211614423575b816143b860c09383611f53565b81010312610b9557806001600160801b036143d38193612268565b816143e060208501612268565b93816143ee60408301612268565b9361441460a061440060608601612268565b9461440d60808201612268565b5001612268565b509593919394505094506141fc565b3d91506143ab565b965050505050505060e0813d82116144d7575b8161444b60e09383611f53565b81010312610b955761445c81612268565b906144696020820161227c565b90604081015164ffffffffff81168103610b955764ffffffffff8260ff6001600160801b03966144a360606001600160401b03970161225a565b926144b0608082016121a6565b9160c06144bf60a084016121a6565b9201519098969492919093509396509350939661417c565b3d915061443e565b9091506020813d821161450a575b816144fa60209383611f53565b81010312610b955751905f61413d565b3d91506144ed565b60209060405161452181611f1d565b5f815261452c614a2e565b83820152614538612329565b60408201525f60608201525f6080820152828287010152016140bd565b9091506020813d602011614581575b8161457160209383611f53565b81010312610b955751905f614093565b3d9150614564565b6145a591503d805f833e61459d8183611f53565b810190614a09565b5f614067565b6145bf91503d805f833e61459d8183611f53565b5f614035565b506020813d6020116145fd575b816145df60209383611f53565b81010312610b95576145f86001600160801b0391612268565b614002565b3d91506145d2565b506020813d60201161463d575b8161461f60209383611f53565b81010312610b95576146386001600160801b0391612268565b613fd0565b3d9150614612565b506020813d60201161467d575b8161465f60209383611f53565b81010312610b95576146786001600160801b0391612268565b613f9e565b3d9150614652565b506020813d6020116146bd575b8161469f60209383611f53565b81010312610b95576146b86001600160801b0391612268565b613f6c565b3d9150614692565b90506020813d6020116146f7575b816146e060209383611f53565b81010312610b95576146f1906121b3565b5f613f3a565b3d91506146d3565b90506020813d602011614731575b8161471a60209383611f53565b81010312610b955761472b906121b3565b5f613f05565b3d915061470d565b9092506020813d60201161476d575b8161475560209383611f53565b81010312610b9557614766906121b3565b915f613ecc565b3d9150614748565b90506020813d6020116147a7575b8161479060209383611f53565b81010312610b95576147a1906121b3565b5f613e95565b3d9150614783565b90506020813d6020116147e1575b816147ca60209383611f53565b81010312610b95576147db906121b3565b5f613e65565b3d91506147bd565b636364223f60e01b5f5260045260245ffd5b60249150602090604051928380926335abafe560e21b82528860048301525afa908115610ba1575f91614830575b505f613a60565b90506020813d602011614862575b8161484b60209383611f53565b81010312610b955761485c906121a6565b5f614829565b3d915061483e565b602491506020906040519283809263230dbab560e01b82528a60048301525afa908115610ba1575f9161489f575b505f6136c5565b90506020813d6020116148d1575b816148ba60209383611f53565b81010312610b95576148cb906121a6565b5f614898565b3d91506148ad565b6024915060209060405192838092632c77566560e01b82528c60048301525afa908115610ba1575f9161490e575b505f61267b565b90506020813d602011614940575b8161492960209383611f53565b81010312610b955761493a906121a6565b5f614907565b3d915061491c565b90506020813d602011614972575b8161496360209383611f53565b81010312610b9557515f612661565b3d9150614956565b90506020813d6020116149a4575b8161499560209383611f53565b81010312610b9557515f612618565b3d9150614988565b9080601f83011215610b955781516149c3816122dd565b926149d16040519485611f53565b81845260208085019260051b820101928311610b9557602001905b8282106149f95750505090565b81518152602091820191016149ec565b90602082820312610b955781516001600160401b038111610b955761223292016149ac565b60405190614a3b82611ecc565b5f60c0838281528260208201528260408201528260608201528260808201528260a08201520152565b519061ffff82168203610b9557565b929190614a7e6124b7565b604051632c3c915760e01b81526004810183905290946001600160a01b03169060a081602481855afa908115610ba1575f91614ceb575b508552604051632e3071cd60e11b81526004810183905260c081602481855afa908115610ba1575f91614c48575b506044916060916020880152604051928380926349e2903160e11b825286600483015261dead60248301525afa908115610ba1575f91614c29575b505160a08501528351604001516001600160a01b031680614bbd575b508351606001516001600160a01b0392831692168214614b58575050565b6020906024604051809481936301977b5760e01b835260048301525afa908115610ba1575f91614b8b575b506080830152565b90506020813d602011614bb5575b81614ba660209383611f53565b81010312610b9557515f614b83565b3d9150614b99565b60206004916040519283809263501ad8ff60e11b82525afa5f9181614bf5575b5015614b3a576001604086015260608501525f614b3a565b9091506020813d602011614c21575b81614c1160209383611f53565b81010312610b955751905f614bdd565b3d9150614c04565b614c42915060603d606011612ecb57612ebd8183611f53565b5f614b1e565b905060c0813d60c011614ce3575b81614c6360c09383611f53565b81010312610b9557604491606091614cd660a060405192614c8384611f02565b614c8c81612268565b8452614c9a60208201612268565b6020850152614cab60408201612268565b6040850152614cbb868201612268565b86850152614ccb60808201612268565b608085015201612268565b60a0820152915091614ae3565b3d9150614c56565b614d04915060a03d60a011613954576139468183611f53565b5f614ab5565b90614d5560405191602083019360e08552601161010085015270746869732f6d61726b6574506172616d7360781b61012085015260018060a01b03166040840152606083019061175c565b6101208152614d6661014082611f53565b51902090565b90816040910312610b955760405190614d8482611ee7565b80516001600160c01b0381168103610b95578252614da49060200161227c565b602082015290565b3d15614dd6573d90614dbd826121c7565b91614dcb6040519384611f53565b82523d5f602084013e565b606090565b90614de5826122dd565b614df26040519182611f53565b8281528092614e03601f19916122dd565b019060203691013756fea26469706673582212202b5125709d26b0a6743f7f2eccc5dfadfee3c8ccb2de76f81e5b8a67b346a33664736f6c63430008240033";
