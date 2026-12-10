import { beforeAll } from 'vitest';

// Every caught limit violation or unavailable check must carry its structured fields.
beforeAll(async () => {
  const { installStructuredLimitViolationCheck } =
    await import('../src/test-helpers/structured-limit-violation.js');
  installStructuredLimitViolationCheck();
});
