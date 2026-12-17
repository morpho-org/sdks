import type { ChainAddresses } from '@morpho-org/morpho-ts';

import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { blueFallbackRollingAbi, midnightAbi } from '@morpho-org/midnight-sdk';
import { marketParamsAbi } from '@morpho-org/morpho-ts/abis';
import { type Address, encodeAbiParameters, keccak256, maxUint256 } from 'viem';

import type {
  CalldataCall,
  DecodedCalldataCall,
  MidnightRollingIntent,
  MidnightRollToBlueIntent,
} from './types.js';

import {
  checked,
  decode,
  requireAccount,
  requireAmount,
  requireTarget,
  sameAddress,
  sameHex,
  uint,
} from './checks.js';
import {
  CalldataAmountError,
  CalldataCallError,
  CalldataChainError,
  CalldataTargetError,
} from './errors.js';
import { requireMarket } from './midnight.js';

type Context = {
  readonly calls: readonly CalldataCall[];
  readonly chain: ChainAddresses;
};

type SetBlueFallbackRollingIntent = Extract<
  MidnightRollingIntent,
  { action: 'midnight.set_blue_fallback_rolling' }
>;
type RollIntent = Extract<MidnightRollingIntent, { action: 'midnight.roll' }>;

type Config = {
  readonly start: bigint;
  readonly end: bigint;
  readonly incentive_at_start: bigint;
  readonly incentive_at_end: bigint;
  readonly min_rollable_assets: bigint;
};

const WAD = 10n ** 18n;

function noValue(call: CalldataCall) {
  requireAmount(uint(call.value, { field: 'value', call }), {
    expected: 0n,
    call,
    field: 'value',
  });
}

function getRollingAddress({ calls, chain }: Context) {
  const rolling = chain.blueFallbackRolling;
  if (rolling == null) {
    throw new CalldataChainError('blueFallbackRolling', calls[0]?.id);
  }
  return rolling;
}

/** Optional Midnight then Morpho Blue authorizations of BlueFallbackRolling, each at most once and in that order. */
function checkAuthorizations(
  calls: readonly CalldataCall[],
  {
    intent,
    chain,
    rolling,
  }: { intent: SetBlueFallbackRollingIntent; chain: ChainAddresses; rolling: Address },
) {
  let stage: 'none' | 'midnight' | 'blue' = 'none';
  return calls.map((call) => {
    noValue(call);
    if (sameAddress(call.to, chain.midnight)) {
      const decoded = decode(call, { abi: midnightAbi });
      if (stage !== 'none' || decoded.functionName !== 'setIsAuthorized' || !decoded.args[1]) {
        throw new CalldataCallError('authorization', call.id);
      }
      const [authorized, , owner] = decoded.args;
      if (!sameAddress(authorized, rolling)) {
        throw new CalldataTargetError('authorization.spender', call.id);
      }
      requireAccount(owner, { expected: intent.account, call, field: 'on_behalf' });
      stage = 'midnight';
      return checked(call, decoded);
    }
    if (sameAddress(call.to, chain.blue)) {
      const decoded = decode(call, { abi: blueAbi });
      if (stage === 'blue' || decoded.functionName !== 'setAuthorization' || !decoded.args[1]) {
        throw new CalldataCallError('authorization', call.id);
      }
      if (!sameAddress(decoded.args[0], rolling)) {
        throw new CalldataTargetError('authorization.spender', call.id);
      }
      stage = 'blue';
      return checked(call, decoded);
    }
    throw new CalldataTargetError('to', call.id);
  });
}

/**
 * Requires every encoded configuration value to equal the request's trusted `config`. BlueFallbackRolling identifies
 * a configuration by the hash of these values, so the match pins the exact configuration registered, removed or rolled.
 */
function requireTrustedConfig(
  encoded: Config,
  { intent, call }: { intent: MidnightRollingIntent; call: CalldataCall },
) {
  const trusted: Partial<Record<keyof Config, string>> =
    intent.config != null && typeof intent.config === 'object' ? intent.config : {};
  for (const key of Object.keys(encoded) as (keyof Config)[]) {
    const field = `config.${key}`;
    requireAmount(encoded[key], {
      expected: uint(trusted[key] ?? '', { field, call }),
      call,
      field,
    });
  }
}

/** Mirrors `setConfig`'s own reverts: `start < end` and `incentiveAtStart <= incentiveAtEnd <= WAD`. */
function requireContractBounds(config: Config, call: CalldataCall) {
  if (config.end <= config.start) {
    throw new CalldataAmountError('config.end', call.id);
  }
  if (config.incentive_at_start > config.incentive_at_end) {
    throw new CalldataAmountError('config.incentive_at_start', call.id);
  }
  if (config.incentive_at_end > WAD) {
    throw new CalldataAmountError('config.incentive_at_end', call.id);
  }
}

