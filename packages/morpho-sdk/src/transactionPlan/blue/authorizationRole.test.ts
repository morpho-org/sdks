import { Token } from "@morpho-org/blue-sdk";
import { getPermitTypedData } from "@morpho-org/blue-sdk-viem";
import { getChainAddress } from "@morpho-org/morpho-ts";
import { toHex, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, test } from "vitest";
import { TransactionPlanSignatureMismatchError } from "../error.js";
import {
  buildTransaction,
  buildTransactions,
  getPendingSignatureRequests,
} from "../plan.js";
import type { Action, SignatureRequest, TransactionPlan } from "../types.js";

const account = privateKeyToAccount(toHex(1n, { size: 32 })).address;
const expiresAt = 2_000_000_000;
const deadline = BigInt(expiresAt);
const permitArgs = {
  spender: getChainAddress(1, "bundles.blueBundlesV1"),
  amount: 1n,
  deadline,
  nonce: 0n,
};
const permit: SignatureRequest = {
  id: "request",
  kind: "permit",
  args: permitArgs,
  typedData: getPermitTypedData(
    {
      erc20: new Token({ address: zeroAddress, name: "Token" }),
      owner: account,
      allowance: permitArgs.amount,
      ...permitArgs,
    },
    1,
  ),
  signature: `0x${"ab".repeat(65)}`,
};

const planReferencing = (
  type: Action["type"],
  signatureRequestIds: Record<string, string>,
) => {
  const step = {
    id: type,
    label: type,
    action: {
      type,
      inputs: {
        chainId: 1,
        account,
        deadline,
        authorizationNonce: 0n,
        collateralAssets: 1n,
      },
      signatureRequestIds,
    } as unknown as Action,
  };
  const plan: TransactionPlan = {
    version: 2,
    chainId: 1,
    account,
    expiresAt,
    steps: [step],
    signatureRequests: [permit],
  };
  return { plan, step };
};

const expectReferenceMismatch = (run: () => unknown) => {
  const error = (() => {
    try {
      run();
    } catch (thrown) {
      return thrown;
    }
  })();
  expect(error).toBeInstanceOf(TransactionPlanSignatureMismatchError);
  expect(error).toMatchObject({ id: permit.id, field: "reference" });
};

describe("build-time Morpho authorization reconstruction", () => {
  test.each([
    "blueBorrow",
    "blueWithdraw",
    "blueWithdrawCollateral",
    "blueSupplyCollateralBorrow",
    "blueRepayWithdrawCollateral",
    "blueRefinance",
  ] as const)(
    "error: %s rejects a signed permit in the authorization role before encoding",
    (type) => {
      const { plan, step } = planReferencing(type, {
        morphoAuthorization: permit.id,
      });
      expectReferenceMismatch(() => getPendingSignatureRequests(plan));
      expectReferenceMismatch(() => buildTransaction(plan, step));
      expectReferenceMismatch(() => buildTransactions(plan));
      expectReferenceMismatch(() =>
        buildTransaction({ ...plan, steps: [] }, step),
      );
    },
  );

  test.each([
    "blueSupplyCollateralBorrow",
    "blueRepayWithdrawCollateral",
  ] as const)(
    "error: %s rejects one signed permit in both roles before encoding",
    (type) => {
      const { plan, step } = planReferencing(type, {
        tokenPermit: permit.id,
        morphoAuthorization: permit.id,
      });
      expectReferenceMismatch(() => getPendingSignatureRequests(plan));
      expectReferenceMismatch(() => buildTransaction(plan, step));
      expectReferenceMismatch(() => buildTransactions(plan));
    },
  );
});
