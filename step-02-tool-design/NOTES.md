# Step 02 notes

**Live MCP URL:** `https://learn-mcp-step-02.hamzaunique001.workers.dev/mcp`

## Run locally

Run these in the `step-02-tool-design` folder:

```bat
npm ci
npx cf dev
```

`cf dev` prints a `Local:` URL, usually `http://localhost:5173`. The MCP endpoint is that URL plus `/mcp`. On Windows it may only listen on `[::1]`, so `http://[::1]:5173/mcp` is the address to use.

## Test

Stop `cf dev` first, because a running dev server can slow the tests and make them time out. Then run:

```bat
npm test
npm run typecheck
```

The tests create, list, read and delete notes through the same MCP calls a client would make. They also check the error cases: an unknown id, an empty title, and a second delete of the same note.

## Inspect

```bat
npx @modelcontextprotocol/inspector
```

In the Inspector, set Transport Type to Streamable HTTP and enter the live URL above. To run from the command line instead:

```bat
npx @modelcontextprotocol/inspector --cli https://learn-mcp-step-02.hamzaunique001.workers.dev/mcp --method tools/list
npx @modelcontextprotocol/inspector --cli https://learn-mcp-step-02.hamzaunique001.workers.dev/mcp --method tools/call --tool-name create_note --tool-arg title=Milk --tool-arg body=Buy-two-litres --tool-arg category=todo
```

Use hyphens inside a single argument, because the command line splits on spaces.

## Deploy

```bat
npx cf deploy
```

The deploy output ends with the public URL. The notes are stored in the `NOTES` KV namespace, whose id is in `cloudflare.config.ts`.

## Connect clients and test

- **Claude:** Customize → Connectors → Add custom connector, then paste the live URL. Test with: "What notes have I saved so far?"
- **ChatGPT:** turn on developer mode, add a custom MCP server with the same URL, and choose no authentication. Test with: "Remember that the printer toner order needs to go in by Friday."

Both tests should call `list_notes` and `create_note`. Check the note in the Inspector afterwards.

## Troubleshooting

- **Inspector lists `greet` or `get_time`:** the Inspector is connected to the step 1 server or to an old local dev server. Check the URL and redeploy step 2.
- **A browser shows "Not Found" or "Method Not Allowed" for `/mcp`:** expected. MCP clients send POST requests, so use the Inspector instead.
- **`cf dev` fails with `ERR_MODULE_NOT_FOUND` or a syntax error:** `node_modules` is incomplete. Delete it and run `npm ci` again.
- **Tests time out:** stop `cf dev` and run `npx vp test --testTimeout=60000`.
- **Note tools return "Could not ... storage did not respond":** the KV namespace id in `cloudflare.config.ts` may be wrong, or the deploy hasn't finished. Check the id and redeploy.


## Testing Links

**Claude**: https://claude.ai/chat/ec8f7232-94b5-3abe-9d40-e89a4cc0a199
**ChatGPT**: https://chatgpt.com/c/6b2c00b7-23b4-83ee-b5f3-ab419e1e0b88

## Reflection

1. What I learned: How to write effective prompts that will the tool callable
2. What was hard, and how I got past it: Server was not working with the inspector while working using cli commands
3. What I will learn next on my own: The MCP testing system
