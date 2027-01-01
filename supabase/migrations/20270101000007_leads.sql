-- Requests and calls in one list ("Leads"): people who called, filled in a form or wrote.
--
--   leads         : one row per call or request. Holds the person's name, phone and words, so it is
--                   server only (RLS on, no policies) and has its own tab in Access.
--                   deleted = erased on request: the row stays without personal data, so the next
--                   load does not bring the person back.
--   lead_settings : one per company. form_token opens the public form /f/<token>; alerts = e-mail
--                   the workspace owners about a new request (written in `lang`).
--   lead_sources  : when each connected source (CallRail, Google Local Services, Facebook Page) was
--                   last read and when to read it next.

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  company_id uuid not null,
  source text not null check (source in ('form', 'manual', 'callrail', 'google_lsa', 'meta_form')),
  external_id text not null check (char_length(external_id) between 1 and 200),
  kind text not null check (kind in ('call', 'form', 'message', 'booking')),
  -- Where the person came from, in words: "Google Ads", "Instagram", a campaign name.
  channel text check (char_length(channel) <= 160),
  name text check (char_length(name) <= 200),
  phone text check (char_length(phone) <= 40),
  -- The same number in one spelling: one person who calls three times is one person.
  phone_key text check (char_length(phone_key) <= 20),
  email text check (char_length(email) <= 200),
  message text check (char_length(message) <= 4000),
  city text check (char_length(city) <= 120),
  missed boolean not null default false,
  seconds integer check (seconds >= 0),
  received_at timestamptz not null,
  status text not null default 'new' check (status in ('new', 'talking', 'booked', 'won', 'lost', 'deleted')),
  amount numeric(12, 2) check (amount >= 0),
  note text check (char_length(note) <= 1000),
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, source, external_id),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on update cascade on delete cascade
);
create index leads_company on public.leads (company_id, received_at desc);
create index leads_phone on public.leads (company_id, phone_key) where phone_key is not null;
create index leads_to_alert on public.leads (received_at) where alerted_at is null and status = 'new';

create table public.lead_settings (
  company_id uuid primary key,
  workspace_id uuid not null,
  form_token text not null unique check (form_token ~ '^[a-z0-9]{12,40}$'),
  form_on boolean not null default true,
  alerts boolean not null default true,
  lang text not null default 'en' check (char_length(lang) <= 8),
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on update cascade on delete cascade
);

create table public.lead_sources (
  company_id uuid not null references public.companies (id) on delete cascade,
  source text not null,
  -- company_connections.id (CallRail, Google Ads) or studio_accounts.id (Facebook Page).
  ref uuid not null,
  last_at timestamptz,
  next_at timestamptz not null default now(),
  error text check (char_length(error) <= 500),
  primary key (company_id, source, ref)
);

alter table public.leads enable row level security;
alter table public.lead_settings enable row level security;
alter table public.lead_sources enable row level security;
revoke all on public.leads, public.lead_settings, public.lead_sources from anon, authenticated;

-- Every connected place that can give requests. Local Services exist only for local businesses.
create or replace function private.lead_source_list()
returns table (source text, ref uuid, company_id uuid, workspace_id uuid, account_id text, account_name text, last_at timestamptz, next_at timestamptz, error text)
language sql stable security definer set search_path = ''
as $$
  select x.source, x.ref, x.company_id, x.workspace_id, x.account_id, x.account_name, s.last_at, coalesce(s.next_at, '-infinity'::timestamptz), s.error
    from (
      select case c.provider_id when 'callrail' then 'callrail' else 'google_lsa' end as source, c.id as ref, c.company_id, c.workspace_id,
             c.external_account_id as account_id, c.external_account_name as account_name
        from public.company_connections c join public.companies co on co.id = c.company_id
       where co.status = 'active' and c.mode = 'live' and c.status in ('connected', 'error')
         and (c.provider_id = 'callrail' or (c.provider_id = 'google_ads' and co.business_type in ('local_service', 'retail_store')))
      union all
      select 'meta_form', a.id, a.company_id, a.workspace_id, a.external_id, a.name
        from public.studio_accounts a join public.companies co on co.id = a.company_id
       where co.status = 'active' and a.platform = 'facebook_page' and a.status = 'connected' and a.details ->> 'leads' = 'true'
    ) x
    left join public.lead_sources s on s.company_id = x.company_id and s.source = x.source and s.ref = x.ref;
$$;
revoke all on function private.lead_source_list() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.leads, public.lead_settings, public.lead_sources to mip_app;
    grant execute on function private.lead_source_list() to mip_app;
  end if;
end $$;

-- The new tab in the lists of an invited person. People invited with a list do not get it by
-- themselves: it shows customers' phone numbers.
alter table public.company_members drop constraint if exists company_members_tabs_check;
alter table public.company_members add constraint company_members_tabs_check
  check (tabs is null or (cardinality(tabs) <= 20 and tabs <@ array['dashboard','analytics','funnel','leads','assistant','studio','connections','settings']::text[]));
alter table public.company_invitations drop constraint if exists company_invitations_tabs_check;
alter table public.company_invitations add constraint company_invitations_tabs_check
  check (tabs is null or (cardinality(tabs) <= 20 and tabs <@ array['dashboard','analytics','funnel','leads','assistant','studio','connections','settings']::text[]));

-- Ads with a request form inside Facebook and Instagram.
alter table public.studio_campaigns drop constraint if exists studio_campaigns_goal_check;
alter table public.studio_campaigns add constraint studio_campaigns_goal_check
  check (goal in ('traffic', 'awareness', 'calls', 'video_views', 'engagement', 'conversions', 'messages', 'leads'));

-- Every minute: is a source due, or a new request not e-mailed yet? Only then the app is called.
create or replace function private.wake_leads()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_url text;
begin
  select app_url into v_url from private.scheduler_config where id = 1;
  if v_url is null then
    return 0;
  end if;
  if not exists (select 1 from private.lead_source_list() l where l.next_at <= now())
     and not exists (
       select 1 from public.leads l left join public.lead_settings s on s.company_id = l.company_id
        where l.alerted_at is null and l.status = 'new' and l.received_at > now() - interval '1 day' and coalesce(s.alerts, true)) then
    return 0;
  end if;
  perform net.http_get(
    url := v_url || '/api/leads/run',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mip_scheduler_token')),
    timeout_milliseconds := 60000
  );
  return 1;
end;
$$;
revoke all on function private.wake_leads() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from private.scheduler_config where id = 1) then
    perform cron.schedule('mip-leads', '* * * * *', 'select private.wake_leads()');
  end if;
end $$;
