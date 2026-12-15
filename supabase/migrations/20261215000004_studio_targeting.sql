-- Fine ad settings in "Place": more goals, any places, age, gender, languages, devices, placements,
-- and a budget for the whole period. The old area column stays (preset id or 'custom' + radius).
alter table public.studio_campaigns drop constraint if exists studio_campaigns_goal_check;
alter table public.studio_campaigns
  add constraint studio_campaigns_goal_check check (goal in ('traffic', 'awareness', 'calls', 'video_views', 'engagement'));

alter table public.studio_campaigns
  add column targeting jsonb not null default '{}'::jsonb
    check (jsonb_typeof(targeting) = 'object' and pg_column_size(targeting) <= 16384),
  add column budget_type text not null default 'daily' check (budget_type in ('daily', 'total'));

alter table public.studio_campaigns
  add constraint studio_campaigns_total_needs_end check (budget_type = 'daily' or end_at is not null);

-- Per-channel settings for one post (own text, privacy, playlist…) and each account's saved defaults
-- (post settings for pages/channels, ad settings for ad accounts) that prefill the Place form.
alter table public.studio_post_targets
  add column options jsonb not null default '{}'::jsonb
    check (jsonb_typeof(options) = 'object' and pg_column_size(options) <= 16384);

alter table public.studio_accounts
  add column defaults jsonb not null default '{}'::jsonb
    check (jsonb_typeof(defaults) = 'object' and pg_column_size(defaults) <= 16384);
