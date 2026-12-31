import {
  Eye,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  X,
} from 'lucide-react';
import { getFileTypeMeta, type FileIconKind } from '@/lib/fileTypeMeta';
import { formatBytes } from '@/lib/supportUpload';
import { cn } from '@/lib/utils';

export function FileTypeIcon({
  iconKind,
  className,
}: {
  iconKind: FileIconKind;
  className?: string;
}) {
  switch (iconKind) {
    case 'pdf':
    case 'doc':
    case 'text':
      return <FileText className={className} />;
    case 'spreadsheet':
      return <FileSpreadsheet className={className} />;
    case 'image':
      return <FileImage className={className} />;
    case 'audio':
      return <FileAudio className={className} />;
    case 'code':
      return <FileCode2 className={className} />;
    case 'archive':
      return <FileArchive className={className} />;
    default:
      return <File className={className} />;
  }
}

interface SupportFileCardProps {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Optional local or signed image thumbnail URL (used for pending image cards in composer) */
  thumbnailUrl?: string | null;
  /** Visual variant inside composer vs inside user/incoming chat bubble */
  variant?: 'composer' | 'bubble-mine' | 'bubble-other';
  /** If provided, clicking the card triggers preview */
  onPreview?: () => void;
  /** If provided (composer mode), renders a corner remove button */
  onRemove?: () => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Rounded-square attachment card with automatic file-type detection,
 * color-coded icon + format badge (PDF, CSV, XLSX, PNG, AUDIO, etc.),
 * filename, and file size. Shared across composer pending attachments and chat bubbles.
 */
export function SupportFileCard({
  fileName,
  mimeType,
  sizeBytes,
  thumbnailUrl,
  variant = 'composer',
  onPreview,
  onRemove,
  disabled = false,
  className,
}: SupportFileCardProps) {
  const meta = getFileTypeMeta(fileName, mimeType);
  const isImageThumb = Boolean(thumbnailUrl && meta.iconKind === 'image');
  const isMineBubble = variant === 'bubble-mine';

  const cardSurface = isMineBubble
    ? 'border-white/20 bg-black/15 text-user-bubble-foreground hover:bg-black/22'
    : 'border-border bg-card text-foreground hover:border-primary/40 hover:bg-accent/40';

  const content = (
    <>
      {/* Upper square-ish preview stage */}
      <div
        className={cn(
          'relative flex h-[70px] w-full items-center justify-center overflow-hidden rounded-xl border',
          isImageThumb
            ? 'border-black/10 dark:border-white/10 bg-muted/50'
            : isMineBubble
              ? 'border-white/15 bg-white/10'
              : meta.stageClass
        )}
      >
        {isImageThumb ? (
          <img
            src={thumbnailUrl!}
            alt={fileName}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-200 group-hover/filecard:scale-105"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1">
            <FileTypeIcon
              iconKind={meta.iconKind}
              className={cn('h-7 w-7', isMineBubble ? 'text-user-bubble-foreground' : meta.iconClass)}
            />
          </div>
        )}

        {/* File Type Pill Badge */}
        <span
          className={cn(
            'absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wide shadow-xs',
            meta.badgeClass
          )}
        >
          {meta.badge}
        </span>

        {/* Subtle hover preview indicator */}
        {onPreview && !disabled && (
          <span className="pointer-events-none absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover/filecard:opacity-100">
            <Eye className="h-3 w-3" />
          </span>
        )}
      </div>

      {/* Lower metadata: filename + size */}
      <div className="w-full space-y-0.5 px-0.5 pt-1.5 text-left">
        <div
          className={cn(
            'truncate text-[11px] font-semibold leading-tight',
            isMineBubble ? 'text-user-bubble-foreground' : 'text-foreground'
          )}
          title={fileName}
        >
          {fileName}
        </div>
        <div
          className={cn(
            'truncate font-mono text-[10px] tabular-nums',
            isMineBubble ? 'text-user-bubble-foreground/75' : 'text-muted-foreground'
          )}
        >
          {disabled ? 'Unavailable' : formatBytes(sizeBytes)}
        </div>
      </div>
    </>
  );

  return (
    <div className={cn('group/filecard relative w-[124px] shrink-0', className)}>
      {onPreview && !disabled ? (
        <button
          type="button"
          onClick={onPreview}
          title={`Preview ${fileName}`}
          className={cn(
            'flex w-full flex-col rounded-2xl border p-2 shadow-xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            cardSurface
          )}
        >
          {content}
        </button>
      ) : (
        <div
          className={cn(
            'flex w-full flex-col rounded-2xl border p-2 shadow-xs',
            disabled ? 'opacity-70 border-border bg-muted/40' : cardSurface
          )}
        >
          {content}
        </div>
      )}

      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          aria-label={`Remove ${fileName}`}
          title={`Remove ${fileName}`}
          className="absolute -right-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:bg-destructive hover:text-white hover:border-destructive cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
