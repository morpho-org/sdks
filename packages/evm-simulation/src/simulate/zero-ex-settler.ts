import {
  getChainAddress,
  isZeroExLeverageChain,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_SETTLER_REGISTRY_ADDRESS,
} from "@morpho-org/blue-sdk";
import {
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
} from "@morpho-org/morpho-sdk/abis";
import {
  type Address,
  decodeFunctionData,
  getAbiItem,
  type Hex,
  isAddressEqual,
  slice,
  toFunctionSelector,
  zeroAddress,
} from "viem";
import {
  freezeWarning,
  type SimulationWarning,
  type ZeroExSettlerUnverifiedReason,
} from "../warnings.js";
import type { ParsedTransaction } from "./request/parse-request.js";

/**
 * Taker-submitted Settler state of the 0x Settler registry at one block.
 *
 * @internal
 */
export type ZeroExSettlerRegistryState =
  | {
      readonly status: "active";
      /** Registry `ownerOf(2)`. */
      readonly current: Address;
      /** Registry `prev(2)`, or `null` when its lookup reverts. */
      readonly previous: Address | null;
    }
  | {
      /** `ownerOf(2)` reverted: 0x paused the taker Settler. */
      readonly status: "paused";
    }
  | {
      /** A lookup returned no data or data too short to decode, as from a registry without code at the block. */
      readonly status: "unreadable";
      /** Settlers the other lookup did resolve; retention still restricts them. */
      readonly resolved: readonly Address[];
    };

/**
 * A ZeroExLeverageBundlesV1 entry point call carrying a swap.
 *
 * @internal
 */
export interface ZeroExLeverageSwap {
  /** Zero-based index in the caller's transactions. */
  readonly transactionIndex: number;
  /** AllowanceHolder `exec` call its `swapData` carries, or `null` when the call or its `swapData` does not decode. */
  readonly exec: {
    /** Settler AllowanceHolder approves for the swap. */
    readonly operator: Address;
    /** Contract AllowanceHolder calls. */
    readonly target: Address;
    /** Whether the Settler payload `exec` forwards decodes as Settler `execute`. */
    readonly settlerDecoded: boolean;
  } | null;
}

const ENTRY_POINTS_ABI = [
  getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: "zeroExLeverageBundlesV1Lever",
  }),
  getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: "zeroExLeverageBundlesV1Delever",
  }),
  getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: "zeroExLeverageBundlesV1Close",
  }),
] as const;

const ENTRY_SELECTORS: ReadonlySet<Hex> = new Set(
  ENTRY_POINTS_ABI.map((item) => toFunctionSelector(item)),
);

/** `swapData` of an entry point call, `undefined` when it runs no swap, `null` when the call does not decode. */
function decodeSwapData(
  transaction: ParsedTransaction,
): Hex | null | undefined {
  // The chain reads hex in any case; viem matches selectors in lowercase only.
  const data = transaction.data.toLowerCase() as Hex;
  if (!ENTRY_SELECTORS.has(slice(data, 0, 4, { strict: false }))) {
    // Not an entry point: the bundle's Morpho callbacks and getters run no swap for this caller.
    return undefined;
  }
  let decoded: ReturnType<typeof decodeFunctionData<typeof ENTRY_POINTS_ABI>>;
  try {
    decoded = decodeFunctionData({ abi: ENTRY_POINTS_ABI, data });
  } catch {
    return null;
  }
  if (decoded.functionName === "zeroExLeverageBundlesV1Lever") {
    return decoded.args[5];
  }
  // Empty swapData does not decode as exec below; every entry point runs its swap.
  return decoded.args[3];
}

function decodeExec(swapData: Hex): ZeroExLeverageSwap["exec"] {
  let exec: ReturnType<
    typeof decodeFunctionData<typeof zeroExAllowanceHolderAbi>
  >["args"];
  try {
    ({ args: exec } = decodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      data: swapData,
    }));
  } catch {
    return null;
  }
  const [operator, , , target, settlerData] = exec;
  let settlerDecoded = true;
  try {
    decodeFunctionData({ abi: zeroExSettlerAbi, data: settlerData });
  } catch {
    settlerDecoded = false;
  }
  return { operator, target, settlerDecoded };
}

