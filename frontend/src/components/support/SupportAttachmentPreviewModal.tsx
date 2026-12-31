import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { getFileTypeMeta } from '@/lib/fileTypeMeta';
import { formatBytes } from '@/lib/supportUpload';
import { FileTypeIcon } from '@/components/support/SupportFileCard';
import { cn } from '@/lib/utils';

export interface SupportPreviewableAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'audio';
  sizeBytes: number;
  signedUrl: string | null;
}

interface SupportAttachmentPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: SupportPreviewableAttachment[];
  initialIndex?: number;
}

interface LoadedDocState {
  sourceUrl: string;
  blobUrl: string | null;
  textPreview: string | null;
  error: string | null;
}

function triggerBlobDownload(blobUrl: string, fileName: string) {
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * In-chat lightbox & document preview modal.
 * - Images: full-viewport preview with zoom toggle + reliable filename-preserving download.
 * - PDFs: fetches signed bytes into an inline application/pdf Blob URL so the PDF renders
 *   directly inside the modal even when Storage serves Content-Disposition: attachment,
 *   and reuses the same Blob for instant download.
 * - Supports Prev/Next navigation (buttons + Left/Right arrows) across multi-attachment messages.
 */
export function SupportAttachmentPreviewModal({
  open,
  onOpenChange,
  items,
  initialIndex = 0,
}: SupportAttachmentPreviewModalProps) {
  const sessionKey = useMemo(
    () => `${open ? '1' : '0'}:${initialIndex}:${items.map((i) => i.id).join(',')}`,
    [open, initialIndex, items]
  );

  const [navState, setNavState] = useState<{ session: string; index: number; zoomed: boolean }>({
    session: '',
    index: initialIndex,
    zoomed: false,
  });
  const [isDownloading, setIsDownloading] = useState(false);
  const [docState, setDocState] = useState<LoadedDocState | null>(null);

  const activeIndex = navState.session === sessionKey ? navState.index : initialIndex;
  const isZoomed = navState.session === sessionKey ? navState.zoomed : false;

  const safeIndex = items.length > 0 ? Math.min(Math.max(0, activeIndex), items.length - 1) : 0;
  const current = items[safeIndex] ?? null;

  const setZoomed = useCallback(
    (updater: (prev: boolean) => boolean) => {
      setNavState((prev) => {
        const curIndex = prev.session === sessionKey ? prev.index : initialIndex;
        const curZoom = prev.session === sessionKey ? prev.zoomed : false;
        return { session: sessionKey, index: curIndex, zoomed: updater(curZoom) };
      });
    },
    [sessionKey, initialIndex]
  );

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    setNavState((prev) => {
      const curIndex = prev.session === sessionKey ? prev.index : initialIndex;
      return {
        session: sessionKey,
        index: (curIndex - 1 + items.length) % items.length,
        zoomed: false,
      };
    });
  }, [items.length, sessionKey, initialIndex]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    setNavState((prev) => {
      const curIndex = prev.session === sessionKey ? prev.index : initialIndex;
      return {
        session: sessionKey,
        index: (curIndex + 1) % items.length,
        zoomed: false,
      };
    });
  }, [items.length, sessionKey, initialIndex]);

  useEffect(() => {
    if (!open || items.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, items.length, goPrev, goNext]);

  const currentMime = (current?.mimeType || '').split(';')[0].trim().toLowerCase();
  const isImage = current?.kind === 'image';
  const isPdf = Boolean(current && (current.kind === 'pdf' || currentMime === 'application/pdf'));
  const isTextLike = Boolean(current && (currentMime.startsWith('text/') || currentMime === 'application/json'));
  const needsDocFetch = Boolean(open && current?.signedUrl && !isImage && (isPdf || isTextLike));

  // Fetch PDF / text file into local Blob URL for inline rendering inside the modal
  useEffect(() => {
    if (!needsDocFetch || !current?.signedUrl) return;

    const sourceUrl = current.signedUrl;
    let revokedUrl: string | null = null;
    const controller = new AbortController();

    void fetch(sourceUrl, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (controller.signal.aborted) return;

        const textPreview = isTextLike ? new TextDecoder('utf-8').decode(buf.slice(0, 200_000)) : null;
        const typedBlob = new Blob([buf], {
          type: isPdf ? 'application/pdf' : currentMime || 'application/octet-stream',
        });
        const objectUrl = URL.createObjectURL(typedBlob);
        revokedUrl = objectUrl;
        setDocState({
          sourceUrl,
          blobUrl: objectUrl,
          textPreview,
          error: null,
        });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error('Failed to preview document:', err);
        setDocState({
          sourceUrl,
          blobUrl: null,
          textPreview: null,
          error: 'Could not load inline preview. You can still download the file directly.',
        });
      });

    return () => {
      controller.abort();
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [needsDocFetch, current?.signedUrl, isPdf, isTextLike, currentMime]);

  const activeDocState = current?.signedUrl && docState?.sourceUrl === current.signedUrl ? docState : null;
  const isLoadingDoc = needsDocFetch && !activeDocState;
  const docBlobUrl = activeDocState?.blobUrl ?? null;
  const docTextPreview = activeDocState?.textPreview ?? null;
  const docError = activeDocState?.error ?? null;

  const handleDownload = async () => {
    if (!current || !current.signedUrl || isDownloading) return;

    if (docBlobUrl) {
      triggerBlobDownload(docBlobUrl, current.fileName);
      return;
    }
    if (current.signedUrl.startsWith('blob:')) {
      triggerBlobDownload(current.signedUrl, current.fileName);
      return;
    }

    setIsDownloading(true);
    try {
      const res = await fetch(current.signedUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const tempUrl = URL.createObjectURL(blob);
      triggerBlobDownload(tempUrl, current.fileName);
      window.setTimeout(() => URL.revokeObjectURL(tempUrl), 10_000);
    } catch {
      window.open(current.signedUrl, '_blank', 'noopener,noreferrer');
      toast.info('Opened file download in a new tab.');
    } finally {
      setIsDownloading(false);
    }
  };

  if (!current) return null;

  const meta = getFileTypeMeta(current.fileName, current.mimeType);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border text-foreground w-[calc(100vw-1.5rem)] max-w-4xl h-[86dvh] p-0 flex flex-col overflow-hidden gap-0">
        {/* Header Bar */}
        <DialogHeader className="flex flex-row items-center justify-between gap-3 border-b border-border px-4 sm:px-5 py-3 pr-12 shrink-0 text-left space-y-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide',
                meta.badgeClass
              )}
            >
              {meta.badge}
            </span>
            <div className="min-w-0">
              <DialogTitle className="truncate text-sm font-bold text-foreground">
                {current.fileName}
              </DialogTitle>
              <DialogDescription className="text-[11px] text-muted-foreground font-mono">
                {meta.label} · {formatBytes(current.sizeBytes)}
                {items.length > 1 ? ` · ${safeIndex + 1} of ${items.length}` : ''}
              </DialogDescription>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isImage && current.signedUrl && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setZoomed((z) => !z)}
                className="h-8 gap-1.5 text-xs"
                aria-label={isZoomed ? 'Zoom out' : 'Zoom in'}
              >
                {isZoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{isZoomed ? 'Fit' : 'Zoom'}</span>
              </Button>
            )}

            {current.signedUrl && (
              <Button
                type="button"
                size="sm"
                onClick={() => void handleDownload()}
                disabled={isDownloading}
                className="h-8 gap-1.5 text-xs font-semibold"
              >
                {isDownloading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>Download</span>
              </Button>
            )}
          </div>
        </DialogHeader>

        {/* Preview Stage */}
        <div className="relative flex-1 min-h-0 bg-muted/40 flex items-center justify-center overflow-auto p-3 sm:p-5">
          {!current.signedUrl ? (
            <div className="flex flex-col items-center justify-center gap-2 text-center text-muted-foreground">
              <AlertTriangle className="h-7 w-7 text-amber-500" />
              <p className="text-sm font-medium text-foreground">File preview unavailable</p>
              <p className="text-xs">The signed link expired or could not be generated.</p>
            </div>
          ) : isImage ? (
            <div
              className={cn(
                'flex items-center justify-center',
                isZoomed ? 'min-w-max min-h-max cursor-zoom-out' : 'h-full w-full cursor-zoom-in'
              )}
              onClick={() => setZoomed((z) => !z)}
            >
              <img
                src={current.signedUrl}
                alt={current.fileName}
                className={cn(
                  'rounded-xl shadow-lg transition-all duration-200 select-none',
                  isZoomed ? 'max-w-none max-h-none' : 'max-h-full max-w-full object-contain'
                )}
              />
            </div>
          ) : isLoadingDoc ? (
            <div className="flex flex-col items-center justify-center gap-2.5 text-muted-foreground">
              <Loader2 className="h-7 w-7 animate-spin text-primary" />
              <span className="text-xs font-medium">Loading {meta.badge} preview...</span>
            </div>
          ) : docError ? (
            <div className="flex flex-col items-center justify-center gap-3 text-center max-w-sm">
              <FileTypeIcon iconKind={meta.iconKind} className={cn('h-12 w-12', meta.iconClass)} />
              <p className="text-xs text-muted-foreground">{docError}</p>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => void handleDownload()} className="gap-1.5">
                  <Download className="h-3.5 w-3.5" /> Download {meta.badge}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => window.open(current.signedUrl!, '_blank', 'noopener,noreferrer')}
                  className="gap-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Open
                </Button>
              </div>
            </div>
          ) : isPdf && docBlobUrl ? (
            <iframe
              src={docBlobUrl}
              title={current.fileName}
              className="h-full w-full rounded-xl border border-border bg-white shadow-sm"
            />
          ) : docTextPreview !== null ? (
            <pre className="h-full w-full overflow-auto rounded-xl border border-border bg-card p-4 text-xs font-mono text-foreground whitespace-pre-wrap break-words">
              {docTextPreview}
            </pre>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 text-center">
              <FileTypeIcon iconKind={meta.iconKind} className={cn('h-14 w-14', meta.iconClass)} />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">{current.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  Inline preview is not available for this file format.
                </p>
              </div>
              <Button type="button" size="sm" onClick={() => void handleDownload()} className="gap-1.5">
                <Download className="h-3.5 w-3.5" /> Download File
              </Button>
            </div>
          )}

          {/* Prev / Next Gallery Arrows */}
          {items.length > 1 && (
            <>
              <Button
                type="button"
                size="icon"
                variant="secondary"
                onClick={goPrev}
                aria-label="Previous attachment"
                className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full shadow-md opacity-90 hover:opacity-100"
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="secondary"
                onClick={goNext}
                aria-label="Next attachment"
                className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full shadow-md opacity-90 hover:opacity-100"
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
