import { getT } from "@/server/i18n";
import { PLATFORMS, type StudioPlatform } from "@/lib/studio/platforms";
import {
  GOOGLE_BUTTONS,
  GOOGLE_CATEGORIES,
  optionFields,
  TIKTOK_PRIVACY,
  X_REPLIES,
  YOUTUBE_CATEGORIES,
  type PostOptions,
} from "@/lib/studio/postOptions";
import { optName } from "@/lib/studio/placeForm";

const input =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

// A channel's own post settings (the gear in Place, and its defaults in Connectors).
export async function PostOptionFields({
  account,
  platform,
  defaults,
  playlists,
  withText = true,
  video = false,
}: {
  account: string;
  platform: StudioPlatform;
  defaults: PostOptions;
  playlists: { id: string; title: string }[];
  /** false on the defaults page: no own title/text there. */
  withText?: boolean;
  /** The file is a video: Google Business Profile takes those for the gallery only. */
  video?: boolean;
}) {
  const t = await getT();
  // X has its own text field right under the tick (XText).
  const fields = optionFields(platform).filter(
    (f) => (withText && !(platform === "x_twitter" && f === "caption")) || (f !== "caption" && f !== "title"),
  );
  return (
    <>
      <input type="hidden" name={optName(account, "_seen")} value="1" />
      {fields.includes("title") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">
            {t("Own title")}{" "}
            <span className="font-normal text-gray-500">
              {t("(empty = the shared title)")}
            </span>
          </span>
          <input
            name={optName(account, "title")}
            maxLength={100}
            className={input}
          />
        </label>
      )}
      {fields.includes("caption") && (
        <label className="block lg:col-span-2">
          <span className="text-xs font-medium text-gray-700">
            {t("Own text")}{" "}
            <span className="font-normal text-gray-500">
              {t("(empty = the shared text)")}
            </span>
          </span>
          <textarea
            name={optName(account, "caption")}
            rows={2}
            maxLength={5000}
            className={input}
          />
        </label>
      )}
      {fields.includes("privacy") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">
            {t("Who can watch")}
          </span>
          <select
            name={optName(account, "privacy")}
            defaultValue={defaults.privacy ?? "public"}
            className={input}
          >
            <option value="public">{t("Public")}</option>
            <option value="unlisted">{t("By link only")}</option>
            <option value="private">{t("Private")}</option>
          </select>
        </label>
      )}
      {fields.includes("playlist") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">
            {t("Add to playlist")}
          </span>
          <select
            name={optName(account, "playlist")}
            defaultValue={defaults.playlist ?? ""}
            className={input}
          >
            <option value="">—</option>
            {playlists.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {fields.includes("tags") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">
            {t("Tags, comma separated")}
          </span>
          <input
            name={optName(account, "tags")}
            defaultValue={defaults.tags ?? ""}
            maxLength={450}
            placeholder="hvac, ac repair, los angeles"
            className={input}
          />
        </label>
      )}
      {fields.includes("category") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">
            {t("Category")}
          </span>
          <select
            name={optName(account, "category")}
            defaultValue={defaults.category ?? "22"}
            className={input}
          >
            {YOUTUBE_CATEGORIES.map(([id, label]) => (
              <option key={id} value={id}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
      )}
      {fields.includes("madeForKids") && (
        <label className="flex items-center gap-2 text-xs text-gray-700">
          <input
            type="checkbox"
            name={optName(account, "madeForKids")}
            defaultChecked={defaults.madeForKids ?? false}
          />{" "}
          {t("Made for kids")}
        </label>
      )}
      {fields.includes("tiktokPrivacy") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">
            {t("Who can watch")}
          </span>
          <select
            name={optName(account, "tiktokPrivacy")}
            defaultValue={defaults.tiktokPrivacy ?? "PUBLIC_TO_EVERYONE"}
            className={input}
          >
            {TIKTOK_PRIVACY.map(([v, label]) => (
              <option key={v} value={v}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
      )}
      {fields.includes("xReplies") && (
        <label className="block">
          <span className="text-xs font-medium text-gray-700">{t("Who can reply")}</span>
          <select name={optName(account, "xReplies")} defaultValue={defaults.xReplies ?? "everyone"} className={input}>
            {Object.entries(X_REPLIES).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
          </select>
        </label>
      )}
      {fields.includes("allowComments") && (
        <div className="flex flex-wrap gap-4 text-xs text-gray-700">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              name={optName(account, "allowComments")}
              defaultChecked={defaults.allowComments ?? true}
            />{" "}
            {t("Comments")}
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              name={optName(account, "allowDuet")}
              defaultChecked={defaults.allowDuet ?? true}
            />{" "}
            {t("Duet")}
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              name={optName(account, "allowStitch")}
              defaultChecked={defaults.allowStitch ?? true}
            />{" "}
            {t("Stitch")}
          </label>
        </div>
      )}
      {fields.includes("googleWhere") && (
        <>
          {video ? (
            <p className="text-xs text-gray-600 lg:col-span-2">
              {t("A video goes to the profile's gallery. Google takes up to 30 seconds and 75 MB; the text is not shown with it.")}
            </p>
          ) : (
            <fieldset className="lg:col-span-2">
              <legend className="text-xs font-medium text-gray-700">{t("Where in the profile")}</legend>
              <div className="mt-1 grid gap-2 sm:grid-cols-3">
                {(
                  [
                    ["both", t("Post and gallery"), t("The most views: the post is on top now, the photo stays in the gallery.")],
                    ["post", t("Only a post"), t("For news and offers: text, photo and a button. New posts push it down.")],
                    ["gallery", t("Only the gallery"), t("The photo stays among your photos for good. The text is not shown.")],
                  ] as const
                ).map(([id, label, hint]) => (
                  <label key={id} className="flex items-start gap-2 rounded-lg p-2 ring-1 ring-gray-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
                    <input type="radio" name={optName(account, "googleWhere")} value={id} defaultChecked={(defaults.googleWhere ?? "both") === id} className="mt-0.5" />
                    <span>
                      <span className="block text-sm">{label}</span>
                      <span className="block text-xs text-gray-500">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <label className="block">
            <span className="text-xs font-medium text-gray-700">{t("What is in the picture")}</span>
            <select name={optName(account, "googleCategory")} defaultValue={defaults.googleCategory ?? "ADDITIONAL"} className={input}>
              {Object.entries(GOOGLE_CATEGORIES).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
            </select>
            <span className="mt-1 block text-xs text-gray-500">{t("Google sorts the gallery by it. Your work suits \"At work\".")}</span>
          </label>
          {!video && (
            <div className="space-y-3">
              <label className="block">
                <span className="text-xs font-medium text-gray-700">{t("Button under the post")}</span>
                <select name={optName(account, "googleButton")} defaultValue={defaults.googleButton ?? "NONE"} className={input}>
                  {Object.entries(GOOGLE_BUTTONS).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
                </select>
                <span className="mt-1 block text-xs text-gray-500">{t("\"Call\" dials the number from the profile: best for services. The others open your page.")}</span>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-gray-700">{t("Address the button opens")}</span>
                <input name={optName(account, "googleLink")} defaultValue={defaults.googleLink ?? ""} maxLength={1000} placeholder="https://" className={input} />
                <span className="mt-1 block text-xs text-gray-500">{t("Not needed for \"Call\". Do not write a phone number in the text: Google may reject the post.")}</span>
              </label>
            </div>
          )}
        </>
      )}
      {PLATFORMS[platform].note && (
        <p className="text-xs text-amber-800 lg:col-span-2">
          {t(PLATFORMS[platform].note!)}
        </p>
      )}
    </>
  );
}
