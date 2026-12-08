import type { Abi } from "viem";

/**
 * Pinned ABI for the MidnightAdapterBundlesV1 periphery contract: Midnight market orders that a Vault V2
 * allocator takes for the vault through its MidnightAdapter, buying or selling with a units or an assets target.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
 *
 * Generated with `forge build` from `morpho-org/bundles` commit `d40a9ade513b9c525f494281004859c202cffed0`
 * (pull request #249), `src/midnight-adapter/MidnightAdapterBundlesV1.sol`: its constructor, `MIDNIGHT` getter,
 * four entry points and custom errors, including those raised by Midnight's libraries. The bundle calls `take`
 * on MidnightAdapter, which returns `(buyerAssets, sellerAssets)` since morpho-org/vault-v2#1430; the SDK pins
 * vault-v2 commit `600b2ccbcae528d2e75325552f9efecfaa243cb5`. Adapters whose `take` returns nothing, such as
 * those built before that pull request, are not supported.
 *
 * @see https://github.com/morpho-org/bundles/blob/d40a9ade513b9c525f494281004859c202cffed0/src/midnight-adapter/MidnightAdapterBundlesV1.sol
 * @example
 * ```ts
 * import { midnightAdapterBundlesV1Abi } from "@morpho-org/morpho-sdk/unaudited";
 *
 * console.log(midnightAdapterBundlesV1Abi.length);
 * ```
 */
