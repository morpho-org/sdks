import type { Client } from 'viem';

import { AccrualVaultV2 } from '@morpho-org/blue-sdk';
import { catchRevertOnly, fetchAccrualVaultV2 } from '@morpho-org/blue-sdk-viem';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { zeroAddress } from 'viem';
import { readContract } from 'viem/actions';

import type { Transaction, VaultV2RedeemAction } from '../../types/index.js';
import type { Action, SignatureRequest, TransactionPlan } from '../types.js';

import { midnightAdapterFactoryAbi, vaultV2Abi } from '../../abis.js';
import { vaultV2Redeem } from '../../actions/vaultV2/redeem.js';
import { validateMidnightVaultRedeem } from '../../helpers/midnightLiquidityAdapter.js';
import { selectVaultPermit } from '../permit.js';
import { prepareVaultRedeem, type RedeemPlanParams } from '../redeem.js';

/**
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Caller intent for redeeming an exact number of Vault V2 shares.
 * No minimum assets received is enforced, matching `vaultV2.redeem()`.
 * @example
 * ```ts
 * import { Token } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { VaultV2RedeemPlanParams } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * // Supply a non-zero share owner and positive shares in share base units.
 * export function redeemParams(account: Address, shares: bigint): VaultV2RedeemPlanParams {
 *   const params: VaultV2RedeemPlanParams = {
 *     shareToken: new Token({ address: "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145" }),
 *     chainId: mainnet.id, account, shares, supportSignature: false,
 *   };
 *   // params: VaultV2RedeemPlanParams = { shareToken, chainId: 1, account, shares, supportSignature: false }.
 *   return params;
 * }
 * ```
 */
export interface VaultV2RedeemPlanParams extends RedeemPlanParams {}

/**
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Prepares an exact-share redemption through VaultBundlesV1. Checks Midnight liquidity using the
 * supplied snapshot or, when a Midnight adapter factory is registered, by checking the configured
 * liquidity adapter and fetching accrued vault state only for a recognized Midnight adapter.
 * Reads share allowance and the vault nonce when needed.
 * @param client - Viem client targeting `params.chainId`.
 * @param params.shareToken - Vault share token; pass an AccrualVaultV2 snapshot to skip liquidity-adapter and vault-state reads.
 * @param params.chainId - Chain containing the vault and registered VaultBundlesV1 contract.
 * @param params.account - Non-zero share owner, permit signer and transaction sender; receives the net assets.
 * @param params.shares - Positive exact shares to burn, in share base units; use the account's balance for full redemption.
 * @param params.referralFee.bps - Optional integer fee in basis points of gross redeemed assets; defaults to zero and must be at most 1,000.
 * @param params.referralFee.recipient - Optional fee recipient; must be non-zero when the fee is positive.
 * @param params.supportSignature - Optional ERC-2612 share-permit preference; defaults to `false` for direct approval.
 * @param params.now - Reference timestamp in seconds, normally the latest block's `timestamp`; uses the device clock when omitted.
 * @param params.expiresAt - Optional Unix timestamp in seconds as a safe integer, later than `now`; defaults to `now + 2h` (device clock when `now` is omitted).
 * @param params.calldataOrigin - Optional non-empty, even-length hex bytes appended to the action transaction's calldata; approval and authorization steps carry none.
 * @returns A deep-frozen, serializable `TransactionPlan` with version, chain, account, expiry,
 * ordered approval/redeem steps and signature requests. Any required share approval or permit is unlimited.
 * @throws {ZeroAccountError} when `account` is the zero address.
 * @throws {NonIntegerInputError} when `expiresAt` or `referralFee.bps` is not a safe integer.
 * @throws {NonPositiveInputError} when `expiresAt` or `shares` is not positive.
 * @throws {ExpiredDeadlineError} when `expiresAt` is not in the future.
 * @throws {NegativeInputError} when `referralFee.bps` is negative.
 * @throws {InputExceedsMaxError} when the fee or shares exceed their bounds, or the requested shares exceed the liquidity available through a Midnight liquidity adapter.
 * @throws {InvalidCalldataOriginError} when `calldataOrigin` is empty, malformed or has an odd number of hex digits.
 * @throws {InvalidTransactionPlanError} when `account` is malformed or `calldataOrigin` exceeds 1 MiB.
 * @throws {ReferralFeeRecipientMissingError} when a positive referral fee has no non-zero recipient.
 * @throws {ChainIdMismatchError} when the declared or RPC chain differs from `chainId`.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when VaultBundlesV1 is not registered on the target chain.
 * @throws {MissingContractCodeError} when VaultBundlesV1 is absent on the target chain.
 * @throws {UnknownFactory} when the accrued-state fetch needs a Vault V2 factory but none is registered.
 * @throws {UnknownOfFactory} when the accrued-state fetch finds that the vault was not created by the registered Vault V2 factory.
 * @throws {UnknownTokenError} when the accrued-state fetch cannot read valid vault share decimals.
 * @throws {MalformedTokenMetadataError} when the accrued-state fetch encounters malformed vault share metadata.
 * @throws {UnsupportedVaultV2AdapterError} when the accrued-state fetch encounters an unsupported adapter class.
 * @throws {UnresolvedBlockNumberError} when the accrued-state fetch resolves a pending block during a sequential Midnight adapter read.
 * @throws {MarketParamsIdMismatchError} when the accrued-state fetch finds liquidity market parameters that do not match their market ID.
 * @throws {viem.BaseError} when a chain, vault state, bytecode, allowance or permit nonce read fails.
 * @throws {UnsupportedMarketIrmError} when accruing a supplied or fetched Midnight-liquidity snapshot requires projecting debt on an underlying market with an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the snapshot would overflow a Blue market's uint128 totals.
 * @throws {UnknownMarketAllocationError} when accrual finds a nested Vault V1 withdraw queue entry without allocation state.
 * @throws {InvalidVaultV2MidnightAdapterMarketsError} when accrual finds inconsistent Midnight adapter market IDs or missing market data.
 * @throws {InvalidPositionLossFactorError} when a Midnight market's loss factor is below the position's loss factor during accrual.
 * @throws {InvalidPositionAccrualStateError} when Midnight position inputs violate accrual accounting invariants.
 * @example
 * ```ts
 * import { Token } from "@morpho-org/morpho-sdk/blue/entities";
 * import { prepareVaultV2Redeem, type TransactionPlan } from "@morpho-org/morpho-sdk";
 * import { type Address, createPublicClient, http } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * // Supply a non-zero share owner and its desired redemption shares in share base units.
 * export async function prepareRedeem(account: Address, shares: bigint): Promise<TransactionPlan> {
 *   const client = createPublicClient({ chain: mainnet, transport: http() });
 *   const vault = "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145";
 *   const plan = await prepareVaultV2Redeem(client, {
 *     shareToken: new Token({ address: vault }), chainId: mainnet.id, account, shares, supportSignature: false,
 *   });
 *   // plan: TransactionPlan = { version: 2, chainId: 1, account, expiresAt,
 *   //   steps: [optional unlimited approval, vaultV2Redeem], signatureRequests: [] }.
 *   return plan;
 * }
 * ```
 */
