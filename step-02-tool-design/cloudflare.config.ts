import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		compatibilityDate: "2026-12-23",
		entrypoint,
		env: {
			// Replace with the id printed by: npx cf kv namespaces create --title learn-mcp-step-02-notes
			NOTES: bindings.kv({ id: "753fd01532774c7ebf286ba7a5b404f7" }),
		},
	},
});
