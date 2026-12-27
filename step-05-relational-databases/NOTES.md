# Step 05 notes: normalizing the sales sheet

Live `/mcp`: https://learn-mcp-step-05.hamzaunique001.workers.dev/mcp

## Start: one flat table

`staging.flat_sales` (migration `0001`) holds 317 order lines. Each line repeats the customer's name, email and city and the product's name, category and unit price. Three problems follow from that:

- **Update anomaly.** Ayesha Khan's city is Lahore on 14 of her 48 rows and Karachi on 34, because she moved in July and the old rows were never changed. Changing one row leaves the others contradicting it.
- **Insert anomaly.** A product with no sale can't be recorded, because every row needs an order number (`order_no` is not null).
- **Delete anomaly.** Deleting every sale of the Camping stove (24 rows) also deletes its category and price, since those were stored only on its sale rows.

## First normal form: one value per cell

**Rule.** Each cell holds one value. No repeating groups.

**What breaks.** `product_name` holds two products in three rows: line 4 (`Desk lamp; Cast-iron skillet`), line 18 (`Camping stove; Notebook A5`) and line 41 (`Camping stove; Pour-over kettle`).

**Fix.** Migration `0002` creates `staging.sales_1nf`: one row per product, so 320 rows. Each product's category and price come from the catalog, not from the cell.

**Guess to note.** The spreadsheet never said how many of each product a cell held, so each split row keeps the line's quantity.

## Second normal form: no partial dependencies

**Rule.** Every non-key column depends on the whole key. A sale line is identified by (`order_no`, `product_name`).

**What breaks.**
- `order_date`, `customer_name`, `customer_email` and `customer_city` depend on `order_no` alone.
- `category` and `unit_price_pkr` depend on `product_name` alone.
- `quantity` depends on the whole key.

**Fix.** Migration `0003` creates three tables:
- `staging.orders_2nf`: 168 orders, keyed by `order_no`.
- `staging.products_2nf`: 10 products, keyed by `product_name`.
- `staging.order_lines_2nf`: 298 lines, keyed by (`order_no`, `product_name`). If one order lists the same product twice, the quantities are added together, so 22 extra rows fold into 21 repeated pairs (320 down to 298).

## Third normal form: no transitive dependencies

**Rule.** No non-key column depends on another non-key column.

**What breaks.** In `orders_2nf`, `customer_city` depends on `customer_email`, not on the order. The city describes the customer, so it belongs with the customer.

**Fix.** Migration `0004` creates `customers` with one row per email. Each customer's city comes from their most recent order, which settles the Lahore/Karachi conflict: Ayesha ends up in Karachi.

Categories also become their own table, `categories`, so each category name is spelled once. This is a consistency fix more than a strict third-normal-form fix.

## The copy we keep on purpose

`order_items.unit_price_pkr` copies the price at the time of sale. A later price change in `products` must not change the total of a past order. The column breaks third normal form on purpose, and that's the reason.

## Final tables, keys and constraints

`order_items` uses (`org_id`, `order_id`, `product_id`), not (`org_id`, `order_id`). An order can hold several products, so the key must include the product. A single order can list each product only once, which 2NF already enforced.

Every table has `org_id`. Every primary key and foreign key includes it, so a row can't point at another company's row.

| Table | Primary key | Unique | Foreign keys | Checks |
|---|---|---|---|---|
| `categories` | (`org_id`, `category_id`) | (`org_id`, `name`) | none | name not empty |
| `customers` | (`org_id`, `customer_id`) | (`org_id`, `email`) | none | email has `@`, city not empty |
| `products` | (`org_id`, `product_id`) | (`org_id`, `name`) | (`org_id`, `category_id`) → categories | price > 0 |
| `orders` | (`org_id`, `order_id`) | (`org_id`, `order_no`) | (`org_id`, `customer_id`) → customers | not null throughout |
| `order_items` | (`org_id`, `order_id`, `product_id`) | none | (`org_id`, `order_id`) → orders; (`org_id`, `product_id`) → products | quantity > 0, price > 0 |

The demo company's result: 4 categories, 8 customers, 10 products, 168 orders, 298 order items.

## Entity diagram

```mermaid
erDiagram
    CATEGORIES ||--o{ PRODUCTS : groups
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : "sold as"
    CATEGORIES {
        text org_id PK
        int category_id PK
        text name UK
    }
    CUSTOMERS {
        text org_id PK
        int customer_id PK
        text name
        text email UK
        text city
    }
    PRODUCTS {
        text org_id PK
        int product_id PK
        text name UK
        int category_id FK
        int unit_price_pkr
    }
    ORDERS {
        text org_id PK
        int order_id PK
        int order_no UK
        date order_date
        int customer_id FK
    }
    ORDER_ITEMS {
        text org_id PK
        int order_id PK
        int product_id PK
        int quantity
        int unit_price_pkr
    }
```

## Your own company

Sign in, then run `npm run db:seed -- <your company id>` in the step folder. The demo rows are copied into your company. Running it again copies nothing new.
