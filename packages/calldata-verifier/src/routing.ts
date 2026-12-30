/**
 * Routing counter of the morpho-sdk release tested with this verifier.
 * The value stays fixed when you upgrade the SDK separately. Compare releases
 * from the same channel with their build dependencies. If the counters differ,
 * review the SDK changelog for changes to the actions you use. Equal counters
 * do not guarantee support for new actions.
 *
 * @example
 * ```ts
 * import { routing as verifierRouting } from '@morpho-org/calldata-verifier';
 *
 * console.log('Verifier tested against SDK routing', verifierRouting);
 * ```
 */
export const routing: number = 1;
