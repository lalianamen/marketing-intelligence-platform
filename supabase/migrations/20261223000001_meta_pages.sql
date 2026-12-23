-- Facebook Page and Instagram (organic numbers) as data connectors, next to Meta Ads and with the
-- same "Connect with Facebook" sign-in. The code needs nothing else in the database.
insert into public.connector_providers (id, display_name, category, availability, supports_oauth, supports_simulation, default_lookback_days, finalization_days, description, relevant_for)
values
  ('facebook_page', 'Facebook Page', 'analytics', 'available', true, false, 3, 3,
   'Your Facebook Page per day: views, people reached, Page visits, interactions, video views, contact clicks and followers (Meta Page Insights, Connect with Facebook).',
   '{local_service,retail_store,b2b_leads,digital_products,ecommerce,other}'),
  ('instagram', 'Instagram', 'analytics', 'available', true, false, 3, 3,
   'Your Instagram business account per day: views, people reached, interactions, contact taps and followers (Instagram insights, Connect with Facebook).',
   '{local_service,retail_store,b2b_leads,digital_products,ecommerce,other}')
on conflict (id) do update
set display_name = excluded.display_name, category = excluded.category, availability = excluded.availability,
    supports_oauth = excluded.supports_oauth, default_lookback_days = excluded.default_lookback_days,
    finalization_days = excluded.finalization_days, description = excluded.description, relevant_for = excluded.relevant_for;
