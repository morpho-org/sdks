import { vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import {
  vaultV1Deposit,
  vaultV2Deposit,
  vaultV2ForceWithdraw,
  vaultV2InKindRedeem,
  vaultV2Withdraw,
} from '@morpho-org/morpho-sdk';
import { vaultBundlesV1Abi, vaultExitBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { concatHex, decodeFunctionData, encodeFunctionData, type Hex, maxUint256 } from 'viem';
import { describe, expect, test } from 'vitest';

import type { CalldataCall, CalldataIntent } from './types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataFeeError,
  CalldataUnsupportedError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
import { sdkCall } from './test/sdkCall.js';
import { signedAction } from './test/signedAction.js';

const account = '0x1000000000000000000000000000000000000001';
const other = '0x1000000000000000000000000000000000000002';
const adapter = '0x3000000000000000000000000000000000000003';
const asset = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const vault = { chainId: 1, address: '0x2000000000000000000000000000000000000002' } as const;
const deadline = 1_820_000_000;
const price = 10n ** 27n;
const market = new MarketParams({
  loanToken: asset,
  collateralToken: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  oracle: other,
  irm: other,
  lltv: 860000000000000000n,
});
const args = { userAddress: account, deadline: BigInt(deadline) } as const;
const base = {
  chain_id: 1,
  account,
  vault: vault.address,
  asset,
  max_fee_bps: 0,
  amount: { unit: 'assets', value: '100' },
} as const;

const depositArgs = {
  vault: { ...vault, asset },
  args: { ...args, amount: 100n, maxSharePrice: price },
} as const;
const depositCall = sdkCall(vaultV2Deposit(depositArgs));
const deposit = {
  ...base,
  action: 'vault_v2.deposit',
  funding: { type: 'erc20' },
} as const satisfies CalldataIntent;
const withdrawCall = sdkCall(vaultV2Withdraw({ vault, args: { ...args, amount: 100n } }));
const withdraw = { ...base, action: 'vault_v2.withdraw' } as const satisfies CalldataIntent;
const exitCall = sdkCall(
  vaultV2ForceWithdraw({
    vault,
    args: { ...args, adapter, exitAssets: 100n, minSharePriceE27: price },
  }),
);
const exit = { ...base, action: 'vault_v2.force_withdraw' } as const satisfies CalldataIntent;
const inKindCall = sdkCall(
  vaultV2InKindRedeem({
    vault,
    args: { ...args, adapter, marketParamsList: [market], amount: 100n },
  }),
);
const inKind = {
  ...base,
  action: 'vault_v2.redeem_in_kind',
  market: `1:${market.id}` as `1:${Hex}`,
} as const satisfies CalldataIntent;
const all = {
  chain_id: 1,
  account,
  vault: vault.address,
  asset,
  max_fee_bps: 0,
  action: 'vault_v2.force_withdraw',
  amount: { unit: 'all' },
  max_penalty_bps: 50,
} as const satisfies CalldataIntent;
const allCall = (adapters: readonly Hex[]): CalldataCall => ({
  ...exitCall,
  to: vault.address,
  data: encodeFunctionData({
    abi: vaultV2Abi,
    functionName: 'multicall',
    args: [
      [
        ...adapters.map((address) =>
          encodeFunctionData({
            abi: vaultV2Abi,
            functionName: 'forceDeallocate',
            args: [address, '0x', 5n, account],
          }),
        ),
        encodeFunctionData({
          abi: vaultV2Abi,
          functionName: 'redeem',
          args: [100n, account, account],
        }),
      ],
    ],
  }),
});

const operations = [
  ['deposit', deposit, depositCall],
  ['withdraw', withdraw, withdrawCall],
  ['force withdraw', exit, exitCall],
  ['in-kind redemption', inKind, inKindCall],
] as const satisfies readonly (readonly [string, CalldataIntent, CalldataCall])[];

describe('share-price limits', () => {
  test('default', () => {
    const limit = price.toString();
    expect(verifyCalldata({ ...deposit, max_share_price: limit }, [depositCall])).toHaveLength(1);
    expect(verifyCalldata({ ...exit, min_share_price: limit }, [exitCall])).toHaveLength(1);
    const v1 = sdkCall(vaultV1Deposit(depositArgs));
    expect(
      verifyCalldata({ ...deposit, action: 'vault_v1.deposit', max_share_price: limit }, [v1]),
    ).toHaveLength(1);
  });

  test('behavior: a price better than the limit is accepted', () => {
    const looser = (price + 1n).toString();
    expect(verifyCalldata({ ...deposit, max_share_price: looser }, [depositCall])).toHaveLength(1);
    const lower = (price - 1n).toString();
    expect(verifyCalldata({ ...exit, min_share_price: lower }, [exitCall])).toHaveLength(1);
  });

  test('error: CalldataAmountError for a price one unit worse than the limit', () => {
    expect(() =>
      verifyCalldata({ ...deposit, max_share_price: (price - 1n).toString() }, [depositCall]),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'max_share_price' }),
    );
    expect(() =>
      verifyCalldata({ ...exit, min_share_price: (price + 1n).toString() }, [exitCall]),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'min_share_price' }),
    );
  });

  test.each(['0', '', '1.5', '-1', maxUint256.toString()])(
    'error: CalldataAmountError for the unusable limit "%s"',
    (limit) => {
      expect(() => verifyCalldata({ ...deposit, max_share_price: limit }, [depositCall])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'max_share_price' }),
      );
      expect(() => verifyCalldata({ ...exit, min_share_price: limit }, [exitCall])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'min_share_price' }),
      );
    },
  );

  test('error: CalldataAmountError for a null limit', () => {
    const ceiling = { ...deposit, max_share_price: null } as unknown as CalldataIntent;
    expect(() => verifyCalldata(ceiling, [depositCall])).toThrow(CalldataAmountError);
    const floor = { ...exit, min_share_price: null } as unknown as CalldataIntent;
    expect(() => verifyCalldata(floor, [exitCall])).toThrow(CalldataAmountError);
  });
});

