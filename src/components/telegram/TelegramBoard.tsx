"use client";

import { useEffect, useState, useTransition } from "react";
import { connectBotAction, disconnectBotAction, markPostedAction, placeResultsAction, postOwnAction, removePlaceAction, saveAdAction, updatePlaceAction } from "@/app/app/telegram/actions";
import { useT } from "@/components/I18nProvider";
import { Rich } from "@/components/Rich";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { adFor, askAdmin, CAPTION_MAX, openWithText, postWay, type SavedPlace, TEXT_MAX } from "@/lib/telegram";
import { copyText } from "./copy";
import { PlaceFacts } from "./PlaceFacts";
import { PlaceFinder } from "./PlaceFinder";

const input = "mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-[15px]";
const small = "inline-flex min-h-10 items-center justify-center rounded-xl px-3.5 py-2 text-sm font-semibold disabled:opacity-50";
const plain = `${small} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`;
const strong = `${small} bg-brand-600 text-white hover:bg-brand-700`;

interface Props {
  manage: boolean;
  settings: { botUsername: string | null; adText: string; adLink: string; adMediaId: string | null };
  places: SavedPlace[];
  media: { id: string; name: string; kind: "image" | "video" }[];
  /** The company's own app stores ?src=. */
  src: boolean;
  canSearch: boolean;
  tz: string;
  /** From "Who do you want to reach?": the search is already filled in. */
  find?: { topic: string; city: string; language: string };
}

