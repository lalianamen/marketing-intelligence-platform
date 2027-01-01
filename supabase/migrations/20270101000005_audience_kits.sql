-- "Who do you want to reach?" (/app/audience): the last prepared set of ads of a company, so it is
-- still there after choosing a file in the library or coming back tomorrow.
--
--   form      : what the person chose: kind of customers, places, what to offer.
--   kit       : what was prepared: search words and texts, the Facebook/Instagram ad, the Telegram text.
--   campaigns : the ads made from this page (ids in studio_campaigns), shown there to switch on.
-- One row per company; preparing again replaces form and kit, the made ads stay.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.audience_kits (
  company_id uuid primary key,
  workspace_id uuid not null,
  form jsonb not null check (jsonb_typeof(form) = 'object' and pg_column_size(form) <= 16384),
  kit jsonb not null check (jsonb_typeof(kit) = 'object' and pg_column_size(kit) <= 65536),
  campaigns uuid[] not null default '{}',
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);

alter table public.audience_kits enable row level security;
revoke all on public.audience_kits from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.audience_kits to mip_app;
  end if;
end $$;
