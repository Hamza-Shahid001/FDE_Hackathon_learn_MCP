import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { verifyMcpRequest, createAuth, listCompanyMembers, type Caller } from "./auth";
import { companyPage, consentPage, signInPage } from "./pages";

// One MCP handler per user and scope set, kept in memory. Notes live in the NOTES
// KV namespace, keyed by user, so users never see each other's notes.
// ponytail: handler cache is per isolate. Notifications reach only this isolate's open streams; add a shared channel if clients miss updates.
const handlers = new Map<string, ReturnType<typeof createMcpHandler>>();
export function handlerFor(caller: Caller) {
	const key = `${caller.orgId} ${caller.userId} ${caller.role} ${caller.scopes.join(" ")}`;
	let handler = handlers.get(key);
	if (!handler) {
		const created = createMcpHandler(() =>
			createServer(caller, () => created.notify.resourcesChanged()),
		);
		handlers.set(key, created);
		handler = created;
	}
	return handler;
}

function scopeMessage(scope: string) {
	return `This connection was not granted ${scope}. Sign in again and approve it on the consent page.`;
}

const CATEGORIES = ["idea", "todo", "meeting", "reference"] as const;
const Category = z.enum(CATEGORIES, {
	error: "category must be one of: idea, todo, meeting, reference",
});

interface Note {
	id: string;
	title: string;
	body: string;
	category: (typeof CATEGORIES)[number];
	createdAt: string;
}

const NoteId = z
	.string({ error: "id is required: pass the id returned by create_note or list_notes" })
	.min(1, "id cannot be empty: pass the id returned by create_note or list_notes")
	.max(64, "id is too long: note ids are at most 64 characters");

// Every note key starts with the company and the user, so a token can only reach its own notes.
export const notePrefix = (caller: Pick<Caller, "orgId" | "userId">) =>
	`org:${caller.orgId}:user:${caller.userId}:note:`;
export const keyFor = (caller: Pick<Caller, "orgId" | "userId">, id: string) => notePrefix(caller) + id;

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

// Wraps a tool so that a storage failure (KV unavailable, stored data unreadable)
// comes back as a recoverable tool error rather than an internal server error.
// Expected cases like "note not found" are returned directly by each tool.
function guard<A, R>(action: string, run: (args: A) => Promise<R>) {
	return async (args: A) => {
		try {
			return await run(args);
		} catch (error) {
			console.error(`${action} failed`, error);
			return errorResult(
				`Could not ${action}: the notes storage did not respond. This is usually temporary, so call the same tool once more. If it fails again, tell the user the notes are unavailable right now.`,
			);
		}
	};
}

