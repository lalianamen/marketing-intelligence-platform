-- Telegram section: the company's own channel (posted to by its own bot) and the list of groups and
-- channels where the person places the same ad by hand, each with its own tag in the link.
--
--   telegram_settings : one per company. The bot's token is encrypted (AES-256-GCM,
--                       TOKEN_ENCRYPTION_KEY, AAD = 'telegram-bot:' || company_id) and never shown.
--                       The bot only posts to the company's own channel.
--   telegram_places   : only the places the person chose (search results are not stored).
--                       own = the company's own channel; allowed = false: the admin was asked and
--                       has not said yes yet, so the ad does not go there.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.telegram_settings (
  company_id uuid primary key,
  workspace_id uuid not null,
  bot_username text check (char_length(bot_username) <= 64),
  token_ciphertext text,
  ad_text text not null default '' check (char_length(ad_text) <= 4096),
  ad_link text not null default '' check (char_length(ad_link) <= 500),
  ad_media_id uuid references public.studio_media (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);

create table public.telegram_places (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  workspace_id uuid not null,
  username text not null check (username ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$'),
  title text not null check (char_length(title) between 1 and 200),
  own boolean not null default false,
  kind text not null default 'unknown' check (kind in ('group', 'channel', 'unknown')),
  members integer check (members >= 0),
  -- What the place itself says about ads: { stance, prices, contacts, canWrite }.
  terms jsonb not null default '{}'::jsonb check (jsonb_typeof(terms) = 'object' and pg_column_size(terms) <= 8192),
  allowed boolean not null default true,
  -- The person's own words: "not more than once a week", "$20 a post".
  note text not null default '' check (char_length(note) <= 300),
  ticked boolean not null default true,
  posted_at timestamptz,
  post_url text check (char_length(post_url) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);
create unique index telegram_places_name on public.telegram_places (company_id, lower(username));
create unique index telegram_places_own on public.telegram_places (company_id) where own;

alter table public.telegram_settings enable row level security;
alter table public.telegram_places enable row level security;
revoke all on public.telegram_settings, public.telegram_places from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.telegram_settings, public.telegram_places to mip_app;
  end if;
end $$;
