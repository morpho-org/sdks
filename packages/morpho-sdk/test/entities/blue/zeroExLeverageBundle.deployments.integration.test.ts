import { MarketParams } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getE2eRuns } from '@morpho-org/morpho-test';
import { zeroExLeverageBundlesV1Bytecode } from '@morpho-org/morpho-test/leverage';
import {
  type ChainAddresses,
  deployments,
  getChainAddresses,
  shippedAddressesRegistry,
} from '@morpho-org/morpho-ts';
import { type AnvilTestClient, createAnvilTestClient, spawnAnvil } from '@morpho-org/test';
import solc from 'solc';
import {
  type Abi,
  type Address,
  type Chain,
  createWalletClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hash,
  type Hex,
  http,
  isAddressEqual,
  maxUint256,
  parseAbi,
  parseAbiParameters,
  parseEther,
  parseEventLogs,
  toFunctionSelector,
  type TransactionReceipt,
  zeroAddress,
} from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect, test } from 'vitest';

import { zeroExAllowanceHolderAbi, zeroExLeverageBundlesV1Abi } from '../../../src/abis.js';

// S-31 of ADR-2026-11-25-zero-ex-leverage-sdk-actions, run against each registered ZeroExLeverageBundlesV1 on a fork
// pinned at its deployment, plus the repeatable checks of the registered address against the deployment.

/**
 * ZeroExLeverageBundlesV1 deployments and the deployer that created them, as recorded in morpho-org/deployments'
 * `address-book.json` at `c5753ea` (morpho-org/deployments#354: `ZeroExLeverageBundlesV1` and `Era3Deployer26`).
 * Stable (988) and Alpen (29032) are deployed but not registered: 0x AllowanceHolder has no code there, so S-31 cannot
 * run its swaps.
 */
const DEPLOYMENTS_ADDRESS_BOOK: {
  readonly [chainId: number]: { readonly bundle: Address; readonly deployer: Address };
} = {
  1: {
    bundle: '0x6E9Ad40D9340B6115354b219eB77e438B9F48D60',
    deployer: '0x432a03078154ce90437b46044cd6d21FAE46b8D9',
  },
  10: {
    bundle: '0xf5Ca1102fd22114880A1aF3f4232965202deb69a',
    deployer: '0xe7D36Ff0F59d8e5a928f00Fe563F834962E2fAFB',
  },
  130: {
    bundle: '0x96FD2f50C35138ff015bF49532Df5326f90B8aD4',
    deployer: '0x1f9433550787EF1e4e3c3175DD5965980154AFcC',
  },
  137: {
    bundle: '0x91F08A83ED2797a7b13a9bDb3Ad78E736f9e2B01',
    deployer: '0xAFDC24f2208dd860a7505B7F1DdC688cbEbEbb37',
  },
  143: {
    bundle: '0x511E19598b77bc24cC6cD287d0E8E2Dc9b6011D2',
    deployer: '0x6fc3c362519bbAE1064b69B2fee00d25Ea08389c',
  },
  196: {
    bundle: '0x10d901550589B1aF4F46d8f2332Ded50e6f7aD5d',
    deployer: '0xe1c72aa93698407b788fCfcDe78848aeA1B15133',
  },
  480: {
    bundle: '0xfcef5D65AE34ae92eaDa71CA090cbe9b43c2eef5',
    deployer: '0x73E0C133Ba028Ef65c95693f1f280CF820f48b79',
  },
  999: {
    bundle: '0x4F25D704efe0057480432a63Ec64d0A5E20349B1',
    deployer: '0x80Eae2702B72BB87d031555423E34c79d17C2e8f',
  },
  4_217: {
    bundle: '0xC5fca573ebC999303Eeab7BAFBfA337f96895851',
    deployer: '0x8887F09C19A629B0646c6e58BBB63B77954d38C4',
  },
  4_663: {
    bundle: '0x5Af16646729D2b652D3A399F1b94a286C6C6FB0D',
    deployer: '0x381a02b4F96ae437aC85110A9e20A20FdA5B6b19',
  },
  5_042: {
    bundle: '0xEF1b00d3b8878335d647fe7E687783E6Fd0f2127',
    deployer: '0xAF8605b70ad6128f34B73C48B843F6BfC592B984',
  },
  8_453: {
    bundle: '0xb693602B277174b5D5808395820885d4C5Ae75FB',
    deployer: '0x253ac21012694ebFd51b026DA1C4afa43EC17A7F',
  },
  42_161: {
    bundle: '0xe9c4452E0714e59bdDC0474fF81794187c21c898',
    deployer: '0xE87ca0300A2813E5139D651a08E6856545a381de',
  },
  747_474: {
    bundle: '0x8Bb6290212479Bca00247D63bdDD709dfE34FadA',
    deployer: '0xA83832E426277b8D2B089d35169C79E2029E65c9',
  },
};

