import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WindowCloseButton } from '@/components/ui/window-action-button';
import { MAX_COPY_TARGETS, MAX_QUOTE_OPTIONS, stripDuplicatedQuoteMeta } from '@sliding-doors/shared';
import type { OptionTab } from '@/app/store/quoteStore';
import API from '@/services/api';
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  CheckSquare,
  Square,
  CopyPlus,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';

interface TargetQuoteSummary {
  id: string;
  quote_name: string | null;
  customer_name: string | null;
  status: string | null;
  series: string | null;
  option_count?: number | null;
  can_edit?: boolean;
  updated_at?: string | null;
}

interface CopyResultSummary {
  succeeded: Array<{
    quoteId: string;
    quoteName: string | null;
    optionCount: number;
    insertedAt: number;
  }>;
  failed: Array<{
    quoteId: string;
    quoteName: string | null;
    code: string;
    message: string;
  }>;
}

interface CopyToQuotesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceTab: OptionTab | null;
  currentQuoteId?: string | null;
}

export function CopyToQuotesModal({
  open,
  onOpenChange,
  sourceTab,
  currentQuoteId,
}: CopyToQuotesModalProps) {
  const [quotes, setQuotes] = useState<TargetQuoteSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [positionMode, setPositionMode] = useState<'end' | 'top' | 'custom'>('end');
  const [customPosition, setCustomPosition] = useState('1');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<CopyResultSummary | null>(null);
  const idemKeyRef = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    if (!open) return;
    setSelectedIds([]);
    setResult(null);
    setPositionMode('end');
    setCustomPosition('1');
    idemKeyRef.current = crypto.randomUUID();

    let cancelled = false;
    setIsLoading(true);
    API.get('/quotes', { params: { status: 'all', limit: 50, page: 1 } })
      .then(({ data }) => {
        if (cancelled) return;
        const rows = Array.isArray(data?.quotes) ? (data.quotes as TargetQuoteSummary[]) : [];
        setQuotes(rows.filter((q) => q.id !== currentQuoteId && q.can_edit !== false));
      })
      .catch(() => {
        if (!cancelled) toast.error('Failed to load target quotes.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, currentQuoteId]);

  const filteredQuotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return quotes;
    return quotes.filter((row) => {
      const name = (row.quote_name || '').toLowerCase();
      const customer = (row.customer_name || '').toLowerCase();
      const shortId = row.id.slice(0, 8).toLowerCase();
      return name.includes(q) || customer.includes(q) || shortId.includes(q);
    });
  }, [quotes, search]);

  const toggleQuote = (id: string, isFull: boolean) => {
    if (isFull) return;
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_COPY_TARGETS) {
        toast.info(`You can copy to at most ${MAX_COPY_TARGETS} quotes per batch.`);
        return prev;
      }
      return [...prev, id];
    });
  };

  const resolveInsertPosition = (): number | null => {
    if (positionMode === 'end') return null;
    if (positionMode === 'top') return 1;
    const parsed = parseInt(customPosition, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return 1;
    return Math.min(parsed, MAX_QUOTE_OPTIONS);
  };

  const executeCopy = async (targetIds: string[], mergePreviousSucceeded = false) => {
    if (!sourceTab || targetIds.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const { data } = await API.post(
        '/quotes/copy-line-item',
        {
          targetQuoteIds: targetIds,
          position: resolveInsertPosition(),
          option: {
            tabName: sourceTab.name || 'Line Item',
            optionNotes: sourceTab.notes || undefined,
            config: stripDuplicatedQuoteMeta(sourceTab.config as unknown as Record<string, unknown>),
          },
        },
        { headers: { 'Idempotency-Key': idemKeyRef.current } }
      );

      const nextSucceeded: CopyResultSummary['succeeded'] = Array.isArray(data?.succeeded) ? data.succeeded : [];
      const nextFailed: CopyResultSummary['failed'] = Array.isArray(data?.failed) ? data.failed : [];

      // Rotate key after server completes the batch
      idemKeyRef.current = crypto.randomUUID();

      // Update local option_count for succeeded targets
      if (nextSucceeded.length > 0) {
        const countMap = new Map(nextSucceeded.map((s) => [s.quoteId, s.optionCount]));
        setQuotes((prev) =>
          prev.map((q) => (countMap.has(q.id) ? { ...q, option_count: countMap.get(q.id) } : q))
        );
      }

      setResult((prev) => ({
        succeeded: mergePreviousSucceeded && prev ? [...prev.succeeded, ...nextSucceeded] : nextSucceeded,
        failed: nextFailed,
      }));
      setSelectedIds(nextFailed.map((f) => f.quoteId));

      if (nextFailed.length === 0) {
        toast.success(`Copied to ${nextSucceeded.length} quote${nextSucceeded.length === 1 ? '' : 's'}.`);
      } else if (nextSucceeded.length > 0) {
        toast.warning(`Copied to ${nextSucceeded.length} quote(s); ${nextFailed.length} failed.`);
      } else {
        toast.error('Copy failed for all selected quotes.');
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to copy line item.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-xl gap-0 [&>button]:hidden">
        <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
          <div className="min-w-0">
            <DialogTitle className="text-base sm:text-lg font-bold text-foreground m-0 flex items-center gap-2">
              <CopyPlus className="w-4 h-4 text-primary shrink-0" />
              Copy to Quote(s)...
            </DialogTitle>
            {sourceTab && (
              <p className="text-xs text-muted-foreground mt-0.5 truncate">
                Source: <strong className="text-foreground">{sourceTab.name}</strong> ({sourceTab.config.activeSeries}) &bull; Creates an independent copy in each selected quote.
              </p>
            )}
          </div>
          <WindowCloseButton onClick={() => onOpenChange(false)} aria-label="Close copy to quotes" />
        </div>

        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 custom-scrollbar">
          {/* Insert Position Controls */}
          <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Insert Position
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'end', label: 'End of Quote' },
                  { key: 'top', label: 'Top (Position 1)' },
                  { key: 'custom', label: 'Specific Position' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setPositionMode(opt.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    positionMode === opt.key
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-foreground border-border hover:bg-accent'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              {positionMode === 'custom' && (
                <Input
                  type="number"
                  min={1}
                  max={MAX_QUOTE_OPTIONS}
                  value={customPosition}
                  onChange={(e) => setCustomPosition(e.target.value)}
                  className="w-20 h-8 text-xs font-mono bg-background"
                  aria-label="Target 1-based position"
                />
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Inserts at the chosen position and shifts existing line items down.
            </p>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quotes by name, customer, or #ID..."
              className="pl-9 bg-background text-sm"
            />
          </div>

          {/* Persistent Batch Result Report */}
          {result && (
            <div className="rounded-xl border border-border bg-muted/40 p-3.5 space-y-2.5 text-xs">
              {result.succeeded.length > 0 && (
                <div className="flex items-start gap-2 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">
                      Copied to {result.succeeded.length} quote{result.succeeded.length === 1 ? '' : 's'}:
                    </span>{' '}
                    {result.succeeded
                      .map((s) => `${s.quoteName || `#${s.quoteId.slice(0, 8)}`} (pos ${s.insertedAt})`)
                      .join(', ')}
                  </div>
                </div>
              )}
              {result.failed.length > 0 && (
                <div className="space-y-1.5 text-amber-800 dark:text-amber-300">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {result.failed.length} quote{result.failed.length === 1 ? '' : 's'} failed:
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {result.failed.map((f) => (
                      <li key={f.quoteId}>
                        <strong>{f.quoteName || `#${f.quoteId.slice(0, 8).toUpperCase()}`}</strong>: {f.message}
                      </li>
                    ))}
                  </ul>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => {
                      idemKeyRef.current = crypto.randomUUID();
                      void executeCopy(
                        result.failed.map((f) => f.quoteId),
                        true
                      );
                    }}
                    className="mt-1 gap-1.5 font-semibold"
                  >
                    <RefreshCw className={`w-3 h-3 ${isSubmitting ? 'animate-spin' : ''}`} />
                    Retry Failed Only
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Target Quote Checklist */}
          <div className="space-y-1.5">
            {isLoading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-primary" /> Loading quotes...
              </div>
            ) : filteredQuotes.length === 0 ? (
              <div className="text-center py-8 text-xs text-muted-foreground">
                No other quotes found.
              </div>
            ) : (
              filteredQuotes.map((q) => {
                const count = Number(q.option_count ?? 1);
                const isFull = count >= MAX_QUOTE_OPTIONS;
                const isSelected = selectedIds.includes(q.id);
                return (
                  <button
                    key={q.id}
                    type="button"
                    disabled={isFull || isSubmitting}
                    onClick={() => toggleQuote(q.id, isFull)}
                    className={`w-full flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      isFull
                        ? 'opacity-55 cursor-not-allowed bg-muted/40 border-border'
                        : isSelected
                          ? 'border-primary bg-primary/10 cursor-pointer'
                          : 'border-border bg-background hover:bg-accent cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isSelected ? (
                        <CheckSquare className="w-4 h-4 text-primary shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-muted-foreground shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-foreground truncate">
                          {q.quote_name || q.customer_name || `Quote #${q.id.slice(0, 8)}`}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          #{q.id.slice(0, 8).toUpperCase()}
                          {q.customer_name ? ` • ${q.customer_name}` : ''}
                          {q.status === 'draft' ? ' • Draft' : ''}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                        isFull
                          ? 'bg-destructive/10 text-destructive border-destructive/25'
                          : 'bg-muted text-muted-foreground border-border'
                      }`}
                    >
                      {count}/{MAX_QUOTE_OPTIONS}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter className="p-4 border-t border-border bg-muted/40 shrink-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            type="button"
            disabled={isSubmitting || selectedIds.length === 0 || !sourceTab}
            onClick={() => void executeCopy(selectedIds, false)}
            className="font-semibold"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> Copying...
              </>
            ) : (
              <>
                <CopyPlus className="w-4 h-4 mr-1.5" />
                Copy to {selectedIds.length} Quote{selectedIds.length === 1 ? '' : 's'}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
