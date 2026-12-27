import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { verifyMcpRequest, createAuth, listCompanyMembers, type Caller } from "./auth";
import { withClient } from "./db";
import { COMPARISON, QUESTIONS, SCHEMA_COLUMNS_SQL, SCHEMA_CONSTRAINTS_SQL, type QuestionName } from "./queries";
import { companyPage, consentPage, signInPage } from "./pages";

// One MCP handler per user and scope set, kept in memory. The tools hold no data themselves:
// every answer is read from Neon for the caller's company on each call.
// ponytail: handler cache is per isolate. Add a shared channel if clients need change notifications.
const handlers = new Map<string, ReturnType<typeof createMcpHandler>>();
export function handlerFor(caller: Caller) {
	const key = `${caller.orgId} ${caller.userId} ${caller.role} ${caller.scopes.join(" ")}`;
	let handler = handlers.get(key);
	if (!handler) {
		handler = createMcpHandler(() => createServer(caller));
		handlers.set(key, handler);
	}
	return handler;
}

function scopeMessage(scope: string) {
	return `This connection was not granted ${scope}. Sign in again and approve it on the consent page.`;
}

const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];

// Only company admins may list members. Returns the 403-style error for anyone else.
export function adminDenial(caller: Pick<Caller, "role">) {
	if (caller.role === "admin") return null;
	return errorResult(
		`403 Forbidden: only company admins can use this tool. Your role in this company is ${caller.role}.`,
	);
}

// Successful results carry a short text summary for the chat and the model,
// plus structuredContent that matches the tool's outputSchema.
function okResult<T extends Record<string, unknown>>(summary: string, structured: T) {
	return { content: [{ type: "text" as const, text: summary }], structuredContent: structured };
}

function errorResult(text: string) {
	return { content: [{ type: "text" as const, text }], isError: true };
}

// Wraps a tool so that a database failure comes back as a recoverable tool error
// rather than an internal server error.
function guard<A, R>(action: string, run: (args: A) => Promise<R>) {
	return async (args: A) => {
		try {
			return await run(args);
		} catch (error) {
			console.error(`${action} failed`, error);
			return errorResult(
				`Could not ${action}: the database did not respond. This is usually temporary, so call the same tool once more. If it fails again, tell the user the sales data is unavailable right now.`,
			);
		}
	};
}

// pg returns bigint and count results as strings. Whole-number strings become numbers for the model.
function plain(rows: Record<string, unknown>[]) {
	return rows.map((row) =>
		Object.fromEntries(
			Object.entries(row).map(([key, value]) => [key, typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : value]),
		),
	);
}

