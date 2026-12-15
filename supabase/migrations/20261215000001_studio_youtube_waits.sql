-- "Create a YouTube channel, then it connects by itself": when someone signs in with Google but the
-- account has no channel yet, the sign-in is kept here for an hour (encrypted, AAD = row id) while they
-- create the channel in another window. The page checks every few seconds and connects the new channel.
-- Server only (RLS on, no policies).

create table public.studio_youtube_waits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  ciphertext text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour'
);
create index studio_youtube_waits_expires on public.studio_youtube_waits (expires_at);

alter table public.studio_youtube_waits enable row level security;
revoke all on public.studio_youtube_waits from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.studio_youtube_waits to mip_app;
  end if;
end $$;
