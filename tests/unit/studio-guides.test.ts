import { describe, expect, it } from "vitest";
import { afterMetaConnect, metaAccountStates, metaMissing, parseMissing } from "@/lib/studio/guides";
import { historyWindow } from "@/lib/studio/history";

describe("Ad Studio setup guides", () => {
  it("points at the Page step when Facebook shared no Page", () => {
    expect(metaMissing([])).toBe("page");
    expect(metaMissing([{ platform: "meta_ads" }])).toBe("page");
  });
  it("points at the Instagram step when a Page has no linked Instagram", () => {
    expect(metaMissing([{ platform: "facebook_page" }, { platform: "meta_ads" }])).toBe("instagram");
  });
  it("needs nothing when Page and Instagram are both there", () => {
    expect(metaMissing([{ platform: "facebook_page" }, { platform: "instagram" }])).toBeNull();
  });
  it("only accepts known values from the address", () => {
    expect(parseMissing("page")).toBe("page");
    expect(parseMissing("instagram")).toBe("instagram");
    expect(parseMissing("<script>")).toBeNull();
    expect(parseMissing(undefined)).toBeNull();
  });
});

describe("one Facebook connection for reports and posting", () => {
  const conn = (provider_id: string, id: string, status = "connected") => ({ provider_id, mode: "live", status, external_account_id: id, external_account_name: `r-${id}` });
  const chan = (platform: string, external_id: string, status = "connected") => ({ platform, external_id, name: `c-${external_id}`, status });

  it("shows accounts connected before the change (reports and library separately) as one line each", () => {
    expect(metaAccountStates([conn("facebook_page", "1"), conn("instagram", "2"), conn("meta_ads", "act_3"), conn("ga4", "9")], [chan("facebook_page", "1"), chan("instagram", "2"), chan("youtube", "y")])).toEqual([
      { provider: "facebook_page", id: "1", name: "c-1", reports: true, posting: true, expired: false },
      { provider: "instagram", id: "2", name: "c-2", reports: true, posting: true, expired: false },
      { provider: "meta_ads", id: "act_3", name: "r-act_3", reports: true, posting: false, expired: false },
    ]);
  });
  it("an expired sign-in shows as expired; a disconnected account is gone", () => {
    expect(metaAccountStates([conn("facebook_page", "1", "expired")], [chan("facebook_page", "1")])[0]).toMatchObject({ reports: false, expired: true });
    expect(metaAccountStates([], [chan("facebook_page", "1", "expired")])).toEqual([]);
  });
  it("returns to the file being placed, or says what is missing", () => {
    const page = { provider: "facebook_page", publish: true };
    const ig = { provider: "instagram", publish: true };
    expect(afterMetaConnect({ accounts: [page, ig], refused: false, media: "m1" })).toBe("/app/studio/place?media=m1&connected=1");
    expect(afterMetaConnect({ accounts: [page, ig], refused: false, media: null })).toBe("/app/connections/meta?connected=1");
    expect(afterMetaConnect({ accounts: [page], refused: false, media: null })).toBe("/app/connections/meta?missing=instagram");
    expect(afterMetaConnect({ accounts: [page], offered: [page, ig], refused: false, media: null })).toBe("/app/connections/meta?connected=1");
    expect(afterMetaConnect({ accounts: [{ ...page, publish: false }, { ...ig, publish: false }], refused: true, media: "m1" })).toBe("/app/connections/meta?refused=1&media=m1");
  });
});

describe("history window for ad numbers", () => {
  it("is 90 full days up to yesterday in the company's time zone", () => {
    expect(historyWindow(new Date("2026-12-15T03:00:00Z"), "America/Los_Angeles")).toEqual({ from: "2026-09-15", to: "2026-12-13" });
    expect(historyWindow(new Date("2026-12-15T12:00:00Z"), "UTC")).toEqual({ from: "2026-09-16", to: "2026-12-14" });
  });
});
