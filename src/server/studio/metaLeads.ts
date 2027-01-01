import type { AdOptions } from "@/lib/studio/adOptions";
import type { FetchLike } from "./http";
import { metaGraph, type MetaApp } from "./meta";
import { StudioError } from "./http";

// Request forms inside Facebook and Instagram (Meta: lead ads, Instant Forms).
//   create: POST /{page}/leadgen_forms with the Page's token (pages_manage_ads);
//   read:   GET /{form}/leads with the Page's token (leads_retrieval). Meta keeps leads 90 days.
// Status: checked with fake answers only, never with a real Page.

/** Asked together with ads_management when the person allows requests. */
export const META_LEADS_SCOPES = ["leads_retrieval", "pages_manage_ads"];

/** Meta's own terms for lead ads: accepted once per Page, by a person, on Facebook. */
export const LEAD_TERMS_URL = "https://www.facebook.com/ads/leadgen/tos";

export interface MetaLead {
  id: string;
  created: string;
  platform: string;
  campaign: string;
  answers: { name: string; value: string }[];
}

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
type Hit = Record<string, unknown>;

export async function pageToken(f: FetchLike, app: MetaApp, userToken: string, pageId: string): Promise<string> {
  const token = str((await metaGraph.get(f, app, `/${pageId}`, userToken, { fields: "access_token" })).access_token);
  if (!token) throw new StudioError("permission", "meta: no access to the Facebook Page the ad shows as");
  return token;
}

/** Whether Meta's terms for request forms were accepted for the Page; null when Meta does not say. */
export async function leadTermsAccepted(f: FetchLike, app: MetaApp, userToken: string, pageId: string): Promise<boolean | null> {
  try {
    const v = (await metaGraph.get(f, app, `/${pageId}`, userToken, { fields: "leadgen_tos_accepted" })).leadgen_tos_accepted;
    return typeof v === "boolean" ? v : null;
  } catch {
    return null;
  }
}

/** The form's body: name, phone, e-mail if asked, one question of the owner's. */
export function leadFormBody(x: { name: string; options: AdOptions; privacyUrl: string; site: string | null }): Record<string, unknown> {
  const { leadQuestion: q, leadEmail, leadLang } = x.options;
  return {
    name: x.name.slice(0, 200),
    locale: leadLang,
    questions: [{ type: "FULL_NAME", key: "full_name" }, { type: "PHONE", key: "phone_number" }, ...(leadEmail ? [{ type: "EMAIL", key: "email" }] : []), ...(q ? [{ type: "CUSTOM", key: "need", label: q }] : [])],
    privacy_policy: { url: x.privacyUrl, link_text: THANKS[leadLang].privacy },
    thank_you_page: {
      title: THANKS[leadLang].title,
      body: THANKS[leadLang].body,
      ...(x.site ? { button_type: "VIEW_WEBSITE", button_text: THANKS[leadLang].site, website_url: x.site } : { button_type: "NONE" }),
    },
    ...(x.site ? { follow_up_action_url: x.site } : {}),
  };
}

const THANKS: Record<AdOptions["leadLang"], { title: string; body: string; site: string; privacy: string }> = {
  EN_US: { title: "Thank you!", body: "We got your request and will contact you soon.", site: "Visit website", privacy: "Privacy policy" },
  ES_LA: { title: "¡Gracias!", body: "Recibimos su solicitud y nos pondremos en contacto pronto.", site: "Ver sitio web", privacy: "Política de privacidad" },
  RU_RU: { title: "Спасибо!", body: "Мы получили заявку и скоро свяжемся с вами.", site: "Открыть сайт", privacy: "Политика конфиденциальности" },
};

export async function createLeadForm(f: FetchLike, app: MetaApp, token: string, pageId: string, body: Record<string, unknown>): Promise<string> {
  try {
    const id = str((await metaGraph.post(f, app, `/${pageId}/leadgen_forms`, token, body)).id);
    if (!id) throw new StudioError("unavailable", "meta did not return the request form");
    return id;
  } catch (err) {
    if (err instanceof StudioError && /terms of service|leadgen.?tos|\bToS\b/i.test(err.message)) throw new StudioError("invalid", `meta: first accept Meta's terms for request forms: ${LEAD_TERMS_URL}`);
    throw err;
  }
}

/** Everything people sent through the Page's forms since then, whichever program made the form. */
export async function metaPageLeads(f: FetchLike, app: MetaApp, page: { id: string; token: string }, own: { id: string; page: string }[], since: Date): Promise<MetaLead[]> {
  const ids = new Set(own.filter((o) => o.page === page.id && /^\d+$/.test(o.id)).map((o) => o.id));
  let refused: unknown = null;
  try {
    for await (const h of pages(f, app, `/${page.id}/leadgen_forms`, page.token, { fields: "id", limit: "100" }, 5)) if (/^\d+$/.test(str(h.id))) ids.add(str(h.id));
  } catch (err) {
    refused = err;
  }
  if (ids.size === 0 && refused) throw refused;
  const filtering = JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: Math.floor(since.getTime() / 1000) }]);
  const out: MetaLead[] = [];
  for (const id of ids) {
    const read = async (fields: string) => {
      const list: MetaLead[] = [];
      for await (const h of pages(f, app, `/${id}/leads`, page.token, { fields, filtering, limit: "100" }, 20)) {
        const data = (Array.isArray(h.field_data) ? h.field_data : []) as { name?: string; values?: unknown[] }[];
        list.push({ id: str(h.id), created: str(h.created_time), platform: str(h.platform), campaign: str(h.campaign_name), answers: data.map((d) => ({ name: str(d.name), value: (d.values ?? []).map(str).filter(Boolean).join(", ") })) });
      }
      return list;
    };
    try {
      out.push(...(await read("id,created_time,platform,campaign_name,field_data")));
    } catch (err) {
      // The ad's own fields need access to the ad account; the person's answers do not.
      if (!(err instanceof StudioError) || !["permission", "invalid"].includes(err.kind)) throw err;
      out.push(...(await read("id,created_time,field_data")));
    }
  }
  return out;
}

async function* pages(f: FetchLike, app: MetaApp, path: string, token: string, params: Record<string, string>, max: number): AsyncGenerator<Hit> {
  let after = "";
  for (let i = 0; i < max; i++) {
    const r = await metaGraph.get(f, app, path, token, { ...params, ...(after ? { after } : {}) });
    yield* (r.data as Hit[] | undefined) ?? [];
    const p = r.paging as { next?: string; cursors?: { after?: string } } | undefined;
    after = p?.next ? (p.cursors?.after ?? "") : "";
    if (!after) return;
  }
}
