import type { BusinessType } from "../businessTypes";
import { tk } from "../i18n";
import type { TradeId } from "../studio/clickPrice";

// Kinds of business the platform recognises on a website without AI, each with the services people
// look for. A service's name is also the search phrase of the first ad, so it is in plain English.

export interface KindService {
  /** "AC repair": shown translated, used in the ad as it is. */
  name: string;
  /** How a site may say it. */
  on: RegExp;
}
export interface BusinessKind {
  label: string;
  type: BusinessType;
  trade: TradeId;
  /** For the company's settings and the AI notes. */
  industry: string;
  /** Words that give the business away. */
  on: RegExp;
  services: KindService[];
}

const s = (name: string, on: RegExp): KindService => ({ name, on });

export const KINDS = {
  hvac: {
    label: tk("Air conditioning and heating"), type: "local_service", trade: "home", industry: "HVAC services", on: /\bhvac\b|air[ -]condition|heating (and|&) (air|cooling)|\bfurnace/gi,
    services: [s(tk("AC repair"), /\b(ac|a\/c|air[ -]condition(ing|er)s?) (unit )?(repair|service)|repair.{0,20}air[ -]condition/gi), s(tk("AC installation"), /\b(ac|a\/c|air[ -]condition(ing|er)s?) (unit )?(install|replace)|install.{0,20}air[ -]condition/gi), s(tk("Heating repair"), /heat(ing|er) (system )?(repair|service)/gi), s(tk("Furnace repair"), /furnace/gi), s(tk("Heat pump installation"), /heat pump/gi), s(tk("Mini split installation"), /mini[ -]?split|ductless/gi), s(tk("Duct cleaning"), /(air )?ducts? cleaning|duct ?work/gi), s(tk("HVAC maintenance"), /(hvac|ac|seasonal|preventive) (maintenance|tune[ -]?up)/gi)],
  },
  plumbing: {
    label: tk("Plumbing"), type: "local_service", trade: "home", industry: "Plumbing", on: /\bplumb(er|ers|ing)\b/gi,
    services: [s(tk("Plumber"), /\bplumb(er|ers|ing)\b/gi), s(tk("Drain cleaning"), /drain|clog/gi), s(tk("Water heater repair"), /water heater/gi), s(tk("Leak repair"), /\bleak/gi), s(tk("Sewer line repair"), /sewer/gi), s(tk("Emergency plumber"), /emergency/gi)],
  },
  electrical: {
    label: tk("Electrician"), type: "local_service", trade: "home", industry: "Electrical services", on: /\belectrician|electrical (contractor|service|repair)/gi,
    services: [s(tk("Electrician"), /\belectrician/gi), s(tk("Electrical panel upgrade"), /panel/gi), s(tk("EV charger installation"), /\bev\b|charger|charging/gi), s(tk("Lighting installation"), /\blighting/gi), s(tk("Electrical repair"), /electrical repair|outlet|rewir/gi)],
  },
  roofing: {
    label: tk("Roofing"), type: "local_service", trade: "home", industry: "Roofing", on: /\broof(ing|er|ers)\b/gi,
    services: [s(tk("Roof repair"), /roof(ing)? repair|repair.{0,15}roof/gi), s(tk("Roof replacement"), /roof(ing)? (replac|install)|new roof|re-?roof/gi), s(tk("Roof inspection"), /roof inspection/gi), s(tk("Gutter installation"), /gutter/gi)],
  },
  remodeling: {
    label: tk("Remodeling and construction"), type: "local_service", trade: "home", industry: "Remodeling and construction", on: /\bremodel|renovation|general contractor|home builder|construction (company|services)/gi,
    services: [s(tk("Kitchen remodeling"), /kitchen/gi), s(tk("Bathroom remodeling"), /bath(room)?/gi), s(tk("Home remodeling"), /(home|house|whole).{0,12}(remodel|renovation)/gi), s(tk("Room addition"), /addition/gi), s(tk("ADU construction"), /\badus?\b|accessory dwelling|garage conversion/gi), s(tk("General contractor"), /general contractor/gi)],
  },
  painting: {
    label: tk("Painting"), type: "local_service", trade: "home", industry: "Painting contractor", on: /\b(house|interior|exterior|residential|commercial) paint(ing|ers?)|painting (contractor|company|services)/gi,
    services: [s(tk("House painting"), /house paint|residential paint/gi), s(tk("Interior painting"), /interior/gi), s(tk("Exterior painting"), /exterior/gi), s(tk("Cabinet painting"), /cabinet/gi)],
  },
  flooring: {
    label: tk("Flooring and tile"), type: "local_service", trade: "home", industry: "Flooring", on: /\bflooring\b|hardwood floor|tile install/gi,
    services: [s(tk("Flooring installation"), /floor(ing)? install|install.{0,15}floor/gi), s(tk("Hardwood floor refinishing"), /refinish|sanding/gi), s(tk("Tile installation"), /\btiles?\b/gi), s(tk("Laminate flooring installation"), /laminate|vinyl/gi)],
  },
  handyman: {
    label: tk("Handyman"), type: "local_service", trade: "home", industry: "Handyman services", on: /\bhandy ?man|handyperson/gi,
    services: [s(tk("Handyman"), /handy ?man/gi), s(tk("Drywall repair"), /drywall/gi), s(tk("Furniture assembly"), /assembl/gi), s(tk("TV mounting"), /mount/gi), s(tk("Door installation"), /\bdoors?\b/gi)],
  },
  cleaning: {
    label: tk("Cleaning"), type: "local_service", trade: "home", industry: "Cleaning services", on: /\b(house|home|office|commercial|residential|deep) cleaning|maid service|janitorial|cleaning (company|service)/gi,
    services: [s(tk("House cleaning"), /(house|home|residential) cleaning|maid/gi), s(tk("Deep cleaning"), /deep clean/gi), s(tk("Office cleaning"), /office|commercial|janitorial/gi), s(tk("Move out cleaning"), /move[ -](in|out)/gi), s(tk("Carpet cleaning"), /carpet/gi), s(tk("Window cleaning"), /window/gi)],
  },
  landscaping: {
    label: tk("Landscaping and garden"), type: "local_service", trade: "home", industry: "Landscaping", on: /\blandscap|lawn (care|service)|gardening|tree (service|trimming|removal)/gi,
    services: [s(tk("Landscaping"), /landscap/gi), s(tk("Lawn care"), /lawn|mowing/gi), s(tk("Tree trimming"), /tree (trim|prun|service)/gi), s(tk("Tree removal"), /tree removal|stump/gi), s(tk("Sprinkler repair"), /sprinkler|irrigation/gi), s(tk("Artificial grass installation"), /artificial (grass|turf)|synthetic/gi)],
  },
  garage_doors: {
    label: tk("Garage doors and gates"), type: "local_service", trade: "home", industry: "Garage doors", on: /\bgarage doors?\b|gate (repair|install)/gi,
    services: [s(tk("Garage door repair"), /garage door (repair|service|spring)|spring/gi), s(tk("Garage door installation"), /garage door (install|replace)|new garage door/gi), s(tk("Garage door opener repair"), /opener/gi), s(tk("Gate repair"), /\bgates?\b/gi)],
  },
  locksmith: {
    label: tk("Locksmith"), type: "local_service", trade: "home", industry: "Locksmith", on: /\blocksmith/gi,
    services: [s(tk("Locksmith"), /locksmith/gi), s(tk("Lock change"), /(lock|re-?key).{0,12}(change|install|replace)|re-?key/gi), s(tk("Car lockout"), /car|auto|lock ?out/gi)],
  },
  pest: {
    label: tk("Pest control"), type: "local_service", trade: "home", industry: "Pest control", on: /\bpest (control|management)|exterminat|termite/gi,
    services: [s(tk("Pest control"), /pest/gi), s(tk("Termite treatment"), /termite/gi), s(tk("Rodent control"), /rodent|\brats?\b|mice/gi), s(tk("Bed bug treatment"), /bed ?bug/gi)],
  },
  appliance: {
    label: tk("Appliance repair"), type: "local_service", trade: "home", industry: "Appliance repair", on: /\bappliance (repair|service)/gi,
    services: [s(tk("Appliance repair"), /appliance/gi), s(tk("Refrigerator repair"), /refrigerator|fridge/gi), s(tk("Washer repair"), /washer|washing machine/gi), s(tk("Dryer repair"), /\bdryer/gi), s(tk("Dishwasher repair"), /dishwasher/gi), s(tk("Oven repair"), /\boven|stove|range\b/gi)],
  },
  pool: {
    label: tk("Pools"), type: "local_service", trade: "home", industry: "Pool service", on: /\b(swimming )?pool (service|cleaning|repair|maintenance|builder)/gi,
    services: [s(tk("Pool cleaning"), /pool (clean|maint|service)/gi), s(tk("Pool repair"), /pool (repair|equipment)|pump|leak/gi), s(tk("Pool remodeling"), /resurfac|replaster|pool remodel/gi)],
  },
  moving: {
    label: tk("Moving"), type: "local_service", trade: "personal", industry: "Moving company", on: /\bmovers\b|moving (company|services?)|relocation/gi,
    services: [s(tk("Local movers"), /local mov|residential mov|movers/gi), s(tk("Long distance movers"), /long[ -]distance|interstate/gi), s(tk("Packing services"), /packing/gi), s(tk("Office movers"), /office|commercial/gi), s(tk("Junk removal"), /junk|haul/gi)],
  },
  body_shop: {
    label: tk("Auto body shop"), type: "local_service", trade: "auto_repair", industry: "Auto body shop", on: /\b(auto ?body|body ?shop|collision|paintless dent)/gi,
    services: [s(tk("Auto body repair"), /auto ?body|body ?shop|body (work|repair)/gi), s(tk("Collision repair"), /collision/gi), s(tk("Car painting"), /paint/gi), s(tk("Dent repair"), /\bdents?\b/gi), s(tk("Bumper repair"), /bumper/gi)],
  },
  auto_repair: {
    label: tk("Car repair"), type: "local_service", trade: "auto_repair", industry: "Auto repair", on: /\b(auto|car|automotive) (repair|service|mechanic)|\bmechanics?\b|smog check/gi,
    services: [s(tk("Auto repair"), /(auto|car|automotive) (repair|service)|mechanic/gi), s(tk("Brake repair"), /\bbrakes?\b/gi), s(tk("Oil change"), /oil change/gi), s(tk("Transmission repair"), /transmission/gi), s(tk("Car AC repair"), /(auto|car|vehicle) (ac|a\/c|air)/gi), s(tk("Smog check"), /smog/gi), s(tk("Tire shop"), /\btires?\b/gi)],
  },
  detailing: {
    label: tk("Car wash and detailing"), type: "local_service", trade: "auto_repair", industry: "Car detailing", on: /\b(car|auto|mobile) (wash|detailing)|ceramic coating/gi,
    services: [s(tk("Car detailing"), /detailing/gi), s(tk("Mobile car detailing"), /mobile/gi), s(tk("Ceramic coating"), /ceramic/gi), s(tk("Window tinting"), /tint/gi), s(tk("Car wash"), /car wash/gi)],
  },
  towing: {
    label: tk("Towing"), type: "local_service", trade: "auto_repair", industry: "Towing", on: /\btowing|tow truck|roadside assist/gi,
    services: [s(tk("Towing service"), /\btow/gi), s(tk("Roadside assistance"), /roadside/gi), s(tk("Jump start service"), /jump ?start|battery/gi)],
  },
  beauty: {
    label: tk("Beauty salon"), type: "retail_store", trade: "beauty", industry: "Beauty salon", on: /\b(hair|nail|beauty) salon|barber ?shop|\bbarbers?\b|\bmed ?spa\b|day spa|eyelash|manicure/gi,
    services: [s(tk("Hair salon"), /hair/gi), s(tk("Nail salon"), /nail|manicure|pedicure/gi), s(tk("Barber shop"), /barber/gi), s(tk("Facial treatment"), /facial/gi), s(tk("Eyelash extensions"), /lash/gi), s(tk("Massage"), /massage/gi), s(tk("Laser hair removal"), /laser/gi)],
  },
  dental: {
    label: tk("Dentist"), type: "local_service", trade: "dental", industry: "Dental clinic", on: /\bdentist|dental|orthodont/gi,
    services: [s(tk("Dentist"), /dentist|dental/gi), s(tk("Teeth cleaning"), /cleaning/gi), s(tk("Dental implants"), /implant/gi), s(tk("Teeth whitening"), /whiten/gi), s(tk("Braces"), /braces|invisalign|aligner|orthodont/gi), s(tk("Emergency dentist"), /emergency/gi)],
  },
  legal: {
    label: tk("Lawyer"), type: "local_service", trade: "legal", industry: "Law firm", on: /\battorneys?\b|law (firm|office)|\blawyers?\b/gi,
    services: [s(tk("Personal injury lawyer"), /personal injury|accident/gi), s(tk("Immigration lawyer"), /immigration/gi), s(tk("Family lawyer"), /family law|divorce|custody/gi), s(tk("Criminal defense lawyer"), /criminal|\bdui\b/gi), s(tk("Estate planning lawyer"), /estate plan|probate|trusts/gi), s(tk("Business lawyer"), /business law|corporate/gi)],
  },
  accounting: {
    label: tk("Taxes and accounting"), type: "local_service", trade: "finance", industry: "Tax and accounting", on: /\b(tax (preparation|service|return)|bookkeep|accounting|accountant|\bcpa\b)/gi,
    services: [s(tk("Tax preparation"), /\btax/gi), s(tk("Bookkeeping services"), /bookkeep/gi), s(tk("Small business accountant"), /account/gi), s(tk("Payroll services"), /payroll/gi)],
  },
  real_estate: {
    label: tk("Real estate"), type: "local_service", trade: "real_estate", industry: "Real estate", on: /\brealtor|real estate (agent|broker|agency)|property management/gi,
    services: [s(tk("Real estate agent"), /realtor|real estate/gi), s(tk("Property management"), /property manage/gi), s(tk("Sell my house"), /sell (your|my|a) (home|house)|listing/gi)],
  },
  food: {
    label: tk("Restaurant, cafe, catering"), type: "retail_store", trade: "restaurants", industry: "Restaurant", on: /\brestaurant|\bcafe\b|\bcatering|bakery|our menu|order online/gi,
    services: [s(tk("Restaurant"), /restaurant|dine/gi), s(tk("Catering"), /catering/gi), s(tk("Food delivery"), /deliver/gi), s(tk("Banquet hall"), /banquet|private event/gi), s(tk("Bakery"), /baker|cakes?\b/gi)],
  },
  fitness: {
    label: tk("Fitness and sports"), type: "retail_store", trade: "health", industry: "Fitness", on: /\bgym\b|personal train|yoga|pilates|martial arts|jiu[ -]jitsu|boxing/gi,
    services: [s(tk("Gym"), /\bgym\b|fitness/gi), s(tk("Personal trainer"), /personal train/gi), s(tk("Yoga classes"), /yoga/gi), s(tk("Pilates classes"), /pilates/gi), s(tk("Martial arts classes"), /martial|jiu|karate|taekwondo/gi)],
  },
  events: {
    label: tk("Photo, video and events"), type: "local_service", trade: "arts", industry: "Photography and events", on: /\bphotograph(y|er)|videograph|event plan|party rental|\bdj\b/gi,
    services: [s(tk("Wedding photographer"), /wedding/gi), s(tk("Event photographer"), /photograph/gi), s(tk("Videographer"), /video/gi), s(tk("Party rentals"), /rental/gi), s(tk("Event planner"), /event plan/gi)],
  },
  store: { label: tk("Online store"), type: "ecommerce", trade: "shopping", industry: "Online store", on: /add to cart|shopping cart|free shipping|shop now|checkout/gi, services: [] },
  online: { label: tk("Online service, app or course"), type: "digital_products", trade: "business", industry: "Online service", on: /practice (test|exam|question)s?|exam prep|study guide|online (course|class|training)s?|free trial|sign up free|start (for )?free|\bsaas\b|software|our app|per month/gi, services: [] },
  local_other: { label: tk("Other local business"), type: "local_service", trade: "all", industry: "Local service", on: /(?!)/g, services: [] },
  other: { label: tk("Something else"), type: "other", trade: "all", industry: "", on: /(?!)/g, services: [] },
} as const satisfies Record<string, BusinessKind>;
export type KindId = keyof typeof KINDS;
export const KIND_IDS = Object.keys(KINDS) as KindId[];
export const isKind = (v: unknown): v is KindId => typeof v === "string" && Object.hasOwn(KINDS, v);
export const kindOf = (id: KindId): BusinessKind => KINDS[id];
/** Works in an area: cities and calls matter. An online store or service sells everywhere. */
export const isLocalKind = (id: KindId): boolean => ["local_service", "retail_store"].includes(KINDS[id].type);

/** What a page says, by weight: its name and headings say more than a word in the text. */
export interface SaidText {
  /** Title, description, headings. */
  strong: string;
  /** Words of the links. */
  links: string;
  text: string;
}

const hits = (re: RegExp, s: string, most: number) => Math.min(most, (s.match(re) ?? []).length);
const score = (re: RegExp, x: SaidText) => hits(re, x.strong, 5) * 5 + hits(re, x.links, 4) * 2 + hits(re, x.text, 6);

/** The kind of business a site tells about; null when nothing says it clearly. */
export function guessKind(x: SaidText): KindId | null {
  const ranked = KIND_IDS.map((id) => ({ id, n: score(KINDS[id].on, x) })).sort((a, b) => b.n - a.n);
  return ranked[0]!.n >= 4 ? ranked[0]!.id : null;
}

/** The services of this kind the site names, the most visible first. */
export function guessServices(id: KindId, x: SaidText): string[] {
  return kindOf(id).services.map((v) => ({ name: v.name, n: score(v.on, x) })).filter((v) => v.n > 0).sort((a, b) => b.n - a.n).map((v) => v.name);
}
