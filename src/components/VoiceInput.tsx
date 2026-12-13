"use client";

import { useEffect, useRef, useState } from "react";
import { defaultVoiceLanguage, joinDictation, VOICE_LANGUAGES } from "@/lib/assistant/voice";
import { tk } from "@/lib/i18n";
import { useLocale, useT } from "./I18nProvider";

// Microphone button for the Assistant: speech becomes text in the question box (the person
// checks it and presses Ask). Uses the browser's speech recognition; hidden where there is none
// (e.g. Firefox).

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

const LANG_STORE = "mip_voice_lang";

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  "not-allowed": tk("Allow the microphone for this site in the browser to use voice input."),
  "service-not-allowed": tk("Allow the microphone for this site in the browser to use voice input."),
  "audio-capture": tk("No microphone found."),
  network: tk("Voice input needs an internet connection."),
  "language-not-supported": tk("This browser cannot recognize this language. Try Chrome."),
};

export function VoiceInput({ value, onChange, disabled }: { value: string; onChange: (text: string) => void; disabled?: boolean }) {
  const [supported, setSupported] = useState(false);
  const [lang, setLang] = useState("en-US");
  const t = useT();
  const locale = useLocale();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const baseRef = useRef("");
  const finalRef = useRef("");

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    const saved = window.localStorage.getItem(LANG_STORE);
    setLang(saved && VOICE_LANGUAGES.some((l) => l.code === saved) ? saved : defaultVoiceLanguage([...(locale !== "en" ? [locale] : []), ...(navigator.languages ?? [navigator.language])]));
    return () => recRef.current?.stop();
  }, []);

  function pickLang(code: string) {
    setLang(code);
    window.localStorage.setItem(LANG_STORE, code);
    if (listening) recRef.current?.stop();
  }

  function start() {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    setError(null);
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    baseRef.current = value;
    finalRef.current = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) finalRef.current = `${finalRef.current} ${r[0].transcript}`;
        else interim += r[0].transcript;
      }
      onChange(joinDictation(baseRef.current, finalRef.current, interim));
    };
    rec.onerror = (e) => {
      if (e.error !== "no-speech" && e.error !== "aborted") setError(ERRORS[e.error] ?? tk("Voice input stopped. Please try again."));
    };
    rec.onend = () => {
      setListening(false);
      onChange(joinDictation(baseRef.current, finalRef.current, ""));
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError(tk("Voice input could not start. Please try again."));
    }
  }

  function stop() {
    recRef.current?.stop();
  }

  if (!supported) return null;
  return (
    <div className="flex flex-col items-end gap-1 self-end">
      <div className="flex items-center gap-1">
        <select
          value={lang}
          onChange={(e) => pickLang(e.target.value)}
          aria-label={t("Voice language")}
          className="rounded-lg border border-gray-300 px-1.5 py-2 text-xs"
          data-testid="voice-lang"
        >
          {VOICE_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>{l.label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={listening ? stop : start}
          disabled={disabled && !listening}
          aria-pressed={listening}
          title={listening ? t("Stop") : t("Speak your question")}
          data-testid="voice-button"
          className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ring-1 disabled:opacity-50 ${
            listening ? "animate-pulse bg-red-600 text-white ring-red-600" : "bg-white text-gray-700 ring-gray-300 hover:bg-gray-50"
          }`}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
          <span className="sr-only">{listening ? t("Stop voice input") : t("Voice input")}</span>
        </button>
      </div>
      {listening && <span className="text-xs text-red-700">{t("Listening… press again to stop")}</span>}
      {error && <span className="max-w-xs text-right text-xs text-red-700">{t(error)}</span>}
    </div>
  );
}
