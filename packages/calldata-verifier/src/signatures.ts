import type { Address, Hex } from 'viem';

import { getChainAddresses } from '@morpho-org/morpho-ts';
import { marketParamsAbi } from '@morpho-org/morpho-ts/abis';
import { encodeAbiParameters, keccak256, maxUint256, zeroAddress } from 'viem';

import type {
  ActionSignatureRequest,
  BlueMarketParams,
  CalldataCall,
  CalldataIntent,
  SignatureTypedData,
} from './types.js';

import {
  approvalLimit,
  isCallAddress,
  readLimit,
  requireApplicableLimits,
  requireIntentVault,
  sameAddress,
} from './checks.js';
import {
  CalldataAmountError,
  CalldataCallError,
  CalldataChainError,
  CalldataFeeError,
  CalldataRecipientError,
  CalldataTargetError,
  CalldataUnsupportedError,
} from './errors.js';
import { requireUsablePenalties } from './vault.js';

const WAD = 10n ** 18n;
const MAX_UINT256 = 2n ** 256n - 1n;

const permitFields = [
  ['owner', 'address'],
  ['spender', 'address'],
  ['value', 'uint256'],
  ['nonce', 'uint256'],
  ['deadline', 'uint256'],
] as const;

const authorizationFields = [
  ['authorizer', 'address'],
  ['authorized', 'address'],
  ['isAuthorized', 'bool'],
  ['nonce', 'uint256'],
  ['deadline', 'uint256'],
] as const;

const domainFields = {
  name: 'string',
  version: 'string',
  chainId: 'uint256',
  verifyingContract: 'address',
  salt: 'bytes32',
} as const;

const positionUnits: readonly string[] = ['assets', 'shares', 'all'];

// The units each signing action's call rule accepts for `amount`; a refinance carries no amount.
const actionAmountUnits: ReadonlyMap<string, readonly string[]> = new Map<
  string,
  readonly string[]
>([
  ['vault_v1.deposit', ['assets']],
  ['vault_v2.deposit', ['assets']],
  ['vault_v1.withdraw', positionUnits],
  ['vault_v2.withdraw', positionUnits],
  ['vault_v2.force_withdraw', ['assets', 'all']],
  ['vault_v2.redeem_in_kind', ['assets']],
  ['blue.supply', ['assets']],
  ['blue.supply_collateral', ['assets']],
  ['blue.borrow', ['assets']],
  ['blue.withdraw_collateral', ['assets']],
  ['blue.withdraw', positionUnits],
  ['blue.repay', positionUnits],
  ['blue.refinance', []],
]);

// BlueBundlesV1 signature authorizations, as the SDK builds them; leverage bundles use calls.
const blueAuthorizationActions = new Set([
  'blue.withdraw',
  'blue.withdraw_collateral',
  'blue.borrow',
  'blue.repay',
  'blue.refinance',
]);

type Chain = ReturnType<typeof getChainAddresses>;

type Context = {
  readonly intent: CalldataIntent;
  readonly chain: Chain;
  readonly now: number;
  readonly expiresAt: number;
  readonly id: string;
};

type Leg =
  | {
      readonly type: 'token';
      readonly token: Address | undefined;
      readonly spender: Address | undefined;
      readonly min: bigint;
      readonly max: bigint;
    }
  | {
      readonly type: 'shares';
      readonly vault: Address;
      readonly spender: Address | undefined;
      readonly min: bigint;
    };

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value: Readonly<Record<string, unknown>>, keys: readonly string[]) {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function decimal(value: unknown): bigint | undefined {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(value)) {
    return undefined;
  }
  const parsed = BigInt(value);
  return parsed <= MAX_UINT256 ? parsed : undefined;
}

// Trusted intent amounts follow the call checks' grammar, which allows leading zeros.
function amountOf(amount: unknown, unit: 'assets' | 'shares'): bigint | undefined {
  if (
    !isObject(amount) ||
    amount.unit !== unit ||
    typeof amount.value !== 'string' ||
    !/^[0-9]{1,78}$/.test(amount.value)
  ) {
    return undefined;
  }
  const parsed = BigInt(amount.value);
  return parsed <= MAX_UINT256 ? parsed : undefined;
}

