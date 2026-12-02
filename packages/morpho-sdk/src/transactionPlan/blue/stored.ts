import { InvalidTransactionPlanError } from "../error.js";
import { getPlanObject, validatePlanFields } from "../validation.js";

/** @internal The stored BlueBundlesV1 deadline and referral fields, in their validation order. */
export const BUNDLES_COMMON_FIELDS = {
  deadline: "uint256 bigint",
  referralFeePct: "uint256 bigint",
  referralFeeRecipient: "address",
} as const;

const MARKET_PARAMS_FIELDS = {
  loanToken: "address",
  collateralToken: "address",
  oracle: "address",
  irm: "address",
  lltv: "uint256 bigint",
} as const;

/** @internal Validates a stored five-field Blue market tuple at `path`. */
export function validateStoredBlueMarketParams(
  value: unknown,
  path: string,
): void {
  validatePlanFields(getPlanObject(value, path), {
    path,
    fields: MARKET_PARAMS_FIELDS,
  });
}

/** @internal Validates a stored Blue market tuple that also carries its 32-byte market ID. */
export function validateStoredBlueMarket(value: unknown, path: string): void {
  const market = getPlanObject(value, path);
  validatePlanFields(market, {
    path,
    fields: { id: "hex", ...MARKET_PARAMS_FIELDS },
  });
  if (typeof market.id !== "string" || market.id.length !== 66) {
    throw new InvalidTransactionPlanError({
      path: `${path}.id`,
      reason: "expected a 32-byte market ID",
    });
  }
}

/**
 * @internal Validates stored Vault V2 reallocations at `path`, checking each source market tuple
 * with `marketParams`.
 */
export function validateStoredReallocations(
  reallocations: readonly unknown[],
  {
    path,
    marketParams,
  }: {
    readonly path: string;
    readonly marketParams: (value: unknown, path: string) => void;
  },
): void {
  for (const [index, value] of reallocations.entries()) {
    const entryPath = `${path}[${index}]`;
    const entry = getPlanObject(value, entryPath);
    validatePlanFields(entry, {
      path: entryPath,
      fields: {
        vault: "address",
        assets: "uint256 bigint",
        penalty: "uint256 bigint",
      },
    });
    validatePlanFields(getPlanObject(entry.to, `${entryPath}.to`), {
      path: `${entryPath}.to`,
      fields: { adapter: "address" },
    });
    const from = getPlanObject(entry.from, `${entryPath}.from`);
    if (from.type === "idle") {
      continue;
    }
    if (from.type !== "market") {
      throw new InvalidTransactionPlanError({
        path: `${entryPath}.from.type`,
        reason: "expected market or idle",
      });
    }
    validatePlanFields(from, {
      path: `${entryPath}.from`,
      fields: { adapter: "address" },
    });
    marketParams(from.marketParams, `${entryPath}.from.marketParams`);
  }
}

/** @internal Builds an action's role map with only the roles that reference a request, in argument order. */
export function signatureRoles({
  tokenPermit,
  morphoAuthorization,
}: {
  readonly tokenPermit?: string;
  readonly morphoAuthorization?: string;
}) {
  return {
    ...(tokenPermit !== undefined && { tokenPermit }),
    ...(morphoAuthorization !== undefined && { morphoAuthorization }),
  };
}
