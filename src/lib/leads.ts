import { tk } from "./i18n";

// Requests and calls in one list: shared words and small rules (no secrets here).

export type LeadSource = "form" | "manual" | "callrail" | "google_lsa" | "meta_form";
export type LeadKind = "call" | "form" | "message" | "booking";
export type LeadStatus = "new" | "talking" | "booked" | "won" | "lost";

export const LEAD_STATUSES = ["new", "talking", "booked", "won", "lost"] as const satisfies readonly LeadStatus[];
export const isLeadStatus = (v: unknown): v is LeadStatus => (LEAD_STATUSES as readonly unknown[]).includes(v);

export const STATUS_LABEL: Record<LeadStatus, string> = {
  new: tk("Waiting for an answer"),
  talking: tk("In progress"),
  booked: tk("Booked"),
  won: tk("Paid"),
  lost: tk("Did not work out"),
};

export const KIND_LABEL: Record<LeadKind, string> = {
  call: tk("Phone call"),
  form: tk("Request"),
  message: tk("Message"),
  booking: tk("Booking"),
};

/** What the list is called by when the source gave no channel of its own. */
export const SOURCE_LABEL: Record<LeadSource, string> = {
  form: tk("My request page"),
  manual: tk("Added by hand"),
  callrail: tk("Call (CallRail)"),
  google_lsa: tk("Google Local Services"),
  meta_form: tk("Facebook and Instagram"),
};

/** Where the link to the request page is put: each place has its own ending, so it is clear who came from where. */
export const FORM_PLACES = {
  instagram: "Instagram",
  facebook: "Facebook",
  google: "Google Maps",
  yelp: "Yelp",
  site: tk("My website"),
  card: tk("Business card or flyer"),
} as const;
export type FormPlace = keyof typeof FORM_PLACES;
/** Also where the platform's own ads lead to the page from; these links are not handed out. */
export const FORM_SOURCES = { ...FORM_PLACES, google_ads: "Google Ads" } as const;
export type FormSource = keyof typeof FORM_SOURCES;
export const formPlace = (v: unknown): FormSource | null => (typeof v === "string" && Object.hasOwn(FORM_SOURCES, v) ? (v as FormSource) : null);

/** One spelling of a phone number (US when no country code); null when it is not a number. */
export function phoneKey(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  const digits = s.replace(/\D/g, "");
  if (s.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** +12135550100 → (213) 555-0100; other numbers stay as they are. */
export function showPhone(key: string | null, raw: string | null): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(key ?? "");
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (raw ?? key ?? "");
}

export const isEmail = (v: string) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) && v.length <= 200;

// ---------------------------------------------------------------------------
// The public request page speaks the visitor's language, not the owner's.
// ---------------------------------------------------------------------------

export interface PublicText {
  lang: string;
  title: string;
  lead: string;
  name: string;
  phone: string;
  need: string;
  send: string;
  consent: string;
  privacy: string;
  thanks: string;
  thanksText: string;
  badPhone: string;
  busy: string;
  closed: string;
  privacyTitle: string;
  privacyText: string[];
}

