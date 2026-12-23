import { ArrowUp, ListOrdered, Paperclip, Trash2, Mic } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface QueuedChatMessage {
  id: string;
  content: string;
  createdAt: number;
  attachmentCount?: number;
  hasVoice?: boolean;
}

interface AiMessageQueueProps {
  items: QueuedChatMessage[];
  onRemove: (id: string) => void;
  onMoveToFront?: (id: string) => void;
  onClearAll?: () => void;
  className?: string;
}

/**
 * KokonutUI-inspired AI Message Queue displayed above the composer while Dalibor is running.
 * Queued messages automatically dispatch sequentially once the active turn completes.
 */
export function AiMessageQueue({
  items,
  onRemove,
  onMoveToFront,
  onClearAll,
  className,
}: AiMessageQueueProps) {
  if (!items || items.length === 0) return null;

  return (
    <div
      className={cn(
        'mb-2 rounded-2xl border border-border bg-card/95 backdrop-blur-sm shadow-sm overflow-hidden',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-muted/50 border-b border-border text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <ListOrdered className="w-3.5 h-3.5 text-primary" />
          Queued ({items.length})
          <span className="font-normal text-muted-foreground hidden sm:inline">
            &bull; sends automatically when Dalibor finishes
          </span>
        </span>
        {onClearAll && items.length > 1 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-muted-foreground hover:text-destructive font-medium transition-colors cursor-pointer"
          >
            Clear all
          </button>
        )}
      </div>

      <div className="divide-y divide-border/60 max-h-32 overflow-y-auto custom-scrollbar">
        {items.map((item, idx) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/30 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-primary/10 text-primary font-mono text-[10px] font-bold shrink-0">
                {idx + 1}
              </span>
              <span className="truncate text-foreground">{item.content}</span>
              {item.hasVoice && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] shrink-0">
                  <Mic className="w-2.5 h-2.5" /> Voice
                </span>
              )}
              {item.attachmentCount && item.attachmentCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] shrink-0">
                  <Paperclip className="w-2.5 h-2.5" /> {item.attachmentCount}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {onMoveToFront && idx > 0 && (
                <button
                  type="button"
                  onClick={() => onMoveToFront(item.id)}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                  title="Send next"
                  aria-label="Move queued message to front"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                className="p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                title="Remove from queue"
                aria-label="Remove queued message"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
