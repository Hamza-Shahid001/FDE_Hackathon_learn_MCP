import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		compatibilityDate: "2026-12-24",
		entrypoint,
		env: {
			// Replace with the id printed by: npx cf kv namespaces create --title learn-mcp-step-03-notes
			NOTES: bindings.kv({ id: "98acd65f639144979d7c31369cf98c33" }),
		},
	},
});
