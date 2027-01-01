/** The way to "Make an ad with AI" for one file. */
export function MagicLink({ media, where = "", label, className = "" }: { media: string; where?: string; label: string; className?: string }) {
  return (
    <a
      href={`/app/studio/magic?media=${media}${where ? `&where=${encodeURIComponent(where)}` : ""}`}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-center text-[15px] font-semibold text-white hover:bg-brand-700 ${className}`}
      data-testid="magic-btn"
    >
      <Sparkles /> {label}
    </a>
  );
}

export function Sparkles() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5 shrink-0">
      <path d="M10 3l1.9 5.1L17 10l-5.1 1.9L10 17l-1.9-5.1L3 10l5.1-1.9L10 3zm8.5 10l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5z" />
    </svg>
  );
}
