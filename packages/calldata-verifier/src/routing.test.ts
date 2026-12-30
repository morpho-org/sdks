import { routing as sdkRouting } from '@morpho-org/morpho-sdk';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import { routing } from './index.js';

test('publishes the SDK routing counter tested with this verifier', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { routing: unknown };
  expect(routing).toBe(sdkRouting);
  expect(manifest.routing).toBe(routing);
});
