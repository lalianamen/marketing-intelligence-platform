import { AREA_IDS, AREAS, GOALS } from "@/lib/studio/platforms";
import { GOAL_SUPPORT, LANGUAGE_CODES, LANGUAGES, PLACEMENT_IDS, PLACEMENTS, WEEKDAYS, type AdPlatform } from "@/lib/studio/targeting";
import type { AdVariantsLists, AdVariantsText } from "./AdVariants";

type T = (s: string, vars?: Record<string, string | number>) => string;

/** Translated labels and lists (only what this platform can do) for the ad settings form (Place and the defaults page). */
export function adVariantProps(t: T, platform: AdPlatform): { text: AdVariantsText; lists: AdVariantsLists } {
  const text: AdVariantsText = {
    variant: t("Variant"),
    addVariant: t("+ another variant (other place, budget or audience)"),
    remove: t("Remove"),
    budget: t("Budget"),
    budgetType: t("Budget type"),
    perDay: t("per day"),
    total: t("for the whole period"),
    budgetCurrency: t("In the ad account's currency."),
    budgetHint: t("A budget for the whole period needs an end date."),
    start: t("Start"),
    end: t("End"),
    optional: t("(optional)"),
    radius: t("Radius, miles"),
    radiusHint: t("Around a city or \"Around Los Angeles\" (Meta: cities 10–50)."),
    where: t("Where to show"),
    custom: t("Other places: type cities, ZIP codes, states…"),
    places: t("Places, one per line"),
    placesHint: t("City (add the state after a comma if the name repeats), 5-digit ZIP code, state or country. Each ad platform finds them in its own list."),
    goal: t("What should the ad bring?"),
    cheaperHint: t("Cheaper clicks: choose \"Visits to my website\". Views and reach make a view cheaper, not a click."),
    audience: t("Audience and show time: age, gender, language, devices, days and hours"),
    age: t("Age"),
    ageFrom: t("Age from"),
    ageTo: t("Age to"),
    ageHint: t("65 = 65 and older."),
    gender: t("Gender"),
    genderAll: t("All"),
    women: t("Women"),
    men: t("Men"),
    devices: t("Devices"),
    devicesAll: t("All devices"),
    devicesMobile: t("Phones and tablets only"),
    devicesDesktop: t("Computers only"),
    languages: t("Languages"),
    languagesHint: t("(none ticked = any language)"),
    showTime: t("Show time"),
    allTheTime: t("All the time"),
    onlyHours: t("Only on chosen days and hours"),
    from: t("from"),
    to: t("to"),
    showTimeHint: t("In the ad account's time zone. Meta needs a budget for the whole period for this."),
    placements: t("Where the ad appears"),
    auto: t("Automatic (recommended: the platform picks the cheapest places)"),
    choose: t("Choose myself"),
    onlyFacebook: t("Only Facebook"),
    onlyInstagram: t("Only Instagram"),
    saveDefault: t("Save these settings as this ad account's default"),
  };
  const lists: AdVariantsLists = {
    areas: AREA_IDS.map((id) => [id, t(AREAS[id].label)]),
    goals: (Object.keys(GOALS) as (keyof typeof GOALS)[]).filter((g) => GOAL_SUPPORT[g].includes(platform)).map((g) => [g, t(GOALS[g].label), t(GOALS[g].hint)]),
    languages: LANGUAGE_CODES.map((c) => [c, t(LANGUAGES[c].label)]),
    placements: PLACEMENT_IDS.filter((id) => PLACEMENTS[id].platform === platform).map((id) => [id, t(PLACEMENTS[id].label)]),
    weekdays: WEEKDAYS.map(([d, label]) => [d, t(label)]),
  };
  return { text, lists };
}

