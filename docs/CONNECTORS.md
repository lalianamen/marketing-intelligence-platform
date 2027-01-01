# Connectors

Last updated: 2026-12-13. Status meanings: **Working** = connected to a real account and loading in production;
**Implemented, not verified live** = code + mocked tests, never run against the real provider;
**Simulated** = sample-data adapter with the same shape, always labelled SIMULATED.

| Provider | Status | Mode(s) |
|---|---|---|
| CSV import | **Working** (unit, integration, E2E) | manual |
| GA4 | **Working** (live on licena.us); simulated mode for local development | live, simulated |
| Google Search Console | **Working** (live on licena.us) | live |
| Microsoft Clarity | **Working** (live on licena.us) | live |
| Stripe | **Working** (live) | live |
| Bing Webmaster Tools | Implemented, **not verified live** ("Connect with Bing" sign-in or API key; mocked tests; Bing's error answers checked against the real API) | live |
| Google Ads | Implemented, **not verified live** (no Google Ads account yet); simulated mode working | live, simulated |
| Your app's database (Supabase) + Funnel | Implemented, **not verified live** (integration-tested against a local database with the generated read-only login) | live |
| Meta: ads, Facebook Page, Instagram (organic) | Implemented, **not verified live** (one "Connect with Facebook"; mocked tests) | live |
| Microsoft Ads (Bing): search ads and their numbers | Implemented, **not verified live** (one "Connect Microsoft Ads"; mocked tests) | live |
| X (Twitter): posting and post numbers | Implemented, **not verified live** (one "Connect with X"; mocked tests) | live |
| Ad Studio (posting + paid campaigns: Facebook, Instagram, TikTok, YouTube, Meta ads, TikTok ads, Google Ads Demand Gen) | Implemented, **not verified live** (mocked tests; see `docs/AD_STUDIO.md`) | publish / ads |
| Semrush, TikTok, WordPress, CRM | Planned (catalog entry only); use CSV meanwhile | — |
| Stores and marketplaces: Shopify, WooCommerce, Amazon Seller Central, Walmart Marketplace, Mirakl marketplaces (Home Depot suppliers, Lowe's, Best Buy, Macy's…), eBay, Etsy, Google Merchant Center | Implemented, **not verified live** (mocked tests on each API's documented answers) | live |
| Yelp (page + Yelp Ads) | Implemented, **not verified live** (Reporting API v3; needs a Yelp API key that Yelp enabled for Reporting; mocked tests on Yelp's documented answers) | live |

## Common contract

`src/server/connectors/types.ts`. `fetchDaily({window, externalAccountId, credentials, companyTimezone, now})`
returns records plus `apiCalls`, `complete` and `notes`. Each connector declares `finalizationDays` and `lookbackDays`.
The shared engine (`src/server/sync/runSync.ts`) handles checkpoints, late-arriving data (re-fetch the
lookback window, MERGE by grain), validation (completeness, coverage gaps, quality checks), RAW/NORMALIZED/MART
writes, freshness, usage and errors. Error codes: `auth_expired` and `permission_denied` (not retried; connection → expired/error),
`rate_limited`, `quota_exceeded`, `timeout`, `unavailable` and `incomplete_data` (retried with exponential backoff + jitter;
dead-letter after `max_attempts`, then manual "Update now").

## CSV (working)

Template: `public/sample-marketing-data.csv` (synthetic data). One row per **date + source + campaign**.

| Column | Required | Rules |
|---|---|---|
| `date` | yes | `YYYY-MM-DD`, not in the future (company timezone) |
| `source` | yes | free text, normalized to a slug (e.g. `Meta Ads` → `meta_ads`) |
| `campaign_name` | yes | use `(none)` for source totals |
| `campaign_id`, `account_id`, `account_name` | no | defaults: `name:<slug>`, `default` |
| `currency` | if spend/revenue | ISO 4217 three letters |
| `spend`, `conversions`, `revenue` | no | non-negative decimals; `1,234.50` allowed; no symbols/minus/exponent |
| `impressions`, `clicks`, `sessions`, `leads` | no | non-negative integers |
| `revenue_type` | no | `attributed` (default when revenue is given) or `billed` |

Empty cell = not available. Duplicate grain within a file = error. Errors are reported by row and column, and nothing
is stored when any error exists. An identical file (same SHA-256 per company) is detected. A new file with the same
grain **replaces** those values. Limits: 5 MB, 50,000 rows.

## GA4

**Chosen MVP path: Google Analytics Data API v1beta `runReport`** (daily report metrics), not raw events.

- Dimensions `date`, `sessionCampaignId`, `sessionCampaignName`. Metrics `sessions`, `keyEvents`, `totalRevenue`.
- Key events are stored as `conversion_type = ga4_key_event` and never added to ad-platform conversions.
  `totalRevenue` is stored as *attributed* (GA4-reported) revenue.
- Currency and timezone come from the response metadata (the property's settings).
- Lookback/finalization 3 days: GA4 daily data can take 24–48 h to process.
- Pagination: 10,000 rows per page. If not all `rowCount` rows are fetched, the run fails as `incomplete_data`.
- Quotas (standard properties): 200,000 core tokens per property per day and 40,000 per hour (see `docs/SOURCES.md`). Exhaustion → 429 → retried later.

**Alternative (not implemented): GA4 → BigQuery export.** Needs Editor on the property, Owner on the BigQuery project and
linking under Admin → Product links. Standard properties have a 1M events/day limit, and daily tables arrive with latency and can
update for up to 2 days. Raw events would land in the customer-linked project, so the platform would need cross-project
read access. Suitable for a later "raw events" tier.

**User setup:** Data Connections → GA4 → enter the property ID (GA4 Admin → Property details) → *Connect with Google* →
Google consent screen (scope `analytics.readonly`). The signed-in Google user must have access to the property.

## Google Ads

**Chosen path: Google Ads API REST `customers/{id}/googleAds:searchStream`** with GAQL:
campaign × `segments.date` → `impressions`, `clicks`, `cost_micros` (÷1,000,000 = spend), `conversions`
(ad-platform conversions per the account's settings), `conversions_value` (attributed revenue). Account currency
and time zone come from `customer.*`.

- Lookback/finalization 14 days, because conversions can be attributed back to the click date within the conversion window.
- Access requirements (verify before going live; see `docs/SOURCES.md`): OAuth scope `adwords`; a Google Cloud
  project with Google Ads API access at an access level that allows production accounts (Test access works only on
  test accounts; Explorer has 2,880 ops/day). Google's developer-token page states that developer tokens were sunset on
  2026-09-09. The adapter sends `developer-token` only if `GOOGLE_ADS_DEVELOPER_TOKEN` is set.
  `login-customer-id` is needed when access comes through a manager account: discovery stores such accounts as
  `client~manager` and the adapter sends the manager as `login-customer-id` (`GOOGLE_ADS_LOGIN_CUSTOMER_ID` is only a fallback).
- Known Google Ads errors become plain messages (`ADS_ERRORS` in `connectors/google.ts`): API not enabled in the Cloud
  project, test-only access (apply for Explorer), no access to the account, account not active, no Google Ads at all.
- **An OAuth login alone does not grant report access.** The signed-in user must have access to the customer account.
  Otherwise `USER_PERMISSION_DENIED` → the connection shows an error.
- API version: `GOOGLE_ADS_API_VERSION` (default `v26`). Google retires versions regularly, so check the release notes.
- Alternative (not implemented): BigQuery Data Transfer Service for Google Ads (billable transfers into the customer's/our project).

## Administrator prerequisites for live Google connectors

1. Google Cloud project → enable *Google Analytics Data API*, *Google Analytics Admin API* and *Google Ads API*.
2. OAuth consent screen. While in **Testing** status: at most 100 test users, and refresh tokens expire after **7 days**
   (the app shows "Needs reconnecting"). For production: publishing and possibly Google verification of the scopes.
   Whether `analytics.readonly` / `adwords` count as sensitive scopes is **not verified**: check the Data Access page.
3. OAuth client (Web application), redirect URI `http://127.0.0.1:3000/api/oauth/google/callback` for local development.
4. Set `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and `TOKEN_ENCRYPTION_KEY` in `.env.local` (never commit them).
5. Google Ads: confirm the project's API access level and the user's account access.

**Account discovery (built).** The user only clicks "Connect with Google". After consent the callback lists what the
Google user can read and connects it:
- GA4: Google Analytics Admin API `v1beta/accountSummaries` (needs the *Google Analytics Admin API* enabled in the
  app's Google Cloud project; scope `analytics.readonly`).
- Google Ads: `customers:listAccessibleCustomers`, plus `customer.descriptive_name` per account. A manager (MCC) account is
  not listed itself; its active client accounts are (GAQL `customer_client`, grouped under the manager's name), so an
  agency signs in once and ticks its clients.
- One account → connected at once and the first import starts. Several → `/app/connections/choose`, where the user
  ticks the ones that belong to the company. The refresh token waits encrypted in `oauth_pending_grants`
  (server-only, 30 minutes) and each chosen account gets its own encrypted copy.
- Typing the ID manually is still possible ("Enter the ID manually instead").
- The "Add a connector" page always shows Google Ads as its own card (owner, 2026-12-19); if Google's side is not
  ready, connecting names the missing step. **Switch on Google Ads** in Platform setup (row `google_ads` in
  `platform_app_keys`, or `GOOGLE_ADS_ENABLED=true`) turns on Google Ads campaigns in the Media library. "Try with sample data" is shown
  only where live Google sign-in is not configured (local development).

## Connector page (`/app/connections/<id>`)

- Status, account, last update and data date, in the company's time zone.
- **Automatic updates**: every day at a chosen local time, or only manual ("Update now"). Owner/admin/member only.
- **Update history** of this connector and a **Raw data** table: the provider's records as stored in `raw_records`
  (GA4 values labelled with the requested dimension/metric names, nested payloads flattened), newest days first,
  identical payloads from repeated updates shown once, latest 500 rows.
- **Disconnect** stops updates and removes the stored sign-in; imported data stays.
- **Delete** removes the connector and the data it imported (its normalized rows: same origin, simulation flag and,
  for live connectors, account; its raw rows by sync run), rebuilds the mart for the affected days, then deletes runs,
  schedule and token. Refused while an update is running.

## Setup before the first load

- A newly connected live source loads nothing (`company_connections.activated_at` is null, schedule off). The connector
  page shows setup: 1) which data groups to collect, 2) the period (default last 30 complete days, up to 400), 3) daily
  time or manual only, with a note to switch everything on before the first load. "Start loading" saves the schedule,
  queues the period in parts of up to one month (`request_history`) and sets `activated_at`.
- Reconnecting after an expired sign-in keeps the schedule; reconnecting a disconnected connector goes through setup again.
- Selection is per field: a group's switch adds or removes all its fields, a checkbox adds or removes one field.
  `settings.ga4_reports` stores field names (older settings with group ids mean all fields of the group).
  Base fields are always on (they feed the dashboard): date, campaign name, sessions, key events, total revenue.
  `sessionCampaignId` is optional (group "Campaign ID"); without it campaigns are keyed by name (`name:<campaign>`).
  Migration `20261125000008` kept it switched on for connectors that had already loaded data. A removed breakdown is summed into the remaining rows.
- Switches are a draft (`Ga4GroupPicker`): nothing is saved or deleted until Save; "Undo changes" restores the
  saved set; the bar shows the live counts and what will be added or removed. In setup, Save only stores the set.
- After the first load, Save (with at least one real change) asks for confirmation: all data of the connector (dashboard
  rows and raw rows, in the warehouse and in the table) is deleted, the dashboard days are rebuilt, queued parts are
  cancelled and only the last 30 complete days are loaded again with the new columns. Older days can be added with
  Load history. This keeps every row of the table in one format; loading again takes time.

## Raw data table and export

- Connector page → Raw data: period (7/30/90 days, all, or from–to; default last 30 complete days), up to three
  column filters (contains, equals, >, <; numbers compared as numbers), sorting by clicking a column, 100 rows per page
  with the total count. Filtering, sorting and paging run in the warehouse (`queryRawPage`), not in the browser.
- Columns map to JSON paths in `payload_json` (GA4 and CSV fields by name; GA4 rows stored before the one-table change keep the base fields by position and are still shown). Paths are
  validated to `[A-Za-z0-9_]` segments before they are used in SQL.
- `/app/connections/<id>/export`: CSV of the current view, or `full=1` for the whole stored period without filters;
  at most 50,000 rows per file; UTF-8 with BOM; cells starting with = + - @ are prefixed to stop spreadsheet formulas.

## GA4: one table, switchable data groups

- Catalog: `src/lib/ga4Catalog.ts` (one source of truth for field names, descriptions and GA4 limits). Base fields
  (date, campaign id/name, sessions, key events, total revenue) are always requested and feed the dashboard.
- Optional groups (traffic sources, devices, geography, landing pages, engagement, users, conversions) are switched
  on/off per connector (`company_connections.settings.ga4_reports`, written by the server after an access check).
  Each switched-on group adds its columns to the same table: one `runReport` with base + group fields.
- GA4 allows at most 9 dimensions and 10 metrics per request; a selection over the limit is refused before anything
  changes (`ga4SelectionProblem`), the page marks such groups "limit reached".
- Each raw row's id includes all requested dimension values (`rawKey`), so rows split by a breakdown stay separate;
  for the dashboard, rows of one campaign and day are summed back, so totals do not change when columns are added.
- Planned: plan tiers will mark groups as basic or extended; switching is then checked against the workspace plan.

## GA4 full data (BigQuery export, ADR 0006)

- Connector page → Full data → "Turn on full data": Google's consent screen with GA4 edit / manage-users permissions
  (the Google account needs the Administrator role on the property). The platform service account is added to the
  property, creates the daily export link to the platform project and is removed again; the page then shows
  "waiting for the first day" until `events_YYYYMMDD` appears (usually within 24 h), then "on" with the exported range.
- Exported days are built from events with any columns (no limit of 9 / 10); other days use the Data API.
- "Turn off" or deleting the connector removes the link in GA4 and deletes `analytics_<property>`.
- State: `public.ga4_export_links` (server only). Code: `src/server/ga4export/`, `src/server/connectors/ga4Admin.ts`.

## Google Search Console (working)

- Same model as GA4: Connect with Google (scope `webmasters.readonly`) → the user's verified sites are listed →
  setup page (columns, period, schedule) → one table; changing columns asks before deleting and reloading 30 days.
- Columns (`src/lib/gscCatalog.ts`, saved in `company_connections.settings.columns`): base `date`, `clicks`,
  `impressions`, `ctr`, `position`; optional `query`, `page`, `country`, `device`. No column limit.
- Search Analytics API (`searchAnalytics.query`, type web, dataState all, 25,000 rows per page). Search Console hides
  rare queries, so the dashboard uses a separate per-day total (records with role `dashboard`); table rows have role
  `table` and are not summed. `ctr` and `position` are per row and never added up. Dates are Pacific Time; the last
  ~3 days are preliminary and re-read (lookback 4 days).
- Administrator: enable `searchconsole.googleapis.com` in the OAuth client's Cloud project.

## Microsoft Clarity (working)

- Connect: Add connector → Microsoft Clarity → project ID + project API token (Clarity → Settings → Data Export →
  Generate new API token). The token is checked with one request, stored encrypted like OAuth tokens, never shown again.
- Data Export API `project-live-insights` (Microsoft limits: 10 requests per project per day, at most 3 breakdowns,
  1,000 rows, last 1–3 days only, no dates in the answer, UTC). One load = `numOfDays=1` (last 24 hours), filed under
  the previous day; the schedule defaults to 00:30; whatever window a run asks for, it is set to that one day
  (`Connector.singleDay`), so replacing never touches other days. No history load.
- Columns: breakdowns `source, medium, campaign, channel, device, os, browser, country, url` (max 3,
  `src/lib/clarityCatalog.ts`); every number Clarity returns is stored as `<metricName>.<field>` and shown as columns.
- Clarity numbers are not added to dashboard totals (its sessions would repeat GA4's): one empty dashboard row per day
  keeps the day's coverage; the table holds the numbers.

## Stripe (working)

- Connect: Add connector → Stripe → paste a restricted key with **Balance: Read** only (`rk_live_…`); full secret keys
  (`sk_…`) are refused. Checked with one request, stored encrypted. Test-mode keys are labelled "Stripe (test mode)".
- Source: `GET /v1/balance_transactions` for the window (company time zone days, pages of 100, starting_after).
  Amounts converted from the smallest unit (zero- and three-decimal currencies handled).
- Columns (`src/lib/stripeCatalog.ts`): base `date, currency, transactions, amount, fee, net`; optional
  `reporting_category, type`, `status`, `id, description` (one row per transaction).
- Dashboard: billed revenue per day and currency = charges + refunds + disputes (+ reversals); payouts, fees and
  transfers are not revenue. History can be loaded (up to 400 days, in parts of a month).

## Bing Webmaster Tools (implemented, not verified live)

- Connect (normal): Add connector → Bing Webmaster Tools → **Connect with Bing** → Bing's consent screen (OAuth 2.0,
  scope `webmaster.read`) → back in the app. Nothing to copy. One verified site is connected at once; several → the
  same "choose" page as Google. Stored secret: `oauth:` + the refresh token (encrypted); each load gets a fresh access
  token (`POST https://www.bing.com/webmasters/oauth/token`, `grant_type=refresh_token`) and calls
  `https://www.bing.com/webmaster/api.svc/json/<Method>` with `Authorization: Bearer`. Bing documents no PKCE and no
  `state`; the app still sends `state` and checks it on return. A wrong token → 400 `{"ErrorCode":18,"Message":"ERROR!!! InvalidToken"}`.
- Administrator, once: Bing Webmaster → Settings → API Access → **OAuth Client** → name + redirect URI
  `<APP_URL>/api/oauth/bing/callback` → copy client ID and secret into `BING_OAUTH_CLIENT_ID` / `BING_OAUTH_CLIENT_SECRET`
  (server env, e.g. Vercel). Until they are set, Bing connects with an API key instead.
- Fallback: "Connect with an API key instead" → paste the key from Bing Webmaster → Settings → API Access (one key per
  Bing user). Checked with `GetUserSites`; with several sites the user types which one. Regenerating the key in Bing
  breaks the connection.
- API: `https://ssl.bing.com/webmaster/api.svc/json/<Method>?siteUrl=…&apikey=…` (GET; the key is a query parameter,
  never logged). Answers are `{"d": [...]}`; dates are .NET `"/Date(ms-0700)/"`, read as the day in Bing's offset.
  A wrong key → HTTP 400 `{"ErrorCode":3,"Message":"ERROR!!! InvalidApiKey"}` (checked against the real API) → `auth_expired`.
- The stats methods take **no date range**: each returns everything Bing keeps; the connector keeps the days of the window.
  How far back Bing goes is not documented, so older days of a history load stay empty.
- Columns (`src/lib/bingCatalog.ts`): base `date, clicks, impressions, avg_click_position, avg_impression_position`;
  one optional breakdown: `query` (`GetQueryStats`) **or** `page` (`GetPageStats`). Bing has no query × page request.
- Dashboard: clicks and impressions per day from `GetRankAndTrafficStats` (Microsoft: updated daily; includes Web, Chat,
  News, Images, Videos and Knowledge Panel), added to the search totals next to Search Console. Query/page rows are
  table-only (`role: "table"`): Bing returns only top queries/pages and refreshes them weekly, so lookback is 14 days.
- Rate limits for the stats methods are not documented.

## Facebook Page and Instagram, organic (implemented, not verified live)

- Same card and sign-in as Meta Ads: the callback lists ad accounts, Pages (`/me/accounts`) and the Instagram business
  accounts linked to them; the person ticks what to connect. Each becomes its own connection (`meta_ads`, `facebook_page`,
  `instagram`); when several are ticked, daily updates and the last 90 days start by themselves.
- Token: Pages and Instagram store the Page's own access token (encrypted). Ad accounts store the person's token; if Meta
  gives it an end date, the card asks to reconnect during its last 14 days.
- One sign-in for reports and posting (`/api/oauth/meta/start`, page `/app/connections/meta`): the Media library only links there.
  At most one Page, one Instagram and one ad account → connected at once; otherwise the "choose" page. Disconnecting ends both uses.
- Permissions: `pages_manage_posts, instagram_content_publish` for posting (`ads_management` only via "Also allow running Meta ads"),
  and read only for reports: `ads_read, business_management, pages_show_list, pages_read_engagement, read_insights,
  instagram_basic, instagram_manage_insights`.
- Page: `GET /{page}/insights`, `period=day`, at most 90 days per request. The reach/impression metrics Meta removed in
  June 2026 are not used; `page_media_view` and `page_total_media_view_unique` replace them. List: `src/lib/metaOrganicCatalog.ts`.
- Instagram: `metric_type=total_value`, one request per day, plus one for new/lost followers (accounts with 100+ followers).
- Days are Pacific Time. If Meta refuses a metric, the others still load and the update history names the refused one.
- Dashboard: `fb.*` / `ig.*` views, contact clicks, interactions, new followers. They never count as ad spend or leads.

## Microsoft Ads (Bing) (implemented, not verified live)

- Connect: Search ads → Bing → **Connect Microsoft Ads** (or Add connector → Microsoft Ads). One sign-in for making search ads and for
  reports (scope `msads.manage`). Every ad account of the person becomes a Media library account and a data connector.
- Administrator, once: Platform setup → Microsoft Ads (Bing): developer token, app registration in Microsoft Entra (any tenant and
  personal accounts), client secret. Or env `MICROSOFT_ADS_*`.
- API: REST v13 (`src/server/studio/microsoftApi.ts`). The account is stored as `account~customer`: every call needs both ids.
- Reports (`src/server/connectors/microsoftAds.ts`): campaign performance per day, zipped CSV. Microsoft prepares it for a while; when it
  is not ready in a minute, its id is kept in the connection state and picked up a few minutes later. Last 7 days are loaded again.
- Conversions come from `ConversionsQualified` and need Microsoft's tag (UET) on the site.
- Building ads (`src/server/studio/microsoftAds.ts`): step by step, always paused. Places: `microsoftPlaces.ts` reads Microsoft's own file.

## X (Twitter) (implemented, not verified live)

- X API v2, OAuth 2.0 with PKCE. One sign-in serves posting (Media library) and reports. X replaces the refresh token on every
  use, so it is stored once, in `studio_accounts`, and refreshed under a row lock (`src/server/studio/xSignIn.ts`); the data
  connection keeps only a placeholder.
- Reports (`src/server/connectors/xTwitter.ts`): `/2/users/{id}/tweets` (posts up to 14 days before the window, at most 200) and
  `/2/tweets/analytics` with daily granularity, days in UTC; the follower count is the one at load time.
- Paid per use by the platform's X developer account: post $0.015, with a link $0.20, a post read $0.005 ($0.001 for the app owner's
  own account). Prices of media upload and analytics are not published (checked 2026-12-28).
- X Ads is not included: it needs separate Ads API access.

## Meta Ads (implemented, not verified live)

- Connect: Add connector → Meta → **Connect with Facebook** → Facebook's screen (the permissions above plus the
  two for posting) → back in the app. One active ad account
  is connected at once; several → the "choose" page (grouped by business). Closed/disabled accounts are skipped.
- Token: code → short-lived token → `fb_exchange_token` → long-lived user token, stored encrypted. Meta: apps with
  Marketing API access get long-lived tokens that do not expire by time, but a token can be invalidated (password
  change, app removed) → error 190 → `auth_expired` → "Reconnect". Every call carries `appsecret_proof`.
- Data: `GET /{act_id}/insights`, `level=campaign`, `time_increment=1`, `time_range`, `use_unified_attribution_setting=true`
  (matches Ads Manager), paging followed. Ad account time zone and currency from `GET /{act_id}`.
- Columns (`src/lib/metaCatalog.ts`): base `date, campaign_id, campaign_name, spend, impressions, clicks, purchases,
  purchase_value, leads`; one optional breakdown: `platform` (`publisher_platform`) or `country`.
- Purchases / leads / purchase value: one action type each, first found of `omni_purchase, purchase,
  offsite_conversion.fb_pixel_purchase, onsite_web_purchase` and `lead, onsite_conversion.lead_grouped,
  offsite_conversion.fb_pixel_lead` (Meta's types overlap, so they are never added up).
- Dashboard: spend, impressions, clicks, ad-platform conversions (purchases), leads and attributed revenue per campaign/day.
- Lookback/finalization 7 days (Meta: insights refresh every 15 minutes and settle after up to 28 days).
- Errors: 190/102 → `auth_expired`; 4, 17, 32, 613, 80000–80014 → `rate_limited` (retried); 10, 200–299 → `permission_denied`.
- Administrator, once: a Meta app (developers.facebook.com, type Business) with **Facebook Login** (or Facebook Login for
  Business) and the **Marketing API** product; valid OAuth redirect URI `<APP_URL>/api/oauth/meta/callback`;
  App ID / App Secret saved on the Platform setup page (or `META_APP_ID` / `META_APP_SECRET` in the server env). Until the app has **Advanced (Full) access to `ads_read`** (App
  Review + Business Verification), only people with a role in the app (admins, developers, testers) can connect.
  Graph API version: `META_API_VERSION` (default `v27.0`).

## Your app's database (Supabase) and the Funnel (implemented, not verified live)

- Idea: the customer's own database gets one schema, `marketing_intel`, with views in a fixed shape (no names or
  emails); the platform gets a login (`mi_reader`) that can only read that schema. Data stays in the customer's
  database; the platform stores **no person-level rows**.
- Connect (3 steps, `/app/connections/app-database`): 1) paste Supabase → Connect → **Session pooler** string (no
  password; only `*.pooler.supabase.com` hosts are accepted, so no requests into private networks); 2) the platform
  generates a password (stored encrypted, AAD = connection id) and shows a script to run in Supabase → SQL Editor:
  `create role mi_reader login …`, `default_transaction_read_only = on`, `statement_timeout = 20s`, `connection limit 3`,
  usage/select on `marketing_intel` only; 3) "Check connection" verifies the login and the views, lists the event
  names and proposes funnel steps. To cut access: `drop role mi_reader;` or drop the schema.
- **Connect with Supabase (one click)** when `SUPABASE_OAUTH_CLIENT_ID` / `SUPABASE_OAUTH_CLIENT_SECRET` are set: Supabase's
  official OAuth for integrations (PKCE; app registered in Supabase → Organization → OAuth Apps with the scopes Projects:
  Read, Database: Read + Write; redirect `<APP_URL>/api/oauth/supabase/callback`). The user picks a project; the platform,
  through the Management API, runs the same reader script (creates the folder `marketing_intel` if missing and `mi_reader`
  with the platform's own password), reads the session pooler address (`/config/database/pooler`), checks the views, and
  **always revokes the grant** (`/v1/oauth/revoke`) — admin access is never kept. The grant waits encrypted in
  `oauth_pending_grants` (≤ 30 min) only while the user chooses. If the folder has no views yet, the connection waits
  ("Almost done" → Check connection). Code: `src/server/connectors/supabaseMgmt.ts`, `src/server/oauth/supabaseConnect.ts`.
  The 3 manual steps stay available ("do it yourself").
- View contract: `events(id, at, device_id, person_id, event, src, ref_host, amount, currency, livemode)`,
  `page_views(id, at, device_id, person_id, path, ref_host)`, `identities(device_id, person_id)`,
  `people(person_id, signed_up_at, is_tester)`. Amounts in normal units.
- Connection: user `mi_reader.<project ref>` at the pooler, TLS without certificate verification (Supabase's pooler
  chain; same as the app's own database URL), every query inside `begin read only`.
- **Funnel** (`/app/funnel`): computed live in the customer's database on each view (~0.3 s for LICENA's ~22k rows):
  people (devices merged through `identities`) whose first touch is in the period, testers excluded by default; first
  source = first touch with a referring site or own label (`src`), own site and Stripe pages ignored; channel from
  `channelOf()` (Search, AI assistants, Email, Social, Referral, Direct / unknown); a step counts only if earlier steps
  were reached; revenue = live `purchase` amounts. People are listed by an anonymous label (SHA-256 of the id, 8 hex).
  Steps are editable (Funnel → Change the steps, editors only), stored in `company_connections.settings.funnel_stages`.
- Daily sync (after setup): per day and event counts in the connector table; dashboard gets sign-ups as leads and
  purchases as conversions (money stays with Stripe so it is never counted twice).
- **Reconciled views (optional, `readReconciled`)**: when `marketing_intel` also has `payments(paid_at, amount, currency,
  payment_kind 'first'|'renewal', livemode, is_tester)`, `subscription_lifecycle(cancelled_at, days_to_cancel,
  likely_course_swap, livemode, is_tester)` and `reconciliation_checks(check_name, rule, expected, actual, status)`
  (LICENA: `supabase/sql/marketing-intel-reconciled.sql` in the LICENA repo), the daily table gets `payment_first`,
  `payment_renewal` (count + amount), `subscription_cancelled_reconciled` and `subscription_cancelled_within_30d`
  (course swaps left out); dashboard conversions become **first payments only** (renewals are not new customers,
  testers left out); every check whose `status <> 'ok'` becomes a data-quality note on the sync run. Any missing view
  is skipped, so other customers are unaffected.
- **Payments by first touch (`loadPaymentTouches`, dashboard "Purchases by channel")**: optional view `payment_sources(paid_at,
  payment_kind, amount, currency, livemode, is_tester, src, utm_medium, utm_campaign, utm_content, clid_src, ref_host)`: one row per
  payment with its buyer's first touch. Without it the first touch comes from `events` and `page_views`. Only sums leave the database.
- **New in your app's data** (after every successful load, never fails it): the connector reads event names (with their
  first day) from `marketing_intel.events` and the **names** of tables and columns outside Supabase's own schemas from
  the Postgres catalog (`pg_class` / `pg_attribute`, readable by every login; no rows are read and `mi_reader` still
  cannot read those tables). Compared with `settings.schema_snapshot`; new events, tables and columns are added to
  `settings.schema_news` (max 50, newest first). The first scan only remembers. The connector page shows them
  ("event — already counted, add to funnel steps"; "table/field — not used yet") with "Got it, hide" (editors);
  the connectors list shows "New in your data: N". New tables and fields still need a view in `marketing_intel`
  (and code that uses the column) before the platform uses them. Code: `src/lib/appDbNews.ts`, `recordAppDbNews`.

## Yelp (implemented, not verified live)

**Path: Yelp Reporting API v3** (`https://api.yelp.com/v3/reporting/businesses/daily`), the only official way Yelp gives a
business's numbers. No scraping, no review texts (Yelp's API terms forbid storing them).

