-- Analytics builder: boards ("sets") of blocks, shared by a company's team.
-- Standard boards are created from templates on first use (template_key says which one);
-- they can be edited, deleted and restored. Blocks are JSON, cleaned by the app on every read.
-- Server only (RLS on, no policies): read and written by the app's server role after an access check.

create table public.analytics_boards (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  company_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  position integer not null default 0,
  template_key text check (template_key is null or template_key ~ '^[a-z_]{1,40}$'),
  blocks jsonb not null default '[]' check (jsonb_typeof(blocks) = 'array'),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);
create index analytics_boards_company_idx on public.analytics_boards (company_id, position);

-- When the standard boards were first created for a company (so deleting them all does not
-- bring them back by itself; "Restore standard boards" does).
create table public.analytics_board_seeds (
  company_id uuid primary key references public.companies (id) on delete cascade,
  seeded_at timestamptz not null default now()
);

alter table public.analytics_boards enable row level security;
alter table public.analytics_board_seeds enable row level security;
revoke all on public.analytics_boards, public.analytics_board_seeds from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.analytics_boards, public.analytics_board_seeds to mip_app;
  end if;
end $$;