const ALLOWANCE_HOLDER = '0x0000000000001fF3684f28c67538d4D072C22734';

/** Tempo charges gas in this TIP-20 token, so each transaction also logs the sender's gas fee as a Transfer. */
const TEMPO_GAS_FEE_TOKEN = '0x20C0000000000000000000000000000000000000';

/** First block with 0x AllowanceHolder code, on chains where it was deployed after the bundle. */
const ALLOWANCE_HOLDER_DEPLOYMENT_BLOCKS: { readonly [chainId: number]: bigint } = {
  196: 78_046_012n,
};

const MOCKS_SOURCE = `
// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity 0.8.36;

contract S31Token {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }
}

contract S31Oracle {
    function price() external pure returns (uint256) {
        return 1e36;
    }
}

interface IAllowanceHolder {
    function transferFrom(address token, address owner, address recipient, uint256 amount) external returns (bool);
}

/// AllowanceHolder exec target: pulls amountIn of tokenIn from the exec caller, which AllowanceHolder appends to the
/// calldata, and mints amountOut of tokenOut to it.
contract S31Swapper {
    address internal constant ALLOWANCE_HOLDER = ${ALLOWANCE_HOLDER};

    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut) external {
        require(msg.sender == ALLOWANCE_HOLDER);
        address taker = address(bytes20(msg.data[msg.data.length - 20:]));
        IAllowanceHolder(ALLOWANCE_HOLDER).transferFrom(tokenIn, taker, address(this), amountIn);
        S31Token(tokenOut).mint(taker, amountOut);
    }
}`;

type Artifact = { abi: Abi; evm: { bytecode: { object: string } } };
const artifacts = (
  JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'S31Mocks.sol': { content: MOCKS_SOURCE } },
        settings: {
          evmVersion: 'paris',
          outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
        },
      }),
    ),
  ) as { contracts: { 'S31Mocks.sol': Record<'S31Token' | 'S31Oracle' | 'S31Swapper', Artifact> } }
).contracts['S31Mocks.sol'];

const tokenAbi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
]);
const swapperAbi = parseAbi([
  'function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut)',
]);
const deployerAbi = parseAbi(['function deployments(uint256) view returns (address)']);
const marketParamsAbiParameter = '(address,address,address,address,uint256)';

const timeout = 600_000;

const scenario = {
  name: 'zeroExLeverageBundlesV1',
  requires: [
    'blue',
    'adaptiveCurveIrm',
    'vaultV2BluePublicAllocator',
    'bundles.zeroExLeverageBundlesV1',
  ],
} as const;

const runs = getE2eRuns({ scenario, env: process.env });

const deploymentBlockOf = (chainId: number) => {
  const block = deployments[chainId]?.bundles?.zeroExLeverageBundlesV1;
  if (block == null)
    throw new Error(`No ZeroExLeverageBundlesV1 deployment block on chain ${chainId}.`);
  return block;
};

