import { type Address, decodeFunctionData, encodeFunctionData, type Hex, parseAbi } from 'viem';
import { describe, expect, test } from 'vitest';

import { type CorpusEntry, readCorpus } from './calldataCorpus.js';
import { routingTableOf } from './calldataRouting.js';

const corpus = readCorpus();

const stored = (operation: string) => {
  const entry = corpus.get(operation);
  if (!entry) {
    throw new Error(`"${operation}" isn't stored.`);
  }
  return entry;
};

/** The routing table of `entry` alone. */
const tableOf = (entry: CorpusEntry) => routingTableOf(new Map([[entry.operation, entry]]));

/** The steps of `entry`. */
const stepsOf = (entry: CorpusEntry) => tableOf(entry).actions[entry.operation];

/** `entry` with the call at `index` changed. */
const withCall = (
  entry: CorpusEntry,
  index: number,
  change: Partial<CorpusEntry['calls'][number]>,
): CorpusEntry => ({
  ...entry,
  calls: entry.calls.with(index, { ...entry.calls[index]!, ...change }),
});

/** No registry ships it, and it is neither the sender nor in any stored input. */
const STRANGER: Address = '0x00000000000000000000000000000000000b0b1E';

const repay = stored('Blue full repay and withdraw collateral, prerequisites as transactions');
const approve = 'approve 0x095ea7b3 on input marketData.market.params.loanToken';
const authorize = 'setAuthorization 0xeecea000 on blue';
const bundle = 'blueBundlesV1RepayAndWithdrawCollateral 0x827d6bd8 on bundles.blueBundlesV1';
const migrate = 'vaultBundlesV1Migrate 0x8355f776 on bundles.vaultBundlesV1';

/** Supplies two collaterals of one market: an approval of each token, then one multicall. */
const batch = stored('Midnight supply collateral batch');
const approveCollateral = 'approve 0x095ea7b3 on input market.collateralParams[].token';
const supplyOnce = 'supplyCollateral 0x32292d96';

