import { fc, test as propertyTest } from '@fast-check/vitest';
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  maxUint256,
  parseSignature,
  type TypedDataDefinition,
  type TypedDataParameter,
} from 'viem';
import { describe, expect, test } from 'vitest';

import { blueAbi, blueBundlesV1Abi } from '../../../src/abis.js';
import { type CorpusEntry, readCorpus } from '../calldataCorpus.js';
import { signerWalletClient } from '../signer.js';
import { summarize } from './index.js';

const corpus = readCorpus();
const entries = [...corpus.values()];

const stored = (operation: string) => {
  const entry = corpus.get(operation);
  if (!entry) {
    throw new Error(`"${operation}" isn't stored.`);
  }
  return entry;
};

/** `entry` with the call at `index` changed. */
const withCall = (
  entry: CorpusEntry,
  index: number,
  change: Partial<CorpusEntry['calls'][number]>,
): CorpusEntry => ({
  ...entry,
  calls: entry.calls.with(index, { ...entry.calls[index]!, ...change }),
});

/** The lines of a section of a summary. */
const sectionOf = (summary: string, title: string) =>
  summary.split(`## ${title}\n\n`)[1]?.split('\n\n')[0]?.split('\n');

const lever = stored('Blue lever');
const borrow = stored('Blue borrow, prerequisites as signatures');
const collateralApproval = 0;

