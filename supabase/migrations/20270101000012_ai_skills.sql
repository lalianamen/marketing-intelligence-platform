-- Skills: written know-how a person adds to their own assistant, used with whichever AI they
-- connect. Written by hand, or brought from a repository (GitHub, GitLab) by its address.
--   user_ai_skill_repos : repositories the person added, with an optional access token for a
--                         private one, encrypted (AES-256-GCM, TOKEN_ENCRYPTION_KEY).
--   user_ai_skills      : the skills themselves, text only. repo_id null = the person's own.
-- A repository is read only when the person presses the button: its authors cannot change what
-- the assistant does without that.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.user_ai_skill_repos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  host text not null check (host in ('github', 'gitlab')),
  repo text not null check (char_length(repo) between 3 and 200),
  ref text not null default '' check (char_length(ref) <= 200),
  path text not null default '' check (char_length(path) <= 400),
  ciphertext text,
  commit_sha text,
  -- Connectors the plugins in this repository describe: [{ name, url }]. Only shown, never used by themselves.
  connectors jsonb not null default '[]'::jsonb,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, host, repo, ref, path),
  unique (id, user_id)
);

create table public.user_ai_skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  repo_id uuid,
  repo_path text not null default '',
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1500),
  body text not null check (char_length(body) between 1 and 100000),
  -- Extra text files of the skill: [{ path, text }].
  files jsonb not null default '[]'::jsonb,
  -- The skill also has programs; they are not copied and never run here.
  has_programs boolean not null default false,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Together with the person, so a skill can never hang on someone else's repository.
  foreign key (repo_id, user_id) references public.user_ai_skill_repos (id, user_id) on delete cascade,
  unique (repo_id, repo_path)
);
create index user_ai_skills_user on public.user_ai_skills (user_id);
create unique index user_ai_skills_own_name on public.user_ai_skills (user_id, lower(name)) where repo_id is null;

alter table public.user_ai_skill_repos enable row level security;
alter table public.user_ai_skills enable row level security;
revoke all on public.user_ai_skill_repos, public.user_ai_skills from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.user_ai_skill_repos, public.user_ai_skills to mip_app;
  end if;
end $$;