function marketParams(intent: CalldataIntent & { readonly market: Hex }, id: string) {
  const params = (intent as { readonly market_params?: BlueMarketParams | null }).market_params;
  // An explicit `null` is missing too, as Go decodes it to a nil pointer.
  if (params === undefined || params === null) {
    throw new CalldataUnsupportedError('market_params', id);
  }
  const lltv = decimal(params?.lltv);
  const addresses = [params?.loan_token, params?.collateral_token, params?.oracle, params?.irm];
  if (lltv === undefined || !addresses.every((address) => isCallAddress(address as Address))) {
    throw new CalldataTargetError('market_params', id);
  }
  const marketId = keccak256(
    encodeAbiParameters(
      [marketParamsAbi],
      [
        {
          // Lowercased so viem's strict encoder accepts any casing, as the non-strict check above does.
          loanToken: params.loan_token.toLowerCase() as Address,
          collateralToken: params.collateral_token.toLowerCase() as Address,
          oracle: params.oracle.toLowerCase() as Address,
          irm: params.irm.toLowerCase() as Address,
          lltv,
        },
      ],
    ),
  );
  if (typeof intent.market !== 'string' || marketId !== intent.market.toLowerCase()) {
    throw new CalldataTargetError('market_params', id);
  }
  return params;
}

// Whether a signed address is the expected one. A zero expected address matches nothing: the call
// checks refuse it, so no continuation could use the signature.
function signs(value: unknown, expected: Address | undefined): boolean {
  return (
    typeof value === 'string' &&
    typeof expected === 'string' &&
    !sameAddress(expected, zeroAddress) &&
    sameAddress(value as Address, expected)
  );
}

// The repay fee rate as a WAD fraction: the referral rate the repay call rule accepts, capped by
// `max_fee_bps`. A 100% rate is refused, as the call rule refuses it.
function repayFeeRate({ intent, id }: Context): bigint {
  const { max_fee_bps: maxFee, referral_fee: referral } = intent as {
    readonly max_fee_bps: number;
    readonly referral_fee?: { readonly bps?: unknown; readonly recipient?: unknown } | null;
  };
  const rate = referral === undefined ? 0 : referral?.bps;
  if (
    typeof rate !== 'number' ||
    !Number.isInteger(rate) ||
    rate < 0 ||
    rate > 10_000 ||
    !Number.isInteger(maxFee) ||
    maxFee < 0
  ) {
    throw new CalldataFeeError('referral_fee.bps', id);
  }
  const pct = BigInt(Math.min(rate, maxFee)) * 10n ** 14n;
  if (pct >= WAD) {
    throw new CalldataFeeError('max_fee_bps', id);
  }
  // The fee rule refuses any fee without a valid recipient, so only a no-fee repay can follow.
  if (typeof referral?.recipient !== 'string' || !isCallAddress(referral.recipient as Address)) {
    return 0n;
  }
  return pct;
}

function repayCap(context: Context, amount: bigint) {
  const pct = repayFeeRate(context);
  return amount + (amount * pct) / (WAD - pct);
}

// Reads an intent amount as the call rules do: a unit from `units`, and a nonzero value unless `all`.
function readAmount(
  amount: unknown,
  { units, id, field }: { units: readonly string[]; id: string; field: string },
): { unit: string; value: bigint | undefined } {
  const unit = isObject(amount) ? amount.unit : undefined;
  if (typeof unit !== 'string' || !units.includes(unit)) {
    throw new CalldataAmountError(`${field}.unit`, id);
  }
  if (unit === 'all') {
    return { unit, value: undefined };
  }
  const value = amountOf(amount, unit === 'shares' ? 'shares' : 'assets');
  if (value === undefined || value === 0n) {
    throw new CalldataAmountError(field, id);
  }
  return { unit, value };
}

// A market id in any case, as the call rules lowercase the selector before comparing it.
const marketHash = /^0x[0-9a-f]{64}$/i;

