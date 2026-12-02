import { Token } from "@morpho-org/blue-sdk";
import { getPermitTypedData } from "@morpho-org/blue-sdk-viem";
import {
  getChainAddress,
  UnsupportedChainIdError,
} from "@morpho-org/morpho-ts";
import { type Address, type Hex, maxUint256, zeroAddress } from "viem";
import { describe, expect, test } from "vitest";
import {
  BundlesPermitMismatchError,
  NonPositiveInputError,
} from "../types/index.js";
import {
  IncompleteTransactionPlanError,
  TransactionPlanSignatureMismatchError,
} from "./error.js";
import { validateVaultPermitRequest } from "./permit.js";
import type { Action, SignatureRequest } from "./types.js";
import { buildVaultV1Deposit } from "./vaultv1/deposit.js";
import { buildVaultV1InKindRedeem } from "./vaultv1/inKindRedeem.js";
import { buildVaultV1MigrateToV2 } from "./vaultv1/migrateToV2.js";
import { buildVaultV1Redeem } from "./vaultv1/redeem.js";
import { buildVaultV1Withdraw } from "./vaultv1/withdraw.js";
import { buildVaultV2Deposit } from "./vaultv2/deposit.js";
import { buildVaultV2ForceWithdraw } from "./vaultv2/forceWithdraw.js";
import { buildVaultV2InKindRedeem } from "./vaultv2/inKindRedeem.js";
import { buildVaultV2Redeem } from "./vaultv2/redeem.js";
import { buildVaultV2Withdraw } from "./vaultv2/withdraw.js";

const chainId = 1;
const unsupportedChainId = 999_999_999;
const account: Address = "0x0000000000000000000000000000000000000001";
const vault: Address = "0x0000000000000000000000000000000000000002";
const asset: Address = "0x0000000000000000000000000000000000000003";
const sourceVault: Address = "0x0000000000000000000000000000000000000004";
const adapter: Address = "0x0000000000000000000000000000000000000005";
const stranger: Address = "0x0000000000000000000000000000000000000006";
const deadline = 2_000_000_000n;
const id = "permit";
const signature: Hex = `0x${"11".repeat(64)}1b`;
const vaultBundles = getChainAddress(chainId, "bundles.vaultBundlesV1");
const vaultExitBundles = getChainAddress(chainId, "bundles.vaultExitBundlesV1");
const common = {
  chainId,
  account,
  vault,
  deadline,
  referralFeePct: 0n,
  referralFeeRecipient: zeroAddress,
} as const;
const signatureRequestIds = { tokenPermit: id };

type VaultPermitAction = Extract<
  Action,
  {
    readonly type:
      | "vaultV2Deposit"
      | "vaultV1Deposit"
      | "vaultV1Withdraw"
      | "vaultV2Withdraw"
      | "vaultV2Redeem"
      | "vaultV1Redeem"
      | "vaultV2ForceWithdraw"
      | "vaultV1MigrateToV2"
      | "vaultV2InKindRedeem"
      | "vaultV1InKindRedeem";
  }
>;

interface BindingCase {
  readonly name: string;
  readonly action: VaultPermitAction;
  readonly build: (
    action: VaultPermitAction,
    requests: readonly SignatureRequest[],
  ) => unknown;
  readonly spender: Address;
  readonly otherSpender: Address;
  readonly token: Address;
  readonly restore: { readonly amount: bigint; readonly exact: boolean };
  readonly selected: { readonly amount: bigint; readonly exact: boolean };
}

const asBuild =
  <T extends VaultPermitAction>(
    build: (action: T, requests: readonly SignatureRequest[]) => unknown,
  ) =>
  (action: VaultPermitAction, requests: readonly SignatureRequest[]) =>
    build(action as T, requests);

