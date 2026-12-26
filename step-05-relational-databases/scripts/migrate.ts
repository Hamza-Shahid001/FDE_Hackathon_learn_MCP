// Applies db/migrations/*.sql in filename order. Each file runs once, in its own transaction,
// and its name and checksum are recorded in schema_migrations. Run from the step folder: npm run db:migrate
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const dir = join(import.meta.dirname, "..", "db", "migrations");
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set. Put the owner connection string in .dev.vars and run again.");

const client = new pg.Client({ connectionString: url });
client.on("error", (err) => console.error("postgres connection error", err.message));
await client.connect();

try {
	await client.query(`
		create table if not exists schema_migrations (
			filename text primary key,
			checksum text not null,
			applied_at timestamptz not null default now()
		)`);
	const applied = new Map(
		(await client.query<{ filename: string; checksum: string }>("select filename, checksum from schema_migrations")).rows.map(
			(row) => [row.filename, row.checksum],
		),
	);
	const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
	for (const file of files) {
		const sql = readFileSync(join(dir, file), "utf8");
		const checksum = createHash("sha256").update(sql).digest("hex");
		const known = applied.get(file);
		if (known !== undefined) {
			if (known !== checksum) throw new Error(`${file} changed after it was applied. Write a new migration file instead.`);
			continue;
		}
		await client.query("begin");
		try {
			await client.query(sql);
			await client.query("insert into schema_migrations (filename, checksum) values ($1, $2)", [file, checksum]);
			await client.query("commit");
			console.log(`applied ${file}`);
		} catch (err) {
			await client.query("rollback");
			throw err;
		}
	}
	console.log(files.length === 0 ? "no migration files yet" : "migrations up to date");
} finally {
	await client.end();
}
