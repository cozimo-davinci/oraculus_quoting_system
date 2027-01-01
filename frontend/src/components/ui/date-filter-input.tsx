import { useRef } from 'react';
import { Calendar, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface DateFilterInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Formats an ISO YYYY-MM-DD value in local calendar components (no UTC off-by-one shift).
 */
function formatDisplayDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/**
 * Cross-platform date filter pill that preserves the native OS calendar picker
 * on iOS/Android and desktop while preventing the iOS WebKit blank-input bug
 * (where empty <input type="date"> renders no placeholder or calendar icon).
 */
export function DateFilterInput({
  id,
  value,
  onChange,
  placeholder = 'Updated date',
  ariaLabel = 'Filter by date',
  className,
}: DateFilterInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasValue = Boolean(value);

  const handleNativeClick = (e: React.MouseEvent<HTMLInputElement>) => {
    // On desktop browsers, clicking an opacity-0 date input may focus a segment instead of
    // opening the calendar popup unless showPicker() is invoked.
    try {
      const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
      if (typeof el.showPicker === 'function') {
        el.showPicker();
      }
    } catch {
      // Mobile browsers & Safari without showPicker open the native picker automatically.
    }
  };

  return (
    <div
      className={cn(
        'relative inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs transition-colors select-none',
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/20 has-[:focus-visible]:border-primary/50',
        hasValue
          ? 'border-primary/45 bg-primary/10 text-foreground font-semibold'
          : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-border/80',
        className
      )}
    >
      <Calendar
        className={cn('h-3.5 w-3.5 shrink-0', hasValue ? 'text-primary' : 'text-muted-foreground')}
        aria-hidden="true"
      />
      <span className={cn('truncate', hasValue ? 'text-foreground' : 'text-muted-foreground font-medium')}>
        {hasValue ? formatDisplayDate(value) : placeholder}
      </span>

      <input
        ref={inputRef}
        id={id}
        type="date"
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={handleNativeClick}
        className={cn(
          'absolute inset-y-0 left-0 h-full cursor-pointer opacity-0',
          hasValue ? 'right-7' : 'right-0'
        )}
      />

      {hasValue && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange('');
          }}
          aria-label="Clear date filter"
          title="Clear date"
          className="relative z-20 ml-auto -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary/15 hover:text-foreground cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