const withFork = async (
  {
    forkUrl,
    chainId,
    forkBlockNumber,
  }: { forkUrl: string; chainId: number; forkBlockNumber: bigint },
  body: (client: AnvilTestClient) => Promise<void>,
) => {
  const node = await spawnAnvil({
    chainId,
    forkUrl,
    forkBlockNumber,
    autoImpersonate: true,
    gasPrice: 0n,
    blockBaseFeePerGas: 0n,
    gasLimit: 100_000_000n,
  });
  try {
    const chain: Chain = { ...mainnet, id: chainId };
    await body(createAnvilTestClient(http(node.rpcUrl), chain) as unknown as AnvilTestClient);
  } finally {
    await node.stopAndWait();
  }
};

type TraceCall = { readonly from: Address; readonly to: Address; readonly input: Hex };

/** Every call of a transaction, outermost first, from Anvil's `ots_traceTransaction`. */
const traceCalls = async (client: AnvilTestClient, hash: Hash): Promise<TraceCall[]> => {
  type Node = { from: string; to?: string; input?: string; calls?: Node[]; children?: Node[] };
  const trace = await client.request<{
    Method: 'ots_traceTransaction';
    Parameters: [Hash];
    ReturnType: Node[];
  }>({ method: 'ots_traceTransaction', params: [hash] });
  const calls: TraceCall[] = [];
  const walk = (node: Node) => {
    if (node.to != null) {
      calls.push({
        from: getAddress(node.from),
        to: getAddress(node.to),
        input: (node.input ?? '0x') as Hex,
      });
    }
    for (const child of [...(node.calls ?? []), ...(node.children ?? [])]) walk(child);
  };
  trace.forEach(walk);
  return calls;
};

