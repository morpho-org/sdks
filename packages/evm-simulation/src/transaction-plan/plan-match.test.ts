import type { Step, TransactionPlanIntentResolution } from '@morpho-org/morpho-sdk';

import { Payload } from '@morpho-org/morpho-sdk/midnight/utils';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, isAddress } from 'viem';
import { base, mainnet } from 'viem/chains';
import { assert, describe, expect, test } from 'vitest';

import { TransactionPlanSimulationError } from '../errors.js';
import {
  MORPHO_AUTHORIZATION_REQUEST,
  PERMIT_REQUEST,
  PLAN_ACCOUNT,
  PLAN_EXPIRES_AT,
  PLAN_STEPS,
  planStepOf,
  PLAN_VAULT,
  planOf,
} from '../test-helpers/transaction-plan.js';
import { INTENT_LIMIT_KINDS } from './intent-limits.js';
import { assertPlanMatchesIntent, assertPublicationPayload } from './plan-match.js';

const OTHER: Address = '0x000000000000000000000000000000000000dEaD';
const BLUE_BUNDLES = getChainAddress(mainnet.id, 'bundles.blueBundlesV1');
const VAULT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');

const INPUT_INTENTS = Object.entries(INTENT_LIMIT_KINDS)
  .filter(([, kind]) => kind === 'input')
  .map(([type]) => type as keyof typeof PLAN_STEPS);
const ACTION_INTENTS = Object.entries(INTENT_LIMIT_KINDS)
  .filter(([, kind]) => kind === 'action')
  .map(([type]) => planStepOf(type));

/** The terms the intent behind `step` rebuilds, as `planTransactionPlanIntent` returns them. */
const expectedOf = (
  step: Step,
  extra: Partial<TransactionPlanIntentResolution> = {},
): TransactionPlanIntentResolution => {
  const { signatureRequestIds: _, ...action } = step.action as Step['action'] & {
    readonly signatureRequestIds?: unknown;
  };
  return {
    chainId: step.action.inputs.chainId,
    account: PLAN_ACCOUNT,
    expiresAt: PLAN_EXPIRES_AT,
    action,
    ...extra,
  };
};

const mismatchOf = (run: () => void) => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(TransactionPlanSimulationError);
    return error as TransactionPlanSimulationError;
  }
  throw new Error('expected an intentMismatch');
};

/** Every signed top-level input of `step` that a wrong plan could change, with a changed value. */
const changedInputs = (step: Step): readonly (readonly [string, unknown])[] =>
  Object.entries(step.action.inputs).flatMap(([key, value]): (readonly [string, unknown])[] => {
    if (key === 'chainId' || key === 'authorizationNonce') return [];
    if (typeof value === 'bigint') return [[key, value + 1n]];
    if (typeof value === 'string' && isAddress(value, { strict: false })) return [[key, OTHER]];
    return [];
  });

const withInputs = (step: Step, inputs: Record<string, unknown>): Step =>
  ({ ...step, action: { ...step.action, inputs: { ...step.action.inputs, ...inputs } } }) as Step;

