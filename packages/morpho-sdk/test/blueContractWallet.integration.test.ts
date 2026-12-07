import { getChainAddress } from "@morpho-org/morpho-ts";
import {
  type AnvilTestClient,
  getErpcForkUrl,
  MAINNET_FORK_BLOCK,
} from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import {
  type Address,
  concatHex,
  createWalletClient,
  custom,
  encodeAbiParameters,
  type Hex,
  isAddressEqual,
  maxUint256,
  parseUnits,
} from "viem";
import {
  generatePrivateKey,
  privateKeyToAccount,
  toAccount,
} from "viem/accounts";
import { mainnet } from "viem/chains";
import { assert, describe, expect } from "vitest";
import { fetchAccrualPosition, fetchMarket } from "../src/blue/fetch.js";
import { morphoViemExtension } from "../src/client/index.js";
import {
  applySignatures,
  BundlesPermitMismatchError,
  buildTransactions,
  InvalidSignatureError,
  isRequirementSignature,
  MalformedSignatureError,
  prepareBlueSupply,
  prepareBlueSupplyCollateral,
  prepareBlueWithdraw,
  prepareBlueWithdrawCollateral,
} from "../src/index.js";
import { CbbtcUsdcBlue } from "./fixtures/blue.js";
import { seedDeadSupply } from "./helpers/blue.js";

/** Keyless contract wallet: its owner (the test EOA) sends every call through it, and its owner's key signs for it. */
const WALLET: Address = "0x5aFE00000000000000000000000000000000C0De";
/**
 * Forwarding wallet: calldata `target ++ payload` makes it call `target` with `payload` and the call value,
 * bubbling up the return data or revert. Empty calldata (a native transfer) stops without effect.
 */
const FORWARDER_BYTECODE: Hex =
  "0x36600557005b3660149003806014600037600060008260003460003560601c5af13d600060003e602e573d6000fd5b3d6000f3";
const SUPPLY = parseUnits("1000", 6);
const COLLATERAL = parseUnits("0.01", 8);

type Flow = "supply" | "supplyCollateral" | "withdraw" | "withdrawCollateral";
type Surface = "entity" | "plan";
interface Tx {
  readonly to: Address;
  readonly data: Hex;
  readonly value?: bigint;
}

const test = createViemTest(mainnet, {
  forkUrl:
    process.env.MAINNET_RPC_URL ??
    getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
  forkBlockNumber: MAINNET_FORK_BLOCK,
}).extend<{ client: AnvilTestClient<typeof mainnet> }>({
  client: async ({ client }, use) => {
    await client.setCode({ address: client.account.address, bytecode: "0x" });
    await client.setCode({ address: WALLET, bytecode: FORWARDER_BYTECODE });
    await use(client);
  },
});

const position = (client: AnvilTestClient) =>
  fetchAccrualPosition(WALLET, CbbtcUsdcBlue.id, client);