describe('force-deallocate penalties', () => {
  const rate = (bps: bigint) => (bps * 10n ** 14n).toString();

  test('default', () => {
    const penalties = [
      { adapter, penalty: rate(50n) },
      { adapter: other, penalty: '0' },
    ] as const;
    expect(
      verifyCalldata({ ...all, force_deallocate_penalties: penalties }, [
        allCall([adapter, other]),
      ]),
    ).toHaveLength(1);
    expect(
      verifyCalldata({ ...inKind, max_penalty_bps: 50, force_deallocate_penalties: penalties }, [
        inKindCall,
      ]),
    ).toHaveLength(1);
  });

  test('error: CalldataFeeError for a penalty above the cap on any exited adapter', () => {
    const over = (50n * 10n ** 14n + 1n).toString();
    const penalties = [
      { adapter, penalty: rate(50n) },
      { adapter: other, penalty: over },
    ] as const;
    expect(() =>
      verifyCalldata({ ...all, force_deallocate_penalties: penalties }, [
        allCall([adapter, other]),
      ]),
    ).toThrow(expect.objectContaining({ constructor: CalldataFeeError, field: 'max_penalty_bps' }));
    for (const [cap, penalty] of [
      [50, over],
      [0, '1'],
    ] as const) {
      const redeem = { ...inKind, max_penalty_bps: cap };
      expect(() =>
        verifyCalldata({ ...redeem, force_deallocate_penalties: [{ adapter, penalty }] }, [
          inKindCall,
        ]),
      ).toThrow(
        expect.objectContaining({ constructor: CalldataFeeError, field: 'max_penalty_bps' }),
      );
    }
  });

  test('error: CalldataFeeError for the worst of two rates listed for one adapter', () => {
    const penalties = [
      { adapter, penalty: '0' },
      { adapter, penalty: rate(51n) },
    ] as const;
    expect(() =>
      verifyCalldata({ ...all, force_deallocate_penalties: penalties }, [allCall([adapter])]),
    ).toThrow(expect.objectContaining({ constructor: CalldataFeeError, field: 'max_penalty_bps' }));
  });

  test('error: CalldataFeeError for an exited adapter without a listed penalty', () => {
    const penalties = [{ adapter, penalty: '0' }] as const;
    expect(() =>
      verifyCalldata({ ...all, force_deallocate_penalties: penalties }, [
        allCall([adapter, other]),
      ]),
    ).toThrow(
      expect.objectContaining({
        constructor: CalldataFeeError,
        field: 'force_deallocate_penalties',
      }),
    );
    for (const listed of [[], [{ adapter: other, penalty: '0' }]] as const) {
      expect(() =>
        verifyCalldata({ ...inKind, max_penalty_bps: 50, force_deallocate_penalties: listed }, [
          inKindCall,
        ]),
      ).toThrow(
        expect.objectContaining({
          constructor: CalldataFeeError,
          field: 'force_deallocate_penalties',
        }),
      );
    }
  });

  test('error: CalldataFeeError for listed penalties without a cap', () => {
    expect(() =>
      verifyCalldata({ ...inKind, force_deallocate_penalties: [{ adapter, penalty: '0' }] }, [
        inKindCall,
      ]),
    ).toThrow(expect.objectContaining({ constructor: CalldataFeeError, field: 'max_penalty_bps' }));
  });

  test('error: a null list or a malformed penalty is refused', () => {
    const capped = { ...inKind, max_penalty_bps: 50 };
    const missing = { ...capped, force_deallocate_penalties: null } as unknown as CalldataIntent;
    expect(() => verifyCalldata(missing, [inKindCall])).toThrow(CalldataFeeError);
    expect(() =>
      verifyCalldata({ ...capped, force_deallocate_penalties: [{ adapter, penalty: '1.5' }] }, [
        inKindCall,
      ]),
    ).toThrow(
      expect.objectContaining({
        constructor: CalldataAmountError,
        field: 'force_deallocate_penalties',
      }),
    );
  });
});

