import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-26",
		entrypoint,
		env: {
			// Placeholder until the notes namespace exists. Step 05 replaces the notes tools with sales data.
			// Replace with the id printed by: npx cf kv namespaces create --title learn-mcp-step-05-notes
			NOTES: bindings.kv({ id: "02d22d9619bb4c08a71b626df30dfd29" }),
			// Replace with the id printed by: npx cf d1 create --name learn-mcp-step-05-auth
			AUTH_DB: bindings.d1({ id: "2d1cb9b6-0ffc-43b4-92dc-47037ebdc3b5" }),
		},
	},
});
