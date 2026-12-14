import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { readContractRestructured } from '@morpho-org/blue-sdk-viem';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { erc20Abi, getAddress, parseUnits } from 'viem';

/** Account that supplies the liquidity of the markets `setUpLltvMarket` creates. */
const supplier = getAddress('0x5555555555555555555555555555555555555555');

/**
 * Creates, when Blue has none, the market of `marketParams`'s tokens, oracle and IRM at `lltv`, and supplies it
 * `liquidity` loan tokens, so a quote recorded for `marketParams`'s pair also replays there.
 *
 * @param client - Fork client.
 * @param marketParams - Market whose tokens, oracle and IRM the new market keeps.
 * @param lltv - WAD-scaled LLTV of the new market, one Blue has enabled.
 * @param liquidity - Loan tokens to supply.
 * @returns The market's params.
 */
export const setUpLltvMarket = async (
  client: AnvilTestClient,
  {
    marketParams,
    lltv,
    liquidity,
  }: { readonly marketParams: MarketParams; readonly lltv: bigint; readonly liquidity: bigint },
) => {
  const params = new MarketParams({ ...marketParams, lltv });
  const { blue } = getChainAddresses(client.chain.id);
  await client.impersonateAccount({ address: supplier });
  await client.setBalance({ address: supplier, value: parseUnits('1', 18) });
  await client.deal({ erc20: params.loanToken, account: supplier, amount: liquidity });
  const { lastUpdate } = await readContractRestructured(client, {
    address: blue,
    abi: blueAbi,
    functionName: 'market',
    args: [params.id],
  });
  if (lastUpdate === 0n) {
    await client.writeContract({
      account: supplier,
      address: blue,
      abi: blueAbi,
      functionName: 'createMarket',
      args: [params],
    });
  }
  await client.writeContract({
    account: supplier,
    address: params.loanToken,
    abi: erc20Abi,
    functionName: 'approve',
    args: [blue, liquidity],
  });
  await client.writeContract({
    account: supplier,
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [params, liquidity, 0n, supplier, '0x'],
  });
  return params;
};
