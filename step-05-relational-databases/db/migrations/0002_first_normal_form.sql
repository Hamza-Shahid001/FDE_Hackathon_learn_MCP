-- First normal form: one value per cell, no repeating groups.
-- Some flat rows hold two products in one cell ("Pour-over kettle; Two-slice toaster").
-- Split each cell into one row per product. The spreadsheet never recorded how many of
-- each product a line held, so each split row keeps the line's quantity. This is a guess,
-- and NOTES.md should say so.
create table staging.sales_1nf as
with catalog as (
	select distinct on (product_name) product_name, category, unit_price_pkr
	from staging.flat_sales
	where product_name not like '%; %'
	order by product_name, line_id
)
select
	f.line_id,
	f.org_id,
	f.order_no,
	f.order_date,
	f.customer_name,
	f.customer_email,
	f.customer_city,
	split.product_name,
	c.category,
	c.unit_price_pkr,
	f.quantity
from staging.flat_sales f
cross join lateral unnest(string_to_array(f.product_name, '; ')) as split(product_name)
join catalog c on c.product_name = split.product_name;

alter table staging.sales_1nf add primary key (line_id, product_name);
