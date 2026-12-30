import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import { routing } from './index.js';

test('root exports the routing counter of the package manifest', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { routing: unknown };
  expect(routing).toBe(manifest.routing);
  expect(Number.isSafeInteger(routing) && routing >= 1).toBe(true);
});
