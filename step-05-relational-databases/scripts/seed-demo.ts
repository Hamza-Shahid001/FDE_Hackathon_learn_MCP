// Copies the demo company (org_id 'demo-company') into another company, so a signed-in account sees
// sample data, including the flat sheet the comparison reads. Rows already copied are skipped,
// so running it twice changes nothing.
// Run from the step folder: npm run db:seed -- <orgId>
import { fileURLToPath } from "node:url";
import pg from "pg";

export async function seedDemo(client: pg.ClientBase, orgId: string) {
	if (!orgId.trim() || orgId === "demo-company") throw new Error("pass a company id other than demo-company");
	await client.query("begin");
	try {
		await client.query(
			`insert into categories (org_id, name)
			 select $1, name from categories where org_id = 'demo-company'
			 on conflict do nothing`,
			[orgId],
		);
		await client.query(
			`insert into customers (org_id, name, email, city)
			 select $1, name, email, city from customers where org_id = 'demo-company'
			 on conflict do nothing`,
			[orgId],
		);
		await client.query(
			`insert into products (org_id, name, category_id, unit_price_pkr)
			 select $1, p.name, c.category_id, p.unit_price_pkr
			 from products p
			 join categories dc on dc.org_id = p.org_id and dc.category_id = p.category_id
			 join categories c on c.org_id = $1 and c.name = dc.name
			 where p.org_id = 'demo-company'
			 on conflict do nothing`,
			[orgId],
		);
		await client.query(
			`insert into orders (org_id, order_no, order_date, customer_id)
			 select $1, o.order_no, o.order_date, c.customer_id
			 from orders o
			 join customers dc on dc.org_id = o.org_id and dc.customer_id = o.customer_id
			 join customers c on c.org_id = $1 and c.email = dc.email
			 where o.org_id = 'demo-company'
			 on conflict do nothing`,
			[orgId],
		);
		await client.query(
			`insert into order_items (org_id, order_id, product_id, quantity, unit_price_pkr)
			 select $1, o.order_id, p.product_id, i.quantity, i.unit_price_pkr
			 from order_items i
			 join orders dord on dord.org_id = i.org_id and dord.order_id = i.order_id
			 join orders o on o.org_id = $1 and o.order_no = dord.order_no
			 join products dp on dp.org_id = i.org_id and dp.product_id = i.product_id
			 join products p on p.org_id = $1 and p.name = dp.name
			 where i.org_id = 'demo-company'
			 on conflict do nothing`,
			[orgId],
		);
		// The flat sheet has no key to skip duplicates on, so copy it only into a company that has none yet.
		await client.query(
			`insert into staging.flat_sales (org_id, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price_pkr, quantity)
			 select $1, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price_pkr, quantity
			 from staging.flat_sales
			 where org_id = 'demo-company'
			   and not exists (select 1 from staging.flat_sales where org_id = $1)`,
			[orgId],
		);
		await client.query("commit");
	} catch (err) {
		await client.query("rollback");
		throw err;
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const url = process.env.DATABASE_URL;
	if (!url) throw new Error("DATABASE_URL is not set. Put it in .dev.vars and run again.");
	const client = new pg.Client({ connectionString: url });
	client.on("error", (err) => console.error("postgres connection error", err.message));
	await client.connect();
	try {
		await seedDemo(client, process.argv[2] ?? "");
		console.log(`seeded demo data into ${process.argv[2]}`);
	} finally {
		await client.end();
	}
}
