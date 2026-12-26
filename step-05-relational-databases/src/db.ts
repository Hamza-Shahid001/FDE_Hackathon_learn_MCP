import pg from "pg";

// Opens one Neon connection for one request and closes it when the request ends.
// Keeping no client between requests is deliberate: a Worker must not hold state in memory.
export async function withClient<T>(env: Cloudflare.Env, run: (client: pg.Client) => Promise<T>): Promise<T> {
	const client = new pg.Client({ connectionString: env.DATABASE_URL });
	// Without this listener, a dropped connection is an unhandled "error" event that crashes the request.
	client.on("error", (err) => console.error("postgres connection error", err.message));
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end().catch((err: Error) => console.error("postgres end error", err.message));
	}
}
