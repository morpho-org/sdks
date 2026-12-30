/**
 * Returns the Morpho eRPC fork URL for a chain when an eRPC secret is available.
 *
 * The returned URL embeds the secret, so never log it. When `secret` is absent or empty, this
 * returns `undefined`; `createViemTest` then falls back to the chain's public RPC URL.
 * Set `MORPHO_TEST_CI_RPC=1` to use Morpho's best-effort CI pool instead of production.
 *
 * @param chainId - Chain to fork.
 * @param secret - Morpho eRPC secret.
 * @param env - Environment for host selection. Defaults to the process environment when available.
 * @returns The authenticated fork URL, or `undefined` when no secret is set.
 * @example
 * ```ts
 * import { getErpcForkUrl } from "@morpho-org/test";
 * import { mainnet } from "viem/chains";
 *
 * getErpcForkUrl(mainnet.id, "key"); // "https://rpc.morpho.dev/cache/evm/1?secret=key"
 * getErpcForkUrl(mainnet.id, undefined); // undefined
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- Preserve the public two-argument API when injecting the environment.
export const getErpcForkUrl = (
  chainId: number,
  secret: string | undefined,
  env: Readonly<Record<string, string | undefined>> = typeof process === 'undefined'
    ? {}
    : process.env,
) => {
  if (secret == null || secret === '') {
    return undefined;
  }

  const host = env.MORPHO_TEST_CI_RPC === '1' ? 'ci-rpc.morpho.dev' : 'rpc.morpho.dev';
  return `https://${host}/cache/evm/${chainId}?secret=${encodeURIComponent(secret)}`;
};
