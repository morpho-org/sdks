import { describe, expect, test } from 'vitest';

import {
  CalldataRecipientError,
  CalldataTargetError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
import {
  ACTIONS_WITHOUT_RULE,
  corpusActions,
  corpusCases,
  corpusSignatureVectors,
  SIGNATURE_NOW,
} from './test/calldataCorpus.js';
import { signedAction } from './test/signedAction.js';

const other = '0x0000000000000000000000000000000000000001';

describe('SDK calldata corpus', () => {
  test('every stored action has a request or is listed as having no rule', () => {
    const covered = corpusCases.map(({ calls }) => calls[0]?.kind ?? '');
    expect([...new Set([...covered, ...ACTIONS_WITHOUT_RULE])].toSorted()).toEqual(corpusActions);
  });

  test.each(corpusCases.filter(({ callRefusal }) => callRefusal === undefined))(
    'accepts the stored calls of $name and rejects another target',
    ({ intent, calls }) => {
      expect(verifyCalldata(intent, calls).map(({ call }) => call)).toEqual(calls);
      const retargeted = calls.with(-1, { ...calls.at(-1)!, to: other });
      expect(() => verifyCalldata(intent, retargeted)).toThrow(CalldataTargetError);
    },
  );

  test.each(corpusCases.filter(({ callRefusal }) => callRefusal !== undefined))(
    'refuses the stored calls of $name',
    ({ intent, calls, callRefusal }) => {
      expect(() => verifyCalldata(intent, calls)).toThrow(expect.objectContaining(callRefusal));
    },
  );
});

type SignatureVector = (typeof corpusSignatureVectors)[number];
const respond = ({ intent, response }: Pick<SignatureVector, 'intent' | 'response'>) =>
  verifyActionResponse(
    signedAction(response, { intent, path: '/v0/actions/test', now: SIGNATURE_NOW }),
  );

describe('SDK typed data corpus', () => {
  test.each(corpusSignatureVectors.filter(({ error }) => error === undefined))(
    'accepts the stored typed data of $name and rejects another spender',
    ({ intent, response }) => {
      const { signatures } = response;
      const result = respond({ intent, response });
      const checked = 'signatures' in result ? result.signatures : [];
      expect(
        checked.map(({ id, kind, typedData }) => ({
          id,
          kind,
          typed_data: JSON.parse(
            JSON.stringify(typedData, (_key, value: unknown) =>
              typeof value === 'bigint' ? value.toString() : value,
            ),
          ) as unknown,
        })),
      ).toEqual(signatures);

      signatures.forEach((signature, index) => {
        const { typed_data: typedData } = signature;
        const field = typedData.primaryType === 'Permit' ? 'spender' : 'authorized';
        const message = { ...typedData.message, [field]: other };
        const tampered = { ...signature, typed_data: { ...typedData, message } };
        expect(() =>
          respond({
            intent,
            response: { ...response, signatures: signatures.with(index, tampered) },
          }),
        ).toThrow(CalldataRecipientError);
      });
    },
  );

  test.each(corpusSignatureVectors.filter(({ error }) => error !== undefined))(
    'refuses the stored typed data of $name',
    ({ error, ...vector }) => {
      expect(() => respond(vector)).toThrow(
        expect.objectContaining({ name: error?.type, field: error?.field }),
      );
    },
  );
});
