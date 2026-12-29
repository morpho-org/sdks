import { parseAbi } from 'viem';

// Local fragment of the bundle ABI: morpho-test cannot depend on `@morpho-org/morpho-sdk`, which dev-depends on morpho-test.
export const midnightAdapterBundlesV1SellAbi = parseAbi([
  'struct CollateralParams { address token; uint256 lltv; uint256 liquidationCursor; address oracle; }',
  'struct Market { uint256 chainId; address midnight; address loanToken; CollateralParams[] collateralParams; uint256 maturity; uint256 rcfThreshold; address enterGate; address liquidatorGate; }',
  'struct Offer { Market market; bool buy; address maker; uint256 start; uint256 expiry; uint256 tick; bytes32 group; address callback; bytes callbackData; address receiverIfMakerIsSeller; address ratifier; bool reduceOnly; uint128 maxUnits; uint128 maxAssets; uint256 continuousFeeCap; }',
  'struct OfferFill { Offer offer; bytes ratifierData; uint256 units; }',
  'function midnightAdapterBundlesV1SellWithUnitsTarget(address adapter, Market market, uint256 targetUnits, uint256 maxUnfilledUnits, uint256 minSellerPrice, OfferFill[] offerFills, uint256 deadline)',
  'error Unauthorized()',
]);
