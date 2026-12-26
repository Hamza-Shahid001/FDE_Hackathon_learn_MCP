-- Second normal form: every non-key fact depends on the whole key.
-- A sales line is keyed by (order_no, product_name). Facts that depend on only part of
-- that key move out: order date and customer depend on order_no alone, and category and
-- price depend on product_name alone.
create table staging.orders_2nf as
select distinct on (order_no) org_id, order_no, order_date, customer_name, customer_email, customer_city
from staging.sales_1nf
order by order_no, line_id;
alter table staging.orders_2nf add primary key (order_no);

create table staging.products_2nf as
select distinct on (product_name) org_id, product_name, category, unit_price_pkr
from staging.sales_1nf
order by product_name, line_id;
alter table staging.products_2nf add primary key (product_name);

-- What is left depends on the whole key. If one order lists the same product twice,
-- its quantities are added together so the key stays unique.
create table staging.order_lines_2nf as
select org_id, order_no, product_name, sum(quantity)::integer as quantity
from staging.sales_1nf
group by org_id, order_no, product_name;
alter table staging.order_lines_2nf add primary key (order_no, product_name);
