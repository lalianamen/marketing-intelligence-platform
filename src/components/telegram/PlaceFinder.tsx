"use client";

import { useState, useTransition } from "react";
import { addPlaceAction, checkLinksAction, searchPlacesAction } from "@/app/app/telegram/actions";
import { useT } from "@/components/I18nProvider";
import { Rich } from "@/components/Rich";
import { Button, Card, Notice } from "@/components/ui";
import { askAdmin, type FoundPlace, isSearchLanguage, openWithText, type SavedPlace, SEARCH_LANGUAGES, type SearchFor, type SearchLanguage, searchQuery } from "@/lib/telegram";
import { PlaceFacts } from "./PlaceFacts";

const input = "mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-[15px]";
const small = "inline-flex min-h-10 items-center justify-center rounded-xl px-3.5 py-2 text-sm font-semibold";

/** Search for groups and channels, or paste known links; every find goes to "My places" or to "Waiting". */
export function PlaceFinder({ places, canSearch, hasBot, adText, start: first }: { places: SavedPlace[]; canSearch: boolean; hasBot: boolean; adText: string; start?: { topic: string; city: string; language: string } }) {
  const t = useT();
  const [topic, setTopic] = useState(first?.topic ?? "");
  const [city, setCity] = useState(first?.city ?? "");
  const [language, setLanguage] = useState<SearchLanguage>(isSearchLanguage(first?.language) ? first.language : "ru");
  const [what, setWhat] = useState<SearchFor>("groups");
  const [links, setLinks] = useState("");
  const [found, setFound] = useState<FoundPlace[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const [job, setJob] = useState<"search" | "links" | "">("");

  const saved = new Map(places.map((p) => [p.username.toLowerCase(), p]));
  const search = () => {
    setJob("search");
    start(async () => {
      setError("");
      const r = await searchPlacesAction({ topic, city, language, what });
      if (!r.ok) return setError(r.error);
      setFound(r.places);
      setNotes([
        ...(r.cost > 0 ? [t("This search cost ${n} from your DataForSEO balance.", { n: r.cost.toFixed(3) })] : []),
        ...(r.unread && hasBot ? [t("Telegram did not answer about some places: open them to see the rules.")] : []),
      ]);
    });
  };
  const check = () => {
    setJob("links");
    start(async () => {
      setError("");
      const r = await checkLinksAction(links);
      if (!r.ok) return setError(r.error);
      setFound(r.places);
      setNotes(r.bad.length ? [t("Not found or not public: {list}", { list: r.bad.join(", ") })] : []);
    });
  };
  const add = (p: FoundPlace, allowed: boolean) =>
    start(async () => {
      const r = await addPlaceAction(p, allowed);
      setError(r.ok ? "" : r.error);
    });

  return (
    <Card title={t("Find places")}>
      <div className="space-y-4" data-testid="tg-finder">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-medium text-gray-800">
              {t("Topic")}
              <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={80} placeholder={t("construction, work, our people in LA…")} className={input} />
            </label>
            <label className="block text-sm font-medium text-gray-800">
              {t("City or country")} <span className="font-normal text-gray-500">{t("(optional)")}</span>
              <input value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} placeholder={t("Los Angeles")} className={input} />
            </label>
            <label className="block text-sm font-medium text-gray-800">
              {t("Language of the group")}
              <select value={language} onChange={(e) => setLanguage(e.target.value as SearchLanguage)} className={input}>
                {Object.entries(SEARCH_LANGUAGES).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="grid gap-2 text-sm sm:grid-cols-2">
            <legend className="sr-only">{t("What to look for")}</legend>
            <label className="flex cursor-pointer items-start gap-2 rounded-xl p-3 ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
              <input type="radio" name="tg-what" checked={what === "groups"} onChange={() => setWhat("groups")} className="mt-0.5" />
              <span><b>{t("Groups with ads")}</b><br /><span className="text-gray-600">{t("Members post themselves, often for free.")}</span></span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 rounded-xl p-3 ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
              <input type="radio" name="tg-what" checked={what === "channels"} onChange={() => setWhat("channels")} className="mt-0.5" />
              <span><b>{t("Channels")}</b><br /><span className="text-gray-600">{t("Only the admin posts: you ask them first, often it is paid.")}</span></span>
            </label>
          </fieldset>
          {canSearch ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy || topic.trim().length < 2}>{busy && job === "search" ? t("Searching…") : t("Find")}</Button>
              <span className="text-xs text-gray-500">{t("About 2–4 cents a search from your DataForSEO balance.")}</span>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl bg-gray-50 p-3 text-sm text-gray-700" data-testid="tg-no-search">
              <p><Rich text={t("Search inside the platform uses your DataForSEO account, about 2–4 cents each time: [connect it](/app/rank). Or search in Google for free and paste the links below.")} /></p>
              <a
                href={`https://www.google.com/search?q=${encodeURIComponent(searchQuery(topic, city, language, what))}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`${small} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`}
              >
                {t("Search in Google")} ↗
              </a>
            </div>
          )}
        </form>

        <details className="rounded-xl border border-gray-200 px-3 text-sm" data-testid="tg-links">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-700">{t("I know the place: add by link")}</summary>
          <div className="space-y-2 pb-3">
            <textarea aria-label={t("Links to groups and channels")} value={links} onChange={(e) => setLinks(e.target.value)} rows={2} maxLength={5000} placeholder={"t.me/name\n@name"} className={input} />
            <button type="button" disabled={busy || !links.trim()} onClick={check} className={`${small} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50`}>{busy && job === "links" ? t("Checking…") : t("Check")}</button>
          </div>
        </details>

        {error && <Notice tone="red">{t(error)}</Notice>}
        {found && (
          <div className="space-y-3" data-testid="tg-found">
            {!hasBot && found.length > 0 && <Notice tone="amber">{t("Connect your channel's bot in “My places”: then the size of each place, its rules and prices show up here too.")}</Notice>}
            {notes.map((n) => <p key={n} className="text-xs text-gray-500">{n}</p>)}
            {found.length === 0 && <p className="text-sm text-gray-600">{t("Nothing found. Try a simpler topic, no city or another language.")}</p>}
            <ul className="space-y-3">
              {found.map((p) => {
                const have = saved.get(p.username.toLowerCase());
                const admin = p.terms.contacts[0];
                const question = askAdmin(adText.trim().slice(0, 1500), p.title);
                return (
                  <li key={p.username} className="space-y-2 rounded-xl border border-gray-200 p-3 text-sm" data-testid="tg-result">
                    <PlaceFacts p={p} />
                    {p.about && <p className="line-clamp-3 whitespace-pre-line text-gray-600">{p.about}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      {have?.allowed ? (
                        <span className="font-medium text-green-700">✓ {t("In “My places”")}</span>
                      ) : (
                        <>
                          {p.kind !== "channel" && p.terms.stance !== "no" && (
                            <button type="button" disabled={busy} onClick={() => add(p, true)} className={`${small} bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50`}>{t("Ads are allowed here: add")}</button>
                          )}
                          {have ? <span className="font-medium text-amber-800">{t("Waiting for an answer")}</span> : p.kind === "group" ? null : admin ? (
                            <a href={openWithText(admin, question)} target="_blank" rel="noopener noreferrer" onClick={() => add(p, false)} className={`${small} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`}>
                              {t("Ask the admin")} @{admin} ↗
                            </a>
                          ) : (
                            <button type="button" disabled={busy} onClick={() => add(p, false)} className={`${small} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`}>{t("I will ask the admin: put on the waiting list")}</button>
                          )}
                        </>
                      )}
                      <a href={`https://t.me/${p.username}`} target="_blank" rel="noopener noreferrer" className="px-1 py-2 font-medium text-brand-700 hover:underline">{t("Open and read the rules")} ↗</a>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
