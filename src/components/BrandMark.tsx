export function DoubleCheckIcon({
  opened,
  size = 18,
  className = '',
}: {
  opened: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M2.5 12.8L7.2 17.5L16.2 7"
        stroke={opened ? '#059669' : '#94A3B8'}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {opened && (
        <path
          d="M8.5 12.8L13.2 17.5L22 7"
          stroke="#10B981"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function BrandLogo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900">
        <DoubleCheckIcon opened size={16} />
      </span>
      <span className="font-[var(--font-display)] text-base font-bold tracking-tight text-slate-900">
        MailPulse
      </span>
    </span>
  );
}
