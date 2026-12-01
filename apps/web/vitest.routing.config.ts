import { defineConfig } from 'vitest/config';

// Kept apart from `pnpm test`: these start Wrangler, which needs Node 22 or newer.
export default defineConfig({
  test: { include: ['routing-test/**/*.test.ts'], environment: 'node' },
});