describe('routingTableOf', () => {
  test('default', () => {
    const table = tableOf(repay);

    expect(table.actions).toEqual({ [repay.operation]: [approve, authorize, bundle] });
    expect(Object.keys(table.contracts)).toEqual(['blue', 'bundles.blueBundlesV1']);
    expect(table.contracts.blue?.[repay.chainId]).toBe(repay.calls[1]!.to);
    expect(table.contracts['bundles.blueBundlesV1']?.[repay.chainId]).toBe(repay.calls[2]!.to);
  });

  test('behavior: a named contract is listed on the chains no stored action uses too', () => {
    const chainIds = Object.keys(tableOf(repay).contracts['bundles.blueBundlesV1'] ?? {});

    expect(repay.chainId).toBe(1);
    expect(chainIds).toEqual(expect.arrayContaining(['1', '8453']));
  });

  test('behavior: signatures come before calls and name the contract they are for', () => {
    const signed = stored('Blue full repay and withdraw collateral, prerequisites as signatures');

    expect(stepsOf(signed)).toEqual([
      'sign Permit for input marketData.market.params.loanToken',
      'sign Authorization for blue',
      bundle,
    ]);
  });

  test('behavior: a signature for no contract says so', () => {
    const signed = stored('Blue full repay and withdraw collateral, prerequisites as signatures');
    const [permit, authorization] = signed.typedData as readonly {
      readonly domain: Readonly<Record<string, unknown>>;
    }[];
    const { verifyingContract: _verifyingContract, ...domain } = permit!.domain;

    expect(stepsOf({ ...signed, typedData: [{ ...permit, domain }, authorization] })).toEqual([
      'sign Permit for no contract',
      'sign Authorization for blue',
      bundle,
    ]);
  });

  test('behavior: an argument value is not routing', () => {
    const amount = repay.calls[0]!.data.with(2, '1'.padStart(64, '0'));

    expect(stepsOf(withCall(repay, 0, { data: amount }))).toEqual([approve, authorize, bundle]);
  });

  test('behavior: a call made twice in a row is two steps', () => {
    const twice = { ...repay, calls: [repay.calls[0]!, ...repay.calls] };

    expect(stepsOf(twice)).toEqual([approve, approve, authorize, bundle]);
  });

  test('behavior: a reordered call is another routing', () => {
    const [first, second, third] = repay.calls;

    expect(stepsOf({ ...repay, calls: [second!, first!, third!] })).toEqual([
      authorize,
      approve,
      bundle,
    ]);
  });

  test('behavior: a removed call is another routing', () => {
    expect(stepsOf({ ...repay, calls: repay.calls.toSpliced(1, 1) })).toEqual([approve, bundle]);
  });

  test('behavior: a target that is neither registered nor from the inputs keeps its address', () => {
    expect(stepsOf(withCall(repay, 2, { to: STRANGER }))).toEqual([
      approve,
      authorize,
      `blueBundlesV1RepayAndWithdrawCollateral 0x827d6bd8 on ${STRANGER}`,
    ]);
    expect(stepsOf(withCall(repay, 0, { to: STRANGER }))).toEqual([
      `approve 0x095ea7b3 on ${STRANGER}`,
      authorize,
      bundle,
    ]);
  });

  test('behavior: a target from the inputs is named by its input, whatever its address', () => {
    const token = repay.calls[0]!.to;
    const inputs = JSON.parse(
      JSON.stringify(repay.inputs).replaceAll(token, STRANGER),
    ) as CorpusEntry['inputs'];

    expect(stepsOf({ ...withCall(repay, 0, { to: STRANGER }), inputs })).toEqual([
      approve,
      authorize,
      bundle,
    ]);
  });

  test('behavior: a call that moves to another input is another routing', () => {
    const migration = stored('Vault V1 migrate to V2, prerequisites as transactions');
    const { targetVault } = migration.inputs as {
      readonly targetVault: { readonly address: Address };
    };

    expect(stepsOf(migration)).toEqual([
      'approve 0x095ea7b3 on input sourceVault.address',
      migrate,
    ]);
    expect(stepsOf(withCall(migration, 0, { to: targetVault.address }))).toEqual([
      'approve 0x095ea7b3 on input targetVault.address',
      migrate,
    ]);
  });

  test('behavior: a signature that moves to another input is another routing', () => {
    const migration = stored('Vault V1 migrate to V2, prerequisites as signatures');
    const { targetVault } = migration.inputs as {
      readonly targetVault: { readonly address: Address };
    };
    const [permit] = migration.typedData as readonly {
      readonly domain: Readonly<Record<string, unknown>>;
    }[];
    const moved = {
      ...permit,
      domain: { ...permit!.domain, verifyingContract: targetVault.address },
    };

    expect(stepsOf(migration)).toEqual(['sign Permit for input sourceVault.address', migrate]);
    expect(stepsOf({ ...migration, typedData: [moved] })).toEqual([
      'sign Permit for input targetVault.address',
      migrate,
    ]);
  });

  test('behavior: of several inputs that hold a target, the shortest path names it', () => {
    const token = repay.calls[0]!.to;

    expect(JSON.stringify(repay.inputs).split(token).length - 1).toBeGreaterThan(1);
    expect(stepsOf({ ...repay, inputs: { ...repay.inputs, token } })).toEqual([
      'approve 0x095ea7b3 on input token',
      authorize,
      bundle,
    ]);
  });

  test('behavior: of inputs equally deep that hold a target, the first alphabetically names it', () => {
    const token = repay.calls[0]!.to;

    expect(stepsOf({ ...repay, inputs: { pool: token, asset: token, debt: token } })).toEqual([
      'approve 0x095ea7b3 on input asset',
      authorize,
      bundle,
    ]);
  });

  test('behavior: an input names its target whatever the case of its address', () => {
    const token = repay.calls[0]!.to;
    const inputs = JSON.parse(
      JSON.stringify(repay.inputs).replaceAll(token, token.toLowerCase()),
    ) as CorpusEntry['inputs'];

    expect(token).not.toBe(token.toLowerCase());
    expect(stepsOf({ ...repay, inputs })).toEqual([approve, authorize, bundle]);
  });

  test('behavior: a target that is only the account is named the sender', () => {
    expect(stepsOf({ ...withCall(repay, 0, { to: repay.sender }), inputs: {} })).toEqual([
      'approve 0x095ea7b3 on the sender',
      authorize,
      bundle,
    ]);
  });

  test('behavior: a function no ABI reads is named by its selector', () => {
    const unknown = repay.calls[2]!.data.with(0, '0xdeadbeef');

    expect(stepsOf(withCall(repay, 2, { data: unknown }))).toEqual([
      approve,
      authorize,
      '0xdeadbeef on bundles.blueBundlesV1',
    ]);
  });

  test('behavior: a multicall names the function of every call it makes, in order', () => {
    expect(stepsOf(stored('Vault V2 force redeem'))).toEqual([
      'multicall 0xac9650d8 (forceDeallocate 0xe4d38cd8, redeem 0xba087652) on input vaultAddress',
    ]);
  });

  test('behavior: calls on two elements of a list are two steps that read the same', () => {
    expect(new Set(batch.calls.slice(0, 2).map(({ to }) => to)).size).toBe(2);
    expect(stepsOf(batch)).toEqual([
      approveCollateral,
      approveCollateral,
      `multicall 0xac9650d8 (${supplyOnce}, ${supplyOnce}) on midnight`,
    ]);
  });

  test('behavior: a call missing for one element of a list is another routing', () => {
    expect(stepsOf({ ...batch, calls: batch.calls.toSpliced(1, 1) })).toEqual([
      approveCollateral,
      `multicall 0xac9650d8 (${supplyOnce}, ${supplyOnce}) on midnight`,
    ]);
  });

  test('behavior: a call missing from a multicall is another routing', () => {
    const abi = parseAbi(['function multicall(bytes[] calls)']);
    const { args } = decodeFunctionData({ abi, data: batch.calls[2]!.data.join('') as Hex });
    const first = encodeFunctionData({ abi, args: [args[0].slice(0, 1)] });

    expect(args[0]).toHaveLength(2);
    expect(stepsOf(withCall(batch, 2, { data: [first] }))).toEqual([
      approveCollateral,
      approveCollateral,
      `multicall 0xac9650d8 (${supplyOnce}) on midnight`,
    ]);
  });

  test('behavior: a publication to the mempool is not a function call', () => {
    expect(stepsOf(stored('Vault V2 Midnight make lend'))).toEqual([
      'setIsRootRatified 0x63069c02 on midnightAdapterRateRatifierV1',
      'publication on midnightMempool',
    ]);
  });

  test('behavior: build paths that differ are listed apart', () => {
    expect(stepsOf(withCall(repay, 0, { only: 'plan' }))).toEqual({
      entity: [authorize, bundle],
      plan: [approve, authorize, bundle],
    });
  });
});
