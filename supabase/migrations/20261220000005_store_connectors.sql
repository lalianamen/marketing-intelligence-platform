-- Stores and marketplaces (products pack): Shopify (own Dev Dashboard app), WooCommerce (read-only
-- key from the shop's Approve page), Amazon Seller Central (SP-API, own private-developer app),
-- Walmart Marketplace (Client ID/Secret) and the retailer marketplaces on Mirakl (Home Depot
-- suppliers, Lowe's, Best Buy, Macy's…). Orders and products only; no buyer details.
-- The code needs nothing else in the database.
insert into public.connector_providers (id, display_name, category, availability, supports_oauth, supports_simulation, default_lookback_days, finalization_days, description, relevant_for)
values
  ('shopify', 'Shopify', 'commerce', 'available', false, false, 7, 3,
   'Orders, net sales, refunds and products per day through the Shopify Admin API, with the store''s own app (Client ID and secret).', '{ecommerce}'),
  ('woocommerce', 'WooCommerce', 'commerce', 'available', false, false, 7, 3,
   'Paid orders, net sales, refunds and products per day through the WooCommerce REST API (read-only key).', '{ecommerce}'),
  ('amazon_seller', 'Amazon Seller Central', 'commerce', 'available', false, false, 7, 3,
   'Amazon orders and products per day through the Selling Partner API (order report), with the seller''s own app.', '{ecommerce}'),
  ('walmart_seller', 'Walmart Marketplace', 'commerce', 'available', false, false, 7, 3,
   'Walmart.com marketplace orders and products per day through the Walmart Marketplace API.', '{ecommerce}'),
  ('mirakl', 'Marketplaces on Mirakl (Home Depot, Lowe''s, Best Buy…)', 'commerce', 'available', false, false, 7, 3,
   'Orders and products per day from retailer marketplaces that run on Mirakl, with the seller portal''s API key.', '{ecommerce}')
on conflict (id) do update set display_name = excluded.display_name, category = excluded.category, availability = excluded.availability,
  supports_oauth = excluded.supports_oauth, supports_simulation = excluded.supports_simulation,
  default_lookback_days = excluded.default_lookback_days, finalization_days = excluded.finalization_days,
  description = excluded.description, relevant_for = excluded.relevant_for;
