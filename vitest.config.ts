import { defineConfig } from 'vitest/config';

const nightlyTag = {
  name: 'nightly',
  description:
    "Extra E2E variants that only the Nightly workflow runs; push CI filters them out with --tags-filter='!nightly'.",
};

// Bound fork RPC demand in CI while leaving local concurrency unrestricted.
const forkTestConfig = {
  ...(process.env.CI
    ? {
        maxConcurrency: 1,
        maxWorkers: 2,
        sequence: { concurrent: false, groupOrder: 1 },
      }
    : {}),
  testTimeout: 120_000,
  // Every pinned fork fixture reuses one Anvil process unless a test makes it unsafe.
  env: { MORPHO_TEST_REUSE_ANVIL: '1' },
} as const;

export default defineConfig({
  test: {
    setupFiles: ['./vitest.fast-check.setup.ts'],
    tags: [nightlyTag],
    coverage: {
      reporter: ['text-summary', 'lcov'],
      include: [
        'packages/**/src/**/*.{ts,tsx}',
        'scripts/generate-package-versions.ts',
        'scripts/paths.ts',
        'scripts/workflow.ts',
        'scripts/publish/**/*.ts',
        'scripts/ci/**/*.ts',
        'scripts/release/**/*.ts',
      ],
      exclude: [
        'packages/test/**',
        'packages/morpho-test/**',
        'packages/**/*.md',
        'packages/**/src/**/*.test.ts',
        'packages/**/src/**/__test__/**',
        'packages/**/src/**/__mocks__/**',
        'packages/**/src/**/__fixtures__/**',
        'packages/**/src/**/index.ts',
        'packages/morpho-sdk/src/augment/**',
        'packages/**/src/**/*.d.ts',
        'packages/**/src/**/abis.ts',
        'packages/**/src/api/sdk.ts',
        'packages/**/src/api/types.ts',
        'scripts/**/*.test.ts',
      ],
    },
    sequence: {
      // Serialize within files in CI until fork RPC throughput is reliable.
      concurrent: !process.env.CI,
    },
    globalSetup: 'vitest.setup.ts',
    retry: process.env.CI
      ? {
          count: 2,
          condition: /^(?!(?:Test|Hook) timed out in \d+ms\.)/,
        }
      : 0,
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'scripts',
          include: ['scripts/**/*.test.ts', 'vitest.fast-check.setup.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'agents-engine',
          // Deterministic helpers behind the .agents/pr-review-engine review
          // dispatcher. Colocated *.test.ts must be matched here or they
          // silently skip (per AGENTS.md §5). Several of these cases spawn the
          // scripts as `node <script>.ts` (execFileSync) to integration-test the
          // CLI, so they need Node's native type-stripping (>=22.18) just like
          // the live engine — which is why engines.node is pinned to >=22.18.
          include: ['.agents/pr-review-engine/scripts/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'morpho-ts',
          include: ['packages/morpho-ts/src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'blue-sdk',
          include: [
            'packages/blue-sdk/src/**/*.test.ts',
            'packages/blue-sdk/test/regressions/**/*.test.ts',
          ],
          exclude: ['packages/blue-sdk/test/regressions/**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'blue-sdk-fork',
          include: ['packages/blue-sdk/test/**/*.integration.test.ts'],
          ...forkTestConfig,
        },
      },
      {
        extends: true,
        test: {
          name: 'midnight-sdk',
          include: [
            'packages/midnight-sdk/src/**/*.test.ts',
            'packages/midnight-sdk/test/regressions/**/*.test.ts',
          ],
          exclude: ['packages/midnight-sdk/test/regressions/**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'midnight-sdk-fork',
          include: ['packages/midnight-sdk/test/**/*.integration.test.ts'],
          ...forkTestConfig,
        },
      },
      {
        extends: true,
        test: {
          name: 'morpho-sdk',
          include: [
            'packages/morpho-sdk/src/**/*.test.ts',
            // Unit tests for test-only support modules stay beside those modules.
            'packages/morpho-sdk/test/helpers/**/*.test.ts',
            'packages/morpho-sdk/test/fixtures/**/*.test.ts',
            'packages/morpho-sdk/test/e2e/**/*.test.ts',
            'packages/morpho-sdk/test/parity/**/*.test.ts',
            'packages/morpho-sdk/test/regressions/**/*.test.ts',
            'packages/morpho-sdk/test/determinism/**/*.test.ts',
            'packages/morpho-sdk/test/corpus/**/*.test.ts',
            // Unit tests for consumer examples stay beside the example.
            'packages/morpho-sdk/examples/**/*.test.ts',
          ],
          exclude: [
            'packages/morpho-sdk/test/e2e/**/*.integration.test.ts',
            'packages/morpho-sdk/test/regressions/**/*.integration.test.ts',
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'morpho-sdk-fork',
          include: ['packages/morpho-sdk/test/**/*.integration.test.ts'],
          ...forkTestConfig,
        },
      },
      {
        extends: true,
        test: {
          name: 'calldata-verifier',
          include: ['packages/calldata-verifier/src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'evm-simulation',
          setupFiles: ['./packages/evm-simulation/test/structured-limit-violation.setup.ts'],
          include: [
            'packages/evm-simulation/src/**/*.test.ts',
            'packages/evm-simulation/test/**/*.test.ts',
          ],
          exclude: ['packages/evm-simulation/test/**/*.integration.test.ts'],
          globals: true,
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'evm-simulation-fork',
          setupFiles: ['./packages/evm-simulation/test/structured-limit-violation.setup.ts'],
          include: ['packages/evm-simulation/test/**/*.integration.test.ts'],
          globals: true,
          environment: 'node',
          ...forkTestConfig,
        },
      },
      {
        extends: true,
        test: {
          name: 'blue-sdk-viem',
          include: [
            'packages/blue-sdk-viem/src/**/*.test.ts',
            'packages/blue-sdk-viem/test/regressions/**/*.test.ts',
          ],
          exclude: ['packages/blue-sdk-viem/test/regressions/**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'blue-sdk-viem-fork',
          include: ['packages/blue-sdk-viem/test/**/*.integration.test.ts'],
          ...forkTestConfig,
        },
      },
      {
        extends: true,
        test: {
          name: 'test',
          include: [
            'packages/test/src/**/*.test.ts',
            'packages/test/test/regressions/**/*.test.ts',
          ],
          exclude: ['packages/test/test/regressions/**/*.integration.test.ts'],
          // The harness's unit tests use fake clients that cannot take snapshots, so a shell opt-in must not reach them.
          env: { MORPHO_TEST_REUSE_ANVIL: '0' },
        },
      },
      {
        extends: true,
        test: {
          name: 'test-fork',
          include: ['packages/test/test/**/*.integration.test.ts'],
          ...forkTestConfig,
          // The harness's own fork tests cover both defaults, so they keep one process per test even when the shell exports the variable.
          env: { MORPHO_TEST_REUSE_ANVIL: '0' },
        },
      },
      {
        extends: true,
        test: {
          name: 'morpho-test',
          include: [
            'packages/morpho-test/src/**/*.test.ts',
            'packages/morpho-test/test/**/*.test.ts',
          ],
          exclude: ['packages/morpho-test/test/**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'morpho-test-fork',
          include: ['packages/morpho-test/test/**/*.integration.test.ts'],
          ...forkTestConfig,
        },
      },
      {
        extends: true,
        test: {
          name: 'wdk-protocol-lending-morpho-evm',
          include: [
            'packages/wdk-protocol-lending-morpho-evm/src/**/*.test.ts',
            'packages/wdk-protocol-lending-morpho-evm/test/regressions/**/*.test.ts',
          ],
          exclude: [
            'packages/wdk-protocol-lending-morpho-evm/test/regressions/**/*.integration.test.ts',
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'wdk-protocol-lending-morpho-evm-fork',
          include: ['packages/wdk-protocol-lending-morpho-evm/test/**/*.integration.test.ts'],
          ...forkTestConfig,
        },
      },
    ],
  },
});
