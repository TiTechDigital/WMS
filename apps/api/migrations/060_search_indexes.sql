-- Prefix search on orders (number, customer) used the date-ordered index and threw away every row that did not match:
-- with 200,000 orders that was 74 ms per search. These indexes let the database go straight to the matches.
CREATE INDEX IF NOT EXISTS orders_number_prefix_idx ON orders(tenant_id, lower(number) text_pattern_ops);
CREATE INDEX IF NOT EXISTS orders_customer_prefix_idx ON orders(tenant_id, lower(customer) text_pattern_ops);
