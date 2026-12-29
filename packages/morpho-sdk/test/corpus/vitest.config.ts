import { defineConfig } from 'vitest/config';

// `bun run calldata-corpus:update` runs from this directory and finds this file before the root
// config, whose setup kills every local Anvil node. The corpus needs no node.
export default defineConfig({ test: { include: ['*.test.ts'] } });
