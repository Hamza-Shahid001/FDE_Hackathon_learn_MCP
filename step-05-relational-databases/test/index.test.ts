import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import migration from "../migrations/0001_better_auth.sql?raw";

// Better Auth checks its schema when it starts, so the test database needs the same tables as local dev.
beforeAll(async () => {
	await env.AUTH_DB.exec(migration.replace(/\n/g, " "));
});

// Signed-in tool calls need a real token from the consent flow, so these tests cover
// what works without one: the public pages and the 401 challenge on /mcp.
describe("auth", () => {
	it("returns 401 with a resource_metadata challenge for /mcp without a token", async () => {
		const res = await SELF.fetch("https://example.com/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		});
		expect(res.status).toBe(401);
		expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
	});

	it("publishes protected resource metadata for /mcp", async () => {
		const res = await SELF.fetch("https://example.com/.well-known/oauth-protected-resource");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { resource: string; authorization_servers: string[] };
		expect(body.resource).toBe("https://example.com/mcp");
		expect(body.authorization_servers).toEqual(["https://example.com/api/auth"]);
	});

	it("serves the sign-in and consent pages", async () => {
		const signIn = await SELF.fetch("https://example.com/sign-in");
		expect(signIn.status).toBe(200);
		expect(await signIn.text()).toContain("Sign in");
		const consent = await SELF.fetch("https://example.com/consent");
		expect(consent.status).toBe(200);
	});
});

describe("discovery", () => {
	it("serves the authorization server metadata at the path clients request", async () => {
		const res = await SELF.fetch("https://example.com/.well-known/oauth-authorization-server/api/auth");
		expect(res.status).toBe(200);
		const body = (await res.json()) as Record<string, unknown>;
		expect(body.issuer).toBe("https://example.com/api/auth");
	});
});
