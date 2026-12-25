import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { env } from "cloudflare:workers";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";

export const SCOPES = ["notes:read", "notes:write"];

// Who is calling a tool. Every field comes from the verified access token or from the
// member table, never from a tool argument.
export interface Caller {
	origin: string;
	userId: string;
	orgId: string;
	role: string;
	scopes: string[];
}

// Workers cannot pin DNS to a checked address, which the CIMD docs ask for. This keeps
// to https, refuses redirects and blocks obvious private targets. DNS rebinding is not blocked.
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[|.*\.local$)/i;
async function fetchMetadataResource(input: RequestInfo | URL, init?: RequestInit) {
	const url = new URL(input instanceof Request ? input.url : String(input));
	if (url.protocol !== "https:" || PRIVATE.test(url.hostname) || !url.hostname.includes(".")) {
		throw new Error(`refusing to fetch client metadata from ${url.hostname}`);
	}
	return fetch(url, { ...init, redirect: "manual" });
}

// Built per call: Better Auth reads the D1 binding and secrets from env on each request.
export function createAuth(origin: string) {
	return betterAuth({
		baseURL: origin,
		secret: env.BETTER_AUTH_SECRET,
		database: {
			db: new Kysely({ dialect: new D1Dialect({ database: env.AUTH_DB }) }),
			type: "sqlite",
		},
		emailAndPassword: { enabled: true },
		databaseHooks: {
			user: {
				create: {
					// Every new user gets a personal company and is its admin.
					after: async (user, ctx) => {
						const adapter = ctx!.context.adapter;
						const org = await adapter.create({
							model: "organization",
							data: { name: `${user.name}'s company`, slug: `personal-${user.id}`, createdAt: new Date() },
						});
						await adapter.create({
							model: "member",
							data: { organizationId: org.id, userId: user.id, role: "admin", createdAt: new Date() },
						});
					},
				},
			},
		},
		plugins: [
			jwt(),
			organization(),
			mcp({
				loginPage: "/sign-in",
				consentPage: "/consent",
				resource: `${origin}/mcp`,
				scopes: SCOPES,
				// Fallback only: clients that cannot use CIMD register dynamically.
				allowDynamicClientRegistration: true,
				postLogin: {
					// Send the user to the company page until they have picked one in this session.
					page: "/select-company",
					shouldRedirect: ({ session, isContinuation }) =>
						!(isContinuation && session.activeOrganizationId),
					// The consent is tied to the company, so the token is issued for that company only.
					consentReferenceId: ({ session }) => (session.activeOrganizationId as string) || undefined,
				},
				// Copies the company into the access token as org_id. The Worker reads it from there.
				customAccessTokenClaims: ({ referenceId }) => ({ org_id: referenceId ?? "" }),
			}),
			cimd({ fetchClientMetadataResource: fetchMetadataResource, metadataProfile: "mcp-2026-07-28" }),
		],
	});
}

// Checks the bearer token on /mcp, then reads the user's role in the chosen company
// from the member table on every request. Throws the challenge when either check fails.
export async function verifyMcpRequest(request: Request): Promise<Caller> {
	const origin = new URL(request.url).origin;
	const auth = createAuth(origin);
	const payload = await oauthProviderResourceClient(auth).getActions().verifyAccessTokenRequest(request, {
		verifyOptions: { audience: `${origin}/mcp` },
	});
	const userId = String(payload.sub);
	const orgId = typeof payload.org_id === "string" ? payload.org_id : "";
	if (!orgId) throw new Error("token has no company: sign in again and choose one");
	const adapter = (await auth.$context).adapter;
	const member = await adapter.findOne<{ role: string }>({
		model: "member",
		where: [
			{ field: "organizationId", value: orgId },
			{ field: "userId", value: userId },
		],
	});
	if (!member) throw new Error("not a member of the chosen company");
	return {
		origin,
		userId,
		orgId,
		role: member.role,
		scopes: String(payload.scope ?? "")
			.split(" ")
			.filter(Boolean),
	};
}

// Lists the members of one company, for the admin-only tool.
export async function listCompanyMembers(origin: string, orgId: string) {
	const adapter = (await createAuth(origin).$context).adapter;
	const rows = await adapter.findMany<{ userId: string; role: string }>({
		model: "member",
		where: [{ field: "organizationId", value: orgId }],
	});
	const members: { userId: string; name: string; email: string; role: string }[] = [];
	for (const row of rows) {
		const user = await adapter.findOne<{ name: string; email: string }>({
			model: "user",
			where: [{ field: "id", value: row.userId }],
		});
		members.push({ userId: row.userId, name: user?.name ?? "", email: user?.email ?? "", role: row.role });
	}
	return members;
}
