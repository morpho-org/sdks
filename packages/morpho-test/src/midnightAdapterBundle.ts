/**
 * Shared MidnightAdapterBundlesV1 fork fixtures: the pinned bytecode, its fork deploy, its registry registration and
 * its Vault V2 allocator role. Unaudited: the MidnightAdapterBundlesV1 contract has not been audited.
 */
export {
  etchMidnightAdapterBundle,
  MIDNIGHT_ADAPTER_BUNDLES_V1_COMMIT,
  MidnightAdapterBundleDeployError,
  midnightAdapterBundlesV1Bytecode,
  registerMidnightAdapterBundlesV1,
  setMidnightAdapterBundleAllocator,
} from "./e2e/midnightAdapterBundle.js";
