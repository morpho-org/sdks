/**
 * Routing counter of this `@morpho-org/morpho-sdk` version: an integer that rises by one each time
 * a change to the package alters, for an action that already existed, the contract or function it
 * calls or signs for, its calls and signatures or their order, or the address of a contract it
 * names, or removes the action or that address. A release that carries several such changes raises
 * it by as many. It equals the `routing` field of the package manifest and never goes down. It says
 * nothing of argument values such as amounts and limits, nor of the TypeScript surface, which the
 * version describes. Its type is `number` in every release, so a raise never retypes the export.
 *
 * Compare it before and after an upgrade. A different counter means the routing changed, and the
 * changelog entries that start with `Routing` say how. An equal counter means that no change was
 * found in the stored examples of each action, not that there is none, and only when:
 *
 * - both installs resolve the `@morpho-org` dependency versions their release was built with, the
 *   lowest its manifest accepts. Contract addresses come from `@morpho-org/morpho-ts`, accepted in
 *   a caret range: a newer `morpho-ts` under the same `morpho-sdk` can move a contract without
 *   moving the counter, so compare the resolved `morpho-ts` version too;
 * - both versions come from one release channel, stable or `next`. Each channel counts its own
 *   changes, so a stable version and a prerelease can carry the same counter for different routes.
 *
 * @example
 * ```ts
 * import { routing, version } from "@morpho-org/morpho-sdk";
 *
 * console.log(`morpho-sdk ${version}, routing ${routing}`);
 * ```
 */
export const routing: number = 1;