/** Returns the prerequisite step types and the transactions to send in order, built with supportSignature false. */
const prepare = async (
  client: AnvilTestClient,
  { surface, flow }: { readonly surface: Surface; readonly flow: Flow },
): Promise<{ prerequisites: string[]; txs: Tx[] }> => {
  const market = await fetchMarket(CbbtcUsdcBlue.id, client);
  const positionData = await position(client);
  if (surface === "entity") {
    const blue = client
      .extend(morphoViemExtension({ supportSignature: false }))
      .morpho.blue(CbbtcUsdcBlue, mainnet.id);
    const common = { userAddress: WALLET, deadline: maxUint256 };
    const action =
      flow === "supply"
        ? blue.supply({ ...common, marketData: market, assets: SUPPLY })
        : flow === "supplyCollateral"
          ? blue.supplyCollateral({ ...common, collateralAssets: COLLATERAL })
          : flow === "withdraw"
            ? blue.withdraw({
                ...common,
                positionData,
                shares: positionData.supplyShares,
              })
            : blue.withdrawCollateral({
                ...common,
                positionData,
                collateralAssets: positionData.collateral,
              });
    const requirements = await action.getRequirements();
    expect(requirements.some(isRequirementSignature)).toBe(false);
    return {
      prerequisites: requirements.map(({ action: step }) => step.type),
      txs: [
        ...requirements.flatMap((requirement) =>
          isRequirementSignature(requirement) ? [] : [requirement],
        ),
        action.buildTx(),
      ],
    };
  }
  const common = {
    chainId: mainnet.id,
    account: WALLET,
    marketId: market.id,
    marketData: { chainId: mainnet.id, market },
    supportSignature: false,
    now: (await client.getBlock()).timestamp,
  };
  const positionSnapshot = { chainId: mainnet.id, position: positionData };
  const plan =
    flow === "supply"
      ? await prepareBlueSupply(client, { ...common, assets: SUPPLY })
      : flow === "supplyCollateral"
        ? await prepareBlueSupplyCollateral(client, {
            ...common,
            collateralAssets: COLLATERAL,
          })
        : flow === "withdraw"
          ? await prepareBlueWithdraw(client, {
              ...common,
              positionData: positionSnapshot,
              shares: positionData.supplyShares,
            })
          : await prepareBlueWithdrawCollateral(client, {
              ...common,
              positionData: positionSnapshot,
              collateralAssets: positionData.collateral,
            });
  expect(plan.signatureRequests).toEqual([]);
  return {
    prerequisites: plan.steps.slice(0, -1).map(({ action }) => action.type),
    txs: [...buildTransactions(plan)],
  };
};

