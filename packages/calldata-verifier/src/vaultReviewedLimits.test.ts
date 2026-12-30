import { vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import {
  vaultV1Deposit,
  vaultV1Redeem,
  vaultV2Deposit,
  vaultV2ForceWithdraw,
  vaultV2Redeem,
} from '@morpho-org/morpho-sdk';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { type Address, encodeFunctionData, erc20Abi, maxUint256, zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import type { CalldataCall } from './types.js';

import {
  CalldataAmountError,
  type CalldataIntent,
  CalldataTargetError,
  CalldataUnsupportedError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
import { sdkCall } from './test/sdkCall.js';
import { signedAction } from './test/signedAction.js';

const chainId = 8453;
const account = '0x1000000000000000000000000000000000000001';
const adapter = '0x3000000000000000000000000000000000000003';
const otherAdapter = '0x4000000000000000000000000000000000000004';
const asset = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const vault = { chainId, address: '0x2000000000000000000000000000000000000002' } as const;
const bundles = getChainAddresses(chainId).bundles;
const deadline = 1_820_000_000;
const price = 10n ** 27n;
const args = { userAddress: account, deadline: BigInt(deadline) } as const;
const base = { chain_id: chainId, account, vault: vault.address, asset, max_fee_bps: 0 } as const;
const amount = { unit: 'assets', value: '100' } as const;
const all = { unit: 'all' } as const;
const depositParams = {
  vault: { ...vault, asset },
  args: { ...args, amount: 100n, maxSharePrice: price },
} as const;
const deposit = {
  ...base,
  action: 'vault_v2.deposit',
  amount,
  funding: { type: 'erc20' },
} as const satisfies CalldataIntent;
const depositCall = sdkCall(vaultV2Deposit(depositParams));
const exit = {
  ...base,
  action: 'vault_v2.force_withdraw',
  amount,
} as const satisfies CalldataIntent;
const exitCall = sdkCall(
  vaultV2ForceWithdraw({
    vault,
    args: { ...args, adapter, exitAssets: 100n, minSharePriceE27: price },
  }),
);
const redeem = {
  ...base,
  action: 'vault_v2.withdraw',
  amount: all,
} as const satisfies CalldataIntent;
const redeemCall = sdkCall(vaultV2Redeem({ vault, args: { ...args, shares: 1000n } }));
const forceRedeem = {
  ...base,
  action: 'vault_v2.force_withdraw',
  amount: all,
  max_penalty_bps: 50,
} as const satisfies CalldataIntent;
const forceRedeemCall: CalldataCall = {
  id: 'force',
  kind: 'x',
  to: vault.address,
  value: '0',
  data: encodeFunctionData({
    abi: vaultV2Abi,
    functionName: 'multicall',
    args: [
      [
        encodeFunctionData({
          abi: vaultV2Abi,
          functionName: 'forceDeallocate',
          args: [adapter, '0x', 5n, account],
        }),
        encodeFunctionData({
          abi: vaultV2Abi,
          functionName: 'redeem',
          args: [1000n, account, account],
        }),
      ],
    ],
  }),
};

const limited = (intent: CalldataIntent, limits: Record<string, unknown>) =>
  ({ ...intent, ...limits }) as unknown as CalldataIntent;
const refused = (field: string, constructor: unknown = CalldataAmountError) =>
  expect.objectContaining({ constructor, field });
const approve = (value: bigint): CalldataCall => ({
  id: 'approval',
  kind: 'approval',
  to: asset,
  value: '0',
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [bundles?.vaultBundlesV1 as Address, value],
  }),
});
const unusable = [null, '', '0', '-1', 'x', maxUint256.toString(), (maxUint256 + 1n).toString()];

describe('max_approval_assets on deposits', () => {
  const cases = [
    ['V1', { ...deposit, action: 'vault_v1.deposit' }, sdkCall(vaultV1Deposit(depositParams))],
    ['V2', deposit, depositCall],
  ] as const;

  test.each(cases)('default: a %s deposit approves at most the limit', (_, intent, call) => {
    expect(verifyCalldata(intent, [approve(maxUint256), call])).toHaveLength(2);
    const capped = limited(intent, { max_approval_assets: '100' });
    expect(verifyCalldata(capped, [call])).toHaveLength(1);
    expect(verifyCalldata(capped, [approve(100n), call])).toHaveLength(2);
    expect(verifyCalldata(capped, [approve(0n), approve(100n), call])).toHaveLength(3);
    for (const value of [101n, maxUint256]) {
      expect(() => verifyCalldata(capped, [approve(value), call])).toThrow(
        refused('max_approval_assets'),
      );
    }
  });

  test('error: refuses an unusable limit', () => {
    for (const max_approval_assets of unusable) {
      expect(() =>
        verifyCalldata(limited(deposit, { max_approval_assets }), [depositCall]),
      ).toThrow(refused('max_approval_assets'));
    }
  });
});

describe('min_shares on withdrawals of all', () => {
  const cases = [
    [
      'V1 withdrawal',
      { ...redeem, action: 'vault_v1.withdraw' },
      sdkCall(vaultV1Redeem({ vault, args: { ...args, shares: 1000n } })),
    ],
    ['V2 withdrawal', redeem, redeemCall],
    ['force withdrawal', forceRedeem, forceRedeemCall],
  ] as const;

  test.each(cases)('default: a %s redeems at least the limit', (_, intent, call) => {
    expect(verifyCalldata(intent, [call])).toHaveLength(1);
    expect(verifyCalldata(limited(intent, { min_shares: '1000' }), [call])).toHaveLength(1);
    expect(() => verifyCalldata(limited(intent, { min_shares: '1001' }), [call])).toThrow(
      refused('min_shares'),
    );
  });

  test.each(cases)('error: a %s refuses an unusable limit', (_, intent, call) => {
    for (const min_shares of unusable) {
      expect(() => verifyCalldata(limited(intent, { min_shares }), [call])).toThrow(
        refused('min_shares'),
      );
    }
  });
});

describe('exit_adapter', () => {
  test('default', () => {
    expect(verifyCalldata({ ...exit, exit_adapter: adapter }, [exitCall])).toHaveLength(1);
  });

  test('error: refuses an exit through another adapter or a malformed limit', () => {
    for (const exit_adapter of [otherAdapter, zeroAddress, null, '', 'x']) {
      expect(() => verifyCalldata(limited(exit, { exit_adapter }), [exitCall])).toThrow(
        refused('exit_adapter', CalldataTargetError),
      );
    }
  });
});

test.each([
  ['max_approval_assets', redeem, redeemCall],
  ['max_approval_assets', exit, exitCall],
  ['max_approval_assets', forceRedeem, forceRedeemCall],
  ['min_shares', deposit, depositCall],
  ['min_shares', exit, exitCall],
  ['min_shares', { ...redeem, amount: { unit: 'shares', value: '1000' } }, redeemCall],
  ['exit_adapter', deposit, depositCall],
  ['exit_adapter', redeem, redeemCall],
  ['exit_adapter', forceRedeem, forceRedeemCall],
] as const)(
  'error: %s is refused on an action that cannot enforce it (%#)',
  (field, intent, call) => {
    const value = field === 'exit_adapter' ? adapter : '100';
    expect(() => verifyCalldata(limited(intent, { [field]: value }), [call])).toThrow(
      refused(field, CalldataUnsupportedError),
    );
  },
);

test('signature: an unusable reviewed limit is refused before its permit is returned', () => {
  const respond = (
    intent: CalldataIntent,
    { spender, token, value }: { spender?: Address; token: Address; value: string },
  ) =>
    verifyActionResponse(
      signedAction(
        {
          action: intent.action,
          action_id: 'act_1',
          account,
          chain_id: chainId,
          expires_at: deadline,
          status: 'signature_required',
          continuation: 'next',
          signatures: [
            {
              id: 'signature_0',
              kind: 'permit',
              typed_data: {
                domain: { chainId, verifyingContract: token },
                message: {
                  owner: account,
                  spender,
                  value,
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
  const funded = { spender: bundles?.vaultBundlesV1, token: asset, value: '100' } as const;
  const shares = { spender: bundles?.vaultBundlesV1, token: vault.address, value: '1000' } as const;
  const exiting = { ...shares, spender: bundles?.vaultExitBundlesV1 } as const;
  for (const [intent, permit, field, usable, constructor] of [
    [deposit, funded, 'max_approval_assets', '100', CalldataAmountError],
    [redeem, shares, 'min_shares', '1000', CalldataAmountError],
    [exit, exiting, 'exit_adapter', adapter, CalldataTargetError],
  ] as const) {
    expect(respond(limited(intent, { [field]: usable }), permit).decision).toBe(
      'signature_required',
    );
    for (const value of [null, '', 'x', field === 'exit_adapter' ? zeroAddress : '0']) {
      expect(() => respond(limited(intent, { [field]: value }), permit)).toThrow(
        refused(field, constructor),
      );
    }
  }
  expect(() => respond(limited(redeem, { min_shares: '1001' }), shares)).toThrow(
    refused('signatures.value'),
  );
  expect(() => respond(limited(redeem, { exit_adapter: adapter }), shares)).toThrow(
    refused('exit_adapter', CalldataUnsupportedError),
  );
});
