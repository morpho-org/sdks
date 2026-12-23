import { MarketParams, MarketUtils, Token } from '@morpho-org/blue-sdk';
import {
  type Action,
  getMidnightRollBlueMarketParams,
  type SignatureRequest,
  type Step,
  type TransactionPlan,
} from '@morpho-org/morpho-sdk';
import { getAuthorizationTypedData, getPermitTypedData } from '@morpho-org/morpho-sdk/blue/utils';
import {
  MarketParams as MidnightMarketParams,
  Offer,
} from '@morpho-org/morpho-sdk/midnight/entities';
import {
  MarketUtils as MidnightMarketUtils,
  OfferUtils,
} from '@morpho-org/morpho-sdk/midnight/utils';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, getAddress, maxUint256, toHex, zeroAddress, zeroHash } from 'viem';
import { type LocalAccount, privateKeyToAccount } from 'viem/accounts';
import { base, mainnet } from 'viem/chains';

/** Plan signer: private key 1, as in morpho-sdk's TransactionPlan tests. */
const PLAN_SIGNER = privateKeyToAccount(toHex(1n, { size: 32 }));
export const PLAN_ACCOUNT: Address = PLAN_SIGNER.address;
export const PLAN_EXPIRES_AT = 1_900_000_000;
const PLAN_DEADLINE = BigInt(PLAN_EXPIRES_AT);
const PLAN_RECEIVER: Address = '0x000000000000000000000000000000000000c0eE';

const VAULT: Address = '0x0000000000000000000000000000000000001001';
const ADAPTER: Address = '0x0000000000000000000000000000000000001002';
const VAULT_ASSET: Address = '0x0000000000000000000000000000000000001003';
const TARGET_VAULT: Address = '0x0000000000000000000000000000000000001005';
const VAULT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');

const IN_KIND_MARKET = {
  loanToken: VAULT_ASSET,
  collateralToken: '0x0000000000000000000000000000000000001006',
  oracle: '0x0000000000000000000000000000000000001007',
  irm: '0x0000000000000000000000000000000000001008',
  lltv: 860_000_000_000_000_000n,
} as const;

const BLUE_MARKET = new MarketParams({
  collateralToken: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  loanToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  oracle: '0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: 860000000000000000n,
});
const BLUE_TARGET_MARKET = new MarketParams({
  ...BLUE_MARKET,
  lltv: 915000000000000000n,
});
const BLUE_INPUT_MARKET = {
  loanToken: BLUE_MARKET.loanToken,
  collateralToken: BLUE_MARKET.collateralToken,
  oracle: BLUE_MARKET.oracle,
  irm: BLUE_MARKET.irm,
  lltv: BLUE_MARKET.lltv,
};

const BASE_USDC = getChainAddress(base.id, 'usdc');
const BASE_W_NATIVE = getChainAddress(base.id, 'wNative');
const MIDNIGHT_MARKET = new MidnightMarketParams({
  chainId: base.id,
  midnight: getChainAddress(base.id, 'midnight'),
  loanToken: BASE_USDC,
  collateralParams: [getAddress('0x0000000000000000000000000000000000007000'), BASE_W_NATIVE].map(
    (token) => ({
      token,
      lltv: 770000000000000000n,
      liquidationCursor: 300000000000000000n,
      oracle: getAddress('0x0000000000000000000000000000000000008000'),
    }),
  ),
  maturity: 2_000_000_000n,
  rcfThreshold: 0n,
  enterGate: zeroAddress,
  liquidatorGate: zeroAddress,
});
const MIDNIGHT_STRUCT = MidnightMarketUtils.toStruct(MIDNIGHT_MARKET);
const BLUE_PARKING_MARKET = {
  loanToken: BASE_USDC,
  collateralToken: zeroAddress,
  oracle: zeroAddress,
  irm: zeroAddress,
  lltv: 0n,
} as const;

/** The Blue market {@link MIDNIGHT_MARKET}'s first collateral rolls into. */
const ROLL_BLUE_MARKET = getMidnightRollBlueMarketParams({
  chainId: base.id,
  market: MIDNIGHT_MARKET,
  collateralIndex: 0n,
});

