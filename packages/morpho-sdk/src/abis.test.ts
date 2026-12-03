import { vaultV2BluePublicAllocatorAbi as canonicalVaultV2BluePublicAllocatorAbi } from "@morpho-org/blue-sdk-viem";
import {
  type Abi,
  parseAbi,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import { describe, expect, test } from "vitest";
import {
  blueBundlesV1Abi,
  vaultBundlesV1Abi,
  vaultV2BluePublicAllocatorAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
  zeroExSettlerBasicAbi,
  zeroExSettlerOtherEntryPointsAbi,
  zeroExSettlerRegistryAbi,
  zeroExSettlerSelectAbi,
} from "./abis.js";

const withoutInternalTypes = (abi: Abi) =>
  JSON.parse(
    JSON.stringify(abi, (key, value) =>
      key === "internalType" || (key === "name" && value === "")
        ? undefined
        : value,
    ),
  );

const functionSelectors = (abi: Abi) =>
  Object.fromEntries(
    abi
      .filter((item) => item.type === "function")
      .map((item) => [
        item.name,
        toFunctionSelector(toFunctionSignature(item)),
      ]),
  );

describe("blueBundlesV1Abi", () => {
  test("matches the selectors deployed at registered BlueBundlesV1 addresses", () => {
    const selectors = Object.fromEntries(
      blueBundlesV1Abi
        .filter((item) => item.type === "function")
        .map((item) => [
          item.name,
          toFunctionSelector(toFunctionSignature(item)),
        ]),
    );

    expect(selectors).toMatchObject({
      blueBundlesV1Supply: "0xa4d5ece4",
      blueBundlesV1SupplyCollateralAndBorrow: "0xb1268765",
      blueBundlesV1RepayAndWithdrawCollateral: "0x827d6bd8",
      blueBundlesV1Withdraw: "0xc0229fe8",
      blueBundlesV1MigrateBorrowPosition: "0x9834e387",
    });
  });
});

describe("vaultBundlesV1Abi", () => {
  test("behavior: matches the pinned VaultBundlesV1 selectors", () => {
    const selectors = Object.fromEntries(
      vaultBundlesV1Abi
        .filter((item) => item.type === "function")
        .map((item) => [
          item.name,
          toFunctionSelector(toFunctionSignature(item)),
        ]),
    );

    expect(selectors).toEqual({
      initiator: "0x5c39fcc1",
      vaultBundlesV1Deposit: "0x6bbba4e0",
      vaultBundlesV1Withdraw: "0x932084a8",
      vaultBundlesV1Migrate: "0x8355f776",
    });
  });
});

describe("Public allocator ABI exports", () => {
  test("re-exports the canonical Vault V2 ABI", () => {
    expect(vaultV2BluePublicAllocatorAbi).toBe(
      canonicalVaultV2BluePublicAllocatorAbi,
    );
  });
});

describe("zeroExLeverageBundlesV1Abi", () => {
  test("default: matches the Solidity declarations of ZeroExLeverageBundlesV1 at 3bf5314", () => {
    const expected = parseAbi([
      "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
      "struct PublicAllocations { address vault; address adapter; MarketParams marketParams; bool fromIdle; address sourceAdapter; MarketParams sourceMarketParams; uint128 assets; uint64 penalty; }",
      "constructor(address _blue, address _publicAllocator)",
      "function ALLOWANCE_HOLDER() view returns (address)",
      "function BLUE() view returns (address)",
      "function PUBLIC_ALLOCATOR() view returns (address)",
      "function onMorphoFlashLoan(uint256, bytes flashLoanData)",
      "function onMorphoRepay(uint256 assets, bytes repayData)",
      "function onMorphoSupplyCollateral(uint256, bytes leverData)",
      "function zeroExLeverageBundlesV1Lever(MarketParams marketParams, uint256 collateralAssets, uint256 loanAssets, uint256 minCollateralToBuy, uint256 maxBorrowAssets, bytes swapData, uint256 maxLtv, PublicAllocations[] reallocations, uint256 penaltyAssets, uint256 deadline, address wrappedNative) payable",
      "function zeroExLeverageBundlesV1Delever(MarketParams marketParams, uint256 maxCollateralToSell, uint256 minRepayAssets, bytes swapData, uint256 maxLtv, uint256 deadline)",
      "function zeroExLeverageBundlesV1Close(MarketParams marketParams, uint256 maxCollateralIn, uint256 minLoanOut, bytes swapData, uint256 deadline)",
      "error ApproveReturnedFalse()",
      "error DeadlinePassed()",
      "error ExcessiveInput()",
      "error InconsistentBorrowInput()",
      "error InconsistentPenaltyAssets()",
      "error InconsistentTokens()",
      "error InsufficientOutput()",
      "error LtvExceeded()",
      "error NoCode()",
      "error Reentrancy()",
      "error TransferFromReturnedFalse()",
      "error TransferReturnedFalse()",
      "error UnauthorizedCallback()",
      "error ZeroMinCollateralToBuy()",
    ]);
    const entries = (abi: Abi) =>
      withoutInternalTypes(abi).sort((left: Abi[number], right: Abi[number]) =>
        `${left.type}:${"name" in left ? left.name : ""}`.localeCompare(
          `${right.type}:${"name" in right ? right.name : ""}`,
        ),
      );

    expect(entries(zeroExLeverageBundlesV1Abi)).toEqual(entries(expected));
  });

  test("behavior: matches the selectors forge reports for ZeroExLeverageBundlesV1 at 3bf5314", () => {
    expect(
      zeroExLeverageBundlesV1Abi
        .filter((item) => item.type === "function")
        .map(
          (item) =>
            `${item.name} ${toFunctionSelector(toFunctionSignature(item))}`,
        )
        .sort(),
    ).toEqual([
      "ALLOWANCE_HOLDER 0xc2b814d6",
      "BLUE 0xc011ff64",
      "PUBLIC_ALLOCATOR 0x1d2b6d82",
      "onMorphoFlashLoan 0x31f57072",
      "onMorphoRepay 0x05b4591c",
      "onMorphoSupplyCollateral 0xb1022fdf",
      "zeroExLeverageBundlesV1Close 0xfe0b5c21",
      "zeroExLeverageBundlesV1Delever 0xfbefa75e",
      "zeroExLeverageBundlesV1Lever 0xa4cb68e2",
    ]);
  });

  test("behavior: declares the custom errors of ZeroExLeverageBundlesV1 at 3bf5314", () => {
    expect(
      zeroExLeverageBundlesV1Abi
        .filter((item) => item.type === "error")
        .map((item) => item.name),
    ).toEqual([
      "ApproveReturnedFalse",
      "DeadlinePassed",
      "ExcessiveInput",
      "InconsistentBorrowInput",
      "InconsistentPenaltyAssets",
      "InconsistentTokens",
      "InsufficientOutput",
      "LtvExceeded",
      "NoCode",
      "Reentrancy",
      "TransferFromReturnedFalse",
      "TransferReturnedFalse",
      "UnauthorizedCallback",
      "ZeroMinCollateralToBuy",
    ]);
  });

  test("behavior: has the two-argument constructor", () => {
    const deployArgs = zeroExLeverageBundlesV1Abi.find(
      (item) => item.type === "constructor",
    );

    expect(deployArgs?.inputs.map((input) => input.name)).toEqual([
      "_blue",
      "_publicAllocator",
    ]);
  });
});

describe("0x ABI fragments", () => {
  test("default: match the Solidity declarations at 0x-settler f7340e6", () => {
    expect(withoutInternalTypes(zeroExAllowanceHolderAbi)).toEqual(
      parseAbi([
        "function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes result)",
      ]),
    );
    expect(withoutInternalTypes(zeroExSettlerAbi)).toEqual(
      parseAbi([
        "struct AllowedSlippage { address recipient; address buyToken; uint256 minAmountOut; }",
        "function execute(AllowedSlippage slippage, bytes[] actions, bytes32) payable returns (bool)",
      ]),
    );
    expect(withoutInternalTypes(zeroExSettlerOtherEntryPointsAbi)).toEqual(
      parseAbi([
        "struct AllowedSlippage { address recipient; address buyToken; uint256 minAmountOut; }",
        "function executeWithPermit(AllowedSlippage slippage, bytes[] actions, bytes32, bytes permitData) payable returns (bool)",
        "function executeMetaTxn(AllowedSlippage slippage, bytes[] actions, bytes32, address msgSender, bytes sig) returns (bool)",
      ]),
    );
    expect(withoutInternalTypes(zeroExSettlerRegistryAbi)).toEqual(
      parseAbi([
        "function ownerOf(uint256 tokenId) view returns (address)",
        "function prev(uint128) view returns (address)",
      ]),
    );
  });

  test("behavior: match the 0x-settler selectors at f7340e6", () => {
    expect(functionSelectors(zeroExAllowanceHolderAbi)).toEqual({
      exec: "0x2213bc0b",
    });
    expect(functionSelectors(zeroExSettlerAbi)).toEqual({
      execute: "0x1fff991f",
    });
    expect(functionSelectors(zeroExSettlerOtherEntryPointsAbi)).toEqual({
      executeWithPermit: "0x06b8524c",
      executeMetaTxn: "0xfd3ad6d4",
    });
    expect(functionSelectors(zeroExSettlerRegistryAbi)).toEqual({
      ownerOf: "0x6352211e",
      prev: "0xe2603dc2",
    });
  });

  test("default: the SELECT action matches ISettlerActions.sol L274 at 0x-settler 243fb92, selector 0x42032aef", () => {
    expect(withoutInternalTypes(zeroExSettlerSelectAbi)).toEqual(
      parseAbi([
        "function SELECT(uint256 trialGasLimit, address token, uint256[] targets, bytes[][] candidates)",
      ]),
    );
    expect(functionSelectors(zeroExSettlerSelectAbi)).toEqual({
      SELECT: "0x42032aef",
    });
  });

  test("default: the BASIC and BASIC_PUSH actions match ISettlerActions.sol L240 and L244 at 0x-settler 243fb92", () => {
    expect(withoutInternalTypes(zeroExSettlerBasicAbi)).toEqual(
      parseAbi([
        "function BASIC(address sellToken, uint256 ppm, address pool, uint256 offset, bytes data)",
        "function BASIC_PUSH(address sellToken, uint256 ppm, address pool, uint256 offset, bytes data)",
      ]),
    );
    expect(functionSelectors(zeroExSettlerBasicAbi)).toEqual({
      BASIC: "0x38c9c147",
      BASIC_PUSH: "0xa9354553",
    });
  });
});
