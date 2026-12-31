import { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  collapsedWidth?: number;
  expandedWidth?: number;
  resultBadge?: string | number | null;
  className?: string;
}

/**
 * Compact, Motion-animated expanding search input.
 * Stays state-locked expanded whenever a search query is non-empty so active filters
 * are never hidden. Avoids SVG blur filters so typography stays sharp across browsers.
 */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel,
  collapsedWidth = 240,
  expandedWidth = 360,
  resultBadge,
  className,
}: SearchInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const hasValue = value.length > 0;
  const isExpanded = isFocused || hasValue;

  return (
    <motion.div
      initial={false}
      animate={{
        width: isExpanded ? expandedWidth : collapsedWidth,
      }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }
      }
      className={cn(
        'relative flex items-center max-w-full rounded-xl border bg-card transition-colors duration-150',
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
          hasValue ? (resultBadge !== undefined && resultBadge !== null ? 'pr-20' : 'pr-9') : 'pr-3'
        )}
      />

      {hasValue && resultBadge !== undefined && resultBadge !== null && (
        <span className="pointer-events-none absolute right-8 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums">
          {resultBadge}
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
          className="absolute right-2.5 flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </motion.div>
  );
}
