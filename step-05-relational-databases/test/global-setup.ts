// Starts a local Postgres for this test run, creates the run's own database, and applies the
// migrations. The server and its data are removed when the run ends.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const PORT = 54399;
const PASSWORD = "test-password";

export default async function setup() {
	const dbName = process.env.MCP_TEST_DB;
	if (!dbName) throw new Error("MCP_TEST_DB is not set; vitest.config.ts should set it.");
	const dataDir = mkdtempSync(join(tmpdir(), "mcp-pg-"));
	const server = new EmbeddedPostgres({
		databaseDir: dataDir,
		user: "postgres",
		password: PASSWORD,
		port: PORT,
		persistent: false,
		onLog: () => {},
		onError: () => {},
	});
	try {
		await server.initialise();
		await server.start();
		await server.createDatabase(dbName);
		const url = `postgres://postgres:${PASSWORD}@localhost:${PORT}/${dbName}`;
		execFileSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "migrate.ts")], {
			env: { ...process.env, DATABASE_URL: url },
			stdio: "inherit",
		});
	} catch (err) {
		await server.stop().catch(() => {});
		rmSync(dataDir, { recursive: true, force: true });
		throw err;
	}
	return async () => {
		await server.stop();
		rmSync(dataDir, { recursive: true, force: true });
	};
}
