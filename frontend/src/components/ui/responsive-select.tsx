import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const EMPTY_VALUE_SENTINEL = '__ORACULUS_EMPTY_OPTION__';

export interface ResponsiveSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ResponsiveSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: ResponsiveSelectOption[];
  placeholder?: string;
  ariaLabel: string;
  icon?: ReactNode;
  active?: boolean;
  disabled?: boolean;
  align?: 'start' | 'center' | 'end';
  triggerClassName?: string;
  contentClassName?: string;
}

/**
 * Adaptive select control:
 * - Desktop (>= 768px): Styled Radix Select popover matching Oraculus menus & dark/light tokens.
 * - Mobile (< 768px): Styled pill trigger overlaid with a real native <select> so iOS/Android
 *   launches the native system picker cleanly without scroll-lock or viewport clipping issues.
 */
export function ResponsiveSelect({
  value,
  onValueChange,
  options,
  placeholder,
  ariaLabel,
  icon,
  active = false,
  disabled = false,
  align = 'start',
  triggerClassName,
  contentClassName,
}: ResponsiveSelectProps) {
  const isMobile = useIsMobile();

  const selectedOption = options.find((opt) => opt.value === value);
  const displayLabel = selectedOption?.label ?? placeholder ?? '';

  if (isMobile) {
    return (
      <div
        className={cn(
          'relative inline-flex h-9 items-center justify-between gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors select-none',
          'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/20 has-[:focus-visible]:border-primary/50',
          active
            ? 'border-primary/45 bg-primary/10 text-foreground font-semibold'
            : 'border-border bg-card text-foreground',
          disabled && 'opacity-50 pointer-events-none',
          triggerClassName
        )}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1">
          {icon && (
            <span
              className={cn('shrink-0', active ? 'text-primary' : 'text-muted-foreground')}
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          <span className="truncate">{displayLabel}</span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-70" aria-hidden="true" />
        <select
          aria-label={ariaLabel}
          value={value}
          disabled={disabled}
          onChange={(e) => onValueChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        >
          {options.map((opt) => (
            <option key={opt.value || '__empty__'} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  const radixValue = value === '' ? EMPTY_VALUE_SENTINEL : value;

  return (
    <Select
      value={radixValue}
      disabled={disabled}
      onValueChange={(next) => onValueChange(next === EMPTY_VALUE_SENTINEL ? '' : next)}
    >
      <SelectTrigger
        aria-label={ariaLabel}
        className={cn(
          'h-9 rounded-xl border px-2.5 text-xs font-medium shadow-none transition-colors cursor-pointer',
          active
            ? 'border-primary/45 bg-primary/10 text-foreground font-semibold dark:bg-primary/15'
            : 'border-border bg-card text-foreground hover:bg-accent/50 dark:bg-card dark:hover:bg-accent/40',
          triggerClassName
        )}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {icon && (
            <span
              className={cn('shrink-0', active ? 'text-primary' : 'text-muted-foreground')}
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          <SelectValue placeholder={placeholder} />
        </span>
      </SelectTrigger>
      <SelectContent
        position="popper"
        align={align}
        className={cn('rounded-xl border-border bg-popover text-popover-foreground shadow-xl', contentClassName)}
      >
        {options.map((opt) => (
          <SelectItem
            key={opt.value || '__empty__'}
            value={opt.value === '' ? EMPTY_VALUE_SENTINEL : opt.value}
            disabled={opt.disabled}
            className="text-xs rounded-lg"
          >
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