describe('assertPlanMatchesIntent', () => {
  test('behavior: the matcher covers the 15 intents with a typed-input limit', () => {
    expect(INPUT_INTENTS).toHaveLength(15);
  });

  test.each(INPUT_INTENTS)('default: a %s plan holding the intent terms matches', (type) => {
    const step = PLAN_STEPS[type] as Step;
    expect(() => assertPlanMatchesIntent(planOf([step]), expectedOf(step))).not.toThrow();
  });

  test.each(
    INPUT_INTENTS.flatMap((type) =>
      changedInputs(PLAN_STEPS[type] as Step).map(
        ([field, value]) => [type, field, value] as const,
      ),
    ),
  )('error: a %s plan signing another %s is an intentMismatch', (type, field, value) => {
    const step = PLAN_STEPS[type] as Step;
    const error = mismatchOf(() =>
      assertPlanMatchesIntent(planOf([withInputs(step, { [field]: value })]), expectedOf(step)),
    );
    expect(error).toMatchObject({
      reason: 'intentMismatch',
      field: `inputs.${field}`,
      stepIndex: 0,
    });
  });

  test.each(INPUT_INTENTS)(
    'error: a %s plan whose operation is another type is an intentMismatch',
    (type) => {
      const step = PLAN_STEPS[type] as Step;
      const other = (type === 'blueSupply' ? PLAN_STEPS.blueBorrow : PLAN_STEPS.blueSupply) as Step;
      expect(
        mismatchOf(() => assertPlanMatchesIntent(planOf([other]), expectedOf(step))),
      ).toMatchObject({
        reason: 'intentMismatch',
        field: 'steps',
      });
    },
  );

  test('behavior: addresses compare case-insensitively', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    const lower = withInputs(step, { vault: PLAN_VAULT.vault.toLowerCase() });
    expect(() => assertPlanMatchesIntent(planOf([lower]), expectedOf(step))).not.toThrow();
  });

  test('error: another expiry or calldata origin is an intentMismatch', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([step], { expiresAt: PLAN_EXPIRES_AT + 1 }),
          expectedOf(step),
        ),
      ),
    ).toMatchObject({ field: 'expiresAt' });
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(planOf([step], { calldataOrigin: '0x01' }), expectedOf(step)),
      ),
    ).toMatchObject({ field: 'calldataOrigin' });
  });

  test('error: a second operation, or a step after it, is an intentMismatch', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    expect(
      mismatchOf(() => assertPlanMatchesIntent(planOf([step, step]), expectedOf(step))),
    ).toMatchObject({ field: 'steps' });
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([step, PLAN_STEPS.erc20Approval as Step]),
          expectedOf(step, {
            tokenPull: { token: PLAN_VAULT.asset, spender: VAULT_BUNDLES, amount: 100n },
          }),
        ),
      ),
    ).toMatchObject({ field: 'steps', stepIndex: 1 });
  });

  test('behavior: an approval of the pulled token to its spender passes; any other approval fails', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    const approval = PLAN_STEPS.erc20Approval as Step;
    const pull = { token: PLAN_VAULT.asset, spender: VAULT_BUNDLES, amount: 100n };
    expect(() =>
      assertPlanMatchesIntent(planOf([approval, step]), expectedOf(step, { tokenPull: pull })),
    ).not.toThrow();
    expect(
      mismatchOf(() => assertPlanMatchesIntent(planOf([approval, step]), expectedOf(step))),
    ).toMatchObject({ field: 'steps', stepIndex: 0 });
    for (const field of ['token', 'spender', 'account'] as const) {
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([withInputs(approval, { [field]: OTHER }), step]),
            expectedOf(step, { tokenPull: pull }),
          ),
        ),
      ).toMatchObject({ field: `inputs.${field}`, stepIndex: 0 });
    }
  });

  test('behavior: a Morpho authorization step passes only when the intent needs one', () => {
    const step = PLAN_STEPS.blueBorrow as Step;
    const authorization = PLAN_STEPS.morphoAuthorization as Step;
    expect(() =>
      assertPlanMatchesIntent(
        planOf([authorization, step]),
        expectedOf(step, { authorization: { authorized: BLUE_BUNDLES } }),
      ),
    ).not.toThrow();
    expect(
      mismatchOf(() => assertPlanMatchesIntent(planOf([authorization, step]), expectedOf(step))),
    ).toMatchObject({ field: 'steps', stepIndex: 0 });
  });

  test('error: a step of another kind before the operation is an intentMismatch', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(planOf([PLAN_STEPS.vaultV2Redeem as Step, step]), expectedOf(step)),
      ),
    ).toMatchObject({ field: 'steps', stepIndex: 0 });
  });

  test('behavior: a permit for the pulled token and spender passes; another spender fails', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    const withPermit = {
      ...step,
      action: { ...step.action, signatureRequestIds: { tokenPermit: PERMIT_REQUEST.id } },
    } as Step;
    const pull = { token: PLAN_VAULT.asset, spender: VAULT_BUNDLES, amount: 100n };
    expect(() =>
      assertPlanMatchesIntent(
        planOf([withPermit], { signatureRequests: [PERMIT_REQUEST] }),
        expectedOf(step, { tokenPull: pull }),
      ),
    ).not.toThrow();
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([withPermit], {
            signatureRequests: [
              { ...PERMIT_REQUEST, args: { ...PERMIT_REQUEST.args, spender: OTHER } },
            ],
          }),
          expectedOf(step, { tokenPull: pull }),
        ),
      ),
    ).toMatchObject({ field: `signatureRequests.${PERMIT_REQUEST.id}.spender` });
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([withPermit], { signatureRequests: [PERMIT_REQUEST] }),
          expectedOf(step),
        ),
      ),
    ).toMatchObject({ field: 'signatureRequestIds.tokenPermit' });
  });

  test('behavior: a Blue authorization signature sets the expected nonce; another authorized address fails', () => {
    const step = withInputs(PLAN_STEPS.blueBorrow as Step, { authorizationNonce: 7n });
    const signed = {
      ...step,
      action: {
        ...step.action,
        signatureRequestIds: { morphoAuthorization: MORPHO_AUTHORIZATION_REQUEST.id },
      },
    } as Step;
    const request = {
      ...MORPHO_AUTHORIZATION_REQUEST,
      args: { ...MORPHO_AUTHORIZATION_REQUEST.args, nonce: 7n },
    };
    const expected = expectedOf(PLAN_STEPS.blueBorrow as Step, {
      authorization: { authorized: BLUE_BUNDLES },
    });
    expect(() =>
      assertPlanMatchesIntent(planOf([signed], { signatureRequests: [request] }), expected),
    ).not.toThrow();
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([signed], {
            signatureRequests: [{ ...request, args: { ...request.args, nonce: 8n } }],
          }),
          expected,
        ),
      ),
    ).toMatchObject({ field: 'inputs.authorizationNonce' });
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([signed], {
            signatureRequests: [{ ...request, args: { ...request.args, authorized: OTHER } }],
          }),
          expected,
        ),
      ),
    ).toMatchObject({ field: `signatureRequests.${request.id}.authorized` });
  });

  test('behavior: an operation without a nonce field signs the authorization nonce only with its request', () => {
    const step = PLAN_STEPS.blueSupplyCollateralBorrow as Step;
    const { authorizationNonce: _, ...inputs } = step.action.inputs as unknown as Record<
      string,
      unknown
    >;
    const unsigned = { ...step, action: { ...step.action, inputs } } as unknown as Step;
    const expected = expectedOf(unsigned, { authorization: { authorized: BLUE_BUNDLES } });
    const signed = {
      ...unsigned,
      action: {
        ...unsigned.action,
        inputs: { ...inputs, authorizationNonce: 3n },
        signatureRequestIds: { morphoAuthorization: MORPHO_AUTHORIZATION_REQUEST.id },
      },
    } as unknown as Step;
    const request = {
      ...MORPHO_AUTHORIZATION_REQUEST,
      args: { ...MORPHO_AUTHORIZATION_REQUEST.args, nonce: 3n },
    };
    expect(() =>
      assertPlanMatchesIntent(planOf([signed], { signatureRequests: [request] }), expected),
    ).not.toThrow();
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([withInputs(unsigned, { authorizationNonce: 3n })]),
          expected,
        ),
      ),
    ).toMatchObject({ field: 'inputs.authorizationNonce' });
  });

  test('error: an unused or missing signature request is an intentMismatch', () => {
    const step = PLAN_STEPS.vaultV2Deposit as Step;
    expect(
      mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([step], { signatureRequests: [PERMIT_REQUEST] }),
          expectedOf(step),
        ),
      ),
    ).toMatchObject({ field: 'signatureRequests' });
    const dangling = {
      ...step,
      action: { ...step.action, signatureRequestIds: { tokenPermit: 'gone' } },
    } as Step;
    expect(
      mismatchOf(() => assertPlanMatchesIntent(planOf([dangling]), expectedOf(step))),
    ).toMatchObject({ field: 'signatureRequestIds.tokenPermit', stepIndex: 0 });
  });

  test('error: a nested input such as market params is compared field by field', () => {
    const step = PLAN_STEPS.blueSupply as Step;
    const { marketParams } = step.action.inputs as {
      readonly marketParams: Record<string, unknown>;
    };
    const wrong = withInputs(step, { marketParams: { ...marketParams, oracle: OTHER } });
    expect(
      mismatchOf(() => assertPlanMatchesIntent(planOf([wrong]), expectedOf(step))),
    ).toMatchObject({ field: 'inputs.marketParams.oracle' });
  });

  describe('leverage plans', () => {
    const lever = PLAN_STEPS.blueLever as Step;
    const { bundle, marketParams } = PLAN_STEPS.blueLever.action.inputs;
    const grant = PLAN_STEPS.zeroExLeverageAuthorization as Step;
    const revoke = PLAN_STEPS.zeroExLeverageRevocation as Step;
    const SHIPPED_BUNDLE = getChainAddress(mainnet.id, 'bundles.zeroExLeverageBundlesV1');
    const approvalOf = (token: Address) =>
      withInputs(PLAN_STEPS.erc20Approval as Step, { token, spender: bundle });
    const leverage = {
      bundle,
      tokenPulls: [
        { token: marketParams.collateralToken, amount: 100n },
        { token: marketParams.loanToken, amount: 5n },
      ],
      authorization: true,
    };
    const expected = expectedOf(lever, { leverage });

    test.each(['blueLever', 'blueDelever', 'blueClose'] as const)(
      'default: a %s plan granting the shipped bundle matches with or without a revocation after its operation',
      (type) => {
        const step = withInputs(PLAN_STEPS[type] as Step, { bundle: SHIPPED_BUNDLE });
        const intent = expectedOf(step, {
          leverage: { bundle: SHIPPED_BUNDLE, tokenPulls: [], authorization: true },
        });
        const shippedGrant = withInputs(grant, { bundle: SHIPPED_BUNDLE });
        const shippedRevoke = withInputs(revoke, { bundle: SHIPPED_BUNDLE });
        expect(() => assertPlanMatchesIntent(planOf([shippedGrant, step]), intent)).not.toThrow();
        expect(() =>
          assertPlanMatchesIntent(planOf([shippedGrant, step, shippedRevoke]), intent),
        ).not.toThrow();
      },
    );

    test.each(['blueLever', 'blueDelever', 'blueClose'] as const)(
      'default: a %s plan granting an integrator-registered bundle matches only with its revocation',
      (type) => {
        const step = PLAN_STEPS[type] as Step;
        const intent = expectedOf(step, {
          leverage: { bundle, tokenPulls: [], authorization: true },
        });
        expect(() => assertPlanMatchesIntent(planOf([grant, step, revoke]), intent)).not.toThrow();
        expect(
          mismatchOf(() => assertPlanMatchesIntent(planOf([grant, step]), intent)),
        ).toMatchObject({
          reason: 'intentMismatch',
          field: 'steps',
        });
      },
    );

    test('behavior: an approval of each pulled token to the bundle passes', () => {
      expect(() =>
        assertPlanMatchesIntent(
          planOf([
            approvalOf(marketParams.collateralToken),
            approvalOf(marketParams.loanToken),
            grant,
            lever,
            revoke,
          ]),
          expected,
        ),
      ).not.toThrow();
    });

    test('error: an approval of a token the leverage does not pull, or to another spender, fails', () => {
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(planOf([approvalOf(OTHER), grant, lever, revoke]), expected),
        ),
      ).toMatchObject({ reason: 'intentMismatch', field: 'inputs.token', stepIndex: 0 });
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([
              withInputs(approvalOf(marketParams.collateralToken), { spender: OTHER }),
              grant,
              lever,
              revoke,
            ]),
            expected,
          ),
        ),
      ).toMatchObject({ field: 'inputs.spender', stepIndex: 0 });
    });

    test('behavior: a lever needing no bundle authorization matches without grant and revocation', () => {
      expect(() =>
        assertPlanMatchesIntent(
          planOf([lever]),
          expectedOf(lever, { leverage: { ...leverage, authorization: false } }),
        ),
      ).not.toThrow();
    });

    test('error: a bundle grant the intent does not need is an intentMismatch', () => {
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([grant, lever]),
            expectedOf(lever, { leverage: { ...leverage, authorization: false } }),
          ),
        ),
      ).toMatchObject({ field: 'steps', stepIndex: 0 });
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(planOf([grant, PLAN_STEPS.blueSupply as Step]), {
            ...expectedOf(PLAN_STEPS.blueSupply as Step),
          }),
        ),
      ).toMatchObject({ field: 'steps', stepIndex: 0 });
    });

    test('error: a revocation without a grant, or any other step after the operation, is an intentMismatch', () => {
      expect(
        mismatchOf(() => assertPlanMatchesIntent(planOf([grant, lever, revoke, revoke]), expected)),
      ).toMatchObject({ field: 'steps', stepIndex: 3 });
      expect(
        mismatchOf(() => assertPlanMatchesIntent(planOf([grant, lever, grant]), expected)),
      ).toMatchObject({ field: 'steps', stepIndex: 2 });
      expect(
        mismatchOf(() => assertPlanMatchesIntent(planOf([lever, revoke]), expected)),
      ).toMatchObject({ field: 'steps', stepIndex: 1 });
    });

    test.each([
      ['grant', 'bundle', 0],
      ['grant', 'account', 0],
      ['revocation', 'bundle', 2],
      ['revocation', 'account', 2],
    ] as const)('error: a %s with another %s is an intentMismatch', (which, field, stepIndex) => {
      const steps =
        which === 'grant'
          ? [withInputs(grant, { [field]: OTHER }), lever, revoke]
          : [grant, lever, withInputs(revoke, { [field]: OTHER })];
      expect(mismatchOf(() => assertPlanMatchesIntent(planOf(steps), expected))).toMatchObject({
        reason: 'intentMismatch',
        field: `inputs.${field}`,
        stepIndex,
      });
    });

    test.each(changedInputs(lever))(
      'error: a lever signing another %s is an intentMismatch',
      (field, value) => {
        expect(
          mismatchOf(() =>
            assertPlanMatchesIntent(
              planOf([grant, withInputs(lever, { [field]: value }), revoke]),
              expected,
            ),
          ),
        ).toMatchObject({ reason: 'intentMismatch', field: `inputs.${field}`, stepIndex: 1 });
      },
    );
  });

  describe('Midnight plans', () => {
    const MIDNIGHT = getChainAddress(base.id, 'midnight');
    const MIDNIGHT_BUNDLES = getChainAddress(base.id, 'midnightBundlesV2');
    const grant = PLAN_STEPS.midnightAuthorization as Step;
    const batch = PLAN_STEPS.midnightSupplyCollateralBatch as Step;
    const tokens = [OTHER, PLAN_ACCOUNT] as const;
    const approvalOf = (token: Address, spender: Address = MIDNIGHT) =>
      withInputs(PLAN_STEPS.erc20Approval as Step, { token, spender, chainId: base.id });
    const batchExpected = expectedOf(batch, {
      midnight: { tokenPulls: tokens.map((token) => ({ token, spender: MIDNIGHT, amount: 10n })) },
    });

    test('requires the allocator approval sequence and the intended root', () => {
      const enable = PLAN_STEPS.vaultV2MidnightEnable as Step;
      const approve = PLAN_STEPS.vaultV2MidnightApprove as Step;
      const post = PLAN_STEPS.vaultV2MidnightPost as Step;
      const expected = expectedOf(post, {
        action: {
          type: 'vaultV2MidnightPost',
          inputs: PLAN_STEPS.vaultV2MidnightApprove.action.inputs,
        },
        publication: { items: [], isSubRatifier: false },
      });
      assertPlanMatchesIntent(planOf([enable, approve, post]), expected);
      for (const steps of [
        [approve, post],
        [approve, enable, post],
        [enable, withInputs(approve, { root: '0x42' }), post],
      ]) {
        mismatchOf(() => assertPlanMatchesIntent(planOf(steps), expected));
      }
    });

    test('behavior: the matcher covers the 26 Midnight, BlueFallbackRolling, Blue full-move, in-kind and force-withdraw exit intents whose limits come from the rebuilt action', () => {
      expect(ACTION_INTENTS).toHaveLength(26);
    });

    test.each(ACTION_INTENTS)('default: a %s plan holding the intent terms matches', (type) => {
      const step = PLAN_STEPS[type] as Step;
      expect(() =>
        assertPlanMatchesIntent(planOf([step]), expectedOf(step, { midnight: { tokenPulls: [] } })),
      ).not.toThrow();
    });

    test.each(
      ACTION_INTENTS.flatMap((type) =>
        changedInputs(PLAN_STEPS[type] as Step).map(
          ([field, value]) => [type, field, value] as const,
        ),
      ),
    )('error: a %s plan signing another %s is an intentMismatch', (type, field, value) => {
      const step = PLAN_STEPS[type] as Step;
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([withInputs(step, { [field]: value })]),
            expectedOf(step, { midnight: { tokenPulls: [] } }),
          ),
        ),
      ).toMatchObject({ reason: 'intentMismatch', field: `inputs.${field}`, stepIndex: 0 });
    });

    test.each(
      ACTION_INTENTS.filter((type) => 'takeableOffers' in (PLAN_STEPS[type] as Step).action.inputs),
    )('error: a %s plan taking a changed offer is an intentMismatch', (type) => {
      const step = PLAN_STEPS[type] as Step;
      const [first, ...rest] = (
        step.action.inputs as unknown as { readonly takeableOffers: readonly { units: bigint }[] }
      ).takeableOffers;
      assert(first);
      const error = mismatchOf(() =>
        assertPlanMatchesIntent(
          planOf([
            withInputs(step, { takeableOffers: [{ ...first, units: first.units + 1n }, ...rest] }),
          ]),
          expectedOf(step, { midnight: { tokenPulls: [] } }),
        ),
      );
      expect(error).toMatchObject({ reason: 'intentMismatch', stepIndex: 0 });
      expect(error.field).toMatch(/^inputs\.takeableOffers/);
    });

    test('behavior: an approval of each pulled collateral token to its spender passes', () => {
      expect(() =>
        assertPlanMatchesIntent(
          planOf([approvalOf(tokens[0]), approvalOf(tokens[1]), batch]),
          batchExpected,
        ),
      ).not.toThrow();
    });

    test('error: an approval of another token or to another spender is an intentMismatch', () => {
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(planOf([approvalOf(VAULT_BUNDLES), batch]), batchExpected),
        ),
      ).toMatchObject({ field: 'inputs.token', stepIndex: 0 });
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([approvalOf(tokens[0], MIDNIGHT_BUNDLES), batch]),
            batchExpected,
          ),
        ),
      ).toMatchObject({ field: 'inputs.spender', stepIndex: 0 });
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([approvalOf(tokens[0]), PLAN_STEPS.midnightWithdrawCollateral as Step]),
            expectedOf(PLAN_STEPS.midnightWithdrawCollateral as Step, {
              midnight: { tokenPulls: [] },
            }),
          ),
        ),
      ).toMatchObject({ field: 'steps', stepIndex: 0 });
    });

    test('behavior: a Midnight authorization passes only when the intent needs one, for the plan account', () => {
      const repay = PLAN_STEPS.midnightRepayWithdrawCollateral as Step;
      const needed = expectedOf(repay, {
        midnight: { tokenPulls: [], authorized: MIDNIGHT_BUNDLES },
      });
      expect(() => assertPlanMatchesIntent(planOf([grant, repay]), needed)).not.toThrow();
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([grant, repay]),
            expectedOf(repay, { midnight: { tokenPulls: [] } }),
          ),
        ),
      ).toMatchObject({ field: 'steps', stepIndex: 0 });
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(planOf([withInputs(grant, { account: OTHER }), repay]), needed),
        ),
      ).toMatchObject({ field: 'inputs.account', stepIndex: 0 });
    });

    test('error: a step after the Midnight operation is an intentMismatch', () => {
      const step = PLAN_STEPS.midnightCancelOffers as Step;
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([step, grant]),
            expectedOf(step, { midnight: { tokenPulls: [] } }),
          ),
        ),
      ).toMatchObject({ field: 'steps', stepIndex: 1 });
    });
  });

  describe('BlueFallbackRolling plans', () => {
    const setConfig = PLAN_STEPS.midnightBlueFallbackRollingSetConfig as Step;
    const grants = [
      PLAN_STEPS.midnightBlueFallbackRollingAuthorization as Step,
      PLAN_STEPS.midnightBlueFallbackRollingMorphoAuthorization as Step,
    ];
    const enabling = expectedOf(setConfig, {
      rolling: { authorized: getChainAddress(base.id, 'blueFallbackRolling') },
    });

    test('default: an enabling setConfig after both BlueFallbackRolling authorizations matches', () => {
      expect(() => assertPlanMatchesIntent(planOf([...grants, setConfig]), enabling)).not.toThrow();
    });

    test.each(grants.map((grant) => [grant.action.type, grant] as const))(
      'error: a %s step before a setConfig that needs no authorization is an intentMismatch',
      (_, grant) => {
        expect(
          mismatchOf(() =>
            assertPlanMatchesIntent(planOf([grant, setConfig]), expectedOf(setConfig)),
          ),
        ).toMatchObject({ reason: 'intentMismatch', field: 'steps', stepIndex: 0 });
      },
    );

    test.each(grants.map((grant) => [grant.action.type, grant] as const))(
      'error: a %s step for another account is an intentMismatch',
      (_, grant) => {
        expect(
          mismatchOf(() =>
            assertPlanMatchesIntent(
              planOf([withInputs(grant, { account: OTHER }), setConfig]),
              enabling,
            ),
          ),
        ).toMatchObject({ reason: 'intentMismatch', field: 'inputs.account', stepIndex: 0 });
      },
    );

    test('error: a BlueFallbackRolling authorization for another chain is an intentMismatch', () => {
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(
            planOf([withInputs(grants[0] as Step, { chainId: mainnet.id }), setConfig], {
              chainId: base.id,
            }),
            enabling,
          ),
        ),
      ).toMatchObject({ reason: 'intentMismatch', field: 'inputs.chainId', stepIndex: 0 });
    });

    test('error: a BlueFallbackRolling authorization before a roll is an intentMismatch', () => {
      const roll = PLAN_STEPS.midnightBlueFallbackRollingRoll as Step;
      expect(
        mismatchOf(() =>
          assertPlanMatchesIntent(planOf([grants[0] as Step, roll]), expectedOf(roll)),
        ),
      ).toMatchObject({ reason: 'intentMismatch', field: 'steps', stepIndex: 0 });
    });
  });
});

