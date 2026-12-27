import { describe, expect, it, vi } from "vitest";
vi.mock("@/app/app/actions", () => ({ reloadProblemDaysAction: async () => undefined }));
import { renderToStaticMarkup } from "react-dom/server";
import { DataCheck } from "@/components/DataCheck";
import { TemporarySignIn } from "@/components/TemporarySignIn";
import type { CheckView } from "@/server/checks/view";

const problem: CheckView = {
  connection_id: "c1",
  status: "problem",
  problem_code: "mismatch",
  problem_message: "Numbers don't match GA4 by 3% (sessions, Nov 1 – Nov 9)",
  problem_from: "2026-11-01",
  problem_to: "2026-11-09",
  auto_reload_at: "2026-11-10T12:00:00Z",
  checked_at: "2026-11-10T12:05:00Z",
  source_checked_at: "2026-11-10T12:05:00Z",
};
const props = { connectionId: "c1", providerId: "ga4", companyId: "co", tz: "UTC", back: "/app" };

describe("temporary Google sign-in on the connector card", () => {
  it("says when it stops and offers Reconnect; nothing for a lasting sign-in", () => {
    const html = renderToStaticMarkup(<TemporarySignIn until="2026-12-29T12:00:00Z" reconnect="/api/oauth/google/start?provider=ga4" tz="UTC" />);
    expect(html).toContain("Dec 29, 2026");
    expect(html).toContain("Reconnect</a>");
    expect(renderToStaticMarkup(<TemporarySignIn until={null} reconnect="/x" tz="UTC" />)).toBe("");
  });

  it("Facebook's 60-day sign-in is mentioned only in its last two weeks", () => {
    const card = (now: string) => renderToStaticMarkup(<TemporarySignIn provider="meta_ads" until="2026-12-29T12:00:00Z" now={new Date(now)} reconnect="/x" tz="UTC" />);
    expect(card("2026-12-01T00:00:00Z")).toBe("");
    expect(card("2026-12-20T00:00:00Z")).toContain("Facebook sign-in works until");
  });
});

describe("Bing sign-in reminder on the connector card", () => {
  it("shows only in the last days, and not after a day the sign-in outlived", () => {
    const card = (now: string) => renderToStaticMarkup(<TemporarySignIn provider="bing_webmaster" until="2027-01-26T12:00:00Z" now={new Date(now)} reconnect="/x" tz="UTC" />);
    expect(card("2027-01-10T12:00:00Z")).toBe("");
    expect(card("2027-01-23T12:00:00Z")).toContain("Bing may end a sign-in");
    expect(card("2027-01-27T12:00:00Z")).toBe("");
  });
});

describe("data check on the connector card", () => {
  it("green 'Data verified' with the date of the last check", () => {
    const html = renderToStaticMarkup(<DataCheck {...props} check={{ ...problem, status: "ok", problem_code: null, problem_message: null }} canManage />);
    expect(html).toContain("Data verified");
    expect(html).toContain("Nov 10, 2026");
    expect(html).not.toContain("Reload these days");
  });

  it("a problem shows the plain reason and, for owner/admin/editor, 'Reload these days'", () => {
    const html = renderToStaticMarkup(<DataCheck {...props} check={problem} canManage />);
    expect(html).toContain("Numbers don&#x27;t match GA4 by 3%");
    expect(html).toContain("Reload these days");
  });

  it("a viewer sees the problem but no button", () => {
    const html = renderToStaticMarkup(<DataCheck {...props} check={problem} canManage={false} />);
    expect(html).toContain("Numbers don&#x27;t match GA4 by 3%");
    expect(html).not.toContain("Reload these days");
    expect(html).not.toContain("<form");
  });

  it("an expired sign-in offers Reconnect straight to Google", () => {
    const html = renderToStaticMarkup(<DataCheck {...props} check={{ ...problem, problem_code: "auth_expired", problem_message: "Sign-in expired — reconnect to keep data updating", problem_from: null, problem_to: null }} canManage />);
    expect(html).toContain('href="/api/oauth/google/start?provider=ga4&amp;company=co"');
    expect(html).not.toContain("Reload these days");
  });
});
