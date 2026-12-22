/** All words of the public start page in one language. Not part of the app dictionary: the browser does not need them. */
export interface LandingCopy {
  title: string;
  description: string;
  nav: { why: string; who: string; how: string; faq: string; login: string; signup: string; menu: string };
  hero: { title: string; text: string; cta: string; secondary: string; note: string };
  flow: {
    label: string;
    spent: string;
    received: string;
    caption: string;
    free: string;
    returned: string;
    channels: { google: string; meta: string; search: string; yelp: string };
  };
  what: { title: string; text: string; points: { title: string; text: string }[]; shotAlt: string; shotCaption: string };
  why: { title: string; text: string[] };
  who: { title: string; text: string; groups: { title: string; examples: string; text: string; numbers: string[] }[]; agency: string };
  how: { title: string; steps: { title: string; text: string }[] };
  sources: { title: string; text: string; now: string; soon: string; soonList: string[]; soonNote: string; own: string };
  about: { title: string; text: string[] };
  safe: { title: string; points: { title: string; text: string }[] };
  faq: { title: string; items: { q: string; a: string }[] };
  final: { title: string; text: string; cta: string };
  footer: { privacy: string; terms: string; tagline: string };
}
