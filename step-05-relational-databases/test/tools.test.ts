import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { Caller } from "../src/auth";
import { handlerFor } from "../src/index";
import migration from "../migrations/0001_better_auth.sql?raw";

const SCOPES = ["notes:read", "notes:write"];
const alice: Caller = { origin: "https://example.com", userId: "alice", orgId: "org-1", role: "admin", scopes: SCOPES };
const bob: Caller = { ...alice, userId: "bob", role: "member" };

beforeAll(async () => {
	await env.AUTH_DB.exec(migration.replace(/\n/g, " "));
	const when = "2026-12-25T00:00:00.000Z";
	await env.AUTH_DB.exec(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('alice', 'Alice', 'alice@example.com', 1, '${when}', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('bob', 'Bob', 'bob@example.com', 1, '${when}', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "organization" (id, name, slug, createdAt) VALUES ('org-1', 'Test company', 'test-company', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES ('m1', 'org-1', 'alice', 'admin', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES ('m2', 'org-1', 'bob', 'member', '${when}')`);
});

// Calls one tool through the real MCP handler, as the given caller.
async function callTool(caller: Caller, name: string, args: Record<string, unknown>) {
	const body = {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: {
			name,
			arguments: args,
			_meta: {
				"io.modelcontextprotocol/protocolVersion": "2026-07-28",
				"io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
				"io.modelcontextprotocol/clientCapabilities": {},
			},
		},
	};
	const res = await handlerFor(caller).fetch(
		new Request("https://example.com/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				"MCP-Protocol-Version": "2026-07-28",
				"Mcp-Method": "tools/call",
				"Mcp-Name": name,
			},
			body: JSON.stringify(body),
		}),
	);
	return (await res.json()) as { result: { isError?: boolean; content: { text: string }[]; structuredContent?: any } };
}

describe("note isolation through the tools", () => {
	it("a user cannot read another user's note", async () => {
		const created = await callTool(alice, "create_note", { title: "Secret", body: "alice only" });
		const id = created.result.structuredContent.id as string;

		const mine = await callTool(alice, "get_note", { id });
		expect(mine.result.isError).toBeFalsy();

		const theirs = await callTool(bob, "get_note", { id });
		expect(theirs.result.isError).toBe(true);
		expect(theirs.result.content[0].text).toContain("No note has the id");
	});

	it("list_notes shows each user only their own notes", async () => {
		const bobList = await callTool(bob, "list_notes", {});
		expect(bobList.result.structuredContent.count).toBe(0);
	});
});

describe("admin-only tool through the tools", () => {
	it("a member gets a 403-style error", async () => {
		const res = await callTool(bob, "list_company_members", {});
		expect(res.result.isError).toBe(true);
		expect(res.result.content[0].text).toContain("403 Forbidden");
	});

	it("an admin lists the company's members", async () => {
		const res = await callTool(alice, "list_company_members", {});
		expect(res.result.isError).toBeFalsy();
		const ids = res.result.structuredContent.members.map((m: { userId: string }) => m.userId).sort();
		expect(ids).toEqual(["alice", "bob"]);
	});
});