describe('assertPublicationPayload', () => {
  const [taken] = (
    PLAN_STEPS.midnightTakeLend.action.inputs as unknown as {
      readonly takeableOffers: readonly { readonly offer: Payload.Item['offer'] }[];
    }
  ).takeableOffers;
  assert(taken);
  // A maturity at 15:00 UTC, as the payload decoder requires.
  const MATURITY = 2_000_041_200n;
  const MIXED_CASE_GROUP = `0xAB${'cd'.repeat(31)}` as const;
  const itemsWith = (group: `0x${string}`): readonly Payload.Item[] => [
    {
      offer: {
        ...taken.offer,
        group,
        expiry: MATURITY,
        market: { ...taken.offer.market, maturity: MATURITY },
      },
      ratifierData: '0xAbCd',
    },
  ];
  const planWith = async (items: readonly Payload.Item[]) => {
    const step = PLAN_STEPS.midnightMakeLend as Step;
    return planOf([
      {
        ...step,
        action: {
          ...step.action,
          inputs: { ...step.action.inputs, payload: await Payload.encode(items) },
        },
      } as Step,
    ]);
  };
  const expectedWith = (items: readonly Payload.Item[]) =>
    ({
      action: PLAN_STEPS.midnightMakeLend.action,
      publication: { items },
    }) as unknown as TransactionPlanIntentResolution;

  test('default: a payload holding the intent items matches whatever the casing of their hex fields', async () => {
    const items = itemsWith(MIXED_CASE_GROUP);
    await expect(
      assertPublicationPayload(await planWith(items), expectedWith(items)),
    ).resolves.toBeUndefined();
  });

  test('error: a payload with another offer group is an intentMismatch at that group', async () => {
    const plan = await planWith(itemsWith(`0x${'ef'.repeat(32)}`));
    await expect(
      assertPublicationPayload(plan, expectedWith(itemsWith(MIXED_CASE_GROUP))),
    ).rejects.toMatchObject({
      reason: 'intentMismatch',
      field: 'inputs.payload[0].offer.group',
    });
  });
});
