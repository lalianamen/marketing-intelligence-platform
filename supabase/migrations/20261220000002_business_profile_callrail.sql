-- Google Business Profile connector (Business Profile Performance API + review stars, Google sign-in,
-- scope business.manage). Before: a catalog entry only. The code needs nothing else in the database.
update public.connector_providers
set display_name = 'Google Business Profile', availability = 'requires_admin_setup', supports_oauth = true, supports_simulation = false,
    default_lookback_days = 7, finalization_days = 7,
    description = 'Your business on Google Maps and Search per day: views by device, calls, website clicks, direction requests, messages, bookings, new reviews and their stars. Google must approve the platform for the Business Profile APIs once.',
    relevant_for = '{local_service,retail_store}'
where id = 'google_business_profile';

-- CallRail connector (CallRail API v3, the account's API key): calls per day and source.
insert into public.connector_providers (id, display_name, category, availability, supports_oauth, supports_simulation, default_lookback_days, finalization_days, description, relevant_for)
values ('callrail', 'CallRail', 'telephony', 'available', false, false, 2, 1,
        'Incoming calls per day and source through the CallRail API: answered, missed, voicemails, first-time callers and talk time. Never names, phone numbers or recordings.',
        '{local_service,retail_store,b2b_leads}')
on conflict (id) do update set display_name = excluded.display_name, category = excluded.category, availability = excluded.availability,
  supports_oauth = excluded.supports_oauth, supports_simulation = excluded.supports_simulation,
  default_lookback_days = excluded.default_lookback_days, finalization_days = excluded.finalization_days,
  description = excluded.description, relevant_for = excluded.relevant_for;
