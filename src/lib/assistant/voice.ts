// Voice input for the Assistant: the browser's own speech recognition (Chrome, Edge, Safari).
// No key and no cost; the browser turns speech into text, then the person sends it as usual.

export interface VoiceLanguage {
  code: string;
  label: string;
}

export const VOICE_LANGUAGES: VoiceLanguage[] = [
  { code: "ru-RU", label: "Русский" },
  { code: "en-US", label: "English" },
  { code: "hy-AM", label: "Հայերեն" },
];

/** First voice language matching the browser's languages, else English. */
export function defaultVoiceLanguage(browserLanguages: readonly string[]): string {
  for (const l of browserLanguages) {
    const base = l.toLowerCase().split("-")[0];
    const hit = VOICE_LANGUAGES.find((v) => v.code.toLowerCase().split("-")[0] === base);
    if (hit) return hit.code;
  }
  return "en-US";
}

/** Text already typed + what was said (final parts) + what is being said now (interim). */
export function joinDictation(typed: string, finalText: string, interim: string): string {
  return [typed.trimEnd(), finalText.trim(), interim.trim()].filter(Boolean).join(" ");
}