/** Sends each transaction from the owner EOA through the wallet, so targets see the wallet as caller. */
const sendFromWallet = async (client: AnvilTestClient, txs: Tx[]) => {
  for (const { to, data, value } of txs) {
    const hash = await client.sendTransaction({
      to: WALLET,
      data: concatHex([to, data]),
      value,
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.to && isAddressEqual(receipt.to, WALLET)).toBe(true);
    expect(receipt.status).toBe("success");
  }
};

const balance = (client: AnvilTestClient, erc20: Address) =>
  client.balanceOf({ erc20, owner: WALLET });

/**
 * Signatures a contract wallet's signTypedData returns, its owner's ECDSA signature as is or wrapped,
 * with the typed error each surface throws before any transaction.
 */
const contractSignatures = [
  {
    wallet: "a 1-of-1 Safe (owner ECDSA signature)",
    wrap: (ownerSignature: Hex) => ownerSignature,
    rejects: {
      entity: { error: InvalidSignatureError, fields: {} },
      plan: { error: InvalidSignatureError, fields: {} },
    },
  },
  {
    wallet: "a smart account (ERC-1271 owner-index wrapper)",
    wrap: (ownerSignature: Hex) =>
      encodeAbiParameters(
        [{ type: "uint256" }, { type: "bytes" }],
        [0n, ownerSignature],
      ),
    rejects: {
      entity: {
        error: MalformedSignatureError,
        fields: { signatureByteLength: 192 },
      },
      plan: {
        error: BundlesPermitMismatchError,
        fields: { field: "signature" },
      },
    },
  },
] as const;

describe.each(["entity", "plan"] as const)("%s", (surface) => {
  const authorization =
    surface === "entity" ? "blueAuthorization" : "morphoAuthorization";

  test("contract wallet with supportSignature false: supply then withdraw by approval and on-chain authorization", async ({
    client,
  }) => {
    const usdc = CbbtcUsdcBlue.loanToken;
    await seedDeadSupply({
      client,
      chainId: mainnet.id,
      market: CbbtcUsdcBlue,
    });
    await client.deal({ erc20: usdc, account: WALLET, amount: SUPPLY });

    const supply = await prepare(client, { surface, flow: "supply" });
    expect(supply.prerequisites).toEqual(["erc20Approval"]);
    await sendFromWallet(client, supply.txs);
    const supplied = await position(client);
    expect(supplied.supplyShares).toBeGreaterThan(0n);
    expect(supplied.supplyAssets).toBeGreaterThanOrEqual(SUPPLY - 1n);
    expect(await balance(client, usdc)).toBe(0n);

    const withdraw = await prepare(client, { surface, flow: "withdraw" });
    expect(withdraw.prerequisites).toEqual([authorization]);
    await sendFromWallet(client, withdraw.txs);
    expect((await position(client)).supplyShares).toBe(0n);
    expect(await balance(client, usdc)).toBeGreaterThanOrEqual(SUPPLY - 1n);
  });

  test("contract wallet with supportSignature false: supplyCollateral then withdrawCollateral", async ({
    client,
  }) => {
    const cbbtc = CbbtcUsdcBlue.collateralToken;
    await client.deal({ erc20: cbbtc, account: WALLET, amount: COLLATERAL });

    const supply = await prepare(client, { surface, flow: "supplyCollateral" });
    expect(supply.prerequisites).toEqual(["erc20Approval"]);
    await sendFromWallet(client, supply.txs);
    expect((await position(client)).collateral).toBe(COLLATERAL);
    expect(await balance(client, cbbtc)).toBe(0n);

    const withdraw = await prepare(client, {
      surface,
      flow: "withdrawCollateral",
    });
    expect(withdraw.prerequisites).toEqual([authorization]);
    await sendFromWallet(client, withdraw.txs);
    expect((await position(client)).collateral).toBe(0n);
    expect(await balance(client, cbbtc)).toBe(COLLATERAL);
  });

  test.for(contractSignatures)(
    "contract wallet with supportSignature true: supply rejects the permit signed by $wallet before any transaction",
    async ({ wrap, rejects }, { client }) => {
      const usdc = CbbtcUsdcBlue.loanToken;
      await seedDeadSupply({
        client,
        chainId: mainnet.id,
        market: CbbtcUsdcBlue,
      });
      await client.deal({ erc20: usdc, account: WALLET, amount: SUPPLY });
      const owner = privateKeyToAccount(generatePrivateKey());
      const walletAccount = toAccount({
        address: WALLET,
        signMessage: () => Promise.reject(new Error("unused")),
        signTransaction: () => Promise.reject(new Error("unused")),
        signTypedData: async (typedData) =>
          wrap(await owner.signTypedData(typedData)),
      });
      const blockBefore = await client.getBlockNumber({ cacheTime: 0 });

      let rejection: unknown;
      if (surface === "entity") {
        const blue = client
          .extend(morphoViemExtension({ supportSignature: true }))
          .morpho.blue(CbbtcUsdcBlue, mainnet.id);
        const action = blue.supply({
          userAddress: WALLET,
          marketData: await blue.getMarketData(),
          assets: SUPPLY,
          deadline: maxUint256,
        });
        const requirements = await action.getRequirements();
        expect(requirements.map(({ action: step }) => step.type)).toEqual([
          "permit",
        ]);
        const [permit] = requirements;
        assert(permit !== undefined && isRequirementSignature(permit));
        const walletClient = createWalletClient({
          account: walletAccount,
          chain: mainnet,
          transport: custom(client),
        });
        rejection = await permit
          .sign(walletClient, WALLET)
          .catch((cause: unknown) => cause);
      } else {
        const market = await fetchMarket(CbbtcUsdcBlue.id, client);
        const plan = await prepareBlueSupply(client, {
          chainId: mainnet.id,
          account: WALLET,
          marketId: market.id,
          marketData: { chainId: mainnet.id, market },
          assets: SUPPLY,
          supportSignature: true,
          now: (await client.getBlock()).timestamp,
        });
        expect(plan.steps.map(({ action }) => action.type)).toEqual([
          "blueSupply",
        ]);
        const [permit] = plan.signatureRequests;
        assert(permit?.kind === "permit");
        expect(permit.args.spender).toBe(
          getChainAddress(mainnet.id, "bundles.blueBundlesV1"),
        );
        const signature = await walletAccount.signTypedData(permit.typedData);
        try {
          applySignatures(plan, [{ id: permit.id, signature }]);
        } catch (cause) {
          rejection = cause;
        }
      }

      expect(rejection).toBeInstanceOf(rejects[surface].error);
      expect(rejection).toMatchObject(rejects[surface].fields);
      expect(await client.getBlockNumber({ cacheTime: 0 })).toBe(blockBefore);
      expect(await balance(client, usdc)).toBe(SUPPLY);
    },
  );
});
