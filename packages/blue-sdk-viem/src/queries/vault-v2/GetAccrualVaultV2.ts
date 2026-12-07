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
  "0x60808060405234601557613f17908161001a8239f35b5f80fdfe60806040526004361015610011575f80fd5b5f3560e01c638509bc8914610024575f80fd5b34610b765760e0366003190112610b76576004356001600160a01b0381169003610b76576024356001600160a01b0381169003610b76576044356001600160a01b0381169003610b76576064356001600160a01b0381169003610b76576084356001600160a01b0381169003610b765760a4356001600160a01b0381169003610b765760c4356001600160a01b0381169003610b76576103606040526040516100cc81611b6c565b5f8082526060602083018190526040830181905280830182905260809290925260a081905260c081905260e08190526101008190526101208190526101408190526101608190526101808290526101a08190526101c0919091526101e08190526102008190526102208190526102408190526102608190526102808190526102a08190526102c05261015c611d57565b6102e0526060610300525f61032081905261034052604051635edec50d60e01b81526001600160a01b0360048035821690830152602090829060249082908235165afa908115610b82575f9161153b575b5015611512576040516338d52e0f60e01b815260208160048181356001600160a01b03165afa908115610b82575f916114d8575b506040516395d89b4160e01b81525f8160048181356001600160a01b03165afa908115610b82575f916114be575b506040516306fdde0360e01b8152905f8260048181356001600160a01b03165afa918215610b82575f9261149a575b5060405163313ce56760e01b81529160208360048181356001600160a01b03165afa918215610b825760ff935f93611469575b506040519461027f86611b6c565b60018060a01b03168552602085015260408401521660608201526080526040516338d52e0f60e01b815260208160048160018060a01b038235165afa908115610b82575f9161142f575b506001600160a01b0390811660a05260405163ce04bebb60e01b815290602090829060049082908235165afa8015610b82575f906113ef575b6001600160801b031660c052506040516318160ddd60e01b815260208160048181356001600160a01b03165afa908115610b82575f916113bd575b5060e0526040516331c6651b60e21b815260208160048181356001600160a01b03165afa908115610b82575f9161138b575b506101005260405163ece1d6e560e01b815260208160048181356001600160a01b03165afa8015610b82575f9061134b575b6001600160401b0316610120525060405163c046371160e01b815260208160048181356001600160a01b03165afa8015610b82575f9061130b575b6001600160401b0316610140525060405163ad468d1160e01b815260208160048181356001600160a01b03165afa908115610b82575f916112d1575b506001600160a01b03908116610160526040516305c0524560e31b8152905f90829060049082908235165afa908115610b82575f91611281575b50610180526040516343bc43c160e11b815260208160048181356001600160a01b03165afa8015610b82576001600160601b03915f91611262575b50166101e05260405163537bfaeb60e11b815260208160048181356001600160a01b03165afa8015610b82576001600160601b03915f91611233575b50166102005260405163ed27f7c960e01b815260208160048181356001600160a01b03165afa908115610b82575f916111f9575b506001600160a01b03908116610220526040516306d9a30160e41b815290602090829060049082908235165afa908115610b82575f916111bf575b506001600160a01b0316610240526101e0516001600160601b0316156111b857610220516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610b82575f9161117e575b505b151561026052610200516001600160601b03161561117757610240516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610b82575f9161113d575b505b15156102805260a0516040516370a0823160e01b81526001600160a01b0360048035821690830152909160209183916024918391165afa908115610b82575f9161110b575b506102a0526040516370a0823160e01b815261dead60048083019190915260209082906024908290356001600160a01b03165afa908115610b82575f916110d9575b50806102a060800152604051906303d1689d60e11b8252600482015260208160248160018060a01b03600435165afa908115610b82575f916110a7575b50610340526044356001600160a01b0316151580611026575b6084356001600160a01b031615159081610fa3575b8080610f96575b610f7357808115610f6c575b15156101a05215610db35750604080519061071c8183611c0e565b600182525f5b601f1982018110610d705750506101c052610160516040516107a69160208201919061076b90829061075d906001600160a01b031685611f9e565b03601f198101835282611c0e565b5190206040519061077b82611b6c565b81525f60208201525f60408201525f606082015261014060800151906107a082611f07565b52611f07565b505b6101c051515f5b818110610c0a57610160516001600160a01b031680610bd6575b50604051630b54457960e31b815260208160048181356001600160a01b03165afa908115610b82575f91610ba4575b5061080281611ef0565b61080f6040519182611c0e565b818152601f1961081e83611ef0565b015f5b818110610b8d575050610300525f5b818110610abd5760405160208152806109206080516102e0602084015260018060a01b03815116610300840152606061089561087d60208401516080610320880152610380870190611575565b60408401518682036102ff1901610340880152611575565b91015161036084015260a080516001600160a01b03908116604086015260c080516001600160801b0316606087015260e08051608088015261010080519488019490945261012080516001600160401b03908116938901939093526101405190921690870152610160519091169185019190915261018051848303601f190191850191909152611575565b6101a05115156101408301526101c051828203601f19016101608401528051808352602092830192909101905f5b818110610a8357505050610a05906001600160601b0361016060800151166101808401526001600160601b0361018060800151166101a084015260018060a01b036101a060800151166101c084015260018060a01b036101c060800151166101e08401526101e06080015115156102008401526102006080015115156102208401526102206080015161024084015261024060800151151561026084015261026060800151601f1984830301610280850152611697565b61030051601f19838303016102a084015280518083526020600582901b8401810193928101925f918101905b838310610a5257610320516102c0880152610340516102e088015286860387f35b919395509193602080610a71600193601f198682030187528951611697565b97019301930190928695949293610a31565b919350916020608060019260608751805183528481015185840152604081015160408401520151606082015201940191019184939261094e565b604051906313bd406b60e21b825280600483015260208260248160018060a01b03600435165afa918215610b82575f92610b39575b50610b3281610b1d60019460c4359060a4359060843590606435906044359060243590600435612108565b6103005190610b2c8383611f28565b52611f28565b5001610830565b91506020823d8211610b7a575b81610b5360209383611c0e565b81010312610b7657610b3281610b1d610b6d600195611de9565b94505050610af2565b5f80fd5b3d9150610b46565b6040513d5f823e3d90fd5b602090610b98611d57565b82828601015201610821565b90506020813d602011610bce575b81610bbf60209383611c0e565b81010312610b765751816107f8565b3d9150610bb2565b60016102c052610c009060c4359060a4359060843590606435906044359060243590600435612108565b6102e052806107c9565b610c1a8161014060800151611f28565b5190815160405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610b82575f91610d3f575b50602083015281516040519063a68bafa360e01b8252600482015260208160248160018060a01b03600435165afa908115610b82575f91610d0e575b5060408301528151916040519263c69507dd60e01b8452600484015260208360248160018060a01b03600435165afa928315610b82575f93610cda575b509160606001930152016107af565b92506020833d8211610d06575b81610cf460209383611c0e565b81010312610b76579151916060610ccb565b3d9150610ce7565b90506020813d8211610d37575b81610d2860209383611c0e565b81010312610b7657515f610c8e565b3d9150610d1b565b90506020813d8211610d68575b81610d5960209383611c0e565b81010312610b7657515f610c52565b3d9150610d4c565b602090604051610d7f81611b6c565b5f81525f838201525f60408201525f606082015282828601015201610722565b634e487b7160e01b5f52604160045260245ffd5b156107a857610dd16101006080015160208082518301019101611f3c565b6101605160405163cc3802bf60e01b8152915f91839160a49183916001600160a01b0390911690610e069060048401906115cc565b5afa908115610b82575f91610edc575b508051610e2281611ef0565b90610e306040519283611c0e565b808252610e3f601f1991611ef0565b015f5b818110610ead5750506101c0525f5b8151811015610ea65780610e9f81610e6b60019486611f28565b5160405190610e7982611b6c565b81525f60208201525f60408201525f60608201526101406080015190610b2c8383611f28565b5001610e51565b50506107a8565b602090604051610ebc81611b6c565b5f81525f838201525f60408201525f606082015282828601015201610e42565b90503d805f833e610eed8183611c0e565b810190602081830312610b76578051906001600160401b038211610b7657019080601f83011215610b76578151610f2381611ef0565b92610f316040519485611c0e565b81845260208085019260051b820101928311610b7657602001905b828210610f5c575050505f610e16565b8151815260209182019101610f4c565b5081610701565b61016051636364223f60e01b5f9081526001600160a01b03909116600452602490fd5b50610180515115156106f5565b610160516040516335abafe560e21b81526001600160a01b03918216600482015291925060209082906024908290608435165afa908115610b82575f91610fec575b50906106ee565b90506020813d60201161101e575b8161100760209383611c0e565b81010312610b765761101890611ddc565b5f610fe5565b3d9150610ffa565b5061016051604051632c77566560e01b81526001600160a01b0391821660048201529060209082906024908290604435165afa908115610b82575f9161106d575b506106d9565b90506020813d60201161109f575b8161108860209383611c0e565b81010312610b765761109990611ddc565b5f611067565b3d915061107b565b90506020813d6020116110d1575b816110c260209383611c0e565b81010312610b7657515f6106c0565b3d91506110b5565b90506020813d602011611103575b816110f460209383611c0e565b81010312610b7657515f610683565b3d91506110e7565b90506020813d602011611135575b8161112660209383611c0e565b81010312610b7657515f610641565b3d9150611119565b90506020813d60201161116f575b8161115860209383611c0e565b81010312610b765761116990611ddc565b5f6105fa565b3d915061114b565b60016105fc565b90506020813d6020116111b0575b8161119960209383611c0e565b81010312610b76576111aa90611ddc565b5f61059c565b3d915061118c565b600161059e565b90506020813d6020116111f1575b816111da60209383611c0e565b81010312610b76576111eb90611de9565b5f610538565b3d91506111cd565b90506020813d60201161122b575b8161121460209383611c0e565b81010312610b765761122590611de9565b5f6104fd565b3d9150611207565b611255915060203d60201161125b575b61124d8183611c0e565b810190611ed1565b5f6104c9565b503d611243565b61127b915060203d60201161125b5761124d8183611c0e565b5f61048d565b90503d805f833e6112928183611c0e565b810190602081830312610b76578051906001600160401b038211610b7657019080601f83011215610b765781516112cb92602001611e18565b5f610452565b90506020813d602011611303575b816112ec60209383611c0e565b81010312610b76576112fd90611de9565b5f610418565b3d91506112df565b506020813d602011611343575b8161132560209383611c0e565b81010312610b765761133e6001600160401b0391611ebd565b6103dc565b3d9150611318565b506020813d602011611383575b8161136560209383611c0e565b81010312610b765761137e6001600160401b0391611ebd565b6103a1565b3d9150611358565b90506020813d6020116113b5575b816113a660209383611c0e565b81010312610b7657515f61036f565b3d9150611399565b90506020813d6020116113e7575b816113d860209383611c0e565b81010312610b7657515f61033d565b3d91506113cb565b506020813d602011611427575b8161140960209383611c0e565b81010312610b76576114226001600160801b0391611ea9565b610302565b3d91506113fc565b90506020813d602011611461575b8161144a60209383611c0e565b81010312610b765761145b90611de9565b5f6102c9565b3d915061143d565b61148c91935060203d602011611493575b6114848183611c0e565b810190611e90565b915f610271565b503d61147a565b6114b79192503d805f833e6114af8183611c0e565b810190611e6b565b905f61023e565b6114d291503d805f833e6114af8183611c0e565b5f61020f565b90506020813d60201161150a575b816114f360209383611c0e565b81010312610b765761150490611de9565b5f6101e1565b3d91506114e6565b63634ba39d60e11b5f908152602480356001600160a01b03908116600490815235169052604490fd5b90506020813d60201161156d575b8161155660209383611c0e565b81010312610b765761156790611ddc565b5f6101ad565b3d9150611549565b805180835260209291819084018484015e5f828201840152601f01601f1916010190565b90602080835192838152019201905f5b8181106115b65750505090565b82518452602093840193909201916001016115a9565b80516001600160a01b03908116835260208083015182169084015260408083015182169084015260608083015190911690830152608090810151910152565b60a06101c09161161c8482516115cc565b6001600160801b0382602083015182815116828801528260208201511660c08801528260408201511660e0880152826060820151166101008801528260808201511661012088015201511661014085015260408101511515610160850152606081015161018085015260808101516101a08501520151910152565b60018060a01b03815116825260ff602082015116602083015260018060a01b03604082015116604083015260018060a01b0360608201511660608301526080810151608083015260018060a01b0360a08201511660a083015260c0810151906101e060c084015281516102806101e085015260018060a01b0381511661046085015260a0611751611739602084015160c0610480890152610520880190611575565b604084015187820361045f19016104a0890152611575565b9160608101516104c087015260808101516104e0870152015161045f198583030161050086015260ff60f81b815116825260c06117b26117a0602084015160e0602087015260e0860190611575565b60408401518582036040870152611575565b916060810151606085015260018060a01b03608082015116608085015260a081015160a085015201519160c0818303910152602080835192838152019201905f5b818110611b56575050506020838101516001600160a01b0390811661020087015260408501518116610220878101919091526060860151909116610240870152608085015161026087015260a085015180516001600160c01b0316610280880152909101516001600160401b03166102a0860152906119359061191c9060c086015180516001600160a01b039081166102c08a01526020909101516001600160401b03166102e089015260e087015181166103008901526101008701516103208901526101208701518116610340890152610140870151166103608801526101608601516103808801526101808601516103a08801526101a086015115156103c08801526101c08601516103e08801526101e08601516101df1988830301610400890152611599565b6102008501518682036101df1901610420880152611599565b92015161044084015260e08101519183810360e0850152602080845192838152019301905f5b818110611aae5750505061010081015161010084015261012081015161012084015261014081015161014084015261016081015161016084015261018081015191838103610180850152602080845192838152019301905f5b818110611a3e575050506101c09060018060a01b036101a0820151166101a08501520151916101c0818303910152602080835192838152019201905f5b8181106119fe5750505090565b909192602061024060019260608751805183528481015185840152611a2b6040820151604085019061160b565b01516102208201520194019291016119f1565b909193602061030060019260608851611a588382516115cc565b611a888582015160a08501906001600160801b036040809280518552826020820151166020860152015116910152565b611a9b604082015161010085019061160b565b01516102e08201520195019291016119b4565b90919360206102e0600192611b4b60a0895180518452858101511515868501526001600160401b036040820151166040850152611b0e606082015160608601906001600160401b036020809260018060c01b038151168552015116910152565b611b3e6080820151838601906001600160801b036040809280518552826020820151166020860152015116910152565b015161010083019061160b565b01950192910161195b565b82518452602093840193909201916001016117f3565b608081019081106001600160401b03821117610d9f57604052565b60e081019081106001600160401b03821117610d9f57604052565b604081019081106001600160401b03821117610d9f57604052565b60c081019081106001600160401b03821117610d9f57604052565b60a081019081106001600160401b03821117610d9f57604052565b606081019081106001600160401b03821117610d9f57604052565b90601f801991011681019081106001600160401b03821117610d9f57604052565b60405190611c3c82611b87565b606060c0835f81528260208201528260408201525f838201525f60808201525f60a08201520152565b6040519061024082018281106001600160401b03821117610d9f576040525f61022083604051611c9481611bbd565b8381526060602082015260606040820152836060820152836080820152611cb9611c2f565b60a08201528152826020820152826040820152826060820152826080820152604051611ce481611ba2565b83815283602082015260a0820152604051611cfe81611ba2565b83815283602082015260c08201528260e08201528261010082015282610120820152826101408201528261016082015282610180820152826101a0820152826101c082015260606101e082015260606102008201520152565b604051906101e082018281106001600160401b03821117610d9f5760405260606101c0835f81525f60208201525f60408201525f838201525f60808201525f60a0820152611da3611c65565b60c08201528260e08201525f6101008201525f6101208201525f6101408201525f610160820152826101808201525f6101a08201520152565b51908115158203610b7657565b51906001600160a01b0382168203610b7657565b6001600160401b038111610d9f57601f01601f191660200190565b929192611e2482611dfd565b91611e326040519384611c0e565b829481845281830111610b76578281602093845f96015e010152565b9080601f83011215610b76578151611e6892602001611e18565b90565b90602082820312610b765781516001600160401b038111610b7657611e689201611e4e565b90816020910312610b76575160ff81168103610b765790565b51906001600160801b0382168203610b7657565b51906001600160401b0382168203610b7657565b90816020910312610b7657516001600160601b0381168103610b765790565b6001600160401b038111610d9f5760051b60200190565b805115611f145760200190565b634e487b7160e01b5f52603260045260245ffd5b8051821015611f145760209160051b010190565b908160a0910312610b7657608060405191611f5683611bd8565b611f5f81611de9565b8352611f6d60208201611de9565b6020840152611f7e60408201611de9565b6040840152611f8f60608201611de9565b60608401520151608082015290565b6040808252600490820152637468697360e01b60608201526001600160a01b03909116602082015260800190565b60405190611fd982611bd8565b5f6080838281528260208201528260408201528260608201520152565b6040519061200382611bbd565b5f60a08361200f611fcc565b815260405161201d81611bbd565b838152836020820152836040820152836060820152836080820152838382015260208201528260408201528260608201528260808201520152565b6040519061206582611bf3565b5f6040838281528260208201520152565b90816060910312610b76576120ad604080519261209284611bf3565b805184526120a260208201611ea9565b602085015201611ea9565b604082015290565b604051906120c282611bbd565b815f81525f60208201525f60408201526040516120de81611ba2565b5f81525f602082015260608201526120f4612058565b608082015260a0612103611ff6565b910152565b9397969594929192612118611d57565b6001600160a01b038381168083526040516399e9918360e01b815260048101829052929b9097909116949091602081602481895afa908115610b82575f91613b15575b5060808c015260405160208101906121778161075d8885611f9e565b51902060405190632f0374dd60e21b82526004820152602081602481895afa908115610b82575f91613ae3575b506101608c01526001600160a01b03168015159081613a74575b501561321157505050506020860190600182526040516307f1b29b60e11b8152602081600481875afa908115610b82575f916131d7575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610b82575f9161319d575b506001600160a01b0316606088015260405163e4baaddf60e01b8152602081600481875afa908115610b82575f91613163575b506001600160a01b031660a088018181526040516370a0823160e01b8152600481018690529091602090829060249082905afa908115610b82575f91613131575b50610100890152604051634450bdef60e11b815290602082600481885afa8015610b82575f906130fe575b6101208a015251604051635edec50d60e01b81526001600160a01b039182166004820152926020925083916024918391165afa908115610b82575f916130c4575b5061305857505060a08401516001600160a01b031690612328611c65565b926040516338d52e0f60e01b8152602081600481875afa908115610b82575f9161301e575b506040516395d89b4160e01b81525f81600481885afa908115610b82575f91613004575b506040516306fdde0360e01b81525f81600481895afa908115610b82575f91612fea575b5060405163313ce56760e01b8152906020826004818a5afa918215610b82575f92612fc9575b50604051632ba9c2b360e21b8152926020846004818b5afa938415610b82575f94612fa8575b506123ea611c2f565b505f8060405160208101906342580cb760e11b82526004815261240e602482611c0e565b51908b5afa61241b613e80565b9015612f6d57805181019060e08160208401930312610b765760208101516001600160f81b0319811690819003610b765760408201516001600160401b038111610b765783602061246e92850101611e4e565b60608301516001600160401b038111610b765784602061249092860101611e4e565b608084015160a08501516001600160a01b0381169491939190859003610b765760c08601519560e0810151906001600160401b038211610b7657019680603f89011215610b765760208801516124e581611ef0565b986124f36040519a8b611c0e565b818a52602080808c019360051b83010101928311610b7657604001905b828210612f5d57505050926125369a98959260ff9a9794928b9996936040519d8e611b87565b8d5260208d015260408c015260608b015260808a015260a089015260c08801526040519761256389611bbd565b60018060a01b031688526020880152604087015216606085015216608083015260a08201528452604051638da5cb5b60e01b8152602081600481875afa908115610b82575f91612f23575b506001600160a01b031660208581019190915260405163e66f53b760e01b81529081600481875afa908115610b82575f91612ee9575b506001600160a01b031660408581019190915251630229549960e51b8152602081600481875afa908115610b82575f91612eaf575b506001600160a01b031660608501526040516334cc866d60e21b8152602081600481875afa908115610b82575f91612e7d575b50608085015260408051637cc4d9a160e01b81529081600481875afa908115610b82575f91612e5e575b5060a085015260408051633b1618dd60e11b81529081600481875afa908115610b82575f91612e05575b5060c0850152604051631c61872f60e31b8152602081600481875afa908115610b82575f91612dcb575b506001600160a01b031660e085015260405163ddca3f4360e01b8152602081600481875afa8015610b82576001600160601b03915f91612dac575b501661010085015260405163011a412160e61b8152602081600481875afa908115610b82575f91612d72575b506001600160a01b031661012085015260405163388af5b560e01b8152602081600481875afa908115610b82575f91612d38575b506001600160a01b03166101408501526040516318160ddd60e01b8152602081600481875afa908115610b82575f91612d06575b5061016085015260405163568efc0760e01b8152602081600481875afa908115610b82575f91612cd4575b506101808501526040516370a0823160e01b815261dead6004820152602081602481875afa908115610b82575f91612ca2575b506102208501525f806040516020810190630872d2c560e21b825260048152612821602482611c0e565b5190865afa61282e613e80565b9080612c96575b612c6d575b50604051630a17b31360e41b8152602081600481875afa908115610b82575f91612c3b575b5061286981613eaf565b6101e086019081525f5b828110612bc85750506040516333f91ebb60e01b81529050602081600481875afa908115610b82575f91612b96575b506128ac81613eaf565b9061020086019182525f5b818110612b2357505060c087019485525151926128d384611ef0565b946128e16040519687611c0e565b848652601f196128f086611ef0565b015f5b818110612b0c57505060e088019586525f5b8581106129155750505050505050565b6129258161020084510151611f28565b519061292f6120b5565b91604051636638c7bb60e11b8152816004820152606081602481895afa908115610b82575f91612a8f575b5080516001600160b81b031684526020808201511515908501526040908101516001600160401b031684820152805163518df2eb60e11b8152600481018390529081602481895afa908115610b82575f91612a61575b506060848101919091526040516349e2903160e11b8152600481018390526001600160a01b0387166024820152919082806044810103816001600160a01b038c165afa938415610b8257612a1a888593600197612a2c965f91612a33575b5060808501528b613b47565b60a08201528a5190610b2c8383611f28565b5001612905565b612a54915060603d8111612a5a575b612a4c8183611c0e565b810190612076565b5f612a0e565b503d612a42565b612a82915060403d8111612a88575b612a7a8183611c0e565b810190613e40565b5f6129b0565b503d612a70565b90506060813d8211612b04575b81612aa960609383611c0e565b81010312610b7657604051612abd81611bf3565b8151906001600160b81b0382168203610b7657612af960406001600160401b039481948452612aee60208201611ddc565b602085015201611ebd565b82820152915061295a565b3d9150612a9c565b602090612b176120b5565b82828b010152016128f3565b6040516362518ddf60e01b815260048101829052906020826024818a5afa8015610b82575f90612b64575b60019250612b5d828651611f28565b52016128b7565b506020823d8211612b8e575b81612b7d60209383611c0e565b81010312610b765760019151612b4e565b3d9150612b70565b90506020813d602011612bc0575b81612bb160209383611c0e565b81010312610b7657515f6128a2565b3d9150612ba4565b60405163f7d1852160e01b815260048101829052906020826024818a5afa8015610b82575f90612c09575b60019250612c02828551611f28565b5201612873565b506020823d8211612c33575b81612c2260209383611c0e565b81010312610b765760019151612bf3565b3d9150612c15565b90506020813d602011612c65575b81612c5660209383611c0e565b81010312610b7657515f61285f565b3d9150612c49565b60016101a086015260208151918180820193849201010312610b7657516101c08501525f61283a565b50602081511015612835565b90506020813d602011612ccc575b81612cbd60209383611c0e565b81010312610b7657515f6127f7565b3d9150612cb0565b90506020813d602011612cfe575b81612cef60209383611c0e565b81010312610b7657515f6127c4565b3d9150612ce2565b90506020813d602011612d30575b81612d2160209383611c0e565b81010312610b7657515f612799565b3d9150612d14565b90506020813d602011612d6a575b81612d5360209383611c0e565b81010312610b7657612d6490611de9565b5f612765565b3d9150612d46565b90506020813d602011612da4575b81612d8d60209383611c0e565b81010312610b7657612d9e90611de9565b5f612731565b3d9150612d80565b612dc5915060203d60201161125b5761124d8183611c0e565b5f612705565b90506020813d602011612dfd575b81612de660209383611c0e565b81010312610b7657612df790611de9565b5f6126ca565b3d9150612dd9565b90506040813d604011612e56575b81612e2060409383611c0e565b81010312610b7657612e4b602060405192612e3a84611ba2565b612e4381611de9565b845201611ebd565b60208201525f6126a0565b3d9150612e13565b612e77915060403d604011612a8857612a7a8183611c0e565b5f612676565b90506020813d602011612ea7575b81612e9860209383611c0e565b81010312610b7657515f61264c565b3d9150612e8b565b90506020813d602011612ee1575b81612eca60209383611c0e565b81010312610b7657612edb90611de9565b5f612619565b3d9150612ebd565b90506020813d602011612f1b575b81612f0460209383611c0e565b81010312610b7657612f1590611de9565b5f6125e4565b3d9150612ef7565b90506020813d602011612f55575b81612f3e60209383611c0e565b81010312610b7657612f4f90611de9565b5f6125ae565b3d9150612f31565b8151815260209182019101612510565b60405162461bcd60e51b8152602060048201526013602482015272195a5c0dcc4c911bdb585a5b8819985a5b1959606a1b6044820152606490fd5b612fc291945060203d602011611493576114848183611c0e565b925f6123e1565b612fe391925060203d602011611493576114848183611c0e565b905f6123bb565b612ffe91503d805f833e6114af8183611c0e565b5f612395565b61301891503d805f833e6114af8183611c0e565b5f612371565b90506020813d602011613050575b8161303960209383611c0e565b81010312610b765761304a90611de9565b5f61234d565b3d915061302c565b6004908190526040516356c0757360e01b8152949594935060209250839182905afa908115610b82575f91613092575b5061014082015290565b90506020813d6020116130bc575b816130ad60209383611c0e565b81010312610b7657515f613088565b3d91506130a0565b90506020813d6020116130f6575b816130df60209383611c0e565b81010312610b76576130f090611ddc565b5f61230a565b3d91506130d2565b506020823d602011613129575b8161311860209383611c0e565b81010312610b7657602091516122c9565b3d915061310b565b90506020813d60201161315b575b8161314c60209383611c0e565b81010312610b7657515f61229e565b3d915061313f565b90506020813d602011613195575b8161317e60209383611c0e565b81010312610b765761318f90611de9565b5f61225d565b3d9150613171565b90506020813d6020116131cf575b816131b860209383611c0e565b81010312610b76576131c990611de9565b5f61222a565b3d91506131ab565b90506020813d602011613209575b816131f260209383611c0e565b81010312610b765761320390611de9565b5f6121f5565b3d91506131e5565b92969195935090916001600160a01b03168015159081613a05575b50156135ad5750600260208801526040516307f1b29b60e11b8152602081600481875afa908115610b82575f91613573575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610b82575f91613539575b506001600160a01b0316606088015260405163b045ff5b60e01b815293602085600481875afa948515610b82575f95613505575b506132d185611ef0565b936132df6040519586611c0e565b858552601f196132ee87611ef0565b015f5b8181106134c157505061018089019485525f5b868110613315575050505050505050565b604051631f1a892160e11b81526004810182905260a081602481865afa908115610b82575f91613493575b50604051602081019061335382846115cc565b60a0815261336260c082611c0e565b5190209080613372848a51611f28565b51526040516349e2903160e11b8152600481018390526001600160a01b0386166024820152606081806044810103816001600160a01b038c165afa908115610b82576133f4936133de92868c8b945f9361346a575b506020916133d59151611f28565b51015289613b47565b60406133eb858b51611f28565b51015284613dde565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610b82575f90613438575b60019250606061342f838a51611f28565b51015201613304565b506020823d8211613462575b8161345160209383611c0e565b81010312610b76576001915161341e565b3d9150613444565b6133d59193509161348a60209360603d8111612a5a57612a4c8183611c0e565b939150916133c7565b6134b4915060a03d81116134ba575b6134ac8183611c0e565b810190611f3c565b5f613340565b503d6134a2565b6020906040516134d081611b6c565b6134d8611fcc565b81526134e2612058565b838201526134ee611ff6565b60408201525f606082015282828a010152016132f1565b9094506020813d602011613531575b8161352160209383611c0e565b81010312610b765751935f6132c7565b3d9150613514565b90506020813d60201161356b575b8161355460209383611c0e565b81010312610b765761356590611de9565b5f613293565b3d9150613547565b90506020813d6020116135a5575b8161358e60209383611c0e565b81010312610b765761359f90611de9565b5f61325e565b3d9150613581565b9093919291906001600160a01b03168015159081613996575b501561398357600360208801526040516307f1b29b60e11b8152602081600481865afa908115610b82575f91613949575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481865afa908115610b82575f9161390f575b506001600160a01b03166060880152604051630399e3a560e41b8152602081600481865afa908115610b82575f916138d5575b506001600160a01b03166101a088015260405163ace48b4560e01b815293602085600481865afa948515610b82575f956138a1575b5061369e85611ef0565b936136ac6040519586611c0e565b858552601f196136bb87611ef0565b015f5b81811061386b5750506101c089019485525f5b8681106136e2575050505050505050565b60405163779a968360e01b815260048101829052602081602481895afa908115610b82575f9161383a575b508061371a838951611f28565b5152604051630dd5aa9b60e31b8152600481018290526020816024818a5afa8015610b825785915f91613804575b509161376492602061375b868c51611f28565b51015284613b47565b6040613771838951611f28565b51015261378e6040613784838951611f28565b5101515185613dde565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610b82575f906137d2575b6001925060606137c9838a51611f28565b510152016136d1565b506020823d82116137fc575b816137eb60209383611c0e565b81010312610b7657600191516137b8565b3d91506137de565b9150506020813d8211613832575b8161381f60209383611c0e565b81010312610b7657518490613764613748565b3d9150613812565b90506020813d8211613863575b8161385460209383611c0e565b81010312610b7657515f61370d565b3d9150613847565b60209060405161387a81611b6c565b5f81525f8382015261388a611ff6565b60408201525f606082015282828a010152016136be565b9094506020813d6020116138cd575b816138bd60209383611c0e565b81010312610b765751935f613694565b3d91506138b0565b90506020813d602011613907575b816138f060209383611c0e565b81010312610b765761390190611de9565b5f61365f565b3d91506138e3565b90506020813d602011613941575b8161392a60209383611c0e565b81010312610b765761393b90611de9565b5f61362c565b3d915061391d565b90506020813d60201161397b575b8161396460209383611c0e565b81010312610b765761397590611de9565b5f6135f7565b3d9150613957565b50636364223f60e01b5f5260045260245ffd5b60249150602090604051928380926335abafe560e21b82528760048301525afa908115610b82575f916139cb575b505f6135c6565b90506020813d6020116139fd575b816139e660209383611c0e565b81010312610b76576139f790611ddc565b5f6139c4565b3d91506139d9565b602491506020906040519283809263230dbab560e01b82528960048301525afa908115610b82575f91613a3a575b505f61322c565b90506020813d602011613a6c575b81613a5560209383611c0e565b81010312610b7657613a6690611ddc565b5f613a33565b3d9150613a48565b6024915060209060405192838092632c77566560e01b82528b60048301525afa908115610b82575f91613aa9575b505f6121be565b90506020813d602011613adb575b81613ac460209383611c0e565b81010312610b7657613ad590611ddc565b5f613aa2565b3d9150613ab7565b90506020813d602011613b0d575b81613afe60209383611c0e565b81010312610b7657515f6121a4565b3d9150613af1565b90506020813d602011613b3f575b81613b3060209383611c0e565b81010312610b7657515f61215b565b3d9150613b23565b929190613b52611ff6565b604051632c3c915760e01b81526004810183905290946001600160a01b03169060a081602481855afa908115610b82575f91613dbf575b508552604051632e3071cd60e11b81526004810183905260c081602481855afa908115610b82575f91613d1c575b506044916060916020880152604051928380926349e2903160e11b825286600483015261dead60248301525afa908115610b82575f91613cfd575b505160a08501528351604001516001600160a01b031680613c91575b508351606001516001600160a01b0392831692168214613c2c575050565b6020906024604051809481936301977b5760e01b835260048301525afa908115610b82575f91613c5f575b506080830152565b90506020813d602011613c89575b81613c7a60209383611c0e565b81010312610b7657515f613c57565b3d9150613c6d565b60206004916040519283809263501ad8ff60e11b82525afa5f9181613cc9575b5015613c0e576001604086015260608501525f613c0e565b9091506020813d602011613cf5575b81613ce560209383611c0e565b81010312610b765751905f613cb1565b3d9150613cd8565b613d16915060603d606011612a5a57612a4c8183611c0e565b5f613bf2565b905060c0813d60c011613db7575b81613d3760c09383611c0e565b81010312610b7657604491606091613daa60a060405192613d5784611bbd565b613d6081611ea9565b8452613d6e60208201611ea9565b6020850152613d7f60408201611ea9565b6040850152613d8f868201611ea9565b86850152613d9f60808201611ea9565b608085015201611ea9565b60a0820152915091613bb7565b3d9150613d2a565b613dd8915060a03d60a0116134ba576134ac8183611c0e565b5f613b89565b90613e2960405191602083019360e08552601161010085015270746869732f6d61726b6574506172616d7360781b61012085015260018060a01b0316604084015260608301906115cc565b6101208152613e3a61014082611c0e565b51902090565b90816040910312610b765760405190613e5882611ba2565b80516001600160c01b0381168103610b76578252613e7890602001611ebd565b602082015290565b3d15613eaa573d90613e9182611dfd565b91613e9f6040519384611c0e565b82523d5f602084013e565b606090565b90613eb982611ef0565b613ec66040519182611c0e565b8281528092613ed7601f1991611ef0565b019060203691013756fea264697066735822122060de83cdbbbd710e2e36dde7ffeed49619da152fb693c79d787ddeaf15f408fb64736f6c63430008240033";

