import baseline from '@morpho-org/lint-config/oxfmt.json' with { type: 'json' };

export default {
  ...baseline,
  ignorePatterns: [
    ...(baseline.ignorePatterns ?? []),
    '**/.context/**',
    '**/lib/**',
    '**/.vscode/**',
    '**/cache/**',
    '**/coverage/**',
    '**/artifacts/**',
    '**/CHANGELOG.md',
    '.changeset/*.md',
    'bun.lock',
    // The next sync renders version sources with main's script and next-integrity
    // replans them with next's, so their bytes must not depend on the formatter.
    'packages/*/src/version.ts',
    // Accepted ADRs are frozen records (AGENTS.md §6), so no formatter
    // rewrites them.
    'docs/adrs/**',
    // The Go module keeps its own formatting (gofmt) and byte-exact parity
    // fixtures; its README chain matrix is checked by a Go test.
    'packages/calldata-verifier-go/**',
    // Exempt from root AGENTS.md §1–§9 until it adopts them; it formats itself with its own
    // Biome config: docs/EXCEPTIONS.md, "viem-dlc house rules".
    'packages/viem-dlc/**',
  ],
};