export function TelegramBoard({ manage, settings, places, media, src, canSearch, tz, find }: Props) {
  const t = useT();
  const [text, setText] = useState(settings.adText);
  const [link, setLink] = useState(settings.adLink);
  const [mediaId, setMediaId] = useState(settings.adMediaId ?? "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, start] = useTransition();
  /** The ticked places still to visit in this round; null: no round is on. */
  const [round, setRound] = useState<{ left: string[]; done: number; total: number; ownUrl: string | null } | null>(null);
  const [results, setResults] = useState<Awaited<ReturnType<typeof placeResultsAction>>>(null);

  const posted = places.some((p) => p.postedAt);
  useEffect(() => {
    if (!posted) return;
    let live = true;
    placeResultsAction().then((r) => live && setResults(r), () => undefined);
    return () => {
      live = false;
    };
  }, [posted]);

  // The search leads until there is something in the list; it does not move while the page is open.
  const [searchFirst] = useState(() => places.every((p) => p.own));
  const finder = manage && !round && <PlaceFinder places={places} canSearch={canSearch} hasBot={Boolean(settings.botUsername)} adText={text} start={find} />;

  const own = places.find((p) => p.own) ?? null;
  const mine = places.filter((p) => p.allowed || p.own);
  const waiting = places.filter((p) => !p.allowed && !p.own);
  const ownReady = Boolean(own && settings.botUsername);
  const ticked = mine.filter((p) => p.ticked && (!p.own || ownReady));
  const others = ticked.filter((p) => !p.own);
  const ad = { text, link, mediaId };
  const max = mediaId ? CAPTION_MAX : TEXT_MAX;

  const begin = () =>
    start(async () => {
      setError("");
      setSaved(false);
      let ownUrl: string | null = null;
      if (own && ticked.some((p) => p.own)) {
        const r = await postOwnAction(ad);
        if (!r.ok) return setError(r.error);
        ownUrl = r.url;
      } else {
        const r = await saveAdAction(ad);
        if (!r.ok) return setError(r.error);
      }
      setRound({ left: others.map((p) => p.id), done: 0, total: others.length, ownUrl });
    });
  const step = (id: string, done: boolean) => {
    setRound((r) => r && { ...r, left: r.left.filter((x) => x !== id), done: r.done + (done ? 1 : 0) });
    if (done) start(() => markPostedAction(id));
  };
  const current = round ? places.find((p) => p.id === round.left[0]) : undefined;

  return (
    <div className="space-y-5">
      {round && (
        <Card title={t("Placing the ad")}>
          <div className="space-y-4 text-[15px]" data-testid="tg-round">
            {round.ownUrl && (
              <Notice tone="green">
                {t("The ad is in your channel.")} <a href={round.ownUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline">{t("Open")} ↗</a>
              </Notice>
            )}
            {current ? (
              <>
                <p className="text-sm text-gray-600">{t("Place {n} of {total}", { n: round.total - round.left.length + 1, total: round.total })}</p>
                <PlaceFacts p={current} />
                {current.note && <p className="text-sm text-gray-700">📝 {current.note}</p>}
                <Visit p={current} ad={adFor(text, link, current.id, src)} onDone={() => step(current.id, true)} onSkip={() => step(current.id, false)} />
                {mediaId && <p className="text-xs text-gray-500">{t("The picture does not go along with the text. To send the ad with the picture, open the post in your channel, press Forward and choose the chats. Then all of them share your channel's link.")}</p>}
              </>
            ) : (
              <p className="font-medium text-gray-900" data-testid="tg-round-end">
                {round.total > 0 ? t("Done: {n} of {total} places.", { n: round.done, total: round.total }) : t("Done.")} {t("Visits and sales will show next to each place, usually within a day.")}
              </p>
            )}
            <button type="button" onClick={() => setRound(null)} className="text-sm font-medium text-gray-600 hover:underline">{current ? t("Stop here") : t("Close")}</button>
          </div>
        </Card>
      )}

      {searchFirst && finder}

      {manage && !round && (
        <Card title={t("Your ad")}>
          <div className="space-y-3" data-testid="tg-ad">
            <label className="block text-sm font-medium text-gray-800">
              {t("Text")}
              <textarea value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} rows={6} maxLength={TEXT_MAX} placeholder={t("What you offer, for whom, and what to do next.")} className={input} />
            </label>
            <p className={`text-xs ${text.length > max ? "font-medium text-red-700" : "text-gray-500"}`}>{t("{n} of {max} characters", { n: text.length, max })}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-gray-800">
                {t("Your website")}
                <input value={link} onChange={(e) => { setLink(e.target.value); setSaved(false); }} maxLength={400} placeholder="example.com" className={input} />
                <span className="mt-1 block text-xs font-normal text-gray-500">{t("Added to the end when the text has no link. Each place gets its own mark in it, so you see who brings buyers.")}</span>
              </label>
              <label className="block text-sm font-medium text-gray-800">
                {t("Picture or video for your channel")} <span className="font-normal text-gray-500">{t("(optional)")}</span>
                <select value={mediaId} onChange={(e) => { setMediaId(e.target.value); setSaved(false); }} className={input}>
                  <option value="">{t("No picture")}</option>
                  {media.map((m) => <option key={m.id} value={m.id}>{m.kind === "video" ? "🎬 " : "🖼 "}{m.name}</option>)}
                </select>
                <span className="mt-1 block text-xs font-normal text-gray-500">{t("From your Media library.")}</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={busy || !text.trim()} onClick={() => start(async () => { const r = await saveAdAction(ad); setError(r.ok ? "" : r.error); setSaved(r.ok); })} className={plain}>{t("Save")}</button>
              {saved && <span className="text-sm text-green-700">{t("Saved.")}</span>}
            </div>
          </div>
        </Card>
      )}

      {error && <Notice tone="red">{t(error)}</Notice>}

      <Card title={t("My places")}>
        <div className="space-y-4 text-sm" data-testid="tg-places">
          <p className="text-gray-600">{t("Only places where you may post: groups that allow ads and channels whose admin agreed.")}</p>
          {manage && !ownReady && <Connect />}
          <ul className="space-y-3">
            {mine.map((p) => (
              <li key={p.id} className="flex gap-3 rounded-xl border border-gray-200 p-3" data-testid="tg-place">
                <input
                  type="checkbox"
                  aria-label={t("Post to {name}", { name: p.title })}
                  checked={p.ticked && (!p.own || ownReady)}
                  disabled={!manage || busy || Boolean(round) || (p.own && !ownReady)}
                  onChange={(e) => { const ticked = e.target.checked; start(() => updatePlaceAction(p.id, { ticked })); }}
                  className="mt-1 h-5 w-5 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <PlaceFacts p={p} />
                  {p.own ? (
                    <p className="flex flex-wrap items-center gap-2 text-gray-600">
                      <Badge tone="green">{t("Your channel")}</Badge>
                      {ownReady && <span>{t("Posted by your bot @{name}", { name: settings.botUsername! })}</span>}
                      {manage && ownReady && <button type="button" onClick={() => start(() => disconnectBotAction())} className="text-xs font-medium text-red-700 hover:underline">{t("Disconnect the bot")}</button>}
                    </p>
                  ) : manage ? <Note p={p} /> : p.note && <p className="text-gray-700">{p.note}</p>}
                  {p.postedAt && (
                    <p className="flex flex-wrap gap-x-3 gap-y-1 text-gray-700" data-testid="tg-result-line">
                      <span>{t("Posted: {date}", { date: fmtDateTime(p.postedAt, tz) })}</span>
                      {p.postUrl && <a href={p.postUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">{t("Open")} ↗</a>}
                      <Numbers r={results?.byId[p.id]} currency={results?.currency ?? null} />
                    </p>
                  )}
                  {manage && !p.own && <button type="button" disabled={busy} onClick={() => start(() => removePlaceAction(p.id))} className="text-xs font-medium text-red-700 hover:underline">{t("Remove from the list")}</button>}
                </div>
              </li>
            ))}
          </ul>
          {mine.length === 0 && <p className="text-gray-600">{t("The list is empty. Find groups and channels in “Find places”.")}</p>}
          {results && results.problems.length > 0 && <p className="text-xs text-amber-800">{t("Did not answer now: {list}. The numbers may be missing.", { list: results.problems.join(", ") })}</p>}
          {manage && !round && mine.length > 0 && (
            <div className="space-y-2">
              <button type="button" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-600 px-6 py-3 text-base font-semibold text-white hover:bg-brand-700 disabled:opacity-50" data-testid="tg-place-ad" disabled={busy || ticked.length === 0 || !text.trim() || (ticked.some((p) => p.own) && text.length > max)} onClick={begin}>
                {busy ? t("Working…") : t("Place the ad: {n} ticked", { n: ticked.length })}
              </button>
              <p className="text-xs text-gray-500">{t("In your channel the bot posts by itself. The other places open one by one with the text typed in: you only press Send in Telegram.")}</p>
            </div>
          )}
        </div>
      </Card>

      {waiting.length > 0 && (
        <Card title={t("Waiting for an answer")}>
          <ul className="space-y-3 text-sm" data-testid="tg-waiting">
            {waiting.map((p) => (
              <li key={p.id} className="space-y-2 rounded-xl border border-gray-200 p-3">
                <PlaceFacts p={p} />
                {manage && (
                  <>
                    <Note p={p} />
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" disabled={busy} onClick={() => start(() => updatePlaceAction(p.id, { allowed: true, ticked: true }))} className={strong}>{t("The admin agreed: add to my places")}</button>
                      {p.terms.contacts[0] ? (
                        <a href={openWithText(p.terms.contacts[0], askAdmin(text.trim().slice(0, 1500), p.title))} target="_blank" rel="noopener noreferrer" className={plain}>{t("Write to")} @{p.terms.contacts[0]} ↗</a>
                      ) : (
                        <a href={`https://t.me/${p.username}`} target="_blank" rel="noopener noreferrer" className={plain}>{t("Open the channel and find the admin")} ↗</a>
                      )}
                      <CopyButton text={askAdmin(text.trim().slice(0, 1500), p.title)} label={t("Copy the question")} />
                      <button type="button" disabled={busy} onClick={() => start(() => removePlaceAction(p.id))} className="px-1 py-2 text-xs font-medium text-red-700 hover:underline">{t("Refused: remove")}</button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!searchFirst && finder}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={plain}
      onClick={async () => {
        await copyText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? t("Copied ✓") : label}
    </button>
  );
}

/** One stop of the round: open the chat with the text typed in, press Send there, come back. */
function Visit({ p, ad, onDone, onSkip }: { p: SavedPlace; ad: string; onDone: () => void; onSkip: () => void }) {
  const t = useT();
  const way = postWay(p);
  const admin = p.terms.contacts[0];
  return (
    <div className="space-y-3">
      <p className="text-gray-700">
        {way === "group" ? t("The group opens with the text typed in. Join it if you are not a member yet, then press Send.")
          : way === "admin" ? t("In a channel only the admin posts. The chat with them opens with your ad: press Send.")
            : t("In a channel only the admin posts, and the contact is not known. Copy the ad, open the channel and send it to the admin.")}
      </p>
      <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-gray-50 p-3 text-sm text-gray-800" data-testid="tg-ad-text">{ad}</p>
      <div className="flex flex-wrap gap-2">
        <a href={way === "group" ? openWithText(p.username, ad) : way === "admin" ? openWithText(admin!, ad) : `https://t.me/${p.username}`} target="_blank" rel="noopener noreferrer" className={strong} data-testid="tg-open">
          {t("Open in Telegram")} ↗
        </a>
        <CopyButton text={ad} label={t("Copy the text")} />
      </div>
      <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-3">
        <button type="button" onClick={onDone} className={plain} data-testid="tg-done">✓ {t("Sent, next")}</button>
        <button type="button" onClick={onSkip} className="px-2 py-2 text-sm font-medium text-gray-600 hover:underline">{t("Skip")}</button>
      </div>
    </div>
  );
}

function Numbers({ r, currency }: { r: { visits: number | null; sales: number | null; revenue: number | null } | undefined; currency: string | null }) {
  const t = useT();
  if (!r) return null;
  return (
    <>
      {r.visits !== null && <span>{t("Visits: {n}", { n: r.visits })}</span>}
      {r.sales !== null && <span>{t("Buyers: {n}", { n: r.sales })}</span>}
      {r.revenue !== null && r.revenue > 0 && <b className="text-green-700">{fmtMoney(r.revenue, currency)}</b>}
    </>
  );
}

/** The person's own words about the terms; saved when they leave the field. */
function Note({ p }: { p: SavedPlace }) {
  const t = useT();
  const [note, setNote] = useState(p.note);
  return (
    <input
      aria-label={t("Terms, for yourself")}
      value={note}
      maxLength={300}
      onChange={(e) => setNote(e.target.value)}
      onBlur={() => { if (note.trim() !== p.note) void updatePlaceAction(p.id, { note }); }}
      placeholder={t("Terms, for yourself: once a week, $20 a post…")}
      className="block min-h-10 w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm"
    />
  );
}

function Connect() {
  const t = useT();
  const [token, setToken] = useState("");
  const [channel, setChannel] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  return (
    <details className="rounded-xl border border-brand-300 bg-brand-50 px-4" data-testid="tg-connect">
      <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-brand-700">{t("Connect your channel (2 minutes, once, free)")}</summary>
      <form className="space-y-3 pb-4" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await connectBotAction(token, channel); setError(r.ok ? "" : r.error); }); }}>
        <ol className="list-decimal space-y-1 pl-5 text-gray-800">
          <li><Rich text={t("Open [@BotFather](https://t.me/BotFather) in Telegram, send **/newbot** and choose any name. It replies with a key.")} /></li>
          <li>{t("In your channel: Administrators → Add admin → find your bot by its name. Leave “Post messages” on.")}</li>
          <li>{t("Paste the key and the channel's link here.")}</li>
        </ol>
        <label className="block font-medium text-gray-800">{t("Bot key")}<input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} maxLength={150} placeholder="1234567890:AA…" className={input} /></label>
        <label className="block font-medium text-gray-800">{t("Channel link")}<input value={channel} onChange={(e) => setChannel(e.target.value)} maxLength={120} placeholder="t.me/mychannel" className={input} /></label>
        {error && <Notice tone="red">{t(error)}</Notice>}
        <Button disabled={busy || !token.trim() || !channel.trim()}>{busy ? t("Checking…") : t("Check and connect")}</Button>
        <p className="text-xs text-gray-600">{t("The key is stored encrypted and never shown. The bot posts only in your channel and also reads public descriptions of the places you find.")}</p>
      </form>
    </details>
  );
}