/**
 * Finds the 0x swaps of the transactions whose top-level `to` is the chain's registered ZeroExLeverageBundlesV1 and
 * whose selector is `lever`, `delever` or `close`, decoding the AllowanceHolder `exec` call each one's `swapData`
 * carries and whether its Settler payload decodes as Settler `execute`. Selectors match in any hex case. Calls nested
 * in another contract (a Safe, a multicall, an EIP-7702 batch) are not found, nor are calls on a chain where
 * `isZeroExLeverageChain` is false. An entry point call that does not decode, or whose `swapData` is not an `exec`
 * call (empty `swapData` included, since every Lever, Delever and Close runs its swap), is returned with `exec: null`.
 *
 * @internal
 * @param params - Chain and caller transactions.
 * @param params.chainId - Chain of the request.
 * @param params.transactions - Parsed caller transactions, in execution order.
 * @returns Each swap's transaction index and decoded `exec` call, in transaction order; empty on a chain with no
 *   leverage bundle.
 */
export function findZeroExLeverageSwaps(params: {
  readonly chainId: number;
  readonly transactions: readonly ParsedTransaction[];
}): ZeroExLeverageSwap[] {
  const { chainId, transactions } = params;
  if (!isZeroExLeverageChain(chainId)) {
    return [];
  }
  const bundle = getChainAddress(chainId, "bundles.zeroExLeverageBundlesV1");
  return transactions.flatMap((transaction, transactionIndex) => {
    if (!isAddressEqual(transaction.to, bundle)) {
      return [];
    }
    const swapData = decodeSwapData(transaction);
    if (swapData === undefined) {
      return [];
    }
    return [
      {
        transactionIndex,
        exec: swapData === null ? null : decodeExec(swapData),
      },
    ];
  });
}

const isSettler = (address: Address | null): address is Address =>
  address !== null && !isAddressEqual(address, zeroAddress);

/**
 * Addresses a bundle's 0x swaps may leave tokens on, for the retention check: AllowanceHolder, each decoded swap's
 * `target` and the Settlers the registry approves at the pinned block (its current one and, during a rotation, its
 * previous one; none while paused). `complete` is false when one of these is unknown: a swap whose `exec` does not
 * decode hides its target (`malformedSwapData`), and an unreadable registry hides the approved Settlers
 * (`registryUnreadable`).
 *
 * @internal
 * @param params - Swaps and registry state.
 * @param params.swaps - Swaps from {@link findZeroExLeverageSwaps}.
 * @param params.settler - Registry state at the pinned block, or `null` when it was not read; it is read for every
 *   swap {@link findZeroExLeverageSwaps} finds, decoded or not.
 * @returns The addresses and whether the set is complete, or `undefined` when the transactions carry no swap.
 */
export function zeroExRetentionAddresses(params: {
  readonly swaps: readonly ZeroExLeverageSwap[];
  readonly settler: ZeroExSettlerRegistryState | null;
}):
  | { readonly addresses: readonly Address[]; readonly complete: boolean }
  | undefined {
  const { swaps, settler } = params;
  if (swaps.length === 0) {
    return undefined;
  }
  const targets = swaps.flatMap(({ exec }) =>
    exec === null ? [] : [exec.target],
  );
  let approved: readonly (Address | null)[] = [];
  if (settler?.status === "active") {
    approved = [settler.current, settler.previous];
  } else if (settler?.status === "unreadable") {
    approved = settler.resolved;
  }
  return {
    addresses: [
      ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      ...targets.filter(isSettler),
      ...approved.filter(isSettler),
    ],
    complete:
      targets.length === swaps.length &&
      settler !== null &&
      settler.status !== "unreadable",
  };
}

/** Reasons the registry state gives to doubt a decoded swap's Settler. */
function registryReasons(
  operator: Address,
  settler: ZeroExSettlerRegistryState,
): ZeroExSettlerUnverifiedReason[] {
  if (settler.status === "paused") {
    return ["paused"];
  }
  if (settler.status === "unreadable") {
    return ["registryUnreadable"];
  }
  const official = isSettler(settler.current)
    ? [settler.current, settler.previous].filter(isSettler)
    : [];
  return official.some((address) => isAddressEqual(address, operator))
    ? []
    : ["notOfficial"];
}