const ROLLING_CONFIG = {
  start: PLAN_DEADLINE - 3_600n,
  end: PLAN_DEADLINE,
  incentiveAtStart: 0n,
  incentiveAtEnd: 10n ** 16n,
  minRollableAssets: 1n,
} as const;

/** A takeable offer on {@link MIDNIGHT_MARKET}: lend-side when `buy`, borrow-side otherwise. */
const takeableOffer = (buy: boolean) =>
  ({
    units: 123n,
    offer: OfferUtils.toStruct({
      offer: Offer.create({
        market: MIDNIGHT_MARKET,
        buy,
        maker: PLAN_RECEIVER,
        expiry: MIDNIGHT_MARKET.maturity,
        tick: 5_000n,
        ratifier: getChainAddress(base.id, 'setterRatifier'),
        maxUnits: 123n,
        continuousFeeCap: 0n,
      }),
    }),
    ratifierData: '0x',
  }) as const;

const mainnetInputs = { chainId: mainnet.id, account: PLAN_ACCOUNT } as const;
const baseInputs = { chainId: base.id, account: PLAN_ACCOUNT } as const;
const fees = { referralFeePct: 0n, referralFeeRecipient: zeroAddress } as const;
const vaultInputs = {
  ...mainnetInputs,
  vault: VAULT,
  deadline: PLAN_DEADLINE,
  ...fees,
} as const;
const PUBLICATION = {
  ratifier: getChainAddress(base.id, 'priceRatifierV1'),
  root: `0x${'11'.repeat(32)}`,
  groups: [`0x${'22'.repeat(32)}`],
  payload: '0x1234',
} as const;
const allocator = { ...baseInputs, vault: VAULT, adapter: ADAPTER };
const allocatorOrder = { ...allocator, group: PUBLICATION.groups[0], root: PUBLICATION.root };
const publication = {
  ...baseInputs,
  ...PUBLICATION,
  cancellations: [],
  deadline: PLAN_DEADLINE,
  ratifierType: 'priceV1',
} as const;
const ZERO_EX_LEVERAGE_BUNDLE: Address = '0x0000000000000000000000000000000000001006';
const leverage = {
  bundle: ZERO_EX_LEVERAGE_BUNDLE,
  settler: '0x0000000000000000000000000000000000001007',
  swapData: '0x',
  oracleDeviation: {
    status: 'measured',
    worstPrice: 10n ** 36n,
    oraclePrice: 10n ** 36n,
    deviation: 0n,
  },
  deadline: PLAN_DEADLINE,
  block: { number: 1n, timestamp: 1n },
} as const;
const sell = {
  ...baseInputs,
  market: MIDNIGHT_STRUCT,
  receiver: PLAN_ACCOUNT,
  takeableOffers: [takeableOffer(true)],
  deadline: PLAN_DEADLINE,
  ...fees,
} as const;

const step = <TAction extends Action>(action: TAction): Step<TAction> => ({
  id: action.type,
  label: action.type,
  action,
});

