/** Marca do VibeForge: uma bigorna com uma faísca. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="vf-heat" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd36b" />
          <stop offset="1" stopColor="#e2552b" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="#2a231d" />
      <path
        d="M6 13.5 H22 Q26 13.5 28 11.5 Q26.5 17 21.5 17 H20 V19.5 H23 V23.5 H9 V19.5 H12 V17 H9.5 Q6 16.5 6 13.5Z"
        fill="url(#vf-heat)"
      />
      <path d="M15 5 l1.2 3 l3 1.2 l-3 1.2 l-1.2 3 l-1.2 -3 l-3 -1.2 l3 -1.2Z" fill="#ffd36b" />
    </svg>
  );
}

export function Wordmark() {
  return <span className="font-display text-[19px] font-bold tracking-tight text-ink-100">VibeForge</span>;
}