test('error: CalldataUnsupportedError for a limit the action cannot enforce', () => {
  const max_share_price = price.toString();
  const min_share_price = price.toString();
  const force_deallocate_penalties = [{ adapter, penalty: '0' }];
  for (const [field, limit, others] of [
    [
      'max_share_price',
      { max_share_price },
      [
        [withdraw, withdrawCall],
        [exit, exitCall],
        [inKind, inKindCall],
        [all, allCall([adapter])],
      ],
    ],
    [
      'min_share_price',
      { min_share_price },
      [
        [deposit, depositCall],
        [withdraw, withdrawCall],
        [inKind, inKindCall],
        [all, allCall([adapter])],
      ],
    ],
    [
      'force_deallocate_penalties',
      { force_deallocate_penalties },
      [
        [deposit, depositCall],
        [withdraw, withdrawCall],
        [exit, exitCall],
      ],
    ],
  ] as const) {
    for (const [intent, call] of others) {
      const limited = { ...intent, ...limit } as unknown as CalldataIntent;
      expect(() => verifyCalldata(limited, [call])).toThrow(
        expect.objectContaining({ constructor: CalldataUnsupportedError, field }),
      );
    }
  }
});

describe('requested expiry', () => {
  test.each(operations)('behavior: a %s may end at expires_at, never later', (_, intent, call) => {
    expect(verifyCalldata({ ...intent, expires_at: deadline }, [call])).toHaveLength(1);
    expect(verifyCalldata({ ...intent, expires_at: deadline + 1 }, [call])).toHaveLength(1);
    expect(() => verifyCalldata({ ...intent, expires_at: deadline - 1 }, [call])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'deadline' }),
    );
  });

  test('error: CalldataCallError for a deposit that never expires', () => {
    const decoded = decodeFunctionData({ abi: vaultBundlesV1Abi, data: depositCall.data });
    if (decoded.functionName !== 'vaultBundlesV1Deposit') throw new Error('Unexpected call');
    const data = encodeFunctionData({
      abi: vaultBundlesV1Abi,
      functionName: 'vaultBundlesV1Deposit',
      args: decoded.args.with(-1, maxUint256) as unknown as typeof decoded.args,
    });
    expect(() =>
      verifyCalldata({ ...deposit, expires_at: deadline }, [{ ...depositCall, data }]),
    ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'deadline' }));
  });
});

describe('requested origin tag', () => {
  const origin = '0xAABBCCDD';
  const tagged = (call: CalldataCall, tag: Hex) => ({ ...call, data: concatHex([call.data, tag]) });

  test.each([...operations, ['full force withdraw', all, allCall([adapter])] as const])(
    'behavior: a %s carries the requested tag',
    (_, intent, call) => {
      const requested = { ...intent, calldata_origin: origin } as const;
      for (const tag of ['0x69000000aabbccdd', '0x69000000aabbccdd11223344'] as const) {
        expect(verifyCalldata(requested, [tagged(call, tag)])).toHaveLength(1);
        expect(verifyCalldata(intent, [tagged(call, tag)])).toHaveLength(1);
      }
      for (const tag of [
        '0x',
        '0xaabbccdd',
        '0x6900000011223344',
        '0x6900000011223344aabbccdd',
        '0x69000000aabbccdd1122334455667788',
      ] as const) {
        expect(() => verifyCalldata(requested, [tagged(call, tag)])).toThrow(
          expect.objectContaining({ constructor: CalldataCallError, field: 'calldata_origin' }),
        );
      }
    },
  );

  test('error: CalldataCallError for a malformed requested tag', () => {
    const call = tagged(depositCall, '0x69000000aabbccdd');
    for (const malformed of ['0x', '', '0xaabbcc', null]) {
      const intent = { ...deposit, calldata_origin: malformed } as unknown as CalldataIntent;
      expect(() => verifyCalldata(intent, [call])).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'calldata_origin' }),
      );
    }
  });
});