/** One stored step per TransactionPlan action type, none referencing a signature request. */
export const PLAN_STEPS = {
  blueBorrow: step({
    type: 'blueBorrow',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_MARKET,
      borrowAssets: 100n,
      maxLtv: 800000000000000000n,
      reallocations: [],
      deadline: PLAN_DEADLINE,
      ...fees,
      authorizationNonce: 0n,
    },
    signatureRequestIds: {},
  }),
  blueClose: step({
    type: 'blueClose',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      mode: 'keepCollateral',
      maxCollateralIn: 100n,
      minLoanOut: 100n,
      ...leverage,
    },
  }),
  blueDelever: step({
    type: 'blueDelever',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      maxCollateralToSell: 100n,
      minRepayAssets: 100n,
      maxLtv: 800000000000000000n,
      swapMode: 'exactInput',
      ...leverage,
    },
  }),
  blueLever: step({
    type: 'blueLever',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      collateralAssets: 100n,
      loanAssets: 0n,
      minCollateralToBuy: 100n,
      maxBorrowAssets: 100n,
      maxSwapIn: 100n,
      maxLtv: 800000000000000000n,
      penaltyAssets: 0n,
      nativeAmount: 0n,
      allocations: [],
      ...leverage,
    },
  }),
  blueRefinance: step({
    type: 'blueRefinance',
    inputs: {
      ...mainnetInputs,
      sourceMarketParams: BLUE_MARKET,
      destinationMarketParams: BLUE_TARGET_MARKET,
      maxLtv: 800000000000000000n,
      deadline: PLAN_DEADLINE,
      ...fees,
      reallocations: [],
    },
    signatureRequestIds: {},
  }),
  blueRepay: step({
    type: 'blueRepay',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      repayAssets: 100n,
      repayShares: 0n,
      maxRepayAssets: 100n,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  blueRepayWithdrawCollateral: step({
    type: 'blueRepayWithdrawCollateral',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      repayAssets: 100n,
      repayShares: 0n,
      maxRepayAssets: 100n,
      collateralAssets: 50n,
      maxLtv: 800000000000000000n,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  blueSupply: step({
    type: 'blueSupply',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      assets: 100n,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  blueSupplyCollateral: step({
    type: 'blueSupplyCollateral',
    inputs: {
      ...mainnetInputs,
      marketParams: { ...BLUE_INPUT_MARKET, id: BLUE_MARKET.id },
      collateralAssets: 100n,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  blueSupplyCollateralBorrow: step({
    type: 'blueSupplyCollateralBorrow',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_MARKET,
      collateralAssets: 100n,
      borrowAssets: 50n,
      maxLtv: 800000000000000000n,
      reallocations: [],
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  blueWithdraw: step({
    type: 'blueWithdraw',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      withdrawAssets: 100n,
      withdrawShares: 0n,
      reallocations: [],
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  blueWithdrawBuyCallback: step({
    type: 'blueWithdrawBuyCallback',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      callbackAddress: PLAN_RECEIVER,
      shares: 100n,
    },
  }),
  blueWithdrawCollateral: step({
    type: 'blueWithdrawCollateral',
    inputs: {
      ...mainnetInputs,
      marketParams: BLUE_INPUT_MARKET,
      collateralAssets: 100n,
      maxLtv: 800000000000000000n,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  erc20Approval: step({
    type: 'erc20Approval',
    inputs: {
      ...mainnetInputs,
      token: VAULT_ASSET,
      spender: VAULT_BUNDLES,
      assets: 100n,
    },
  }),
  midnightAuthorization: step({
    type: 'midnightAuthorization',
    inputs: baseInputs,
  }),
  midnightBlueFallbackRollingAuthorization: step({
    type: 'midnightBlueFallbackRollingAuthorization',
    inputs: baseInputs,
  }),
  midnightBlueFallbackRollingMorphoAuthorization: step({
    type: 'midnightBlueFallbackRollingMorphoAuthorization',
    inputs: baseInputs,
  }),
  midnightBlueFallbackRollingRoll: step({
    type: 'midnightBlueFallbackRollingRoll',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      blueMarketParams: ROLL_BLUE_MARKET,
      user: PLAN_ACCOUNT,
      config: ROLLING_CONFIG,
      assets: 100n,
    },
  }),
  midnightBlueFallbackRollingSetConfig: step({
    type: 'midnightBlueFallbackRollingSetConfig',
    inputs: {
      ...baseInputs,
      midnightMarket: MidnightMarketUtils.toId(MIDNIGHT_MARKET),
      blueMarket: MarketUtils.getMarketId(ROLL_BLUE_MARKET),
      config: ROLLING_CONFIG,
      enabled: true,
    },
  }),
  midnightCancelOffers: step({
    type: 'midnightCancelOffers',
    inputs: { ...baseInputs, groups: [`0x${'33'.repeat(32)}`] },
  }),
  midnightMakeBorrow: step({ type: 'midnightMakeBorrow', inputs: publication }),
  midnightMakeLend: step({ type: 'midnightMakeLend', inputs: publication }),
  midnightMakeRepay: step({ type: 'midnightMakeRepay', inputs: publication }),
  midnightMakeWithdraw: step({
    type: 'midnightMakeWithdraw',
    inputs: publication,
  }),
  vaultV2MidnightRedeem: step({
    type: 'vaultV2MidnightRedeem',
    inputs: { ...allocator, market: MIDNIGHT_STRUCT, units: 12n },
  }),
  vaultV2MidnightCancel: step({
    type: 'vaultV2MidnightCancel',
    inputs: { ...allocator, group: allocatorOrder.group },
  }),
  vaultV2MidnightEnable: step({ type: 'vaultV2MidnightEnable', inputs: allocatorOrder }),
  vaultV2MidnightApprove: step({ type: 'vaultV2MidnightApprove', inputs: allocatorOrder }),
  vaultV2MidnightPost: step({
    type: 'vaultV2MidnightPost',
    inputs: { ...allocatorOrder, payload: '0x010000000112' },
  }),
  midnightRedeem: step({
    type: 'midnightRedeem',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      units: 100n,
      receiver: PLAN_ACCOUNT,
    },
  }),
  midnightRepayWithdrawCollateral: step({
    type: 'midnightRepayWithdrawCollateral',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      repay: { type: 'assets', assets: 100n },
      collateralWithdrawals: [{ collateralIndex: 0n, assets: 10n }],
      collateralReceiver: PLAN_ACCOUNT,
      deadline: PLAN_DEADLINE,
    },
  }),
  midnightSupplyBlueMakeLend: step({
    type: 'midnightSupplyBlueMakeLend',
    inputs: {
      ...publication,
      blueSupply: {
        market: BLUE_PARKING_MARKET,
        assets: 100n,
        callbackSalt: zeroHash,
      },
    },
  }),
  midnightSupplyCollateral: step({
    type: 'midnightSupplyCollateral',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      collateralIndex: 0n,
      collateralAssets: 100n,
    },
  }),
  midnightSupplyCollateralBatch: step({
    type: 'midnightSupplyCollateralBatch',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      collateralSupplies: [
        { collateralIndex: 0n, assets: 10n },
        { collateralIndex: 1n, assets: 20n },
      ],
    },
  }),
  midnightSupplyCollateralMakeBorrow: step({
    type: 'midnightSupplyCollateralMakeBorrow',
    inputs: {
      ...publication,
      collateral: {
        market: MIDNIGHT_STRUCT,
        supplies: [{ collateralIndex: 0n, assets: 40n }],
      },
    },
  }),
  midnightSupplyCollateralTakeBorrow: step({
    type: 'midnightSupplyCollateralTakeBorrow',
    inputs: {
      ...sell,
      target: { type: 'assets', assets: 100n, maxUnits: 123n },
      collateralSupplies: [{ collateralIndex: 0n, assets: 40n }],
    },
  }),
  midnightSupplyCollateralWithNative: step({
    type: 'midnightSupplyCollateralWithNative',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      collateralIndex: 1n,
      collateralAssets: 100n,
      nativeAssets: 100n,
      deadline: PLAN_DEADLINE,
    },
  }),
  midnightTakeBorrow: step({
    type: 'midnightTakeBorrow',
    inputs: {
      ...sell,
      target: { type: 'assets', assets: 100n, maxUnits: 123n },
    },
  }),
  midnightTakeLend: step({
    type: 'midnightTakeLend',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      target: { type: 'assets', assets: 100n, minUnits: 90n },
      takeableOffers: [takeableOffer(false)],
      maxContinuousFee: maxUint256,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
  }),
  midnightTakeRepayWithdrawCollateral: step({
    type: 'midnightTakeRepayWithdrawCollateral',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      target: { type: 'assets', assets: 100n, minUnits: 90n },
      takeableOffers: [takeableOffer(false)],
      repayEnabled: true,
      collateralWithdrawals: [{ collateralIndex: 0n, assets: 10n }],
      collateralReceiver: PLAN_ACCOUNT,
      maxContinuousFee: maxUint256,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
  }),
  midnightTakeWithdraw: step({
    type: 'midnightTakeWithdraw',
    inputs: {
      ...sell,
      target: { type: 'units', units: 123n, minSellerAssets: 100n },
    },
  }),
  midnightWithdrawCollateral: step({
    type: 'midnightWithdrawCollateral',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      collateralIndex: 0n,
      assets: 100n,
      receiver: PLAN_ACCOUNT,
    },
  }),
  midnightWithdrawCollateralBatch: step({
    type: 'midnightWithdrawCollateralBatch',
    inputs: {
      ...baseInputs,
      market: MIDNIGHT_STRUCT,
      collateralWithdrawals: [
        { collateralIndex: 0n, assets: 10n },
        { collateralIndex: 1n, assets: 20n },
      ],
      receiver: PLAN_ACCOUNT,
    },
  }),
  morphoAuthorization: step({
    type: 'morphoAuthorization',
    inputs: mainnetInputs,
  }),
  vaultV1Deposit: step({
    type: 'vaultV1Deposit',
    inputs: {
      ...vaultInputs,
      asset: VAULT_ASSET,
      assets: 100n,
      maxSharePrice: 10n ** 27n,
    },
    signatureRequestIds: {},
  }),
  vaultV1InKindRedeem: step({
    type: 'vaultV1InKindRedeem',
    inputs: {
      ...mainnetInputs,
      vault: VAULT,
      assets: 100n,
      deadline: PLAN_DEADLINE,
      marketParamsList: [IN_KIND_MARKET],
    },
    signatureRequestIds: {},
  }),
  vaultV1MigrateToV2: step({
    type: 'vaultV1MigrateToV2',
    inputs: {
      ...mainnetInputs,
      sourceVault: VAULT,
      targetVault: TARGET_VAULT,
      asset: VAULT_ASSET,
      maxSharePrice: 10n ** 27n,
      vault: VAULT,
      requiredShareAllowance: 100n,
      shares: 100n,
      deadline: PLAN_DEADLINE,
      ...fees,
    },
    signatureRequestIds: {},
  }),
  vaultV1Redeem: step({
    type: 'vaultV1Redeem',
    inputs: { ...vaultInputs, shares: 100n },
    signatureRequestIds: {},
  }),
  vaultV1Withdraw: step({
    type: 'vaultV1Withdraw',
    inputs: { ...vaultInputs, assets: 100n, requiredShareAllowance: 100n },
    signatureRequestIds: {},
  }),
  vaultV2Deposit: step({
    type: 'vaultV2Deposit',
    inputs: {
      ...vaultInputs,
      asset: VAULT_ASSET,
      assets: 100n,
      maxSharePrice: 10n ** 27n,
    },
    signatureRequestIds: {},
  }),
  vaultV2ForceRedeem: step({
    type: 'vaultV2ForceRedeem',
    inputs: {
      ...mainnetInputs,
      vault: VAULT,
      redeem: { shares: 100n },
      deallocations: [{ adapter: ADAPTER, assets: 100n }],
    },
  }),
  vaultV2ForceWithdraw: step({
    type: 'vaultV2ForceWithdraw',
    inputs: {
      ...vaultInputs,
      adapter: ADAPTER,
      assets: 100n,
      minSharePriceE27: 10n ** 27n,
    },
    signatureRequestIds: {},
  }),
  vaultV2InKindRedeem: step({
    type: 'vaultV2InKindRedeem',
    inputs: {
      ...mainnetInputs,
      vault: VAULT,
      adapter: ADAPTER,
      assets: 100n,
      deadline: PLAN_DEADLINE,
      marketParamsList: [IN_KIND_MARKET],
    },
    signatureRequestIds: {},
  }),
  vaultV2Redeem: step({
    type: 'vaultV2Redeem',
    inputs: { ...vaultInputs, shares: 100n },
    signatureRequestIds: {},
  }),
  vaultV2Withdraw: step({
    type: 'vaultV2Withdraw',
    inputs: { ...vaultInputs, assets: 100n, requiredShareAllowance: 100n },
    signatureRequestIds: {},
  }),
  zeroExLeverageAuthorization: step({
    type: 'zeroExLeverageAuthorization',
    inputs: { ...mainnetInputs, bundle: ZERO_EX_LEVERAGE_BUNDLE },
  }),
  zeroExLeverageRevocation: step({
    type: 'zeroExLeverageRevocation',
    inputs: { ...mainnetInputs, bundle: ZERO_EX_LEVERAGE_BUNDLE },
  }),
} as const satisfies {
  readonly [T in Action['type']]: Step<Extract<Action, { readonly type: T }>>;
};

/** A plan of `steps` for {@link PLAN_ACCOUNT}, on the first step's chain. */
/** The {@link PLAN_STEPS} key of the operation step an intent type prepares, where the names differ. */
const PLAN_STEP_OF_INTENT = {
  midnightSetBlueFallbackRolling: 'midnightBlueFallbackRollingSetConfig',
  midnightRoll: 'midnightBlueFallbackRollingRoll',
} as const satisfies Readonly<Record<string, keyof typeof PLAN_STEPS>>;

/** The {@link PLAN_STEPS} key of the operation step `type`'s intent prepares. */
export const planStepOf = (type: string): keyof typeof PLAN_STEPS =>
  (PLAN_STEP_OF_INTENT as Readonly<Record<string, keyof typeof PLAN_STEPS>>)[type] ??
  (type as keyof typeof PLAN_STEPS);

export const planOf = (
  steps: readonly Step[],
  overrides: Partial<TransactionPlan> = {},
): TransactionPlan => ({
  version: 2,
  chainId: steps[0]?.action.inputs.chainId ?? mainnet.id,
  account: PLAN_ACCOUNT,
  expiresAt: PLAN_EXPIRES_AT,
  steps,
  signatureRequests: [],
  ...overrides,
});

const permitArgs = {
  spender: VAULT_BUNDLES,
  amount: 100n,
  deadline: PLAN_DEADLINE,
  nonce: 0n,
} as const;

/** Unsigned ERC-2612 permit of 100 {@link VAULT_ASSET} to VaultBundlesV1, as a vault deposit's `tokenPermit`. */
export const PERMIT_REQUEST: Extract<SignatureRequest, { kind: 'permit' }> = {
  id: 'tokenPermit',
  kind: 'permit',
  args: permitArgs,
  typedData: getPermitTypedData(
    {
      erc20: new Token({ address: VAULT_ASSET, name: 'Asset' }),
      owner: PLAN_ACCOUNT,
      allowance: permitArgs.amount,
      ...permitArgs,
    },
    mainnet.id,
  ),
};

const authorizationArgs = {
  owner: PLAN_ACCOUNT,
  authorized: getChainAddress(mainnet.id, 'bundles.blueBundlesV1'),
  nonce: 0n,
  deadline: PLAN_DEADLINE,
} as const;

/** Unsigned Morpho authorization of BlueBundlesV1 at nonce 0, as a Blue borrow's `morphoAuthorization`. */
export const MORPHO_AUTHORIZATION_REQUEST: Extract<
  SignatureRequest,
  { kind: 'morphoAuthorization' }
> = {
  id: 'morphoAuthorization',
  kind: 'morphoAuthorization',
  args: authorizationArgs,
  typedData: getAuthorizationTypedData(
    {
      authorizer: PLAN_ACCOUNT,
      authorized: authorizationArgs.authorized,
      isAuthorized: true,
      nonce: authorizationArgs.nonce,
      deadline: authorizationArgs.deadline,
    },
    mainnet.id,
  ),
};

/** The Vault V2 deposit of {@link PLAN_STEPS}, consuming {@link PERMIT_REQUEST}. */
export const DEPOSIT_WITH_PERMIT: Step = {
  ...PLAN_STEPS.vaultV2Deposit,
  action: {
    ...PLAN_STEPS.vaultV2Deposit.action,
    signatureRequestIds: { tokenPermit: PERMIT_REQUEST.id },
  },
};

/** `request` signed by `signer`, {@link PLAN_SIGNER} by default. */
export const signRequest = async <TRequest extends SignatureRequest>(
  request: TRequest,
  signer: LocalAccount = PLAN_SIGNER,
): Promise<TRequest> => ({
  ...request,
  signature: await signer.signTypedData(request.typedData),
});

/** Vault, asset and migration target of {@link PLAN_STEPS}' vault steps. */
export const PLAN_VAULT = { vault: VAULT, asset: VAULT_ASSET, targetVault: TARGET_VAULT } as const;
