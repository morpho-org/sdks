import { describe, expect, test } from 'vitest';

import { loadWithAmbientInputs } from './ambientInputs.js';

describe.sequential('loadWithAmbientInputs', () => {
  test('behavior: values read while a module loads differ between two loads', async () => {
    const load = () => import('../fixtures/ambientReadsAtLoad.js');
    const { result: early } = await loadWithAmbientInputs({ clock: 1n, seed: 1 }, load);
    const { result: late } = await loadWithAmbientInputs({ clock: 2n, seed: 2 }, load);

    expect([early.loadedAt, late.loadedAt]).toEqual([1_000, 2_000]);
    expect(late.salt).not.toBe(early.salt);
  });
});
