import { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Search, X } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  collapsedWidth?: number;
  expandedWidth?: number;
  fullWidthOnMobile?: boolean;
  resultBadge?: string | number | null;
  className?: string;
}

/**
 * Compact, Motion-animated expanding search input.
 * Clamps width safely to 100% of its parent on narrow mobile screens, stays state-locked
 * expanded while non-empty, and uses a touch-safe Clear button hit area.
 */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel,
  collapsedWidth = 240,
  expandedWidth = 360,
  fullWidthOnMobile = false,
  resultBadge,
  className,
}: SearchInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const isMobile = useIsMobile();

  const hasValue = value.length > 0;
  const isExpanded = isFocused || hasValue;
  const targetWidth =
    fullWidthOnMobile && isMobile
      ? '100%'
      : isExpanded
        ? `min(${expandedWidth}px, 100%)`
        : `min(${collapsedWidth}px, 100%)`;

  return (
    <motion.div
      initial={false}
      animate={{
        width: targetWidth,
      }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }
      }
      className={cn(
        'relative flex items-center min-w-0 max-w-full rounded-xl border bg-card transition-colors duration-150',
        isExpanded
          ? 'border-primary/50 ring-2 ring-primary/15 shadow-xs'
          : 'border-border hover:border-border/80',
        className
      )}
      onClick={() => inputRef.current?.focus()}
    >
      <Search
        className={cn(
          'pointer-events-none absolute left-3 h-4 w-4 shrink-0 transition-colors',
          isExpanded ? 'text-primary' : 'text-muted-foreground'
        )}
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (hasValue) {
              onChange('');
            } else {
              inputRef.current?.blur();
            }
          }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        className={cn(
          'h-9 w-full min-w-0 bg-transparent pl-9 text-sm text-foreground placeholder:text-muted-foreground outline-none',
          hasValue ? (resultBadge !== undefined && resultBadge !== null ? 'pr-24' : 'pr-10') : 'pr-3'
        )}
      />

      {hasValue && resultBadge !== undefined && resultBadge !== null && (
        <span
          aria-live="polite"
          className="pointer-events-none absolute right-9 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums"
        >
          {resultBadge}
          <span className="sr-only"> matches</span>
        </span>
      )}

      {hasValue && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
          className="absolute right-1 flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </motion.div>
  );
}
