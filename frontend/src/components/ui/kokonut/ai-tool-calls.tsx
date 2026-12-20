import { useState } from 'react';
import { CheckCircle2, AlertCircle, Wrench, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ToolTraceItem {
  name: string;
  status: 'ok' | 'error';
  durationMs: number;
  summary: string;
}

interface AiToolCallsProps {
  traces: ToolTraceItem[];
}

export function AiToolCalls({ traces }: AiToolCallsProps) {
  const [expanded, setExpanded] = useState(false);

  if (!traces || traces.length === 0) return null;

  return (
    <div className="rounded-xl border border-border bg-muted/50 text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between px-3 py-2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Wrench className="w-3.5 h-3.5 text-primary" />
          Used {traces.length} pricing tool{traces.length === 1 ? '' : 's'}
        </span>
        <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', expanded && 'rotate-180')} />
      </button>

      {expanded && (
        <div className="border-t border-border px-3 py-2 space-y-1.5 bg-card/60">
          {traces.map((t, idx) => (
            <div key={`${t.name}-${idx}`} className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {t.status === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-foreground">{t.name}</span>
                  <span className="text-muted-foreground ml-1.5">{t.summary}</span>
                </div>
              </div>
              <span className="font-mono text-[10px] text-muted-foreground shrink-0">{t.durationMs}ms</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
