import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import migration from "../migrations/0001_better_auth.sql?raw";

beforeAll(async () => {
	await env.AUTH_DB.exec(migration.replace(/\n/g, " "));
});

describe("/mcp without a token", () => {
	it("returns 401 with discovery info in the header and body", async () => {
		const res = await SELF.fetch("https://example.com/mcp", { method: "POST" });
		expect(res.status).toBe(401);
		expect(res.headers.get("WWW-Authenticate")).toContain(
			'resource_metadata="https://example.com/.well-known/oauth-protected-resource"',
		);
		const body = (await res.json()) as { resource_metadata: string };
		expect(body.resource_metadata).toBe("https://example.com/.well-known/oauth-protected-resource");
	});
});
