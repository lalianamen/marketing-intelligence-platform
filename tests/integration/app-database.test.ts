import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import pg from "pg";
import { AppDatabaseConnector, type AppDbSecret, checkAppDb, encodeSecret, loadFunnel, loadPaymentTouches, loadPersonTimeline, loadTaggedResults, readerScript } from "@/server/connectors/appDatabase";
import { normalizeProviderRecords } from "@/server/ingestion/normalize";
import { suggestStages } from "@/lib/funnel";
import { cfg, pool } from "./helpers";

// A customer's database in miniature: the views of marketing_intel over its own tables,
// and the platform's read-only login made by the generated script.
const PASSWORD = "Test_reader_password_123";
const secret: AppDbSecret = { target: { host: "aws-0-x.pooler.supabase.com", port: 5432, database: "postgres", projectRef: "abcdefghijklmnopqrst" }, password: PASSWORD };
const local = new URL(cfg.databaseUrl);
const factory = () =>
  new pg.Client({ host: local.hostname, port: Number(local.port), database: "postgres", user: "mi_reader", password: PASSWORD, statement_timeout: 20_000 });

beforeAll(async () => {
  await pool.query(`
    drop schema if exists mi_test_app cascade; drop schema if exists marketing_intel cascade;
    create schema mi_test_app;
    create table mi_test_app.app_events (id bigint primary key, at timestamptz, device text, user_id uuid, name text, meta jsonb);
    create table mi_test_app.page_views (id bigint primary key, at timestamptz, device text, user_id uuid, path text, ref text);
    create table mi_test_app.profiles (id uuid primary key, name text, email text, created_at timestamptz, is_tester boolean);
    create schema marketing_intel;
    create view marketing_intel.events as
      select id, at, device as device_id, user_id as person_id, name as event, meta->>'src' as src, meta->>'ref' as ref_host,
             (meta->>'amount_paid')::numeric / 100 as amount, upper(meta->>'currency') as currency, (meta->>'livemode')::boolean as livemode
        from mi_test_app.app_events;
    create view marketing_intel.page_views as select id, at, device as device_id, user_id as person_id, path, ref as ref_host from mi_test_app.page_views;
    create view marketing_intel.identities as
      select distinct device as device_id, user_id as person_id from mi_test_app.app_events where device is not null and user_id is not null;
    create view marketing_intel.people as select id as person_id, created_at as signed_up_at, coalesce(is_tester, false) as is_tester from mi_test_app.profiles;
  `);
  // Ann: came from Google, tested, signed up, paid $19.99. Bob: from Bing, only looked. Tess: a tester who paid.
  await pool.query(`
    insert into mi_test_app.profiles values
      ('00000000-0000-0000-0000-00000000000a', 'Ann', 'ann@example.test', '2026-11-02T18:00:00Z', false),
      ('00000000-0000-0000-0000-00000000000c', 'Tess', 'tess@example.test', '2026-11-02T18:00:00Z', true);
    insert into mi_test_app.page_views values
      (1, '2026-11-02T17:00:00Z', 'dev-ann', null, '/practice', 'google.com'),
      (2, '2026-11-03T17:00:00Z', 'dev-bob', null, '/', 'bing.com'),
      (3, '2026-11-02T17:00:00Z', 'dev-tess', null, '/', 'google.com');
    insert into mi_test_app.app_events values
      (1, '2026-11-02T17:05:00Z', 'dev-ann', null, 'sample_started', '{"ref":"google.com"}'),
      (2, '2026-11-02T18:00:00Z', 'dev-ann', '00000000-0000-0000-0000-00000000000a', 'account_created', '{}'),
      (3, '2026-11-04T18:00:00Z', 'dev-ann', '00000000-0000-0000-0000-00000000000a', 'purchase', '{"amount_paid":1999,"currency":"usd","livemode":true}'),
      (4, '2026-11-02T18:00:00Z', 'dev-tess', '00000000-0000-0000-0000-00000000000c', 'purchase', '{"amount_paid":999,"currency":"usd","livemode":true}');
  `);
  await pool.query(readerScript(PASSWORD));
});
afterAll(async () => {
  await pool.query(`drop schema if exists marketing_intel cascade; drop schema if exists mi_test_app cascade; drop role if exists mi_reader;`);
  await pool.end();
});