function unverifiedMessage(
  reason: ZeroExSettlerUnverifiedReason,
  {
    transactionIndex,
    operator,
    target,
    blockNumber,
  }: {
    readonly transactionIndex: number;
    readonly operator: Address | null;
    readonly target: Address | null;
    readonly blockNumber: bigint;
  },
): string {
  switch (reason) {
    case "malformedSwapData":
      return `Transaction ${transactionIndex} calls the 0x leverage bundle with calldata or swap data that does not decode as a leverage entry point wrapping an AllowanceHolder exec call, so its 0x Settler was not checked.`;
    case "settlerUndecodable":
      return `Transaction ${transactionIndex} swaps through Settler "${operator}", but its Settler payload does not decode as Settler execute (it is another Settler entry point or an unknown format). The simulation never checks a Settler payload's recipient, buy token or minimum output; only the bundle's signed input cap and output floor bound the swap.`;
    case "paused":
      return `0x Settler registry "${ZERO_EX_SETTLER_REGISTRY_ADDRESS}" reverted for the taker Settler at simulation block ${blockNumber}, so 0x has paused swaps and transaction ${transactionIndex}'s swap through "${operator}" would not be accepted.`;
    case "registryUnreadable":
      return `0x Settler registry "${ZERO_EX_SETTLER_REGISTRY_ADDRESS}" returned no data or data too short to decode at simulation block ${blockNumber}, so transaction ${transactionIndex}'s Settler "${operator}" was not checked.`;
    case "notOfficial":
      return `Transaction ${transactionIndex} swaps through Settler "${operator}", which the 0x registry accepts neither as its current nor as its previous Settler at simulation block ${blockNumber}.`;
    case "operatorTargetMismatch":
      return `Transaction ${transactionIndex}'s AllowanceHolder call targets "${target}" but approves operator "${operator}".`;
  }
}

/**
 * Reports, without blocking, every reason to doubt a swap's 0x Settler: a call or `swapData` that does not decode, a
 * Settler payload that does not decode as Settler `execute`, a paused or unreadable registry, an operator that is
 * neither the current nor the previous Settler, and a target that is not the operator.
 *
 * @internal
 * @param params - Chain, swaps and registry state.
 * @param params.chainId - Chain of the request.
 * @param params.swaps - Swaps from {@link findZeroExLeverageSwaps}.
 * @param params.settler - Registry state read at `blockNumber`, or `null` when it was not read, which leaves only the
 *   reasons the calldata alone gives (`malformedSwapData`, `settlerUndecodable`, `operatorTargetMismatch`).
 * @param params.blockNumber - Simulation block the registry was read at.
 * @returns One frozen `ZERO_EX_SETTLER_UNVERIFIED` warning per swap and reason, in transaction order, calldata
 *   reasons before registry ones.
 */
export function zeroExSettlerWarnings(params: {
  readonly chainId: number;
  readonly swaps: readonly ZeroExLeverageSwap[];
  readonly settler: ZeroExSettlerRegistryState | null;
  readonly blockNumber: bigint;
}): SimulationWarning[] {
  const { chainId, swaps, settler, blockNumber } = params;
  return swaps.flatMap(({ transactionIndex, exec }) => {
    const reasons: ZeroExSettlerUnverifiedReason[] =
      exec === null
        ? ["malformedSwapData"]
        : [
            ...(exec.settlerDecoded ? [] : (["settlerUndecodable"] as const)),
            ...(isAddressEqual(exec.target, exec.operator)
              ? []
              : (["operatorTargetMismatch"] as const)),
            ...(settler === null
              ? []
              : registryReasons(exec.operator, settler)),
          ];
    const operator = exec?.operator ?? null;
    const target = exec?.target ?? null;
    return reasons.map((reason) =>
      freezeWarning({
        severity: "warn",
        chainId,
        code: "ZERO_EX_SETTLER_UNVERIFIED",
        reason,
        txIdx: transactionIndex,
        operator,
        target,
        message: unverifiedMessage(reason, {
          transactionIndex,
          operator,
          target,
          blockNumber,
        }),
      }),
    );
  });
}
