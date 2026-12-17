import { buildTransaction, type Transaction } from '@morpho-org/morpho-sdk';
import { blueAbi, midnightAbi } from '@morpho-org/morpho-sdk/abis';
import { MarketUtils as MidnightMarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { encodeFunctionResult, erc20Abi, getAddress, type Hex } from 'viem';
import { base, mainnet } from 'viem/chains';
import { describe, expect, test } from 'vitest';

import { UnexpectedSimulationError } from '../errors.js';
import {
  MORPHO_AUTHORIZATION_REQUEST,
  PERMIT_REQUEST,
  PLAN_ACCOUNT,
  PLAN_STEPS,
  PLAN_VAULT,
  planOf,
} from '../test-helpers/transaction-plan.js';
import {
  decodeGrants,
  decodeMidnightPositions,
  planReads,
  type ReadRecorder,
  toReadAssertions,
} from './plan-reads.js';

const built = (plan: ReturnType<typeof planOf>) =>
  plan.steps.map((step) => buildTransaction(plan, step)) as readonly Readonly<Transaction>[];

const VAULT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');
const BLUE_BUNDLES = getChainAddress(mainnet.id, 'bundles.blueBundlesV1');
const MORPHO = getChainAddress(mainnet.id, 'blue');

describe('planReads', () => {
  test('default: approval steps and signature requests become grants, once each', () => {
    const plan = planOf([PLAN_STEPS.erc20Approval, PLAN_STEPS.morphoAuthorization], {
      signatureRequests: [PERMIT_REQUEST, MORPHO_AUTHORIZATION_REQUEST],
    });
    const { grants, midnight, reads } = planReads(plan, built({ ...plan, signatureRequests: [] }));
    expect(grants).toEqual([
      {
        type: 'erc20Allowance',
        token: PLAN_VAULT.asset,
        owner: PLAN_ACCOUNT,
        spender: VAULT_BUNDLES,
      },
      {
        type: 'morphoAuthorization',
        contract: MORPHO,
        owner: PLAN_ACCOUNT,
        authorized: BLUE_BUNDLES,
      },
    ]);
    expect(midnight).toEqual([]);
    expect(reads).toHaveLength(2);
  });

  test('behavior: a Midnight authorization step and market each add reads', () => {
    const plan = planOf([PLAN_STEPS.midnightAuthorization, PLAN_STEPS.midnightSupplyCollateral]);
    const { grants, midnight, reads } = planReads(plan, built(plan));
    expect(grants).toEqual([
      expect.objectContaining({
        type: 'midnightAuthorization',
        contract: getChainAddress(base.id, 'midnight'),
        owner: PLAN_ACCOUNT,
      }),
    ]);
    const market = PLAN_STEPS.midnightSupplyCollateral.action.inputs.market;
    expect(midnight).toEqual([
      {
        marketId: MidnightMarketUtils.toId(market),
        market: MidnightMarketUtils.toStruct(market),
        account: PLAN_ACCOUNT,
      },
    ]);
    // One grant, then credit, debt and one collateral read per index.
    expect(reads).toHaveLength(1 + 2 + market.collateralParams.length);
  });

  test('behavior: the same Midnight market named twice is read once', () => {
    const plan = planOf([
      PLAN_STEPS.midnightSupplyCollateral,
      { ...PLAN_STEPS.midnightSupplyCollateral, id: 'again' },
    ]);
    expect(planReads(plan, built(plan)).midnight).toHaveLength(1);
  });

  test('behavior: a request without a verifying contract adds no grant', () => {
    const request = {
      ...PERMIT_REQUEST,
      typedData: { ...PERMIT_REQUEST.typedData, domain: {} },
    };
    const plan = planOf([PLAN_STEPS.vaultV2Deposit], { signatureRequests: [request] });
    expect(planReads(plan, []).grants).toEqual([]);
  });
});

describe('toReadAssertions', () => {
  test('default: records each answer under its phase and never fails', () => {
    const recorder: ReadRecorder = new Map();
    const [assertion] = toReadAssertions([{ key: 'k', to: PLAN_ACCOUNT, data: '0x01' }], {
      recorder,
      phase: 'after',
    });
    expect(assertion?.check('0xabcd')).toBeUndefined();
    expect(recorder.get('after:k')).toBe('0xabcd');
  });
});

describe('decodeGrants', () => {
  test('default: decodes allowances and authorizations before and after', () => {
    const plan = planOf([PLAN_STEPS.erc20Approval, PLAN_STEPS.morphoAuthorization]);
    const { grants, reads } = planReads(plan, built(plan));
    const recorder: ReadRecorder = new Map();
    const answers: Record<string, readonly [Hex, Hex]> = {
      erc20allowance: [
        encodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', result: 0n }),
        encodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', result: 7n }),
      ],
      morphoauthorization: [
        encodeFunctionResult({ abi: blueAbi, functionName: 'isAuthorized', result: false }),
        encodeFunctionResult({ abi: blueAbi, functionName: 'isAuthorized', result: true }),
      ],
    };
    for (const { key } of reads) {
      const [before, after] = answers[key.split(':')[0] as string] as readonly [Hex, Hex];
      recorder.set(`before:${key}`, before);
      recorder.set(`after:${key}`, after);
    }
    expect(decodeGrants(grants, recorder).map(({ before, after }) => [before, after])).toEqual([
      [0n, 7n],
      [false, true],
    ]);
  });

  test('error: UnexpectedSimulationError when a read was not observed', () => {
    const plan = planOf([PLAN_STEPS.erc20Approval]);
    expect(() => decodeGrants(planReads(plan, built(plan)).grants, new Map())).toThrow(
      UnexpectedSimulationError,
    );
  });
});

describe('decodeMidnightPositions', () => {
  test('default: subtracts each read before from after', () => {
    const plan = planOf([PLAN_STEPS.midnightSupplyCollateral]);
    const { midnight, reads } = planReads(plan, built(plan));
    const recorder: ReadRecorder = new Map();
    for (const { key } of reads) {
      const field = key.split(':')[3];
      const encode = (value: bigint): Hex =>
        field === 'credit'
          ? encodeFunctionResult({
              abi: midnightAbi,
              functionName: 'updatePositionView',
              result: [value, 0n, 0n] as never,
            })
          : field === 'debt'
            ? encodeFunctionResult({ abi: midnightAbi, functionName: 'debt', result: value })
            : encodeFunctionResult({ abi: midnightAbi, functionName: 'collateral', result: value });
      recorder.set(`before:${key}`, encode(10n));
      recorder.set(`after:${key}`, encode(field === 'collateral' ? 110n : 10n));
    }
    expect(decodeMidnightPositions(midnight, recorder)).toEqual([
      {
        marketId: midnight[0]?.marketId,
        account: getAddress(PLAN_ACCOUNT),
        credit: 0n,
        debt: 0n,
        collateral: [100n, 100n],
      },
    ]);
  });
});