export const midnightAdapterBundlesV1Abi = [
  {
    type: "constructor",
    inputs: [
      {
        name: "_midnight",
        type: "address",
      },
    ],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "MIDNIGHT",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "address",
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "midnightAdapterBundlesV1BuyWithAssetsTarget",
    inputs: [
      {
        name: "adapter",
        type: "address",
      },
      {
        name: "market",
        type: "tuple",
        components: [
          {
            name: "chainId",
            type: "uint256",
          },
          {
            name: "midnight",
            type: "address",
          },
          {
            name: "loanToken",
            type: "address",
          },
          {
            name: "collateralParams",
            type: "tuple[]",
            components: [
              {
                name: "token",
                type: "address",
              },
              {
                name: "lltv",
                type: "uint256",
              },
              {
                name: "liquidationCursor",
                type: "uint256",
              },
              {
                name: "oracle",
                type: "address",
              },
            ],
          },
          {
            name: "maturity",
            type: "uint256",
          },
          {
            name: "rcfThreshold",
            type: "uint256",
          },
          {
            name: "enterGate",
            type: "address",
          },
          {
            name: "liquidatorGate",
            type: "address",
          },
        ],
      },
      {
        name: "targetBuyerAssets",
        type: "uint256",
      },
      {
        name: "minUnits",
        type: "uint256",
      },
      {
        name: "offerFills",
        type: "tuple[]",
        components: [
          {
            name: "offer",
            type: "tuple",
            components: [
              {
                name: "market",
                type: "tuple",
                components: [
                  {
                    name: "chainId",
                    type: "uint256",
                  },
                  {
                    name: "midnight",
                    type: "address",
                  },
                  {
                    name: "loanToken",
                    type: "address",
                  },
                  {
                    name: "collateralParams",
                    type: "tuple[]",
                    components: [
                      {
                        name: "token",
                        type: "address",
                      },
                      {
                        name: "lltv",
                        type: "uint256",
                      },
                      {
                        name: "liquidationCursor",
                        type: "uint256",
                      },
                      {
                        name: "oracle",
                        type: "address",
                      },
                    ],
                  },
                  {
                    name: "maturity",
                    type: "uint256",
                  },
                  {
                    name: "rcfThreshold",
                    type: "uint256",
                  },
                  {
                    name: "enterGate",
                    type: "address",
                  },
                  {
                    name: "liquidatorGate",
                    type: "address",
                  },
                ],
              },
              {
                name: "buy",
                type: "bool",
              },
              {
                name: "maker",
                type: "address",
              },
              {
                name: "start",
                type: "uint256",
              },
              {
                name: "expiry",
                type: "uint256",
              },
              {
                name: "tick",
                type: "uint256",
              },
              {
                name: "group",
                type: "bytes32",
              },
              {
                name: "callback",
                type: "address",
              },
              {
                name: "callbackData",
                type: "bytes",
              },
              {
                name: "receiverIfMakerIsSeller",
                type: "address",
              },
              {
                name: "ratifier",
                type: "address",
              },
              {
                name: "reduceOnly",
                type: "bool",
              },
              {
                name: "maxUnits",
                type: "uint128",
              },
              {
                name: "maxAssets",
                type: "uint128",
              },
              {
                name: "continuousFeeCap",
                type: "uint256",
              },
            ],
          },
          {
            name: "ratifierData",
            type: "bytes",
          },
          {
            name: "units",
            type: "uint256",
          },
        ],
      },
      {
        name: "takerCallbackData",
        type: "bytes",
      },
      {
        name: "maxContinuousFee",
        type: "uint256",
      },
      {
        name: "deadline",
        type: "uint256",
      },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "midnightAdapterBundlesV1BuyWithUnitsTarget",
    inputs: [
      {
        name: "adapter",
        type: "address",
      },
      {
        name: "market",
        type: "tuple",
        components: [
          {
            name: "chainId",
            type: "uint256",
          },
          {
            name: "midnight",
            type: "address",
          },
          {
            name: "loanToken",
            type: "address",
          },
          {
            name: "collateralParams",
            type: "tuple[]",
            components: [
              {
                name: "token",
                type: "address",
              },
              {
                name: "lltv",
                type: "uint256",
              },
              {
                name: "liquidationCursor",
                type: "uint256",
              },
              {
                name: "oracle",
                type: "address",
              },
            ],
          },
          {
            name: "maturity",
            type: "uint256",
          },
          {
            name: "rcfThreshold",
            type: "uint256",
          },
          {
            name: "enterGate",
            type: "address",
          },
          {
            name: "liquidatorGate",
            type: "address",
          },
        ],
      },
      {
        name: "targetUnits",
        type: "uint256",
      },
      {
        name: "maxBuyerAssets",
        type: "uint256",
      },
      {
        name: "offerFills",
        type: "tuple[]",
        components: [
          {
            name: "offer",
            type: "tuple",
            components: [
              {
                name: "market",
                type: "tuple",
                components: [
                  {
                    name: "chainId",
                    type: "uint256",
                  },
                  {
                    name: "midnight",
                    type: "address",
                  },
                  {
                    name: "loanToken",
                    type: "address",
                  },
                  {
                    name: "collateralParams",
                    type: "tuple[]",
                    components: [
                      {
                        name: "token",
                        type: "address",
                      },
                      {
                        name: "lltv",
                        type: "uint256",
                      },
                      {
                        name: "liquidationCursor",
                        type: "uint256",
                      },
                      {
                        name: "oracle",
                        type: "address",
                      },
                    ],
                  },
                  {
                    name: "maturity",
                    type: "uint256",
                  },
                  {
                    name: "rcfThreshold",
                    type: "uint256",
                  },
                  {
                    name: "enterGate",
                    type: "address",
                  },
                  {
                    name: "liquidatorGate",
                    type: "address",
                  },
                ],
              },
              {
                name: "buy",
                type: "bool",
              },
              {
                name: "maker",
                type: "address",
              },
              {
                name: "start",
                type: "uint256",
              },
              {
                name: "expiry",
                type: "uint256",
              },
              {
                name: "tick",
                type: "uint256",
              },
              {
                name: "group",
                type: "bytes32",
              },
              {
                name: "callback",
                type: "address",
              },
              {
                name: "callbackData",
                type: "bytes",
              },
              {
                name: "receiverIfMakerIsSeller",
                type: "address",
              },
              {
                name: "ratifier",
                type: "address",
              },
              {
                name: "reduceOnly",
                type: "bool",
              },
              {
                name: "maxUnits",
                type: "uint128",
              },
              {
                name: "maxAssets",
                type: "uint128",
              },
              {
                name: "continuousFeeCap",
                type: "uint256",
              },
            ],
          },
          {
            name: "ratifierData",
            type: "bytes",
          },
          {
            name: "units",
            type: "uint256",
          },
        ],
      },
      {
        name: "takerCallbackData",
        type: "bytes",
      },
      {
        name: "maxContinuousFee",
        type: "uint256",
      },
      {
        name: "deadline",
        type: "uint256",
      },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "midnightAdapterBundlesV1SellWithAssetsTarget",
    inputs: [
      {
        name: "adapter",
        type: "address",
      },
      {
        name: "market",
        type: "tuple",
        components: [
          {
            name: "chainId",
            type: "uint256",
          },
          {
            name: "midnight",
            type: "address",
          },
          {
            name: "loanToken",
            type: "address",
          },
          {
            name: "collateralParams",
            type: "tuple[]",
            components: [
              {
                name: "token",
                type: "address",
              },
              {
                name: "lltv",
                type: "uint256",
              },
              {
                name: "liquidationCursor",
                type: "uint256",
              },
              {
                name: "oracle",
                type: "address",
              },
            ],
          },
          {
            name: "maturity",
            type: "uint256",
          },
          {
            name: "rcfThreshold",
            type: "uint256",
          },
          {
            name: "enterGate",
            type: "address",
          },
          {
            name: "liquidatorGate",
            type: "address",
          },
        ],
      },
      {
        name: "targetSellerAssets",
        type: "uint256",
      },
      {
        name: "maxUnits",
        type: "uint256",
      },
      {
        name: "offerFills",
        type: "tuple[]",
        components: [
          {
            name: "offer",
            type: "tuple",
            components: [
              {
                name: "market",
                type: "tuple",
                components: [
                  {
                    name: "chainId",
                    type: "uint256",
                  },
                  {
                    name: "midnight",
                    type: "address",
                  },
                  {
                    name: "loanToken",
                    type: "address",
                  },
                  {
                    name: "collateralParams",
                    type: "tuple[]",
                    components: [
                      {
                        name: "token",
                        type: "address",
                      },
                      {
                        name: "lltv",
                        type: "uint256",
                      },
                      {
                        name: "liquidationCursor",
                        type: "uint256",
                      },
                      {
                        name: "oracle",
                        type: "address",
                      },
                    ],
                  },
                  {
                    name: "maturity",
                    type: "uint256",
                  },
                  {
                    name: "rcfThreshold",
                    type: "uint256",
                  },
                  {
                    name: "enterGate",
                    type: "address",
                  },
                  {
                    name: "liquidatorGate",
                    type: "address",
                  },
                ],
              },
              {
                name: "buy",
                type: "bool",
              },
              {
                name: "maker",
                type: "address",
              },
              {
                name: "start",
                type: "uint256",
              },
              {
                name: "expiry",
                type: "uint256",
              },
              {
                name: "tick",
                type: "uint256",
              },
              {
                name: "group",
                type: "bytes32",
              },
              {
                name: "callback",
                type: "address",
              },
              {
                name: "callbackData",
                type: "bytes",
              },
              {
                name: "receiverIfMakerIsSeller",
                type: "address",
              },
              {
                name: "ratifier",
                type: "address",
              },
              {
                name: "reduceOnly",
                type: "bool",
              },
              {
                name: "maxUnits",
                type: "uint128",
              },
              {
                name: "maxAssets",
                type: "uint128",
              },
              {
                name: "continuousFeeCap",
                type: "uint256",
              },
            ],
          },
          {
            name: "ratifierData",
            type: "bytes",
          },
          {
            name: "units",
            type: "uint256",
          },
        ],
      },
      {
        name: "deadline",
        type: "uint256",
      },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "midnightAdapterBundlesV1SellWithUnitsTarget",
    inputs: [
      {
        name: "adapter",
        type: "address",
      },
      {
        name: "market",
        type: "tuple",
        components: [
          {
            name: "chainId",
            type: "uint256",
          },
          {
            name: "midnight",
            type: "address",
          },
          {
            name: "loanToken",
            type: "address",
          },
          {
            name: "collateralParams",
            type: "tuple[]",
            components: [
              {
                name: "token",
                type: "address",
              },
              {
                name: "lltv",
                type: "uint256",
              },
              {
                name: "liquidationCursor",
                type: "uint256",
              },
              {
                name: "oracle",
                type: "address",
              },
            ],
          },
          {
            name: "maturity",
            type: "uint256",
          },
          {
            name: "rcfThreshold",
            type: "uint256",
          },
          {
            name: "enterGate",
            type: "address",
          },
          {
            name: "liquidatorGate",
            type: "address",
          },
        ],
      },
      {
        name: "targetUnits",
        type: "uint256",
      },
      {
        name: "minSellerAssets",
        type: "uint256",
      },
      {
        name: "offerFills",
        type: "tuple[]",
        components: [
          {
            name: "offer",
            type: "tuple",
            components: [
              {
                name: "market",
                type: "tuple",
                components: [
                  {
                    name: "chainId",
                    type: "uint256",
                  },
                  {
                    name: "midnight",
                    type: "address",
                  },
                  {
                    name: "loanToken",
                    type: "address",
                  },
                  {
                    name: "collateralParams",
                    type: "tuple[]",
                    components: [
                      {
                        name: "token",
                        type: "address",
                      },
                      {
                        name: "lltv",
                        type: "uint256",
                      },
                      {
                        name: "liquidationCursor",
                        type: "uint256",
                      },
                      {
                        name: "oracle",
                        type: "address",
                      },
                    ],
                  },
                  {
                    name: "maturity",
                    type: "uint256",
                  },
                  {
                    name: "rcfThreshold",
                    type: "uint256",
                  },
                  {
                    name: "enterGate",
                    type: "address",
                  },
                  {
                    name: "liquidatorGate",
                    type: "address",
                  },
                ],
              },
              {
                name: "buy",
                type: "bool",
              },
              {
                name: "maker",
                type: "address",
              },
              {
                name: "start",
                type: "uint256",
              },
              {
                name: "expiry",
                type: "uint256",
              },
              {
                name: "tick",
                type: "uint256",
              },
              {
                name: "group",
                type: "bytes32",
              },
              {
                name: "callback",
                type: "address",
              },
              {
                name: "callbackData",
                type: "bytes",
              },
              {
                name: "receiverIfMakerIsSeller",
                type: "address",
              },
              {
                name: "ratifier",
                type: "address",
              },
              {
                name: "reduceOnly",
                type: "bool",
              },
              {
                name: "maxUnits",
                type: "uint128",
              },
              {
                name: "maxAssets",
                type: "uint128",
              },
              {
                name: "continuousFeeCap",
                type: "uint256",
              },
            ],
          },
          {
            name: "ratifierData",
            type: "bytes",
          },
          {
            name: "units",
            type: "uint256",
          },
        ],
      },
      {
        name: "deadline",
        type: "uint256",
      },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "error",
    name: "BuyerAssetsTooHigh",
    inputs: [],
  },
  {
    type: "error",
    name: "ContinuousFeeAboveMax",
    inputs: [],
  },
  {
    type: "error",
    name: "DeadlinePassed",
    inputs: [],
  },
  {
    type: "error",
    name: "InconsistentMarket",
    inputs: [],
  },
  {
    type: "error",
    name: "InconsistentSide",
    inputs: [],
  },
  {
    type: "error",
    name: "OutOfOffers",
    inputs: [],
  },
  {
    type: "error",
    name: "PriceGreaterThanOne",
    inputs: [],
  },
  {
    type: "error",
    name: "SellerAssetsTooLow",
    inputs: [],
  },
  {
    type: "error",
    name: "TickOutOfRange",
    inputs: [],
  },
  {
    type: "error",
    name: "Unauthorized",
    inputs: [],
  },
  {
    type: "error",
    name: "UnitsTooHigh",
    inputs: [],
  },
  {
    type: "error",
    name: "UnitsTooLow",
    inputs: [],
  },
] as const satisfies Abi;
