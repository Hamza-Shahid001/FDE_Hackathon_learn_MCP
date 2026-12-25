import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			// Test-only values: the real secret lives in .dev.vars and is never committed.
			miniflare: {
				bindings: {
					BETTER_AUTH_URL: "https://example.com",
					BETTER_AUTH_SECRET: "test-secret-only-for-vitest-000000000000000",
				},
			},
		}),
	],
	test: { testTimeout: 100000 },
});
