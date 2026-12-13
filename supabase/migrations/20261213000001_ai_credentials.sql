-- AI assistant: each person connects their OWN AI account key (Claude first; other providers later).
-- The key belongs to the person, not to a company: it is used only for that person's questions,
-- and only about companies they can already open. Encrypted (AES-256-GCM, TOKEN_ENCRYPTION_KEY);
-- key_hint keeps the last 4 characters so the page can say which key is connected.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.user_ai_credentials (
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('anthropic')),
  ciphertext text not null,
  key_hint text not null check (char_length(key_hint) <= 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);

alter table public.user_ai_credentials enable row level security;
revoke all on public.user_ai_credentials from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.user_ai_credentials to mip_app;
  end if;
end $$;
