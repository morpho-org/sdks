import {
  DEFAULT_SLIPPAGE_TOLERANCE,
  type MarketId,
  MathLib,
} from "@morpho-org/blue-sdk";
import { MarketUtils as MidnightMarketUtils } from "@morpho-org/morpho-sdk/midnight/utils";
import { deepFreeze } from "@morpho-org/morpho-ts";
import {
  type Address,
  type BlockTag,
  getAddress,
  type Hex,
  isAddress,
  isAddressEqual,
  isHex,
  maxUint256,
  zeroAddress,
} from "viem";
import type {
  Eip712Domain,
  Eip712Field,
  SimulationAuthorization,
} from "../../authorizations.js";
import { SimulationValidationError } from "../../errors.js";
import {
  type ApprovalLimit,
  type CheckedInputOperationLimit,
  type CheckedOperationLimit,
  type ForceExitDeallocationQuote,
  INACTIVE_LEG_CAP,
  type InKindPositionQuote,
  type LeverageOperationLimit,
  MIDNIGHT_MARKET_INPUT_OPERATION_TYPES,
  type MidnightAdapterBuyFundingWithdrawal,
  type MidnightCollateralAmount,
  type MidnightMarketStruct,
  type OperationLimit,
  type OperationType,
  QUOTE_FIELD_DIRECTION,
  REALLOCATION_PENALTY_TYPES,
  type ScalarQuoteField,
  type SimulationLimits,
  type SlippageQuote,
} from "../../limits.js";
import {
  SIMULATION_MODES,
  type SimulateInputParams,
  type SimulationMode,
  type SimulationStateOverrides,
  type StateBlock,
} from "../../params.js";
import type { Assertion, LogAssertion } from "../../types.js";
import {
  operationMeasurementPlan,
  positionBoundsMarketField,
  sharePriceMeasurement,
} from "../measurement-plan.js";
import { parseEffects } from "./effects.js";
import { INPUT_FIELDS, validateOperationInputs } from "./operation-inputs.js";
import {
  isLeverageOperationType,
  parseLeverageLimit,
} from "./parse-leverage.js";

/** A normalized user transaction: checksummed addresses, `value` defaulted to `0n`.
 * @internal
 */
export interface ParsedTransaction {
  readonly from: Address;
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
  readonly assertBefore?: readonly Assertion[];
  readonly assertAfter?: readonly Assertion[];
  readonly assertLogs?: readonly LogAssertion[];
}

type CheckedLimit = CheckedOperationLimit | CheckedInputOperationLimit;

/** An operation whose collateral supply quote has been validated. @internal */
type ParsedCollateralTakeBorrowLimit = Extract<
  CheckedLimit,
  { readonly type: "midnightSupplyCollateralTakeBorrow" }
> & {
  readonly quote: SlippageQuote & {
    readonly assetsReceived: bigint;
    readonly collateralSupplies: readonly [
      MidnightCollateralAmount,
      ...MidnightCollateralAmount[],
    ];
  };
};

/** A batch whose non-empty collateral supply quote has been validated. @internal */
type ParsedCollateralSupplyBatchLimit = Extract<
  CheckedLimit,
  { readonly type: "midnightSupplyCollateralBatch" }
> & {
  readonly quote: SlippageQuote & {
    readonly collateralSupplies: readonly [
      MidnightCollateralAmount,
      ...MidnightCollateralAmount[],
    ];
  };
};

/**
 * Validated operation limits with parser-established quote sides and
 * `slippageTolerance` defaulted to `DEFAULT_SLIPPAGE_TOLERANCE`.
 * @internal
 */
export type ParsedOperationLimit = (
  | Exclude<
      CheckedLimit,
      {
        readonly type:
          | "midnightSupplyCollateralTakeBorrow"
          | "midnightSupplyCollateralBatch";
      }
    >
  | ParsedCollateralTakeBorrowLimit
  | ParsedCollateralSupplyBatchLimit
) & {
  readonly derivedFields?: readonly ScalarQuoteField[];
  readonly exactFields?: readonly ScalarQuoteField[];
  readonly inactiveFields?: readonly ScalarQuoteField[];
};

declare const parsedRequestBrand: unique symbol;

/** The output of {@link parseRequest}: the caller's input validated, checksummed and defaulted.
 *
 * The brand rejects hand-built object literals, but a spread copy keeps it, so a modified copy
 * still type-checks. Pass any modified request data through {@link parseRequest} again.
 * @internal
 */
export interface ParsedRequest {
  readonly [parsedRequestBrand]: true;
  readonly owner: Address;
  readonly chainId: number;
  readonly mode: SimulationMode;
  readonly transactions: readonly [ParsedTransaction, ...ParsedTransaction[]];
  /** Pending preview permissions or final-mode signed requests to check. */
  readonly authorizations: readonly SimulationAuthorization[];
  readonly blockNumber?: bigint | Exclude<BlockTag, "pending">;
  readonly block?: StateBlock;
  readonly stateOverrides?: SimulationStateOverrides;
  /** `"none"` when the caller explicitly opted out of every check. */
  readonly limits:
    | (Omit<SimulationLimits, "operations"> & {
        readonly operations: readonly ParsedOperationLimit[];
        /** The request's ZeroExLeverageBundlesV1 operation, its only operation when present. */
        readonly leverage?: LeverageOperationLimit;
      })
    | "none";
}

// `input` is the typed public request, but JS callers can still pass wrong
// values: every scalar is checked at runtime and reports into `fieldErrors`.

const readField = (object: object, key: string): unknown =>
  Reflect.get(object, key);

const isRecord = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// "pending" is rejected: only canonical (mined) blocks can be pinned.
const BLOCK_TAGS = ["latest", "earliest", "safe", "finalized"] as const;