describe("Your app's database (marketing_intel, read-only login)", () => {
  it("the generated login reads marketing_intel only, and only reads", async () => {
    const c = factory();
    await c.connect();
    await expect(c.query(`select * from mi_test_app.profiles`)).rejects.toThrow(/permission denied/);
    await expect(c.query(`create table marketing_intel.x (id int)`)).rejects.toThrow(/read-only|permission denied/);
    expect((await c.query(`select count(*)::int n from marketing_intel.events`)).rows[0].n).toBe(4);
    await c.end();
    const found = await checkAppDb(secret, factory);
    expect(found.events).toEqual(expect.arrayContaining(["purchase", "account_created", "sample_started"]));
    expect(suggestStages(found.events).map((s) => s.label)).toEqual(["Visited", "Free test", "Signed up", "Paid"]);
  });

  it("funnel: devices merge into people, first source wins, testers are left out, revenue per channel", async () => {
    const stages = suggestStages(["sample_started", "account_created", "purchase"]);
    const f = await loadFunnel(secret, { from: "2026-11-01", to: "2026-11-30", timezone: "America/Los_Angeles", stages, excludeTesters: true, ownHost: "licena.us" }, factory);
    expect(f.totals).toEqual([2, 1, 1, 1]);
    expect(f.byChannel.map((c) => [c.channel, c.counts, c.revenue])).toEqual([
      ["Search", [2, 1, 1, 1], 19.99],
    ]);
    expect(f.bySource.map((s) => [s.source, s.counts[0]])).toEqual([["google.com", 1], ["bing.com", 1]]);
    expect(f.people[0]).toMatchObject({ channel: "Search", source: "google.com", revenue: 19.99 });
    expect(f.people[0]!.key).toMatch(/^user-[0-9a-f]{8}$/); // no ids or emails reach the page
    expect(f.medianDaysToLast).toBe(2);
    const withTesters = await loadFunnel(secret, { from: "2026-11-01", to: "2026-11-30", timezone: "UTC", stages, excludeTesters: false }, factory);
    expect(withTesters.totals[0]).toBe(3);
  });

  it("bottlenecks: who stopped after each step, their last action and first page; landing-page funnel; one person's path", async () => {
    const stages = suggestStages(["sample_started", "account_created", "purchase"]);
    const f = await loadFunnel(secret, { from: "2026-11-01", to: "2026-11-30", timezone: "America/Los_Angeles", stages, excludeTesters: true, ownHost: "licena.us" }, factory);
    // Bob opened "/" from Bing and left; Ann went all the way.
    expect(f.dropoffs.map((d) => [d.from, d.to, d.reached, d.lost])).toEqual([
      ["Visited", "Free test", 2, 1],
      ["Free test", "Signed up", 1, 0],
      ["Signed up", "Paid", 1, 0],
    ]);
    expect(f.biggestDrop).toBe(0);
    expect(f.dropoffs[0]!.lastActions).toEqual([{ label: "page /", count: 1 }]);
    expect(f.dropoffs[0]!.landings).toEqual([{ label: "/", count: 1 }]);
    expect(f.byLanding.map((l) => [l.landing, l.counts, l.revenue])).toEqual([
      ["/practice", [1, 1, 1, 1], 19.99],
      ["/", [1, 0, 0, 0], 0],
    ]);
    const ann = f.people.find((p) => p.revenue > 0)!;
    expect(ann).toMatchObject({ landing: "/practice", lastAction: "purchase" });
    const path = await loadPersonTimeline(secret, ann.key, factory);
    expect(path.map((x) => [x.kind, x.path, x.refHost, x.amount])).toEqual([
      ["page", "/practice", "google.com", null],
      ["sample_started", null, "google.com", null],
      ["account_created", null, null, null],
      ["purchase", null, null, 19.99],
    ]);
    // Only a well-formed anonymous label is looked up; anything else finds nothing.
    expect(await loadPersonTimeline(secret, "user-00000000", factory)).toEqual([]);
    expect(await loadPersonTimeline(secret, "' or 1=1 --", factory)).toEqual([]);
  });

  it("daily totals: one table row per event and day; the dashboard gets sign-ups as leads and purchases as conversions", async () => {
    const out = await new AppDatabaseConnector({ factory }).fetchDaily({
      window: { from: "2026-11-01", to: "2026-11-05" }, externalAccountId: "abcdefghijklmnopqrst", companyId: "c", companyTimezone: "UTC",
      credentials: { refreshToken: encodeSecret(secret) }, now: new Date("2026-11-27T00:00:00Z"),
    });
    const n = normalizeProviderRecords(out.records, { syncRunId: "r", origin: "app_database", isSimulated: false, today: "2026-11-27", finalizationDays: 1, now: new Date() });
    // Nov 2: Ann signed up (Tess has no sign-up event) and Tess paid; Nov 4: Ann paid. Money stays with Stripe.
    expect(n.normalized.map((r) => [r.metric_date, r.leads, r.conversions, r.attributed_revenue]).sort()).toEqual([
      ["2026-11-02", 1, 1, null],
      ["2026-11-03", 0, 0, null],
      ["2026-11-04", 0, 1, null],
    ]);
    expect(out.records.filter((r) => r.role === "table").map((r) => r.raw)).toEqual(expect.arrayContaining([
      { date: "2026-11-04", event: "purchase", count: 1, amount: 19.99 },
      { date: "2026-11-02", event: "page_view", count: 2, amount: 0 },
    ]));
  });

  it("reconciled views: first payments are the conversions, renewals and early cancels get their own rows, failed self-checks become notes", async () => {
    await pool.query(`
      insert into mi_test_app.app_events values
        (10, '2026-11-05T18:00:00Z', null, '00000000-0000-0000-0000-00000000000a', 'purchase', '{"amount_paid":1999,"currency":"usd","livemode":true,"billing_reason":"subscription_cycle"}');
      create view marketing_intel.payments as
        select e.id as event_id, e.at as paid_at, e.user_id as person_id, (meta->>'amount_paid')::numeric / 100 as amount, upper(meta->>'currency') as currency,
               case when meta->>'billing_reason' = 'subscription_cycle' then 'renewal' else 'first' end as payment_kind,
               coalesce((meta->>'livemode')::boolean, true) as livemode, coalesce(p.is_tester, false) as is_tester
          from mi_test_app.app_events e left join mi_test_app.profiles p on p.id = e.user_id where e.name = 'purchase';
      create view marketing_intel.subscription_lifecycle as
        select * from (values
          ('2026-11-05T19:00:00Z'::timestamptz, 3.0, false, true, false),
          ('2026-11-05T19:00:00Z'::timestamptz, 0.0, true, true, false),
          ('2026-11-05T20:00:00Z'::timestamptz, 40.0, false, true, false)) v(cancelled_at, days_to_cancel, likely_course_swap, livemode, is_tester);
      create view marketing_intel.reconciliation_checks as
        select * from (values ('purchase_has_person', 'every live payment is tied to a person_id', 0::bigint, 2::bigint, 'fail')) v(check_name, rule, expected, actual, status);
    `);
    try {
      const out = await new AppDatabaseConnector({ factory }).fetchDaily({
        window: { from: "2026-11-01", to: "2026-11-05" }, externalAccountId: "abcdefghijklmnopqrst", companyId: "c", companyTimezone: "UTC",
        credentials: { refreshToken: encodeSecret(secret) }, now: new Date("2026-11-27T00:00:00Z"),
      });
      const n = normalizeProviderRecords(out.records, { syncRunId: "r", origin: "app_database", isSimulated: false, today: "2026-11-27", finalizationDays: 1, now: new Date() });
      // Tess (tester) no longer counts; Ann's renewal on Nov 5 is not a new conversion.
      expect(n.normalized.map((r) => [r.metric_date, r.leads, r.conversions]).sort()).toEqual([
        ["2026-11-02", 1, 0],
        ["2026-11-03", 0, 0],
        ["2026-11-04", 0, 1],
        ["2026-11-05", 0, 0],
      ]);
      expect(out.records.filter((r) => r.role === "table").map((r) => r.raw)).toEqual(expect.arrayContaining([
        { date: "2026-11-04", event: "payment_first", count: 1, amount: 19.99 },
        { date: "2026-11-05", event: "payment_renewal", count: 1, amount: 19.99 },
        { date: "2026-11-05", event: "subscription_cancelled_reconciled", count: 2, amount: 0 },
        { date: "2026-11-05", event: "subscription_cancelled_within_30d", count: 1, amount: 0 },
      ]));
      expect(out.notes).toEqual(["app database self-check failed: purchase_has_person (every live payment is tied to a person_id): expected 0, got 2"]);
    } finally {
      await pool.query(`drop view marketing_intel.payments, marketing_intel.subscription_lifecycle, marketing_intel.reconciliation_checks; delete from mi_test_app.app_events where id = 10;`);
    }
  });

  it("sales per ad or post: the first tag wins, renewals count as money, testers and untagged people do not", async () => {
    // The LICENA site repeats a person's first source on every later event.
    await pool.query(`
      insert into mi_test_app.profiles values ('00000000-0000-0000-0000-0000000000d0', 'Dan', 'dan@example.test', '2026-11-06T18:00:00Z', false);
      insert into mi_test_app.app_events values
        (20, '2026-11-06T17:00:00Z', 'dev-dan', null, 'sample_started', '{"src":"ig-1a2b3c4d"}'),
        (21, '2026-11-06T18:00:00Z', 'dev-dan', '00000000-0000-0000-0000-0000000000d0', 'account_created', '{"src":"ig-1a2b3c4d"}'),
        (22, '2026-11-07T18:00:00Z', null, '00000000-0000-0000-0000-0000000000d0', 'purchase', '{"amount_paid":1999,"currency":"usd","livemode":true}'),
        (23, '2026-12-07T18:00:00Z', null, '00000000-0000-0000-0000-0000000000d0', 'purchase', '{"amount_paid":1999,"currency":"usd","livemode":true}'),
        (24, '2026-12-08T18:00:00Z', 'dev-dan', '00000000-0000-0000-0000-0000000000d0', 'sample_started', '{"src":"fb-1a2b3c4d"}'),
        (25, '2026-11-06T18:00:00Z', 'dev-tess', '00000000-0000-0000-0000-00000000000c', 'purchase', '{"src":"fb-1a2b3c4d","amount_paid":999,"currency":"usd","livemode":true}');`);
    const r = await loadTaggedResults(secret, ["1a2b3c4d", "ffffffff"], factory);
    expect(r).toEqual({ currency: "USD", byTag: { "ig-1a2b3c4d": { visits: null, leads: 1, sales: 1, revenue: 39.98 } } });
    expect(await loadTaggedResults(secret, ["ffffffff"], factory)).toEqual({ currency: null, byTag: {} });
    // The steps of the company's own funnel, one person counted once, only the days asked for (local to the company).
    const stages = [{ label: "Free test", events: ["sample_started"] }];
    const tz = "America/Los_Angeles";
    expect((await loadTaggedResults(secret, ["1a2b3c4d"], factory, { stages, timezone: tz, days: { from: "2026-11-06", to: "2026-11-07" } })).byTag["ig-1a2b3c4d"]).toEqual({ visits: null, leads: 1, sales: 1, revenue: 19.99, steps: [1] });
    expect((await loadTaggedResults(secret, ["1a2b3c4d"], factory, { stages, timezone: tz, days: { from: "2026-10-01", to: "2026-11-05" } })).byTag["ig-1a2b3c4d"]?.steps?.[0] ?? 0).toBe(0);
  });

  it("payments by first touch: from events, and from payment_sources when the company has it", async () => {
    const nov = { from: "2026-11-01", to: "2026-11-30", timezone: "America/Los_Angeles", ownHost: "licena.us" };
    const blank = { src: null, medium: null, campaign: null, content: null, clid: null, ref: null, currency: "USD" };
    const sort = (l: { revenue: number; ref: string | null }[]) => [...l].sort((a, b) => String(a.ref).localeCompare(String(b.ref)));
    // Ann from Google, Dan from an Instagram ad; Tess is a tester.
    expect(sort(await loadPaymentTouches(secret, nov, factory))).toEqual([
      { ...blank, ref: "google.com", buyers: 1, payments: 1, revenue: 19.99 },
      { ...blank, src: "ig-1a2b3c4d", buyers: 1, payments: 1, revenue: 19.99 },
    ]);
    // December: Dan's renewal is money, not a new buyer.
    expect(await loadPaymentTouches(secret, { ...nov, from: "2026-12-01", to: "2026-12-31" }, factory)).toEqual([{ ...blank, src: "ig-1a2b3c4d", buyers: 0, payments: 1, revenue: 19.99 }]);
    await pool.query(`
      create view marketing_intel.payment_sources as
        select * from (values
          ('2026-11-04T18:00:00Z'::timestamptz, 'first', 9.99, 'usd', true, false, null, null, 'Brand', null, 'gclid', 'google.com'),
          ('2026-11-05T18:00:00Z'::timestamptz, 'renewal', 19.99, 'usd', true, false, null, null, 'Brand', null, 'gclid', 'google.com'),
          ('2026-11-05T18:00:00Z'::timestamptz, 'first', 9.99, 'usd', true, true, null, null, null, null, null, null),
          ('2026-11-05T18:00:00Z'::timestamptz, 'first', 9.99, 'usd', false, false, null, null, null, null, null, null)
        ) v(paid_at, payment_kind, amount, currency, livemode, is_tester, src, utm_medium, utm_campaign, utm_content, clid_src, ref_host);
      grant select on marketing_intel.payment_sources to mi_reader;`);
    try {
      expect(await loadPaymentTouches(secret, nov, factory)).toEqual([{ ...blank, campaign: "Brand", clid: "gclid", ref: "google.com", buyers: 1, payments: 2, revenue: 29.98 }]);
    } finally {
      await pool.query(`drop view marketing_intel.payment_sources`);
    }
  });
});
