import { FileCode2, FileSpreadsheet, FileText, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ChatAttachmentItem {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  textContent: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function getFileIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.csv')) return FileSpreadsheet;
  if (lower.endsWith('.json')) return FileCode2;
  return FileText;
}

interface AiAttachmentProps {
  item: ChatAttachmentItem;
  onRemove?: (id: string) => void;
  className?: string;
}

/**
 * KokonutUI-inspired Attachment chip showing attached door spec / CSV / JSON files.
 */
export function AiAttachment({ item, onRemove, className }: AiAttachmentProps) {
  const Icon = getFileIcon(item.name);
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 max-w-[220px] rounded-xl border border-border bg-muted/60 px-2.5 py-1 text-xs text-foreground',
        className
      )}
      title={`${item.name} (${formatFileSize(item.size)})`}
    >
      <Icon className="w-3.5 h-3.5 text-primary shrink-0" />
      <span className="truncate font-medium">{item.name}</span>
      <span className="text-[10px] font-mono text-muted-foreground shrink-0">
        {formatFileSize(item.size)}
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(item.id)}
          className="ml-0.5 p-0.5 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer shrink-0"
          aria-label={`Remove ${item.name}`}
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

export function AiAttachmentList({
  items,
  onRemove,
  className,
}: {
  items: ChatAttachmentItem[];
  onRemove?: (id: string) => void;
  className?: string;
}) {
  if (!items || items.length === 0) return null;
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {items.map((item) => (
        <AiAttachment key={item.id} item={item} onRemove={onRemove} />
      ))}
    </div>
  );
}