// Whether a selector is `<chain_id>:<market id>` on the given chain, as the call rules compare it.
function isChainMarket(selector: unknown, chainId: number): boolean {
  const parts = typeof selector === 'string' ? selector.split(':') : [];
  return parts.length === 2 && parts[0] === String(chainId) && marketHash.test(parts[1] ?? '');
}

// The caller's cap on what a repay pulls, or `undefined` when the intent sets none.
function repayAssetsLimit(intent: CalldataIntent, id: string): bigint | undefined {
  return intent.action === 'blue.repay' && intent.max_repay_assets !== undefined
    ? readLimit(intent.max_repay_assets, {
        field: 'max_repay_assets',
        call: { id } as CalldataCall,
      })
    : undefined;
}

// Reads the intent fields that the action's call rule checks before any call, so that no signature
// is returned for an action that no continuation could complete.
function requireIntentRules({ intent, id }: Context) {
  const units = actionAmountUnits.get(intent.action);
  // An action that takes no signature is refused by the request checks, as in Go.
  if (units === undefined) {
    return;
  }
  if (units.length > 0) {
    const amount = 'amount' in intent ? intent.amount : undefined;
    const { unit, value } = readAmount(amount, { units, id, field: 'amount' });
    // The repay call rule reserves the maximum share amount for `all`.
    if (intent.action === 'blue.repay' && unit === 'shares' && value === maxUint256) {
      throw new CalldataAmountError('amount', id);
    }
  }
  if (
    (intent.action === 'blue.borrow' || intent.action === 'blue.repay') &&
    intent.collateral_amount !== undefined
  ) {
    readAmount(intent.collateral_amount, { units: ['assets'], id, field: 'collateral_amount' });
  }
  const repayLimit = repayAssetsLimit(intent, id);
  // The repay call encodes at least the exact amount, so a lower cap leaves no continuation.
  if (
    repayLimit !== undefined &&
    intent.action === 'blue.repay' &&
    intent.amount.unit === 'assets' &&
    BigInt(intent.amount.value) > repayLimit
  ) {
    throw new CalldataAmountError('max_repay_assets', id);
  }
  if ('referral_fee' in intent && intent.referral_fee !== undefined) {
    const bps: unknown = (intent.referral_fee as { readonly bps?: unknown } | null)?.bps;
    if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 0 || bps > 10_000) {
      throw new CalldataFeeError('referral_fee.bps', id);
    }
  }
  // The limits the call rules read, so that an unusable one is refused before its signature.
  const call = { id } as CalldataCall;
  requireApplicableLimits(intent, id);
  const origin: unknown = intent.calldata_origin;
  if (origin !== undefined && !(typeof origin === 'string' && /^0x[0-9a-f]{8}$/i.test(origin))) {
    throw new CalldataCallError('calldata_origin', id);
  }
  if ('max_share_price' in intent && intent.max_share_price !== undefined) {
    readLimit(intent.max_share_price, { field: 'max_share_price', call });
  }
  if ('min_share_price' in intent && intent.min_share_price !== undefined) {
    readLimit(intent.min_share_price, { field: 'min_share_price', call });
  }
  if ('min_shares' in intent && intent.min_shares !== undefined) {
    readLimit(intent.min_shares, { field: 'min_shares', call });
  }
  if ('min_assets' in intent && intent.min_assets !== undefined) {
    readLimit(intent.min_assets, { field: 'min_assets', call });
  }
  if ('exit_adapter' in intent && intent.exit_adapter !== undefined) {
    const adapter: Address | null = intent.exit_adapter;
    if (!isCallAddress(adapter) || sameAddress(adapter, zeroAddress)) {
      throw new CalldataTargetError('exit_adapter', id);
    }
  }
  if ('max_approval_assets' in intent) {
    approvalLimit(intent, call);
  }
  if ('max_ltv' in intent && intent.max_ltv !== undefined) {
    readLimit(intent.max_ltv, { field: 'max_ltv', call, allowZero: true });
  }
  if ('max_reallocation_assets' in intent && intent.max_reallocation_assets !== undefined) {
    readLimit(intent.max_reallocation_assets, {
      field: 'max_reallocation_assets',
      call,
      allowZero: true,
    });
  }
  if (
    intent.action === 'vault_v2.redeem_in_kind' &&
    intent.force_deallocate_penalties !== undefined
  ) {
    requireUsablePenalties(
      { penalties: intent.force_deallocate_penalties, maxBps: intent.max_penalty_bps },
      call,
    );
  }
  // Every vault call rule refuses a malformed asset, even on legs that never move it.
  const asset = 'asset' in intent ? intent.asset : undefined;
  if (intent.action.startsWith('vault_') && !isCallAddress(asset as Address)) {
    throw new CalldataTargetError('asset', id);
  }
  if (
    intent.action === 'vault_v2.redeem_in_kind' &&
    !isChainMarket(intent.market, intent.chain_id)
  ) {
    throw new CalldataTargetError('market', id);
  }
  if (!intent.action.startsWith('blue.')) {
    return;
  }
  if (
    !('market' in intent) ||
    typeof intent.market !== 'string' ||
    !marketHash.test(intent.market)
  ) {
    throw new CalldataTargetError('market', id);
  }
  if (intent.action === 'blue.refinance') {
    if (!isChainMarket(intent.destination_market, intent.chain_id)) {
      throw new CalldataTargetError('destination_market', id);
    }
  }
  if (
    intent.action === 'blue.borrow' ||
    intent.action === 'blue.withdraw' ||
    intent.action === 'blue.refinance'
  ) {
    // As in the reallocation rule, only an omitted cap defaults to zero; `null` is refused.
    const cap: unknown =
      intent.max_reallocation_penalty_bps === undefined ? 0 : intent.max_reallocation_penalty_bps;
    if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 0 || cap > 200) {
      throw new CalldataFeeError('max_reallocation_penalty_bps', id);
    }
  }
}

