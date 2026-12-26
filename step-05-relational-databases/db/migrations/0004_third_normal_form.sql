-- Third normal form: no non-key fact depends on another non-key column.
-- The customer's city depends on the customer, not on the order, so it moves to customers.
-- Each category is a fact of its own, so it gets its own table.
-- Copies kept on purpose: order_items.unit_price_pkr is the price at the time of sale,
-- so a later price change in products does not rewrite past orders.
-- Every table carries org_id, and every key and foreign key includes it.

create table categories (
	org_id text not null,
	category_id integer generated always as identity,
	name text not null check (length(trim(name)) > 0),
	primary key (org_id, category_id),
	unique (org_id, name)
);

create table customers (
	org_id text not null,
	customer_id integer generated always as identity,
	name text not null check (length(trim(name)) > 0),
	email text not null check (email like '%@%'),
	city text not null check (length(trim(city)) > 0),
	primary key (org_id, customer_id),
	unique (org_id, email)
);

create table products (
	org_id text not null,
	product_id integer generated always as identity,
	name text not null check (length(trim(name)) > 0),
	category_id integer not null,
	unit_price_pkr integer not null check (unit_price_pkr > 0),
	primary key (org_id, product_id),
	unique (org_id, name),
	foreign key (org_id, category_id) references categories (org_id, category_id)
);

create table orders (
	org_id text not null,
	order_id integer generated always as identity,
	order_no integer not null,
	order_date date not null,
	customer_id integer not null,
	primary key (org_id, order_id),
	unique (org_id, order_no),
	foreign key (org_id, customer_id) references customers (org_id, customer_id)
);

create table order_items (
	org_id text not null,
	order_id integer not null,
	product_id integer not null,
	quantity integer not null check (quantity > 0),
	unit_price_pkr integer not null check (unit_price_pkr > 0),
	primary key (org_id, order_id, product_id),
	foreign key (org_id, order_id) references orders (org_id, order_id),
	foreign key (org_id, product_id) references products (org_id, product_id)
);

-- Load the demo company. A customer's city comes from their most recent order,
-- which settles the Lahore/Karachi conflict in the flat sheet.
insert into categories (org_id, name)
select distinct org_id, category from staging.products_2nf;

insert into customers (org_id, name, email, city)
select distinct on (customer_email) org_id, customer_name, customer_email, customer_city
from staging.orders_2nf
order by customer_email, order_date desc;

insert into products (org_id, name, category_id, unit_price_pkr)
select p.org_id, p.product_name, c.category_id, p.unit_price_pkr
from staging.products_2nf p
join categories c on c.org_id = p.org_id and c.name = p.category;

insert into orders (org_id, order_no, order_date, customer_id)
select o.org_id, o.order_no, o.order_date, c.customer_id
from staging.orders_2nf o
join customers c on c.org_id = o.org_id and c.email = o.customer_email;

insert into order_items (org_id, order_id, product_id, quantity, unit_price_pkr)
select l.org_id, o.order_id, p.product_id, l.quantity, p.unit_price_pkr
from staging.order_lines_2nf l
join orders o on o.org_id = l.org_id and o.order_no = l.order_no
join products p on p.org_id = l.org_id and p.name = l.product_name;
