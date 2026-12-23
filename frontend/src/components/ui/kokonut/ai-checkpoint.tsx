import { CheckCircle2, Clock, ExternalLink, FileText, GitCommitHorizontal, Loader2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface AiCheckpointProps {
  status: 'saved' | 'reverted' | 'expired';
  quoteId?: string | null;
  version?: number | null;
  wasCreated?: boolean;
  canRevert?: boolean;
  isReverting?: boolean;
  onOpenCalculator?: () => void;
  onViewPdf?: () => void;
  onRevert?: () => void;
  className?: string;
}

/**
 * KokonutUI-inspired Checkpoint bar for Dalibor quote proposals showing exact
 * saved version state and one-click restore (undo).
 */
export function AiCheckpoint({
  status,
  quoteId,
  version,
  wasCreated,
  canRevert = true,
  isReverting = false,
  onOpenCalculator,
  onViewPdf,
  onRevert,
  className,
}: AiCheckpointProps) {
  if (status === 'reverted') {
    return (
      <div className={cn('flex items-center gap-2 text-xs font-medium text-muted-foreground w-full', className)}>
        <GitCommitHorizontal className="w-4 h-4 shrink-0 text-muted-foreground" />
        <span>
          Checkpoint restored —{' '}
          {wasCreated ? 'created quote was removed.' : 'quote reverted to its previous saved version.'}
        </span>
      </div>
    );
  }

  if (status === 'expired') {
    return (
      <div
        className={cn(
          'flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300 w-full',
          className
        )}
      >
        <Clock className="w-4 h-4 shrink-0" />
        <span>This proposal checkpoint has expired. Ask Dalibor to generate a fresh quote.</span>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2 w-full', className)}>
      <div className="inline-flex items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          Checkpoint Saved
        </span>
        {quoteId && (
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-md bg-background border border-border text-muted-foreground">
            #{quoteId.slice(0, 8).toUpperCase()}
            {typeof version === 'number' ? ` • v${version}` : ''}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {onOpenCalculator && (
          <Button size="xs" variant="outline" onClick={onOpenCalculator}>
            <ExternalLink className="w-3.5 h-3.5 mr-1" /> Open in Calculator
          </Button>
        )}
        {onViewPdf && (
          <Button size="xs" onClick={onViewPdf}>
            <FileText className="w-3.5 h-3.5 mr-1" /> View PDF
          </Button>
        )}
        {onRevert && (
          <Button
            size="xs"
            variant="ghost"
            disabled={!canRevert || isReverting}
            title={
              !canRevert
                ? 'Quote was edited after this checkpoint, so automatic restore is disabled'
                : 'Restore quote to pre-Dalibor checkpoint'
            }
            onClick={onRevert}
            className="text-muted-foreground hover:text-foreground"
          >
            {isReverting ? (
              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
            ) : (
              <Undo2 className="w-3.5 h-3.5 mr-1" />
            )}
            Restore Checkpoint
          </Button>
        )}
      </div>
    </div>
  );
}
