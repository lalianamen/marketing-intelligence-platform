import type { WordRow } from "../../lib/studio/adPath";
import type { Days } from "./fileResults";
import { adsDays, adsHeaders, adsIds, adsSearch, googleStudioError, type GoogleAdsCfg } from "./google";
import { WORD_SUFFIX } from "./googleSearch";
import { requestJson, StudioError, type FetchLike } from "./http";

// Words of a Google Search ad that runs: what people typed and what each phrase cost, and the small
// changes behind the advice buttons (exclude a search, pause a phrase, count by phrase) with their undo.

type Account = { external_id: string; token: string };
type Word = Omit<WordRow, "results">;

function campaignOf(ref: string): { id: string; cid: string } {
  const m = /^customers\/(\d{10})\/campaigns\/(\d{1,20})$/.exec(ref);
  if (!m) throw new StudioError("invalid", "google ads: unknown campaign");
  return { cid: m[1]!, id: m[2]! };
}

export interface AdWords {
  words: Word[];
  /** Phrases switched on now. */
  phrasesOn: number;
}

export async function googleAdWords(f: FetchLike, cfg: GoogleAdsCfg, account: Account, ref: string, days: Days): Promise<AdWords> {
  const { cid, login } = adsIds(account.external_id);
  const { id } = campaignOf(ref);
  const ask = (q: string) => adsSearch(f, cfg, account.token, cid, login, q);
  const [typed, phrases, on] = await Promise.all([
    ask(`SELECT search_term_view.search_term, search_term_view.status, segments.keyword.info.text, metrics.clicks, metrics.cost_micros FROM search_term_view WHERE campaign.id = ${id}${adsDays(days)} AND metrics.clicks > 0 ORDER BY metrics.cost_micros DESC LIMIT 200`),
    ask(`SELECT ad_group_criterion.keyword.text, metrics.clicks, metrics.cost_micros FROM keyword_view WHERE campaign.id = ${id}${adsDays(days)} AND ad_group_criterion.status = 'ENABLED' AND metrics.clicks > 0`),
    ask(`SELECT ad_group_criterion.keyword.text FROM ad_group_criterion WHERE campaign.id = ${id} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status = 'ENABLED'`),
  ]);
  const text = (r: { adGroupCriterion?: Record<string, unknown> }) => String((r.adGroupCriterion?.keyword as { text?: string } | undefined)?.text ?? "");
  const rows = new Map<string, Word>();
  const add = (w: Word) => {
    if (!w.text) return;
    const k = `${w.kind}|${w.text.toLowerCase()}|${w.kind === "term" ? w.phrase.toLowerCase() : ""}`;
    const was = rows.get(k);
    rows.set(k, was ? { ...was, clicks: was.clicks + w.clicks, spend: was.spend + w.spend } : w);
  };
  const n = (r: { metrics?: Record<string, unknown> }, k: string) => Number(r.metrics?.[k]) || 0;
  for (const r of typed) {
    const v = r.searchTermView as { searchTerm?: string; status?: string } | undefined;
    if (/EXCLUDED/.test(v?.status ?? "")) continue;
    const phrase = String(((r.segments?.keyword as { info?: { text?: string } } | undefined)?.info?.text) ?? "");
    add({ kind: "term", text: String(v?.searchTerm ?? ""), phrase, clicks: n(r, "clicks"), spend: n(r, "costMicros") / 1_000_000 });
  }
  for (const r of phrases) add({ kind: "phrase", text: text(r), phrase: text(r), clicks: n(r, "clicks"), spend: n(r, "costMicros") / 1_000_000 });
  return { words: mergeTerms([...rows.values()]), phrasesOn: new Set(on.map((r) => text(r).toLowerCase())).size };
}

/** One line per search. Shown for several phrases: it belongs to the one that cost the most. */
function mergeTerms(words: Word[]): Word[] {
  const out = new Map<string, Word & { top: number }>();
  for (const w of words) {
    const k = `${w.kind}|${w.text.toLowerCase()}`;
    const was = out.get(k);
    if (!was) out.set(k, { ...w, top: w.spend });
    else out.set(k, { ...was, clicks: was.clicks + w.clicks, spend: was.spend + w.spend, ...(w.spend > was.top ? { phrase: w.phrase, top: w.spend } : {}) });
  }
  return [...out.values()].map(({ top: _top, ...w }) => w);
}