// Reads a vault exit amount as its call rule does, and returns the least shares a permit must cover.
function exitMinimum(
  amount: unknown,
  { units, id }: { units: readonly string[]; id: string },
): bigint {
  const { unit, value } = readAmount(amount, { units, id, field: 'amount' });
  // Only an exact-shares withdrawal fixes the shares; other minimums need onchain state.
  return unit === 'shares' && value !== undefined ? value : 1n;
}

function permitLeg(context: Context): Leg {
  const { intent, chain, id } = context;
  // Validation only: an amount the call rule refuses leaves no continuation for the permit.
  requireIntentRules(context);
  const bundles = chain.bundles;
  switch (intent.action) {
    case 'vault_v1.deposit':
    case 'vault_v2.deposit': {
      const amount = amountOf(intent.amount, 'assets');
      if (amount === undefined) {
        throw new CalldataAmountError('amount', id);
      }
      return {
        type: 'token',
        token: intent.asset,
        spender: bundles?.vaultBundlesV1,
        min: amount,
        max: amount,
      };
    }
    case 'vault_v1.withdraw':
    case 'vault_v2.withdraw': {
      const least = exitMinimum(intent.amount, { units: ['assets', 'shares', 'all'], id });
      const floor = 'min_shares' in intent ? intent.min_shares : undefined;
      return {
        type: 'shares',
        vault: intent.vault,
        spender: bundles?.vaultBundlesV1,
        // A permit below the caller's floor covers no withdrawal the call rule accepts.
        min: floor === undefined ? least : BigInt(floor),
      };
    }
    case 'vault_v2.force_withdraw':
    case 'vault_v2.redeem_in_kind':
      // A force-withdraw of `all` redeems through the vault itself and never calls the exit bundle.
      if (intent.action === 'vault_v2.force_withdraw' && intent.amount?.unit === 'all') {
        throw new CalldataCallError('signatures', id);
      }
      return {
        type: 'shares',
        vault: intent.vault,
        spender: bundles?.vaultExitBundlesV1,
        min: exitMinimum(intent.amount, { units: ['assets'], id }),
      };
    case 'blue.supply':
    case 'blue.supply_collateral':
    case 'blue.borrow':
    case 'blue.repay': {
      // A repay in shares or `all` fixes no asset amount: only the caller's own cap bounds its permit.
      const limit = repayAssetsLimit(intent, id);
      const isOpenRepay =
        intent.action === 'blue.repay' &&
        (intent.amount?.unit === 'shares' || intent.amount?.unit === 'all');
      if (isOpenRepay && limit === undefined) {
        throw new CalldataUnsupportedError('amount.unit', id);
      }
      const params = marketParams(intent, id);
      const spender = bundles?.blueBundlesV1;
      if (isOpenRepay && limit !== undefined) {
        // Validation only: a fee rate the repay call rule refuses leaves no continuation for the permit.
        repayFeeRate(context);
        return { type: 'token', token: params.loan_token, spender, min: 1n, max: limit };
      }
      if (intent.action === 'blue.borrow') {
        const amount = amountOf(intent.collateral_amount, 'assets');
        if (amount === undefined) {
          throw new CalldataCallError('signatures', id);
        }
        return { type: 'token', token: params.collateral_token, spender, min: amount, max: amount };
      }
      const amount = amountOf(intent.amount, 'assets');
      if (amount === undefined) {
        throw new CalldataAmountError('amount', id);
      }
      if (intent.action === 'blue.repay') {
        const cap = repayCap(context, amount);
        return {
          type: 'token',
          token: params.loan_token,
          spender,
          min: amount,
          max: limit !== undefined && limit < cap ? limit : cap,
        };
      }
      const token = intent.action === 'blue.supply' ? params.loan_token : params.collateral_token;
      return { type: 'token', token, spender, min: amount, max: amount };
    }
    default:
      throw new CalldataCallError('signatures', id);
  }
}

