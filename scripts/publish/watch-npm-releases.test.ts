import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';

import { main, releaseIssueTitle, selectRecentVersions } from './watch-npm-releases.ts';

const NOW_MS = Date.parse('2026-09-29T12:00:00.000Z');
const ENV = {
  GITHUB_TOKEN: 'test-token',
  GITHUB_REPOSITORY: 'morpho-org/sdks',
};
const ISSUE_BODY =
  'Opened by npm-release-watch. A Devin Automation verifies this release and comments here.\n\nhttps://www.npmjs.com/package/@morpho-org/blue-sdk/v/1.2.3';

function createRepository(packages: { directory: string; name: string }[]): string {
  const cwd = mkdtempSync(join(tmpdir(), 'npm-release-watch-test-'));
  for (const { directory, name } of packages) {
    const packageDirectory = join(cwd, 'packages', directory);
    mkdirSync(packageDirectory, { recursive: true });
    writeFileSync(join(packageDirectory, 'package.json'), JSON.stringify({ name, private: false }));
  }
  return cwd;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const GRAPHQL_URL = 'https://api.github.com/graphql';

function graphQLIssues(nodes: unknown[] = [], endCursor: string | null = null): Response {
  return jsonResponse({
    data: {
      repository: {
        issues: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } },
      },
    },
  });
}

function releasePackument(
  nowMs: number,
  versions: string[] = ['1.2.3'],
): {
  versions: Record<string, object>;
  time: Record<string, string>;
} {
  return {
    versions: Object.fromEntries(versions.map((version) => [version, {}])),
    time: Object.fromEntries(
      versions.map((version, index) => [
        version,
        new Date(nowMs - (versions.length - index) * 1_000).toISOString(),
      ]),
    ),
  };
}

describe('selectRecentVersions', () => {
  test('includes the lower boundary and sorts by publish time', () => {
    const lowerBound = NOW_MS - 48 * 60 * 60 * 1000;
    expect(
      selectRecentVersions(
        {
          versions: {
            '1.0.0': {},
            '1.0.1': {},
            '1.0.3': {},
          },
          time: {
            created: new Date(lowerBound).toISOString(),
            modified: new Date(lowerBound + 1).toISOString(),
            '1.0.0': new Date(lowerBound + 60_000).toISOString(),
            '1.0.1': new Date(lowerBound - 1).toISOString(),
            '1.0.3': new Date(lowerBound).toISOString(),
            'missing-manifest': new Date(lowerBound + 120_000).toISOString(),
          },
        },
        NOW_MS,
      ),
    ).toEqual({ recent: ['1.0.3', '1.0.0'], untimed: [] });
  });

  test.each([
    ['missing', {}],
    ['unparsable', { '1.0.0': 'not-a-date' }],
  ])('returns a %s publish time as untimed', (_case, time) => {
    expect(selectRecentVersions({ versions: { '1.0.0': {} }, time }, NOW_MS)).toEqual({
      recent: [],
      untimed: ['1.0.0'],
    });
  });

  test('keeps timed recent versions when another version is untimed', () => {
    expect(
      selectRecentVersions(
        {
          versions: { '1.0.0': {}, '2.0.0': {} },
          time: { '2.0.0': new Date(NOW_MS - 1_000).toISOString() },
        },
        NOW_MS,
      ),
    ).toEqual({ recent: ['2.0.0'], untimed: ['1.0.0'] });
  });

  test('requires plain time and versions objects', () => {
    expect(() => selectRecentVersions({ versions: { '1.0.0': {} } }, NOW_MS)).toThrow(
      'plain objects',
    );
    expect(() =>
      selectRecentVersions(
        {
          versions: {},
          time: [] as unknown as Record<string, string>,
        },
        NOW_MS,
      ),
    ).toThrow('plain objects');
    expect(() =>
      selectRecentVersions(
        {
          versions: [] as unknown as Record<string, unknown>,
          time: {},
        },
        NOW_MS,
      ),
    ).toThrow('plain objects');
  });
});

