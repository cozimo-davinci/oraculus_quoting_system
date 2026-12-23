import { cn } from '@/lib/utils';

interface LetterLimitProps {
  current: number;
  max: number;
  /** Only render counter once current >= showFrom (defaults to 0 = always subtle or threshold). */
  showFrom?: number;
  className?: string;
}

/**
 * VioraUI-inspired character limit meter with subtle radial progress ring
 * and automatic amber/destructive threshold feedback.
 */
export function LetterLimit({ current, max, showFrom = 0, className }: LetterLimitProps) {
  if (max <= 0 || current < showFrom) return null;

  const ratio = Math.min(1, Math.max(0, current / max));
  const remaining = max - current;
  const isWarning = ratio >= 0.8 && ratio < 0.95;
  const isDanger = ratio >= 0.95;

  const radius = 6.5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums select-none transition-colors',
        isDanger
          ? 'text-destructive font-semibold'
          : isWarning
            ? 'text-amber-600 dark:text-amber-400 font-medium'
            : 'text-muted-foreground',
        className
      )}
      aria-live="polite"
      title={`${current.toLocaleString()} / ${max.toLocaleString()} characters`}
    >
      <svg className="w-4 h-4 -rotate-90 shrink-0" viewBox="0 0 18 18" aria-hidden="true">
        <circle
          cx="9"
          cy="9"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="opacity-20"
        />
        <circle
          cx="9"
          cy="9"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-150"
        />
      </svg>
      <span>
        {isDanger
          ? `${remaining >= 0 ? remaining : 0} left`
          : `${current.toLocaleString()}/${max.toLocaleString()}`}
      </span>
    </span>
  );
}
