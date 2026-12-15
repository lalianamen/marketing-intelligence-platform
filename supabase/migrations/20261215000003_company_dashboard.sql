-- Customizable company dashboard + results entered by hand.
--
-- 1) The dashboard is a board like those of Analytics (same blocks, same engine), marked
--    kind = 'dashboard'; one per company, created from a template on first open.
-- 2) company_results: monthly leads / sales / revenue typed in by the agency, for businesses
--    whose sales live outside connected sources (e.g. a local service business without a CRM
--    connector). Read and written by the server only, after an access check.

alter table public.analytics_boards
  add column kind text not null default 'board' check (kind in ('board', 'dashboard'));
create unique index analytics_boards_one_dashboard on public.analytics_boards (company_id) where kind = 'dashboard';

create table public.company_results (
  company_id uuid not null,
  workspace_id uuid not null,
  month date not null check (extract(day from month) = 1),
  leads integer check (leads is null or leads between 0 and 100000000),
  sales integer check (sales is null or sales between 0 and 100000000),
  revenue numeric(16, 2) check (revenue is null or revenue between 0 and 100000000000),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (company_id, month),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);

alter table public.company_results enable row level security;
revoke all on public.company_results from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.company_results to mip_app;
  end if;
end $$;
