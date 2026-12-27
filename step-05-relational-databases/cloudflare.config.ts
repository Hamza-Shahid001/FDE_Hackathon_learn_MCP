import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-26",
		entrypoint,
		env: {
			// Replace with the id printed by: npx cf d1 create --name learn-mcp-step-05-auth
			AUTH_DB: bindings.d1({ id: "2d1cb9b6-0ffc-43b4-92dc-47037ebdc3b5" }),
		},
	},
});