export async function prepareVaultV2Redeem(
  client: Client,
  params: VaultV2RedeemPlanParams,
): Promise<TransactionPlan> {
  const { chainId, shareToken, shares } = params;
  return prepareVaultRedeem(
    {
      client,
      preflight: async (now, chainCheck) => {
        if (shareToken instanceof AccrualVaultV2) {
          validateMidnightVaultRedeem(shareToken, { shares, now });
          return;
        }
        const { midnightAdapterFactory } = getChainAddresses(chainId);
        if (midnightAdapterFactory === undefined) {
          return;
        }
        await chainCheck();
        const liquidityAdapter = await readContract(client, {
          address: shareToken.address,
          abi: vaultV2Abi,
          functionName: 'liquidityAdapter',
        });
        if (liquidityAdapter === zeroAddress) {
          return;
        }
        const isMidnight = await readContract(client, {
          address: midnightAdapterFactory,
          abi: midnightAdapterFactoryAbi,
          functionName: 'isCreated',
          args: [liquidityAdapter],
        }).catch(catchRevertOnly(false));
        if (isMidnight) {
          const vaultData = await fetchAccrualVaultV2(shareToken.address, client);
          validateMidnightVaultRedeem(vaultData, { shares, now });
        }
      },
    },
    { ...params, type: 'vaultV2Redeem' },
  );
}

/** @internal Encodes a redemption from its fixed inputs and referenced share permit. */
export function buildVaultV2Redeem(
  action: Extract<Action, { type: 'vaultV2Redeem' }>,
  requests: readonly SignatureRequest[],
): Readonly<Transaction<VaultV2RedeemAction>> {
  const { chainId, account, vault, shares, ...common } = action.inputs;
  const permit = selectVaultPermit(action, requests);
  return vaultV2Redeem({
    vault: { chainId, address: vault },
    args: {
      ...common,
      shares,
      userAddress: account,
      requirementSignature: permit,
    },
  });
}
