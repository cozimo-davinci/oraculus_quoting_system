import { useState } from 'react';
import { Brain, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

interface AiReasoningProps {
  reasoning: string;
}

export function AiReasoning({ reasoning }: AiReasoningProps) {
  const [open, setOpen] = useState(false);

  if (!reasoning || !reasoning.trim()) return null;

  return (
    <div className="rounded-xl border border-border bg-muted/40 text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Brain className="w-3.5 h-3.5 text-primary" />
          Reasoning trace
        </span>
        <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-border px-3 py-2.5 text-muted-foreground whitespace-pre-wrap leading-relaxed max-h-52 overflow-y-auto custom-scrollbar font-mono text-[11px] bg-card/50">
          {reasoning}
        </div>
      )}
    </div>
  );
}
