import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { main as plan } from './plan-npm-publish.ts';
import { fetchPublishedState, main, publishTarball, tarballIntegrity } from './publish-packages.ts';
import { waitForNpmVersion } from './wait-for-npm-version.ts';

const bytes = new TextEncoder().encode('tarball bytes');
const integrity = tarballIntegrity(bytes);
const name = '@morpho-org/blue-sdk';
const version = '7.3.0-next.1';
const tgz = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'p.tgz');
writeFileSync(tgz, bytes);

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const stablePackument = () =>
  json(200, { versions: { '7.2.0': {} }, time: { '7.2.0': '' }, 'dist-tags': { latest: '7.2.0' } });

/** Registry stub: the version document, then the packument with a `next` tag. */
const registry =
  (options: { versionDoc: () => Response; tags?: Record<string, string> }) =>
  async (url: string): Promise<Response> =>
    url.endsWith(`/${version}`)
      ? options.versionDoc()
      : json(200, {
          versions: { '7.2.0': {}, [version]: {} },
          time: { '7.2.0': '', [version]: '' },
          'dist-tags': options.tags ?? { latest: '7.2.0', next: version },
        });

function run(options: {
  npmExits: number[];
  tag?: 'latest' | 'next';
  fetchFn?: (url: string) => Promise<Response>;
}) {
  const calls: (readonly string[])[] = [];
  const sleeps: number[] = [];
  const result = publishTarball(
    { name, version, tgz },
    {
      tag: options.tag ?? 'next',
      runNpm: (args) => {
        calls.push(args);
        return options.npmExits[calls.length - 1] ?? 1;
      },
      fetchFn: async (url) => {
        if (calls.length === 0) return stablePackument();
        if (options.fetchFn != null) return options.fetchFn(url);
        return url.endsWith(`/${version}`) ? json(404) : stablePackument();
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      log: () => {},
    },
  );
  return { result, calls, sleeps };
}

describe('tarballIntegrity', () => {
  test("matches npm's sha512 SRI format", () => {
    expect(tarballIntegrity(new TextEncoder().encode('abc'))).toBe(
      'sha512-3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw==',
    );
  });
});

describe('fetchPublishedState', () => {
  const pkg = { name, version, integrity };

  test('asks for the exact version with the scope separator encoded', async () => {
    const urls: string[] = [];
    await fetchPublishedState(pkg, async (url) => {
      urls.push(url);
      return json(404);
    });
    expect(urls).toEqual(['https://registry.npmjs.org/@morpho-org%2Fblue-sdk/7.3.0-next.1']);
  });

  test.each([
    { case: 'identical', response: json(200, { dist: { integrity } }) },
    {
      case: 'different',
      response: json(200, {
        dist: { integrity: tarballIntegrity(new Uint8Array()) },
      }),
    },
    { case: 'absent', response: json(404) },
  ])('reports $case', async ({ case: state, response }) => {
    await expect(fetchPublishedState(pkg, async () => response)).resolves.toBe(state);
  });

  test.each([
    { case: 'a server error', response: () => json(503) },
    { case: 'no dist', response: () => json(200, {}) },
    {
      case: 'a sha1 integrity',
      response: () => json(200, { dist: { integrity: 'sha1-x' } }),
    },
  ])('throws on $case', async ({ response }) => {
    await expect(fetchPublishedState(pkg, async () => response())).rejects.toThrow();
  });
});

describe('publishTarball', () => {
  test("behavior: publishes once, with provenance, under the run's dist-tag", async () => {
    const { result, calls } = run({ npmExits: [0] });
    await result;
    expect(calls).toEqual([
      [
        'publish',
        tgz,
        '--provenance',
        '--access',
        'public',
        '--tag',
        'next',
        '--ignore-scripts',
        '--registry',
        'https://registry.npmjs.org',
      ],
    ]);
  });

  test('behavior: counts identical bytes under an up-to-date tag as published', async () => {
    const { result, calls } = run({
      npmExits: [1],
      fetchFn: registry({
        versionDoc: () => json(200, { dist: { integrity } }),
      }),
    });
    await result;
    expect(calls).toHaveLength(1);
  });

  test('behavior: fails at once when npm holds different bytes', async () => {
    const { result, calls } = run({
      npmExits: [1, 0],
      fetchFn: registry({
        versionDoc: () =>
          json(200, {
            dist: { integrity: tarballIntegrity(new Uint8Array()) },
          }),
      }),
    });
    await expect(result).rejects.toThrow('different bytes');
    expect(calls).toHaveLength(1);
  });

  test.each([
    { tag: 'next', tags: { latest: '7.2.0', next: '7.3.0-next.0' } },
    { tag: 'latest', tags: { latest: '7.2.0', next: version } },
  ] as const)(
    'behavior: fails before publishing when an existing version has a lagging $tag tag',
    async ({ tag, tags }) => {
      let publishes = 0;
      const result = publishTarball(
        { name, version, tgz },
        {
          tag,
          fetchFn: registry({
            versionDoc: () => json(200, { dist: { integrity } }),
            tags,
          }),
          runNpm: () => ++publishes,
        },
      );
      await expect(result).rejects.toThrow(`${tag} still points to the older ${tags[tag]}`);
      expect(publishes).toBe(0);
    },
  );

  test('behavior: accepts identical bytes when latest is at the version', async () => {
    const { result, calls } = run({
      npmExits: [1],
      tag: 'latest',
      fetchFn: registry({
        versionDoc: () => json(200, { dist: { integrity } }),
        tags: { latest: version, next: version },
      }),
    });
    await result;
    expect(calls).toHaveLength(1);
  });

  test('behavior: retries while the version is absent or unreadable, then succeeds', async () => {
    let reads = 0;
    const { result, calls, sleeps } = run({
      npmExits: [1, 0],
      fetchFn: async (url) => {
        if (url.endsWith(`/${version}`)) return json(404);
        return ++reads === 1 ? json(503) : stablePackument();
      },
    });
    await result;
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([30_000, 60_000]);
  });

  test('behavior: gives up after three failed tries', async () => {
    const { result, calls } = run({
      npmExits: [1, 1, 1],
    });
    await expect(result).rejects.toThrow('npm publish exited with 1');
    expect(calls).toHaveLength(3);
  });

  test('does not retry a publish after the refreshed channel has advanced', async () => {
    const { result, calls } = run({
      npmExits: [1, 0],
      fetchFn: async (url) => {
        if (url.endsWith(`/${version}`)) return json(404);
        return json(200, {
          versions: { '7.2.0': {}, '7.4.0-next.1': {} },
          time: { '7.2.0': '', '7.4.0-next.1': '' },
          'dist-tags': { latest: '7.2.0', next: '7.4.0-next.1' },
        });
      },
    });
    await expect(result).rejects.toThrow('would move next back');
    expect(calls).toHaveLength(1);
  });

  test.each([false, true])(
    'checks the full stable history after an ambiguous latest upload (newer: %s)',
    async (newer) => {
      const release = '7.3.0';
      let publishes = 0;
      const result = publishTarball(
        { name, version: release, tgz },
        {
          tag: 'latest',
          runNpm: () => ++publishes,
          fetchFn: async (url) => {
            if (publishes === 0) return stablePackument();
            if (url.endsWith(`/${release}`)) return Response.json({ dist: { integrity } });
            return Response.json({
              versions: { [release]: {}, ...(newer ? { '7.4.0': {} } : {}) },
              time: { [release]: '' },
              'dist-tags': { latest: release },
            });
          },
          sleep: async () => {},
          log: () => {},
        },
      );
      if (newer) {
        await expect(result).rejects.toThrow(`latest cannot be ${release}`);
      } else {
        await expect(result).resolves.toBe('exact');
      }
      expect(publishes).toBe(1);
    },
  );

  test('does not invoke npm when the preflight cannot read registry state', async () => {
    let attempts = 0;
    await expect(
      publishTarball(
        { name, version, tgz },
        {
          tag: 'next',
          fetchFn: async () => json(503),
          runNpm: () => ++attempts,
          sleep: async () => {},
        },
      ),
    ).rejects.toThrow('503');
    expect(attempts).toBe(0);
  });
});

describe('main', () => {
  test('waits for a channel after an ambiguous upload even if the full listing lags', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'rows.tsv');
    writeFileSync(file, `${name}\t${version}\t${tgz}\n`);
    let publishes = 0;
    let installReads = 0;
    await main(['--tag', 'next', file], {
      runNpm: () => ++publishes,
      fetchFn: async (url) =>
        url.endsWith(`/${version}`) && publishes > 0
          ? json(200, { dist: { integrity } })
          : stablePackument(),
      sleep: async () => {},
      log: () => {},
      waitForVersion: (options) =>
        waitForNpmVersion({
          ...options,
          fetchFn: async () =>
            Response.json({
              versions: { [version]: {} },
              'dist-tags': ++installReads === 1 ? {} : { next: version },
            }),
          sleep: async () => {},
        }),
    });
    expect(publishes).toBe(1);
    expect(installReads).toBe(2);
  });

  test('uses the rollback pin recorded by the planner without reopening its config', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'publish-packages-'));
    const rollbacks = join(dir, 'rollbacks.json');
    const published = join(dir, 'published.tsv');
    const release = join(dir, 'release.tsv');
    const pending = join(dir, 'pending.tsv');
    const pin = '7.2.0';
    const stable = '7.3.0';
    const packument = () =>
      Response.json({
        versions: { [stable]: {}, [pin]: {} },
        time: { [stable]: '', [pin]: '' },
        'dist-tags': { latest: pin },
      });
    writeFileSync(rollbacks, JSON.stringify({ [name]: { version: pin, reason: 'Rollback' } }));
    writeFileSync(release, `${name}\t${stable}\t${tgz}\n`);
    await plan(['--rollbacks', rollbacks, '--already-published-output', published, release], {
      fetchFn: async () => packument(),
      stderr: () => {},
      stdout: (rows) => writeFileSync(pending, rows),
    });
    const observed: string[] = [];
    await main(['--already-published', published, pending], {
      runNpm: () => {
        throw new Error('unexpected publish');
      },
      fetchFn: async () => packument(),
      waitForVersion: (options) => {
        observed.push(options.version);
        return waitForNpmVersion({
          ...options,
          sleep: async () => {
            throw new Error('unexpected wait');
          },
        });
      },
    });
    expect(observed).toEqual([stable]);
  });

  test.each([
    { tag: 'latest', pin: 'not-a-version' },
    { tag: 'next', pin: '7.2.0' },
  ])('rejects unsupported rollback pin $pin for $tag', async ({ tag, pin }) => {
    const dir = mkdtempSync(join(tmpdir(), 'publish-packages-'));
    const published = join(dir, 'published.tsv');
    const pending = join(dir, 'pending.tsv');
    writeFileSync(published, `${name}\t${version}\t${tgz}\t${pin}\n`);
    writeFileSync(pending, '');
    await expect(
      main(['--tag', tag, '--already-published', published, pending], {
        fetchFn: async () => {
          throw new Error('unexpected registry read');
        },
        runNpm: () => {
          throw new Error('unexpected npm command');
        },
      }),
    ).rejects.toThrow('Invalid publish row');
  });

  test.each([false, true])(
    'rechecks the latest floor for already-published rows (advanced: %s)',
    async (advanced) => {
      const dir = mkdtempSync(join(tmpdir(), 'publish-packages-'));
      const published = join(dir, 'published.tsv');
      const pending = join(dir, 'pending.tsv');
      const existing = '7.3.0';
      const newest = '7.4.0';
      writeFileSync(published, `${name}\t${existing}\t${tgz}\n`);
      writeFileSync(pending, '');

      const result = main(['--already-published', published, pending], {
        runNpm: () => {
          throw new Error('unexpected publish');
        },
        fetchFn: async () =>
          Response.json({
            versions: { [existing]: {}, [newest]: {} },
            'dist-tags': { latest: advanced ? newest : existing },
          }),
        waitForVersion: (options) =>
          waitForNpmVersion({
            ...options,
            sleep: async () => {
              throw new Error('unexpected wait');
            },
          }),
      });
      if (advanced) {
        await expect(result).resolves.toBeUndefined();
      } else {
        await expect(result).rejects.toThrow(`latest cannot be ${existing}`);
      }
    },
  );

  test.each([
    {
      label: 'multiple rows',
      rows: `${name}\t7.1.0\t${tgz}\n${name}\t7.2.0\t${tgz}\n`,
      waits: ['7.1.0', '7.2.0'],
    },
    { label: 'an empty file', rows: '', waits: [] },
  ])('awaits already-published versions before publishing: $label', async ({ rows, waits }) => {
    const dir = mkdtempSync(join(tmpdir(), 'publish-packages-'));
    const published = join(dir, 'published.tsv');
    const pending = join(dir, 'pending.tsv');
    writeFileSync(published, rows);
    writeFileSync(pending, `${name}\t${version}\t${tgz}\n`);
    const events: string[] = [];
    await main(['--already-published', published, pending], {
      fetchFn: async () => stablePackument(),
      waitForVersion: async (identity) => {
        events.push(identity.version);
      },
      runNpm: () => {
        events.push('publish');
        return 0;
      },
      log: () => {},
    });
    expect(events).toEqual([...waits, 'publish', version]);
  });

  test.each([
    {
      label: 'malformed row',
      rows: `${name}\t7.1.0\t${tgz}\n${name}\t7.2.0\n`,
      error: 'Invalid publish row',
      failWait: false,
    },
    {
      label: 'visibility failure',
      rows: `${name}\t7.1.0\t${tgz}\n`,
      error: 'visibility failed',
      failWait: true,
    },
  ])('prevents publishing on already-published $label', async ({ rows, error, failWait }) => {
    const dir = mkdtempSync(join(tmpdir(), 'publish-packages-'));
    const published = join(dir, 'published.tsv');
    const pending = join(dir, 'pending.tsv');
    writeFileSync(published, rows);
    writeFileSync(pending, `${name}\t${version}\t${tgz}\n`);
    let publishes = 0;
    await expect(
      main(['--already-published', published, pending], {
        waitForVersion: async () => {
          if (failWait) throw new Error('visibility failed');
        },
        runNpm: () => {
          publishes++;
          return 0;
        },
        log: () => {},
      }),
    ).rejects.toThrow(error);
    expect(publishes).toBe(0);
  });

  test('publishes each row under the requested tag', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'rows.tsv');
    writeFileSync(file, `${name}\t${version}\t${tgz}\n`);
    const calls: (readonly string[])[] = [];
    const visible: string[] = [];
    await main(['--tag', 'next', file], {
      fetchFn: async () => stablePackument(),
      waitForVersion: async (identity) => {
        expect(identity.channel).toEqual({ tag: 'next', exact: true });
        visible.push(`${identity.name}@${identity.version}`);
      },
      runNpm: (args) => {
        calls.push(args);
        return 0;
      },
      log: () => {},
    });
    expect(calls.map((args) => args.slice(0, 2))).toEqual([['publish', tgz]]);
    expect(visible).toEqual([`${name}@${version}`]);
  });

  test('waits for visibility before publishing the next row', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'rows.tsv');
    writeFileSync(file, `${name}\t${version}\t${tgz}\n${name}\t7.4.0\t${tgz}\n`);
    const events: string[] = [];
    await main([file], {
      fetchFn: async () => stablePackument(),
      runNpm: () => {
        events.push('publish');
        return 0;
      },
      waitForVersion: async (identity) => {
        events.push(identity.version);
      },
      log: () => {},
    });
    expect(events).toEqual(['publish', version, 'publish', '7.4.0']);
  });

  test('stops when visibility fails', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'rows.tsv');
    writeFileSync(file, `${name}\t${version}\t${tgz}\n${name}\t7.4.0\t${tgz}\n`);
    let publishes = 0;
    await expect(
      main([file], {
        fetchFn: async () => stablePackument(),
        runNpm: () => {
          publishes++;
          return 0;
        },
        waitForVersion: async () => {
          throw new Error('visibility failed');
        },
        log: () => {},
      }),
    ).rejects.toThrow('visibility failed');
    expect(publishes).toBe(1);
  });

  test('does nothing for an empty set', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'rows.tsv');
    writeFileSync(file, '');
    await main([file], {
      runNpm: () => {
        throw new Error('unexpected publish');
      },
      waitForVersion: async () => {
        throw new Error('unexpected wait');
      },
    });
  });

  test('rejects a malformed row', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'publish-packages-')), 'rows.tsv');
    writeFileSync(file, `${name}\t${version}\n`);
    await expect(main(['--tag', 'next', file])).rejects.toThrow('Invalid publish row');
  });
});
