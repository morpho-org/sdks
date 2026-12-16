import type { Abi } from 'viem';

import { marketParamsAbi } from '@morpho-org/morpho-ts/abis/marketParams';
import { midnightMarketAbi } from '@morpho-org/morpho-ts/abis/midnight';

/**
 * Pinned ABI JSON for the core Midnight contract.
 *
 * Source: `morpho-org/midnight` commit `336b924a2bb378d810ef6d35b6dd3486759af8bd`,
 * `src/interfaces/IMidnight.sol`, Forge artifact `out/IMidnight.sol/IMidnight.json`.
 *
 * @example
 * ```ts
 * import { midnightAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(midnightAbi.length);
 * ```
 */
export const midnightAbi = [
  {
    type: 'function',
    name: 'claimContinuousFee',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'amount',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'claimSettlementFee',
    inputs: [
      {
        name: 'token',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'amount',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'claimableSettlementFee',
    inputs: [
      {
        name: 'token',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'collateral',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'index',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'collateralBitmap',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'configurator',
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
    name: 'consumed',
    inputs: [
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'group',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'continuousFee',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint32',
        internalType: 'uint32',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'continuousFeeCredit',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'credit',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'debt',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'defaultContinuousFee',
    inputs: [
      {
        name: 'loanToken',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint32',
        internalType: 'uint32',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'defaultSettlementFeeCbp',
    inputs: [
      {
        name: 'loanToken',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'index',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint16',
        internalType: 'uint16',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'enableLiquidationCursor',
    inputs: [
      {
        name: 'liquidationCursor',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'enableLltv',
    inputs: [
      {
        name: 'lltv',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'feeClaimer',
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
    name: 'feeSetter',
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
    name: 'flashLoan',
    inputs: [
      {
        name: 'tokens',
        type: 'address[]',
        internalType: 'address[]',
      },
      {
        name: 'assets',
        type: 'uint256[]',
        internalType: 'uint256[]',
      },
      {
        name: 'callback',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'data',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'isAuthorized',
    inputs: [
      {
        name: 'authorizer',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'authorized',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isHealthy',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'borrower',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isLiquidationCursorEnabled',
    inputs: [
      {
        name: 'liquidationCursor',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isLltvEnabled',
    inputs: [
      {
        name: 'lltv',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'lastAccrual',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'lastLossFactor',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'liquidate',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'collateralIndex',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'seizedAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'repaidUnits',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'borrower',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'postMaturityMode',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'callback',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'data',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [
      {
        name: 'outputSeizedAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'outputRepaidUnits',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'liquidationLocked',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'lossFactor',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'marketState',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: 'totalUnits',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'lossFactor',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'withdrawable',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'continuousFeeCredit',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'settlementFeeCbp0',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'settlementFeeCbp1',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'settlementFeeCbp2',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'settlementFeeCbp3',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'settlementFeeCbp4',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'settlementFeeCbp5',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'settlementFeeCbp6',
        type: 'uint16',
        internalType: 'uint16',
      },
      {
        name: 'continuousFee',
        type: 'uint32',
        internalType: 'uint32',
      },
      {
        name: 'tickSpacing',
        type: 'uint8',
        internalType: 'uint8',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'multicall',
    inputs: [
      {
        name: 'calls',
        type: 'bytes[]',
        internalType: 'bytes[]',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'pendingFee',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'position',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: 'credit',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'pendingFee',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'lastLossFactor',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'lastAccrual',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'debt',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'collateralBitmap',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'repay',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'units',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'callback',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'data',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setConfigurator',
    inputs: [
      {
        name: 'newConfigurator',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setConsumed',
    inputs: [
      {
        name: 'group',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'amount',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'onBehalf',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setDefaultContinuousFee',
    inputs: [
      {
        name: 'loanToken',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'newContinuousFee',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setDefaultSettlementFee',
    inputs: [
      {
        name: 'loanToken',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'index',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'newSettlementFee',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setFeeClaimer',
    inputs: [
      {
        name: 'newFeeClaimer',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setFeeSetter',
    inputs: [
      {
        name: 'newFeeSetter',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setIsAuthorized',
    inputs: [
      {
        name: 'authorized',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'newIsAuthorized',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'onBehalf',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setMarketContinuousFee',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'newContinuousFee',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setMarketSettlementFee',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'index',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'newSettlementFee',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setMarketTickSpacing',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'newTickSpacing',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setTickSpacingSetter',
    inputs: [
      {
        name: 'newTickSpacingSetter',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'settlementFee',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'timeToMaturity',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'settlementFeeCbps',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint16[7]',
        internalType: 'uint16[7]',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'supplyCollateral',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'collateralIndex',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'assets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'take',
    inputs: [
      {
        name: 'offer',
        type: 'tuple',
        internalType: 'struct Offer',
        components: [
          {
            name: 'market',
            type: 'tuple',
            internalType: 'struct Market',
            components: [
              {
                name: 'chainId',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'midnight',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'loanToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'collateralParams',
                type: 'tuple[]',
                internalType: 'struct CollateralParams[]',
                components: [
                  {
                    name: 'token',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'lltv',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'liquidationCursor',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'oracle',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'maturity',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'rcfThreshold',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'enterGate',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'liquidatorGate',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'buy',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'maker',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'start',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'expiry',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'tick',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'group',
            type: 'bytes32',
            internalType: 'bytes32',
          },
          {
            name: 'callback',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'callbackData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'receiverIfMakerIsSeller',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'ratifier',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'reduceOnly',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'maxUnits',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'maxAssets',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'continuousFeeCap',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'ratifierData',
        type: 'bytes',
        internalType: 'bytes',
      },
      {
        name: 'units',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'taker',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'receiverIfTakerIsSeller',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'takerCallback',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'takerCallbackData',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [
      {
        name: 'buyerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'sellerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'tickSpacing',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint8',
        internalType: 'uint8',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'tickSpacingSetter',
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
    name: 'toMarket',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'totalUnits',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'touchMarket',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'updatePosition',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: 'newCredit',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'newPendingFee',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'accruedFee',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'updatePositionView',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: 'newCredit',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'newPendingFee',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'accruedFee',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'withdraw',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'units',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'withdrawCollateral',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'collateralIndex',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'assets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'withdrawable',
    inputs: [
      {
        name: 'id',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint128',
        internalType: 'uint128',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'error',
    name: 'AlreadyConsumed',
    inputs: [],
  },
  {
    type: 'error',
    name: 'BuyerGatedFromIncreasingCredit',
    inputs: [],
  },
  {
    type: 'error',
    name: 'CannotIncreaseDebtPostMaturity',
    inputs: [],
  },
  {
    type: 'error',
    name: 'CollateralParamsNotSorted',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ConsumedAssets',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ConsumedUnits',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ContinuousFeeAboveMax',
    inputs: [],
  },
  {
    type: 'error',
    name: 'ContinuousFeeAboveOfferCap',
    inputs: [],
  },
  {
    type: 'error',
    name: 'FeeNotMultipleOfFeeCbp',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentInput',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidChainId',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidFeeIndex',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidLiquidationCursor',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidLltv',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidMaxLif',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidMidnight',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidOfferCaps',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidTickSpacing',
    inputs: [],
  },
  {
    type: 'error',
    name: 'LiquidationCursorNotEnabled',
    inputs: [],
  },
  {
    type: 'error',
    name: 'LiquidatorGatedFromLiquidating',
    inputs: [],
  },
  {
    type: 'error',
    name: 'LltvNotEnabled',
    inputs: [],
  },
  {
    type: 'error',
    name: 'MakerCreditOrDebtIncreased',
    inputs: [],
  },
  {
    type: 'error',
    name: 'MarketLossFactorMaxedOut',
    inputs: [],
  },
  {
    type: 'error',
    name: 'MarketNotCreated',
    inputs: [],
  },
  {
    type: 'error',
    name: 'MaturityTooFar',
    inputs: [],
  },
  {
    type: 'error',
    name: 'MaxLifTooHigh',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NoCollateralParams',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotBorrower',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotLiquidatable',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OfferExpired',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OfferNotStarted',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OnlyConfigurator',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OnlyFeeClaimer',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OnlyFeeSetter',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OnlyTickSpacingSetter',
    inputs: [],
  },
  {
    type: 'error',
    name: 'RatifierFailed',
    inputs: [],
  },
  {
    type: 'error',
    name: 'RatifierUnauthorized',
    inputs: [],
  },
  {
    type: 'error',
    name: 'RecoveryCloseFactorConditionsViolated',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SelfTake',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SellerGatedFromIncreasingDebt',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SellerIsLiquidatable',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SettlementFeeAboveMax',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TakerUnauthorized',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TickNotAccessible',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TooManyActivatedCollaterals',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TooManyCollateralParams',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Unauthorized',
    inputs: [],
  },
  {
    type: 'error',
    name: 'UnhealthyBorrower',
    inputs: [],
  },
  {
    type: 'error',
    name: 'UnusedReceiverMustBeZero',
    inputs: [],
  },
  {
    type: 'error',
    name: 'WrongBuyCallbackReturnValue',
    inputs: [],
  },
  {
    type: 'error',
    name: 'WrongFlashLoanCallbackReturnValue',
    inputs: [],
  },
  {
    type: 'error',
    name: 'WrongLiquidateCallbackReturnValue',
    inputs: [],
  },
  {
    type: 'error',
    name: 'WrongRepayCallbackReturnValue',
    inputs: [],
  },
  {
    type: 'error',
    name: 'WrongSellCallbackReturnValue',
    inputs: [],
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the EcrecoverAuthorizer.
 *
 * Source: `morpho-org/midnight` commit `336b924a2bb378d810ef6d35b6dd3486759af8bd`,
 * `src/periphery/interfaces/IEcrecoverAuthorizer.sol`, Forge artifact `out/IEcrecoverAuthorizer.sol/IEcrecoverAuthorizer.json`.
 *
 * @example
 * ```ts
 * import { ecrecoverAuthorizerAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(ecrecoverAuthorizerAbi.length);
 * ```
 */
export const ecrecoverAuthorizerAbi = [
  {
    type: 'function',
    name: 'MIDNIGHT',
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
    name: 'nonce',
    inputs: [
      {
        name: 'authorizer',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'setIsAuthorized',
    inputs: [
      {
        name: 'authorization',
        type: 'tuple',
        internalType: 'struct Authorization',
        components: [
          {
            name: 'authorizer',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'authorized',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'isAuthorized',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'nonce',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'deadline',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'signature',
        type: 'tuple',
        internalType: 'struct Signature',
        components: [
          {
            name: 'v',
            type: 'uint8',
            internalType: 'uint8',
          },
          {
            name: 'r',
            type: 'bytes32',
            internalType: 'bytes32',
          },
          {
            name: 's',
            type: 'bytes32',
            internalType: 'bytes32',
          },
        ],
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'SetIsAuthorized',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'authorizer',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'authorized',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'isAuthorized',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
      {
        name: 'nonce',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'signer',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'error',
    name: 'Expired',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidNonce',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidSignature',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Unauthorized',
    inputs: [],
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the EcrecoverRatifier.
 *
 * Source: `morpho-org/midnight` commit `336b924a2bb378d810ef6d35b6dd3486759af8bd`,
 * `src/ratifiers/interfaces/IEcrecoverRatifier.sol`, Forge artifact `out/IEcrecoverRatifier.sol/IEcrecoverRatifier.json`.
 *
 * @example
 * ```ts
 * import { ecrecoverRatifierAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(ecrecoverRatifierAbi.length);
 * ```
 */
export const ecrecoverRatifierAbi = [
  {
    type: 'function',
    name: 'MIDNIGHT',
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
    name: 'cancelRoot',
    inputs: [
      {
        name: 'maker',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'root',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'isRatified',
    inputs: [
      {
        name: 'offer',
        type: 'tuple',
        internalType: 'struct Offer',
        components: [
          {
            name: 'market',
            type: 'tuple',
            internalType: 'struct Market',
            components: [
              {
                name: 'chainId',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'midnight',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'loanToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'collateralParams',
                type: 'tuple[]',
                internalType: 'struct CollateralParams[]',
                components: [
                  {
                    name: 'token',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'lltv',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'liquidationCursor',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'oracle',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'maturity',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'rcfThreshold',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'enterGate',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'liquidatorGate',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'buy',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'maker',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'start',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'expiry',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'tick',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'group',
            type: 'bytes32',
            internalType: 'bytes32',
          },
          {
            name: 'callback',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'callbackData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'receiverIfMakerIsSeller',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'ratifier',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'reduceOnly',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'maxUnits',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'maxAssets',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'continuousFeeCap',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'ratifierData',
        type: 'bytes',
        internalType: 'bytes',
      },
      {
        name: 'taker',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isRootCanceled',
    inputs: [
      {
        name: 'maker',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'root',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'event',
    name: 'CancelRoot',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'root',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
    ],
    anonymous: false,
  },
  {
    type: 'error',
    name: 'InvalidProof',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidSignature',
    inputs: [],
  },
  {
    type: 'error',
    name: 'RootCanceled',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Unauthorized',
    inputs: [],
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the SetterRatifier.
 *
 * Source: `morpho-org/midnight` commit `336b924a2bb378d810ef6d35b6dd3486759af8bd`,
 * `src/ratifiers/interfaces/ISetterRatifier.sol`, Forge artifact `out/ISetterRatifier.sol/ISetterRatifier.json`.
 *
 * @example
 * ```ts
 * import { setterRatifierAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(setterRatifierAbi.length);
 * ```
 */
export const setterRatifierAbi = [
  {
    type: 'function',
    name: 'MIDNIGHT',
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
    name: 'isRatified',
    inputs: [
      {
        name: 'offer',
        type: 'tuple',
        internalType: 'struct Offer',
        components: [
          {
            name: 'market',
            type: 'tuple',
            internalType: 'struct Market',
            components: [
              {
                name: 'chainId',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'midnight',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'loanToken',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'collateralParams',
                type: 'tuple[]',
                internalType: 'struct CollateralParams[]',
                components: [
                  {
                    name: 'token',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'lltv',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'liquidationCursor',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'oracle',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'maturity',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'rcfThreshold',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'enterGate',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'liquidatorGate',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'buy',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'maker',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'start',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'expiry',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'tick',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'group',
            type: 'bytes32',
            internalType: 'bytes32',
          },
          {
            name: 'callback',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'callbackData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'receiverIfMakerIsSeller',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'ratifier',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'reduceOnly',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'maxUnits',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'maxAssets',
            type: 'uint128',
            internalType: 'uint128',
          },
          {
            name: 'continuousFeeCap',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'ratifierData',
        type: 'bytes',
        internalType: 'bytes',
      },
      {
        name: 'taker',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isRootRatified',
    inputs: [
      {
        name: 'maker',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'root',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'setIsRootRatified',
    inputs: [
      {
        name: 'maker',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'root',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'newIsRootRatified',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'SetIsRootRatified',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'root',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'newIsRootRatified',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
    ],
    anonymous: false,
  },
  {
    type: 'error',
    name: 'InvalidProof',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotRatified',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Unauthorized',
    inputs: [],
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the PriceRatifierV1.
 *
 * Source: `morpho-org/midnight` commit `11f3d984b53286fd9137eb89e5d1385e23fe1b30`,
 * `src/ratifiers/interfaces/IPriceRatifierV1.sol`, Forge artifact `out/IPriceRatifierV1.sol/IPriceRatifierV1.json`.
 *
 * @example
 * ```ts
 * import { priceRatifierV1Abi } from "@morpho-org/midnight-sdk";
 *
 * console.log(priceRatifierV1Abi.length);
 * ```
 */
export const priceRatifierV1Abi = [
  {
    type: 'function',
    name: 'DOMAIN_SEPARATOR',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'MIDNIGHT',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isRatified',
    inputs: [
      {
        name: 'offer',
        type: 'tuple',
        internalType: 'struct Offer',
        components: [
          {
            name: 'market',
            type: 'tuple',
            internalType: 'struct Market',
            components: [
              { name: 'chainId', type: 'uint256', internalType: 'uint256' },
              { name: 'midnight', type: 'address', internalType: 'address' },
              { name: 'loanToken', type: 'address', internalType: 'address' },
              {
                name: 'collateralParams',
                type: 'tuple[]',
                internalType: 'struct CollateralParams[]',
                components: [
                  { name: 'token', type: 'address', internalType: 'address' },
                  { name: 'lltv', type: 'uint256', internalType: 'uint256' },
                  {
                    name: 'liquidationCursor',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  { name: 'oracle', type: 'address', internalType: 'address' },
                ],
              },
              { name: 'maturity', type: 'uint256', internalType: 'uint256' },
              {
                name: 'rcfThreshold',
                type: 'uint256',
                internalType: 'uint256',
              },
              { name: 'enterGate', type: 'address', internalType: 'address' },
              {
                name: 'liquidatorGate',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          { name: 'buy', type: 'bool', internalType: 'bool' },
          { name: 'maker', type: 'address', internalType: 'address' },
          { name: 'start', type: 'uint256', internalType: 'uint256' },
          { name: 'expiry', type: 'uint256', internalType: 'uint256' },
          { name: 'tick', type: 'uint256', internalType: 'uint256' },
          { name: 'group', type: 'bytes32', internalType: 'bytes32' },
          { name: 'callback', type: 'address', internalType: 'address' },
          { name: 'callbackData', type: 'bytes', internalType: 'bytes' },
          {
            name: 'receiverIfMakerIsSeller',
            type: 'address',
            internalType: 'address',
          },
          { name: 'ratifier', type: 'address', internalType: 'address' },
          { name: 'reduceOnly', type: 'bool', internalType: 'bool' },
          { name: 'maxUnits', type: 'uint128', internalType: 'uint128' },
          { name: 'maxAssets', type: 'uint128', internalType: 'uint128' },
          {
            name: 'continuousFeeCap',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      { name: 'ratifierData', type: 'bytes', internalType: 'bytes' },
      { name: 'taker', type: 'address', internalType: 'address' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isRootRatified',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'ratification',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [
      { name: 'isRootRatified', type: 'bool', internalType: 'bool' },
      { name: 'rootNonce', type: 'uint128', internalType: 'uint128' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'rootNonce',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'uint128', internalType: 'uint128' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'setIsRootRatified',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
      { name: 'newIsRootRatified', type: 'bool', internalType: 'bool' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setIsRootRatifiedWithSig',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
      { name: 'height', type: 'uint256', internalType: 'uint256' },
      { name: 'newIsRootRatified', type: 'bool', internalType: 'bool' },
      { name: 'nonce', type: 'uint128', internalType: 'uint128' },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
      { name: 'v', type: 'uint8', internalType: 'uint8' },
      { name: 'r', type: 'bytes32', internalType: 'bytes32' },
      { name: 's', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'SetIsRootRatified',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      { name: 'root', type: 'bytes32', indexed: true, internalType: 'bytes32' },
      {
        name: 'newIsRootRatified',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetIsRootRatifiedWithSig',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'signer',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      { name: 'root', type: 'bytes32', indexed: true, internalType: 'bytes32' },
      {
        name: 'height',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'newIsRootRatified',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
      {
        name: 'signatureNonce',
        type: 'uint128',
        indexed: false,
        internalType: 'uint128',
      },
      {
        name: 'previousNonce',
        type: 'uint128',
        indexed: false,
        internalType: 'uint128',
      },
    ],
    anonymous: false,
  },
  { type: 'error', name: 'DeadlineExpired', inputs: [] },
  { type: 'error', name: 'InvalidNonce', inputs: [] },
  { type: 'error', name: 'InvalidProof', inputs: [] },
  { type: 'error', name: 'InvalidSignature', inputs: [] },
  { type: 'error', name: 'NotRatified', inputs: [] },
  { type: 'error', name: 'RatifiedStatusChanged', inputs: [] },
  { type: 'error', name: 'Unauthorized', inputs: [] },
  { type: 'error', name: 'UnauthorizedTaker', inputs: [] },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the RateRatifierV1.
 *
 * Source: `morpho-org/midnight` commit `11f3d984b53286fd9137eb89e5d1385e23fe1b30`,
 * `src/ratifiers/interfaces/IRateRatifierV1.sol`, Forge artifact `out/IRateRatifierV1.sol/IRateRatifierV1.json`.
 *
 * @example
 * ```ts
 * import { rateRatifierV1Abi } from "@morpho-org/midnight-sdk";
 *
 * console.log(rateRatifierV1Abi.length);
 * ```
 */
export const rateRatifierV1Abi = [
  {
    type: 'function',
    name: 'DOMAIN_SEPARATOR',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'MIDNIGHT',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isRatified',
    inputs: [
      {
        name: 'offer',
        type: 'tuple',
        internalType: 'struct Offer',
        components: [
          {
            name: 'market',
            type: 'tuple',
            internalType: 'struct Market',
            components: [
              { name: 'chainId', type: 'uint256', internalType: 'uint256' },
              { name: 'midnight', type: 'address', internalType: 'address' },
              { name: 'loanToken', type: 'address', internalType: 'address' },
              {
                name: 'collateralParams',
                type: 'tuple[]',
                internalType: 'struct CollateralParams[]',
                components: [
                  { name: 'token', type: 'address', internalType: 'address' },
                  { name: 'lltv', type: 'uint256', internalType: 'uint256' },
                  {
                    name: 'liquidationCursor',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  { name: 'oracle', type: 'address', internalType: 'address' },
                ],
              },
              { name: 'maturity', type: 'uint256', internalType: 'uint256' },
              {
                name: 'rcfThreshold',
                type: 'uint256',
                internalType: 'uint256',
              },
              { name: 'enterGate', type: 'address', internalType: 'address' },
              {
                name: 'liquidatorGate',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          { name: 'buy', type: 'bool', internalType: 'bool' },
          { name: 'maker', type: 'address', internalType: 'address' },
          { name: 'start', type: 'uint256', internalType: 'uint256' },
          { name: 'expiry', type: 'uint256', internalType: 'uint256' },
          { name: 'tick', type: 'uint256', internalType: 'uint256' },
          { name: 'group', type: 'bytes32', internalType: 'bytes32' },
          { name: 'callback', type: 'address', internalType: 'address' },
          { name: 'callbackData', type: 'bytes', internalType: 'bytes' },
          {
            name: 'receiverIfMakerIsSeller',
            type: 'address',
            internalType: 'address',
          },
          { name: 'ratifier', type: 'address', internalType: 'address' },
          { name: 'reduceOnly', type: 'bool', internalType: 'bool' },
          { name: 'maxUnits', type: 'uint128', internalType: 'uint128' },
          { name: 'maxAssets', type: 'uint128', internalType: 'uint128' },
          {
            name: 'continuousFeeCap',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      { name: 'ratifierData', type: 'bytes', internalType: 'bytes' },
      { name: 'taker', type: 'address', internalType: 'address' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'isRootRatified',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'ratification',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [
      { name: 'isRootRatified', type: 'bool', internalType: 'bool' },
      { name: 'rootNonce', type: 'uint128', internalType: 'uint128' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'rootNonce',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'uint128', internalType: 'uint128' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'setIsRootRatified',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
      { name: 'newIsRootRatified', type: 'bool', internalType: 'bool' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setIsRootRatifiedWithSig',
    inputs: [
      { name: 'maker', type: 'address', internalType: 'address' },
      { name: 'root', type: 'bytes32', internalType: 'bytes32' },
      { name: 'height', type: 'uint256', internalType: 'uint256' },
      { name: 'newIsRootRatified', type: 'bool', internalType: 'bool' },
      { name: 'nonce', type: 'uint128', internalType: 'uint128' },
      { name: 'deadline', type: 'uint256', internalType: 'uint256' },
      { name: 'v', type: 'uint8', internalType: 'uint8' },
      { name: 'r', type: 'bytes32', internalType: 'bytes32' },
      { name: 's', type: 'bytes32', internalType: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'SetIsRootRatified',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      { name: 'root', type: 'bytes32', indexed: true, internalType: 'bytes32' },
      {
        name: 'newIsRootRatified',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetIsRootRatifiedWithSig',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'signer',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      { name: 'root', type: 'bytes32', indexed: true, internalType: 'bytes32' },
      {
        name: 'height',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'newIsRootRatified',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
      {
        name: 'signatureNonce',
        type: 'uint128',
        indexed: false,
        internalType: 'uint128',
      },
      {
        name: 'previousNonce',
        type: 'uint128',
        indexed: false,
        internalType: 'uint128',
      },
    ],
    anonymous: false,
  },
  { type: 'error', name: 'DeadlineExpired', inputs: [] },
  { type: 'error', name: 'InvalidNonce', inputs: [] },
  { type: 'error', name: 'InvalidProof', inputs: [] },
  { type: 'error', name: 'InvalidSignature', inputs: [] },
  { type: 'error', name: 'NotRatified', inputs: [] },
  { type: 'error', name: 'RatifiedStatusChanged', inputs: [] },
  { type: 'error', name: 'Unauthorized', inputs: [] },
  { type: 'error', name: 'UnauthorizedTaker', inputs: [] },
  { type: 'error', name: 'WorsePrice', inputs: [] },
] as const satisfies Abi;

/**
 * ABI JSON for the Midnight Bundles V2 periphery used by maker cancel-and-make and taker flows.
 *
 * Source: `morpho-org/bundles` commit `07f293b383824b35adc745454ac2622a27eb0502`,
 * `src/midnight/MidnightBundlesV2.sol` (compiled with `forge inspect ... abi`).
 * V2 acts on `msg.sender` only and does not accept inline token permits.
 *
 * @example
 * ```ts
 * import { midnightBundlesV2Abi } from "@morpho-org/midnight-sdk";
 *
 * console.log(midnightBundlesV2Abi.length);
 * ```
 */
export const midnightBundlesV2Abi = [
  {
    type: 'constructor',
    inputs: [
      {
        name: '_midnight',
        type: 'address',
        internalType: 'address',
      },
      {
        name: '_blue',
        type: 'address',
        internalType: 'address',
      },
      {
        name: '_blueBuyCallbackFactory',
        type: 'address',
        internalType: 'address',
      },
      {
        name: '_log',
        type: 'address',
        internalType: 'address',
      },
    ],
    stateMutability: 'nonpayable',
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
    name: 'BLUE_BUY_CALLBACK_FACTORY',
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
    name: 'LOG',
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
    name: 'MIDNIGHT',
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
    name: 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'targetBuyerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minUnits',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'reduceOnly',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'repayEnabled',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        internalType: 'struct OfferFill[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            internalType: 'struct Offer',
            components: [
              {
                name: 'market',
                type: 'tuple',
                internalType: 'struct Market',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    internalType: 'struct CollateralParams[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                        internalType: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                        internalType: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
                internalType: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
                internalType: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
                internalType: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'collateralWithdrawals',
        type: 'tuple[]',
        internalType: 'struct CollateralTransfer[]',
        components: [
          {
            name: 'collateralIndex',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'assets',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'collateralReceiver',
        type: 'address',
        internalType: 'address',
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
      {
        name: 'maxContinuousFee',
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
  {
    type: 'function',
    name: 'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'targetUnits',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'maxBuyerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'reduceOnly',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'repayEnabled',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        internalType: 'struct OfferFill[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            internalType: 'struct Offer',
            components: [
              {
                name: 'market',
                type: 'tuple',
                internalType: 'struct Market',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    internalType: 'struct CollateralParams[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                        internalType: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                        internalType: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
                internalType: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
                internalType: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
                internalType: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'collateralWithdrawals',
        type: 'tuple[]',
        internalType: 'struct CollateralTransfer[]',
        components: [
          {
            name: 'collateralIndex',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'assets',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'collateralReceiver',
        type: 'address',
        internalType: 'address',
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
      {
        name: 'maxContinuousFee',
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
  {
    type: 'function',
    name: 'midnightBundlesV2CancelAndMake',
    inputs: [
      {
        name: 'blueMarket',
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
        name: 'assetsToPark',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'callbackSalt',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'collateralSupplies',
        type: 'tuple[]',
        internalType: 'struct CollateralTransfer[]',
        components: [
          {
            name: 'collateralIndex',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'assets',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'ratifier',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'newRoot',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'signatureHeight',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'signatureNonce',
        type: 'uint128',
        internalType: 'uint128',
      },
      {
        name: 'signatureDeadline',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'v',
        type: 'uint8',
        internalType: 'uint8',
      },
      {
        name: 'r',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 's',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'groupsToCancel',
        type: 'tuple[]',
        internalType: 'struct GroupCancellation[]',
        components: [
          {
            name: 'group',
            type: 'bytes32',
            internalType: 'bytes32',
          },
          {
            name: 'maxConsumed',
            type: 'uint128',
            internalType: 'uint128',
          },
        ],
      },
      {
        name: 'payload',
        type: 'bytes',
        internalType: 'bytes',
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
  {
    type: 'function',
    name: 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'targetSellerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'maxUnits',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'reduceOnly',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'collateralSupplies',
        type: 'tuple[]',
        internalType: 'struct CollateralTransfer[]',
        components: [
          {
            name: 'collateralIndex',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'assets',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        internalType: 'struct OfferFill[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            internalType: 'struct Offer',
            components: [
              {
                name: 'market',
                type: 'tuple',
                internalType: 'struct Market',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    internalType: 'struct CollateralParams[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                        internalType: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                        internalType: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
                internalType: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
                internalType: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
                internalType: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
            internalType: 'uint256',
          },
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
  {
    type: 'function',
    name: 'midnightBundlesV2SupplyCollateralAndSellWithUnitsTarget',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'targetUnits',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minSellerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'reduceOnly',
        type: 'bool',
        internalType: 'bool',
      },
      {
        name: 'receiver',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'collateralSupplies',
        type: 'tuple[]',
        internalType: 'struct CollateralTransfer[]',
        components: [
          {
            name: 'collateralIndex',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'assets',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'offerFills',
        type: 'tuple[]',
        internalType: 'struct OfferFill[]',
        components: [
          {
            name: 'offer',
            type: 'tuple',
            internalType: 'struct Offer',
            components: [
              {
                name: 'market',
                type: 'tuple',
                internalType: 'struct Market',
                components: [
                  {
                    name: 'chainId',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'midnight',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'loanToken',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'collateralParams',
                    type: 'tuple[]',
                    internalType: 'struct CollateralParams[]',
                    components: [
                      {
                        name: 'token',
                        type: 'address',
                        internalType: 'address',
                      },
                      {
                        name: 'lltv',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'liquidationCursor',
                        type: 'uint256',
                        internalType: 'uint256',
                      },
                      {
                        name: 'oracle',
                        type: 'address',
                        internalType: 'address',
                      },
                    ],
                  },
                  {
                    name: 'maturity',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'rcfThreshold',
                    type: 'uint256',
                    internalType: 'uint256',
                  },
                  {
                    name: 'enterGate',
                    type: 'address',
                    internalType: 'address',
                  },
                  {
                    name: 'liquidatorGate',
                    type: 'address',
                    internalType: 'address',
                  },
                ],
              },
              {
                name: 'buy',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maker',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'start',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'expiry',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'tick',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'group',
                type: 'bytes32',
                internalType: 'bytes32',
              },
              {
                name: 'callback',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'callbackData',
                type: 'bytes',
                internalType: 'bytes',
              },
              {
                name: 'receiverIfMakerIsSeller',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'ratifier',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'reduceOnly',
                type: 'bool',
                internalType: 'bool',
              },
              {
                name: 'maxUnits',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'maxAssets',
                type: 'uint128',
                internalType: 'uint128',
              },
              {
                name: 'continuousFeeCap',
                type: 'uint256',
                internalType: 'uint256',
              },
            ],
          },
          {
            name: 'ratifierData',
            type: 'bytes',
            internalType: 'bytes',
          },
          {
            name: 'units',
            type: 'uint256',
            internalType: 'uint256',
          },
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
  {
    type: 'error',
    name: 'ApproveReturnedFalse',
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
    name: 'InconsistentBlue',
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
    name: 'NoCode',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotReduceOnly',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OutOfOffers',
    inputs: [],
  },
  {
    type: 'error',
    name: 'PctExceeded',
    inputs: [],
  },
  {
    type: 'error',
    name: 'PriceGreaterThanOne',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SellerAssetsTooLow',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TickOutOfRange',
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
    name: 'UnitsTooHigh',
    inputs: [],
  },
  {
    type: 'error',
    name: 'UnitsTooLow',
    inputs: [],
  },
] as const satisfies Abi;

/**
 * ABI JSON for the BlueBuyCallback factory that deploys per-owner callbacks funding Midnight buy
 * offers from Morpho Blue supply.
 *
 * Source: `morpho-org/midnight` commit `4603969e80d6f911c33586c6b971e8edd7821bbc`,
 * `src/periphery/blue-buy-callback/BlueBuyCallbackFactory.sol` (compiled with `forge inspect ... abi`).
 *
 * @example
 * ```ts
 * import { blueBuyCallbackFactoryAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(blueBuyCallbackFactoryAbi.length);
 * ```
 */
export const blueBuyCallbackFactoryAbi = [
  {
    type: 'constructor',
    inputs: [
      {
        name: '_midnight',
        type: 'address',
      },
      {
        name: '_blue',
        type: 'address',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'BLUE',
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
    name: 'callbackOf',
    inputs: [
      {
        name: 'owner',
        type: 'address',
      },
      {
        name: 'salt',
        type: 'bytes32',
      },
    ],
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
    name: 'createBlueBuyCallback',
    inputs: [
      {
        name: 'owner',
        type: 'address',
      },
      {
        name: 'salt',
        type: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'address',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'isBlueBuyCallback',
    inputs: [
      {
        name: 'callback',
        type: 'address',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'event',
    name: 'CreateBlueBuyCallback',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
      },
      {
        name: 'owner',
        type: 'address',
        indexed: true,
      },
      {
        name: 'salt',
        type: 'bytes32',
        indexed: false,
      },
      {
        name: 'callback',
        type: 'address',
        indexed: false,
      },
    ],
    anonymous: false,
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for the events emitted by the core Midnight contract.
 *
 * Source: `morpho-org/midnight` commit `336b924a2bb378d810ef6d35b6dd3486759af8bd`,
 * `src/libraries/EventsLib.sol`, `forge inspect src/libraries/EventsLib.sol:EventsLib abi`.
 *
 * @example
 * ```ts
 * import { decodeEventLog, type Log } from "viem";
 * import { midnightEventsAbi } from "@morpho-org/midnight-sdk";
 *
 * declare const log: Log; // e.g. from a transaction receipt
 * const { eventName, args } = decodeEventLog({
 *   abi: midnightEventsAbi,
 *   data: log.data,
 *   topics: log.topics,
 * });
 * ```
 */
export const midnightEventsAbi = [
  {
    type: 'event',
    name: 'ClaimContinuousFee',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'amount',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'receiver',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'ClaimSettlementFee',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'token',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'amount',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'receiver',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Constructor',
    inputs: [
      {
        name: 'configurator',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'EnableLiquidationCursor',
    inputs: [
      {
        name: 'liquidationCursor',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'EnableLltv',
    inputs: [
      {
        name: 'lltv',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'FlashLoan',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'tokens',
        type: 'address[]',
        indexed: false,
        internalType: 'address[]',
      },
      {
        name: 'assets',
        type: 'uint256[]',
        indexed: false,
        internalType: 'uint256[]',
      },
      {
        name: 'callback',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Liquidate',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'collateral',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'seizedAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'repaidUnits',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'borrower',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'postMaturityMode',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
      {
        name: 'receiver',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'payer',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'badDebt',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'latestLossFactor',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'latestContinuousFeeCredit',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'MarketCreated',
    inputs: [
      {
        name: 'market',
        type: 'tuple',
        indexed: false,
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Repay',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'units',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'payer',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetConfigurator',
    inputs: [
      {
        name: 'configurator',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetConsumed',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'group',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'amount',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetDefaultContinuousFee',
    inputs: [
      {
        name: 'loanToken',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'newContinuousFee',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetDefaultSettlementFee',
    inputs: [
      {
        name: 'loanToken',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'index',
        type: 'uint256',
        indexed: true,
        internalType: 'uint256',
      },
      {
        name: 'newSettlementFee',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetFeeClaimer',
    inputs: [
      {
        name: 'feeClaimer',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetFeeSetter',
    inputs: [
      {
        name: 'feeSetter',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetIsAuthorized',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'authorized',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'newIsAuthorized',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
      {
        name: 'onBehalf',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetMarketContinuousFee',
    inputs: [
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'newContinuousFee',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetMarketSettlementFee',
    inputs: [
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'index',
        type: 'uint256',
        indexed: true,
        internalType: 'uint256',
      },
      {
        name: 'newSettlementFee',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetMarketTickSpacing',
    inputs: [
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'newTickSpacing',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetTickSpacingSetter',
    inputs: [
      {
        name: 'tickSpacingSetter',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SupplyCollateral',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'collateral',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'assets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Take',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'offerHash',
        type: 'bytes32',
        indexed: false,
        internalType: 'bytes32',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'offerIsBuy',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
      {
        name: 'maker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'group',
        type: 'bytes32',
        indexed: false,
        internalType: 'bytes32',
      },
      {
        name: 'ratifier',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'ratifierData',
        type: 'bytes',
        indexed: false,
        internalType: 'bytes',
      },
      {
        name: 'units',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'taker',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'buyerAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'sellerAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'consumed',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'buyerPendingFeeIncrease',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'sellerPendingFeeDecrease',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'totalUnitsDelta',
        type: 'int256',
        indexed: false,
        internalType: 'int256',
      },
      {
        name: 'receiver',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'payer',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'UpdatePosition',
    inputs: [
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'user',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'creditDecrease',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'pendingFeeDecrease',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'accruedFee',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Withdraw',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'units',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'receiver',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'pendingFeeDecrease',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'WithdrawCollateral',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'id_',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'collateral',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'assets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'onBehalf',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'receiver',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
    ],
    anonymous: false,
  },
] as const satisfies Abi;

/**
 * ABI JSON for a per-owner BlueBuyCallback, which parks Midnight buy-offer funds as Morpho Blue
 * supply. Its constructor authorizes `OWNER` on Morpho Blue to manage the callback position.
 *
 * Source: `morpho-org/midnight` commit `4603969e80d6f911c33586c6b971e8edd7821bbc`,
 * `src/periphery/blue-buy-callback/BlueBuyCallback.sol` (compiled with `forge inspect ... abi`).
 *
 * @example
 * ```ts
 * import { blueBuyCallbackAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(blueBuyCallbackAbi.length);
 * ```
 */
export const blueBuyCallbackAbi = [
  {
    type: 'constructor',
    inputs: [
      {
        name: '_owner',
        type: 'address',
        internalType: 'address',
      },
      {
        name: '_midnight',
        type: 'address',
        internalType: 'address',
      },
      {
        name: '_blue',
        type: 'address',
        internalType: 'address',
      },
    ],
    stateMutability: 'nonpayable',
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
    name: 'MIDNIGHT',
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
    name: 'OWNER',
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
    name: 'buyerAssetsBound',
    inputs: [
      {
        name: '',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: '',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: '',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'data',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'nonce',
    inputs: [],
    outputs: [
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'onBuy',
    inputs: [
      {
        name: '',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'market',
        type: 'tuple',
        internalType: 'struct Market',
        components: [
          {
            name: 'chainId',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'midnight',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'loanToken',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'collateralParams',
            type: 'tuple[]',
            internalType: 'struct CollateralParams[]',
            components: [
              {
                name: 'token',
                type: 'address',
                internalType: 'address',
              },
              {
                name: 'lltv',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'liquidationCursor',
                type: 'uint256',
                internalType: 'uint256',
              },
              {
                name: 'oracle',
                type: 'address',
                internalType: 'address',
              },
            ],
          },
          {
            name: 'maturity',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'rcfThreshold',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'enterGate',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'liquidatorGate',
            type: 'address',
            internalType: 'address',
          },
        ],
      },
      {
        name: 'buyerAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: '',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'buyer',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'data',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setAuthorization',
    inputs: [
      {
        name: 'authorized',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'newIsAuthorized',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setAuthorizationWithSig',
    inputs: [
      {
        name: 'authorization',
        type: 'tuple',
        internalType: 'struct Authorization',
        components: [
          {
            name: 'authorizer',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'authorized',
            type: 'address',
            internalType: 'address',
          },
          {
            name: 'isAuthorized',
            type: 'bool',
            internalType: 'bool',
          },
          {
            name: 'nonce',
            type: 'uint256',
            internalType: 'uint256',
          },
          {
            name: 'deadline',
            type: 'uint256',
            internalType: 'uint256',
          },
        ],
      },
      {
        name: 'signature',
        type: 'tuple',
        internalType: 'struct Signature',
        components: [
          {
            name: 'v',
            type: 'uint8',
            internalType: 'uint8',
          },
          {
            name: 'r',
            type: 'bytes32',
            internalType: 'bytes32',
          },
          {
            name: 's',
            type: 'bytes32',
            internalType: 'bytes32',
          },
        ],
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'skim',
    inputs: [
      {
        name: 'token',
        type: 'address',
        internalType: 'address',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'SetAuthorizationWithSig',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'nonce',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Skim',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'token',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'assets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'error',
    name: 'ApproveReturnedFalse',
    inputs: [],
  },
  {
    type: 'error',
    name: 'AuthorizationExpired',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentLoanToken',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidNonce',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidSignature',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NoCode',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotMidnight',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotOwner',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotOwnerBuyer',
    inputs: [],
  },
  {
    type: 'error',
    name: 'TransferReturnedFalse',
    inputs: [],
  },
] as const satisfies Abi;

/**
 * Pinned ABI JSON for BlueFallbackRolling, the Midnight periphery that rolls a borrower's Midnight debt and
 * single activated collateral into a Morpho Blue market through Blue's `supplyCollateral` callback.
 *
 * Source: `morpho-org/midnight` commit `06de6396563b98cabd710cc5ad6da9a8138e4996`,
 * `src/periphery/blue-fallback-rolling/interfaces/IBlueFallbackRolling.sol`, `forge inspect` ABI output.
 * The `setConfig`, `roll` and `isConfig` selectors match the deployed runtime code on Base.
 *
 * @example
 * ```ts
 * import { blueFallbackRollingAbi } from "@morpho-org/midnight-sdk";
 *
 * console.log(blueFallbackRollingAbi.length);
 * ```
 */
export const blueFallbackRollingAbi = [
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
    name: 'MIDNIGHT',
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
    name: 'isConfig',
    inputs: [
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'configId',
        type: 'bytes32',
        internalType: 'bytes32',
      },
    ],
    outputs: [
      {
        name: '',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'onMorphoSupplyCollateral',
    inputs: [
      {
        name: 'assets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'data',
        type: 'bytes',
        internalType: 'bytes',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'roll',
    inputs: [
      {
        name: 'midnightMarket',
        type: 'tuple',
        internalType: 'struct Market',
        components: midnightMarketAbi.components,
      },
      {
        name: 'blueMarketParams',
        type: 'tuple',
        internalType: 'struct MarketParams',
        components: marketParamsAbi.components,
      },
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'start',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'end',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'incentiveAtStart',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'incentiveAtEnd',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minRollableAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'assets',
        type: 'uint256',
        internalType: 'uint256',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setConfig',
    inputs: [
      {
        name: 'user',
        type: 'address',
        internalType: 'address',
      },
      {
        name: 'midnightId',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'blueId',
        type: 'bytes32',
        internalType: 'bytes32',
      },
      {
        name: 'start',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'end',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'incentiveAtStart',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'incentiveAtEnd',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'minRollableAssets',
        type: 'uint256',
        internalType: 'uint256',
      },
      {
        name: 'enabled',
        type: 'bool',
        internalType: 'bool',
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'Roll',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'user',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'midnightId',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'blueId',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'configId',
        type: 'bytes32',
        indexed: false,
        internalType: 'bytes32',
      },
      {
        name: 'debtAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'collateralAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'incentiveAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'SetConfig',
    inputs: [
      {
        name: 'caller',
        type: 'address',
        indexed: false,
        internalType: 'address',
      },
      {
        name: 'user',
        type: 'address',
        indexed: true,
        internalType: 'address',
      },
      {
        name: 'midnightId',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'blueId',
        type: 'bytes32',
        indexed: true,
        internalType: 'bytes32',
      },
      {
        name: 'start',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'end',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'incentiveAtStart',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'incentiveAtEnd',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'minRollableAssets',
        type: 'uint256',
        indexed: false,
        internalType: 'uint256',
      },
      {
        name: 'enabled',
        type: 'bool',
        indexed: false,
        internalType: 'bool',
      },
    ],
    anonymous: false,
  },
  {
    type: 'error',
    name: 'DecreasingIncentive',
    inputs: [],
  },
  {
    type: 'error',
    name: 'EndNotAfterStart',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Ended',
    inputs: [],
  },
  {
    type: 'error',
    name: 'IncentiveTooHigh',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentCollateralToken',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InconsistentLoanToken',
    inputs: [],
  },
  {
    type: 'error',
    name: 'IncorrectActivatedCollateral',
    inputs: [],
  },
  {
    type: 'error',
    name: 'LiquidationLocked',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotBlue',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotConfigured',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotStarted',
    inputs: [],
  },
  {
    type: 'error',
    name: 'RolledAssetsTooLow',
    inputs: [],
  },
  {
    type: 'error',
    name: 'Unauthorized',
    inputs: [],
  },
] as const satisfies Abi;
