import type { TFunction } from "@/lib/i18n";
import { RULES } from "@/lib/marketplaceRules";
import type { PublishChannel } from "@/lib/publish";

/** One marketplace's limits as a short list (photos, title, tags, price, fees). */
export function RulesList({ channel, t }: { channel: PublishChannel; t: TFunction }) {
  const r = RULES[channel];
  const im = r.images;
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5 text-gray-700">
      <li>{im.min ? t("Photos: {min} to {max}.", { min: im.min, max: im.max }) : t("Photos: up to {max}.", { max: im.max })}</li>
      {im.minPx ? <li>{t("Each photo at least {n} px on the short side.", { n: im.minPx })}</li> : null}
      {im.recommendedPx ? <li>{t("Best {n} px or more.", { n: im.recommendedPx })}</li> : null}
      <li>
        {t("Formats: {list}.", { list: im.formats.join(", ") })}
        {im.maxMB ? ` ${t("Up to {n} MB each.", { n: im.maxMB })}` : ""}
      </li>
      <li>{t("Title: up to {n} characters.", { n: r.titleMax })}</li>
      {r.descriptionMax ? <li>{t("Description: up to {n} characters.", { n: r.descriptionMax.toLocaleString("en-US") })}</li> : null}
      {r.tags ? <li>{t("Tags: up to {n}, each up to {len} characters.", { n: r.tags.max, len: r.tags.length })}</li> : null}
      {r.priceMin !== undefined ? <li>{t("Price: at least {min}.", { min: `$${r.priceMin.toFixed(2)}` })}</li> : null}
      {r.notes.map((n) => (
        <li key={n}>{t(n)}</li>
      ))}
    </ul>
  );
}
