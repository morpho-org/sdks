import { type Address, maxUint256 } from "viem";
import type { Action } from "./types.js";

const VAULT_PERMIT_ACTION_TYPES = [
  "vaultV2Deposit",
  "vaultV1Deposit",
  "vaultV1Withdraw",
  "vaultV2Withdraw",
  "vaultV2Redeem",
  "vaultV1Redeem",
  "vaultV2ForceWithdraw",
  "vaultV1MigrateToV2",
  "vaultV2InKindRedeem",
  "vaultV1InKindRedeem",
] as const;

/** @internal Vault actions whose step pulls a token through a bundle and may consume a permit. */
export type VaultPermitAction = Extract<
  Action,
  { readonly type: (typeof VAULT_PERMIT_ACTION_TYPES)[number] }
>;

/**
 * @internal The bundle, signed token and amounts a vault action's token permit must match.
 * `restore` binds the stored signing payload; `build` is what the bundle pull selects, which differs
 * from `restore` for deposits (`assets` versus `assets ?? nativeAssets`).
 */
export interface VaultPermitBinding {
  readonly bundler: "bundles.vaultBundlesV1" | "bundles.vaultExitBundlesV1";
  readonly asset: Address;
  readonly restore: {
    readonly amount: bigint | undefined;
    readonly exact: boolean;
  };
  readonly build: {
    readonly amount: bigint;
    readonly pull: "token" | "shares";
  };
}

/** @internal Whether the action is one of the vault actions a token permit can fund. */
export function isVaultPermitAction(
  action: Action,
): action is VaultPermitAction {
  return (VAULT_PERMIT_ACTION_TYPES as readonly string[]).includes(action.type);
}

/** @internal Reads the permit binding from the vault action's stored inputs. */
export function getVaultPermitBinding(
  action: VaultPermitAction,
): VaultPermitBinding {
  switch (action.type) {
    case "vaultV2Deposit":
    case "vaultV1Deposit":
      return {
        bundler: "bundles.vaultBundlesV1",
        asset: action.inputs.asset,
        restore: { amount: action.inputs.assets, exact: true },
        build: {
          amount: action.inputs.assets ?? action.inputs.nativeAssets,
          pull: "token",
        },
      };
    case "vaultV1Withdraw":
    case "vaultV2Withdraw":
      return {
        bundler: "bundles.vaultBundlesV1",
        asset: action.inputs.vault,
        restore: { amount: action.inputs.requiredShareAllowance, exact: false },
        build: { amount: action.inputs.requiredShareAllowance, pull: "shares" },
      };
    case "vaultV2Redeem":
    case "vaultV1Redeem":
      return {
        bundler: "bundles.vaultBundlesV1",
        asset: action.inputs.vault,
        restore: { amount: action.inputs.shares, exact: false },
        build: { amount: action.inputs.shares, pull: "shares" },
      };
    case "vaultV1MigrateToV2":
      return {
        bundler: "bundles.vaultBundlesV1",
        asset: action.inputs.sourceVault,
        restore: { amount: action.inputs.requiredShareAllowance, exact: false },
        build: { amount: action.inputs.requiredShareAllowance, pull: "shares" },
      };
    case "vaultV2ForceWithdraw":
    case "vaultV2InKindRedeem":
    case "vaultV1InKindRedeem":
      return {
        bundler: "bundles.vaultExitBundlesV1",
        asset: action.inputs.vault,
        restore: { amount: maxUint256, exact: true },
        build: { amount: maxUint256, pull: "shares" },
      };
  }
}
