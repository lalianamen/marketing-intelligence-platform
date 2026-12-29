import { StudioError } from "../studio/http";
import { askReport, MS_SCOPES, readReport, refreshMicrosoft, reportNumber, waitReport, type MicrosoftAdsCfg } from "../studio/microsoftApi";
import type { FetchLike } from "./google";
import { type Connector, ConnectorError, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// MICROSOFT ADS (Bing) LIVE connector: spend, impressions, clicks and conversions per campaign and
// day, in the account's own time zone and currency, read only. Microsoft prepares the report for a
// while: when it is not ready in time, its number is remembered and the next look picks it up.
// Status: unit-tested against mocked HTTP; NOT verified live.

const COLUMNS = ["TimePeriod", "AccountName", "CampaignId", "CampaignName", "CurrencyCode", "Impressions", "Clicks", "Spend", "ConversionsQualified", "Revenue"];
const WAIT_MS = 60_000;
const LOOK_AGAIN_S = 180;
/** A report asked for longer ago than this is asked for anew. */
const FORGET_MS = 6 * 3600_000;

const CODE = { auth: "auth_expired", permission: "permission_denied", rate: "rate_limited", invalid: "invalid_request", unavailable: "unavailable", not_configured: "not_configured" } as const;

/** Reports write a day as 2026-12-28 or 12/28/2026. */
export function reportDay(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  return m ? `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}` : null;
}

export class MicrosoftAdsConnector implements Connector {
  readonly providerId = "microsoft_ads" as const;
  readonly origin = "microsoft_ads" as const;
  readonly mode = "live" as const;
  readonly requiredScopes: readonly string[] = MS_SCOPES;
  readonly finalizationDays = 7;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: MicrosoftAdsCfg & { fetch?: FetchLike }) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "microsoft ads: connection has no stored sign-in");
    try {
      return await this.load(ctx, ctx.credentials.refreshToken);
    } catch (err) {
      if (err instanceof StudioError) throw new ConnectorError(CODE[err.kind], err.message);
      throw err;
    }
  }

  private async load(ctx: FetchContext, stored: string): Promise<FetchResult> {
    let apiCalls = 0;
    const real = this.cfg.fetch ?? fetch;
    const f: FetchLike = (url, init) => {
      apiCalls++;
      return real(url, init);
    };
    const signIn = await refreshMicrosoft(f, this.cfg, stored);
    if (signIn.refresh !== stored) await ctx.saveCredentials?.(signIn.refresh);
    const account = { external_id: ctx.externalAccountId, token: signIn.access };
    const { from, to } = ctx.window;

    const state = (await ctx.state?.get()) ?? {};
    const asked = state.microsoft_report as { id: string; from: string; to: string; at: string } | undefined;
    const waiting = asked && asked.from === from && asked.to === to && ctx.now.getTime() - Date.parse(asked.at) < FORGET_MS ? asked : null;
    const id = waiting?.id ?? (await askReport(f, this.cfg, account, { from, to, daily: true, columns: COLUMNS }));
    let rows: Record<string, string>[] | null;
    try {
      rows = waiting ? await readReport(f, this.cfg, account, id) : await waitReport(f, this.cfg, account, id, WAIT_MS, 3000);
    } catch (err) {
      // A report that broke must not be asked about again.
      if (waiting) await ctx.state?.set({ ...state, microsoft_report: null });
      throw err;
    }
    if (!rows) {
      await ctx.state?.set({ ...state, microsoft_report: waiting ?? { id, from, to, at: ctx.now.toISOString() } });
      throw new ConnectorError("report_pending", "microsoft ads: Microsoft is preparing the report; looking again in a few minutes", LOOK_AGAIN_S);
    }
    if (asked) await ctx.state?.set({ ...state, microsoft_report: null });

    const records: ProviderDailyRecord[] = [];
    for (const r of rows) {
      const date = reportDay(r.TimePeriod);
      if (!date || date < from || date > to || !/^\d+$/.test(r.CampaignId ?? "")) continue;
      const n = { impressions: reportNumber(r.Impressions), clicks: reportNumber(r.Clicks), spend: reportNumber(r.Spend), conversions: reportNumber(r.ConversionsQualified), conversion_value: reportNumber(r.Revenue) };
      records.push({
        date, account_id: ctx.externalAccountId, account_name: r.AccountName || null, campaign_id: r.CampaignId!, campaign_name: r.CampaignName || null, currency: r.CurrencyCode || null, timezone: ctx.companyTimezone,
        metrics: { impressions: n.impressions, clicks: n.clicks, spend: n.spend, sessions: null, conversions: n.conversions, conversion_type: "ad_platform_conversion", leads: null, attributed_revenue: n.conversion_value, billed_revenue: null },
        raw: { date, campaign_id: r.CampaignId, campaign_name: r.CampaignName, ...n },
      });
    }
    return { records, apiCalls, complete: true, notes: [] };
  }
}
