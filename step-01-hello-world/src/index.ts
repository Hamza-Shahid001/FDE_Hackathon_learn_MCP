import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

// Created once per Worker. It holds no request data: for every request it calls
// createServer() to build a fresh McpServer, so nothing from one request reaches another.
const handler = createMcpHandler(() => createServer());

function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

	server.registerTool(
		"greet",
		{
			title: "Greet",
			description: "Return a friendly greeting for a person by name.",
			inputSchema: z.object({
				name: z.string().describe("The name of the person to greet"),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ name }) => ({
			content: [{ type: "text", text: `Hello, ${name}! Nice to meet you.` }],
		}),
	);

	server.registerTool(
		"get_time",
		{
			title: "Get Time",
			description:
				"Return the current date and time. Pass an IANA timezone such as Asia/Karachi to get local time; omit it for UTC.",
			inputSchema: z.object({
				timezone: z
					.string()
					.optional()
					.describe("An IANA timezone name, for example Asia/Karachi or America/New_York"),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ timezone }) => {
			try {
				const time = new Intl.DateTimeFormat("en-GB", {
					timeZone: timezone ?? "UTC",
					dateStyle: "full",
					timeStyle: "long",
				}).format(new Date());
				return { content: [{ type: "text", text: time }] };
			} catch {
				return {
					content: [{ type: "text", text: `Unknown timezone: ${timezone}` }],
					isError: true,
				};
			}
		},
	);

	return server;
}

export default { fetch: handler } satisfies ExportedHandler;
