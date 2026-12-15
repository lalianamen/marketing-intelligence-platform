import { getT } from "@/server/i18n";
import { PLATFORMS, type StudioPlatform } from "@/lib/studio/platforms";
import {
  optionFields,
  TIKTOK_PRIVACY,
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
}: {
  account: string;
  platform: StudioPlatform;
  defaults: PostOptions;
  playlists: { id: string; title: string }[];
  /** false on the defaults page: no own title/text there. */
  withText?: boolean;
}) {
  const t = await getT();
  const fields = optionFields(platform).filter(
    (f) => withText || (f !== "caption" && f !== "title"),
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
      {PLATFORMS[platform].note && (
        <p className="text-xs text-amber-800 lg:col-span-2">
          {t(PLATFORMS[platform].note!)}
        </p>
      )}
    </>
  );
}
