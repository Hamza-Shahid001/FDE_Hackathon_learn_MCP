import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { Caller } from "../src/auth";
import { handlerFor } from "../src/index";
import { withClient } from "../src/db";
import { seedDemo } from "../scripts/seed-demo.ts";
import migration from "../migrations/0001_better_auth.sql?raw";

const SCOPES = ["sales:read"];
const alice: Caller = { origin: "https://example.com", userId: "alice", orgId: "org-1", role: "admin", scopes: SCOPES };
const bob: Caller = { ...alice, userId: "bob", role: "member" };
const otherCompany: Caller = { ...alice, userId: "carol", orgId: "org-2", role: "admin" };
// The comparison counts the flat sheet, which only the demo company has.
const demo: Caller = { ...alice, orgId: "demo-company" };
const noScope: Caller = { ...alice, scopes: [] };

beforeAll(async () => {
	await env.AUTH_DB.exec(migration.replace(/\n/g, " "));
	const when = "2026-12-25T00:00:00.000Z";
	await env.AUTH_DB.exec(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('alice', 'Alice', 'alice@example.com', 1, '${when}', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('bob', 'Bob', 'bob@example.com', 1, '${when}', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "organization" (id, name, slug, createdAt) VALUES ('org-1', 'Test company', 'test-company', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES ('m1', 'org-1', 'alice', 'admin', '${when}')`);
	await env.AUTH_DB.exec(`INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES ('m2', 'org-1', 'bob', 'member', '${when}')`);
	// org-1 gets the demo sales, copied from the demo company by the seed function.
	await withClient(env, (c) => seedDemo(c, "org-1"));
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

describe("describe_schema", () => {
	it("lists the normalized tables and the staging table with their keys", async () => {
		const res = await callTool(alice, "describe_schema", {});
		expect(res.result.isError).toBeFalsy();
		const names = res.result.structuredContent.tables.map((t: { schema: string; name: string }) => `${t.schema}.${t.name}`);
		expect(names).toEqual(expect.arrayContaining(["public.orders", "public.order_items", "staging.flat_sales"]));
		const orders = res.result.structuredContent.tables.find((t: { name: string }) => t.name === "orders");
		expect(orders.constraints.map((c: { kind: string }) => c.kind)).toEqual(expect.arrayContaining(["p", "f", "u"]));
	});
});

describe("answer_business_question", () => {
	it("counts the sample's orders for the company", async () => {
		const res = await callTool(alice, "answer_business_question", { question: "orders_by_month" });
		expect(res.result.isError).toBeFalsy();
		const total = res.result.structuredContent.rows.reduce((sum: number, row: { orders: number }) => sum + row.orders, 0);
		expect(total).toBe(168);
	});

	it("returns the five best customers by spend", async () => {
		const res = await callTool(alice, "answer_business_question", { question: "best_customers" });
		expect(res.result.structuredContent.rows).toHaveLength(5);
		expect(res.result.structuredContent.rows[0].spent_pkr).toBeGreaterThan(res.result.structuredContent.rows[4].spent_pkr);
	});

	it("a company with no sales gets an empty answer, not another company's data", async () => {
		const res = await callTool(otherCompany, "answer_business_question", { question: "orders_by_month" });
		expect(res.result.isError).toBeFalsy();
		expect(res.result.structuredContent.rows).toEqual([]);
		expect(res.result.content[0].text).toContain("no sales yet");
	});

	it("rejects a question name that is not in the fixed list", async () => {
		const res = await callTool(alice, "answer_business_question", { question: "drop_table_orders" });
		expect(res.result.isError).toBe(true);
	});
});

describe("compare_designs", () => {
	it("shows the flat sheet's problems for one question", async () => {
		const res = await callTool(demo, "compare_designs", { question: "best_customers" });
		expect(res.result.isError).toBeFalsy();
		const anomalies = Object.fromEntries(
			res.result.structuredContent.anomalies.map((c: { check: string; flat: number; normalized: number }) => [c.check, c]),
		);
		expect(anomalies["Customers stored more than once"]).toEqual({ check: "Customers stored more than once", flat: 1, normalized: 0 });
		expect(anomalies["Cells holding more than one product"]).toEqual({ check: "Cells holding more than one product", flat: 3, normalized: 0 });
		expect(anomalies["Rows holding customer details"].normalized).toBe(8);
	});

	it("reports that the two designs give different answers when the flat sheet is wrong", async () => {
		const res = await callTool(demo, "compare_designs", { question: "best_customers" });
		expect(res.result.structuredContent.sameAnswer).toBe(false);
		expect(res.result.structuredContent.flatRows.length).toBeGreaterThan(0);
		expect(res.result.structuredContent.normalizedRows).toHaveLength(5);
	});

	it("every one of the ten questions runs against both designs", async () => {
		const names = ["monthly_revenue", "top_products", "best_customers", "revenue_by_category", "orders_by_month", "average_order_value", "repeat_customers", "units_sold_by_product", "sales_by_city", "largest_orders"];
		for (const question of names) {
			const res = await callTool(demo, "compare_designs", { question });
			expect(res.result.isError, question).toBeFalsy();
			expect(res.result.structuredContent.normalizedRows.length, question).toBeGreaterThan(0);
		}
	});

	it("refuses a question name that is not in the fixed list", async () => {
		const res = await callTool(demo, "compare_designs", { question: "select 1" });
		expect(res.result.isError).toBe(true);
	});
});

describe("access", () => {
	it("a caller without the sales scope is refused", async () => {
		const res = await callTool(noScope, "answer_business_question", { question: "orders_by_month" });
		expect(res.result.isError).toBe(true);
		expect(res.result.content[0].text).toContain("not granted sales:read");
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