describe('release issues', () => {
  test('uses the exact release issue title', () => {
    expect(releaseIssueTitle('@morpho-org/blue-sdk', '7.1.0')).toBe(
      'npm release: @morpho-org/blue-sdk@7.1.0',
    );
  });

  test.sequential('creates an issue per unseen release with only the fixed title and body', async () => {
    const name = '@morpho-org/blue-sdk';
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const requests: { url: string; init?: RequestInit }[] = [];
    try {
      await main({
        cwd,
        nowMs: NOW_MS,
        env: ENV,
        fetchImpl: async (input, init) => {
          const url = String(input);
          requests.push({ url, init });
          if (url.startsWith('https://registry.npmjs.org/')) {
            return url.endsWith(name.replaceAll('/', '%2f'))
              ? jsonResponse(releasePackument(NOW_MS, ['1.2.3', '2.0.0']))
              : new Response('Not Found', { status: 404 });
          }
          if (url === GRAPHQL_URL) return graphQLIssues();
          if (init?.method === 'POST') return jsonResponse({ number: 1 }, 201);
          return jsonResponse([]);
        },
      });
      const posts = requests.filter(
        ({ url, init }) => url !== GRAPHQL_URL && init?.method === 'POST',
      );
      expect(posts).toHaveLength(2);
      expect(posts.map(({ init }) => JSON.parse(String(init?.body)))).toEqual([
        {
          title: 'npm release: @morpho-org/blue-sdk@1.2.3',
          body: ISSUE_BODY,
        },
        {
          title: 'npm release: @morpho-org/blue-sdk@2.0.0',
          body: ISSUE_BODY.replaceAll('1.2.3', '2.0.0'),
        },
      ]);
      expect(stdout).toHaveBeenCalledWith(
        'Created morpho-org/sdks#1: npm release: @morpho-org/blue-sdk@1.2.3.\n',
      );
      expect(requests.every(({ init }) => init?.redirect === 'error')).toBe(true);
      expect(
        requests
          .filter(
            ({ url, init }) => url.startsWith('https://api.github.com/') && init?.method !== 'POST',
          )
          .map(({ url }) => new URL(url).pathname),
      ).toEqual(['/repos/morpho-org/sdks/issues']);
    } finally {
      stdout.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.sequential('deduplicates a release missing from REST using a later GraphQL page in the current repository only', async () => {
    const name = '@morpho-org/blue-sdk';
    const title = releaseIssueTitle(name, '1.2.3');
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const pages: { owner: string; name: string; cursor: string | null }[] = [];
    const restPaths: string[] = [];
    let postCount = 0;
    try {
      await main({
        cwd,
        nowMs: NOW_MS,
        env: { ...ENV, GITHUB_REPOSITORY: 'morpho-org/release-source' },
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://registry.npmjs.org/')) {
            return url.endsWith(name.replaceAll('/', '%2f'))
              ? jsonResponse(releasePackument(NOW_MS))
              : new Response('Not Found', { status: 404 });
          }
          if (url === GRAPHQL_URL) {
            const { query, variables } = JSON.parse(String(init?.body));
            expect(query).toContain('states: [OPEN, CLOSED]');
            pages.push(variables);
            const updatedAt = new Date(NOW_MS - 1_000).toISOString();
            return variables.cursor === null
              ? graphQLIssues(
                  [{ title, updatedAt, author: { __typename: 'User', login: 'someone' } }],
                  'next',
                )
              : graphQLIssues([
                  { title, updatedAt, author: { __typename: 'Bot', login: 'github-actions' } },
                ]);
          }
          if (init?.method === 'POST') {
            postCount += 1;
            return jsonResponse({ number: 1 }, 201);
          }
          restPaths.push(new URL(url).pathname);
          return jsonResponse([]);
        },
      });
      expect(pages).toEqual([
        { owner: 'morpho-org', name: 'release-source', cursor: null },
        { owner: 'morpho-org', name: 'release-source', cursor: 'next' },
      ]);
      expect(restPaths).toEqual([
        '/repos/morpho-org/release-source/issues',
        '/repos/morpho-org/sdks/issues',
      ]);
      expect(postCount).toBe(0);
      expect(stdout).toHaveBeenCalledWith(
        `Skipping ${title}: existing issue matched via GraphQL.\n`,
      );
    } finally {
      stdout.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.sequential.each([
    ['an HTTP failure', () => jsonResponse({}, 503), 'failed (503)'],
    [
      'a GraphQL error with HTTP 200',
      () => jsonResponse({ errors: [{ message: 'Unavailable' }] }),
      'returned errors',
    ],
    [
      'an incomplete response',
      () => jsonResponse({ data: { repository: null } }),
      'returned incomplete data',
    ],
    [
      'a partial author',
      () =>
        graphQLIssues([
          {
            title: releaseIssueTitle('@morpho-org/blue-sdk', '1.2.3'),
            updatedAt: new Date(NOW_MS - 1_000).toISOString(),
            author: { __typename: 'Bot' },
          },
        ]),
      'returned an incomplete issue',
    ],
    [
      'a non-string timestamp that Date.parse would coerce',
      () =>
        graphQLIssues([
          {
            title: releaseIssueTitle('@morpho-org/blue-sdk', '1.2.2'),
            updatedAt: [new Date(NOW_MS - 1_000).toISOString()],
            author: { __typename: 'Bot', login: 'github-actions' },
          },
        ]),
      'returned an incomplete issue',
    ],
    [
      'a repeated pagination cursor',
      () => graphQLIssues([], 'same-cursor'),
      'returned an invalid pagination cursor',
    ],
  ] as const)('defers creation on %s', async (_case, graphQLResponse, error) => {
    const name = '@morpho-org/blue-sdk';
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    let postCount = 0;
    let graphQLCalls = 0;
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            const url = String(input);
            if (url.startsWith('https://registry.npmjs.org/')) {
              return url.endsWith(name.replaceAll('/', '%2f'))
                ? jsonResponse(releasePackument(NOW_MS))
                : new Response('Not Found', { status: 404 });
            }
            if (url === GRAPHQL_URL) {
              if (++graphQLCalls > 2) throw new Error('Queried past the repeated cursor.');
              return graphQLResponse();
            }
            if (init?.method === 'POST') {
              postCount += 1;
              return jsonResponse({ number: 1 }, 201);
            }
            return jsonResponse([]);
          },
        }),
      ).rejects.toThrow(error);
      expect(postCount).toBe(0);
      expect(stderr).toHaveBeenCalledWith(
        expect.stringContaining('Deferring issue creation for 1 releases'),
      );
    } finally {
      stderr.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.sequential.each([
    [
      'a readable response',
      () => jsonResponse({ number: 7 }, 201),
      'Created morpho-org/sdks#7:',
      false,
    ],
    ['a missing issue number', () => jsonResponse({}, 201), '::warning::Created', false],
    [
      'an invalid JSON response',
      () => new Response('{', { status: 201 }),
      '::warning::Created',
      false,
    ],
    [
      'a response body that never finishes',
      (signal: AbortSignal | null | undefined) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"number":'));
              signal?.addEventListener('abort', () => controller.error(signal.reason));
            },
          }),
          { status: 201 },
        ),
      '::warning::Created',
      true,
    ],
  ] as const)(
    'creates an issue despite an out-of-window match and handles %s',
    async (_case, creationResponse, log, aborted) => {
      const name = '@morpho-org/blue-sdk';
      const title = releaseIssueTitle(name, '1.2.3');
      const cwd = createRepository([{ directory: 'blue-sdk', name }]);
      const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
      let postCount = 0;
      let postSignal: AbortSignal | null | undefined;
      try {
        await main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          issueResponseTimeoutMs: 20,
          fetchImpl: async (input, init) => {
            const url = String(input);
            if (url.startsWith('https://registry.npmjs.org/')) {
              return url.endsWith(name.replaceAll('/', '%2f'))
                ? jsonResponse(releasePackument(NOW_MS))
                : new Response('Not Found', { status: 404 });
            }
            if (url === GRAPHQL_URL) {
              return graphQLIssues([
                {
                  title,
                  updatedAt: new Date(NOW_MS - 72 * 60 * 60 * 1_000 - 1).toISOString(),
                  author: { __typename: 'Bot', login: 'github-actions' },
                },
              ]);
            }
            if (init?.method === 'POST') {
              postCount += 1;
              postSignal = init.signal;
              return creationResponse(init.signal);
            }
            return jsonResponse([]);
          },
        });
        expect(postCount).toBe(1);
        expect(postSignal?.aborted).toBe(aborted);
        expect(stdout).toHaveBeenCalledWith(expect.stringContaining(log));
        expect(stdout).toHaveBeenCalledWith(expect.stringContaining('created 1 issues.'));
      } finally {
        stdout.mockRestore();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  test('deduplicates issues that still exist only in the legacy repository', async () => {
    const name = '@morpho-org/blue-sdk';
    const title = releaseIssueTitle(name, '1.2.3');
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    const issuePaths: string[] = [];
    let postCount = 0;
    try {
      await main({
        cwd,
        nowMs: NOW_MS,
        env: {
          ...ENV,
          GITHUB_REPOSITORY: 'morpho-org/release-source',
        },
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://registry.npmjs.org/')) {
            return url.endsWith(name.replaceAll('/', '%2f'))
              ? jsonResponse(releasePackument(NOW_MS))
              : new Response('Not Found', { status: 404 });
          }
          if (init?.method === 'POST') {
            postCount += 1;
            return jsonResponse({ number: 1 }, 201);
          }
          const issuePath = new URL(url).pathname;
          issuePaths.push(issuePath);
          return issuePath === '/repos/morpho-org/sdks/issues'
            ? jsonResponse([{ title }])
            : jsonResponse([]);
        },
      });
      expect(issuePaths).toEqual([
        '/repos/morpho-org/release-source/issues',
        '/repos/morpho-org/sdks/issues',
      ]);
      expect(postCount).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.each(['morpho-org/release-source', 'morpho-org/sdks'])(
    'fails closed when listing issues in %s fails',
    async (failingRepository) => {
      const name = '@morpho-org/blue-sdk';
      const cwd = createRepository([{ directory: 'blue-sdk', name }]);
      const issuePaths: string[] = [];
      let postCount = 0;
      try {
        await expect(
          main({
            cwd,
            nowMs: NOW_MS,
            env: {
              ...ENV,
              GITHUB_REPOSITORY: 'morpho-org/release-source',
            },
            fetchImpl: async (input, init) => {
              const url = String(input);
              if (url.startsWith('https://registry.npmjs.org/')) {
                return url.endsWith(name.replaceAll('/', '%2f'))
                  ? jsonResponse(releasePackument(NOW_MS))
                  : new Response('Not Found', { status: 404 });
              }
              if (init?.method === 'POST') {
                postCount += 1;
                return jsonResponse({ number: 1 }, 201);
              }
              const issuePath = new URL(url).pathname;
              issuePaths.push(issuePath);
              return issuePath === `/repos/${failingRepository}/issues`
                ? new Response('Unavailable', { status: 500 })
                : jsonResponse([]);
            },
          }),
        ).rejects.toThrow('GitHub issue listing failed (500)');
        expect(issuePaths).toContain(`/repos/${failingRepository}/issues`);
        expect(postCount).toBe(0);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  test.each(['@morpho-org/bundler-sdk-viem', '@morpho-org/liquidity-sdk-viem'])(
    'watches retired package %s absent from the workspace',
    async (retired) => {
      const workspacePackage = '@morpho-org/workspace-only';
      const cwd = createRepository([{ directory: 'workspace-only', name: workspacePackage }]);
      const retiredUrlSuffix = retired.replaceAll('/', '%2f');
      const registryUrls: string[] = [];
      const createdTitles: string[] = [];
      try {
        await main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            const url = String(input);
            if (url.startsWith('https://registry.npmjs.org/')) {
              registryUrls.push(url);
              return url.endsWith(retiredUrlSuffix)
                ? jsonResponse(releasePackument(NOW_MS))
                : new Response('Not Found', { status: 404 });
            }
            if (url === GRAPHQL_URL) return graphQLIssues();
            if (init?.method === 'POST') {
              createdTitles.push(JSON.parse(String(init.body)).title as string);
              return jsonResponse({ number: 2 }, 201);
            }
            return jsonResponse([]);
          },
        });
        expect(registryUrls.filter((url) => url.endsWith(retiredUrlSuffix))).toHaveLength(1);
        expect(createdTitles).toEqual([releaseIssueTitle(retired, '1.2.3')]);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  test('deduplicates page-two issues and ignores pull requests', async () => {
    const name = '@morpho-org/blue-sdk';
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    const listUrls: URL[] = [];
    const createdTitles: string[] = [];
    const firstPage = [
      {
        title: releaseIssueTitle(name, '1.2.3'),
        pull_request: { url: 'https://api.github.com/pulls/1' },
      },
      ...Array.from({ length: 99 }, (_, index) => ({
        title: `other-${index}`,
      })),
    ];
    try {
      await main({
        cwd,
        nowMs: NOW_MS,
        env: ENV,
        fetchImpl: async (input, init) => {
          const url = new URL(String(input));
          if (url.origin === 'https://registry.npmjs.org') {
            return url.pathname.endsWith(name.replaceAll('/', '%2f'))
              ? jsonResponse(releasePackument(NOW_MS, ['1.2.3', '2.0.0']))
              : new Response('Not Found', { status: 404 });
          }
          if (url.href === GRAPHQL_URL) return graphQLIssues();
          if (init?.method === 'POST') {
            createdTitles.push(JSON.parse(String(init.body)).title as string);
            return jsonResponse({ number: 2 }, 201);
          }
          listUrls.push(url);
          return jsonResponse(
            url.searchParams.get('page') === '1'
              ? firstPage
              : [{ title: releaseIssueTitle(name, '2.0.0') }],
          );
        },
      });
      expect(listUrls).toHaveLength(2);
      expect(listUrls.map((url) => url.searchParams.get('page'))).toEqual(['1', '2']);
      for (const url of listUrls) {
        expect(url.searchParams.get('creator')).toBe('github-actions[bot]');
        expect(url.searchParams.get('state')).toBe('all');
      }
      expect(createdTitles).toEqual([releaseIssueTitle(name, '1.2.3')]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('skips registry 404s and logs that the package is not published', async () => {
    const name = '@morpho-org/not-published';
    const cwd = createRepository([{ directory: 'not-published', name }]);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await main({
        cwd,
        nowMs: NOW_MS,
        env: ENV,
        fetchImpl: async () => new Response('Not Found', { status: 404 }),
      });
      expect(stdout.mock.calls.map(([chunk]) => String(chunk)).join('')).toContain(
        `Skipping ${name}: not published yet.`,
      );
    } finally {
      stdout.mockRestore();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('posts healthy releases before rejecting a registry failure', async () => {
    const broken = '@morpho-org/broken';
    const healthy = '@morpho-org/healthy';
    const cwd = createRepository([
      { directory: 'broken', name: broken },
      { directory: 'healthy', name: healthy },
    ]);
    const createdTitles: string[] = [];
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            const url = String(input);
            if (url.startsWith('https://registry.npmjs.org/')) {
              if (url.endsWith(broken.replaceAll('/', '%2f'))) {
                return new Response('unavailable', { status: 500 });
              }
              return url.endsWith(healthy.replaceAll('/', '%2f'))
                ? jsonResponse(releasePackument(NOW_MS))
                : new Response('Not Found', { status: 404 });
            }
            if (url === GRAPHQL_URL) return graphQLIssues();
            if (init?.method === 'POST') {
              createdTitles.push(JSON.parse(String(init.body)).title as string);
              return jsonResponse({ number: 3 }, 201);
            }
            return jsonResponse([]);
          },
        }),
      ).rejects.toThrow(broken);
      expect(createdTitles).toEqual([releaseIssueTitle(healthy, '1.2.3')]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('creates healthy issues after collecting a missing publish-time error', async () => {
    const missingTime = '@morpho-org/missing-time';
    const healthy = '@morpho-org/healthy';
    const cwd = createRepository([
      { directory: 'missing-time', name: missingTime },
      { directory: 'healthy', name: healthy },
    ]);
    const createdTitles: string[] = [];
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            const url = String(input);
            if (url.startsWith('https://registry.npmjs.org/')) {
              if (url.endsWith(missingTime.replaceAll('/', '%2f'))) {
                return jsonResponse({
                  versions: { '1.0.0': {}, '1.0.1': {} },
                  time: {
                    '1.0.1': new Date(NOW_MS - 1_000).toISOString(),
                  },
                });
              }
              return url.endsWith(healthy.replaceAll('/', '%2f'))
                ? jsonResponse(releasePackument(NOW_MS))
                : new Response('Not Found', { status: 404 });
            }
            if (url === GRAPHQL_URL) return graphQLIssues();
            if (init?.method === 'POST') {
              createdTitles.push(JSON.parse(String(init.body)).title as string);
              return jsonResponse({ number: 3 }, 201);
            }
            return jsonResponse([]);
          },
        }),
      ).rejects.toThrow(`${missingTime}@1.0.0: Missing or unparsable publish time.`);
      expect(createdTitles).toHaveLength(2);
      expect(createdTitles).toEqual(
        expect.arrayContaining([
          releaseIssueTitle(missingTime, '1.0.1'),
          releaseIssueTitle(healthy, '1.2.3'),
        ]),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('rejects issue-list failure without attempting issue creation', async () => {
    const name = '@morpho-org/blue-sdk';
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    let postCount = 0;
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            if (init?.method === 'POST') {
              postCount += 1;
              return jsonResponse({ number: 4 }, 201);
            }
            if (String(input).startsWith('https://registry.npmjs.org/')) {
              return String(input).endsWith(name.replaceAll('/', '%2f'))
                ? jsonResponse(releasePackument(NOW_MS))
                : new Response('Not Found', { status: 404 });
            }
            return new Response('Unavailable', { status: 500 });
          },
        }),
      ).rejects.toThrow('GitHub issue listing failed (500)');
      expect(postCount).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('collects invalid registry JSON', async () => {
    const name = '@morpho-org/invalid-json';
    const cwd = createRepository([{ directory: 'invalid-json', name }]);
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input) =>
            String(input).endsWith(name.replaceAll('/', '%2f'))
              ? new Response('{', { status: 200 })
              : new Response('Not Found', { status: 404 }),
        }),
      ).rejects.toThrow(name);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('rejects invalid release versions without creating issues', async () => {
    const name = '@morpho-org/blue-sdk';
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    let postCount = 0;
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            if (init?.method === 'POST') postCount += 1;
            if (init?.method === 'POST') return jsonResponse({ number: 4 }, 201);
            if (String(input).startsWith('https://registry.npmjs.org/')) {
              return String(input).endsWith(name.replaceAll('/', '%2f'))
                ? jsonResponse(releasePackument(NOW_MS, ['1.0.0 @here']))
                : new Response('Not Found', { status: 404 });
            }
            return jsonResponse([]);
          },
        }),
      ).rejects.toThrow(`${name}@1.0.0 @here`);
      expect(postCount).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('continues after a failed issue creation and rejects with its status', async () => {
    const name = '@morpho-org/blue-sdk';
    const cwd = createRepository([{ directory: 'blue-sdk', name }]);
    const attemptedTitles: string[] = [];
    try {
      await expect(
        main({
          cwd,
          nowMs: NOW_MS,
          env: ENV,
          fetchImpl: async (input, init) => {
            if (String(input) === GRAPHQL_URL) return graphQLIssues();
            if (init?.method !== 'POST') {
              const url = String(input);
              if (url.startsWith('https://registry.npmjs.org/')) {
                return url.endsWith(name.replaceAll('/', '%2f'))
                  ? jsonResponse(releasePackument(NOW_MS, ['1.2.3', '2.0.0']))
                  : new Response('Not Found', { status: 404 });
              }
              return jsonResponse([]);
            }
            const title = JSON.parse(String(init.body)).title as string;
            attemptedTitles.push(title);
            return title.endsWith('1.2.3')
              ? new Response('response body must not be reported', {
                  status: 500,
                })
              : jsonResponse({ number: 5 }, 201);
          },
        }),
      ).rejects.toThrow('GitHub issue creation failed (500)');
      expect(attemptedTitles).toEqual([
        releaseIssueTitle(name, '1.2.3'),
        releaseIssueTitle(name, '2.0.0'),
      ]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test('requires token and repository before making any fetch', async () => {
    let fetchCount = 0;
    const fetchImpl: typeof fetch = async () => {
      fetchCount += 1;
      return jsonResponse([]);
    };
    await expect(main({ env: {}, fetchImpl })).rejects.toThrow('GITHUB_TOKEN is required');
    await expect(main({ env: { GITHUB_TOKEN: 'test-token' }, fetchImpl })).rejects.toThrow(
      'GITHUB_REPOSITORY is required',
    );
    expect(fetchCount).toBe(0);
  });
});
