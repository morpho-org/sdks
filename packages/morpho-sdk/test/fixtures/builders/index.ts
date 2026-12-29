import type { BuilderFixture } from './types.js';

import { blueFixtures } from './blue.js';
import { leverageFixtures } from './leverage.js';
import { midnightFixtures } from './midnight.js';
import { midnightAdapterFixtures } from './midnightAdapter.js';
import { requirementFixtures } from './requirements.js';
import { vaultFixtures } from './vaults.js';

export type { BuilderFixture } from './types.js';

/** Fixtures covering every builder the package exports, one per operation. */
export const builderFixtures: readonly BuilderFixture[] = [
  ...blueFixtures,
  ...leverageFixtures,
  ...vaultFixtures,
  ...midnightFixtures,
  ...requirementFixtures,
  ...midnightAdapterFixtures,
];
