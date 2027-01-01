-- "Make an ad with AI" in the Media library: the person checks the ad and presses Publish with the
-- daily amount confirmed. The ad is still built switched off; when it is built, the platform switches
-- it on by itself. Every other way of making an ad leaves this false.
alter table public.studio_campaigns
  add column if not exists publish_when_ready boolean not null default false;
