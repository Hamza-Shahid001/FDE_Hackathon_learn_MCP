import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

const endpoint = "https://example.com/mcp";

interface ToolResult {
	content: { type: string; text: string }[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
}

// Sends a tools/call request and returns the tool's result.
async function callTool(
	name: string,
	args: Record<string, unknown>,
	id: number,
): Promise<ToolResult> {
	const response = await exports.default.fetch(endpoint, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method: "tools/call",
			params: { name, arguments: args },
		}),
	});
	const text = await response.text();
	const data = text.split("\n").find((line) => line.startsWith("data: "));
	if (!data) throw new Error(`No data line in response: ${text}`);
	return JSON.parse(data.slice("data: ".length)).result as ToolResult;
}

const summaryOf = (result: ToolResult) => result.content[0].text;

// Sends any MCP request and returns its JSON-RPC response.
async function rpc(method: string, params: Record<string, unknown>, id: number) {
	const response = await exports.default.fetch(endpoint, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
	});
	const text = await response.text();
	const data = text.split("\n").find((line) => line.startsWith("data: "));
	if (!data) throw new Error(`No data line in response: ${text}`);
	return JSON.parse(data.slice("data: ".length));
}

it("create_note returns structured id and a text summary, and get_note reads it back", async () => {
	const created = await callTool(
		"create_note",
		{ title: "Milk", body: "Buy two litres", category: "todo" },
		1,
	);
	expect(created.structuredContent?.title).toBe("Milk");
	expect(summaryOf(created)).toContain("Milk");
	const id = created.structuredContent?.id as string;

	const fetched = await callTool("get_note", { id }, 2);
	expect(fetched.structuredContent?.body).toBe("Buy two litres");
	expect(fetched.structuredContent?.category).toBe("todo");
	expect(summaryOf(fetched)).toContain("Buy two litres");
});

it("list_notes includes a note that was just created", async () => {
	const created = await callTool("create_note", { title: "Listed", body: "Check it appears" }, 3);
	const listed = await callTool("list_notes", { limit: 50 }, 4);
	const ids = (listed.structuredContent?.notes as { id: string }[]).map((note) => note.id);
	expect(ids).toContain(created.structuredContent?.id);
});

it("delete_note removes the note, and a second delete reports an error", async () => {
	const created = await callTool("create_note", { title: "Temporary", body: "Delete me" }, 5);
	const id = created.structuredContent?.id as string;
	const first = await callTool("delete_note", { id }, 6);
	expect(first.isError).toBeUndefined();
	expect(first.structuredContent?.deleted).toBe(id);
	const again = await callTool("delete_note", { id }, 7);
	expect(again.isError).toBe(true);
	expect(summaryOf(again)).toContain("nothing was deleted");
});

it("get_note reports an unknown id as a tool error", async () => {
	const result = await callTool("get_note", { id: "does-not-exist" }, 8);
	expect(result.isError).toBe(true);
	expect(summaryOf(result)).toContain("No note has the id does-not-exist");
});

it("keeps each concurrent create_note result separate", async () => {
	const titles = Array.from({ length: 20 }, (_, i) => `note-${i}`);
	const results = await Promise.all(
		titles.map((title, i) => callTool("create_note", { title, body: "Concurrent" }, 100 + i)),
	);
	results.forEach((result, i) => expect(result.structuredContent?.title).toBe(titles[i]));
	const ids = new Set(results.map((result) => result.structuredContent?.id));
	expect(ids.size).toBe(20);
});

it("invalid input comes back as a tool error that names the field", async () => {
	const result = await callTool("create_note", { title: "", body: "x" }, 9);
	expect(result.isError).toBe(true);
	expect(summaryOf(result)).toContain("title cannot be empty");
});

it("publishes each note as a resource that reads back its body", async () => {
	const created = await callTool(
		"create_note",
		{ title: "Resource note", body: "Read me back" },
		200,
	);
	const id = created.structuredContent?.id as string;
	const listed = await rpc("resources/list", {}, 201);
	const uris = listed.result.resources.map((resource: { uri: string }) => resource.uri);
	expect(uris).toContain(`note://${id}`);
	const read = await rpc("resources/read", { uri: `note://${id}` }, 202);
	expect(read.result.contents[0].text).toBe(
		"# Resource note\n\nCategory: reference\n\nRead me back",
	);
});

it("reads an unknown note as a JSON-RPC error", async () => {
	const response = await rpc("resources/read", { uri: "note://does-not-exist" }, 203);
	expect(response.error).toBeDefined();
});

it("summarize_notes names the category the user picked", async () => {
	const response = await rpc(
		"prompts/get",
		{ name: "summarize_notes", arguments: { category: "todo" } },
		204,
	);
	expect(response.result.messages[0].content.text).toContain("todo");
});

it("list_notes filters by category", async () => {
	const todo = await callTool(
		"create_note",
		{ title: "Filter todo", body: "Only todos", category: "todo" },
		300,
	);
	const reference = await callTool(
		"create_note",
		{ title: "Filter reference", body: "Not a todo" },
		301,
	);
	const listed = await callTool("list_notes", { category: "todo", limit: 50 }, 302);
	const notes = listed.structuredContent?.notes as { id: string; category: string }[];
	expect(notes.every((note) => note.category === "todo")).toBe(true);
	expect(notes.map((note) => note.id)).toContain(todo.structuredContent?.id);
	expect(notes.map((note) => note.id)).not.toContain(reference.structuredContent?.id);
});
