import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

const endpoint = "https://example.com/mcp";

function callTool(name: string, args: Record<string, unknown>, id: number) {
	return exports.default.fetch(endpoint, {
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
}

it("keeps each concurrent request's result separate", async () => {
	const names = Array.from({ length: 20 }, (_, i) => `user-${i}`);
	const responses = await Promise.all(
		names.map((name, i) => callTool("greet", { name }, i + 1).then((r) => r.text())),
	);
	responses.forEach((body, i) => {
		expect(body).toContain(`Hello, ${names[i]}!`);
	});
});

it("get_time returns the time in the requested IANA timezone", async () => {
	const response = await callTool("get_time", { timezone: "Asia/Karachi" }, 100);
	expect(await response.text()).toContain("GMT+5");
});

it("get_time reports an unknown timezone as a tool error", async () => {
	const response = await callTool("get_time", { timezone: "Mars/Olympus" }, 101);
	const body = await response.text();
	expect(body).toContain("Unknown timezone: Mars/Olympus");
	expect(body).toContain('"isError":true');
});
