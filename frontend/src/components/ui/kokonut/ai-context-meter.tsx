import { useMemo } from 'react';
import { Popover } from 'radix-ui';
import { Gauge } from 'lucide-react';
import { cn } from '@/lib/utils';

const MAX_HISTORY_MESSAGES = 20;
const ESTIMATED_MAX_TOKENS = 32_000;
const SYSTEM_PROMPT_EST_TOKENS = 1_400;

interface AiContextMeterProps {
  messages: Array<{ content: string; reasoning?: string | null }>;
  draftText?: string;
  className?: string;
}

/**
 * KokonutUI-inspired Context Window Meter reflecting Dalibor's 20-message rolling window
 * and estimated token utilization.
 */
export function AiContextMeter({ messages, draftText = '', className }: AiContextMeterProps) {
  const stats = useMemo(() => {
    const activeWindow = messages.slice(-MAX_HISTORY_MESSAGES);
    const totalChars =
      activeWindow.reduce((sum, m) => sum + (m.content?.length || 0), 0) + (draftText?.length || 0);
    const estTokens = SYSTEM_PROMPT_EST_TOKENS + Math.ceil(totalChars / 3.8);
    const tokenPct = Math.min(100, Math.round((estTokens / ESTIMATED_MAX_TOKENS) * 100));
    const turnCount = messages.length;
    const windowRatio = Math.min(100, Math.round((Math.min(turnCount, MAX_HISTORY_MESSAGES) / MAX_HISTORY_MESSAGES) * 100));
    const effectivePct = Math.max(tokenPct, Math.round(windowRatio * 0.7));
    return {
      turnCount,
      inWindowCount: activeWindow.length,
      trimmedCount: Math.max(0, turnCount - MAX_HISTORY_MESSAGES),
      estTokens,
      tokenPct,
      effectivePct,
    };
  }, [messages, draftText]);

  const isHigh = stats.effectivePct >= 80;
  const isMid = stats.effectivePct >= 55 && !isHigh;

  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - stats.effectivePct / 100);

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 hover:bg-accent px-2.5 py-1 text-[11px] font-mono transition-colors cursor-pointer select-none',
            isHigh
              ? 'text-destructive border-destructive/40'
              : isMid
                ? 'text-amber-700 dark:text-amber-300 border-amber-500/35'
                : 'text-muted-foreground hover:text-foreground',
            className
          )}
          title="Dalibor context window usage"
          aria-label="Context window usage"
        >
          <svg className="w-3.5 h-3.5 -rotate-90 shrink-0" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeWidth="2" className="opacity-20" />
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <span>{stats.effectivePct}% ctx</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 w-64 rounded-xl border border-border bg-popover text-popover-foreground shadow-xl p-3 space-y-2.5 text-xs animate-in fade-in-0 zoom-in-95"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-bold text-foreground">
              <Gauge className="w-3.5 h-3.5 text-primary" /> Dalibor Context Window
            </span>
            <span className="font-mono font-semibold text-primary">{stats.effectivePct}%</span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <div
              className={cn(
                'h-full rounded-full transition-all',
                isHigh ? 'bg-destructive' : isMid ? 'bg-amber-500' : 'bg-primary'
              )}
              style={{ width: `${stats.effectivePct}%` }}
            />
          </div>

          <div className="space-y-1 text-[11px] text-muted-foreground">
            <div className="flex justify-between">
              <span>Active message window</span>
              <span className="font-mono text-foreground font-medium">
                {stats.inWindowCount} / {MAX_HISTORY_MESSAGES} msgs
              </span>
            </div>
            <div className="flex justify-between">
              <span>Estimated tokens</span>
              <span className="font-mono text-foreground font-medium">
                ~{(stats.estTokens / 1000).toFixed(1)}k / 32k
              </span>
            </div>
            {stats.trimmedCount > 0 && (
              <p className="pt-1 text-amber-700 dark:text-amber-300 leading-snug">
                Oldest {stats.trimmedCount} message{stats.trimmedCount === 1 ? '' : 's'} rolled off the 20-message window. Start a new chat for fresh quotes.
              </p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