const ERC2612_PERMIT_FIELDS = [
  { name: "owner", type: "address" },
  { name: "spender", type: "address" },
  { name: "value", type: "uint256" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint256" },
] as const;

const PERMIT2_TRANSFER_FIELDS = [
  { name: "permitted", type: "TokenPermissions" },
  { name: "spender", type: "address" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint256" },
] as const;

const PERMIT2_TOKEN_PERMISSIONS_FIELDS = [
  { name: "token", type: "address" },
  { name: "amount", type: "uint256" },
] as const;

const BLUE_AUTHORIZATION_FIELDS = [
  { name: "authorizer", type: "address" },
  { name: "authorized", type: "address" },
  { name: "isAuthorized", type: "bool" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint256" },
] as const;

interface FieldChecks {
  readonly errors: string[];
  address(value: unknown, path: string): Address | undefined;
  hex(value: unknown, path: string): Hex | undefined;
  bytes32(value: unknown, path: string): Hex | undefined;
  marketId(value: unknown, path: string): MarketId | undefined;
  uint256(value: unknown, path: string): bigint | undefined;
  bool(value: unknown, path: string): boolean | undefined;
  nonNegInt(value: unknown, path: string): number | undefined;
  keys(
    value: unknown,
    args: { readonly allow: readonly string[]; readonly path: string },
  ): void;
  assertion(value: unknown, path: string): Assertion | undefined;
  assertions(value: unknown, path: string): readonly Assertion[] | undefined;
  logAssertion(value: unknown, path: string): LogAssertion | undefined;
  logAssertions(
    value: unknown,
    path: string,
  ): readonly LogAssertion[] | undefined;
  domain(value: unknown, path: string): Eip712Domain | undefined;
  fields(args: {
    readonly actual: unknown;
    readonly expected: readonly {
      readonly name: string;
      readonly type: string;
    }[];
    readonly path: string;
  }): readonly Eip712Field[] | undefined;
  authorization(
    value: unknown,
    path: string,
  ): SimulationAuthorization | undefined;
  approvalLimit(value: unknown, path: string): ApprovalLimit | undefined;
  operation(value: unknown, path: string): ParsedOperationLimit | undefined;
}

const DOMAIN_KEYS = [
  "name",
  "version",
  "chainId",
  "verifyingContract",
  "salt",
] as const;
const TYPED_DATA_KEYS = ["domain", "primaryType", "types", "message"] as const;
const ERC2612_MESSAGE_KEYS = ERC2612_PERMIT_FIELDS.map((field) => field.name);
const PERMIT2_MESSAGE_KEYS = PERMIT2_TRANSFER_FIELDS.map((field) => field.name);
const PERMIT2_PERMITTED_KEYS = ["token", "amount"] as const;
const BLUE_AUTHORIZATION_MESSAGE_KEYS = BLUE_AUTHORIZATION_FIELDS.map(
  (field) => field.name,
);
const TRANSACTION_KEYS = [
  "from",
  "to",
  "data",
  "value",
  "assertBefore",
  "assertAfter",
  "assertLogs",
] as const;
const POSITION_BOUNDS_FIELDS = [
  "maxBorrowShares",
  "minSupplyShares",
  "minCollateral",
] as const;
const MIDNIGHT_POSITION_BOUNDS_FIELDS = ["maxCredit"] as const;
const MIDNIGHT_DEBT_POSITION_BOUNDS_FIELDS = [
  "maxDebt",
  "maxCollateral",
] as const;
const BLOCK_KEYS = ["number", "hash", "timestamp"] as const;
const LIMITS_KEYS = ["operations", "approvals", "effects"] as const;
const AUTHORIZATION_KEYS: Readonly<Record<string, readonly string[]>> = {
  erc20Approval: ["type", "token", "owner", "spender", "amount"],
  erc2612Permit: ["type", "typedData"],
  permit2SignatureTransfer: ["type", "owner", "typedData"],
  blueAuthorization: ["type", "authorizer", "authorized", "isAuthorized"],
  blueAuthorizationSignature: ["type", "typedData"],
  midnightAuthorizationSignature: ["type", "typedData"],
};

/** Field validators closing over one `errors` accumulator. @internal */
const createChecks = (): FieldChecks => {
  const errors: string[] = [];

  const check: FieldChecks = {
    errors,

    ...createScalarChecks(errors),

    assertion: (value, path) => {
      if (!isRecord(value)) {
        errors.push(`${path}: must be an object`);
        return undefined;
      }
      check.keys(value, { allow: ["to", "data", "check"], path });
      const rawTo = readField(value, "to");
      const to = check.address(rawTo, `${path}.to`);
      const data = check.hex(readField(value, "data"), `${path}.data`);
      const assertionCheck = readField(value, "check");
      if (typeof assertionCheck !== "function") {
        errors.push(`${path}.check: must be a function`);
      }
      return to === undefined ||
        data === undefined ||
        typeof assertionCheck !== "function"
        ? undefined
        : {
            to: rawTo as Address,
            data,
            check: assertionCheck as Assertion["check"],
          };
    },

    assertions: (value, path) => {
      if (!Array.isArray(value)) {
        errors.push(`${path}: must be an array`);
        return undefined;
      }
      if (value.length === 0) {
        return undefined;
      }
      return value
        .map((assertion, index) =>
          check.assertion(assertion, `${path}[${index}]`),
        )
        .filter((assertion): assertion is Assertion => assertion !== undefined);
    },

    logAssertion: (value, path) => {
      if (!isRecord(value)) {
        errors.push(`${path}: must be an object`);
        return undefined;
      }
      check.keys(value, { allow: ["check"], path });
      const assertionCheck = readField(value, "check");
      if (typeof assertionCheck !== "function") {
        errors.push(`${path}.check: must be a function`);
      }
      return typeof assertionCheck === "function"
        ? { check: assertionCheck as LogAssertion["check"] }
        : undefined;
    },

    logAssertions: (value, path) => {
      if (!Array.isArray(value)) {
        errors.push(`${path}: must be an array`);
        return undefined;
      }
      if (value.length === 0) {
        return undefined;
      }
      return value
        .map((assertion, index) =>
          check.logAssertion(assertion, `${path}[${index}]`),
        )
        .filter(
          (assertion): assertion is LogAssertion => assertion !== undefined,
        );
    },

    domain: (value, path) => parseDomain(check, { domain: value, path }),

    fields: ({ actual, expected, path }) => {
      const fields = actual as readonly Eip712Field[] | undefined;
      const equal =
        Array.isArray(fields) &&
        fields.length === expected.length &&
        expected.every(
          (field, i) =>
            fields[i]?.name === field.name && fields[i]?.type === field.type,
        );
      if (!equal) {
        errors.push(
          `${path}: must list exactly ${expected.map((f) => `${f.name}: ${f.type}`).join(", ")}`,
        );
        return undefined;
      }
      return fields;
    },

    authorization: (value, path) =>
      parseAuthorization(check, { authorization: value, path }),
    approvalLimit: (value, path) =>
      parseApprovalLimit(check, { approval: value, path }),
    operation: (value, path) =>
      parseOperationLimit(check, { operation: value, path }),
  };
  return check;
};

function createScalarChecks(
  errors: string[],
): Pick<
  FieldChecks,
  | "address"
  | "hex"
  | "bytes32"
  | "marketId"
  | "uint256"
  | "bool"
  | "nonNegInt"
  | "keys"
> {
  const check: Pick<
    FieldChecks,
    | "address"
    | "hex"
    | "bytes32"
    | "marketId"
    | "uint256"
    | "bool"
    | "nonNegInt"
    | "keys"
  > = {
    address: (value, path) => {
      if (typeof value === "string" && isAddress(value)) {
        return getAddress(value);
      }
      errors.push(`${path}: must be a valid address`);
      return undefined;
    },

    hex: (value, path) => {
      if (isHex(value)) {
        return value;
      }
      errors.push(`${path}: must be a hex data`);
      return undefined;
    },

    bytes32: (value, path) => {
      if (typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value)) {
        return value as Hex;
      }
      errors.push(`${path}: must be 32-byte hex`);
      return undefined;
    },

    marketId: (value, path) => {
      const id = check.bytes32(value, path);
      return id === undefined ? undefined : (id as MarketId);
    },

    uint256: (value, path) => {
      if (typeof value !== "bigint") {
        errors.push(`${path}: must be a bigint`);
        return undefined;
      }
      if (value < 0n) {
        errors.push(`${path}: must be non-negative`);
        return undefined;
      }
      if (value > maxUint256) {
        errors.push(`${path}: exceeds uint256`);
        return undefined;
      }
      return value;
    },

    bool: (value, path) => {
      if (typeof value === "boolean") {
        return value;
      }
      errors.push(`${path}: must be a boolean`);
      return undefined;
    },

    nonNegInt: (value, path) => {
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        Number.isSafeInteger(value) &&
        value >= 0
      ) {
        return value;
      }
      errors.push(`${path}: must be a non-negative integer`);
      return undefined;
    },

    keys: (value, { allow, path }) => {
      if (!isRecord(value)) {
        return;
      }
      for (const key of Object.keys(value)) {
        if (!allow.includes(key)) {
          errors.push(`${path}.${key}: unknown field`);
        }
      }
    },
  };
  return check;
}

function parseDomain(
  check: FieldChecks,
  { domain, path }: { readonly domain: unknown; readonly path: string },
): Eip712Domain | undefined {
  const { errors } = check;
  if (!isRecord(domain)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  check.keys(domain, {
    allow: DOMAIN_KEYS,
    path,
  });
  const name = readField(domain, "name");
  if (name !== undefined && typeof name !== "string") {
    errors.push(`${path}.name: must be a string`);
  }
  const version = readField(domain, "version");
  if (version !== undefined && typeof version !== "string") {
    errors.push(`${path}.version: must be a string`);
  }
  const chainId = readField(domain, "chainId");
  const validChainId =
    (typeof chainId === "number" && Number.isInteger(chainId) && chainId > 0) ||
    (typeof chainId === "bigint" && chainId >= 0n && chainId <= maxUint256);
  if (!validChainId) {
    errors.push(`${path}.chainId: must be a positive integer or uint256`);
  }
  const verifyingContract = check.address(
    readField(domain, "verifyingContract"),
    `${path}.verifyingContract`,
  );
  const rawSalt = readField(domain, "salt");
  const salt =
    rawSalt === undefined ? undefined : check.bytes32(rawSalt, `${path}.salt`);
  if (!validChainId || verifyingContract === undefined) {
    return undefined;
  }
  return {
    ...(typeof name === "string" ? { name } : {}),
    ...(typeof version === "string" ? { version } : {}),
    chainId: chainId as number | bigint,
    verifyingContract,
    ...(salt === undefined ? {} : { salt }),
  };
}

const copyFields = (fields: readonly Eip712Field[]): Eip712Field[] =>
  fields.map(({ name, type: fieldType }) => ({ name, type: fieldType }));

/** Shared typed-data envelope guard: domain, primaryType, primary field list
 * and message record; message-specific checks stay in each branch. */
const typedDataEnvelope = (
  check: FieldChecks,
  options: {
    value: unknown;
    path: string;
    primaryType: string;
    fields: readonly Eip712Field[];
    messageError?: string;
  },
):
  | {
      domain: Eip712Domain | undefined;
      message: object;
      fields: readonly Eip712Field[] | undefined;
    }
  | undefined => {
  const { errors } = check;
  const typedDataPath = `${options.path}.typedData`;
  const value = options.value;
  if (!isRecord(value)) {
    errors.push(`${typedDataPath}: must be an object`);
    return undefined;
  }
  check.keys(value, { allow: TYPED_DATA_KEYS, path: typedDataPath });
  const domain = check.domain(
    readField(value, "domain"),
    `${typedDataPath}.domain`,
  );
  if (readField(value, "primaryType") !== options.primaryType) {
    errors.push(
      `${typedDataPath}.primaryType: must be "${options.primaryType}" (got ${String(readField(value, "primaryType"))})`,
    );
  }
  const types = readField(value, "types");
  const fields = isRecord(types)
    ? readField(types, options.primaryType)
    : undefined;
  const checkedFields = check.fields({
    actual: fields,
    expected: options.fields,
    path: `${typedDataPath}.types.${options.primaryType}`,
  });
  const message = readField(value, "message");
  if (!isRecord(message)) {
    errors.push(
      `${typedDataPath}.message: ${options.messageError ?? "must be an object"}`,
    );
    return undefined;
  }
  return { domain, message, fields: checkedFields };
};

function parseAuthorization(
  check: FieldChecks,
  {
    authorization,
    path,
  }: { readonly authorization: unknown; readonly path: string },
): SimulationAuthorization | undefined {
  const { errors } = check;
  const type = isRecord(authorization)
    ? readField(authorization, "type")
    : undefined;
  if (!isRecord(authorization) || typeof type !== "string") {
    errors.push(`${path}.type: must name an authorization type`);
    return undefined;
  }
  const allowedKeys = Object.hasOwn(AUTHORIZATION_KEYS, type)
    ? AUTHORIZATION_KEYS[type]
    : undefined;
  if (allowedKeys === undefined) {
    errors.push(`${path}.type: unsupported authorization type "${type}"`);
    return undefined;
  }
  check.keys(authorization, { allow: allowedKeys, path });
  const errorsBefore = errors.length;
  switch (type) {
    case "erc20Approval":
      return parseErc20Approval(check, { authorization, path });
    case "erc2612Permit":
      return parseErc2612Permit(check, { authorization, path, errorsBefore });
    case "permit2SignatureTransfer":
      return parsePermit2Authorization(check, {
        authorization,
        path,
        errorsBefore,
      });
    case "blueAuthorization":
      return parseBlueAuthorization(check, { authorization, path });
    case "blueAuthorizationSignature":
    case "midnightAuthorizationSignature":
      return parseAuthorizationSignature(check, {
        authorization,
        path,
        errorsBefore,
        type,
      });
    default:
      return undefined;
  }
}

function parseErc20Approval(
  check: FieldChecks,
  {
    authorization,
    path,
  }: {
    readonly authorization: object;
    readonly path: string;
  },
): SimulationAuthorization | undefined {
  const token = check.address(
    readField(authorization, "token"),
    `${path}.token`,
  );
  const owner = check.address(
    readField(authorization, "owner"),
    `${path}.owner`,
  );
  const spender = check.address(
    readField(authorization, "spender"),
    `${path}.spender`,
  );
  const amount = check.uint256(
    readField(authorization, "amount"),
    `${path}.amount`,
  );
  if (
    token === undefined ||
    owner === undefined ||
    spender === undefined ||
    amount === undefined
  ) {
    return undefined;
  }
  return { type: "erc20Approval", token, owner, spender, amount };
}

function parseErc2612Permit(
  check: FieldChecks,
  {
    authorization,
    path,
    errorsBefore,
  }: {
    readonly authorization: object;
    readonly path: string;
    readonly errorsBefore: number;
  },
): SimulationAuthorization | undefined {
  const { errors } = check;
  const envelope = typedDataEnvelope(check, {
    value: readField(authorization, "typedData"),
    path,
    primaryType: "Permit",
    fields: ERC2612_PERMIT_FIELDS,
  });
  if (envelope === undefined) {
    return undefined;
  }
  const { domain, message, fields: permitFields } = envelope;
  const messagePath = `${path}.typedData.message`;
  check.keys(message, {
    allow: ERC2612_MESSAGE_KEYS,
    path: messagePath,
  });
  const owner = check.address(
    readField(message, "owner"),
    `${messagePath}.owner`,
  );
  const spender = check.address(
    readField(message, "spender"),
    `${messagePath}.spender`,
  );
  const value = check.uint256(
    readField(message, "value"),
    `${messagePath}.value`,
  );
  const nonce = check.uint256(
    readField(message, "nonce"),
    `${messagePath}.nonce`,
  );
  const deadline = check.uint256(
    readField(message, "deadline"),
    `${messagePath}.deadline`,
  );
  if (
    errors.length !== errorsBefore ||
    domain === undefined ||
    owner === undefined ||
    spender === undefined ||
    value === undefined ||
    nonce === undefined ||
    deadline === undefined ||
    permitFields === undefined
  ) {
    return undefined;
  }
  return {
    type: "erc2612Permit",
    typedData: {
      domain,
      primaryType: "Permit",
      types: {
        Permit: copyFields(permitFields),
      },
      message: { owner, spender, value, nonce, deadline },
    },
  };
}

function parsePermit2Authorization(
  check: FieldChecks,
  {
    authorization,
    path,
    errorsBefore,
  }: {
    readonly authorization: object;
    readonly path: string;
    readonly errorsBefore: number;
  },
): SimulationAuthorization | undefined {
  const { errors } = check;
  const owner = check.address(
    readField(authorization, "owner"),
    `${path}.owner`,
  );
  const envelope = typedDataEnvelope(check, {
    value: readField(authorization, "typedData"),
    path,
    primaryType: "PermitTransferFrom",
    fields: PERMIT2_TRANSFER_FIELDS,
    messageError: "must carry permitted token and amount",
  });
  if (envelope === undefined) {
    return undefined;
  }
  const { domain, message, fields: transferFields } = envelope;
  const rawTypedData = readField(authorization, "typedData");
  const types = isRecord(rawTypedData)
    ? readField(rawTypedData, "types")
    : undefined;
  const permissionFields = isRecord(types)
    ? readField(types, "TokenPermissions")
    : undefined;
  const checkedPermissionFields = check.fields({
    actual: permissionFields,
    expected: PERMIT2_TOKEN_PERMISSIONS_FIELDS,
    path: `${path}.typedData.types.TokenPermissions`,
  });
  const permitted = readField(message, "permitted");
  if (!isRecord(permitted)) {
    errors.push(
      `${path}.typedData.message: must carry permitted token and amount`,
    );
    return undefined;
  }
  const messagePath = `${path}.typedData.message`;
  check.keys(message, {
    allow: PERMIT2_MESSAGE_KEYS,
    path: messagePath,
  });
  check.keys(permitted, {
    allow: PERMIT2_PERMITTED_KEYS,
    path: `${messagePath}.permitted`,
  });
  const permittedToken = check.address(
    readField(permitted, "token"),
    `${messagePath}.permitted.token`,
  );
  const permittedAmount = check.uint256(
    readField(permitted, "amount"),
    `${messagePath}.permitted.amount`,
  );
  const spender = check.address(
    readField(message, "spender"),
    `${messagePath}.spender`,
  );
  const nonce = check.uint256(
    readField(message, "nonce"),
    `${messagePath}.nonce`,
  );
  const deadline = check.uint256(
    readField(message, "deadline"),
    `${messagePath}.deadline`,
  );
  if (
    errors.length !== errorsBefore ||
    domain === undefined ||
    owner === undefined ||
    permittedToken === undefined ||
    permittedAmount === undefined ||
    spender === undefined ||
    nonce === undefined ||
    deadline === undefined ||
    transferFields === undefined ||
    checkedPermissionFields === undefined
  ) {
    return undefined;
  }
  return {
    type: "permit2SignatureTransfer",
    owner,
    typedData: {
      domain,
      primaryType: "PermitTransferFrom",
      types: {
        PermitTransferFrom: copyFields(transferFields),
        TokenPermissions: copyFields(checkedPermissionFields),
      },
      message: {
        permitted: {
          token: permittedToken,
          amount: permittedAmount,
        },
        spender,
        nonce,
        deadline,
      },
    },
  };
}

function parseBlueAuthorization(
  check: FieldChecks,
  {
    authorization,
    path,
  }: {
    readonly authorization: object;
    readonly path: string;
  },
): SimulationAuthorization | undefined {
  const authorizer = check.address(
    readField(authorization, "authorizer"),
    `${path}.authorizer`,
  );
  const authorized = check.address(
    readField(authorization, "authorized"),
    `${path}.authorized`,
  );
  const isAuthorized = check.bool(
    readField(authorization, "isAuthorized"),
    `${path}.isAuthorized`,
  );
  if (
    authorizer === undefined ||
    authorized === undefined ||
    isAuthorized === undefined
  ) {
    return undefined;
  }
  return {
    type: "blueAuthorization",
    authorizer,
    authorized,
    isAuthorized,
  };
}

function parseAuthorizationSignature(
  check: FieldChecks,
  {
    authorization,
    path,
    errorsBefore,
    type,
  }: {
    readonly authorization: object;
    readonly path: string;
    readonly errorsBefore: number;
    readonly type:
      | "blueAuthorizationSignature"
      | "midnightAuthorizationSignature";
  },
): SimulationAuthorization | undefined {
  const { errors } = check;
  const envelope = typedDataEnvelope(check, {
    value: readField(authorization, "typedData"),
    path,
    primaryType: "Authorization",
    fields: BLUE_AUTHORIZATION_FIELDS,
  });
  if (envelope === undefined) {
    return undefined;
  }
  const { domain, message, fields: authorizationFields } = envelope;
  const messagePath = `${path}.typedData.message`;
  check.keys(message, {
    allow: BLUE_AUTHORIZATION_MESSAGE_KEYS,
    path: messagePath,
  });
  const authorizer = check.address(
    readField(message, "authorizer"),
    `${messagePath}.authorizer`,
  );
  const authorized = check.address(
    readField(message, "authorized"),
    `${messagePath}.authorized`,
  );
  const isAuthorized = check.bool(
    readField(message, "isAuthorized"),
    `${messagePath}.isAuthorized`,
  );
  const nonce = check.uint256(
    readField(message, "nonce"),
    `${messagePath}.nonce`,
  );
  const deadline = check.uint256(
    readField(message, "deadline"),
    `${messagePath}.deadline`,
  );
  if (
    errors.length !== errorsBefore ||
    domain === undefined ||
    authorizer === undefined ||
    authorized === undefined ||
    isAuthorized === undefined ||
    nonce === undefined ||
    deadline === undefined ||
    authorizationFields === undefined
  ) {
    return undefined;
  }
  return {
    type:
      type === "midnightAuthorizationSignature"
        ? "midnightAuthorizationSignature"
        : "blueAuthorizationSignature",
    typedData: {
      domain,
      primaryType: "Authorization",
      types: {
        Authorization: copyFields(authorizationFields),
      },
      message: {
        authorizer,
        authorized,
        isAuthorized,
        nonce,
        deadline,
      },
    },
  };
}

function parseApprovalLimit(
  check: FieldChecks,
  { approval, path }: { readonly approval: unknown; readonly path: string },
): ApprovalLimit | undefined {
  const { errors } = check;
  const type = isRecord(approval) ? readField(approval, "type") : undefined;
  if (!isRecord(approval) || typeof type !== "string") {
    errors.push(`${path}.type: must name an approval limit type`);
    return undefined;
  }
  if (type === "token") {
    check.keys(approval, {
      allow: ["type", "token", "owner", "spender"],
      path,
    });
    const token = check.address(readField(approval, "token"), `${path}.token`);
    const owner = check.address(readField(approval, "owner"), `${path}.owner`);
    const spender = check.address(
      readField(approval, "spender"),
      `${path}.spender`,
    );
    if (token === undefined || owner === undefined || spender === undefined) {
      return undefined;
    }
    return { type, token, owner, spender };
  }
  if (type === "morphoAuthorization") {
    check.keys(approval, {
      allow: ["type", "authorizer", "authorized"],
      path,
    });
    const authorizer = check.address(
      readField(approval, "authorizer"),
      `${path}.authorizer`,
    );
    const authorized = check.address(
      readField(approval, "authorized"),
      `${path}.authorized`,
    );
    if (authorizer === undefined || authorized === undefined) {
      return undefined;
    }
    return { type, authorizer, authorized };
  }
  if (type === "midnightAuthorization") {
    check.keys(approval, {
      allow: ["type", "onBehalf", "authorized"],
      path,
    });
    const onBehalf = check.address(
      readField(approval, "onBehalf"),
      `${path}.onBehalf`,
    );
    const authorized = check.address(
      readField(approval, "authorized"),
      `${path}.authorized`,
    );
    if (onBehalf === undefined || authorized === undefined) {
      return undefined;
    }
    return { type, onBehalf, authorized };
  }
  errors.push(`${path}.type: unsupported approval limit type "${type}"`);
  return undefined;
}

function parseOperationLimit(
  check: FieldChecks,
  { operation, path }: { readonly operation: unknown; readonly path: string },
): ParsedOperationLimit | undefined {
  const { errors } = check;
  const type = isRecord(operation) ? readField(operation, "type") : undefined;
  if (
    !isRecord(operation) ||
    typeof type !== "string" ||
    !Object.hasOwn(OPERATION_SPECS, type)
  ) {
    errors.push(`${path}.type: unsupported operation type "${String(type)}"`);
    return undefined;
  }
  const spec = OPERATION_SPECS[type as OperationType];
  const requiredAddresses = new Set(spec.requiredAddresses);
  const acceptsMarket = MIDNIGHT_MARKET_INPUT_OPERATION_TYPES.some(
    (acceptedType) => acceptedType === type,
  );
  check.keys(operation, {
    allow: [
      "type",
      ...spec.markets,
      ...spec.addresses,
      ...(acceptsMarket ? ["market"] : []),
      ...(type === "midnightSupplyCollateral" ||
      type === "midnightSupplyCollateralMakeBorrow"
        ? ["collateralIndex"]
        : []),
      ...(type === "midnightSupplyBlueMakeLend" ? ["callbackSalt"] : []),
      ...(type === "midnightAdapterBuy" ? ["fundingWithdrawal"] : []),
      "quote",
      "slippageTolerance",
      ...(type === "midnightAdapterSell" || type === "midnightAdapterBuy"
        ? []
        : [
            "sharePrice",
            "position",
            "inputs",
            "referralFee",
            "reallocationPenalty",
            "maxReallocationPenaltyBps",
          ]),
    ],
    path,
  });
  const errorsBefore = errors.length;
  const out = { type } as ParsedOperationLimit;
  // Populate the operation subject and collect field errors.
  checkOperationSubject(check, {
    operation,
    path,
    out,
    spec,
    acceptsMarket,
    requiredAddresses,
  });
  const quote = checkOperationInputQuote(check, { operation, path, out });
  const cap = readField(operation, "maxReallocationPenaltyBps");
  if (cap !== undefined) {
    if (
      typeof cap !== "number" ||
      !Number.isInteger(cap) ||
      cap < 0 ||
      cap > 200 ||
      (type !== "blueRefinance" &&
        !REALLOCATION_PENALTY_TYPES.some((candidate) => candidate === type))
    ) {
      errors.push(
        `${path}.maxReallocationPenaltyBps: requires a Blue reallocation operation and an integer in [0, 200]`,
      );
    } else {
      Reflect.set(out, "maxReallocationPenaltyBps", cap);
    }
  }
  const { normalizedQuote, collateralWithdrawals } = parseOperationQuote(
    check,
    { quote, path, out },
  );
  // Fill optional bounds and append any remaining field errors in order.
  checkOperationSharePrice(check, { operation, path, out, normalizedQuote });
  checkOperationPosition(check, { operation, path, out });
  checkRepaymentLegs(check, {
    out,
    normalizedQuote,
    collateralWithdrawals,
    path,
  });
  return errors.length === errorsBefore ? out : undefined;
}

/** Parses a `midnightAdapterBuy` funding withdrawal: a non-zero adapter and a market id. */
function checkFundingWithdrawal(
  check: FieldChecks,
  { raw, path }: { readonly raw: unknown; readonly path: string },
): MidnightAdapterBuyFundingWithdrawal | undefined {
  if (!isRecord(raw)) {
    check.errors.push(`${path}: must be an object`);
    return undefined;
  }
  check.keys(raw, { allow: ["adapter", "marketId"], path });
  const adapter = check.address(readField(raw, "adapter"), `${path}.adapter`);
  if (adapter !== undefined && isAddressEqual(adapter, zeroAddress)) {
    check.errors.push(`${path}.adapter: must be a non-zero address`);
  }
  const marketId = check.marketId(
    readField(raw, "marketId"),
    `${path}.marketId`,
  );
  if (adapter === undefined || marketId === undefined) {
    return undefined;
  }
  return { adapter, marketId };
}

function checkOperationSubject(
  check: FieldChecks,
  {
    operation,
    path,
    out,
    spec,
    acceptsMarket,
    requiredAddresses,
  }: {
    readonly operation: object;
    readonly path: string;
    readonly out: ParsedOperationLimit;
    readonly spec: (typeof OPERATION_SPECS)[OperationType];
    readonly acceptsMarket: boolean;
    readonly requiredAddresses: ReadonlySet<string>;
  },
): void {
  const { errors } = check;
  const { type } = out;
  for (const field of spec.markets) {
    const value = check.marketId(
      readField(operation, field),
      `${path}.${field}`,
    );
    if (value !== undefined) {
      Reflect.set(out, field, value);
    }
  }
  const rawFundingWithdrawal = readField(operation, "fundingWithdrawal");
  if (type === "midnightAdapterBuy" && rawFundingWithdrawal !== undefined) {
    const fundingWithdrawal = checkFundingWithdrawal(check, {
      raw: rawFundingWithdrawal,
      path: `${path}.fundingWithdrawal`,
    });
    if (fundingWithdrawal !== undefined) {
      Reflect.set(out, "fundingWithdrawal", fundingWithdrawal);
    }
  }
  const rawMarket = readField(operation, "market");
  if (acceptsMarket && rawMarket !== undefined) {
    const invalidMarket = `${path}.market: must be a valid Midnight market struct; pass the struct used to build the operation.`;
    if (isRecord(rawMarket)) {
      try {
        const market = rawMarket as MidnightMarketStruct;
        const resolvedMarketId = MidnightMarketUtils.toId(market);
        const operationMarketId = readField(operation, "marketId");
        if (
          typeof operationMarketId === "string" &&
          resolvedMarketId.toLowerCase() !== operationMarketId.toLowerCase()
        ) {
          errors.push(
            `${path}.market: must identify the same Midnight market as marketId; pass the struct used to build the operation.`,
          );
        } else {
          Reflect.set(out, "market", MidnightMarketUtils.toStruct(market));
        }
      } catch {
        errors.push(invalidMarket);
      }
    } else {
      errors.push(invalidMarket);
    }
  }
  for (const field of spec.addresses) {
    const raw = readField(operation, field);
    if (raw === undefined && !requiredAddresses.has(field)) {
      continue;
    }
    const value = check.address(raw, `${path}.${field}`);
    if (value !== undefined) {
      if (
        (field === "adapter" ||
          (field === "vault" &&
            (type === "midnightAdapterSell" ||
              type === "midnightAdapterBuy"))) &&
        isAddressEqual(value, zeroAddress)
      ) {
        errors.push(`${path}.${field}: must be a non-zero address`);
      }
      Reflect.set(out, field, value);
    }
  }
  if (type === "midnightSupplyBlueMakeLend") {
    const callbackSalt = check.bytes32(
      readField(operation, "callbackSalt"),
      `${path}.callbackSalt`,
    );
    if (callbackSalt !== undefined) {
      Reflect.set(out, "callbackSalt", callbackSalt);
    }
  }
  if (
    type === "midnightSupplyCollateral" ||
    type === "midnightSupplyCollateralMakeBorrow"
  ) {
    const collateralIndex = check.uint256(
      readField(operation, "collateralIndex"),
      `${path}.collateralIndex`,
    );
    if (collateralIndex !== undefined) {
      Reflect.set(out, "collateralIndex", collateralIndex);
    }
  }
  const rawTolerance = readField(operation, "slippageTolerance");
  if (rawTolerance === undefined) {
    Reflect.set(out, "slippageTolerance", DEFAULT_SLIPPAGE_TOLERANCE);
  } else {
    const tolerance = check.uint256(rawTolerance, `${path}.slippageTolerance`);
    if (tolerance !== undefined) {
      if (tolerance >= MathLib.WAD) {
        errors.push(`${path}.slippageTolerance: must be below 100% (1e18)`);
      }
      Reflect.set(out, "slippageTolerance", tolerance);
    }
  }
}

function checkOperationInputQuote(
  check: FieldChecks,
  {
    operation,
    path,
    out,
  }: {
    readonly operation: object;
    readonly path: string;
    readonly out: ParsedOperationLimit;
  },
): unknown {
  const { errors } = check;
  const { type } = out;
  const inputs = readField(operation, "inputs");
  const referralFee = readField(operation, "referralFee");
  const reallocationPenalty = readField(operation, "reallocationPenalty");
  const suppliedQuote = readField(operation, "quote");
  let quote = suppliedQuote;
  if (inputs === undefined) {
    if (referralFee !== undefined) {
      errors.push(`${path}.referralFee: requires inputs`);
    }
    if (reallocationPenalty !== undefined) {
      errors.push(`${path}.reallocationPenalty: requires inputs`);
    }
  } else {
    // Validate amounts before scheduling internal before-state reads.
    validateOperationInputs({
      type: type as OperationType,
      inputs,
      fee: referralFee,
      penalty: reallocationPenalty,
      errors,
      path,
    });
    const repay = isRecord(inputs) ? readField(inputs, "repay") : undefined;
    Reflect.set(
      out,
      "inputs",
      isRecord(inputs)
        ? { ...inputs, ...(isRecord(repay) ? { repay: { ...repay } } : {}) }
        : inputs,
    );
    if (referralFee !== undefined) {
      Reflect.set(out, "referralFee", referralFee);
    }
    if (reallocationPenalty !== undefined) {
      Reflect.set(out, "reallocationPenalty", reallocationPenalty);
    }
    if (Object.hasOwn(INPUT_FIELDS, type)) {
      const fields = INPUT_FIELDS[type as keyof typeof INPUT_FIELDS];
      const derivedFields = fields.filter(
        (field) =>
          !isRecord(suppliedQuote ?? {}) ||
          readField(suppliedQuote ?? {}, field) === undefined,
      );
      Reflect.set(out, "derivedFields", derivedFields);
      // Combined-collateral checks treat these placeholders as inactive legs.
      quote = {
        ...Object.fromEntries(fields.map((field) => [field, INACTIVE_LEG_CAP])),
        ...(isRecord(suppliedQuote)
          ? Object.fromEntries(
              Object.entries(suppliedQuote).filter(
                ([, value]) => value !== undefined,
              ),
            )
          : {}),
      };
      if (suppliedQuote !== undefined && !isRecord(suppliedQuote)) {
        errors.push(`${path}.quote: must be an object`);
      }
    }
  }
  return quote;
}

function parseOperationQuote(
  check: FieldChecks,
  {
    quote,
    path,
    out,
  }: {
    readonly quote: unknown;
    readonly path: string;
    readonly out: ParsedOperationLimit;
  },
): {
  normalizedQuote?: Record<string, bigint>;
  collateralWithdrawals?: MidnightCollateralAmount[];
} {
  const { errors } = check;
  const { type } = out;
  if (!isRecord(quote)) {
    errors.push(
      `${path}.quote: must be an object containing at least one quoted amount`,
    );
    return {};
  }
  const spec = OPERATION_SPECS[type];
  check.keys(quote, {
    allow: spec.onlyRequiredQuotes
      ? spec.requiredQuotes.flat()
      : [
          ...QUOTE_FIELDS,
          "positions",
          "deallocations",
          "collateralWithdrawals",
          "collateralSupplies",
        ],
    path: `${path}.quote`,
  });
  const normalizedQuote: Record<string, bigint> = {};
  for (const field of QUOTE_FIELDS) {
    const raw = readField(quote, field);
    if (raw === undefined) {
      continue;
    }
    const value = check.uint256(raw, `${path}.quote.${field}`);
    if (value === undefined) {
      continue;
    }
    if (value === 0n && field !== "penalty") {
      errors.push(`${path}.quote.${field}: must be positive (got "${raw}")`);
    }
    normalizedQuote[field] = value;
  }
  const positions = parseInKindQuotePositions(check, {
    quote,
    type,
    path,
    normalizedQuote,
  });
  const deallocations = parseForceExitDeallocations(check, {
    quote,
    type,
    path,
    normalizedQuote,
  });
  const collateralWithdrawals = parseCollateralWithdrawalQuote(check, {
    quote,
    type,
    path,
  });
  const collateralSupplies = parseCollateralSupplyQuote(check, {
    quote,
    type,
    path,
  });
  const quoteRecord = normalizedQuote;
  // Every operation type has required sides, so an empty quote is
  // rejected by the required-quotes loop below.
  const measurement = operationMeasurementPlan(out);
  for (const field of Object.keys(
    QUOTE_FIELD_DIRECTION,
  ) as (keyof typeof QUOTE_FIELD_DIRECTION)[]) {
    if (quoteRecord[field] !== undefined && measurement[field] === undefined) {
      errors.push(`${path}.quote.${field}: cannot be measured for "${type}"`);
    }
  }
  errors.push(
    ...requiredQuoteErrors({
      type: type as OperationType,
      quote: quoteRecord as SlippageQuote,
      path,
    }),
  );
  Reflect.set(out, "quote", {
    ...quoteRecord,
    ...(positions === undefined ? {} : { positions }),
    ...(deallocations === undefined ? {} : { deallocations }),
    ...(collateralWithdrawals === undefined ? {} : { collateralWithdrawals }),
    ...(collateralSupplies === undefined ? {} : { collateralSupplies }),
  });
  return { normalizedQuote, collateralWithdrawals };
}

function parseInKindQuotePositions(
  check: FieldChecks,
  {
    quote,
    type,
    path,
    normalizedQuote,
  }: {
    readonly quote: object;
    readonly type: OperationType;
    readonly path: string;
    readonly normalizedQuote: Record<string, bigint>;
  },
): InKindPositionQuote[] | undefined {
  const { errors } = check;
  const rawPositions = readField(quote, "positions");
  let positions: InKindPositionQuote[] | undefined;
  if (rawPositions !== undefined) {
    if (type !== "vaultV1InKindRedeem" && type !== "vaultV2InKindRedeem") {
      errors.push(`${path}.quote.positions: cannot be measured for "${type}"`);
    } else if (Array.isArray(rawPositions)) {
      positions = [];
      if (rawPositions.length === 0) {
        errors.push(`${path}.quote.positions: must be a non-empty array`);
      }
      const seen = new Set<string>();
      for (const [i, entry] of rawPositions.entries()) {
        const entryPath = `${path}.quote.positions[${i}]`;
        if (!isRecord(entry)) {
          errors.push(`${entryPath}: must be an object`);
          continue;
        }
        check.keys(entry, {
          allow: ["marketId", "supplyShares"],
          path: entryPath,
        });
        const entryMarketId = check.marketId(
          readField(entry, "marketId"),
          `${entryPath}.marketId`,
        );
        const rawSupplyShares = readField(entry, "supplyShares");
        const supplyShares = check.uint256(
          rawSupplyShares,
          `${entryPath}.supplyShares`,
        );
        if (supplyShares === 0n) {
          errors.push(
            `${entryPath}.supplyShares: must be positive (got "${rawSupplyShares}")`,
          );
        }
        if (entryMarketId !== undefined) {
          const key = entryMarketId.toLowerCase();
          if (seen.has(key)) {
            errors.push(
              `${entryPath}.marketId: duplicate market "${entryMarketId}"`,
            );
          } else {
            seen.add(key);
          }
        }
        if (entryMarketId !== undefined && supplyShares !== undefined) {
          positions.push({ marketId: entryMarketId, supplyShares });
        }
      }
    } else {
      errors.push(
        `${path}.quote.positions: must be an array of { marketId, supplyShares }`,
      );
    }
  }
  if (
    (type === "vaultV1InKindRedeem" || type === "vaultV2InKindRedeem") &&
    missingInKindProceeds(type, {
      positions,
      assetsReceived: normalizedQuote.assetsReceived,
    })
  ) {
    errors.push(
      `${path}.quote: "positions" or "assetsReceived" required for "${type}"`,
    );
  }
  return positions;
}

function parseForceExitDeallocations(
  check: FieldChecks,
  {
    quote,
    type,
    path,
    normalizedQuote,
  }: {
    readonly quote: object;
    readonly type: OperationType;
    readonly path: string;
    readonly normalizedQuote: Record<string, bigint>;
  },
): ForceExitDeallocationQuote[] | undefined {
  const { errors } = check;
  if (
    normalizedQuote.penalty !== undefined &&
    type !== "vaultV2ForceWithdraw" &&
    type !== "vaultV2ForceRedeem"
  ) {
    errors.push(`${path}.quote.penalty: cannot be measured for "${type}"`);
  }
  const rawDeallocations = readField(quote, "deallocations");
  let deallocations: ForceExitDeallocationQuote[] | undefined;
  if (rawDeallocations !== undefined) {
    if (type !== "vaultV2ForceWithdraw" && type !== "vaultV2ForceRedeem") {
      errors.push(
        `${path}.quote.deallocations: cannot be measured for "${type}"`,
      );
    } else if (Array.isArray(rawDeallocations)) {
      deallocations = [];
      if (rawDeallocations.length === 0) {
        errors.push(`${path}.quote.deallocations: must be a non-empty array`);
      }
      const seen = new Set<string>();
      for (const [i, entry] of rawDeallocations.entries()) {
        const entryPath = `${path}.quote.deallocations[${i}]`;
        if (!isRecord(entry)) {
          errors.push(`${entryPath}: must be an object`);
          continue;
        }
        check.keys(entry, {
          allow: ["marketId", "assets"],
          path: entryPath,
        });
        const entryMarketId = check.marketId(
          readField(entry, "marketId"),
          `${entryPath}.marketId`,
        );
        const assets = check.uint256(
          readField(entry, "assets"),
          `${entryPath}.assets`,
        );
        if (entryMarketId !== undefined) {
          const key = entryMarketId.toLowerCase();
          if (seen.has(key)) {
            errors.push(
              `${entryPath}.marketId: duplicate market "${entryMarketId}"`,
            );
          } else {
            seen.add(key);
          }
        }
        if (entryMarketId !== undefined && assets !== undefined) {
          deallocations.push({ marketId: entryMarketId, assets });
        }
      }
    } else {
      errors.push(
        `${path}.quote.deallocations: must be an array of { marketId, assets }`,
      );
    }
  }
  return deallocations;
}

function parseCollateralWithdrawalQuote(
  check: FieldChecks,
  {
    quote,
    type,
    path,
  }: {
    readonly quote: object;
    readonly type: OperationType;
    readonly path: string;
  },
): MidnightCollateralAmount[] | undefined {
  const { errors } = check;
  let collateralWithdrawals: MidnightCollateralAmount[] | undefined;
  const rawCollateralWithdrawals = readField(quote, "collateralWithdrawals");
  if (
    rawCollateralWithdrawals !== undefined ||
    type === "midnightWithdrawCollateralBatch"
  ) {
    if (
      type !== "midnightWithdrawCollateralBatch" &&
      type !== "midnightRepayWithdrawCollateral" &&
      type !== "midnightTakeRepayWithdrawCollateral"
    ) {
      errors.push(
        `${path}.quote.collateralWithdrawals: cannot be measured for "${type}"`,
      );
    } else if (Array.isArray(rawCollateralWithdrawals)) {
      if (rawCollateralWithdrawals.length === 0) {
        errors.push(
          `${path}.quote.collateralWithdrawals: must be a non-empty array`,
        );
      }
      collateralWithdrawals = [];
      const seen = new Set<bigint>();
      for (const [i, entry] of rawCollateralWithdrawals.entries()) {
        const entryPath = `${path}.quote.collateralWithdrawals[${i}]`;
        if (!isRecord(entry)) {
          errors.push(`${entryPath}: must be an object`);
          continue;
        }
        check.keys(entry, {
          allow: ["collateralIndex", "assets"],
          path: entryPath,
        });
        const collateralIndex = check.uint256(
          readField(entry, "collateralIndex"),
          `${entryPath}.collateralIndex`,
        );
        const rawAssets = readField(entry, "assets");
        const assets = check.uint256(rawAssets, `${entryPath}.assets`);
        if (assets === 0n) {
          errors.push(
            `${entryPath}.assets: must be positive (got "${rawAssets}")`,
          );
        }
        if (collateralIndex !== undefined) {
          if (seen.has(collateralIndex)) {
            errors.push(
              `${entryPath}.collateralIndex: duplicate index "${collateralIndex}"`,
            );
          } else {
            seen.add(collateralIndex);
          }
        }
        if (collateralIndex !== undefined && assets !== undefined) {
          collateralWithdrawals.push({ collateralIndex, assets });
        }
      }
    } else {
      errors.push(
        `${path}.quote.collateralWithdrawals: must be an array of { collateralIndex, assets }`,
      );
    }
  }
  return collateralWithdrawals;
}

function parseCollateralSupplyQuote(
  check: FieldChecks,
  {
    quote,
    type,
    path,
  }: {
    readonly quote: object;
    readonly type: OperationType;
    readonly path: string;
  },
): MidnightCollateralAmount[] | undefined {
  const { errors } = check;
  let collateralSupplies: MidnightCollateralAmount[] | undefined;
  const rawCollateralSupplies = readField(quote, "collateralSupplies");
  if (
    rawCollateralSupplies !== undefined ||
    type === "midnightSupplyCollateralTakeBorrow" ||
    type === "midnightSupplyCollateralBatch"
  ) {
    if (
      type !== "midnightSupplyCollateralTakeBorrow" &&
      type !== "midnightSupplyCollateralBatch"
    ) {
      errors.push(
        `${path}.quote.collateralSupplies: cannot be measured for "${type}"`,
      );
    } else if (Array.isArray(rawCollateralSupplies)) {
      if (rawCollateralSupplies.length === 0) {
        errors.push(
          `${path}.quote.collateralSupplies: must be a non-empty array`,
        );
      }
      collateralSupplies = [];
      const seen = new Set<bigint>();
      for (const [i, entry] of rawCollateralSupplies.entries()) {
        const entryPath = `${path}.quote.collateralSupplies[${i}]`;
        if (!isRecord(entry)) {
          errors.push(`${entryPath}: must be an object`);
          continue;
        }
        check.keys(entry, {
          allow: ["collateralIndex", "assets"],
          path: entryPath,
        });
        const collateralIndex = check.uint256(
          readField(entry, "collateralIndex"),
          `${entryPath}.collateralIndex`,
        );
        const rawAssets = readField(entry, "assets");
        const assets = check.uint256(rawAssets, `${entryPath}.assets`);
        if (assets === 0n) {
          errors.push(
            `${entryPath}.assets: must be positive (got "${rawAssets}")`,
          );
        }
        if (collateralIndex !== undefined) {
          if (seen.has(collateralIndex)) {
            errors.push(
              `${entryPath}.collateralIndex: duplicate index "${collateralIndex}"`,
            );
          } else {
            seen.add(collateralIndex);
          }
        }
        if (collateralIndex !== undefined && assets !== undefined) {
          collateralSupplies.push({ collateralIndex, assets });
        }
      }
    } else {
      errors.push(
        `${path}.quote.collateralSupplies: must be an array of { collateralIndex, assets }`,
      );
    }
  }
  return collateralSupplies;
}

function checkOperationSharePrice(
  check: FieldChecks,
  {
    operation,
    path,
    out,
    normalizedQuote,
  }: {
    readonly operation: object;
    readonly path: string;
    readonly out: ParsedOperationLimit;
    readonly normalizedQuote: Record<string, bigint> | undefined;
  },
): void {
  const { errors } = check;
  const { type } = out;
  const rawSharePrice = readField(operation, "sharePrice");
  if (rawSharePrice !== undefined) {
    if (isRecord(rawSharePrice)) {
      check.keys(rawSharePrice, {
        allow: ["expected", "tolerance"],
        path: `${path}.sharePrice`,
      });
      const expected = check.uint256(
        readField(rawSharePrice, "expected"),
        `${path}.sharePrice.expected`,
      );
      const priceTolerance = check.uint256(
        readField(rawSharePrice, "tolerance"),
        `${path}.sharePrice.tolerance`,
      );
      if (expected !== undefined && expected <= 0n) {
        errors.push(`${path}.sharePrice.expected: must be positive`);
      }
      if (priceTolerance !== undefined && priceTolerance > MathLib.WAD) {
        errors.push(
          `${path}.sharePrice.tolerance: must not exceed 100% (1e18)`,
        );
      }
      const pair = sharePriceMeasurement(type as OperationType);
      if (pair === undefined) {
        errors.push(`${path}.sharePrice: cannot be measured for "${type}"`);
      } else {
        for (const field of [pair.assets, pair.shares] as const) {
          if (normalizedQuote?.[field] === undefined) {
            errors.push(`${path}.sharePrice: requires quote.${field}`);
          }
        }
      }
      if (expected !== undefined && priceTolerance !== undefined) {
        Reflect.set(out, "sharePrice", {
          expected,
          tolerance: priceTolerance,
        });
      }
    } else {
      errors.push(`${path}.sharePrice: must be an object`);
    }
  }
}

function checkOperationPosition(
  check: FieldChecks,
  {
    operation,
    path,
    out,
  }: {
    readonly operation: object;
    readonly path: string;
    readonly out: ParsedOperationLimit;
  },
): void {
  const { errors } = check;
  const { type } = out;
  const rawPosition = readField(operation, "position");
  if (rawPosition !== undefined) {
    if (isRecord(rawPosition)) {
      let positionFields: readonly string[] = POSITION_BOUNDS_FIELDS;
      if (type === "midnightRedeem") {
        positionFields = MIDNIGHT_POSITION_BOUNDS_FIELDS;
      } else if (
        type === "midnightRepayWithdrawCollateral" ||
        type === "midnightTakeRepayWithdrawCollateral"
      ) {
        positionFields = MIDNIGHT_DEBT_POSITION_BOUNDS_FIELDS;
      } else if (
        type === "midnightTakeBorrow" ||
        type === "midnightTakeWithdraw" ||
        type === "midnightSupplyCollateralTakeBorrow" ||
        type === "midnightSupplyCollateralBatch" ||
        type === "midnightWithdrawCollateralBatch"
      ) {
        positionFields = [];
      }
      check.keys(rawPosition, {
        allow: positionFields,
        path: `${path}.position`,
      });
      const bounds: Record<string, bigint> = {};
      let maxCollateral: MidnightCollateralAmount[] | undefined;
      let hasPositionBound = false;
      for (const field of positionFields) {
        const raw = readField(rawPosition, field);
        if (raw === undefined) {
          continue;
        }
        hasPositionBound = true;
        if (field === "maxCollateral") {
          maxCollateral = parseMaxCollateralBound(check, { raw, path });
          continue;
        }
        const value = check.uint256(raw, `${path}.position.${field}`);
        if (value !== undefined) {
          bounds[field] = value;
        }
      }
      if (
        type !== "midnightRedeem" &&
        type !== "midnightRepayWithdrawCollateral" &&
        type !== "midnightTakeRepayWithdrawCollateral" &&
        positionBoundsMarketField(type as OperationType) === undefined
      ) {
        errors.push(`${path}.position: cannot be measured for "${type}"`);
      }
      if (!hasPositionBound) {
        errors.push(`${path}.position: supply at least one bound`);
      }
      if (Object.keys(bounds).length > 0 || maxCollateral !== undefined) {
        Reflect.set(out, "position", {
          ...bounds,
          ...(maxCollateral === undefined ? {} : { maxCollateral }),
        });
      }
    } else {
      errors.push(`${path}.position: must be an object`);
    }
  }
}

function parseMaxCollateralBound(
  check: FieldChecks,
  { raw, path }: { readonly raw: unknown; readonly path: string },
): MidnightCollateralAmount[] | undefined {
  const { errors } = check;
  if (!Array.isArray(raw)) {
    errors.push(
      `${path}.position.maxCollateral: must be an array of { collateralIndex, assets }`,
    );
    return undefined;
  }
  if (raw.length === 0) {
    errors.push(`${path}.position.maxCollateral: must be a non-empty array`);
  }
  const maxCollateral: MidnightCollateralAmount[] = [];
  const seen = new Set<bigint>();
  for (const [i, entry] of raw.entries()) {
    const entryPath = `${path}.position.maxCollateral[${i}]`;
    if (!isRecord(entry)) {
      errors.push(`${entryPath}: must be an object`);
      continue;
    }
    check.keys(entry, {
      allow: ["collateralIndex", "assets"],
      path: entryPath,
    });
    const collateralIndex = check.uint256(
      readField(entry, "collateralIndex"),
      `${entryPath}.collateralIndex`,
    );
    const assets = check.uint256(
      readField(entry, "assets"),
      `${entryPath}.assets`,
    );
    if (collateralIndex !== undefined) {
      if (seen.has(collateralIndex)) {
        errors.push(
          `${entryPath}.collateralIndex: duplicate index "${collateralIndex}"`,
        );
      } else {
        seen.add(collateralIndex);
      }
    }
    if (collateralIndex !== undefined && assets !== undefined) {
      maxCollateral.push({ collateralIndex, assets });
    }
  }
  return maxCollateral;
}

function checkRepaymentLegs(
  check: FieldChecks,
  {
    out,
    normalizedQuote,
    collateralWithdrawals,
    path,
  }: {
    readonly out: ParsedOperationLimit;
    readonly normalizedQuote: Record<string, bigint> | undefined;
    readonly collateralWithdrawals: MidnightCollateralAmount[] | undefined;
    readonly path: string;
  },
): void {
  const { errors } = check;
  const { type } = out;
  if (
    type === "midnightRepayWithdrawCollateral" ||
    type === "midnightTakeRepayWithdrawCollateral"
  ) {
    const position = readField(out, "position");
    const maxCollateral = isRecord(position)
      ? readField(position, "maxCollateral")
      : undefined;
    if (Array.isArray(maxCollateral)) {
      const quotedIndexes = new Set(
        (collateralWithdrawals ?? []).map(
          ({ collateralIndex }) => collateralIndex,
        ),
      );
      for (const [i, bound] of maxCollateral.entries()) {
        const collateralIndex = isRecord(bound)
          ? readField(bound, "collateralIndex")
          : undefined;
        if (
          typeof collateralIndex === "bigint" &&
          !quotedIndexes.has(collateralIndex)
        ) {
          errors.push(
            `${path}.position.maxCollateral[${i}].collateralIndex: requires a matching quote.collateralWithdrawals entry`,
          );
        }
      }
    }
    const maxDebt =
      isRecord(position) && typeof readField(position, "maxDebt") === "bigint"
        ? readField(position, "maxDebt")
        : undefined;
    const hasRepayLeg =
      normalizedQuote?.debtRepaid !== undefined || maxDebt !== undefined;
    const hasWithdrawLeg = (collateralWithdrawals?.length ?? 0) > 0;
    if (type === "midnightTakeRepayWithdrawCollateral" && !hasRepayLeg) {
      errors.push(
        `${path}: quote.debtRepaid or position.maxDebt is required for "${type}"`,
      );
    } else if (!hasRepayLeg && !hasWithdrawLeg) {
      errors.push(
        `${path}: quote.debtRepaid, position.maxDebt, or a non-empty quote.collateralWithdrawals is required`,
      );
    }
    if (hasRepayLeg && normalizedQuote?.assetsPaid === undefined) {
      errors.push(
        `${path}.quote.assetsPaid: required when the repayment leg is active`,
      );
    }
    if (!hasRepayLeg && normalizedQuote?.assetsPaid !== undefined) {
      errors.push(
        `${path}.quote.assetsPaid: cannot be measured without an active repayment leg`,
      );
    }
  } else if (normalizedQuote?.debtRepaid !== undefined) {
    errors.push(`${path}.quote.debtRepaid: cannot be measured for "${type}"`);
  }
}

/** Union of every field name carried by any {@link OperationLimit} variant. */
type LimitKey<L = OperationLimit> = L extends unknown ? keyof L : never;

const QUOTE_FIELDS = [
  ...(Object.keys(QUOTE_FIELD_DIRECTION) as (keyof SlippageQuote)[]),
  "penalty",
] as const satisfies readonly (keyof SlippageQuote)[];

/** Quote fields an operation must carry: each inner list is an any-of group. */
type RequiredQuotes = readonly (readonly ScalarQuoteField[])[];

const MARKET_SUBJECT = {
  markets: ["marketId"],
  addresses: ["account", "receiver", "assetPaid", "assetReceived"],
  requiredAddresses: [],
} as const satisfies {
  readonly markets: readonly LimitKey[];
  readonly addresses: readonly LimitKey[];
  readonly requiredAddresses: readonly LimitKey[];
};
const VAULT_SUBJECT = {
  markets: [],
  addresses: ["vault", "account", "receiver", "assetPaid", "assetReceived"],
  requiredAddresses: ["vault"],
} as const satisfies {
  readonly markets: readonly LimitKey[];
  readonly addresses: readonly LimitKey[];
  readonly requiredAddresses: readonly LimitKey[];
};
const marketSpec = (requiredQuotes: RequiredQuotes) => ({
  ...MARKET_SUBJECT,
  requiredQuotes,
});
const vaultSpec = (requiredQuotes: RequiredQuotes) => ({
  ...VAULT_SUBJECT,
  requiredQuotes,
});
const OPERATION_SPECS: Record<
  OperationType,
  {
    readonly markets: readonly LimitKey[];
    readonly addresses: readonly LimitKey[];
    readonly requiredAddresses: readonly LimitKey[];
    readonly requiredQuotes: RequiredQuotes;
    readonly onlyRequiredQuotes?: boolean;
  }
> = {
  blueSupply: marketSpec([["sharesMinted"], ["assetsPaid"]]),
  blueWithdraw: marketSpec([["sharesBurned"], ["assetsReceived"]]),
  blueSupplyCollateral: marketSpec([["collateralSupplied"], ["assetsPaid"]]),
  blueBorrow: marketSpec([["sharesMinted"], ["assetsReceived"]]),
  blueSupplyCollateralBorrow: marketSpec([
    ["collateralSupplied", "assetsReceived"],
    // Debt shares are a cap; a collateral-only use quotes a small positive cap
    // (e.g. 1n, since 0 is rejected) on the inactive leg.
    ["sharesMinted"],
    // The pay-in cap is unconditional; a borrow-only use quotes `1n` on it.
    ["assetsPaid"],
  ]),
  blueRepay: marketSpec([["sharesBurned"], ["assetsPaid"]]),
  blueWithdrawCollateral: marketSpec([
    ["collateralWithdrawn"],
    ["assetsReceived"],
  ]),
  blueRepayWithdrawCollateral: marketSpec([
    ["sharesBurned", "assetsReceived"],
    // Withdrawn collateral is a cap; a repay-only use quotes a small positive
    // cap (e.g. 1n, since 0 is rejected) on the inactive leg.
    ["collateralWithdrawn"],
    // The pay-in cap is unconditional; a withdraw-only use quotes `1n` on it.
    ["assetsPaid"],
  ]),
  blueRefinance: {
    // `sharesMinted` is the target-market debt-share cap; the collateral a
    // refinance moves between markets is not verified.
    ...marketSpec([["sharesBurned"], ["sharesMinted"]]),
    markets: ["sourceMarketId", "targetMarketId"],
  },
  vaultV1Deposit: vaultSpec([["sharesMinted"], ["assetsPaid"]]),
  vaultV2Deposit: vaultSpec([["sharesMinted"], ["assetsPaid"]]),
  vaultV1Withdraw: vaultSpec([["sharesBurned"], ["assetsReceived"]]),
  vaultV2Withdraw: vaultSpec([["sharesBurned"], ["assetsReceived"]]),
  vaultV1Redeem: vaultSpec([["sharesBurned"], ["assetsReceived"]]),
  vaultV2Redeem: vaultSpec([["sharesBurned"], ["assetsReceived"]]),
  vaultV2ForceWithdraw: vaultSpec([["sharesBurned"], ["assetsReceived"]]),
  vaultV2ForceRedeem: vaultSpec([["sharesBurned"], ["assetsReceived"]]),
  vaultV1InKindRedeem: vaultSpec([["sharesBurned"]]),
  vaultV2InKindRedeem: vaultSpec([["sharesBurned"]]),
  vaultV1MigrateToV2: {
    requiredQuotes: [["sharesMinted"], ["sharesBurned"]],
    markets: [],
    addresses: [
      "sourceVault",
      "targetVault",
      "account",
      "receiver",
      "assetPaid",
      "assetReceived",
    ],
    requiredAddresses: ["sourceVault", "targetVault"],
  },
  // `marketId` is the Midnight market id; `collateralIndex` is parsed apart
  // because it is the only integer subject field.
  midnightSupplyCollateral: marketSpec([
    ["collateralSupplied"],
    ["assetsPaid"],
  ]),
  midnightSupplyCollateralMakeBorrow: marketSpec([
    ["collateralSupplied"],
    ["assetsPaid"],
  ]),
  midnightSupplyBlueMakeLend: {
    onlyRequiredQuotes: true,
    requiredQuotes: [["assetsPaid"], ["sharesMinted"]],
    markets: ["marketId"],
    addresses: ["loanToken", "account"],
    requiredAddresses: ["loanToken"],
  },
  // Credit is measured on `account` (the position owner, `onBehalf`), the
  // payout on `receiver`.
  midnightRedeem: marketSpec([["creditRedeemed"], ["assetsReceived"]]),
  midnightTakeLend: {
    ...marketSpec([["assetsPaid"], ["unitsBought"]]),
    addresses: [],
  },
  midnightTakeBorrow: {
    ...marketSpec([["unitsSold"], ["assetsReceived"]]),
    addresses: ["receiver", "assetPaid", "assetReceived"] as const,
  },
  midnightTakeWithdraw: {
    ...marketSpec([["creditRedeemed"], ["assetsReceived"]]),
    addresses: ["receiver", "assetPaid", "assetReceived"] as const,
  },
  midnightAdapterSell: {
    onlyRequiredQuotes: true,
    ...marketSpec([["creditRedeemed"], ["assetsReceived"]]),
    addresses: ["adapter", "vault"],
    requiredAddresses: ["adapter", "vault"],
  },
  midnightAdapterBuy: {
    onlyRequiredQuotes: true,
    ...marketSpec([["assetsPaid"], ["unitsBought"]]),
    addresses: ["adapter", "vault"],
    requiredAddresses: ["adapter", "vault"],
  },
  midnightSupplyCollateralBatch: {
    ...marketSpec([]),
    addresses: [],
  },
  midnightWithdrawCollateralBatch: {
    ...marketSpec([]),
    addresses: ["receiver"],
  },
  midnightSupplyCollateralTakeBorrow: {
    ...marketSpec([["unitsSold"], ["assetsReceived"]]),
    addresses: ["receiver"],
  },
  midnightRepayWithdrawCollateral: {
    ...marketSpec([]),
    addresses: ["receiver"],
  },
  midnightTakeRepayWithdrawCollateral: {
    ...marketSpec([]),
    addresses: ["receiver"],
  },
};

/**
 * Whether an in-kind redeem quote lacks its proceeds side: `positions` (Blue supply
 * shares delivered) or `assetsReceived` (idle-only wallet payout) is required.
 * @internal
 */
export const missingInKindProceeds = (
  type: OperationType,
  quote: Pick<SlippageQuote, "positions" | "assetsReceived">,
): boolean =>
  (type === "vaultV1InKindRedeem" || type === "vaultV2InKindRedeem") &&
  quote.positions === undefined &&
  quote.assetsReceived === undefined;

/**
 * Conditional quote violations of a combined collateral operation: `1n` marks an inactive
 * leg, so a value above it on either side requires that leg's other side — an active borrow
 * leg (`sharesMinted` above `1n`) or collateral leg (`collateralWithdrawn` above `1n`)
 * requires `assetsReceived`, and an active pay-in leg (`assetsPaid` above `1n`) requires the
 * position side (`collateralSupplied` on `blueSupplyCollateralBorrow`, `sharesBurned` on
 * `blueRepayWithdrawCollateral`). Each entry carries its reason so callers emit
 * the rule where it lives instead of re-encoding it.
 * @internal
 */
export const conditionalQuoteViolations = (
  type: OperationType,
  quote: SlippageQuote,
): readonly {
  readonly field: ScalarQuoteField;
  readonly reason: string;
}[] => {
  const violations: {
    field: ScalarQuoteField;
    reason: string;
  }[] = [];
  if (type === "blueSupplyCollateralBorrow") {
    if (
      (quote.sharesMinted ?? 0n) > INACTIVE_LEG_CAP &&
      quote.assetsReceived === undefined
    ) {
      violations.push({
        field: "assetsReceived",
        reason: 'the borrow leg is active ("sharesMinted" above 1n)',
      });
    }
    if (
      (quote.assetsPaid ?? 0n) > INACTIVE_LEG_CAP &&
      (quote.collateralSupplied ?? 0n) === 0n
    ) {
      violations.push({
        field: "collateralSupplied",
        reason: 'the supply leg is active ("assetsPaid" above 1n)',
      });
    }
  }
  if (type === "blueRepayWithdrawCollateral") {
    if (
      (quote.collateralWithdrawn ?? 0n) > INACTIVE_LEG_CAP &&
      quote.assetsReceived === undefined
    ) {
      violations.push({
        field: "assetsReceived",
        reason: 'the collateral leg is active ("collateralWithdrawn" above 1n)',
      });
    }
    if (
      (quote.assetsPaid ?? 0n) > INACTIVE_LEG_CAP &&
      quote.sharesBurned === undefined
    ) {
      violations.push({
        field: "sharesBurned",
        reason: 'the repay leg is active ("assetsPaid" above 1n)',
      });
    }
  }
  return violations;
};

/**
 * Required quote-side groups of an operation type, exactly as {@link parseRequest} enforces
 * them — each inner array is satisfied by any one of its fields.
 * @internal
 */
export const requiredQuoteGroups = (type: OperationType): RequiredQuotes =>
  OPERATION_SPECS[type].requiredQuotes;

/** Validate required sides on either parsed or fully derived quotes. @internal */
export function requiredQuoteErrors({
  type,
  quote,
  path,
}: {
  readonly type: OperationType;
  readonly quote: SlippageQuote;
  readonly path: string;
}): string[] {
  const errors: string[] = [];
  for (const required of requiredQuoteGroups(type)) {
    if (required.some((field) => quote[field] !== undefined)) {
      continue;
    }
    errors.push(
      required.length === 1
        ? `${path}.quote.${required[0]}: required for "${type}"`
        : `${path}.quote: supply at least one of ${required.map((field) => `"${field}"`).join(", ")} for "${type}"`,
    );
  }
  for (const { field, reason } of conditionalQuoteViolations(type, quote)) {
    errors.push(
      `${path}.quote.${field}: required for "${type}" when ${reason}`,
    );
  }
  return errors;
}

/**
 * Parse and normalize raw `simulate` input into a {@link ParsedRequest}.
 *
 * The public types own the key shape; runtime validation rejects unknown keys
 * (`<path>.<key>: unknown field`), checks values — address and hex formats,
 * uint256 ranges, typed-data field lists — and rejects legacy `{type: "approval"}` / `{type: "signature"}` authorizations and Permit2
 * `PermitSingle` payloads rather than silently reinterpreting them. Cross-field
 * rules then pin a single owner: every transaction `from` and every
 * authorization owner must be the same checksummed address, typed-data domains
 * must bind to the client's chain. Final-mode signed requests are retained for use-event checks.
 * Caller `stateOverrides` are copied without validation or normalization.
 *
 * @param input - Caller input (`SimulateInputParams`-shaped, including quote-only requests).
 * @param chainId - `client.chain.id` of the caller's client; validated as a positive safe integer.
 * @returns A deep-frozen, checksummed request: `mode` explicit (`"final"`
 *   default), `authorizations` always an array, `value` defaulted to `0n`.
 * @throws {SimulationValidationError} On any unknown key, value or cross-field
 *   violation.
 * @internal
 */
export function parseRequest(
  input: SimulateInputParams,
  chainId: unknown,
): ParsedRequest {
  const check = createChecks();
  const fieldErrors = check.errors;

  if (!isRecord(input)) {
    throw new SimulationValidationError("Invalid simulation input", [
      "input: must be a request object",
    ]);
  }
  check.keys(input, {
    allow: [
      "transactions",
      "blockNumber",
      "block",
      "stateOverrides",
      "mode",
      "authorizations",
      "limits",
    ],
    path: "input",
  });

  const stateOverrides = structuredClone(input.stateOverrides);

  if (
    typeof chainId !== "number" ||
    !Number.isInteger(chainId) ||
    !Number.isSafeInteger(chainId) ||
    chainId <= 0
  ) {
    fieldErrors.push("client.chain.id: must be a positive safe integer");
  }
  const { transactions, transactionIndices } = parseTransactions(
    check,
    input.transactions,
  );

  const rawMode = input.mode;
  let mode: SimulationMode = "final";
  if (rawMode !== undefined) {
    const found = SIMULATION_MODES.find((m) => m === rawMode);
    if (found === undefined) {
      fieldErrors.push(
        `mode: must be one of ${SIMULATION_MODES.map((m) => `"${m}"`).join(", ")} (got ${String(rawMode)})`,
      );
    } else {
      mode = found;
    }
  }

  const { blockNumber, block } = parseBlockSelection(check, input);
  const authorizations = parseAuthorizations(check, input.authorizations);
  const normalizedLimits = parseLimits(check, {
    limits: input.limits,
    transactionCount: transactions.length,
  });
  const adapterOrder =
    normalizedLimits === "none"
      ? undefined
      : normalizedLimits.operations.find(
          ({ type }) =>
            type === "midnightAdapterSell" || type === "midnightAdapterBuy",
        );
  if (adapterOrder !== undefined) {
    for (const [i, transaction] of transactions.entries()) {
      if (transaction.value > 0n) {
        fieldErrors.push(
          `transactions[${transactionIndices[i]}].value: must be zero for "${adapterOrder.type}"`,
        );
      }
    }
  }
  if (normalizedLimits !== "none") {
    checkAdapterBuyFunding(fieldErrors, normalizedLimits.operations);
  }
  // Append cross-field errors after the per-field errors.
  checkBundleIdentity(fieldErrors, {
    transactions,
    transactionIndices,
    authorizations,
    chainId,
  });

  const [firstTransaction, ...remainingTransactions] = transactions;
  if (fieldErrors.length > 0 || firstTransaction === undefined) {
    throw new SimulationValidationError(
      "Invalid simulation input",
      fieldErrors,
    );
  }

  const request: Omit<ParsedRequest, typeof parsedRequestBrand> = {
    owner: firstTransaction.from,
    chainId: chainId as number,
    mode,
    transactions: [firstTransaction, ...remainingTransactions],
    authorizations,
    ...(blockNumber === undefined ? {} : { blockNumber }),
    ...(block === undefined ? {} : { block }),
    ...(stateOverrides === undefined ? {} : { stateOverrides }),
    limits: normalizedLimits,
  };
  return deepFreeze(request as ParsedRequest);
}

function parseTransactions(
  check: FieldChecks,
  rawTransactions: unknown,
): { transactions: ParsedTransaction[]; transactionIndices: number[] } {
  const fieldErrors = check.errors;
  const transactions: ParsedTransaction[] = [];
  // Raw index of each accepted transaction, so cross-field errors name the
  // caller's index rather than the filtered position.
  const transactionIndices: number[] = [];
  if (!Array.isArray(rawTransactions) || rawTransactions.length === 0) {
    fieldErrors.push("transactions: must be a non-empty array");
  } else {
    for (const [i, tx] of rawTransactions.entries()) {
      const path = `transactions[${i}]`;
      if (!isRecord(tx)) {
        fieldErrors.push(`${path}: must be an object`);
        continue;
      }
      check.keys(tx, {
        allow: TRANSACTION_KEYS,
        path,
      });
      const from = check.address(readField(tx, "from"), `${path}.from`);
      const to = check.address(readField(tx, "to"), `${path}.to`);
      if (from !== undefined && isAddressEqual(from, zeroAddress)) {
        fieldErrors.push(`${path}.from: must be a non-zero address`);
      }
      if (to !== undefined && isAddressEqual(to, zeroAddress)) {
        fieldErrors.push(`${path}.to: must be a non-zero address`);
      }
      const data = check.hex(readField(tx, "data"), `${path}.data`);
      const rawValue = readField(tx, "value");
      const value =
        rawValue === undefined ? 0n : check.uint256(rawValue, `${path}.value`);
      const rawAssertBefore = readField(tx, "assertBefore");
      const assertBefore =
        rawAssertBefore === undefined
          ? undefined
          : check.assertions(rawAssertBefore, `${path}.assertBefore`);
      const rawAssertAfter = readField(tx, "assertAfter");
      const assertAfter =
        rawAssertAfter === undefined
          ? undefined
          : check.assertions(rawAssertAfter, `${path}.assertAfter`);
      const rawAssertLogs = readField(tx, "assertLogs");
      const assertLogs =
        rawAssertLogs === undefined
          ? undefined
          : check.logAssertions(rawAssertLogs, `${path}.assertLogs`);
      if (from !== undefined && to !== undefined && data !== undefined) {
        transactions.push({
          from,
          to,
          data,
          value: value ?? 0n,
          ...(assertBefore === undefined ? {} : { assertBefore }),
          ...(assertAfter === undefined ? {} : { assertAfter }),
          ...(assertLogs === undefined ? {} : { assertLogs }),
        });
        transactionIndices.push(i);
      }
    }
  }
  return { transactions, transactionIndices };
}

function parseBlockSelection(
  check: FieldChecks,
  input: SimulateInputParams,
): { blockNumber?: ParsedRequest["blockNumber"]; block?: StateBlock } {
  const fieldErrors = check.errors;
  const rawBlockNumber = input.blockNumber;
  let blockNumber: bigint | Exclude<BlockTag, "pending"> | undefined;
  if (rawBlockNumber !== undefined) {
    if (typeof rawBlockNumber === "bigint" && rawBlockNumber >= 0n) {
      blockNumber = rawBlockNumber;
    } else {
      const tag =
        typeof rawBlockNumber === "string"
          ? BLOCK_TAGS.find((t) => t === rawBlockNumber)
          : undefined;
      if (tag === undefined) {
        fieldErrors.push(
          `blockNumber: must be a non-negative bigint or one of ${BLOCK_TAGS.map((t) => `"${t}"`).join(", ")}`,
        );
      } else {
        blockNumber = tag;
      }
    }
  }

  const rawBlock = input.block;
  let block: StateBlock | undefined;
  if (rawBlock !== undefined) {
    if (isRecord(rawBlock)) {
      check.keys(rawBlock, { allow: BLOCK_KEYS, path: "block" });
      const number = check.uint256(
        readField(rawBlock, "number"),
        "block.number",
      );
      const hash = check.bytes32(readField(rawBlock, "hash"), "block.hash");
      const timestamp = check.uint256(
        readField(rawBlock, "timestamp"),
        "block.timestamp",
      );
      if (
        number !== undefined &&
        hash !== undefined &&
        timestamp !== undefined
      ) {
        block = { number, hash: hash.toLowerCase() as Hex, timestamp };
      }
    } else {
      fieldErrors.push("block: must be an object");
    }
    if (rawBlockNumber !== undefined) {
      fieldErrors.push("block: cannot be combined with blockNumber");
    }
  }
  return { blockNumber, block };
}

function parseAuthorizations(
  check: FieldChecks,
  rawAuthorizations: unknown,
): SimulationAuthorization[] {
  const fieldErrors = check.errors;
  const authorizations: SimulationAuthorization[] = [];
  if (rawAuthorizations !== undefined) {
    if (Array.isArray(rawAuthorizations)) {
      for (const [i, authorization] of rawAuthorizations.entries()) {
        const parsed = check.authorization(
          authorization,
          `authorizations[${i}]`,
        );
        if (parsed !== undefined) {
          authorizations.push(parsed);
        }
      }
    } else {
      fieldErrors.push("authorizations: must be an array");
    }
  }
  return authorizations;
}

function parseLimits(
  check: FieldChecks,
  {
    limits,
    transactionCount,
  }: { readonly limits: unknown; readonly transactionCount: number },
): ParsedRequest["limits"] {
  const fieldErrors = check.errors;
  const operations: ParsedOperationLimit[] = [];
  const leverage: LeverageOperationLimit[] = [];
  // Assigned on every branch: never defaulting to the opt-out.
  let normalizedLimits: ParsedRequest["limits"];
  if (limits === "none") {
    normalizedLimits = "none";
  } else if (isRecord(limits)) {
    check.keys(limits, { allow: LIMITS_KEYS, path: "limits" });
    const effects = parseEffects(
      readField(limits, "effects"),
      transactionCount,
    );
    const rawOperations = readField(limits, "operations");
    if (!Array.isArray(rawOperations)) {
      fieldErrors.push('limits.operations: must be an array (or pass "none")');
    } else if (rawOperations.length === 0 && !effects?.length) {
      fieldErrors.push(
        'limits.operations: must be a non-empty array, or [] with non-empty limits.effects (or pass "none")',
      );
    } else {
      for (const [i, operation] of rawOperations.entries()) {
        if (
          isRecord(operation) &&
          isLeverageOperationType(readField(operation, "type"))
        ) {
          const parsedLeverage = parseLeverageLimit(check, {
            operation: operation as Record<string, unknown>,
            path: `limits.operations[${i}]`,
          });
          if (parsedLeverage !== undefined) {
            leverage.push(parsedLeverage);
          }
          continue;
        }
        const parsedOperation = check.operation(
          operation,
          `limits.operations[${i}]`,
        );
        if (parsedOperation !== undefined) {
          operations.push(parsedOperation);
        }
      }
      if (
        rawOperations.length > 1 &&
        rawOperations.some(
          (operation) =>
            isRecord(operation) &&
            isLeverageOperationType(readField(operation, "type")),
        )
      ) {
        fieldErrors.push(
          "limits.operations: a leverage operation must be the request's only operation",
        );
      }
    }
    const rawApprovals = readField(limits, "approvals");
    let approvals: ApprovalLimit[] | undefined;
    if (rawApprovals !== undefined) {
      if (Array.isArray(rawApprovals)) {
        approvals = [];
        for (const [i, approval] of rawApprovals.entries()) {
          const parsedApproval = check.approvalLimit(
            approval,
            `limits.approvals[${i}]`,
          );
          if (parsedApproval !== undefined) {
            approvals.push(parsedApproval);
          }
        }
      } else {
        fieldErrors.push("limits.approvals: must be an array");
      }
    }
    normalizedLimits = {
      operations,
      ...(leverage[0] !== undefined && { leverage: leverage[0] }),
      ...(effects === undefined ? {} : { effects }),
      ...(approvals === undefined ? {} : { approvals }),
    };
  } else {
    normalizedLimits = "none";
    fieldErrors.push(
      limits === undefined
        ? 'limits: is required; pass limits or "none"'
        : 'limits: must be "none" or an object with "operations"',
    );
  }
  return normalizedLimits;
}

/**
 * Keeps every adapter buy payment attributable to one funding route. Buys of one adapter on one market must share
 * their funding withdrawal, or all omit it, since their `Take` payments cannot be told apart. A funding withdrawal
 * must not name the adapter and market of a `midnightAdapterSell` in the same request, since that sell's own
 * `Withdraw` there cannot be told apart from the funding one. A buy must not name the vault of a sell in the same
 * request either: the sell measures its proceeds as that vault's balance change, which the buy's payment offsets.
 */
function checkAdapterBuyFunding(
  fieldErrors: string[],
  operations: readonly ParsedOperationLimit[],
): void {
  const routeKey = (adapter: Address, marketId: Hex) =>
    `${adapter.toLowerCase()}:${marketId.toLowerCase()}`;
  const fundingByBuy = new Map<string, { index: number; funding: string }>();
  for (const [index, operation] of operations.entries()) {
    if (operation.type !== "midnightAdapterBuy") {
      continue;
    }
    const { fundingWithdrawal } = operation;
    const funding =
      fundingWithdrawal === undefined
        ? "none"
        : routeKey(fundingWithdrawal.adapter, fundingWithdrawal.marketId);
    const buy = routeKey(operation.adapter, operation.marketId);
    const first = fundingByBuy.get(buy);
    if (first === undefined) {
      fundingByBuy.set(buy, { index, funding });
    } else if (first.funding !== funding) {
      fieldErrors.push(
        `limits.operations[${index}].fundingWithdrawal: must match limits.operations[${first.index}], which buys with the same adapter on the same market`,
      );
    }
    const sell = operations.findIndex(
      (other) =>
        other.type === "midnightAdapterSell" &&
        routeKey(other.adapter, other.marketId) === funding,
    );
    if (sell !== -1) {
      fieldErrors.push(
        `limits.operations[${index}].fundingWithdrawal: must not name the adapter and market of the "midnightAdapterSell" at limits.operations[${sell}]; simulate them separately`,
      );
    }
    const sameVault = operations.findIndex(
      (other) =>
        other.type === "midnightAdapterSell" &&
        isAddressEqual(other.vault, operation.vault),
    );
    if (sameVault !== -1) {
      fieldErrors.push(
        `limits.operations[${index}].vault: must not be the vault of the "midnightAdapterSell" at limits.operations[${sameVault}], whose measured proceeds the buy's payment would offset; simulate them separately`,
      );
    }
  }
}

function checkBundleIdentity(
  fieldErrors: string[],
  {
    transactions,
    transactionIndices,
    authorizations,
    chainId,
  }: {
    readonly transactions: readonly ParsedTransaction[];
    readonly transactionIndices: readonly number[];
    readonly authorizations: readonly SimulationAuthorization[];
    readonly chainId: unknown;
  },
): void {
  const owner = transactions[0]?.from;
  if (owner !== undefined) {
    for (const [i, tx] of transactions.entries()) {
      if (!isAddressEqual(tx.from, owner)) {
        fieldErrors.push(
          `transactions[${transactionIndices[i]}].from: all transactions must share the same from address (expected ${owner}, got ${tx.from})`,
        );
      }
    }
  }

  for (const [i, authorization] of authorizations.entries()) {
    const { owner: authorizationOwnerAddress, domainChainId } = (() => {
      switch (authorization.type) {
        case "erc20Approval":
          return { owner: authorization.owner, domainChainId: undefined };
        case "permit2SignatureTransfer":
          return {
            owner: authorization.owner,
            domainChainId: authorization.typedData.domain.chainId,
          };
        case "erc2612Permit":
          return {
            owner: authorization.typedData.message.owner,
            domainChainId: authorization.typedData.domain.chainId,
          };
        case "blueAuthorization":
          return { owner: authorization.authorizer, domainChainId: undefined };
        case "blueAuthorizationSignature":
        case "midnightAuthorizationSignature":
          return {
            owner: authorization.typedData.message.authorizer,
            domainChainId: authorization.typedData.domain.chainId,
          };
        default: {
          const _exhaustive: never = authorization;
          return _exhaustive;
        }
      }
    })();
    if (
      owner !== undefined &&
      !isAddressEqual(authorizationOwnerAddress, owner)
    ) {
      fieldErrors.push(
        `authorizations[${i}]: owner must equal the bundle sender ${owner} (got ${authorizationOwnerAddress})`,
      );
    }
    if (
      domainChainId !== undefined &&
      typeof chainId === "number" &&
      BigInt(domainChainId) !== BigInt(chainId)
    ) {
      fieldErrors.push(
        `authorizations[${i}].typedData.domain.chainId: must equal the client chain ${chainId} (got ${domainChainId})`,
      );
    }
  }
}
