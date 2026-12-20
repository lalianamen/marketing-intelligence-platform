-- Hand a company over to its business owner ("Transfer company").
--
-- The workspace owner/admin offers the company to an email address. The business owner signs up
-- (or signs in) with that VERIFIED email and accepts; the company with everything in it (data space,
-- connections, dashboard, settings, people with access, Studio, history) moves into the business
-- owner's own workspace. The previous owner then has no access, unless they asked to stay on as Editor.
-- Nothing is copied: the same company row changes workspace, so the data space and its numbers stay.
--
--   company_transfers : the offer and its outcome. Server only (RLS on, no policies); every change
--                       goes through the RPCs below, which check who is asking.
--
-- Moving a company = changing companies.workspace_id. Every child row carries (company_id, workspace_id)
-- with a composite foreign key; those keys now follow the company (ON UPDATE CASCADE), and the few
-- tables that keep workspace_id without a key are updated by the same function.

-- 1. Composite keys follow the company when it changes workspace.
do $$
declare
  r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
     where c.contype = 'f' and c.confrelid = 'public.companies'::regclass
       and cardinality(c.confkey) = 2 and c.confupdtype <> 'c'
  loop
    execute format('alter table %s drop constraint %I, add constraint %I %s on update cascade', r.tbl, r.conname, r.conname, r.def);
  end loop;
end $$;

-- 2. The offers.
create table public.company_transfers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  from_workspace_id uuid not null,
  from_user_id uuid references auth.users (id) on delete set null,
  to_email text not null check (to_email = lower(btrim(to_email)) and char_length(to_email) between 3 and 254 and to_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  -- The person who hands over stays on as Editor of the company (otherwise loses all access).
  keep_sender_access boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  to_workspace_id uuid,
  declined_at timestamptz,
  cancelled_at timestamptz,
  -- The new owner looked at "sources connected before the handover" and hid the note.
  hints_dismissed_at timestamptz
);
create unique index company_transfers_one_open on public.company_transfers (company_id)
  where accepted_at is null and declined_at is null and cancelled_at is null;
create index company_transfers_email_idx on public.company_transfers (to_email)
  where accepted_at is null and declined_at is null and cancelled_at is null;
alter table public.company_transfers enable row level security;
revoke all on public.company_transfers from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    -- The worker checks old dataset labels against earlier workspaces of a company.
    grant select on public.company_transfers to mip_app;
  end if;
end $$;

-- 3. Offer (owner/admin of the company's workspace).
create or replace function public.offer_company_transfer(p_company_id uuid, p_email text, p_keep_access boolean default false)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_company record;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select c.id, c.workspace_id, c.status into v_company from public.companies c where c.id = p_company_id for update;
  if v_company.id is null or not private.is_workspace_admin(v_company.workspace_id) then
    raise exception 'company not found' using errcode = '42501';
  end if;
  if v_company.status <> 'active' then
    raise exception 'company busy, try again in a minute' using errcode = '55006';
  end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users u where u.id = v_uid and lower(u.email) = v_email) then
    raise exception 'transfer to yourself' using errcode = '22023';
  end if;
  if exists (select 1 from public.workspace_members wm join auth.users u on u.id = wm.user_id
              where wm.workspace_id = v_company.workspace_id and lower(u.email) = v_email) then
    raise exception 'transfer within workspace' using errcode = '22023';
  end if;
  if not private.rate_limit_hit('company_transfer:' || v_uid::text, 20, 3600) then
    raise exception 'rate limit exceeded' using errcode = 'P0429';
  end if;

  update public.company_transfers set cancelled_at = now()
   where company_id = p_company_id and accepted_at is null and declined_at is null and cancelled_at is null;
  insert into public.company_transfers (company_id, from_workspace_id, from_user_id, to_email, keep_sender_access)
  values (p_company_id, v_company.workspace_id, v_uid, v_email, coalesce(p_keep_access, false))
  returning id into v_id;
  insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
  values (v_company.workspace_id, p_company_id, v_uid, 'company.transfer_offered', 'company_transfer', v_id::text,
          jsonb_build_object('keep_sender_access', coalesce(p_keep_access, false)));
  return v_id;
end;
$$;

