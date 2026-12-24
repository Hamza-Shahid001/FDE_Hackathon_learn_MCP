import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

// Created once per Worker. It holds no request data: for every request it calls
// createServer() to build a fresh McpServer. Notes live in the NOTES KV namespace,
// not in memory, so every copy of this Worker reads and writes the same notes.
const handler = createMcpHandler(() => createServer());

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

const keyFor = (id: string) => `note:${id}`;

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

function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-03", version: "1.0.0" });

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
			const listed = await env.NOTES.list({ prefix: "note:", limit: 100 });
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
			const note = await env.NOTES.get<Note>(keyFor(id), "json");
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
			const note: Note = {
				id: crypto.randomUUID(),
				title,
				body,
				category,
				createdAt: new Date().toISOString(),
			};
			await env.NOTES.put(keyFor(note.id), JSON.stringify(note));
			handler.notify.resourcesChanged();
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
			const existing = await env.NOTES.get(keyFor(id));
			if (existing === null) {
				return errorResult(
					`No note has the id ${id}, so nothing was deleted. Call list_notes to check the id.`,
				);
			}
			await env.NOTES.delete(keyFor(id));
			handler.notify.resourcesChanged();
			return okResult(`Deleted note ${id}.`, { deleted: id });
		}),
	);

	// ponytail: list callback reads the first 100 keys, like list_notes. Add a cursor when notes outgrow that.
	const noteTemplate = new ResourceTemplate("note://{id}", {
		list: async () => {
			const listed = await env.NOTES.list({ prefix: "note:", limit: 100 });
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
			const id = String(variables.id);
			const note = await env.NOTES.get<Note>(keyFor(id), "json");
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

export default { fetch: handler } satisfies ExportedHandler;
