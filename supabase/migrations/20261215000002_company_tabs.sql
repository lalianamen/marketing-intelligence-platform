-- Agency mode: which tabs of a company an invited person sees.
-- company_members.tabs / company_invitations.tabs: list of tab keys (see src/lib/tabs.ts).
-- null = every tab except "Access" (how all earlier invitations behave), so nothing changes for
-- people invited before this migration. The app checks the list on the server for every page
-- and data route; the menu only hides what the server already refuses.

alter table public.company_members
  add column tabs text[] check (tabs is null or (cardinality(tabs) <= 20 and tabs <@ array['dashboard','analytics','funnel','assistant','studio','connections','settings']::text[]));

alter table public.company_invitations
  add column tabs text[] check (tabs is null or (cardinality(tabs) <= 20 and tabs <@ array['dashboard','analytics','funnel','assistant','studio','connections','settings']::text[]));

-- Same as before, plus: the invitation's tab list is copied to the membership.
create or replace function public.accept_my_invitations()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_confirmed timestamptz;
  v_inv record;
  v_n integer := 0;
begin
  if v_uid is null then return 0; end if;
  select lower(u.email), u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = v_uid;
  if v_email is null or v_confirmed is null then return 0; end if;
  for v_inv in
    select i.* from public.company_invitations i
     where i.email = v_email and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
     for update
  loop
    insert into public.company_members (company_id, workspace_id, user_id, role, tabs)
    select c.id, c.workspace_id, v_uid, v_inv.role, v_inv.tabs
      from public.companies c
     where c.id = any (v_inv.company_ids) and c.workspace_id = v_inv.workspace_id and c.status = 'active'
    on conflict (company_id, user_id) do update set role = excluded.role, tabs = excluded.tabs;
    update public.company_invitations set accepted_at = now(), accepted_by = v_uid where id = v_inv.id;
    insert into public.audit_logs (workspace_id, actor_user_id, action, target_type, target_id)
    values (v_inv.workspace_id, v_uid, 'invitation.accepted', 'invitation', v_inv.id::text);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.accept_my_invitations() from public, anon;
grant execute on function public.accept_my_invitations() to authenticated;
