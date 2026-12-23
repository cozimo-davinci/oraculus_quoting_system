import { useState } from 'react';
import { CheckCircle2, CircleDot, AlertCircle, ChevronDown, ListChecks, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface AiPlanStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'ok' | 'error';
  detail?: string;
  durationMs?: number;
}

interface AiPlanProps {
  title?: string;
  steps: AiPlanStep[];
  defaultExpanded?: boolean;
  className?: string;
}

/**
 * KokonutUI-inspired structured AI Execution Plan card showing live multi-step progress
 * during Dalibor quoting runs and completed execution summaries.
 */
export function AiPlan({
  title = 'Execution Plan',
  steps,
  defaultExpanded = true,
  className,
}: AiPlanProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (!steps || steps.length === 0) return null;

  const doneCount = steps.filter((s) => s.status === 'ok').length;
  const hasError = steps.some((s) => s.status === 'error');
  const isRunning = steps.some((s) => s.status === 'running');
  const pct = Math.round((doneCount / steps.length) * 100);

  return (
    <div className={cn('rounded-xl border border-border bg-card/85 overflow-hidden text-xs', className)}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-muted/40 hover:bg-muted/65 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ListChecks className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="font-semibold text-foreground truncate">{title}</span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-background border border-border text-muted-foreground shrink-0">
            {doneCount}/{steps.length}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isRunning && <Loader2 className="w-3 h-3 animate-spin text-primary" />}
          <ChevronDown className={cn('w-3.5 h-3.5 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
        </div>
      </button>

      {/* Thin progress bar */}
      <div className="h-0.5 w-full bg-muted">
        <div
          className={cn(
            'h-full transition-all duration-300',
            hasError ? 'bg-destructive' : 'bg-primary'
          )}
          style={{ width: `${Math.max(isRunning ? 12 : 0, pct)}%` }}
        />
      </div>

      {expanded && (
        <ol className="px-3 py-2.5 space-y-1.5">
          {steps.map((st, idx) => (
            <li key={st.id || idx} className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {st.status === 'running' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0 mt-0.5" />
                ) : st.status === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : st.status === 'error' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0 mt-0.5" />
                ) : (
                  <CircleDot className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div
                    className={cn(
                      'leading-snug break-words',
                      st.status === 'ok'
                        ? 'text-foreground'
                        : st.status === 'running'
                          ? 'text-foreground font-semibold'
                          : st.status === 'error'
                            ? 'text-destructive font-medium'
                            : 'text-muted-foreground'
                    )}
                  >
                    {st.label}
                  </div>
                  {st.detail && (
                    <div className="text-[11px] text-muted-foreground truncate">{st.detail}</div>
                  )}
                </div>
              </div>
              {typeof st.durationMs === 'number' && st.durationMs > 0 && (
                <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                  {st.durationMs}ms
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