function typedDataShape(
  typedData: unknown,
  {
    primaryType,
    fields,
    id,
  }: { primaryType: string; fields: readonly (readonly [string, string])[]; id: string },
) {
  if (
    !isObject(typedData) ||
    !exactKeys(typedData, ['domain', 'message', 'primaryType', 'types'])
  ) {
    throw new CalldataCallError('signatures.typed_data', id);
  }
  const { domain, message, types } = typedData;
  if (
    typedData.primaryType !== primaryType ||
    !isObject(domain) ||
    !isObject(message) ||
    !isObject(types)
  ) {
    throw new CalldataCallError('signatures.typed_data', id);
  }
  const domainKeys = Object.keys(domain);
  if (
    !domainKeys.every((key) => Object.hasOwn(domainFields, key)) ||
    !Object.hasOwn(domain, 'chainId') ||
    !Object.hasOwn(domain, 'verifyingContract') ||
    (domain.name !== undefined && typeof domain.name !== 'string') ||
    (domain.version !== undefined && typeof domain.version !== 'string') ||
    (domain.salt !== undefined &&
      (typeof domain.salt !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(domain.salt)))
  ) {
    throw new CalldataCallError('signatures.typed_data.domain', id);
  }
  const typeNames = Object.keys(types);
  const declared = types[primaryType];
  if (
    !typeNames.every((name) => name === primaryType || name === 'EIP712Domain') ||
    !Array.isArray(declared) ||
    declared.length !== fields.length ||
    !fields.every(
      ([name, type], i) =>
        isObject(declared[i]) &&
        exactKeys(declared[i], ['name', 'type']) &&
        declared[i].name === name &&
        declared[i].type === type,
    )
  ) {
    throw new CalldataCallError('signatures.typed_data.types', id);
  }
  const domainType = types.EIP712Domain;
  if (
    domainType !== undefined &&
    (!Array.isArray(domainType) ||
      domainType.length !== domainKeys.length ||
      new Set(domainType.map((entry) => (isObject(entry) ? entry.name : undefined))).size !==
        domainKeys.length ||
      !domainType.every(
        (entry) =>
          isObject(entry) &&
          exactKeys(entry, ['name', 'type']) &&
          typeof entry.name === 'string' &&
          Object.hasOwn(domain, entry.name) &&
          domainFields[entry.name as keyof typeof domainFields] === entry.type,
      ))
  ) {
    throw new CalldataCallError('signatures.typed_data.types', id);
  }
  if (
    !exactKeys(
      message,
      fields.map(([name]) => name),
    )
  ) {
    throw new CalldataCallError('signatures.typed_data.message', id);
  }
  return { domain, message, types };
}

