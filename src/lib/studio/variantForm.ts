import { parseAdOptions, type AdOptions } from "./adOptions";
import { vName } from "./placeForm";
import { parseTargeting, type Targeting } from "./targeting";

/** Who sees the ad and how Meta runs it: one variant's fields of the ad form. */
export interface VariantSettings {
  targeting: Targeting;
  options: AdOptions;
}

export function variantSettings(form: FormData, account: string, i: number): { ok: true; value: VariantSettings } | { ok: false; error: string } {
  const v = (field: string) => String(form.get(vName(account, i, field)) ?? "");
  const all = (field: string) => form.getAll(vName(account, i, field)).map(String);
  const targeting = parseTargeting({
    area: v("area"), places: v("places"), radius: v("radius"), ageMin: v("age_min"), ageMax: v("age_max"), gender: v("gender"),
    languages: all("language"), devices: v("devices"), placementMode: v("placement_mode"), placements: all("placement"),
    scheduleMode: v("schedule_mode"), days: all("day"), fromHour: v("from_hour"), toHour: v("to_hour"),
  });
  if (!targeting.ok) return targeting;
  const options = parseAdOptions({
    pixel: v("pixel"), event: v("event"), messageTo: v("message_to"), button: v("button"), resultPrice: v("result_price"), category: v("category"),
    interests: all("interest"), include: all("audience_in"), exclude: all("audience_out"), excludePlaces: v("places_out"), widen: v("widen"),
    leadQuestion: v("lead_question"), leadEmail: v("lead_email"), leadLang: v("lead_lang"),
  });
  if (!options.ok) return options;
  return { ok: true, value: { targeting: targeting.value, options: options.value } };
}
