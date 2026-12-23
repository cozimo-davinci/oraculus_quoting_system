import { useState, useRef, useEffect } from 'react';
import { Terminal, ChevronDown, Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ToolTraceItem } from './ai-tool-calls';

interface AiTerminalProps {
  traces: ToolTraceItem[];
  title?: string;
  className?: string;
}

/**
 * KokonutUI-inspired collapsible AI Terminal log displaying exact pricing-engine & tool
 * execution traces with durations, status codes, and copy-to-clipboard.
 */
export function AiTerminal({ traces, title = 'Tool Console', className }: AiTerminalProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!traces || traces.length === 0) return null;

  const totalMs = traces.reduce((sum, t) => sum + (Number(t.durationMs) || 0), 0);
  const plainLog = traces
    .map(
      (t, i) =>
        `[${String(i + 1).padStart(2, '0')}] ${t.status === 'ok' ? 'OK ' : 'ERR'} ${t.name} (${t.durationMs}ms) — ${t.summary}`
    )
    .join('\n');

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(plainLog);
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className={cn('rounded-xl border border-border bg-zinc-950 text-zinc-100 overflow-hidden text-xs', className)}>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-zinc-900/90 hover:bg-zinc-900 transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="font-mono font-semibold text-zinc-100 truncate">{title}</span>
          <span className="font-mono text-[10px] text-zinc-400 shrink-0">
            {traces.length} call{traces.length === 1 ? '' : 's'} &bull; {totalMs}ms
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
            title="Copy execution log"
            aria-label="Copy execution log"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          </button>
          <ChevronDown
            className={cn('w-3.5 h-3.5 text-zinc-400 transition-transform', expanded && 'rotate-180')}
          />
        </div>
      </div>

      {expanded && (
        <div className="border-t border-zinc-800 px-3 py-2.5 font-mono text-[11px] leading-relaxed space-y-1 max-h-48 overflow-y-auto custom-scrollbar">
          {traces.map((t, i) => (
            <div key={`${t.name}-${i}`} className="flex items-start gap-2">
              <span className="text-zinc-500 select-none shrink-0">$</span>
              <span
                className={cn(
                  'px-1 rounded text-[10px] font-bold shrink-0 mt-0.5',
                  t.status === 'ok'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-red-500/20 text-red-300'
                )}
              >
                {t.status === 'ok' ? 'OK' : 'ERR'}
              </span>
              <div className="min-w-0 flex-1 break-words">
                <span className="text-sky-300 font-semibold">{t.name}</span>{' '}
                <span className="text-zinc-300">{t.summary}</span>
              </div>
              <span className="text-zinc-500 shrink-0">{t.durationMs}ms</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
