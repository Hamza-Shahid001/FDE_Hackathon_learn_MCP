import { randomBytes } from "node:crypto";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

// One database per test run, named for this run, so runs never share data and never touch a Neon branch.
process.env.MCP_TEST_DB ??= `mcp_test_${randomBytes(4).toString("hex")}`;
const testDatabaseUrl = `postgres://postgres:test-password@localhost:54399/${process.env.MCP_TEST_DB}`;

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			// Test-only values: the real secret lives in .dev.vars and is never committed.
			miniflare: {
				bindings: {
					BETTER_AUTH_URL: "https://example.com",
					BETTER_AUTH_SECRET: "test-secret-only-for-vitest-000000000000000",
					DATABASE_URL: testDatabaseUrl,
				},
			},
		}),
	],
	test: { testTimeout: 100000, globalSetup: ["./test/global-setup.ts"] },
});