function createServer(caller: Caller): McpServer {
	const scopes = caller.scopes;
	const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });
	const canRead = () => scopes.includes("sales:read");

	server.registerTool(
		"describe_schema",
		{
			title: "Describe the Sales Schema",
			description:
				"List the tables, columns and keys of the sales database: the normalized tables and the flat staging sheet. Use this when the user asks how the data is organised, or to check a column name before explaining a design. It returns structure only, never sales figures.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				tables: z.array(
					z.object({
						schema: z.string(),
						name: z.string(),
						columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
						constraints: z.array(z.object({ name: z.string(), kind: z.string(), definition: z.string() })),
					}),
				),
			}),
			annotations: { readOnlyHint: true },
		},
		guard("describe the schema", async () => {
			if (!canRead()) return errorResult(scopeMessage("sales:read"));
			const { columns, constraints } = await withClient(env, async (c) => ({
				columns: (await c.query<{ table_schema: string; table_name: string; column_name: string; data_type: string; is_nullable: string }>(SCHEMA_COLUMNS_SQL)).rows,
				constraints: (await c.query<{ table_schema: string; table_name: string; name: string; kind: string; definition: string }>(SCHEMA_CONSTRAINTS_SQL)).rows,
			}));
			const tables = new Map<string, { schema: string; name: string; columns: { name: string; type: string; nullable: boolean }[]; constraints: { name: string; kind: string; definition: string }[] }>();
			const tableFor = (schema: string, name: string) => {
				const key = `${schema}.${name}`;
				let table = tables.get(key);
				if (!table) {
					table = { schema, name, columns: [], constraints: [] };
					tables.set(key, table);
				}
				return table;
			};
			for (const row of columns) {
				tableFor(row.table_schema, row.table_name).columns.push({ name: row.column_name, type: row.data_type, nullable: row.is_nullable === "YES" });
			}
			for (const row of constraints) {
				tableFor(row.table_schema, row.table_name).constraints.push({ name: row.name, kind: row.kind, definition: row.definition });
			}
			const list = [...tables.values()];
			const summary = list.map((t) => `- ${t.schema}.${t.name}: ${t.columns.map((c) => c.name).join(", ")}`).join("\n");
			return okResult(`${list.length} tables:\n${summary}`, { tables: list });
		}),
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a Sales Question",
			description:
				"Answer one of ten fixed sales questions for the signed-in user's company. Names: monthly_revenue, top_products, best_customers, revenue_by_category, orders_by_month, average_order_value, repeat_customers, units_sold_by_product, sales_by_city, largest_orders. Pass only one of those names; you cannot pass SQL. Use this for any question about sales totals, customers, products, cities or orders.",
			inputSchema: z.object({
				question: z.enum(QUESTION_NAMES).describe("Which of the ten questions to answer"),
			}),
			outputSchema: z.object({
				question: z.string(),
				title: z.string(),
				rows: z.array(z.record(z.string(), z.unknown())),
			}),
			annotations: { readOnlyHint: true },
		},
		guard("answer the question", async ({ question }: { question: QuestionName }) => {
			if (!canRead()) return errorResult(scopeMessage("sales:read"));
			const fixed = QUESTIONS[question];
			const result = await withClient(env, (c) => c.query(fixed.sql, [caller.orgId]));
			const rows = plain(result.rows);
			const summary =
				rows.length === 0 ? `${fixed.title}: no sales yet.` : `${fixed.title}:\n${rows.map((row) => JSON.stringify(row)).join("\n")}`;
			return okResult(summary, { question, title: fixed.title, rows });
		}),
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare One Question on the Flat Sheet and the Normalized Tables",
			description:
				"Run one of the ten sales questions against the flat spreadsheet and against the normalized tables, then report whether the two answers match and which anomalies the flat sheet has. Use this when the user asks why the old spreadsheet gave different numbers, or why normalization matters. Pass a name from the same list as answer_business_question; you cannot pass SQL.",
			inputSchema: z.object({
				question: z.enum(QUESTION_NAMES).describe("Which of the ten questions to compare"),
			}),
			outputSchema: z.object({
				question: z.string(),
				title: z.string(),
				flatRows: z.array(z.record(z.string(), z.unknown())),
				normalizedRows: z.array(z.record(z.string(), z.unknown())),
				sameAnswer: z.boolean(),
				anomalies: z.array(z.object({ check: z.string(), flat: z.number().int(), normalized: z.number().int() })),
			}),
			annotations: { readOnlyHint: true },
		},
		guard("compare the designs", async ({ question }: { question: QuestionName }) => {
			if (!canRead()) return errorResult(scopeMessage("sales:read"));
			const fixed = QUESTIONS[question];
			const { flat, normalized, anomalies } = await withClient(env, async (c) => {
				const flatResult = await c.query(fixed.flat, [caller.orgId]);
				const normalizedResult = await c.query(fixed.sql, [caller.orgId]);
				const counts: { check: string; flat: number; normalized: number }[] = [];
				for (const item of COMPARISON) {
					counts.push({
						check: item.check,
						flat: Number((await c.query(item.flat, [caller.orgId])).rows[0].count),
						normalized: Number((await c.query(item.normalized, [caller.orgId])).rows[0].count),
					});
				}
				return { flat: flatResult.rows, normalized: normalizedResult.rows, anomalies: counts };
			});
			const flatRows = plain(flat);
			const normalizedRows = plain(normalized);
			const sameAnswer = JSON.stringify(flatRows) === JSON.stringify(normalizedRows);
			const verdict = sameAnswer ? "The two answers match." : "The two answers differ.";
			const lines = anomalies.map((a) => `- ${a.check}: flat ${a.flat}, normalized ${a.normalized}`).join("\n");
			return okResult(`${fixed.title}: ${verdict}\nAnomalies:\n${lines}`, {
				question,
				title: fixed.title,
				flatRows,
				normalizedRows,
				sameAnswer,
				anomalies,
			});
		}),
	);

	server.registerTool(
		"list_company_members",
		{
			title: "List Company Members",
			description:
				"List the members of your company with their name, email and role. Only company admins can call this. Members get a 403 error.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				count: z.number().int(),
				members: z.array(
					z.object({ userId: z.string(), name: z.string(), email: z.string(), role: z.string() }),
				),
			}),
			annotations: { readOnlyHint: true },
		},
		guard("list company members", async () => {
			const denied = adminDenial(caller);
			if (denied) return denied;
			const members = await listCompanyMembers(caller.origin, caller.orgId);
			const lines = members.map((m) => `- ${m.name} <${m.email}> (${m.role})`);
			const summary = members.length === 0 ? "No members." : `Found ${members.length} member(s):\n${lines.join("\n")}`;
			return okResult(summary, { count: members.length, members });
		}),
	);

	return server;
}

// Routes: auth endpoints and sign-in/consent pages are public; /mcp requires a
// bearer token issued by this server for the sales scope.
export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (
			url.pathname.startsWith("/api/auth/") ||
			url.pathname.startsWith("/.well-known/oauth-authorization-server") ||
			url.pathname === "/.well-known/openid-configuration"
		) {
			return createAuth(url.origin).handler(request);
		}
		if (url.pathname === "/sign-in") return html(signInPage());
		if (url.pathname === "/consent") return html(consentPage());
		if (url.pathname === "/select-company") return html(companyPage());
		if (url.pathname === "/.well-known/oauth-protected-resource") {
			return Response.json({
				resource: `${url.origin}/mcp`,
				authorization_servers: [`${url.origin}/api/auth`],
				scopes_supported: ["sales:read"],
				bearer_methods_supported: ["header"],
			});
		}
		if (url.pathname === "/mcp") {
			try {
				const caller = await verifyMcpRequest(request);
				return handlerFor(caller).fetch(request);
			} catch (error) {
				return unauthorized(url.origin, error);
			}
		}
		return new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler;

function html(body: string) {
	return new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
}

// Turns a failed token check into a 401 with the challenge Better Auth built for it,
// and a JSON body that points the client at the protected resource metadata.
function unauthorized(origin: string, error: unknown) {
	const challenge = (error as { headers?: Headers }).headers?.get?.("WWW-Authenticate");
	const resourceMetadata = `${origin}/.well-known/oauth-protected-resource`;
	return Response.json(
		{
			error: "unauthorized",
			error_description: "Sign in to use these sales tools.",
			resource_metadata: resourceMetadata,
		},
		{
			status: 401,
			headers: {
				"WWW-Authenticate": challenge ?? `Bearer resource_metadata="${resourceMetadata}"`,
			},
		},
	);
}
