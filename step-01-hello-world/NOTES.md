# Step 01 notes

**Live MCP URL:** `https://learn-mcp-step-01.hamzaunique001.workers.dev/mcp`

Replace `<your-subdomain>` with the subdomain from your `cf deploy` output.

## Run locally

Run these in the `step-01-hello-world` folder:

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

The tests send 20 concurrent `greet` calls and check that each reply has its own name. They also check the two `get_time` cases.

## Inspect

```bat
npx @modelcontextprotocol/inspector
```

In the Inspector, set Transport Type to Streamable HTTP and enter the URL ending in `/mcp`. To run from the command line instead:

```bat
npx @modelcontextprotocol/inspector --cli <url> --method tools/list
```

Replace `<url>` with the endpoint, without angle brackets. In Command Prompt, `<` and `>` are redirection symbols.

## Deploy

```bat
npx cf auth login
npx cf deploy
```

Approve the sign-in in the browser. The deploy output ends with the public URL. Use that URL with `/mcp` added to connect clients.

## Connect clients

- **Claude:** Customize → Connectors → Add custom connector, then paste the live URL.
- **ChatGPT:** turn on developer mode, add a custom MCP server with the same URL, and choose no authentication.

Screenshots of both working connectors are in this folder as `claude.png` and `chatgpt.png`.

## Troubleshooting

- **A browser shows "Not Found" or "Method Not Allowed" for `/mcp`:** expected. MCP clients send POST requests, so use the Inspector instead.
- **Inspector says "Error POSTing to endpoint: Not Found":** the URL is missing `/mcp` or has a typo.
- **`cf dev` fails with `ERR_MODULE_NOT_FOUND` or a syntax error:** `node_modules` is incomplete. Delete it and run `npm ci` again.
- **`rmdir` says "The system cannot find the path specified":** the folder or `node_modules` isn't where you think. Run `cd /d` with the full quoted path first, then `dir node_modules` to check.

## Reflection

1. What I learned:  How to deploy mcp using cloudflare
2. What was hard, and how I got past it:  Unable to identify why the mcp not working in the inspector and I found out using troubleshooting steps.
3. What I will learn next on my own: How troubleshooting can be performed
