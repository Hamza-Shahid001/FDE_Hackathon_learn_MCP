import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-25",
		entrypoint,
		env: {
			// Replace with the id printed by: npx cf kv namespaces create --title learn-mcp-step-04-notes
			NOTES: bindings.kv({ id: "6691cfa1ad4d4baaaed0628868dc72ea" }),
			// Replace with the id printed by: npx cf d1 create --name learn-mcp-step-04-auth
			AUTH_DB: bindings.d1({ id: "04aa19a6-ad52-41a8-a380-a022b02fb9e0" }),
		},
	},
});
