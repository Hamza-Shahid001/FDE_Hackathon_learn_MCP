# Step 04: OAuth with Better Auth

## What this step adds

- Better Auth 1.7.32 with Cloudflare D1 as its database (via kysely-d1).
- Plugins: `mcp()` (OAuth server with the `/mcp` resource), `cimd()` (Client ID Metadata Documents, used by Claude and ChatGPT), `jwt()`, and `organization()`.
- Dynamic Client Registration is kept only as the spec fallback. It needs a signed-in session.
- Protected resource metadata at `/.well-known/oauth-protected-resource`.
- Company choice after sign-in: the user picks or creates a company on `/select-company`. The choice is written into the access token as `org_id`.
- Each `/mcp` request reads the verified token and looks up the user's role in the `member` table.
- Notes are stored in KV under `org:<orgId>:user:<userId>:note:<noteId>`, and listing uses that prefix only.
- `list_company_members` is admin-only. Members get a `403 Forbidden` error.

## Commands I ran

- `npx cf d1 create --name learn-mcp-step-04-auth`, then the ID went into `cloudflare.config.ts`.
- `npx auth generate --config <file> --output migrations/0001_better_auth.sql -y` (the `auth` package, not the deprecated `@better-auth/cli`). It produced 15 tables.
- Local migration: `npx cf d1 migrations apply <AUTH_D1_ID> --local`.
- Remote migration: `npx cf d1 migrations apply <AUTH_D1_ID>` (no `--local`).
- Secret: `npx cf workers secrets update BETTER_AUTH_SECRET --worker learn-mcp-step-04` (type: secret value).
- Deploy: `npx cf deploy`.

## Problems we hit and how they were fixed

- `Cannot find package 'cf'`: run `npm install` in the step folder first.
- `No migrations directory`: generate the schema before applying it.
- A remote apply was answered `Yes` by mistake. The remote database was checked afterward, and the migration was reapplied.
- `Database schema mismatch` on local runs: apply the migration to the local database too.
- `MCP resource must be an absolute URL`: the origin is now read from each request, not from `BETTER_AUTH_URL`.
- Discovery path: the authorization-server metadata lives at `/.well-known/oauth-authorization-server/api/auth`, so the Worker routes that path to Better Auth.
- `invalid_redirect_uri` with `127.0.0.1`: native clients may use loopback redirect URIs.
- The MCP `_meta` envelope needs the `io.modelcontextprotocol/` prefix on `clientCapabilities`.
- Authorization codes are single-use. Rerunning `finish` with the same code returns `invalid_grant`.
- Consent redirected to `/` because the page read the wrong field. The response field is `url`.
- A plain `Not found` on the consent POST came from a server that wasn't running the current code.
- Inspector HTTP 500 on the OAuth metadata URL: the remote auth database had no tables. Migration fixed it.
- Inspector `Dynamic Client Registration rejected (HTTP 401)`: DCR needs a session. Claude and ChatGPT use CIMD instead.
- Sign-up through curl on Windows failed with `Invalid JSON`. The console snippet on the sign-in page worked.

## Tests

- `npx vp test run`: 12 tests pass. They cover the 401 response with discovery info, the protected resource metadata, the authorization-server metadata, and note isolation and the admin check through the real tools as two different callers.
- Not yet covered: the full OAuth flow with two real accounts, and the connector test on Claude or ChatGPT.

## Before submission

- [ ] Delete `oauth-test.mjs` and `oauth-state.json`.
- [ ] Make sure `.dev.vars` is not committed.
- [ ] Two-account check through the real connector.
- [ ] Claude or ChatGPT connected to the deployed `/mcp` URL.

## Reflection (in my own words)

What was hardest in this step:  How the authorization takes place

What I would do differently: Checking the remote database before the first deploy

What I now understand about how a client gets a token and what the server checks on each request:   The client redirects you to sign in and authorize the connection, then exchanges a one-time code for a token. For every /mcp request, the server verifies that token and then checks your role in the member table.

What I still don't understand: How the company page works with a second company, or why Claude uses CIMD while the Inspector needs DCR.
