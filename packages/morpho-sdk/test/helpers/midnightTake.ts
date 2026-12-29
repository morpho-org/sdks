import type { AnvilTestClient } from '@morpho-org/test';

import {
  Market,
  MarketParams,
  MarketUtils,
  midnightAbi,
  Offer,
  OfferUtils,
  SetterRatifierUtils,
  setterRatifierAbi,
  Tree,
} from '@morpho-org/midnight-sdk';
import { ChainId, getChainAddress } from '@morpho-org/morpho-ts';
import {
  type Address,
  concatHex,
  erc20Abi,
  maxUint256,
  padHex,
  parseEther,
  toHex,
  zeroAddress,
} from 'viem';
import { base } from 'viem/chains';

import { type MidnightTakeableOffer, morphoViemExtension } from '../../src/index.js';

/** Anvil client on the Base fork these helpers set Midnight up on. */
export type BaseMidnightClient = AnvilTestClient<typeof base>;
type Client = BaseMidnightClient;

export const usdc = getChainAddress(ChainId.BaseMainnet, 'usdc');
const wNative = getChainAddress(ChainId.BaseMainnet, 'wNative');
export const midnight = getChainAddress(ChainId.BaseMainnet, 'midnight');
const bundles = getChainAddress(ChainId.BaseMainnet, 'midnightBundlesV2');
const ratifier = getChainAddress(ChainId.BaseMainnet, 'setterRatifier');
const oracle = '0x0000000000000000000000000000000000080000' as Address;
const maker = '0x9000000000000000000000000000000000000001' as Address;

export const marketFor = (maturity = 2_000_000_000n) =>
  new Market({
    params: new MarketParams({
      chainId: base.id,
      midnight,
      loanToken: usdc,
      collateralParams: [
        {
          token: wNative,
          lltv: 770_000_000_000_000_000n,
          liquidationCursor: 300_000_000_000_000_000n,
          oracle,
        },
      ],
      maturity,
      rcfThreshold: 0n,
      enterGate: zeroAddress,
      liquidatorGate: zeroAddress,
    }),
    totalUnits: 0n,
    lossFactor: 0n,
    withdrawable: 0n,
    continuousFeeCredit: 0n,
    settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
    continuousFee: 0,
    tickSpacing: 1,
  });

/** Prices every collateral at 1 loan asset per WAD of collateral. */
export const installOracle = (client: Client) =>
  client.setCode({
    address: oracle,
    bytecode: concatHex(['0x7f', padHex(toHex(10n ** 36n), { size: 32 }), '0x60005260206000f3']),
  });

const authorize = async (client: Client, account: Address) => {
  await client.setBalance({ address: account, value: parseEther('1') });
  await client.writeContract({
    account,
    address: midnight,
    abi: midnightAbi,
    functionName: 'setIsAuthorized',
    args: [ratifier, true, account],
  });
};

/** Ratifies one offer by `offerMaker` through the setter ratifier and funds its side. */
export const prepareOffer = async (
  client: Client,
  market: Market,
  params: {
    readonly buy: boolean;
    readonly units: bigint;
    readonly offerMaker?: Address;
    readonly tick?: bigint;
    readonly expiry?: bigint;
  },
): Promise<MidnightTakeableOffer> => {
  const offerMaker = params.offerMaker ?? maker;
  await authorize(client, offerMaker);
  // A self-take is skipped before any transfer, so the taker's own offer needs no funding.
  if (params.buy && offerMaker !== client.account.address) {
    await client.deal({
      erc20: usdc,
      account: offerMaker,
      amount: params.units * 2n,
    });
    await client.writeContract({
      account: offerMaker,
      address: usdc,
      abi: erc20Abi,
      functionName: 'approve',
      args: [midnight, maxUint256],
    });
  } else if (!params.buy) {
    const collateral = parseEther('1000000');
    await client.deal({
      erc20: wNative,
      account: offerMaker,
      amount: collateral,
    });
    await client.writeContract({
      account: offerMaker,
      address: wNative,
      abi: erc20Abi,
      functionName: 'approve',
      args: [midnight, collateral],
    });
    await client.writeContract({
      account: offerMaker,
      address: midnight,
      abi: midnightAbi,
      functionName: 'supplyCollateral',
      args: [MarketUtils.toStruct(market.params), 0n, collateral, offerMaker],
    });
  }
  const offer = Offer.create({
    market: market.params,
    buy: params.buy,
    maker: offerMaker,
    start: 0n,
    expiry: params.expiry ?? market.params.maturity,
    tick: params.tick ?? 5_000n,
    ratifier,
    reduceOnly: false,
    maxUnits: params.units,
    continuousFeeCap: maxUint256,
  });
  const tree = Tree.create([offer]);
  await client.writeContract({
    account: offerMaker,
    address: ratifier,
    abi: setterRatifierAbi,
    functionName: 'setIsRootRatified',
    args: [offerMaker, tree.root, true],
  });
  const item = SetterRatifierUtils.ratify({ tree })[0]!;
  return {
    units: params.units,
    offer: OfferUtils.toStruct({ offer: item.offer }),
    ratifierData: item.ratifierData,
  };
};

/** Funds and authorizes the test account as a MidnightBundlesV2 taker. */
export const prepareTaker = async (client: Client, assets: bigint) => {
  await client.deal({
    erc20: usdc,
    account: client.account.address,
    amount: assets,
  });
  await client.writeContract({
    address: usdc,
    abi: erc20Abi,
    functionName: 'approve',
    args: [bundles, maxUint256],
  });
  await client.writeContract({
    address: midnight,
    abi: midnightAbi,
    functionName: 'setIsAuthorized',
    args: [bundles, true, client.account.address],
  });
};

/** Supplies the test account's collateral, so it can sell units it does not hold. */
export const supplyTakerCollateral = async (client: Client, market: Market) => {
  const collateral = parseEther('10');
  await client.deal({
    erc20: wNative,
    account: client.account.address,
    amount: collateral,
  });
  await client.writeContract({
    address: wNative,
    abi: erc20Abi,
    functionName: 'approve',
    args: [midnight, collateral],
  });
  await client.writeContract({
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(market.params), 0n, collateral, client.account.address],
  });
};

export const entityFor = (client: Client) =>
  client.extend(morphoViemExtension()).morpho.midnight(base.id);
