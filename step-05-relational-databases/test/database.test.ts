import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { seedDemo } from "../scripts/seed-demo.ts";

// Each test gets its own connection, closed when the test ends.
async function withDb<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
	const client = new pg.Client({ connectionString: env.DATABASE_URL });
	client.on("error", (err) => console.error("postgres connection error", err.message));
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}

const count = async (client: pg.Client, table: string, org: string) =>
	Number((await client.query(`select count(*) from ${table} where org_id = $1`, [org])).rows[0].count);

describe("demo company data", () => {
	it("loads the normalized sample", async () => {
		await withDb(async (c) => {
			expect(await count(c, "categories", "demo-company")).toBe(4);
			expect(await count(c, "customers", "demo-company")).toBe(8);
			expect(await count(c, "products", "demo-company")).toBe(10);
			expect(await count(c, "orders", "demo-company")).toBe(168);
			expect(await count(c, "order_items", "demo-company")).toBe(298);
		});
	});

	it("keeps the customer's latest city", async () => {
		await withDb(async (c) => {
			const { rows } = await c.query("select city from customers where org_id = 'demo-company' and email = 'ayesha@example.com'");
			expect(rows[0].city).toBe("Karachi");
		});
	});
});

describe("constraints", () => {
	it("rejects a line with zero quantity", async () => {
		await withDb(async (c) => {
			await c.query("begin");
			try {
				await expect(
					c.query("insert into order_items (org_id, order_id, product_id, quantity, unit_price_pkr) values ('demo-company', 1, 1, 0, 100)"),
				).rejects.toThrow(/order_items_quantity_check/);
			} finally {
				await c.query("rollback");
			}
		});
	});

	it("rejects a line that points at another company's product", async () => {
		await withDb(async (c) => {
			await seedDemo(c, "fk-check-org");
			await c.query("begin");
			try {
				const { rows } = await c.query("select order_id from orders where org_id = 'fk-check-org' limit 1");
				const demoProduct = await c.query("select product_id from products where org_id = 'demo-company' limit 1");
				await expect(
					c.query("insert into order_items (org_id, order_id, product_id, quantity, unit_price_pkr) values ('fk-check-org', $1, $2, 1, 100)", [
						rows[0].order_id,
						demoProduct.rows[0].product_id,
					]),
				).rejects.toThrow(/foreign key/);
			} finally {
				await c.query("rollback");
			}
		});
	});
});

describe("seeding a company", () => {
	it("copies the demo company and is safe to run twice", async () => {
		await withDb(async (c) => {
			await seedDemo(c, "seed-check-org");
			await seedDemo(c, "seed-check-org");
			expect(await count(c, "orders", "seed-check-org")).toBe(168);
			expect(await count(c, "order_items", "seed-check-org")).toBe(298);
			const flat = await c.query("select count(*)::int as n from staging.flat_sales where org_id = 'seed-check-org'");
			expect(flat.rows[0].n).toBe(317);
			expect(await count(c, "orders", "demo-company")).toBe(168);
		});
	});

	it("refuses to seed the demo company into itself", async () => {
		await withDb(async (c) => {
			await expect(seedDemo(c, "demo-company")).rejects.toThrow(/other than demo-company/);
		});
	});
});