function createServer(caller: Caller, notifyChanged: () => void): McpServer {
	const scopes = caller.scopes;
	const server = new McpServer({ name: "learn-mcp-step-04", version: "1.0.0" });

	server.registerTool(
		"list_notes",
		{
			title: "List Notes",
			description:
				"List saved notes as id, title and category. Call this first when the user asks what notes they have, or to find a note's id before calling get_note or delete_note. Pass `category` to list only one category. Returns at most `limit` notes, and does not include note bodies.",
			inputSchema: z.object({
				limit: z
					.number({ error: "limit must be a whole number from 1 to 50" })
					.int("limit must be a whole number from 1 to 50")
					.min(1, "limit must be at least 1")
					.max(50, "limit must be 50 or less")
					.optional()
					.describe("How many notes to return, from 1 to 50. Defaults to 20."),
				category: Category.optional().describe("Only list notes in this category"),
			}),
			outputSchema: z.object({
				count: z.number().int(),
				notes: z.array(z.object({ id: z.string(), title: z.string(), category: Category })),
			}),
			annotations: { readOnlyHint: true },
		},
		guard("list notes", async ({ limit = 20, category }) => {
				if (!scopes.includes("notes:read")) return errorResult(scopeMessage("notes:read"));
			const listed = await env.NOTES.list({ prefix: notePrefix(caller), limit: 100 });
			const notes: { id: string; title: string; category: (typeof CATEGORIES)[number] }[] = [];
			for (const key of listed.keys) {
				if (notes.length >= limit) break;
				const note = await env.NOTES.get<Note>(key.name, "json");
				if (note && (!category || note.category === category))
					notes.push({ id: note.id, title: note.title, category: note.category });
			}
			const lines = notes.map((note) => `- ${note.title} (${note.category}, id ${note.id})`);
			const summary =
				notes.length === 0
					? "No notes saved yet."
					: `Found ${notes.length} note(s):\n${lines.join("\n")}`;
			return okResult(summary, { count: notes.length, notes });
		}),
	);

	server.registerTool(
		"get_note",
		{
			title: "Get Note",
			description:
				"Return the full text of one note by its id. Use this when the user asks to read, open or quote a specific note. If you only have a title, call list_notes first to find the id.",
			inputSchema: z.object({
				id: NoteId.describe("The note id returned by create_note or list_notes"),
			}),
			outputSchema: z.object({
				id: z.string(),
				title: z.string(),
				body: z.string(),
				category: Category,
				createdAt: z.string(),
			}),
			annotations: { readOnlyHint: true },
		},
		guard("read the note", async ({ id }) => {
				if (!scopes.includes("notes:read")) return errorResult(scopeMessage("notes:read"));
			const note = await env.NOTES.get<Note>(keyFor(caller, id), "json");
			if (!note) {
				return errorResult(
					`No note has the id ${id}. Call list_notes to find the id of the note you want.`,
				);
			}
			return okResult(`Note "${note.title}" (${note.category}): ${note.body}`, { ...note });
		}),
	);

	server.registerTool(
		"create_note",
		{
			title: "Create Note",
			description:
				"Save a new note with a title, body and category. Use this when the user asks to remember, save or write something down. Choose the category as follows: idea for a thought to revisit, todo for an action to do, meeting for meeting notes, reference for facts to keep. Returns the new note's id.",
			inputSchema: z.object({
				title: z
					.string({ error: "title is required and must be text" })
					.min(1, "title cannot be empty: give the note a short title")
					.max(100, "title is too long: keep it to 100 characters or fewer"),
				body: z
					.string({ error: "body is required and must be text" })
					.min(1, "body cannot be empty: write the note text")
					.max(
						2000,
						"body is too long: keep it to 2000 characters or fewer, or split it into two notes",
					),
				category: Category.optional().describe(
					"idea, todo, meeting or reference. Defaults to reference.",
				),
			}),
			outputSchema: z.object({ id: z.string(), title: z.string(), category: Category }),
			annotations: { readOnlyHint: false, destructiveHint: false },
		},
		guard("save the note", async ({ title, body, category = "reference" }) => {
				if (!scopes.includes("notes:write")) return errorResult(scopeMessage("notes:write"));
			const note: Note = {
				id: crypto.randomUUID(),
				title,
				body,
				category,
				createdAt: new Date().toISOString(),
			};
			await env.NOTES.put(keyFor(caller, note.id), JSON.stringify(note));
			notifyChanged();
			return okResult(`Created note "${note.title}" (${note.category}) with id ${note.id}.`, {
				id: note.id,
				title: note.title,
				category: note.category,
			});
		}),
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete Note",
			description:
				"Permanently delete one note by its id. Use this only when the user clearly asks to delete a specific note. The deletion cannot be undone, so confirm the note's title with the user first if you are not sure which note they mean.",
			inputSchema: z.object({
				id: NoteId.describe("The note id returned by create_note or list_notes"),
			}),
			outputSchema: z.object({ deleted: z.string() }),
			annotations: { readOnlyHint: false, destructiveHint: true },
		},
		guard("delete the note", async ({ id }) => {
				if (!scopes.includes("notes:write")) return errorResult(scopeMessage("notes:write"));
			const existing = await env.NOTES.get(keyFor(caller, id));
			if (existing === null) {
				return errorResult(
					`No note has the id ${id}, so nothing was deleted. Call list_notes to check the id.`,
				);
			}
			await env.NOTES.delete(keyFor(caller, id));
			notifyChanged();
			return okResult(`Deleted note ${id}.`, { deleted: id });
		}),
	);

	// ponytail: list callback reads the first 100 keys, like list_notes. Add a cursor when notes outgrow that.
	const noteTemplate = new ResourceTemplate("note://{id}", {
		list: async () => {
			if (!scopes.includes("notes:read")) return { resources: [] };
			const listed = await env.NOTES.list({ prefix: notePrefix(caller), limit: 100 });
			const resources: { uri: string; name: string; description: string; mimeType: string }[] = [];
			for (const key of listed.keys) {
				const note = await env.NOTES.get<Note>(key.name, "json");
				if (note) {
					resources.push({
						uri: `note://${note.id}`,
						name: note.title,
						description: note.category,
						mimeType: "text/plain",
					});
				}
			}
			return { resources };
		},
	});

	server.registerResource(
		"note",
		noteTemplate,
		{ title: "Note", description: "One saved note, as its body text", mimeType: "text/plain" },
		async (_uri, variables) => {
			if (!scopes.includes("notes:read")) throw new Error(scopeMessage("notes:read"));
			const id = String(variables.id);
			const note = await env.NOTES.get<Note>(keyFor(caller, id), "json");
			if (!note) throw new ResourceNotFoundError(`note://${id}`, `No note has the id ${id}.`);
			return {
				contents: [
					{
						uri: `note://${id}`,
						mimeType: "text/plain",
						text: `# ${note.title}\n\nCategory: ${note.category}\n\n${note.body}`,
					},
				],
			};
		},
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

	server.registerPrompt(
		"summarize_notes",
		{
			title: "Summarize Notes",
			description: "Summarize your saved notes, optionally only those in one category.",
			argsSchema: z.object({
				category: Category.optional().describe("Only summarize notes in this category"),
			}),
		},
		({ category }) => ({
			messages: [
				{
					role: "user" as const,
					content: {
						type: "text" as const,
						text: category
							? `Summarize my saved ${category} notes. Call list_notes with category ${category}, then call get_note for each. Group the summary by note.`
							: "Summarize my saved notes. Call list_notes, then call get_note for each note. Group the summary by category.",
					},
				},
			],
		}),
	);

	return server;
}

// Routes: auth endpoints and sign-in/consent pages are public; /mcp requires a
// bearer token issued by this server for the notes resource.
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
				scopes_supported: ["notes:read", "notes:write"],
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
			error_description: "Sign in to use these notes.",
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
