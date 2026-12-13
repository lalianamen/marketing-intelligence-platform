-- AI settings, kept on the platform (not in any AI provider's account), so they stay the
-- person's own whichever AI they connect: Claude now, ChatGPT / Gemini later.
--   user_ai_settings   : tools the person turns on (web search, reading web pages, running code)
--                        and their own standing instructions for the AI.
--   user_ai_connectors : the person's own connectors (remote MCP servers) by address, with an
--                        optional access token, encrypted (AES-256-GCM, TOKEN_ENCRYPTION_KEY).
--   company_ai_policy  : whether a company lets its data go to people's own connectors.
--                        Off by default; only someone who can manage the company turns it on.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.user_ai_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  instructions text not null default '' check (char_length(instructions) <= 8000),
  web_search boolean not null default false,
  web_fetch boolean not null default false,
  code_execution boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.user_ai_connectors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9-]{1,40}$'),
  url text not null check (url ~ '^https://' and char_length(url) <= 500),
  ciphertext text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);
create index user_ai_connectors_user on public.user_ai_connectors (user_id);

create table public.company_ai_policy (
  company_id uuid primary key references public.companies (id) on delete cascade,
  connectors_allowed boolean not null default false,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.user_ai_settings enable row level security;
alter table public.user_ai_connectors enable row level security;
alter table public.company_ai_policy enable row level security;
revoke all on public.user_ai_settings, public.user_ai_connectors, public.company_ai_policy from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.user_ai_settings, public.user_ai_connectors, public.company_ai_policy to mip_app;
  end if;
end $$;