async function mutate(f: FetchLike, cfg: GoogleAdsCfg, account: Account, mutateOperations: unknown[]): Promise<string[]> {
  const { cid, login } = adsIds(account.external_id);
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`,
    { method: "POST", headers: adsHeaders(cfg, account.token, cid, login), json: { mutateOperations } },
    googleStudioError,
  );
  return ((r.mutateOperationResponses as Record<string, { resourceName?: string }>[] | undefined) ?? []).flatMap((x) => Object.values(x).map((v) => v?.resourceName ?? "")).filter(Boolean);
}

/** The ad is no longer shown for exactly this search. Returns what was added, to undo it. */
export async function excludeTerm(f: FetchLike, cfg: GoogleAdsCfg, account: Account, ref: string, text: string): Promise<string[]> {
  campaignOf(ref);
  return mutate(f, cfg, account, [{ campaignCriterionOperation: { create: { campaign: ref, negative: true, keyword: { text, matchType: "EXACT" } } } }]);
}

/** Pauses a phrase of the ad everywhere it stands. Never the last one: the ad would stop silently. */
export async function pausePhrase(f: FetchLike, cfg: GoogleAdsCfg, account: Account, ref: string, text: string): Promise<string[]> {
  const { cid, login } = adsIds(account.external_id);
  const { id } = campaignOf(ref);
  const rows = await adsSearch(
    f, cfg, account.token, cid, login,
    `SELECT ad_group_criterion.resource_name, ad_group_criterion.keyword.text FROM ad_group_criterion WHERE campaign.id = ${id} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status = 'ENABLED'`,
  );
  const mine = rows.filter((r) => String((r.adGroupCriterion?.keyword as { text?: string } | undefined)?.text ?? "").toLowerCase() === text.toLowerCase()).map((r) => String(r.adGroupCriterion?.resourceName ?? "")).filter(Boolean);
  if (mine.length === 0) throw new StudioError("invalid", "google ads: this phrase is no longer switched on in the ad");
  if (mine.length === rows.length) throw new StudioError("invalid", "google ads: this is the last phrase of the ad. Switch the whole ad off instead");
  await mutate(f, cfg, account, mine.map((resourceName) => ({ adGroupCriterionOperation: { update: { resourceName, status: "PAUSED" }, updateMask: "status" } })));
  return mine;
}

/** Puts back what excludeTerm or pausePhrase did. */
export async function undoWord(f: FetchLike, cfg: GoogleAdsCfg, account: Account, kind: "term" | "phrase", refs: string[]): Promise<void> {
  const { cid } = adsIds(account.external_id);
  const ours = refs.filter((r) => r.startsWith(`customers/${cid}/${kind === "term" ? "campaignCriteria" : "adGroupCriteria"}/`));
  if (ours.length === 0) throw new StudioError("invalid", "google ads: nothing to put back");
  await mutate(f, cfg, account, ours.map((resourceName) => (kind === "term" ? { campaignCriterionOperation: { remove: resourceName } } : { adGroupCriterionOperation: { update: { resourceName, status: "ENABLED" }, updateMask: "status" } })));
}

/** From now on the links of this ad carry the phrase. A suffix the person set up in Google Ads stays. */
export async function countByPhrase(f: FetchLike, cfg: GoogleAdsCfg, account: Account, ref: string): Promise<void> {
  const { cid, login } = adsIds(account.external_id);
  const { id } = campaignOf(ref);
  const was = String((await adsSearch(f, cfg, account.token, cid, login, `SELECT campaign.final_url_suffix FROM campaign WHERE campaign.id = ${id}`))[0]?.campaign?.finalUrlSuffix ?? "");
  if (/(^|&)utm_term=/.test(was)) {
    if (was.split("&").includes(WORD_SUFFIX)) return;
    throw new StudioError("invalid", "google ads: this ad already sends its own utm_term. Change it in Google Ads");
  }
  await mutate(f, cfg, account, [{ campaignOperation: { update: { resourceName: ref, finalUrlSuffix: was ? `${was}&${WORD_SUFFIX}` : WORD_SUFFIX }, updateMask: "final_url_suffix" } }]);
}