const cases: readonly BindingCase[] = [
  {
    name: "vaultV2Deposit",
    action: {
      type: "vaultV2Deposit",
      inputs: { ...common, asset, assets: 10n, maxSharePrice: 10n ** 27n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV2Deposit),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: asset,
    restore: { amount: 10n, exact: true },
    selected: { amount: 10n, exact: true },
  },
  {
    name: "vaultV1Deposit",
    action: {
      type: "vaultV1Deposit",
      inputs: { ...common, asset, assets: 10n, maxSharePrice: 10n ** 27n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV1Deposit),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: asset,
    restore: { amount: 10n, exact: true },
    selected: { amount: 10n, exact: true },
  },
  {
    name: "vaultV1Withdraw",
    action: {
      type: "vaultV1Withdraw",
      inputs: { ...common, assets: 7n, requiredShareAllowance: 10n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV1Withdraw),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: vault,
    restore: { amount: 10n, exact: false },
    selected: { amount: 10n, exact: false },
  },
  {
    name: "vaultV2Withdraw",
    action: {
      type: "vaultV2Withdraw",
      inputs: { ...common, assets: 7n, requiredShareAllowance: 10n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV2Withdraw),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: vault,
    restore: { amount: 10n, exact: false },
    selected: { amount: 10n, exact: false },
  },
  {
    name: "vaultV2Redeem",
    action: {
      type: "vaultV2Redeem",
      inputs: { ...common, shares: 10n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV2Redeem),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: vault,
    restore: { amount: 10n, exact: false },
    selected: { amount: 10n, exact: false },
  },
  {
    name: "vaultV1Redeem",
    action: {
      type: "vaultV1Redeem",
      inputs: { ...common, shares: 10n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV1Redeem),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: vault,
    restore: { amount: 10n, exact: false },
    selected: { amount: 10n, exact: false },
  },
  {
    name: "vaultV2ForceWithdraw",
    action: {
      type: "vaultV2ForceWithdraw",
      inputs: { ...common, adapter, assets: 7n, minSharePriceE27: 1n },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV2ForceWithdraw),
    spender: vaultExitBundles,
    otherSpender: vaultBundles,
    token: vault,
    restore: { amount: maxUint256, exact: true },
    selected: { amount: maxUint256, exact: false },
  },
  {
    name: "vaultV1MigrateToV2",
    action: {
      type: "vaultV1MigrateToV2",
      inputs: {
        ...common,
        assets: 7n,
        sourceVault,
        targetVault: vault,
        asset,
        maxSharePrice: 10n ** 27n,
        requiredShareAllowance: 10n,
      },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV1MigrateToV2),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: sourceVault,
    restore: { amount: 10n, exact: false },
    selected: { amount: 10n, exact: false },
  },
  {
    name: "vaultV2InKindRedeem",
    action: {
      type: "vaultV2InKindRedeem",
      inputs: {
        chainId,
        account,
        vault,
        adapter,
        assets: 7n,
        deadline,
        marketParamsList: [],
      },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV2InKindRedeem),
    spender: vaultExitBundles,
    otherSpender: vaultBundles,
    token: vault,
    restore: { amount: maxUint256, exact: true },
    selected: { amount: maxUint256, exact: false },
  },
  {
    name: "vaultV1InKindRedeem",
    action: {
      type: "vaultV1InKindRedeem",
      inputs: {
        chainId,
        account,
        vault,
        assets: 7n,
        deadline,
        marketParamsList: [],
      },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV1InKindRedeem),
    spender: vaultExitBundles,
    otherSpender: vaultBundles,
    token: vault,
    restore: { amount: maxUint256, exact: true },
    selected: { amount: maxUint256, exact: false },
  },
];

const nativeCases: readonly BindingCase[] = [
  {
    name: "vaultV2Deposit (native)",
    action: {
      type: "vaultV2Deposit",
      inputs: {
        ...common,
        asset,
        nativeAssets: 10n,
        maxSharePrice: 10n ** 27n,
      },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV2Deposit),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: asset,
    restore: { amount: 10n, exact: true },
    selected: { amount: 10n, exact: true },
  },
  {
    name: "vaultV1Deposit (native)",
    action: {
      type: "vaultV1Deposit",
      inputs: {
        ...common,
        asset,
        nativeAssets: 10n,
        maxSharePrice: 10n ** 27n,
      },
      signatureRequestIds,
    },
    build: asBuild(buildVaultV1Deposit),
    spender: vaultBundles,
    otherSpender: vaultExitBundles,
    token: asset,
    restore: { amount: 10n, exact: true },
    selected: { amount: 10n, exact: true },
  },
];

const permitRequest = ({
  token,
  spender,
  amount,
  permitDeadline = deadline,
  domainChainId = chainId,
  signed = false,
}: {
  readonly token: Address;
  readonly spender: Address;
  readonly amount: bigint;
  readonly permitDeadline?: bigint;
  readonly domainChainId?: number;
  readonly signed?: boolean;
}): SignatureRequest => ({
  id,
  kind: "permit",
  args: { spender, amount, nonce: 0n, deadline: permitDeadline },
  typedData: getPermitTypedData(
    {
      erc20: new Token({ address: token, name: "Token" }),
      owner: account,
      spender,
      allowance: amount,
      nonce: 0n,
      deadline: permitDeadline,
    },
    domainChainId,
  ),
  ...(signed && { signature }),
});

const withInputs = (
  action: VaultPermitAction,
  inputs: Record<string, unknown>,
): VaultPermitAction =>
  ({ ...action, inputs: { ...action.inputs, ...inputs } }) as VaultPermitAction;

const withIds = (
  action: VaultPermitAction,
  ids: { readonly tokenPermit?: string },
): VaultPermitAction => ({ ...action, signatureRequestIds: ids });

const asAuthorization = (request: SignatureRequest) =>
  ({ ...request, kind: "morphoAuthorization" }) as unknown as SignatureRequest;

const expected = (error: Error) => ({
  class: error.constructor,
  fields: { ...error },
});

const outcome = (run: () => unknown) => {
  try {
    run();
    return "accepted";
  } catch (error) {
    return error instanceof Error ? expected(error) : { thrown: error };
  }
};

const mismatch = (field: string) =>
  expected(new TransactionPlanSignatureMismatchError(id, field));

describe("validateVaultPermitRequest", () => {
  test.each(cases)("$name binds bundler, token and amount", (binding) => {
    const { action, spender, otherSpender, token, restore } = binding;
    const validate = (request: SignatureRequest, target = action) =>
      outcome(() => validateVaultPermitRequest(request, target));
    const permit = (amount = restore.amount) =>
      permitRequest({ token, spender, amount });
    const unsupported = withInputs(action, { chainId: unsupportedChainId });

    expect(validate(permit())).toBe("accepted");
    expect(validate(permit(), withIds(action, {}))).toStrictEqual(
      mismatch("reference"),
    );
    expect(
      validate(permit(), withIds(action, { tokenPermit: "other" })),
    ).toStrictEqual(mismatch("reference"));
    expect(validate(asAuthorization(permit()))).toStrictEqual(
      mismatch("reference"),
    );
    expect(
      validate(
        permitRequest({ token, spender: otherSpender, amount: restore.amount }),
      ),
    ).toStrictEqual(mismatch("message.spender"));
    expect(
      validate(
        permitRequest({ token: stranger, spender, amount: restore.amount }),
      ),
    ).toStrictEqual(mismatch("domain.verifyingContract"));
    expect(
      validate(
        permitRequest({
          token,
          spender,
          amount: restore.amount,
          domainChainId: 10,
        }),
      ),
    ).toStrictEqual(mismatch("domain.chainId"));
    expect(
      validate(
        permitRequest({
          token,
          spender,
          amount: restore.amount,
          permitDeadline: deadline + 1n,
        }),
      ),
    ).toStrictEqual(mismatch("args.deadline"));
    expect(validate(permit(restore.amount - 1n))).toStrictEqual(
      mismatch("value"),
    );
    if (restore.amount < maxUint256) {
      expect(validate(permit(restore.amount + 1n))).toStrictEqual(
        restore.exact ? mismatch("value") : "accepted",
      );
    }
    expect(validate(asAuthorization(permit()), unsupported)).toStrictEqual(
      mismatch("reference"),
    );
    expect(
      validate(permit(), withIds(unsupported, { tokenPermit: "other" })),
    ).toStrictEqual(mismatch("reference"));
    expect(validate(permit(), unsupported)).toStrictEqual(
      expected(new UnsupportedChainIdError(unsupportedChainId)),
    );
  });

  test.each(nativeCases)(
    "$name binds the stored ERC-20 assets only",
    ({ action, spender, token }) => {
      expect(
        outcome(() =>
          validateVaultPermitRequest(
            permitRequest({ token, spender, amount: 10n }),
            action,
          ),
        ),
      ).toStrictEqual(mismatch("value"));
    },
  );

  test.each([
    {
      type: "erc20Approval",
      inputs: {
        chainId,
        account,
        token: asset,
        spender: vaultBundles,
        assets: 10n,
      },
    },
    {
      type: "vaultV2ForceRedeem",
      inputs: {
        chainId,
        account,
        vault,
        redeem: { shares: 1n },
        deallocations: [],
      },
    },
    {
      type: "blueSupply",
      inputs: {
        ...common,
        marketParams: {
          loanToken: asset,
          collateralToken: asset,
          oracle: asset,
          irm: asset,
          lltv: 0n,
        },
        assets: 10n,
      },
      signatureRequestIds,
    },
  ] as const satisfies readonly Action[])(
    "rejects $type as a reference mismatch",
    (action) => {
      expect(
        outcome(() =>
          validateVaultPermitRequest(
            permitRequest({ token: asset, spender: vaultBundles, amount: 10n }),
            action,
          ),
        ),
      ).toStrictEqual(mismatch("reference"));
    },
  );
});

describe("vault build permit selection", () => {
  test.each([...cases, ...nativeCases])(
    "$name selects its permit",
    (binding) => {
      const { action, build, spender, otherSpender, token, selected } = binding;
      const run = (requests: readonly SignatureRequest[], target = action) =>
        outcome(() => build(target, requests));
      const signed = ({
        amount = selected.amount,
        permitSpender = spender,
        permitDeadline = deadline,
      }: {
        readonly amount?: bigint;
        readonly permitSpender?: Address;
        readonly permitDeadline?: bigint;
      } = {}) =>
        permitRequest({
          token,
          spender: permitSpender,
          amount,
          permitDeadline,
          signed: true,
        });
      const unsupported = withInputs(action, { chainId: unsupportedChainId });
      const incomplete = expected(new IncompleteTransactionPlanError(id));

      expect(run([])).toStrictEqual(incomplete);
      expect(
        run([permitRequest({ token, spender, amount: selected.amount })]),
      ).toStrictEqual(incomplete);
      expect(run([asAuthorization(signed())])).toStrictEqual(
        mismatch("reference"),
      );
      expect(run([], unsupported)).toStrictEqual(incomplete);
      expect(run([asAuthorization(signed())], unsupported)).toStrictEqual(
        mismatch("reference"),
      );
      expect(run([signed()], unsupported)).toStrictEqual(
        expected(new UnsupportedChainIdError(unsupportedChainId)),
      );
      expect(run([signed({ permitSpender: otherSpender })])).toStrictEqual(
        expected(
          new BundlesPermitMismatchError({
            field: "spender",
            expected: spender,
            actual: otherSpender,
          }),
        ),
      );
      expect(run([signed({ amount: selected.amount - 1n })])).toStrictEqual(
        expected(
          new BundlesPermitMismatchError({
            field: "amount",
            expected: selected.exact
              ? String(selected.amount)
              : `at least ${selected.amount}`,
            actual: String(selected.amount - 1n),
          }),
        ),
      );
      if (selected.exact) {
        expect(run([signed({ amount: selected.amount + 1n })])).toStrictEqual(
          expected(
            new BundlesPermitMismatchError({
              field: "amount",
              expected: String(selected.amount),
              actual: String(selected.amount + 1n),
            }),
          ),
        );
      }
      expect(run([signed({ permitDeadline: deadline + 1n })])).toStrictEqual(
        expected(
          new BundlesPermitMismatchError({
            field: "deadline",
            expected: String(deadline),
            actual: String(deadline + 1n),
          }),
        ),
      );
    },
  );

  test("vaultV2ForceWithdraw checks its share-price floor before the permit", () => {
    const forceWithdraw = cases.find(
      ({ name }) => name === "vaultV2ForceWithdraw",
    )!;
    expect(
      outcome(() =>
        forceWithdraw.build(
          withInputs(forceWithdraw.action, { minSharePriceE27: 0n }),
          [],
        ),
      ),
    ).toStrictEqual(
      expected(new NonPositiveInputError("minSharePriceE27", 0n)),
    );
  });
});
