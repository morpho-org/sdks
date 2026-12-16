import { describe, expect, test } from 'vitest';

import { ACTIONS_API_VERSION, actionsRequestHeaders, readActionsDeprecation } from './index.js';
import { version } from './version.js';

const notice = {
  version: '2026-12-16',
  replacement: '2027-02-01',
  sunset_at: '2027-03-15T00:00:00Z',
  min_verifier: { ts: '2.0.0', go: 'v2.0.0' },
};

describe('ACTIONS_API_VERSION', () => {
  test('default', () => {
    expect(ACTIONS_API_VERSION).toBe('2026-12-16');
  });
});

describe('actionsRequestHeaders', () => {
  test('default', () => {
    expect(actionsRequestHeaders()).toEqual({
      'Morpho-Actions-Version': ACTIONS_API_VERSION,
      'Morpho-Calldata-Verifier': `ts/${version}`,
    });
  });

  test('behavior: passes directly as fetch headers', () => {
    const init: RequestInit = { headers: actionsRequestHeaders() };
    expect(new Headers(init.headers).get('morpho-actions-version')).toBe(ACTIONS_API_VERSION);
  });

  test('behavior: returns a fresh object on each call', () => {
    expect(actionsRequestHeaders()).not.toBe(actionsRequestHeaders());
  });
});

describe('readActionsDeprecation', () => {
  test('default', () => {
    expect(readActionsDeprecation({ data: {}, deprecation: notice })).toEqual(notice);
  });

  test('behavior: drops fields outside the notice', () => {
    expect(
      readActionsDeprecation({
        data: {},
        deprecation: { ...notice, extra: true, min_verifier: { ...notice.min_verifier, rs: '1' } },
      }),
    ).toEqual(notice);
  });

  test.each([undefined, null, 'body', [], {}, { data: {} }, { data: {}, deprecation: null }])(
    'behavior: returns null without a notice in %j',
    (body) => {
      expect(readActionsDeprecation(body)).toBeNull();
    },
  );

  test.each([
    { ...notice, version: undefined },
    { ...notice, replacement: 20270201 },
    { ...notice, sunset_at: null },
    { ...notice, min_verifier: undefined },
    { ...notice, min_verifier: { ts: '2.0.0' } },
    { ...notice, min_verifier: { ts: 2, go: 'v2.0.0' } },
    [notice],
  ])('behavior: returns null for a malformed notice %j', (deprecation) => {
    expect(readActionsDeprecation({ data: {}, deprecation })).toBeNull();
  });
});