function checkSetConfig(
  call: CalldataCall,
  { intent, rolling }: { intent: SetBlueFallbackRollingIntent; rolling: Address },
) {
  requireTarget(call, rolling);
  noValue(call);
  const decoded = decode(call, { abi: blueFallbackRollingAbi });
  if (decoded.functionName !== 'setConfig') {
    throw new CalldataCallError('function', call.id);
  }
  const [
    user,
    midnightId,
    blueId,
    start,
    end,
    incentiveAtStart,
    incentiveAtEnd,
    minRollableAssets,
    enabled,
  ] = decoded.args;
  requireAccount(user, { expected: intent.account, call, field: 'user' });
  if (!sameHex(midnightId, intent.market)) {
    throw new CalldataTargetError('market', call.id);
  }
  if (!sameHex(blueId, intent.blue_market)) {
    throw new CalldataTargetError('blue_market', call.id);
  }
  if (enabled !== intent.enabled) {
    throw new CalldataCallError('enabled', call.id);
  }
  const config: Config = {
    start,
    end,
    incentive_at_start: incentiveAtStart,
    incentive_at_end: incentiveAtEnd,
    min_rollable_assets: minRollableAssets,
  };
  requireTrustedConfig(config, { intent, call });
  requireContractBounds(config, call);
  return checked(call, decoded);
}

function setBlueFallbackRolling(
  intent: SetBlueFallbackRollingIntent,
  { calls, chain }: Context,
): readonly DecodedCalldataCall[] {
  const rolling = getRollingAddress({ calls, chain });
  if (typeof intent.enabled !== 'boolean') {
    throw new CalldataCallError('enabled', calls[0]?.id);
  }
  const setConfigCall = calls.at(-1);
  // Only enabling may carry authorizations; disabling leaves them untouched.
  if (setConfigCall == null || calls.length > (intent.enabled ? 3 : 1)) {
    throw new CalldataCallError('calls', calls[0]?.id);
  }
  const prerequisites = checkAuthorizations(calls.slice(0, -1), { intent, chain, rolling });
  return [...prerequisites, checkSetConfig(setConfigCall, { intent, rolling })];
}

function roll(intent: RollIntent, { calls, chain }: Context): readonly DecodedCalldataCall[] {
  const rolling = getRollingAddress({ calls, chain });
  const [call] = calls;
  if (call == null || calls.length !== 1) {
    throw new CalldataCallError('calls', calls[0]?.id);
  }
  requireTarget(call, rolling);
  noValue(call);
  const decoded = decode(call, { abi: blueFallbackRollingAbi });
  if (decoded.functionName !== 'roll') {
    throw new CalldataCallError('function', call.id);
  }
  const [
    market,
    blueMarket,
    user,
    start,
    end,
    incentiveAtStart,
    incentiveAtEnd,
    minRollableAssets,
    assets,
  ] = decoded.args;
  requireMarket(market, { intent, chain, call, id: intent.market });
  if (
    !sameHex(keccak256(encodeAbiParameters([marketParamsAbi], [blueMarket])), intent.blue_market)
  ) {
    throw new CalldataTargetError('blue_market', call.id);
  }
  // Anyone may send a roll, so the rolled borrower comes from the request, not from `account`.
  requireAccount(user, { expected: intent.user, call, field: 'user' });
  requireTrustedConfig(
    {
      start,
      end,
      incentive_at_start: incentiveAtStart,
      incentive_at_end: incentiveAtEnd,
      min_rollable_assets: minRollableAssets,
    },
    { intent, call },
  );
  requireAmount(assets, {
    expected: uint(intent.assets, { field: 'assets', call }),
    call,
    field: 'assets',
  });
  return [checked(call, decoded)];
}

function rollToBlue(intent: MidnightRollToBlueIntent, { calls, chain }: Context) {
  // Check deployment support before validating the request, as for standalone calls.
  getRollingAddress({ calls, chain });
  const setCall = calls.at(-2);
  const rollCall = calls.at(-1);
  if (!setCall || !rollCall || calls.length > 4) {
    throw new CalldataCallError('calls', calls[0]?.id);
  }
  const start = uint(intent.start, { field: 'start', call: setCall });
  const end = start + 900n;
  if (end > maxUint256) {
    throw new CalldataAmountError('start', setCall.id);
  }
  if (uint(intent.assets, { field: 'assets', call: rollCall }) === 0n) {
    throw new CalldataAmountError('assets', rollCall.id);
  }
  const config = {
    start: intent.start,
    end: end.toString(),
    incentive_at_start: '0',
    incentive_at_end: '0',
    min_rollable_assets: maxUint256.toString(),
  };
  return [
    ...setBlueFallbackRolling(
      { ...intent, action: 'midnight.set_blue_fallback_rolling', enabled: true, config },
      { calls: calls.slice(0, -1), chain },
    ),
    ...roll(
      { ...intent, action: 'midnight.roll', user: intent.account, config },
      { calls: [rollCall], chain },
    ),
  ];
}

/** @internal */
export const midnightRollingRules = {
  'midnight.set_blue_fallback_rolling': setBlueFallbackRolling,
  'midnight.roll': roll,
  'midnight.roll_to_blue': rollToBlue,
};