function common(
  {
    domain,
    message,
  }: { domain: Readonly<Record<string, unknown>>; message: Readonly<Record<string, unknown>> },
  { intent, now, expiresAt, id }: Context,
) {
  const chainId = domain.chainId;
  if (
    !(
      typeof chainId === 'number' &&
      Number.isSafeInteger(chainId) &&
      chainId === intent.chain_id
    ) &&
    !(typeof chainId === 'string' && decimal(chainId) === BigInt(intent.chain_id))
  ) {
    throw new CalldataChainError('signatures.typed_data.domain.chainId', id);
  }
  const deadline = decimal(message.deadline);
  if (
    deadline === undefined ||
    deadline <= BigInt(Math.floor(now)) ||
    deadline > BigInt(expiresAt)
  ) {
    throw new CalldataCallError('signatures.deadline', id);
  }
  const nonce = decimal(message.nonce);
  if (nonce === undefined) {
    throw new CalldataCallError('signatures.nonce', id);
  }
  return { chainId: Number(chainId), deadline, nonce };
}

function domainOf(domain: Readonly<Record<string, unknown>>, chainId: number) {
  return Object.freeze({
    ...(domain.name === undefined ? {} : { name: domain.name as string }),
    ...(domain.version === undefined ? {} : { version: domain.version as string }),
    chainId,
    verifyingContract: domain.verifyingContract as Address,
    ...(domain.salt === undefined ? {} : { salt: domain.salt as Hex }),
  });
}

function checkPermit(typedData: unknown, context: Context): SignatureTypedData {
  const { intent, id } = context;
  const shape = typedDataShape(typedData, { primaryType: 'Permit', fields: permitFields, id });
  const { chainId, deadline, nonce } = common(shape, context);
  const { message, domain } = shape;
  const leg = permitLeg(context);
  const contract = leg.type === 'token' ? leg.token : leg.vault;
  if (typeof domain.verifyingContract !== 'string' || !signs(domain.verifyingContract, contract)) {
    throw new CalldataTargetError('signatures.typed_data.domain.verifyingContract', id);
  }
  if (!signs(message.owner, intent.account)) {
    throw new CalldataRecipientError('signatures.owner', id);
  }
  if (!signs(message.spender, leg.spender)) {
    throw new CalldataRecipientError('signatures.spender', id);
  }
  const value = decimal(message.value);
  if (
    value === undefined ||
    value === 0n ||
    value < leg.min ||
    (leg.type === 'token' && value > leg.max)
  ) {
    throw new CalldataAmountError('signatures.value', id);
  }
  return Object.freeze({
    domain: domainOf(domain, chainId),
    types: Object.freeze({
      Permit: Object.freeze(permitFields.map(([name, type]) => Object.freeze({ name, type }))),
    }),
    primaryType: 'Permit',
    message: Object.freeze({
      owner: message.owner as Address,
      spender: message.spender as Address,
      value,
      nonce,
      deadline,
    }),
  }) as SignatureTypedData;
}