describe('limits before a signature', () => {
  const bundles = getChainAddresses(1).bundles;
  const respond = (
    intent: CalldataIntent,
    { spender, token }: { spender: Hex | undefined; token: Hex },
  ) =>
    verifyActionResponse(
      signedAction(
        {
          action: intent.action,
          action_id: 'act_1',
          account,
          chain_id: 1,
          expires_at: deadline,
          status: 'signature_required',
          continuation: 'next',
          signatures: [
            {
              id: 'signature_0',
              kind: 'permit',
              typed_data: {
                domain: { chainId: 1, verifyingContract: token },
                message: {
                  owner: account,
                  spender,
                  value: '100',
                  nonce: '0',
                  deadline: String(deadline),
                },
                primaryType: 'Permit',
                types: {
                  Permit: [
                    { name: 'owner', type: 'address' },
                    { name: 'spender', type: 'address' },
                    { name: 'value', type: 'uint256' },
                    { name: 'nonce', type: 'uint256' },
                    { name: 'deadline', type: 'uint256' },
                  ],
                },
              },
            },
          ],
        },
        { intent, path: '/v0/actions/test', now: deadline - 600 },
      ),
    );

  test('signature: an unusable vault limit is refused before its permit is returned', () => {
    const funded = { spender: bundles?.vaultBundlesV1, token: asset } as const;
    const exiting = { spender: bundles?.vaultExitBundlesV1, token: vault.address } as const;
    const limit = price.toString();
    const penalties = [{ adapter, penalty: '0' }] as const;
    expect(respond({ ...deposit, max_share_price: limit }, funded).decision).toBe(
      'signature_required',
    );
    expect(respond({ ...exit, min_share_price: limit }, exiting).decision).toBe(
      'signature_required',
    );
    const redeem = { ...inKind, force_deallocate_penalties: penalties };
    expect(respond({ ...redeem, max_penalty_bps: 0 }, exiting).decision).toBe('signature_required');

    expect(() => respond({ ...deposit, max_share_price: '0' }, funded)).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'max_share_price' }),
    );
    expect(() => respond({ ...exit, min_share_price: '0' }, exiting)).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'min_share_price' }),
    );
    expect(() => respond(redeem, exiting)).toThrow(
      expect.objectContaining({ constructor: CalldataFeeError, field: 'max_penalty_bps' }),
    );
    for (const listed of [null, [], [{ adapter, penalty: '1' }], [{ adapter, penalty: 'x' }]]) {
      const unusable = { ...inKind, max_penalty_bps: 0, force_deallocate_penalties: listed };
      expect(() => respond(unusable as unknown as CalldataIntent, exiting)).toThrow(
        expect.objectContaining({
          constructor: CalldataFeeError,
          field: 'force_deallocate_penalties',
        }),
      );
    }
    const misplaced = { ...deposit, min_share_price: limit } as unknown as CalldataIntent;
    expect(() => respond(misplaced, funded)).toThrow(
      expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'min_share_price' }),
    );
  });

  test('signature: a malformed origin tag is refused before the permit is returned', () => {
    const funded = { spender: bundles?.vaultBundlesV1, token: asset } as const;
    const tagged = (origin: unknown) =>
      ({ ...deposit, calldata_origin: origin }) as unknown as CalldataIntent;
    expect(respond(tagged('0xAABBCCDD'), funded).decision).toBe('signature_required');
    for (const origin of [null, '', '0x', '0xaabbcc', '0xaabbccddee', '0xaabbccgg']) {
      expect(() => respond(tagged(origin), funded)).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'calldata_origin' }),
      );
    }
  });
});

test('the exit bundle ABI ends every checked call with its deadline', () => {
  for (const abi of [vaultBundlesV1Abi, vaultExitBundlesV1Abi]) {
    for (const entry of abi) {
      if (entry.type === 'function' && entry.stateMutability === 'nonpayable') {
        if (entry.name.startsWith('onMorpho')) continue;
        expect(entry.inputs.at(-1)).toMatchObject({ name: 'deadline', type: 'uint256' });
      }
    }
  }
});
