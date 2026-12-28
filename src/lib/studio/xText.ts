// How X (Twitter) counts a post's text and what a post costs. Shared by the Place form and the server.
//
// X: a link always counts as 23 characters, a hieroglyph or an emoji as 2, the rest as 1.
// X charges the platform's developer account per request: a post with a link costs much more.
// Prices: docs.x.com/x-api/getting-started/pricing, read 2026-12-28.

export const X_MAX = 280;
const LINK = 23;
export const X_POST_PRICE = { plain: 0.015, link: 0.2 };

/** X turns "licena.us" into a link too, not only addresses with https://. */
const LINKS = /https?:\/\/[^\s<>"]+|(?<![\p{L}\p{N}@._-])(?:[a-z0-9-]+\.)+(?:com|net|org|us|io|co|app|dev|info|biz|ai|me|tv|shop|store|online|site|pro|ca|uk|ru|am)(?![\p{L}\p{N}-])(?:\/[^\s<>"]*)?/giu;

export const xHasLink = (text: string) => text.search(LINKS) >= 0;

const single = (c: number) => c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);

/** The length as X counts it. */
export function xLength(text: string): number {
  let n = 0;
  const rest = text.normalize("NFC").replace(LINKS, () => {
    n += LINK;
    return "";
  });
  for (const { segment } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(rest)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(segment)) n += 2;
    else for (const ch of segment) n += single(ch.codePointAt(0)!) ? 1 : 2;
  }
  return n;
}
