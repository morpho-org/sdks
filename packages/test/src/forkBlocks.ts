/** Shared mainnet fork block for integration tests. */
export const MAINNET_FORK_BLOCK = 26_140_000n;

/** Shared Base fork block for integration tests. */
export const BASE_FORK_BLOCK = 53_550_000n;

/** Historical Base fork block for integration tests. */
export const BASE_HISTORICAL_FORK_BLOCK = 53_249_570n;

/** Shared Optimism fork block for integration tests. */
export const OPTIMISM_FORK_BLOCK = 158_700_000n;

/** Shared Tempo fork block for integration tests. */
export const TEMPO_FORK_BLOCK = 46_605_340n;

/**
 * Mainnet fork block of every leverage fork test: the block all the Ethereum 0x quotes they replay were recorded at,
 * after ZeroExLeverageBundlesV1 was deployed (block 26,591,599).
 */
export const MAINNET_LEVERAGE_FORK_BLOCK = 26_599_234n;

/**
 * Base fork block of every leverage fork test: the highest block of the Base 0x quotes they replay, recorded over
 * blocks 68,542,784 to 68,542,803, after ZeroExLeverageBundlesV1 was deployed (block 68,084,792).
 */
export const BASE_LEVERAGE_FORK_BLOCK = 68_542_803n;