- **Access:** a Yelp Partner API. The business creates a Yelp developer app (yelp.com/developers → Manage App, tier Base),
  sends the **Client ID** to its Yelp representative and asks to enable the Reporting API. Yelp enables it for partners and
  for direct advertisers above a spend level. Not enabled → `PARTNER_ENDPOINT_DISABLED` / `UNAUTHORIZED_API_KEY`, shown in plain words.
- **Connect:** `/app/connections/yelp` — Yelp page link (or business ID) + API key. The link is turned into Yelp's encrypted
  business ID with `GET /v3/businesses/{alias}` (when the key may use it; otherwise the 22-character ID is asked for), then one
  1-day report request checks Reporting access. One connection = one Yelp location. The key is stored encrypted (`connection_secrets`).
- **Data:** all 59 metrics Yelp lists (32 page metrics: views, search appearances, calls, messages / Request a Quote, `total_leads`,
  website clicks, directions, bookmarks, check-ins, photos, `rating`, `reviews`, reply rate, response time, orders, bookings…;
  27 ad metrics per campaign: `ad_cost` (cents → money), billed impressions / clicks, CTR, CPC, ad-driven calls / leads / page views…).
  Table rows: one **Yelp page** row per day (page numbers + the day's ad totals) and one row per ad campaign per day.
  Dashboard: campaign rows give spend, impressions, clicks; the page row gives leads (`total_leads`, organic + ads). Origin `yelp_ads`,
  metric prefix `yelp.` (`yelp.spend`, `yelp.leads` are added to "Ad spend, all platforms" and "Leads and calls").
- **Reports are prepared in the background (~30 min):** a load asks for the report, remembers its ID in
  `company_connections.settings.provider_state.yelp_reports`, and ends with `report_pending`. The worker puts the run back in the
  queue for 5 minutes without counting an attempt (`deferJob`, at most 288 times ≈ a day); the load that finds the report ready
  writes the data. A report not ready after 6 hours is asked for again. Users see "Waiting for the report", not an error.
- **Limits (Yelp):** start ≤ 730 days back, ≤ 89 days per report (longer windows are split), ≤ 500 businesses per report.
  A day is midnight–midnight Pacific; page numbers are ready ~1 PM PT the next day, ad numbers ~10 AM PT, and do not change
  afterwards (lookback/finalization 2 days). Daily load at 14:30 company time.
- **Not yet:** automatic data checks (weekly recheck would also have to wait for a report); Yelp Leads API (lead details, partner +
  business-owner sign-in); Respond to Reviews (partner + OAuth).

### Yelp ads from the platform (Search ads → Yelp)

- Yelp's Ads API (`partner-api.yelp.com/v1/reseller/program/create`, `/status/{job}`, `/program/{id}/end`) and Program
  Feature API (`/program/{id}/features/v1`) are for Yelp partners; an advertiser can ask Yelp for their own Ads API login
  (HTTP Basic) and enter it into a third-party platform. Stored per company in `yelp_ads_logins` (password encrypted).
- Without the login the plan is filled in here and started by hand in Yelp Ads (`biz.yelp.com/ads`), then marked "I started it".
- With the login: create CPC program (autobid, monthly budget ≥ $25, start today: Yelp cannot create a paused ad, so the
  page asks a yes first) → watch the job on page load → set AD_GOAL, CUSTOM_RADIUS/LOCATION_TARGETING, AD_SCHEDULING,
  LINK_TRACKING (tag `yl-xxxxxxxx`), CUSTOM_AD_TEXT → end on request. Not verified live.

## Google Business Profile (implemented, not verified live)

- What: one table per location and day: views on Google Maps / Search (phone and computer), calls, website clicks,
  direction requests, message clicks, bookings, new reviews and their average stars, and on the last day of each load
  the profile's rating and number of reviews. Dashboard: `gbp.views` (impressions), `gbp.website_clicks` (clicks),
  `gbp.contacts` = calls + messages + bookings (leads, part of "Leads and calls").
- How: Google sign-in (scope `business.manage`), the user picks a location (`accounts/{a}/locations/{l}`).
  Performance API `locations/{l}:fetchMultiDailyMetricsTimeSeries`; reviews from `mybusiness.googleapis.com/v4/…/reviews`
  (only `starRating` and `createTime` are read, never the reviewer or text). A reviews failure keeps the numbers (note).
  Lookback and finalization 7 days (Google fills the days in late).
- **Google must approve the platform once** (administrator, Google Cloud project of the platform's Google sign-in):
  1. Business Profile of the applicant: verified and active for 60+ days, with a website.
  2. Form: https://support.google.com/business/contact/api_default → "Application for Basic API Access", from an
     email that is owner or manager of that Business Profile; give the project number of the platform's Cloud project.
  3. After the approval email, enable in that project: My Business Account Management API, My Business Business
     Information API, Business Profile Performance API, Google My Business API (reviews).
  4. Approved = quota 300 per minute in Cloud console (0 = not yet). Until then sign-in ends with a plain
     "Google has not opened its Business Profile data to this platform yet".
  5. Add the scope `https://www.googleapis.com/auth/business.manage` to the OAuth consent screen (Data access).
- The same steps with links are in Platform setup → Google Business Profile. The Media library also uses this access to publish
  photos, videos and posts, edit the profile and answer reviews (`src/server/studio/googleBusiness.ts`); there review texts and
  names are shown on the screen only, never stored. A profile connected there becomes this data connector by itself.

## CallRail (implemented, not verified live)

- What: one row per day and call source (CallRail's own source: Google My Business, Google Ads, Website, Yelp…):
  incoming calls, answered, missed, voicemails, first-time callers, total and average talk time. Outbound calls are
  skipped. Dashboard: `callrail.calls` (leads). When CallRail is connected, "Leads and calls" uses CallRail calls
  instead of Business Profile call taps, so a call is not counted twice.
- How: the user pastes an API v3 key (CallRail → Profile → API keys → Create API V3 Key); if the key sees several
  companies, the user picks one (`ACCOUNT/COMPANY`). `GET /v3/a/{account}/calls.json` with `start_date`, `end_date`,
  `time_zone` (the company's), `per_page=250`, `fields=source,source_name,first_call`. The report holds no names or phone
  numbers; `src/server/leadSources.ts` reads those separately into `public.leads` (tab "Requests and calls"). Recordings are never read. Lookback 2 days, finalization 1 day. A wrong key = "sign in again".
- Zones map: also counts calls per day × caller's city (`customer_city` / `customer_state`, where the number is
  registered) × source into its own set `callrail_geo` (not counted on the dashboard). Google Ads does the same with
  `user_location_view` + `segments.geo_target_city` → `google_ads_geo` (names from `geo_target_constant`).

## Requests and calls (implemented, not verified live)

- Tab `/app/leads`, table `public.leads` (server only). Not analytics: one row per person's call or request, with name and phone.
- Sources (`src/server/leadSources.ts`, list in `private.lead_source_list()`): CallRail calls (every 5 min), Facebook/Instagram
  request forms of the Page (10 min, needs `leads_retrieval` + `pages_manage_ads`), Google Local Services `local_services_lead`
  with `contact_details` (30 min; 6 h when the account has none). Plus the company's own public page `/f/<token>` and hand-added people.
- Woken by the database every minute (`private.wake_leads`, cron `mip-leads`) → `/api/leads/run`, which also e-mails the owners.
- Yelp (Leads API is for partners) and Google Business Profile (no caller identities) cannot be read.
- Erasing keeps an empty row with the source's id, so the next reading does not bring the person back.

## Stores and marketplaces (implemented, not verified live)

Products pack (2026-12-20). Shared code: `src/server/connectors/store.ts`. Every store turns its orders into order
lines (order id, time, SKU, product, units, sales after discounts without tax/shipping, refunds, currency, cancelled)
and gets the same rows:

- Dashboard, one row per day (`role: dashboard`): **orders** = `conversions` (`csv_conversion`), **net sales**
  (sales − refunds) = `billed_revenue`. Metrics `<p>.orders`, `<p>.sales` with p = `amazon`, `shopify`, `walmart`,
  `mirakl`, `woo`; totals `x.orders`, `x.store_sales`, `x.avg_order`, `x.ad_cost_share`; store sales also go into
  `x.revenue` ("Money back") and orders into `x.sales`.
- Connector table and the **Products page** (`/app/products`, menu item for business type `ecommerce`), one row per
  day and product (`role: table`): channel, sku, product, units, orders, sales, refunds, net_sales, currency.
  The page adds them up per channel and SKU (`rawGroupSums` on each store's raw rows).
- Days are the company's time zone; refunds count on the order's day; cancelled lines are skipped; mixed
  currencies are added as they are (with a note). Never the buyer's name, address, email or phone.
- Lookback 7 days, finalization 3 days. Keys are one encrypted JSON secret per connection.

| Store | How the user connects | API used | Limits / notes |
|---|---|---|---|
| Shopify | Own app in the [Dev Dashboard](https://dev.shopify.com/dashboard/) (legacy admin custom apps cannot be created since 2026-01-01): scopes `read_orders`, `read_products` (+ `read_all_orders`), install on the store, paste store address + Client ID + Client secret | Client credentials grant `POST https://{shop}/admin/oauth/access_token` (24 h token, each load) → Admin GraphQL `2026-10` `orders` (25 per page, 30 lines each, query on `created_at`) | Works only when app and store are in the same Shopify organization (`shop_not_permitted` otherwise). Without `read_all_orders` only the last 60 days. A "Connect with Shopify" button needs a public app + Shopify review (later) |
| WooCommerce | One button: `{shop}/wc-auth/v1/authorize` (scope `read`); WooCommerce POSTs the key to `/api/connect/woocommerce` with our signed `user_id` (HMAC with the token key, 30 min); or a key pasted by hand | REST `GET /wp-json/wc/v3/orders` (`after`/`before` GMT, 100 per page) with Basic auth | Paid statuses only (not pending, failed, cancelled, draft, trash). Typed addresses must be public https sites: private / local addresses are refused (`src/server/net/publicUrl.ts`), redirects are not followed |
| Amazon Seller Central | Seller registers as a **private developer** (Seller Central → Apps and Services → Develop Apps, role Inventory and Order Tracking), adds an app, presses Authorize; pastes region + LWA Client ID + Client Secret + refresh token. Amazon.com is chosen when the account sells there; other marketplaces one connection each | LWA token → Reports API `GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL`, 30-day pieces; asked, then read on a later run (`report_pending`, like Yelp; report ids kept in the connection state) | No refunds in this report (returns later via Finances API). SP-API fees announced for 2026 were delayed by Amazon. Brand Analytics (sessions, page views, buy box) and Amazon Ads are next. A button needs public-developer approval |
| Walmart Marketplace | Seller Center → [API Key Management](https://seller.walmart.com/api-key) → Client ID + Client Secret (or a separate key with Orders: View only) | `POST /v3/token` (client credentials, 15 min) → `GET /v3/orders` (`createdStartDate`/`createdEndDate`, 200 per page, `nextCursor`) | Orders API keeps 180 days; 404 "not found" = no orders |
| Mirakl marketplaces | Seller portal → your name → API Key; paste the portal's address (`https://xxx.mirakl.net`) and the key; choose the marketplace name (Home Depot, Lowe's, Best Buy, Macy's, Kroger, other) | A01 `GET /api/account` (check), OR11 `GET /api/orders` (`start_date`/`end_date`, `max=100`, `offset`) with header `Authorization: <key>` | Home Depot has no open marketplace: drop-ship suppliers by invitation (on Mirakl). Retailers on Rithum/CommerceHub: CSV for now |

| eBay | Button "Connect with eBay" (OAuth authorization code; the platform's eBay app from Platform setup: App ID, Cert ID, RuName). Scopes `sell.fulfillment.readonly`, `sell.analytics.readonly`, `commerce.identity.readonly`. Secret = JSON {refreshToken, marketplace} (refresh token lasts 18 months) | Commerce Identity `GET /commerce/identity/v1/user/` (account id = eBay user id) → Sell Fulfillment `GET /sell/fulfillment/v1/order?filter=creationdate:[..]` (200 per page) → Sell Analytics `traffic_report` (dimension DAY, `LISTING_IMPRESSION_TOTAL`, `LISTING_VIEWS_TOTAL`, 90-day pieces) | SKU, else the eBay item id. Listing impressions/views go to the dashboard (`ebay.listing_impressions`, `ebay.listing_views`); a traffic failure keeps the orders (note). eBay requires a **marketplace account deletion** endpoint for production keys: `/api/ebay/account-deletion` answers the challenge (SHA-256 of code + verification token + endpoint; the token is derived from `TOKEN_ENCRYPTION_KEY`, shown on Platform setup) and acknowledges notifications (no personal eBay data is stored) |
| Etsy | Button "Connect with Etsy" (OAuth 2 + PKCE; the platform's Etsy app: keystring + shared secret, callback `/api/oauth/etsy/callback`). Scopes `transactions_r`, `shops_r` | `POST /v3/public/oauth/token` (access 1 h, refresh 90 days; each load stores the refresh token Etsy returns via `ctx.saveCredentials`) → `GET /v3/application/users/{id}/shops` → `GET /v3/application/shops/{id}/receipts` (`min_created`/`max_created`, 100 per page), header `x-api-key: keystring:secret` | Price is per unit; receipt refunds spread over lines; cancelled receipts skipped. New Etsy apps have **personal access** (the shops of the app's own Etsy account); other shops need Etsy's commercial access |
| Google Merchant Center | Google sign-in (scope `content`), then pick the Merchant Center account (`GET accounts/v1/accounts`) | Merchant API `POST reports/v1/accounts/{id}/reports:search`, `product_performance_view`: date, marketing_method, offer_id, title, clicks, impressions, conversions, conversion_value | Not sales: shown/clicked per product. Dashboard = free listings only (`gmc.impressions`, `gmc.clicks`; Shopping ads clicks are already in Google Ads); table rows per day × kind × product; Products page block "On Google". Google answers only Cloud projects **registered once** (`developerRegistration:registerGcp`, needs ADMIN on a Merchant Center account with a verified website): Platform setup → Google Merchant Center → "Register with Google" (OAuth purpose `register_gcp`; stored as `platform_app_keys` row `google_merchant`) |

### Publishing products (Products → Catalog → product → marketplace)

Each marketplace is set up separately per product; its fields come from the marketplace's own schema for the chosen category.

| Marketplace | Calls | Notes |
|---|---|---|
| eBay | Taxonomy `get_category_suggestions`, `get_item_aspects_for_category` (required + up to 25 recommended item specifics); Account `fulfillment/payment/return_policy`; Inventory `location/mip-default` → `inventory_item/{sku}` → `offer` (create, update, or reuse the SKU's offer) → `offer/{id}/publish` | Needs `sell.inventory` + `sell.account.readonly` and Business policies in the seller's eBay account. eBay may charge insertion fees |
| Etsy | `seller-taxonomy/nodes` (cached 24 h), `nodes/{id}/properties`; `shipping-profiles`, `readiness-state-definitions`, `policies/return`; `POST shops/{id}/listings` (draft) → images (max 10) → `properties/{id}` → `PATCH state=active` | Needs `listings_r` + `listings_w`. Etsy charges $0.20 per listing when it goes active. A failed step keeps what was done (draft id, uploaded pictures) for the next try |
| Shopify | `currentAppInstallation.accessScopes` (check), `taxonomy.categories(search)` (optional), `locations`, `publications`; `productSet(synchronous: true)` with one default variant (price, barcode, `inventoryItem.sku`, `inventoryQuantities` at the chosen location) and `files`; `publishablePublish` for chosen sales channels | The owner's app needs `write_products`, `write_inventory`, `read_locations` (+ `write_publications`, `read_publications` for channels). Pictures are sent again only when they changed |
| WooCommerce | `products/categories?search=`, `products/attributes` + terms; `POST /products` (simple, manage_stock), later `PUT /products/{id}` (deleted in the shop → created again) | Needs a Read/Write key (button asks `read_write` since 2026-12-21); a read-only key → reconnect message |

**Shared stock and price (since 2026-12-21).** Every order load of a store connector (Shopify, WooCommerce, Amazon,
Walmart, Mirakl, eBay, Etsy) also writes order lines to `store_order_lines` (one row per order + SKU, with status,
cancelled flag and `stock_taken`). Lines whose SKU matches an active catalog product and whose order is newer than the
product's `stock_from` (reset whenever the quantity is typed by hand or imported) take units off the product once;
a cancelled order gives them back. Then every published listing gets the new quantity and price
(eBay `bulk_update_price_quantity`, Etsy `PUT listings/{id}/inventory`, Shopify `inventorySetQuantities` with
`changeFromQuantity: null` + `@idempotent` and `productVariantsBulkUpdate`, WooCommerce `PUT products/{id}`).
Also after a product edit, a table save or an import, and in the hourly maintenance catch-up. A listing is skipped when
the marketplace already has the same numbers; a failure is kept in `catalog_listings.sync_error` and shown on the product.

Not built yet: TikTok Shop (Partner Center app + review), Target Plus and Wayfair (partner programs), Amazon Ads,
Amazon button (public developer), Amazon returns (Finances API) and traffic (Brand Analytics).

## Automatic data checks (every live connector)

The user never has to compare numbers by hand. Code: `src/server/checks/checks.ts` (flows),
`src/lib/dataChecks.ts` (rules), table `public.connection_checks` (one row per connector, server only).

| When | What |
|---|---|
| After every load | **Written = fetched**: per-day totals of the stored dashboard rows equal what the source sent (Stripe also the number of transactions). **Separate totals request**: GA4 `runReport` with only `date` (sessions, keyEvents, totalRevenue), Search Console one total for the window without dimensions; compared with the stored sum. **Completeness**: every day from the first load to "yesterday minus the normal delay" was covered by a successful load. **Freshness**: the last day with data is not older than that (Stripe: last loaded day, since days without payments are normal). **Duplicates**: removed and reported by the load (`removeDuplicates`). |
| Weekly (pg_cron router → maintenance) | One random **final** day (past the delay and the finalization window, last 60 days) is fetched again and compared with what is stored: GA4 / Search Console through the totals request, Stripe (revenue + transactions) and Bing (clicks, impressions) through a normal fetch. Clarity: completeness and freshness only (it keeps no history). |
| Hourly (maintenance) | Sign-in expired, loads failing after their retries, data that stopped arriving. |

Normal delay (never an alarm): Bing 2 days, Search Console 3, GA4 2, Stripe 1, Clarity 1 (it only ever gives yesterday).
Tolerances: GA4 sessions 2% (Google estimates sessions with HyperLogLog++), key events / revenue / clicks /
impressions 1%, Stripe revenue to the cent and transactions exactly; written vs fetched must be equal.
GA4 days that come from the BigQuery export are not compared with the Data API (different source).

A mismatch or missing days → **one automatic reload** of those days (`recheck:` backfill runs). Still wrong after
it (or after 2 days of waiting), sign-in expired, failing loads, or data stale for over a day → the problem is
**escalated**: the workspace owner gets an e-mail through Resend (`RESEND_API_KEY`, `EMAIL_FROM`; without them
nothing is sent), at most one per connector per 24 hours. The card shows ✅ "Data verified" with the date, or a
yellow label with the reason and "Reload these days" (owner / admin / editor; viewers see no button).

## Future connectors: design notes, no access promised

| Provider | Notes |
|---|---|
| Meta Ads | Marketing API; app review + business verification likely needed. Not verified |
| Microsoft Clarity | Data export API with limited history. Not verified |
| Semrush | Paid API units (see Semrush pricing). Not verified |
| TikTok Ads | Marketing API app approval. Not verified |
| WordPress | Site plugin or form/webhook integration. Not verified |
| CRM | Per CRM (HubSpot, Salesforce…). Would supply leads/billed revenue; personal data would need a privacy design first |
| **Yelp** | Ads API: "Access is not available by default"; partner APIs are reserved for contracted partners; the API terms restrict storage (24 h), commercial analysis, and use on behalf of third parties. Marked `requires_partner_access`. **No scraping.** Use CSV exports from the Yelp business account meanwhile, where the user is entitled to them |
| Call tracking | Would involve personal data and recordings. Out of scope until a privacy design is approved |
