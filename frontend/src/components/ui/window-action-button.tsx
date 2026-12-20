import * as React from 'react';
import { X, Minus, Maximize2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export type WindowActionTone = 'default' | 'dark' | 'destructive';

const TONE_CLASSES: Record<WindowActionTone, string> = {
  default:
    'bg-muted/70 hover:bg-accent text-muted-foreground hover:text-foreground border-border/60 focus-visible:ring-offset-background',
  dark:
    'bg-white/10 hover:bg-white/20 text-gray-200 hover:text-white border-white/15 focus-visible:ring-offset-black',
  destructive:
    'bg-red-950/60 hover:bg-red-900/80 text-red-200 hover:text-white border-red-500/35 focus-visible:ring-offset-black',
};

/**
 * Shared class builder for circular window control buttons (Close, Minimize, Expand).
 * Matches the New Quote modal close button: 36x36px circle, subtle tinted surface,
 * crisp 16px icon centered with 10px inner breathing room.
 */
export function windowActionButtonClass(
  tone: WindowActionTone = 'default',
  className?: string
) {
  return cn(
    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border p-0 transition-colors cursor-pointer select-none',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    'disabled:pointer-events-none disabled:opacity-50',
    '[&_svg]:pointer-events-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0',
    TONE_CLASSES[tone],
    className
  );
}

interface WindowActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: WindowActionTone;
}

export const WindowCloseButton = React.forwardRef<HTMLButtonElement, WindowActionButtonProps>(
  ({ className, tone = 'default', 'aria-label': ariaLabel = 'Close', title = 'Close', ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={ariaLabel}
      title={title}
      className={windowActionButtonClass(tone, className)}
      {...props}
    >
      <X strokeWidth={2} />
    </button>
  )
);
WindowCloseButton.displayName = 'WindowCloseButton';

export const WindowMinimizeButton = React.forwardRef<HTMLButtonElement, WindowActionButtonProps>(
  ({ className, tone = 'default', 'aria-label': ariaLabel = 'Minimize', title = 'Minimize', ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={ariaLabel}
      title={title}
      className={windowActionButtonClass(tone, className)}
      {...props}
    >
      <Minus strokeWidth={2} />
    </button>
  )
);
WindowMinimizeButton.displayName = 'WindowMinimizeButton';

export const WindowExpandButton = React.forwardRef<HTMLButtonElement, WindowActionButtonProps>(
  ({ className, tone = 'default', 'aria-label': ariaLabel = 'Expand', title = 'Expand', ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={ariaLabel}
      title={title}
      className={windowActionButtonClass(tone, className)}
      {...props}
    >
      <Maximize2 strokeWidth={2} />
    </button>
  )
);
WindowExpandButton.displayName = 'WindowExpandButton';