-- The open offer of a company, for the people who may hand it over.
create or replace function public.company_transfer_offer(p_company_id uuid)
returns table (id uuid, to_email text, keep_sender_access boolean, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.to_email, t.keep_sender_access, t.expires_at
    from public.company_transfers t join public.companies c on c.id = t.company_id
   where t.company_id = p_company_id and t.from_workspace_id = c.workspace_id
     and private.is_workspace_admin(c.workspace_id)
     and t.accepted_at is null and t.declined_at is null and t.cancelled_at is null and t.expires_at > now();
$$;

create or replace function public.cancel_company_transfer(p_transfer_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  update public.company_transfers t set cancelled_at = now()
   where t.id = p_transfer_id and t.accepted_at is null and t.declined_at is null and t.cancelled_at is null
     and private.is_workspace_admin(t.from_workspace_id);
end;
$$;

-- 4. The business owner's side: offers for the signed-in user's VERIFIED email.
create or replace function public.my_company_transfers()
returns table (id uuid, company_name text, from_email text, keep_sender_access boolean, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select t.id, c.name, fu.email::text, t.keep_sender_access, t.expires_at
    from auth.users me
    join public.company_transfers t on t.to_email = lower(me.email)
    join public.companies c on c.id = t.company_id and c.workspace_id = t.from_workspace_id and c.status = 'active'
    left join auth.users fu on fu.id = t.from_user_id
   where me.id = auth.uid() and me.email_confirmed_at is not null
     and t.accepted_at is null and t.declined_at is null and t.cancelled_at is null and t.expires_at > now()
   order by t.created_at;
$$;

create or replace function public.decline_company_transfer(p_transfer_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  update public.company_transfers t set declined_at = now()
    from auth.users me
   where me.id = auth.uid() and me.email_confirmed_at is not null and t.to_email = lower(me.email)
     and t.id = p_transfer_id and t.accepted_at is null and t.declined_at is null and t.cancelled_at is null;
end;
$$;

-- Accept: the company moves into the caller's own workspace. Returns the company id.
create or replace function public.accept_company_transfer(p_transfer_id uuid)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_t record;
  v_company record;
  v_ws uuid;
  v_max integer;
  v_count integer;
  r record;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  select t.* into v_t from public.company_transfers t
   where t.id = p_transfer_id and t.to_email = v_email
     and t.accepted_at is null and t.declined_at is null and t.cancelled_at is null and t.expires_at > now()
   for update;
  if v_email is null or v_t.id is null then
    raise exception 'transfer not found' using errcode = '42501';
  end if;

  select c.id, c.workspace_id, c.status, c.name into v_company from public.companies c where c.id = v_t.company_id for update;
  if v_company.id is null or v_company.workspace_id <> v_t.from_workspace_id or v_company.status <> 'active' then
    raise exception 'transfer not found' using errcode = '42501';
  end if;
  -- Nothing may be half-way through: a running load or data-space job would write to the old workspace.
  if exists (select 1 from public.provisioning_jobs j where j.company_id = v_company.id and j.status = 'running')
     or exists (select 1 from public.sync_runs s where s.company_id = v_company.id and s.status = 'running') then
    raise exception 'company busy, try again in a minute' using errcode = '55006';
  end if;

  -- The business owner's own workspace (created on their first visit).
  select w.id, w.max_companies into v_ws, v_max from public.workspaces w where w.created_by = v_uid for update;
  if v_ws is null then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_ws = v_company.workspace_id then
    raise exception 'transfer within workspace' using errcode = '22023';
  end if;
  select count(*) into v_count from public.companies c where c.workspace_id = v_ws and c.status = 'active';
  if v_count >= v_max then
    raise exception 'company limit reached' using errcode = 'P0402';
  end if;

  -- Move. Keyed tables follow by ON UPDATE CASCADE; the rest are updated here.
  update public.companies set workspace_id = v_ws, created_by = v_uid, updated_at = now() where id = v_company.id;
  for r in
    select a.table_schema, a.table_name
      from information_schema.columns a
      join information_schema.columns b on b.table_schema = a.table_schema and b.table_name = a.table_name and b.column_name = 'company_id'
      join information_schema.tables t on t.table_schema = a.table_schema and t.table_name = a.table_name and t.table_type = 'BASE TABLE'
     where a.table_schema in ('public', 'private') and a.column_name = 'workspace_id' and a.table_name <> 'companies'
  loop
    execute format('update %I.%I set workspace_id = $1 where company_id = $2 and workspace_id is distinct from $1', r.table_schema, r.table_name)
      using v_ws, v_company.id;
  end loop;

  -- People: the new owner has full access as owner of the workspace; the old team only by choice.
  delete from public.company_members where company_id = v_company.id and user_id = v_uid;
  if v_t.keep_sender_access and v_t.from_user_id is not null and v_t.from_user_id <> v_uid then
    insert into public.company_members (company_id, workspace_id, user_id, role)
    values (v_company.id, v_ws, v_t.from_user_id, 'company_admin')
    on conflict (company_id, user_id) do update set role = 'company_admin', tabs = null;
  end if;
  -- Open invitations of the old workspace no longer give access to this company.
  update public.company_invitations set revoked_at = now()
   where workspace_id = v_t.from_workspace_id and accepted_at is null and revoked_at is null
     and company_ids = array[v_company.id];
  update public.company_invitations set company_ids = array_remove(company_ids, v_company.id)
   where workspace_id = v_t.from_workspace_id and accepted_at is null and revoked_at is null
     and v_company.id = any (company_ids);

  update public.company_transfers set accepted_at = now(), accepted_by = v_uid, to_workspace_id = v_ws where id = v_t.id;
  insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
  values (v_t.from_workspace_id, v_company.id, v_uid, 'company.transferred_out', 'company_transfer', v_t.id::text,
          jsonb_build_object('name', v_company.name)),
         (v_ws, v_company.id, v_uid, 'company.transferred_in', 'company_transfer', v_t.id::text,
          jsonb_build_object('name', v_company.name, 'from_workspace_id', v_t.from_workspace_id));
  return v_company.id;
end;
$$;

-- 5. After the handover: sign-ins saved before it (they may be the previous owner's own Google, Meta…
--    accounts). The new owner reconnects them with their own, or hides the note if they are fine.
create or replace function public.company_transfer_hints(p_company_id uuid)
returns table (kind text, ref_id text, provider text, name text)
language sql stable security definer set search_path = ''
as $$
  with t as (
    select tr.accepted_at, tr.accepted_by from public.company_transfers tr join public.companies c on c.id = tr.company_id
     where tr.company_id = p_company_id and tr.accepted_at is not null and tr.hints_dismissed_at is null
       and tr.to_workspace_id = c.workspace_id and private.is_workspace_admin(c.workspace_id)
     order by tr.accepted_at desc limit 1)
  select 'connection', cc.id::text, cc.provider_id, coalesce(cc.external_account_name, cc.provider_id)
    from t join public.company_connections cc on cc.company_id = p_company_id
    join public.connection_secrets s on s.connection_id = cc.id
   where cc.mode = 'live' and cc.status <> 'disconnected' and s.updated_at < t.accepted_at
  union all
  select 'studio', sa.id::text, sa.platform, sa.name
    from t join public.studio_accounts sa on sa.company_id = p_company_id
   where sa.ciphertext is not null and sa.updated_at < t.accepted_at and sa.connected_by is distinct from t.accepted_by
  union all
  select 'rank', rt.company_id::text, coalesce(rt.provider, 'rank'), rt.api_login
    from t join public.rank_trackers rt on rt.company_id = p_company_id
   where rt.api_secret_ciphertext is not null and rt.updated_at < t.accepted_at and rt.updated_by is distinct from t.accepted_by;
$$;

create or replace function public.dismiss_company_transfer_hints(p_company_id uuid)
returns void
language sql volatile security definer set search_path = ''
as $$
  update public.company_transfers tr set hints_dismissed_at = now()
    from public.companies c
   where c.id = tr.company_id and tr.company_id = p_company_id and tr.accepted_at is not null
     and tr.hints_dismissed_at is null and tr.to_workspace_id = c.workspace_id and private.is_workspace_admin(c.workspace_id);
$$;

revoke all on function public.offer_company_transfer(uuid, text, boolean), public.company_transfer_offer(uuid),
  public.cancel_company_transfer(uuid), public.my_company_transfers(), public.decline_company_transfer(uuid),
  public.accept_company_transfer(uuid), public.company_transfer_hints(uuid), public.dismiss_company_transfer_hints(uuid)
  from public, anon;
grant execute on function public.offer_company_transfer(uuid, text, boolean), public.company_transfer_offer(uuid),
  public.cancel_company_transfer(uuid), public.my_company_transfers(), public.decline_company_transfer(uuid),
  public.accept_company_transfer(uuid), public.company_transfer_hints(uuid), public.dismiss_company_transfer_hints(uuid)
  to authenticated;