describe('summarize', () => {
  const anyDigit = fc
    .constantFrom(
      ...entries.flatMap((entry) => entry.calls.map((_call, call) => ({ entry, call }))),
    )
    .chain(({ entry, call }) =>
      fc.record({
        entry: fc.constant(entry),
        call: fc.constant(call),
        word: fc.nat(entry.calls[call]!.data.length - 1),
        digit: fc.nat(),
        value: fc.constantFrom(...'0123456789abcdef'),
      }),
    );
  propertyTest.prop([anyDigit], { numRuns: 200 })(
    'any changed digit of the stored calldata changes the summary',
    async ({ entry, call, word, digit, value }) => {
      const data = entry.calls[call]!.data;
      const digits = data[word]!.replace(/^0x/, '');
      const at = data[word]!.length - 1 - (digit % digits.length);
      fc.pre(data[word]![at] !== value);
      const changed = `${data[word]!.slice(0, at)}${value}${data[word]!.slice(at + 1)}`;
      expect(await summarize(withCall(entry, call, { data: data.with(word, changed) }))).not.toBe(
        await summarize(entry),
      );
    },
  );

  test('behavior: an approval that becomes unlimited is spelled out and stays open', async () => {
    const [selector, spender] = lever.calls[collateralApproval]!.data;
    const exact = withCall(lever, collateralApproval, {
      data: [selector!, spender!, 10_000_000n.toString(16).padStart(64, '0')],
    });
    const [before, after] = [await summarize(exact), await summarize(lever)];
    const given = 'Permissions given or taken back';
    const left = 'Permissions left open after the action';
    const label = '- Call 1: `zeroExLeverageBundlesV1` may take';
    expect(sectionOf(before, given)).toContain(
      `${label} exactly 10,000,000 base units of \`0xcbB7…33Bf\`.`,
    );
    expect(sectionOf(after, given)).toContain(`${label} **UNLIMITED** \`0xcbB7…33Bf\`.`);
    expect(sectionOf(before, left)?.join('\n')).not.toContain('`0xcbB7…33Bf`');
    expect(sectionOf(after, left)).toContain(
      '- `zeroExLeverageBundlesV1` may still take **UNLIMITED** `0xcbB7…33Bf`.',
    );
  });

  test('behavior: what an exact approval leaves after the action is shown', async () => {
    const [selector, spender] = lever.calls[collateralApproval]!.data;
    const larger = withCall(lever, collateralApproval, {
      data: [selector!, spender!, 10_000_001n.toString(16).padStart(64, '0')],
    });
    expect(sectionOf(await summarize(larger), 'Permissions left open after the action')).toContain(
      '- `zeroExLeverageBundlesV1` may still take exactly 1 base units of `0xcbB7…33Bf`.',
    );
  });

  test.each([
    { name: 'use all of it', approved: 20_000_000n, left: undefined },
    { name: 'use part of it', approved: 25_000_000n, left: '5,000,000' },
    { name: 'would take more than it', approved: 15_000_000n, left: undefined },
  ])(
    'behavior: an approval counts every known pull when two calls $name',
    async ({ approved, left }) => {
      const [selector, spender] = lever.calls[collateralApproval]!.data;
      const approving = withCall(lever, collateralApproval, {
        data: [selector!, spender!, approved.toString(16).padStart(64, '0')],
      });
      const twice = { ...approving, calls: [...approving.calls, lever.calls.at(-1)!] };
      const open = sectionOf(await summarize(twice), 'Permissions left open after the action');
      expect(open?.filter((line) => line.includes('`0xcbB7…33Bf`'))).toEqual(
        left === undefined
          ? []
          : [
              `- \`zeroExLeverageBundlesV1\` may still take exactly ${left} base units of \`0xcbB7…33Bf\`.`,
            ],
      );
    },
  );

  test.each([
    { name: 'the target', change: { to: '0x000000000000000000000000000000000000dEaD' } as const },
    { name: 'the native value', change: { value: '1' } },
  ])('behavior: changing $name changes the summary of every call', async ({ change }) => {
    for (const entry of entries) {
      const summary = await summarize(entry);
      for (const index of entry.calls.keys()) {
        expect(await summarize(withCall(entry, index, change))).not.toBe(summary);
      }
    }
  });

  test('behavior: a call to another contract than the registered one is flagged', async () => {
    const to = '0x000000000000000000000000000000000000dEaD';
    expect(await summarize(withCall(borrow, 0, { to }))).toContain(
      "**UNEXPECTED TARGET**: `0x0000…dEaD` isn't the registered `bundles.blueBundlesV1`.",
    );
  });

  test('behavior: calldata of an unknown function is shown as not decoded', async () => {
    const summary = await summarize(withCall(borrow, 0, { data: ['0xdeadbeef', '00'.repeat(32)] }));
    expect(summary).toContain('**CALL NOT DECODED**: its effects are unknown.');
    expect(summary).toMatch(/The calldata is \*\*NOT DECODED\*\*, 36 bytes, keccak256 `0x/);
  });

  test("behavior: compressed bytes that don't change the offers change the summary", async () => {
    const make = stored('Midnight make borrow');
    const { data } = make.calls[1]!;
    const word = data.findIndex((digits) => digits.includes('1f8b0800000000'));
    const changed = data[word]!.replace('1f8b0800000000', '1f8b0800000001');
    expect(word).toBeGreaterThan(0);
    expect(await summarize(withCall(make, 1, { data: data.with(word, changed) }))).not.toBe(
      await summarize(make),
    );
  });

  test('behavior: a decoded function without a rule is shown as such', async () => {
    const data: Hex = encodeFunctionData({
      abi: blueAbi,
      functionName: 'setFeeRecipient',
      args: [borrow.sender],
    });
    const blue = stored('Blue borrow, prerequisites as transactions').calls[0]!.to;
    expect(await summarize(withCall(borrow, 0, { to: blue, data: [data] }))).toContain(
      '**NO EFFECT RULE** for `setFeeRecipient`: only its arguments are shown.',
    );
  });

  test('behavior: a signature is matched with the message its call submits', async () => {
    expect(await summarize(borrow)).toContain('- Call 1, with signature 1, valid until');
    const [typedData] = borrow.typedData as readonly { readonly message: object }[];
    const other = {
      ...borrow,
      typedData: [{ ...typedData, message: { ...typedData!.message, nonce: '8' } }],
    };
    const summary = await summarize(other);
    expect(summary).toContain('**MATCHES NO TYPED DATA**');
    expect(summary).toContain('is **USED BY NO CALL**. Whoever holds it can submit it.');
  });

  test('behavior: a signature the contract would reject matches no call', async () => {
    const account = signerWalletClient.account!;
    expect(account.address).toBe(borrow.sender);
    const [message] = borrow.typedData as readonly TypedDataDefinition[];
    const { functionName, args } = decodeFunctionData({
      abi: blueBundlesV1Abi,
      data: borrow.calls[0]!.data.join('') as Hex,
    });
    if (functionName !== 'blueBundlesV1SupplyCollateralAndBorrow') {
      throw new Error(`"${functionName}" isn't the borrow.`);
    }
    const signing = async (changes: object) => {
      const typedData = { ...message!, ...changes };
      const { r, s, yParity } = parseSignature(
        await signerWalletClient.signTypedData({ ...typedData, account }),
      );
      const authorization = { ...args[5], signature: { v: 27 + yParity, r, s } };
      const data = encodeFunctionData({
        abi: blueBundlesV1Abi,
        functionName,
        args: args.with(5, authorization) as unknown as typeof args,
      });
      return summarize({ ...withCall(borrow, 0, { data: [data] }), typedData: [typedData] });
    };
    const { domain, types } = message!;
    expect(await signing({})).toContain('- Call 1, with signature 1, valid until');
    const fields = types.Authorization as readonly TypedDataParameter[];
    for (const changes of [
      { domain: { ...domain, chainId: 8453 } },
      { domain: { ...domain, name: 'Morpho' } },
      { types: { ...types, Authorization: fields.toReversed() } },
    ]) {
      expect(await signing(changes)).toContain('**MATCHES NO TYPED DATA**');
    }
  });

  test("behavior: a permit says what of its token isn't checked", async () => {
    for (const [operation, unchecked] of [
      [
        'Blue supply, prerequisites as signatures',
        "the token's name and version and the permit's nonce",
      ],
      [
        'Vault V1 deposit, prerequisites as signatures',
        "that `0x0000…1003`, the token it is signed for, is the vault's asset, the token's name and version and the permit's nonce",
      ],
      ['Vault V1 withdraw, prerequisites as signatures', "the token's name and version"],
    ] as const) {
      expect(await summarize(stored(operation))).toContain(`(not checked here: ${unchecked}): `);
    }
    expect(await summarize(borrow)).not.toContain('checked');
  });

  test('behavior: a repayment without offers lists no limit on them', async () => {
    const limit = "The market's continuous fee must be at most";
    const direct = await summarize(stored('Midnight full repay and withdraw collateral'));
    expect(direct).not.toContain(limit);
    expect(direct).not.toContain('The offers may only');
    expect(direct).toContain('All of it is repaid directly');
    const filled = await summarize(stored('Midnight take repay and withdraw collateral'));
    expect(filled).toContain(limit);
  });

  test('behavior: an unlimited LTV reads differently when the call adds no risk', async () => {
    const none = 'No LTV check on Blue market 1: the call neither borrows nor withdraws collateral';
    const unlimited = '**NO LTV LIMIT** on Blue market 1';
    for (const operation of ['Blue supply collateral', 'Blue full repay']) {
      const safe = await summarize(stored(`${operation}, prerequisites as transactions`));
      expect(safe).toContain(none);
      expect(safe).not.toContain(unlimited);
    }
    const { data } = borrow.calls[0]!;
    const maxLtv = data.with(8, maxUint256.toString(16));
    expect(await summarize(withCall(borrow, 0, { data: maxLtv }))).toContain(unlimited);
  });

  test('behavior: native currency is part of the payment, not added to it', async () => {
    const midnight = await summarize(stored('Midnight supply collateral with native'));
    expect(sectionOf(midnight, 'Tokens')).toEqual([
      "- Call 3: The account sends 40 wei of native currency and gets it back as `wNative` first, so it funds the payments in `wNative` below and isn't added to them.",
      '- Call 3: The account pays exactly 100 base units of `wNative`.',
    ]);
    const supply = stored('Blue supply, prerequisites as transactions');
    const last = supply.calls.length - 1;
    expect(await summarize(withCall(supply, last, { value: '100' }))).toContain(
      'The account sends 100 wei of native currency as the payment below',
    );
  });

  test('behavior: a rolling minimum never hides that the whole debt can be rolled', async () => {
    const rolling = stored('Midnight set Blue fallback rolling');
    const index = rolling.calls.length - 1;
    const { data } = rolling.calls[index]!;
    expect(await summarize(rolling)).toContain(
      'at least 5 base units at a time or the whole debt at once',
    );
    const words = data.with(8, maxUint256.toString(16));
    expect(await summarize(withCall(rolling, index, { data: words }))).toContain(
      'added to that debt, only the whole debt at once',
    );
  });

  test.each([
    { operation: 'Midnight make borrow', activation: 1 },
    { operation: 'Vault V2 Midnight make lend', activation: 0 },
  ])(
    'behavior: an offer of $operation outside the activated root is flagged',
    async ({ operation, activation }) => {
      const make = stored(operation);
      const summary = await summarize(make);
      const marker = 'is **NOT UNDER AN ACTIVATED ROOT**: its proof is for root';
      expect(summary).not.toContain(marker);
      const root = summary.match(/under root `0x([0-9a-f]{64})`/)![1]!;
      const { data } = make.calls[activation]!;
      const word = data.findIndex((digits) => digits.toLowerCase() === root);
      expect(word).toBeGreaterThan(0);
      for (const other of ['ab'.repeat(32), '00'.repeat(32)]) {
        const changed = data.with(word, other);
        expect(await summarize(withCall(make, activation, { data: changed }))).toContain(marker);
      }
    },
  );

  test('behavior: a revoked approval is not left open', async () => {
    const [token] = lever.calls;
    const revoke = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: ['0xb693602B277174b5D5808395820885d4C5Ae75FB', 0n],
    });
    const summary = await summarize({
      ...lever,
      calls: [...lever.calls, { to: token!.to, value: '0', data: [revoke] }],
    });
    expect(summary).toContain('`zeroExLeverageBundlesV1` may no longer take `0xcbB7…33Bf`.');
    expect(sectionOf(summary, 'Permissions left open after the action')).not.toContain(
      '- `zeroExLeverageBundlesV1` may still take **UNLIMITED** `0xcbB7…33Bf`.',
    );
  });
});