/** A fork with the mock market S-31 runs on, and the accounts and calls it uses. */
const setUpMarket = async (client: AnvilTestClient, chainId: number) => {
  const { blue, adaptiveCurveIrm, bundles } = getChainAddresses(chainId);
  const bundle = getAddress(bundles!.zeroExLeverageBundlesV1!);
  const [A, B, lender, deployer] = [
    '0x00000000000000000000000000000000000A11cE',
    '0x0000000000000000000000000000000000000B0b',
    '0x000000000000000000000000000000000000a5e1',
    '0x000000000000000000000000000000000000de91',
  ].map((address) => getAddress(address));
  for (const account of [A!, B!, lender!, deployer!]) {
    await client.setCode({ address: account, bytecode: '0x' });
    await client.setBalance({ address: account, value: parseEther('1000') });
    await client.setFeeTokenBalance({ account, amount: 10n ** 12n });
  }
  const wallet = createWalletClient({ chain: client.chain, transport: http(client.transport.url) });

  /** Sends a transaction whatever its outcome (the test client refuses to send one that reverts). */
  const send = async (account: Address, to: Address, data: Hex): Promise<TransactionReceipt> => {
    const hash = await wallet.sendTransaction({
      account,
      chain: client.chain,
      to,
      data,
      gas: 10_000_000n,
    });
    return client.waitForTransactionReceipt({ hash });
  };
  const sendOk = async (account: Address, to: Address, data: Hex) => {
    const receipt = await send(account, to, data);
    expect(receipt.status).toBe('success');
    return receipt;
  };
  const deploy = async (artifact: Artifact) => {
    const hash = await wallet.sendTransaction({
      account: deployer!,
      chain: client.chain,
      data: `0x${artifact.evm.bytecode.object}`,
      gas: 5_000_000n,
    });
    const { contractAddress, status } = await client.waitForTransactionReceipt({ hash });
    expect(status).toBe('success');
    return getAddress(contractAddress!);
  };

  const loanToken = await deploy(artifacts.S31Token);
  const collateralToken = await deploy(artifacts.S31Token);
  const oracle = await deploy(artifacts.S31Oracle);
  const swapper = await deploy(artifacts.S31Swapper);
  const marketParams = new MarketParams({
    loanToken,
    collateralToken,
    oracle,
    irm: adaptiveCurveIrm,
    lltv: parseEther('0.86'),
  });
  const market = {
    loanToken,
    collateralToken,
    oracle,
    irm: adaptiveCurveIrm,
    lltv: marketParams.lltv,
  } as const;

  const mint = (token: Address, to: Address, amount: bigint) =>
    sendOk(
      deployer!,
      token,
      encodeFunctionData({ abi: tokenAbi, functionName: 'mint', args: [to, amount] }),
    );
  const approve = (account: Address, token: Address, spender: Address, amount: bigint) =>
    sendOk(
      account,
      token,
      encodeFunctionData({ abi: tokenAbi, functionName: 'approve', args: [spender, amount] }),
    );
  const blueCall = (account: Address, data: Hex) => sendOk(account, blue, data);

  await blueCall(
    deployer!,
    encodeFunctionData({ abi: blueAbi, functionName: 'createMarket', args: [market] }),
  );
  await mint(loanToken, lender!, parseEther('10000'));
  await approve(lender!, loanToken, blue, maxUint256);
  await blueCall(
    lender!,
    encodeFunctionData({
      abi: blueAbi,
      functionName: 'supply',
      args: [market, parseEther('10000'), 0n, lender!, '0x'],
    }),
  );

  /** Grants the standing approvals and authorization a leverage user leaves to the bundle. */
  const grantStanding = async (account: Address) => {
    await approve(account, collateralToken, bundle, maxUint256);
    await approve(account, loanToken, bundle, maxUint256);
    await blueCall(
      account,
      encodeFunctionData({ abi: blueAbi, functionName: 'setAuthorization', args: [bundle, true] }),
    );
  };

  const allowanceOf = (token: Address, account: Address) =>
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account, bundle],
    });
  const balanceOf = (token: Address, account: Address) =>
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
    });
  const stateOf = async (account: Address) => {
    const [
      collateralAllowance,
      collateralBalance,
      loanAllowance,
      loanBalance,
      position,
      authorized,
    ] = await Promise.all([
      allowanceOf(collateralToken, account),
      balanceOf(collateralToken, account),
      allowanceOf(loanToken, account),
      balanceOf(loanToken, account),
      client.readContract({
        address: blue,
        abi: blueAbi,
        functionName: 'position',
        args: [marketParams.id, account],
      }),
      client.readContract({
        address: blue,
        abi: blueAbi,
        functionName: 'isAuthorized',
        args: [account, bundle],
      }),
    ]);
    return {
      collateralAllowance,
      collateralBalance,
      loanAllowance,
      loanBalance,
      position,
      authorized,
    };
  };
  const positionOf = async (account: Address) => {
    const [, borrowShares, collateral] = await client.readContract({
      address: blue,
      abi: blueAbi,
      functionName: 'position',
      args: [marketParams.id, account],
    });
    return { borrowShares, collateral };
  };

  const exec = (target: Address, token: Address, amount: bigint, data: Hex) =>
    encodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      functionName: 'exec',
      args: [target, token, amount, target, data],
    });
  const swapData = (tokenIn: Address, tokenOut: Address, amountIn: bigint, amountOut: bigint) =>
    exec(
      swapper,
      tokenIn,
      amountIn,
      encodeFunctionData({
        abi: swapperAbi,
        functionName: 'swap',
        args: [tokenIn, tokenOut, amountIn, amountOut],
      }),
    );
  const lever = (
    collateralAssets: bigint,
    loanAssets: bigint,
    minReceived: bigint,
    maxBorrow: bigint,
    data: Hex,
  ) =>
    encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Lever',
      args: [
        market,
        collateralAssets,
        loanAssets,
        minReceived,
        maxBorrow,
        data,
        maxUint256,
        [],
        0n,
        maxUint256,
        zeroAddress,
      ],
    });
  const delever = (maxSpent: bigint, minReceived: bigint, data: Hex) =>
    encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Delever',
      args: [market, maxSpent, minReceived, data, maxUint256, maxUint256],
    });
  const close = (maxSpent: bigint, minReceived: bigint, data: Hex) =>
    encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Close',
      args: [market, maxSpent, minReceived, data, maxUint256],
    });

  /**
   * Checks a transaction's transfer events and call trace: the bundle only calls Blue, the market tokens and
   * AllowanceHolder; it sends `swap` (the caller-supplied swap calldata) only to AllowanceHolder, and does reach it; and
   * the tokens the bundle pulls as spender, and every Transfer out of `caller`, are exactly `pulls`, from `caller`.
   */
  const expectTraced = async (
    receipt: TransactionReceipt,
    {
      caller,
      swap,
      pulls,
    }: { caller: Address; swap: Hex; pulls: readonly (readonly [Address, bigint])[] },
  ) => {
    const calls = await traceCalls(client, receipt.transactionHash);
    const fromBundle = calls.filter((call) => isAddressEqual(call.from, bundle));
    for (const call of fromBundle) {
      expect(
        [blue, loanToken, collateralToken, ALLOWANCE_HOLDER].map((address) => getAddress(address)),
      ).toContain(call.to);
    }
    const swapCalls = fromBundle.filter((call) => call.input.toLowerCase() === swap.toLowerCase());
    expect(swapCalls.length).toBeGreaterThan(0);
    for (const call of swapCalls) expect(call.to).toBe(ALLOWANCE_HOLDER);

    const bundlePulls = fromBundle.flatMap((call) => {
      if (call.to === getAddress(blue) || call.to === ALLOWANCE_HOLDER) return [];
      const decoded = decodeFunctionData({ abi: erc20Abi, data: call.input });
      if (decoded.functionName !== 'transferFrom') return [];
      const [from, to, amount] = decoded.args;
      expect(getAddress(from)).toBe(caller);
      expect(getAddress(to)).toBe(bundle);
      return [[call.to, amount] as const];
    });
    expect(bundlePulls).toEqual(pulls);

    const outflows = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs })
      .filter(
        (log) =>
          isAddressEqual(log.args.from, caller) &&
          !isAddressEqual(log.address, TEMPO_GAS_FEE_TOKEN),
      )
      .map((log) => [getAddress(log.address), log.args.value] as const);
    expect(outflows).toEqual(pulls);
  };

  return {
    A: A!,
    B: B!,
    blue: getAddress(blue),
    bundle,
    market,
    marketParams,
    loanToken,
    collateralToken,
    send,
    sendOk,
    mint,
    approve,
    blueCall,
    grantStanding,
    stateOf,
    positionOf,
    exec,
    swapData,
    lever,
    delever,
    close,
    expectTraced,
  };
};