function checkAuthorization(typedData: unknown, context: Context): SignatureTypedData {
  const { intent, chain, id } = context;
  // A plain repay never uses the authorization; only a repay that withdraws collateral does.
  if (
    !blueAuthorizationActions.has(intent.action) ||
    (intent.action === 'blue.repay' && (amountOf(intent.collateral_amount, 'assets') ?? 0n) === 0n)
  ) {
    throw new CalldataCallError('signatures', id);
  }
  if (intent.action === 'blue.repay') {
    // Validation only: a fee rate the repay call rule refuses leaves no continuation for the authorization.
    repayFeeRate(context);
  }
  // Validation only: an amount the call rule refuses leaves no continuation for the authorization.
  requireIntentRules(context);
  const shape = typedDataShape(typedData, {
    primaryType: 'Authorization',
    fields: authorizationFields,
    id,
  });
  const { chainId, deadline, nonce } = common(shape, context);
  const { message, domain } = shape;
  if (Object.keys(domain).some((key) => key !== 'chainId' && key !== 'verifyingContract')) {
    throw new CalldataCallError('signatures.typed_data.domain', id);
  }
  if (
    typeof domain.verifyingContract !== 'string' ||
    !signs(domain.verifyingContract, chain.blue)
  ) {
    throw new CalldataTargetError('signatures.typed_data.domain.verifyingContract', id);
  }
  if (!signs(message.authorizer, intent.account)) {
    throw new CalldataRecipientError('signatures.authorizer', id);
  }
  if (!signs(message.authorized, chain.bundles?.blueBundlesV1)) {
    throw new CalldataRecipientError('signatures.authorized', id);
  }
  if (message.isAuthorized !== true) {
    throw new CalldataCallError('signatures.isAuthorized', id);
  }
  return Object.freeze({
    domain: domainOf(domain, chainId),
    types: Object.freeze({
      Authorization: Object.freeze(
        authorizationFields.map(([name, type]) => Object.freeze({ name, type })),
      ),
    }),
    primaryType: 'Authorization',
    message: Object.freeze({
      authorizer: message.authorizer as Address,
      authorized: message.authorized as Address,
      isAuthorized: true,
      nonce,
      deadline,
    }),
  }) as SignatureTypedData;
}

/** @internal */
export function verifySignatures(
  intent: CalldataIntent,
  { signatures, expiresAt, now }: { signatures: unknown; expiresAt: number; now: number },
): readonly ActionSignatureRequest[] {
  const { signature_mode: mode, expires_at: intentExpiry } = intent as {
    readonly signature_mode?: string;
    readonly expires_at?: unknown;
  };
  if (mode === 'none') {
    throw new CalldataCallError('signature_mode');
  }
  if (
    intentExpiry !== undefined &&
    !(typeof intentExpiry === 'number' && Number.isSafeInteger(intentExpiry) && intentExpiry >= 0)
  ) {
    throw new CalldataCallError('expires_at');
  }
  // A signature must not outlive the expiry the caller asked for, even when the response allows longer.
  const deadlineCap = intentExpiry === undefined ? expiresAt : Math.min(expiresAt, intentExpiry);
  const maxFee = intent.max_fee_bps;
  // The call checks refuse this fee limit, so no continuation could use a signature.
  if (!Number.isInteger(maxFee) || maxFee < 0 || maxFee > 10_000) {
    throw new CalldataFeeError('max_fee_bps');
  }
  // The call checks refuse this vault, so no continuation could use a signature.
  requireIntentVault(intent);
  if (!Array.isArray(signatures) || signatures.length === 0) {
    throw new CalldataCallError('response.signatures');
  }
  // The call checks refuse a non-positive chain before the registry lookup, even one registered there.
  if (!Number.isSafeInteger(intent.chain_id) || intent.chain_id <= 0) {
    throw new CalldataChainError('chain_id');
  }
  let chain: Chain;
  try {
    chain = getChainAddresses(intent.chain_id);
  } catch (cause) {
    throw new CalldataChainError('chain_id', { cause });
  }
  const ids = new Set<string>();
  const kinds = new Set<string>();
  const checked = signatures.map((request: unknown) => {
    if (
      !isObject(request) ||
      !exactKeys(request, ['id', 'kind', 'typed_data']) ||
      typeof request.id !== 'string'
    ) {
      throw new CalldataCallError('response.signatures');
    }
    const { id, kind } = request;
    if (ids.has(id)) {
      throw new CalldataCallError('signatures.id', id);
    }
    ids.add(id);
    if (kind !== 'permit' && kind !== 'authorization') {
      throw new CalldataUnsupportedError('signatures.kind', id);
    }
    // One permit funds the action's one funded leg and one authorization grants BlueBundlesV1.
    if (kinds.has(kind)) {
      throw new CalldataCallError('signatures', id);
    }
    kinds.add(kind);
    const context = { intent, chain, now, expiresAt: deadlineCap, id };
    const typedData =
      kind === 'permit'
        ? checkPermit(request.typed_data, context)
        : checkAuthorization(request.typed_data, context);
    return Object.freeze({ id, kind, typedData });
  });
  return Object.freeze(checked);
}