export const PUBLIC_TEXT = {
  en: {
    lang: "English",
    title: "Request a call back",
    lead: "Leave your number. We will call you back.",
    name: "Your name",
    phone: "Phone",
    need: "What do you need?",
    send: "Send",
    consent: "By pressing Send you agree that {company} may call or text you about this request.",
    privacy: "How we use your data",
    thanks: "Thank you!",
    thanksText: "{company} got your request and will contact you.",
    badPhone: "Please check the phone number.",
    busy: "The request was not sent. Please try again in a few minutes.",
    closed: "This page does not take requests right now.",
    privacyTitle: "How {company} uses your data",
    privacyText: [
      "When you send a request, {company} receives your name, your contact details and what you wrote.",
      "{company} uses them only to answer your request: to call, text or write to you about the service you asked for.",
      "The request is stored in the program {company} uses to keep its requests. Your data is not sold.",
      "To see, correct or delete your data, contact {company}.",
    ],
  },
  es: {
    lang: "Español",
    title: "Solicite una llamada",
    lead: "Deje su número y le devolveremos la llamada.",
    name: "Su nombre",
    phone: "Teléfono",
    need: "¿Qué necesita?",
    send: "Enviar",
    consent: "Al pulsar Enviar, acepta que {company} le llame o le envíe mensajes sobre esta solicitud.",
    privacy: "Cómo usamos sus datos",
    thanks: "¡Gracias!",
    thanksText: "{company} recibió su solicitud y se pondrá en contacto con usted.",
    badPhone: "Revise el número de teléfono.",
    busy: "La solicitud no se envió. Inténtelo de nuevo en unos minutos.",
    closed: "Esta página no recibe solicitudes en este momento.",
    privacyTitle: "Cómo {company} usa sus datos",
    privacyText: [
      "Cuando envía una solicitud, {company} recibe su nombre, sus datos de contacto y lo que escribió.",
      "{company} los usa solo para responder a su solicitud: llamarle o escribirle sobre el servicio que pidió.",
      "La solicitud se guarda en el programa que {company} usa para llevar sus solicitudes. Sus datos no se venden.",
      "Para ver, corregir o eliminar sus datos, póngase en contacto con {company}.",
    ],
  },
  ru: {
    lang: "Русский",
    title: "Оставьте заявку",
    lead: "Оставьте номер, мы вам перезвоним.",
    name: "Ваше имя",
    phone: "Телефон",
    need: "Что нужно сделать?",
    send: "Отправить",
    consent: "Нажимая «Отправить», вы соглашаетесь, что {company} может позвонить или написать вам по этой заявке.",
    privacy: "Как мы используем ваши данные",
    thanks: "Спасибо!",
    thanksText: "{company}: заявка получена, с вами свяжутся.",
    badPhone: "Проверьте номер телефона.",
    busy: "Заявка не отправилась. Попробуйте ещё раз через несколько минут.",
    closed: "Сейчас эта страница не принимает заявки.",
    privacyTitle: "{company}: как используются ваши данные",
    privacyText: [
      "Когда вы отправляете заявку, {company} получает ваше имя, контакты и то, что вы написали.",
      "Они нужны только для ответа на заявку: позвонить или написать вам об услуге, о которой вы спросили.",
      "Заявка хранится в программе, где {company} ведёт свои заявки. Ваши данные не продаются.",
      "Чтобы увидеть, исправить или удалить свои данные, обратитесь в {company}.",
    ],
  },
  hy: {
    lang: "Հայերեն",
    title: "Թողեք հայտ",
    lead: "Թողեք ձեր համարը, և մենք կզանգահարենք ձեզ։",
    name: "Ձեր անունը",
    phone: "Հեռախոս",
    need: "Ի՞նչ է ձեզ պետք",
    send: "Ուղարկել",
    consent: "Սեղմելով «Ուղարկել»՝ դուք համաձայնում եք, որ {company}-ը կարող է զանգահարել կամ գրել ձեզ այս հայտի վերաբերյալ։",
    privacy: "Ինչպես ենք օգտագործում ձեր տվյալները",
    thanks: "Շնորհակալություն",
    thanksText: "{company}. հայտը ստացված է, ձեզ հետ կկապվեն։",
    badPhone: "Ստուգեք հեռախոսահամարը։",
    busy: "Հայտը չուղարկվեց։ Փորձեք կրկին մի քանի րոպեից։",
    closed: "Այս էջն այժմ հայտեր չի ընդունում։",
    privacyTitle: "{company}. ինչպես են օգտագործվում ձեր տվյալները",
    privacyText: [
      "Երբ դուք հայտ եք ուղարկում, {company}-ը ստանում է ձեր անունը, կոնտակտային տվյալները և ձեր գրածը։",
      "Դրանք օգտագործվում են միայն հայտին պատասխանելու համար՝ զանգահարելու կամ գրելու ձեզ պահանջված ծառայության մասին։",
      "Հայտը պահվում է այն ծրագրում, որտեղ {company}-ը վարում է իր հայտերը։ Ձեր տվյալները չեն վաճառվում։",
      "Ձեր տվյալները տեսնելու, ուղղելու կամ ջնջելու համար դիմեք {company}-ին։",
    ],
  },
} as const satisfies Record<string, PublicText>;
export type PublicLang = keyof typeof PUBLIC_TEXT;

const isPublicLang = (v: unknown): v is PublicLang => typeof v === "string" && Object.hasOwn(PUBLIC_TEXT, v);

/** ?lang= first, then the visitor's browser, then English. */
export function publicLang(asked: unknown, acceptLanguage: string | null): PublicLang {
  if (isPublicLang(asked)) return asked;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const code = part.trim().split(/[;-]/)[0]?.toLowerCase();
    if (isPublicLang(code)) return code;
  }
  return "en";
}

export const withCompany = (text: string, company: string) => text.replaceAll("{company}", company);
