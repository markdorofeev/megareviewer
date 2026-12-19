// The real-PR eval's own tests, which the root config's include doesn't reach:
// pnpm vitest run --config evals/fix-check-big/real-prs/vitest.config.ts
import { defineConfig } from "vitest/config";

export default defineConfig({ root: import.meta.dirname, test: { include: ["*.test.ts"] } });
