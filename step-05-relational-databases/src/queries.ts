// Fixed, reviewed SQL. Tools run these queries and never run SQL the model writes.
// Every business query takes the company id as $1, so a tool can only read its own company.
// Money is in PKR. Sums are cast to bigint, which the tool layer turns into plain numbers.
// Each question has two versions with the same output columns: `sql` reads the normalized
// tables, and `flat` reads the flat spreadsheet, so compare_designs can put them side by side.

export const QUESTIONS = {
	monthly_revenue: {
		title: "Revenue by month",
		sql: `select to_char(o.order_date, 'YYYY-MM') as month, sum(i.quantity * i.unit_price_pkr)::bigint as revenue_pkr
			from orders o join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
			where o.org_id = $1 group by 1 order by 1`,
		flat: `select to_char(order_date, 'YYYY-MM') as month, sum(quantity * unit_price_pkr)::bigint as revenue_pkr
			from staging.flat_sales where org_id = $1 group by 1 order by 1`,
	},
	top_products: {
		title: "Top products by revenue",
		sql: `select p.name as product, sum(i.quantity * i.unit_price_pkr)::bigint as revenue_pkr
			from order_items i join products p on p.org_id = i.org_id and p.product_id = i.product_id
			where i.org_id = $1 group by p.name order by revenue_pkr desc, p.name limit 5`,
		flat: `select product_name as product, sum(quantity * unit_price_pkr)::bigint as revenue_pkr
			from staging.flat_sales where org_id = $1 group by product_name order by revenue_pkr desc, product_name limit 5`,
	},
	best_customers: {
		title: "Best customers by spend",
		sql: `select c.name as customer, c.city, sum(i.quantity * i.unit_price_pkr)::bigint as spent_pkr
			from customers c
			join orders o on o.org_id = c.org_id and o.customer_id = c.customer_id
			join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
			where c.org_id = $1 group by c.customer_id, c.name, c.city
			order by spent_pkr desc, c.name limit 5`,
		flat: `select customer_name as customer, customer_city as city, sum(quantity * unit_price_pkr)::bigint as spent_pkr
			from staging.flat_sales where org_id = $1 group by customer_email, customer_name, customer_city
			order by spent_pkr desc, customer_name limit 5`,
	},
	revenue_by_category: {
		title: "Revenue by category",
		sql: `select cat.name as category, sum(i.quantity * i.unit_price_pkr)::bigint as revenue_pkr
			from order_items i
			join products p on p.org_id = i.org_id and p.product_id = i.product_id
			join categories cat on cat.org_id = p.org_id and cat.category_id = p.category_id
			where i.org_id = $1 group by cat.name order by revenue_pkr desc, cat.name`,
		flat: `select category, sum(quantity * unit_price_pkr)::bigint as revenue_pkr
			from staging.flat_sales where org_id = $1 group by category order by revenue_pkr desc, category`,
	},
	orders_by_month: {
		title: "Orders by month",
		sql: `select to_char(order_date, 'YYYY-MM') as month, count(*)::bigint as orders
			from orders where org_id = $1 group by 1 order by 1`,
		flat: `select to_char(order_date, 'YYYY-MM') as month, count(distinct order_no)::bigint as orders
			from staging.flat_sales where org_id = $1 group by 1 order by 1`,
	},
	average_order_value: {
		title: "Average order value",
		sql: `select round(avg(t.total))::bigint as average_order_pkr
			from (select sum(quantity * unit_price_pkr) as total from order_items
				where org_id = $1 group by order_id) t`,
		flat: `select round(avg(t.total))::bigint as average_order_pkr
			from (select sum(quantity * unit_price_pkr) as total from staging.flat_sales
				where org_id = $1 group by order_no) t`,
	},
	repeat_customers: {
		title: "Customers with more than one order",
		sql: `select count(*)::bigint as repeat_customers from (
				select customer_id from orders where org_id = $1
				group by customer_id having count(*) > 1) r`,
		flat: `select count(*)::bigint as repeat_customers from (
				select customer_email from staging.flat_sales where org_id = $1
				group by customer_email having count(distinct order_no) > 1) r`,
	},
	units_sold_by_product: {
		title: "Units sold by product",
		sql: `select p.name as product, sum(i.quantity)::bigint as units
			from order_items i join products p on p.org_id = i.org_id and p.product_id = i.product_id
			where i.org_id = $1 group by p.name order by units desc, p.name`,
		flat: `select product_name as product, sum(quantity)::bigint as units
			from staging.flat_sales where org_id = $1 group by product_name order by units desc, product_name`,
	},
	sales_by_city: {
		title: "Revenue by customer city",
		sql: `select c.city, sum(i.quantity * i.unit_price_pkr)::bigint as revenue_pkr
			from order_items i
			join orders o on o.org_id = i.org_id and o.order_id = i.order_id
			join customers c on c.org_id = o.org_id and c.customer_id = o.customer_id
			where i.org_id = $1 group by c.city order by revenue_pkr desc, c.city`,
		flat: `select customer_city as city, sum(quantity * unit_price_pkr)::bigint as revenue_pkr
			from staging.flat_sales where org_id = $1 group by customer_city order by revenue_pkr desc, customer_city`,
	},
	largest_orders: {
		title: "Largest orders",
		sql: `select o.order_no, o.order_date::text as order_date, sum(i.quantity * i.unit_price_pkr)::bigint as total_pkr
			from orders o join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
			where o.org_id = $1 group by o.order_id, o.order_no, o.order_date
			order by total_pkr desc, o.order_no limit 5`,
		flat: `select order_no, order_date::text as order_date, sum(quantity * unit_price_pkr)::bigint as total_pkr
			from staging.flat_sales where org_id = $1 group by order_no, order_date
			order by total_pkr desc, order_no limit 5`,
	},
} as const;

export type QuestionName = keyof typeof QUESTIONS;

// Schema facts for describe_schema. Not company data, so no company filter.
export const SCHEMA_COLUMNS_SQL = `select table_schema, table_name, column_name, data_type, is_nullable
	from information_schema.columns
	where table_schema in ('public', 'staging') and table_name <> 'schema_migrations'
	order by table_schema, table_name, ordinal_position`;

export const SCHEMA_CONSTRAINTS_SQL = `select n.nspname as table_schema, c.relname as table_name, con.conname as name,
		con.contype as kind, pg_get_constraintdef(con.oid) as definition
	from pg_constraint con
	join pg_class c on c.oid = con.conrelid
	join pg_namespace n on n.oid = c.relnamespace
	where n.nspname in ('public', 'staging') and con.contype in ('p', 'f', 'u') and c.relname <> 'schema_migrations'
	order by 1, 2, 3`;

// Anomalies the flat sheet has, counted the same way on each design.
export const COMPARISON = [
	{
		check: "Rows holding customer details",
		flat: "select count(*) from staging.flat_sales where org_id = $1",
		normalized: "select count(*) from customers where org_id = $1",
	},
	{
		check: "Customers stored more than once",
		flat: `select count(*) from (select customer_email from staging.flat_sales where org_id = $1
			group by customer_email having count(distinct customer_city) > 1) x`,
		normalized: `select count(*) from (select email from customers where org_id = $1
			group by email having count(*) > 1) x`,
	},
	{
		check: "Cells holding more than one product",
		flat: "select count(*) from staging.flat_sales where org_id = $1 and product_name like '%; %'",
		normalized: "select count(*) from products where org_id = $1 and name like '%; %'",
	},
	{
		check: "Rows holding a product's price",
		flat: "select count(*) from staging.flat_sales where org_id = $1",
		normalized: "select count(*) from products where org_id = $1",
	},
] as const;
