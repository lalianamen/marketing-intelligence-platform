/** The platform's mark: three rising bars, the last one is the money that came back. */
export function BrandMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden>
      <rect width="32" height="32" rx="9" className="fill-brand-mark" />
      <rect x="7" y="17" width="4.5" height="8" rx="1.5" fill="#fff" opacity="0.6" />
      <rect x="13.75" y="12" width="4.5" height="13" rx="1.5" fill="#fff" />
      <rect x="20.5" y="7" width="4.5" height="18" rx="1.5" className="fill-sun" />
    </svg>
  );
}

export function Brand({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 text-[17px] font-bold tracking-tight ${className}`}>
      <BrandMark />
      Marketing Intelligence
    </span>
  );
}
