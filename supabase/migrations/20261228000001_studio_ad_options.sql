-- Meta ad settings in "Place": two more goals (results on the website through the Meta pixel, and
-- messages), and the settings only Meta has (interests, own audiences, button, price limit…).
alter table public.studio_campaigns drop constraint if exists studio_campaigns_goal_check;
alter table public.studio_campaigns
  add constraint studio_campaigns_goal_check
    check (goal in ('traffic', 'awareness', 'calls', 'video_views', 'engagement', 'conversions', 'messages'));

alter table public.studio_campaigns
  add column options jsonb not null default '{}'::jsonb
    check (jsonb_typeof(options) = 'object' and pg_column_size(options) <= 16384);