/** @internal Deployless `GetAccrualVaultV2` query runtime bytecode. */
export const deployedCode =
  "0x60806040526004361015610011575f80fd5b5f3560e01c638509bc8914610024575f80fd5b34610b765760e0366003190112610b76576004356001600160a01b0381169003610b76576024356001600160a01b0381169003610b76576044356001600160a01b0381169003610b76576064356001600160a01b0381169003610b76576084356001600160a01b0381169003610b765760a4356001600160a01b0381169003610b765760c4356001600160a01b0381169003610b76576103606040526040516100cc81611b6c565b5f8082526060602083018190526040830181905280830182905260809290925260a081905260c081905260e08190526101008190526101208190526101408190526101608190526101808290526101a08190526101c0919091526101e08190526102008190526102208190526102408190526102608190526102808190526102a08190526102c05261015c611d57565b6102e0526060610300525f61032081905261034052604051635edec50d60e01b81526001600160a01b0360048035821690830152602090829060249082908235165afa908115610b82575f9161153b575b5015611512576040516338d52e0f60e01b815260208160048181356001600160a01b03165afa908115610b82575f916114d8575b506040516395d89b4160e01b81525f8160048181356001600160a01b03165afa908115610b82575f916114be575b506040516306fdde0360e01b8152905f8260048181356001600160a01b03165afa918215610b82575f9261149a575b5060405163313ce56760e01b81529160208360048181356001600160a01b03165afa918215610b825760ff935f93611469575b506040519461027f86611b6c565b60018060a01b03168552602085015260408401521660608201526080526040516338d52e0f60e01b815260208160048160018060a01b038235165afa908115610b82575f9161142f575b506001600160a01b0390811660a05260405163ce04bebb60e01b815290602090829060049082908235165afa8015610b82575f906113ef575b6001600160801b031660c052506040516318160ddd60e01b815260208160048181356001600160a01b03165afa908115610b82575f916113bd575b5060e0526040516331c6651b60e21b815260208160048181356001600160a01b03165afa908115610b82575f9161138b575b506101005260405163ece1d6e560e01b815260208160048181356001600160a01b03165afa8015610b82575f9061134b575b6001600160401b0316610120525060405163c046371160e01b815260208160048181356001600160a01b03165afa8015610b82575f9061130b575b6001600160401b0316610140525060405163ad468d1160e01b815260208160048181356001600160a01b03165afa908115610b82575f916112d1575b506001600160a01b03908116610160526040516305c0524560e31b8152905f90829060049082908235165afa908115610b82575f91611281575b50610180526040516343bc43c160e11b815260208160048181356001600160a01b03165afa8015610b82576001600160601b03915f91611262575b50166101e05260405163537bfaeb60e11b815260208160048181356001600160a01b03165afa8015610b82576001600160601b03915f91611233575b50166102005260405163ed27f7c960e01b815260208160048181356001600160a01b03165afa908115610b82575f916111f9575b506001600160a01b03908116610220526040516306d9a30160e41b815290602090829060049082908235165afa908115610b82575f916111bf575b506001600160a01b0316610240526101e0516001600160601b0316156111b857610220516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610b82575f9161117e575b505b151561026052610200516001600160601b03161561117757610240516040516326326d2760e21b81526001600160a01b039182166004808301919091529091602091839160249183919035165afa908115610b82575f9161113d575b505b15156102805260a0516040516370a0823160e01b81526001600160a01b0360048035821690830152909160209183916024918391165afa908115610b82575f9161110b575b506102a0526040516370a0823160e01b815261dead60048083019190915260209082906024908290356001600160a01b03165afa908115610b82575f916110d9575b50806102a060800152604051906303d1689d60e11b8252600482015260208160248160018060a01b03600435165afa908115610b82575f916110a7575b50610340526044356001600160a01b0316151580611026575b6084356001600160a01b031615159081610fa3575b8080610f96575b610f7357808115610f6c575b15156101a05215610db35750604080519061071c8183611c0e565b600182525f5b601f1982018110610d705750506101c052610160516040516107a69160208201919061076b90829061075d906001600160a01b031685611f9e565b03601f198101835282611c0e565b5190206040519061077b82611b6c565b81525f60208201525f60408201525f606082015261014060800151906107a082611f07565b52611f07565b505b6101c051515f5b818110610c0a57610160516001600160a01b031680610bd6575b50604051630b54457960e31b815260208160048181356001600160a01b03165afa908115610b82575f91610ba4575b5061080281611ef0565b61080f6040519182611c0e565b818152601f1961081e83611ef0565b015f5b818110610b8d575050610300525f5b818110610abd5760405160208152806109206080516102e0602084015260018060a01b03815116610300840152606061089561087d60208401516080610320880152610380870190611575565b60408401518682036102ff1901610340880152611575565b91015161036084015260a080516001600160a01b03908116604086015260c080516001600160801b0316606087015260e08051608088015261010080519488019490945261012080516001600160401b03908116938901939093526101405190921690870152610160519091169185019190915261018051848303601f190191850191909152611575565b6101a05115156101408301526101c051828203601f19016101608401528051808352602092830192909101905f5b818110610a8357505050610a05906001600160601b0361016060800151166101808401526001600160601b0361018060800151166101a084015260018060a01b036101a060800151166101c084015260018060a01b036101c060800151166101e08401526101e06080015115156102008401526102006080015115156102208401526102206080015161024084015261024060800151151561026084015261026060800151601f1984830301610280850152611697565b61030051601f19838303016102a084015280518083526020600582901b8401810193928101925f918101905b838310610a5257610320516102c0880152610340516102e088015286860387f35b919395509193602080610a71600193601f198682030187528951611697565b97019301930190928695949293610a31565b919350916020608060019260608751805183528481015185840152604081015160408401520151606082015201940191019184939261094e565b604051906313bd406b60e21b825280600483015260208260248160018060a01b03600435165afa918215610b82575f92610b39575b50610b3281610b1d60019460c4359060a4359060843590606435906044359060243590600435612108565b6103005190610b2c8383611f28565b52611f28565b5001610830565b91506020823d8211610b7a575b81610b5360209383611c0e565b81010312610b7657610b3281610b1d610b6d600195611de9565b94505050610af2565b5f80fd5b3d9150610b46565b6040513d5f823e3d90fd5b602090610b98611d57565b82828601015201610821565b90506020813d602011610bce575b81610bbf60209383611c0e565b81010312610b765751816107f8565b3d9150610bb2565b60016102c052610c009060c4359060a4359060843590606435906044359060243590600435612108565b6102e052806107c9565b610c1a8161014060800151611f28565b5190815160405190632f0374dd60e21b8252600482015260208160248160018060a01b03600435165afa908115610b82575f91610d3f575b50602083015281516040519063a68bafa360e01b8252600482015260208160248160018060a01b03600435165afa908115610b82575f91610d0e575b5060408301528151916040519263c69507dd60e01b8452600484015260208360248160018060a01b03600435165afa928315610b82575f93610cda575b509160606001930152016107af565b92506020833d8211610d06575b81610cf460209383611c0e565b81010312610b76579151916060610ccb565b3d9150610ce7565b90506020813d8211610d37575b81610d2860209383611c0e565b81010312610b7657515f610c8e565b3d9150610d1b565b90506020813d8211610d68575b81610d5960209383611c0e565b81010312610b7657515f610c52565b3d9150610d4c565b602090604051610d7f81611b6c565b5f81525f838201525f60408201525f606082015282828601015201610722565b634e487b7160e01b5f52604160045260245ffd5b156107a857610dd16101006080015160208082518301019101611f3c565b6101605160405163cc3802bf60e01b8152915f91839160a49183916001600160a01b0390911690610e069060048401906115cc565b5afa908115610b82575f91610edc575b508051610e2281611ef0565b90610e306040519283611c0e565b808252610e3f601f1991611ef0565b015f5b818110610ead5750506101c0525f5b8151811015610ea65780610e9f81610e6b60019486611f28565b5160405190610e7982611b6c565b81525f60208201525f60408201525f60608201526101406080015190610b2c8383611f28565b5001610e51565b50506107a8565b602090604051610ebc81611b6c565b5f81525f838201525f60408201525f606082015282828601015201610e42565b90503d805f833e610eed8183611c0e565b810190602081830312610b76578051906001600160401b038211610b7657019080601f83011215610b76578151610f2381611ef0565b92610f316040519485611c0e565b81845260208085019260051b820101928311610b7657602001905b828210610f5c575050505f610e16565b8151815260209182019101610f4c565b5081610701565b61016051636364223f60e01b5f9081526001600160a01b03909116600452602490fd5b50610180515115156106f5565b610160516040516335abafe560e21b81526001600160a01b03918216600482015291925060209082906024908290608435165afa908115610b82575f91610fec575b50906106ee565b90506020813d60201161101e575b8161100760209383611c0e565b81010312610b765761101890611ddc565b5f610fe5565b3d9150610ffa565b5061016051604051632c77566560e01b81526001600160a01b0391821660048201529060209082906024908290604435165afa908115610b82575f9161106d575b506106d9565b90506020813d60201161109f575b8161108860209383611c0e565b81010312610b765761109990611ddc565b5f611067565b3d915061107b565b90506020813d6020116110d1575b816110c260209383611c0e565b81010312610b7657515f6106c0565b3d91506110b5565b90506020813d602011611103575b816110f460209383611c0e565b81010312610b7657515f610683565b3d91506110e7565b90506020813d602011611135575b8161112660209383611c0e565b81010312610b7657515f610641565b3d9150611119565b90506020813d60201161116f575b8161115860209383611c0e565b81010312610b765761116990611ddc565b5f6105fa565b3d915061114b565b60016105fc565b90506020813d6020116111b0575b8161119960209383611c0e565b81010312610b76576111aa90611ddc565b5f61059c565b3d915061118c565b600161059e565b90506020813d6020116111f1575b816111da60209383611c0e565b81010312610b76576111eb90611de9565b5f610538565b3d91506111cd565b90506020813d60201161122b575b8161121460209383611c0e565b81010312610b765761122590611de9565b5f6104fd565b3d9150611207565b611255915060203d60201161125b575b61124d8183611c0e565b810190611ed1565b5f6104c9565b503d611243565b61127b915060203d60201161125b5761124d8183611c0e565b5f61048d565b90503d805f833e6112928183611c0e565b810190602081830312610b76578051906001600160401b038211610b7657019080601f83011215610b765781516112cb92602001611e18565b5f610452565b90506020813d602011611303575b816112ec60209383611c0e565b81010312610b76576112fd90611de9565b5f610418565b3d91506112df565b506020813d602011611343575b8161132560209383611c0e565b81010312610b765761133e6001600160401b0391611ebd565b6103dc565b3d9150611318565b506020813d602011611383575b8161136560209383611c0e565b81010312610b765761137e6001600160401b0391611ebd565b6103a1565b3d9150611358565b90506020813d6020116113b5575b816113a660209383611c0e565b81010312610b7657515f61036f565b3d9150611399565b90506020813d6020116113e7575b816113d860209383611c0e565b81010312610b7657515f61033d565b3d91506113cb565b506020813d602011611427575b8161140960209383611c0e565b81010312610b76576114226001600160801b0391611ea9565b610302565b3d91506113fc565b90506020813d602011611461575b8161144a60209383611c0e565b81010312610b765761145b90611de9565b5f6102c9565b3d915061143d565b61148c91935060203d602011611493575b6114848183611c0e565b810190611e90565b915f610271565b503d61147a565b6114b79192503d805f833e6114af8183611c0e565b810190611e6b565b905f61023e565b6114d291503d805f833e6114af8183611c0e565b5f61020f565b90506020813d60201161150a575b816114f360209383611c0e565b81010312610b765761150490611de9565b5f6101e1565b3d91506114e6565b63634ba39d60e11b5f908152602480356001600160a01b03908116600490815235169052604490fd5b90506020813d60201161156d575b8161155660209383611c0e565b81010312610b765761156790611ddc565b5f6101ad565b3d9150611549565b805180835260209291819084018484015e5f828201840152601f01601f1916010190565b90602080835192838152019201905f5b8181106115b65750505090565b82518452602093840193909201916001016115a9565b80516001600160a01b03908116835260208083015182169084015260408083015182169084015260608083015190911690830152608090810151910152565b60a06101c09161161c8482516115cc565b6001600160801b0382602083015182815116828801528260208201511660c08801528260408201511660e0880152826060820151166101008801528260808201511661012088015201511661014085015260408101511515610160850152606081015161018085015260808101516101a08501520151910152565b60018060a01b03815116825260ff602082015116602083015260018060a01b03604082015116604083015260018060a01b0360608201511660608301526080810151608083015260018060a01b0360a08201511660a083015260c0810151906101e060c084015281516102806101e085015260018060a01b0381511661046085015260a0611751611739602084015160c0610480890152610520880190611575565b604084015187820361045f19016104a0890152611575565b9160608101516104c087015260808101516104e0870152015161045f198583030161050086015260ff60f81b815116825260c06117b26117a0602084015160e0602087015260e0860190611575565b60408401518582036040870152611575565b916060810151606085015260018060a01b03608082015116608085015260a081015160a085015201519160c0818303910152602080835192838152019201905f5b818110611b56575050506020838101516001600160a01b0390811661020087015260408501518116610220878101919091526060860151909116610240870152608085015161026087015260a085015180516001600160c01b0316610280880152909101516001600160401b03166102a0860152906119359061191c9060c086015180516001600160a01b039081166102c08a01526020909101516001600160401b03166102e089015260e087015181166103008901526101008701516103208901526101208701518116610340890152610140870151166103608801526101608601516103808801526101808601516103a08801526101a086015115156103c08801526101c08601516103e08801526101e08601516101df1988830301610400890152611599565b6102008501518682036101df1901610420880152611599565b92015161044084015260e08101519183810360e0850152602080845192838152019301905f5b818110611aae5750505061010081015161010084015261012081015161012084015261014081015161014084015261016081015161016084015261018081015191838103610180850152602080845192838152019301905f5b818110611a3e575050506101c09060018060a01b036101a0820151166101a08501520151916101c0818303910152602080835192838152019201905f5b8181106119fe5750505090565b909192602061024060019260608751805183528481015185840152611a2b6040820151604085019061160b565b01516102208201520194019291016119f1565b909193602061030060019260608851611a588382516115cc565b611a888582015160a08501906001600160801b036040809280518552826020820151166020860152015116910152565b611a9b604082015161010085019061160b565b01516102e08201520195019291016119b4565b90919360206102e0600192611b4b60a0895180518452858101511515868501526001600160401b036040820151166040850152611b0e606082015160608601906001600160401b036020809260018060c01b038151168552015116910152565b611b3e6080820151838601906001600160801b036040809280518552826020820151166020860152015116910152565b015161010083019061160b565b01950192910161195b565b82518452602093840193909201916001016117f3565b608081019081106001600160401b03821117610d9f57604052565b60e081019081106001600160401b03821117610d9f57604052565b604081019081106001600160401b03821117610d9f57604052565b60c081019081106001600160401b03821117610d9f57604052565b60a081019081106001600160401b03821117610d9f57604052565b606081019081106001600160401b03821117610d9f57604052565b90601f801991011681019081106001600160401b03821117610d9f57604052565b60405190611c3c82611b87565b606060c0835f81528260208201528260408201525f838201525f60808201525f60a08201520152565b6040519061024082018281106001600160401b03821117610d9f576040525f61022083604051611c9481611bbd565b8381526060602082015260606040820152836060820152836080820152611cb9611c2f565b60a08201528152826020820152826040820152826060820152826080820152604051611ce481611ba2565b83815283602082015260a0820152604051611cfe81611ba2565b83815283602082015260c08201528260e08201528261010082015282610120820152826101408201528261016082015282610180820152826101a0820152826101c082015260606101e082015260606102008201520152565b604051906101e082018281106001600160401b03821117610d9f5760405260606101c0835f81525f60208201525f60408201525f838201525f60808201525f60a0820152611da3611c65565b60c08201528260e08201525f6101008201525f6101208201525f6101408201525f610160820152826101808201525f6101a08201520152565b51908115158203610b7657565b51906001600160a01b0382168203610b7657565b6001600160401b038111610d9f57601f01601f191660200190565b929192611e2482611dfd565b91611e326040519384611c0e565b829481845281830111610b76578281602093845f96015e010152565b9080601f83011215610b76578151611e6892602001611e18565b90565b90602082820312610b765781516001600160401b038111610b7657611e689201611e4e565b90816020910312610b76575160ff81168103610b765790565b51906001600160801b0382168203610b7657565b51906001600160401b0382168203610b7657565b90816020910312610b7657516001600160601b0381168103610b765790565b6001600160401b038111610d9f5760051b60200190565b805115611f145760200190565b634e487b7160e01b5f52603260045260245ffd5b8051821015611f145760209160051b010190565b908160a0910312610b7657608060405191611f5683611bd8565b611f5f81611de9565b8352611f6d60208201611de9565b6020840152611f7e60408201611de9565b6040840152611f8f60608201611de9565b60608401520151608082015290565b6040808252600490820152637468697360e01b60608201526001600160a01b03909116602082015260800190565b60405190611fd982611bd8565b5f6080838281528260208201528260408201528260608201520152565b6040519061200382611bbd565b5f60a08361200f611fcc565b815260405161201d81611bbd565b838152836020820152836040820152836060820152836080820152838382015260208201528260408201528260608201528260808201520152565b6040519061206582611bf3565b5f6040838281528260208201520152565b90816060910312610b76576120ad604080519261209284611bf3565b805184526120a260208201611ea9565b602085015201611ea9565b604082015290565b604051906120c282611bbd565b815f81525f60208201525f60408201526040516120de81611ba2565b5f81525f602082015260608201526120f4612058565b608082015260a0612103611ff6565b910152565b9397969594929192612118611d57565b6001600160a01b038381168083526040516399e9918360e01b815260048101829052929b9097909116949091602081602481895afa908115610b82575f91613b15575b5060808c015260405160208101906121778161075d8885611f9e565b51902060405190632f0374dd60e21b82526004820152602081602481895afa908115610b82575f91613ae3575b506101608c01526001600160a01b03168015159081613a74575b501561321157505050506020860190600182526040516307f1b29b60e11b8152602081600481875afa908115610b82575f916131d7575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610b82575f9161319d575b506001600160a01b0316606088015260405163e4baaddf60e01b8152602081600481875afa908115610b82575f91613163575b506001600160a01b031660a088018181526040516370a0823160e01b8152600481018690529091602090829060249082905afa908115610b82575f91613131575b50610100890152604051634450bdef60e11b815290602082600481885afa8015610b82575f906130fe575b6101208a015251604051635edec50d60e01b81526001600160a01b039182166004820152926020925083916024918391165afa908115610b82575f916130c4575b5061305857505060a08401516001600160a01b031690612328611c65565b926040516338d52e0f60e01b8152602081600481875afa908115610b82575f9161301e575b506040516395d89b4160e01b81525f81600481885afa908115610b82575f91613004575b506040516306fdde0360e01b81525f81600481895afa908115610b82575f91612fea575b5060405163313ce56760e01b8152906020826004818a5afa918215610b82575f92612fc9575b50604051632ba9c2b360e21b8152926020846004818b5afa938415610b82575f94612fa8575b506123ea611c2f565b505f8060405160208101906342580cb760e11b82526004815261240e602482611c0e565b51908b5afa61241b613e80565b9015612f6d57805181019060e08160208401930312610b765760208101516001600160f81b0319811690819003610b765760408201516001600160401b038111610b765783602061246e92850101611e4e565b60608301516001600160401b038111610b765784602061249092860101611e4e565b608084015160a08501516001600160a01b0381169491939190859003610b765760c08601519560e0810151906001600160401b038211610b7657019680603f89011215610b765760208801516124e581611ef0565b986124f36040519a8b611c0e565b818a52602080808c019360051b83010101928311610b7657604001905b828210612f5d57505050926125369a98959260ff9a9794928b9996936040519d8e611b87565b8d5260208d015260408c015260608b015260808a015260a089015260c08801526040519761256389611bbd565b60018060a01b031688526020880152604087015216606085015216608083015260a08201528452604051638da5cb5b60e01b8152602081600481875afa908115610b82575f91612f23575b506001600160a01b031660208581019190915260405163e66f53b760e01b81529081600481875afa908115610b82575f91612ee9575b506001600160a01b031660408581019190915251630229549960e51b8152602081600481875afa908115610b82575f91612eaf575b506001600160a01b031660608501526040516334cc866d60e21b8152602081600481875afa908115610b82575f91612e7d575b50608085015260408051637cc4d9a160e01b81529081600481875afa908115610b82575f91612e5e575b5060a085015260408051633b1618dd60e11b81529081600481875afa908115610b82575f91612e05575b5060c0850152604051631c61872f60e31b8152602081600481875afa908115610b82575f91612dcb575b506001600160a01b031660e085015260405163ddca3f4360e01b8152602081600481875afa8015610b82576001600160601b03915f91612dac575b501661010085015260405163011a412160e61b8152602081600481875afa908115610b82575f91612d72575b506001600160a01b031661012085015260405163388af5b560e01b8152602081600481875afa908115610b82575f91612d38575b506001600160a01b03166101408501526040516318160ddd60e01b8152602081600481875afa908115610b82575f91612d06575b5061016085015260405163568efc0760e01b8152602081600481875afa908115610b82575f91612cd4575b506101808501526040516370a0823160e01b815261dead6004820152602081602481875afa908115610b82575f91612ca2575b506102208501525f806040516020810190630872d2c560e21b825260048152612821602482611c0e565b5190865afa61282e613e80565b9080612c96575b612c6d575b50604051630a17b31360e41b8152602081600481875afa908115610b82575f91612c3b575b5061286981613eaf565b6101e086019081525f5b828110612bc85750506040516333f91ebb60e01b81529050602081600481875afa908115610b82575f91612b96575b506128ac81613eaf565b9061020086019182525f5b818110612b2357505060c087019485525151926128d384611ef0565b946128e16040519687611c0e565b848652601f196128f086611ef0565b015f5b818110612b0c57505060e088019586525f5b8581106129155750505050505050565b6129258161020084510151611f28565b519061292f6120b5565b91604051636638c7bb60e11b8152816004820152606081602481895afa908115610b82575f91612a8f575b5080516001600160b81b031684526020808201511515908501526040908101516001600160401b031684820152805163518df2eb60e11b8152600481018390529081602481895afa908115610b82575f91612a61575b506060848101919091526040516349e2903160e11b8152600481018390526001600160a01b0387166024820152919082806044810103816001600160a01b038c165afa938415610b8257612a1a888593600197612a2c965f91612a33575b5060808501528b613b47565b60a08201528a5190610b2c8383611f28565b5001612905565b612a54915060603d8111612a5a575b612a4c8183611c0e565b810190612076565b5f612a0e565b503d612a42565b612a82915060403d8111612a88575b612a7a8183611c0e565b810190613e40565b5f6129b0565b503d612a70565b90506060813d8211612b04575b81612aa960609383611c0e565b81010312610b7657604051612abd81611bf3565b8151906001600160b81b0382168203610b7657612af960406001600160401b039481948452612aee60208201611ddc565b602085015201611ebd565b82820152915061295a565b3d9150612a9c565b602090612b176120b5565b82828b010152016128f3565b6040516362518ddf60e01b815260048101829052906020826024818a5afa8015610b82575f90612b64575b60019250612b5d828651611f28565b52016128b7565b506020823d8211612b8e575b81612b7d60209383611c0e565b81010312610b765760019151612b4e565b3d9150612b70565b90506020813d602011612bc0575b81612bb160209383611c0e565b81010312610b7657515f6128a2565b3d9150612ba4565b60405163f7d1852160e01b815260048101829052906020826024818a5afa8015610b82575f90612c09575b60019250612c02828551611f28565b5201612873565b506020823d8211612c33575b81612c2260209383611c0e565b81010312610b765760019151612bf3565b3d9150612c15565b90506020813d602011612c65575b81612c5660209383611c0e565b81010312610b7657515f61285f565b3d9150612c49565b60016101a086015260208151918180820193849201010312610b7657516101c08501525f61283a565b50602081511015612835565b90506020813d602011612ccc575b81612cbd60209383611c0e565b81010312610b7657515f6127f7565b3d9150612cb0565b90506020813d602011612cfe575b81612cef60209383611c0e565b81010312610b7657515f6127c4565b3d9150612ce2565b90506020813d602011612d30575b81612d2160209383611c0e565b81010312610b7657515f612799565b3d9150612d14565b90506020813d602011612d6a575b81612d5360209383611c0e565b81010312610b7657612d6490611de9565b5f612765565b3d9150612d46565b90506020813d602011612da4575b81612d8d60209383611c0e565b81010312610b7657612d9e90611de9565b5f612731565b3d9150612d80565b612dc5915060203d60201161125b5761124d8183611c0e565b5f612705565b90506020813d602011612dfd575b81612de660209383611c0e565b81010312610b7657612df790611de9565b5f6126ca565b3d9150612dd9565b90506040813d604011612e56575b81612e2060409383611c0e565b81010312610b7657612e4b602060405192612e3a84611ba2565b612e4381611de9565b845201611ebd565b60208201525f6126a0565b3d9150612e13565b612e77915060403d604011612a8857612a7a8183611c0e565b5f612676565b90506020813d602011612ea7575b81612e9860209383611c0e565b81010312610b7657515f61264c565b3d9150612e8b565b90506020813d602011612ee1575b81612eca60209383611c0e565b81010312610b7657612edb90611de9565b5f612619565b3d9150612ebd565b90506020813d602011612f1b575b81612f0460209383611c0e565b81010312610b7657612f1590611de9565b5f6125e4565b3d9150612ef7565b90506020813d602011612f55575b81612f3e60209383611c0e565b81010312610b7657612f4f90611de9565b5f6125ae565b3d9150612f31565b8151815260209182019101612510565b60405162461bcd60e51b8152602060048201526013602482015272195a5c0dcc4c911bdb585a5b8819985a5b1959606a1b6044820152606490fd5b612fc291945060203d602011611493576114848183611c0e565b925f6123e1565b612fe391925060203d602011611493576114848183611c0e565b905f6123bb565b612ffe91503d805f833e6114af8183611c0e565b5f612395565b61301891503d805f833e6114af8183611c0e565b5f612371565b90506020813d602011613050575b8161303960209383611c0e565b81010312610b765761304a90611de9565b5f61234d565b3d915061302c565b6004908190526040516356c0757360e01b8152949594935060209250839182905afa908115610b82575f91613092575b5061014082015290565b90506020813d6020116130bc575b816130ad60209383611c0e565b81010312610b7657515f613088565b3d91506130a0565b90506020813d6020116130f6575b816130df60209383611c0e565b81010312610b76576130f090611ddc565b5f61230a565b3d91506130d2565b506020823d602011613129575b8161311860209383611c0e565b81010312610b7657602091516122c9565b3d915061310b565b90506020813d60201161315b575b8161314c60209383611c0e565b81010312610b7657515f61229e565b3d915061313f565b90506020813d602011613195575b8161317e60209383611c0e565b81010312610b765761318f90611de9565b5f61225d565b3d9150613171565b90506020813d6020116131cf575b816131b860209383611c0e565b81010312610b76576131c990611de9565b5f61222a565b3d91506131ab565b90506020813d602011613209575b816131f260209383611c0e565b81010312610b765761320390611de9565b5f6121f5565b3d91506131e5565b92969195935090916001600160a01b03168015159081613a05575b50156135ad5750600260208801526040516307f1b29b60e11b8152602081600481875afa908115610b82575f91613573575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481875afa908115610b82575f91613539575b506001600160a01b0316606088015260405163b045ff5b60e01b815293602085600481875afa948515610b82575f95613505575b506132d185611ef0565b936132df6040519586611c0e565b858552601f196132ee87611ef0565b015f5b8181106134c157505061018089019485525f5b868110613315575050505050505050565b604051631f1a892160e11b81526004810182905260a081602481865afa908115610b82575f91613493575b50604051602081019061335382846115cc565b60a0815261336260c082611c0e565b5190209080613372848a51611f28565b51526040516349e2903160e11b8152600481018390526001600160a01b0386166024820152606081806044810103816001600160a01b038c165afa908115610b82576133f4936133de92868c8b945f9361346a575b506020916133d59151611f28565b51015289613b47565b60406133eb858b51611f28565b51015284613dde565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610b82575f90613438575b60019250606061342f838a51611f28565b51015201613304565b506020823d8211613462575b8161345160209383611c0e565b81010312610b76576001915161341e565b3d9150613444565b6133d59193509161348a60209360603d8111612a5a57612a4c8183611c0e565b939150916133c7565b6134b4915060a03d81116134ba575b6134ac8183611c0e565b810190611f3c565b5f613340565b503d6134a2565b6020906040516134d081611b6c565b6134d8611fcc565b81526134e2612058565b838201526134ee611ff6565b60408201525f606082015282828a010152016132f1565b9094506020813d602011613531575b8161352160209383611c0e565b81010312610b765751935f6132c7565b3d9150613514565b90506020813d60201161356b575b8161355460209383611c0e565b81010312610b765761356590611de9565b5f613293565b3d9150613547565b90506020813d6020116135a5575b8161358e60209383611c0e565b81010312610b765761359f90611de9565b5f61325e565b3d9150613581565b9093919291906001600160a01b03168015159081613996575b501561398357600360208801526040516307f1b29b60e11b8152602081600481865afa908115610b82575f91613949575b506001600160a01b03166040888101919091525163388af5b560e01b8152602081600481865afa908115610b82575f9161390f575b506001600160a01b03166060880152604051630399e3a560e41b8152602081600481865afa908115610b82575f916138d5575b506001600160a01b03166101a088015260405163ace48b4560e01b815293602085600481865afa948515610b82575f956138a1575b5061369e85611ef0565b936136ac6040519586611c0e565b858552601f196136bb87611ef0565b015f5b81811061386b5750506101c089019485525f5b8681106136e2575050505050505050565b60405163779a968360e01b815260048101829052602081602481895afa908115610b82575f9161383a575b508061371a838951611f28565b5152604051630dd5aa9b60e31b8152600481018290526020816024818a5afa8015610b825785915f91613804575b509161376492602061375b868c51611f28565b51015284613b47565b6040613771838951611f28565b51015261378e6040613784838951611f28565b5101515185613dde565b9060405191632f0374dd60e21b835260048301526020826024818c5afa8015610b82575f906137d2575b6001925060606137c9838a51611f28565b510152016136d1565b506020823d82116137fc575b816137eb60209383611c0e565b81010312610b7657600191516137b8565b3d91506137de565b9150506020813d8211613832575b8161381f60209383611c0e565b81010312610b7657518490613764613748565b3d9150613812565b90506020813d8211613863575b8161385460209383611c0e565b81010312610b7657515f61370d565b3d9150613847565b60209060405161387a81611b6c565b5f81525f8382015261388a611ff6565b60408201525f606082015282828a010152016136be565b9094506020813d6020116138cd575b816138bd60209383611c0e565b81010312610b765751935f613694565b3d91506138b0565b90506020813d602011613907575b816138f060209383611c0e565b81010312610b765761390190611de9565b5f61365f565b3d91506138e3565b90506020813d602011613941575b8161392a60209383611c0e565b81010312610b765761393b90611de9565b5f61362c565b3d915061391d565b90506020813d60201161397b575b8161396460209383611c0e565b81010312610b765761397590611de9565b5f6135f7565b3d9150613957565b50636364223f60e01b5f5260045260245ffd5b60249150602090604051928380926335abafe560e21b82528760048301525afa908115610b82575f916139cb575b505f6135c6565b90506020813d6020116139fd575b816139e660209383611c0e565b81010312610b76576139f790611ddc565b5f6139c4565b3d91506139d9565b602491506020906040519283809263230dbab560e01b82528960048301525afa908115610b82575f91613a3a575b505f61322c565b90506020813d602011613a6c575b81613a5560209383611c0e565b81010312610b7657613a6690611ddc565b5f613a33565b3d9150613a48565b6024915060209060405192838092632c77566560e01b82528b60048301525afa908115610b82575f91613aa9575b505f6121be565b90506020813d602011613adb575b81613ac460209383611c0e565b81010312610b7657613ad590611ddc565b5f613aa2565b3d9150613ab7565b90506020813d602011613b0d575b81613afe60209383611c0e565b81010312610b7657515f6121a4565b3d9150613af1565b90506020813d602011613b3f575b81613b3060209383611c0e565b81010312610b7657515f61215b565b3d9150613b23565b929190613b52611ff6565b604051632c3c915760e01b81526004810183905290946001600160a01b03169060a081602481855afa908115610b82575f91613dbf575b508552604051632e3071cd60e11b81526004810183905260c081602481855afa908115610b82575f91613d1c575b506044916060916020880152604051928380926349e2903160e11b825286600483015261dead60248301525afa908115610b82575f91613cfd575b505160a08501528351604001516001600160a01b031680613c91575b508351606001516001600160a01b0392831692168214613c2c575050565b6020906024604051809481936301977b5760e01b835260048301525afa908115610b82575f91613c5f575b506080830152565b90506020813d602011613c89575b81613c7a60209383611c0e565b81010312610b7657515f613c57565b3d9150613c6d565b60206004916040519283809263501ad8ff60e11b82525afa5f9181613cc9575b5015613c0e576001604086015260608501525f613c0e565b9091506020813d602011613cf5575b81613ce560209383611c0e565b81010312610b765751905f613cb1565b3d9150613cd8565b613d16915060603d606011612a5a57612a4c8183611c0e565b5f613bf2565b905060c0813d60c011613db7575b81613d3760c09383611c0e565b81010312610b7657604491606091613daa60a060405192613d5784611bbd565b613d6081611ea9565b8452613d6e60208201611ea9565b6020850152613d7f60408201611ea9565b6040850152613d8f868201611ea9565b86850152613d9f60808201611ea9565b608085015201611ea9565b60a0820152915091613bb7565b3d9150613d2a565b613dd8915060a03d60a0116134ba576134ac8183611c0e565b5f613b89565b90613e2960405191602083019360e08552601161010085015270746869732f6d61726b6574506172616d7360781b61012085015260018060a01b0316604084015260608301906115cc565b6101208152613e3a61014082611c0e565b51902090565b90816040910312610b765760405190613e5882611ba2565b80516001600160c01b0381168103610b76578252613e7890602001611ebd565b602082015290565b3d15613eaa573d90613e9182611dfd565b91613e9f6040519384611c0e565b82523d5f602084013e565b606090565b90613eb982611ef0565b613ec66040519182611c0e565b8281528092613ed7601f1991611ef0565b019060203691013756fea264697066735822122060de83cdbbbd710e2e36dde7ffeed49619da152fb693c79d787ddeaf15f408fb64736f6c63430008240033";