describe('ZeroExLeverageBundlesV1 registered deployments', () => {
  test('behavior: every registered address is the deployments address book entry, and the reverse', () => {
    const registered = Object.fromEntries(
      Object.entries(shippedAddressesRegistry as Record<string, ChainAddresses>).flatMap(
        ([chainId, addresses]) => {
          const bundle = addresses.bundles?.zeroExLeverageBundlesV1;
          return bundle == null ? [] : [[chainId, bundle]];
        },
      ),
    );
    expect(registered).toEqual(
      Object.fromEntries(
        Object.entries(DEPLOYMENTS_ADDRESS_BOOK).map(([chainId, { bundle }]) => [chainId, bundle]),
      ),
    );
  });

  test('behavior: S-31 is scheduled on every registered deployment', () => {
    // Without an `E2E_CHAINS` selection, `getE2eRuns` only drops chains missing a required label.
    const scheduled = getE2eRuns({ scenario, env: {} }).map((run) => String(run.target.chainId));
    expect(scheduled.toSorted()).toEqual(Object.keys(DEPLOYMENTS_ADDRESS_BOOK).toSorted());
  });
});

for (const run of runs) {
  const { chainId, chainName } = run.target;
  const title = `ZeroExLeverageBundlesV1 on ${chainName} (${chainId})`;
  if (run.status === 'skip') {
    describe.skip(title, () => {
      test(run.reason, () => {});
    });
    continue;
  }
  const deploymentBlock = deploymentBlockOf(chainId);
  const allowanceHolderBlock = ALLOWANCE_HOLDER_DEPLOYMENT_BLOCKS[chainId] ?? 0n;
  const s31Fork = {
    forkUrl: run.forkUrl,
    chainId,
    forkBlockNumber:
      deploymentBlock > allowanceHolderBlock ? deploymentBlock : allowanceHolderBlock,
  };

  describe(title, () => {
    test(
      'behavior: the deployment block is the first with code, and the code is the reference build for the registered Blue and BluePublicAllocator, created by Era3Deployer26',
      () =>
        withFork(
          { forkUrl: run.forkUrl, chainId, forkBlockNumber: deploymentBlock },
          async (client) => {
            const { blue, vaultV2BluePublicAllocator, bundles } = getChainAddresses(chainId);
            const bundle = bundles!.zeroExLeverageBundlesV1!;
            const { deployer } = DEPLOYMENTS_ADDRESS_BOOK[chainId]!;

            expect(
              await client.getCode({ address: bundle, blockNumber: deploymentBlock - 1n }),
            ).toBeUndefined();
            const { data: reference } = await client.call({
              data: encodeDeployData({
                abi: zeroExLeverageBundlesV1Abi,
                bytecode: zeroExLeverageBundlesV1Bytecode,
                args: [blue, vaultV2BluePublicAllocator!],
              }),
            });
            expect(reference).toBeDefined();
            expect(await client.getCode({ address: bundle })).toBe(reference);

            const read = (functionName: 'BLUE' | 'PUBLIC_ALLOCATOR' | 'ALLOWANCE_HOLDER') =>
              client.readContract({
                address: bundle,
                abi: zeroExLeverageBundlesV1Abi,
                functionName,
              });
            expect(await read('BLUE')).toBe(getAddress(blue));
            expect(await read('PUBLIC_ALLOCATOR')).toBe(getAddress(vaultV2BluePublicAllocator!));
            expect(await read('ALLOWANCE_HOLDER')).toBe(ALLOWANCE_HOLDER);
            expect(
              await client.readContract({
                address: deployer,
                abi: deployerAbi,
                functionName: 'deployments',
                args: [0n],
              }),
            ).toBe(getAddress(bundle));
          },
        ),
      timeout,
    );

    test(
      "S-31 behavior: B's direct callback calls with crafted data revert with UnauthorizedCallback before any other call and leave A unchanged",
      () =>
        withFork(s31Fork, async (client) => {
          const m = await setUpMarket(client, chainId);
          await m.mint(m.collateralToken, m.A, parseEther('100'));
          await m.mint(m.loanToken, m.A, parseEther('100'));
          await m.grantStanding(m.A);
          await m.approve(m.A, m.collateralToken, m.blue, maxUint256);
          await m.blueCall(
            m.A,
            encodeFunctionData({
              abi: blueAbi,
              functionName: 'supplyCollateral',
              args: [m.market, parseEther('50'), m.A, '0x'],
            }),
          );
          const before = await m.stateOf(m.A);

          const steal = m.exec(
            m.collateralToken,
            m.collateralToken,
            0n,
            encodeFunctionData({
              abi: erc20Abi,
              functionName: 'transferFrom',
              args: [m.A, m.B, parseEther('50')],
            }),
          );
          const marketTuple = [
            m.market.loanToken,
            m.market.collateralToken,
            m.market.oracle,
            m.market.irm,
            m.market.lltv,
          ] as const;
          const leverData = encodeAbiParameters(
            parseAbiParameters(`${marketParamsAbiParameter}, uint256, uint256, uint256, bytes`),
            [marketTuple, parseEther('50'), parseEther('50'), parseEther('50'), steal],
          );
          const callbacks: readonly Hex[] = [
            encodeFunctionData({
              abi: zeroExLeverageBundlesV1Abi,
              functionName: 'onMorphoSupplyCollateral',
              args: [parseEther('50'), leverData],
            }),
            encodeFunctionData({
              abi: zeroExLeverageBundlesV1Abi,
              functionName: 'onMorphoRepay',
              args: [
                parseEther('50'),
                encodeAbiParameters(parseAbiParameters('bytes4, bytes'), [
                  toFunctionSelector(
                    'zeroExLeverageBundlesV1Delever((address,address,address,address,uint256),uint256,uint256,bytes,uint256,uint256)',
                  ),
                  encodeAbiParameters(
                    parseAbiParameters(`${marketParamsAbiParameter}, uint256, bytes`),
                    [marketTuple, parseEther('50'), steal],
                  ),
                ]),
              ],
            }),
            encodeFunctionData({
              abi: zeroExLeverageBundlesV1Abi,
              functionName: 'onMorphoFlashLoan',
              args: [
                parseEther('50'),
                encodeAbiParameters(
                  parseAbiParameters(
                    `${marketParamsAbiParameter}, uint256, (address,address,${marketParamsAbiParameter},bool,address,${marketParamsAbiParameter},uint128,uint64)[], bytes`,
                  ),
                  [marketTuple, parseEther('50'), [], leverData],
                ),
              ],
            }),
          ];
          for (const data of callbacks) {
            await expect(client.call({ account: m.B, to: m.bundle, data })).rejects.toThrow(
              toFunctionSelector('UnauthorizedCallback()'),
            );
            const receipt = await m.send(m.B, m.bundle, data);
            expect(receipt.status).toBe('reverted');
            expect(await traceCalls(client, receipt.transactionHash)).toEqual([
              { from: m.B, to: m.bundle, input: data },
            ]);
          }
          expect(await m.stateOf(m.A)).toEqual(before);
        }),
      timeout,
    );

    test(
      "S-31 behavior: B's ordinary and crafted Lever, Delever and Close only move B's own funds, pull tokens only in Lever, and leave A's standing approvals, balances and position unchanged",
      () =>
        withFork(s31Fork, async (client) => {
          expect(
            await client.getCode({ address: ALLOWANCE_HOLDER }),
            '0x AllowanceHolder has no code at the fork block: the bundle cannot swap on this chain',
          ).toBeDefined();
          const m = await setUpMarket(client, chainId);
          const { A, B, collateralToken: C, loanToken: L } = m;

          // A levers once, leaving standing approvals on both pulled tokens and the bundle's authorization.
          await m.mint(C, A, parseEther('150'));
          await m.mint(L, A, parseEther('51'));
          await m.grantStanding(A);
          await m.sendOk(
            A,
            m.bundle,
            m.lever(
              parseEther('100'),
              parseEther('1'),
              parseEther('101'),
              parseEther('100'),
              m.swapData(L, C, parseEther('101'), parseEther('101')),
            ),
          );
          const before = await m.stateOf(A);
          expect(before.collateralAllowance).toBeGreaterThan(0n);
          expect(before.loanAllowance).toBeGreaterThan(0n);
          expect(before.collateralBalance).toBe(parseEther('50'));
          expect(before.loanBalance).toBe(parseEther('50'));
          expect(before.position[2]).toBe(parseEther('201'));
          expect(before.position[1]).toBeGreaterThan(0n);
          expect(before.authorized).toBe(true);
          const expectAUnchanged = async () => expect(await m.stateOf(A)).toEqual(before);

          // B levers on its own position: the bundle pulls exactly collateralAssets and loanAssets from B.
          await m.mint(C, B, parseEther('100'));
          await m.mint(L, B, parseEther('10'));
          await m.grantStanding(B);
          const leverSwap = m.swapData(L, C, parseEther('100'), parseEther('100'));
          const leverReceipt = await m.sendOk(
            B,
            m.bundle,
            m.lever(
              parseEther('100'),
              parseEther('10'),
              parseEther('100'),
              parseEther('90'),
              leverSwap,
            ),
          );
          await m.expectTraced(leverReceipt, {
            caller: B,
            swap: leverSwap,
            pulls: [
              [C, parseEther('100')],
              [L, parseEther('10')],
            ],
          });
          const levered = await m.positionOf(B);
          expect(levered.collateral).toBe(parseEther('200'));
          expect(levered.borrowShares).toBeGreaterThan(0n);
          const bLevered = await m.stateOf(B);
          expect([bLevered.collateralAllowance, bLevered.loanAllowance]).toEqual([
            maxUint256,
            maxUint256,
          ]);
          await expectAUnchanged();

          // B's crafted swap calldata reaches AllowanceHolder from every entrypoint, reverts, and moves nothing.
          const steal = (token: Address) =>
            m.exec(
              token,
              token,
              0n,
              encodeFunctionData({
                abi: erc20Abi,
                functionName: 'transferFrom',
                args: [A, B, parseEther('50')],
              }),
            );
          const crafted: readonly Hex[] = [
            steal(C),
            steal(L),
            m.exec(
              m.blue,
              L,
              0n,
              encodeFunctionData({
                abi: blueAbi,
                functionName: 'withdrawCollateral',
                args: [m.market, parseEther('1'), A, B],
              }),
            ),
            m.exec(
              m.blue,
              L,
              0n,
              encodeFunctionData({
                abi: blueAbi,
                functionName: 'borrow',
                args: [m.market, parseEther('1'), 0n, A, B],
              }),
            ),
            encodeFunctionData({
              abi: tokenAbi,
              functionName: 'transferFrom',
              args: [A, B, parseEther('50')],
            }),
          ];
          const bBefore = await m.stateOf(B);
          for (const swap of crafted) {
            for (const data of [
              m.lever(0n, 0n, 1n, 0n, swap),
              m.delever(parseEther('1'), parseEther('1'), swap),
              m.close(parseEther('1'), parseEther('1'), swap),
            ]) {
              const receipt = await m.send(B, m.bundle, data);
              expect(receipt.status).toBe('reverted');
              await m.expectTraced(receipt, { caller: B, swap, pulls: [] });
              await expectAUnchanged();
            }
          }
          expect(await m.stateOf(B)).toEqual(bBefore);

          // B delevers: it repays debt with sold collateral and pulls nothing from B.
          const deleverSwap = m.swapData(C, L, parseEther('50'), parseEther('50'));
          const deleverReceipt = await m.sendOk(
            B,
            m.bundle,
            m.delever(parseEther('50'), parseEther('50'), deleverSwap),
          );
          await m.expectTraced(deleverReceipt, { caller: B, swap: deleverSwap, pulls: [] });
          const delevered = await m.positionOf(B);
          expect(delevered.collateral).toBe(parseEther('150'));
          expect(delevered.borrowShares).toBeLessThan(levered.borrowShares);
          expect(delevered.borrowShares).toBeGreaterThan(0n);
          await expectAUnchanged();

          // B closes: all debt is repaid and all collateral withdrawn, nothing pulled from B.
          const closeSwap = m.swapData(C, L, parseEther('150'), parseEther('150'));
          const closeReceipt = await m.sendOk(
            B,
            m.bundle,
            m.close(parseEther('150'), parseEther('150'), closeSwap),
          );
          await m.expectTraced(closeReceipt, { caller: B, swap: closeSwap, pulls: [] });
          expect(await m.positionOf(B)).toEqual({ borrowShares: 0n, collateral: 0n });
          await expectAUnchanged();

          // B closes a position without debt: it withdraws and sells the collateral, nothing pulled from B.
          await m.mint(C, B, parseEther('20'));
          await m.approve(B, C, m.blue, parseEther('20'));
          await m.blueCall(
            B,
            encodeFunctionData({
              abi: blueAbi,
              functionName: 'supplyCollateral',
              args: [m.market, parseEther('20'), B, '0x'],
            }),
          );
          const { loanBalance: bLoanBefore } = await m.stateOf(B);
          const noDebtSwap = m.swapData(C, L, parseEther('20'), parseEther('20'));
          const noDebtReceipt = await m.sendOk(
            B,
            m.bundle,
            m.close(parseEther('20'), parseEther('20'), noDebtSwap),
          );
          await m.expectTraced(noDebtReceipt, { caller: B, swap: noDebtSwap, pulls: [] });
          expect(await m.positionOf(B)).toEqual({ borrowShares: 0n, collateral: 0n });
          const bFinal = await m.stateOf(B);
          expect([bFinal.collateralAllowance, bFinal.loanAllowance]).toEqual([
            maxUint256,
            maxUint256,
          ]);
          expect(bFinal.loanBalance).toBe(bLoanBefore + parseEther('20'));
          await expectAUnchanged();
        }),
      timeout,
    );
  });
}
