import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { WindowCloseButton } from '@/components/ui/window-action-button';
import { getFileTypeMeta } from '@/lib/fileTypeMeta';
import { formatBytes } from '@/lib/supportUpload';
import { FileTypeIcon } from '@/components/support/SupportFileCard';
import { cn } from '@/lib/utils';
import API from '@/services/api';

export interface SupportPreviewableAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'file' | 'audio';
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

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;

function clampZoom(val: number): number {
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, val)) * 100) / 100;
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
 * - Images: snug aspect-aware modal (no wasted vertical whitespace), mouse-wheel zoom (0.5x–4x),
 *   click-drag panning when zoomed, header Zoom-/100%/Zoom+ controls, and filename-preserving Download.
 * - PDFs / CSV / data files: wide responsive modal (`sm:max-w-[92vw] lg:max-w-6xl h-[90dvh]`)
 *   using inline Blob URLs so PDFs render cleanly inside the modal and download instantly.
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

  const [navState, setNavState] = useState<{
    session: string;
    index: number;
    zoom: number;
    pan: { x: number; y: number };
  }>({
    session: '',
    index: initialIndex,
    zoom: 1,
    pan: { x: 0, y: 0 },
  });
  const [isDownloading, setIsDownloading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [docState, setDocState] = useState<LoadedDocState | null>(null);

  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const activeIndex = navState.session === sessionKey ? navState.index : initialIndex;
  const zoom = navState.session === sessionKey ? navState.zoom : 1;
  const pan = navState.session === sessionKey ? navState.pan : { x: 0, y: 0 };

  const safeIndex = items.length > 0 ? Math.min(Math.max(0, activeIndex), items.length - 1) : 0;
  const current = items[safeIndex] ?? null;

  const updateZoom = useCallback(
    (updater: (cur: number) => number) => {
      setNavState((prev) => {
        const curIndex = prev.session === sessionKey ? prev.index : initialIndex;
        const curZoom = prev.session === sessionKey ? prev.zoom : 1;
        const curPan = prev.session === sessionKey ? prev.pan : { x: 0, y: 0 };
        const nextZoom = clampZoom(updater(curZoom));
        return {
          session: sessionKey,
          index: curIndex,
          zoom: nextZoom,
          pan: nextZoom <= 1 ? { x: 0, y: 0 } : curPan,
        };
      });
    },
    [sessionKey, initialIndex]
  );

  const updatePan = useCallback(
    (nextPan: { x: number; y: number }) => {
      setNavState((prev) => {
        const curIndex = prev.session === sessionKey ? prev.index : initialIndex;
        const curZoom = prev.session === sessionKey ? prev.zoom : 1;
        return {
          session: sessionKey,
          index: curIndex,
          zoom: curZoom,
          pan: nextPan,
        };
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
        zoom: 1,
        pan: { x: 0, y: 0 },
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
        zoom: 1,
        pan: { x: 0, y: 0 },
      };
    });
  }, [items.length, sessionKey, initialIndex]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && items.length > 1) {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        e.preventDefault();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        updateZoom((z) => z + 0.25);
      } else if (e.key === '-') {
        updateZoom((z) => z - 0.25);
      } else if (e.key === '0') {
        updateZoom(() => 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, items.length, goPrev, goNext, updateZoom]);

  const currentMime = (current?.mimeType || '').split(';')[0].trim().toLowerCase();
  const isImage = current?.kind === 'image';
  const isPdf = Boolean(current && (current.kind === 'pdf' || currentMime === 'application/pdf'));
  const isTextLike = Boolean(current && (currentMime.startsWith('text/') || currentMime === 'application/json'));
  const needsDocFetch = Boolean(open && current?.signedUrl && !isImage && (isPdf || isTextLike));

  // Mouse scroll-wheel zoom (non-passive listener so scrolling zooms smoothly without scrolling page)
  useEffect(() => {
    const el = imageStageRef.current;
    if (!open || !isImage || !el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.2 : -0.2;
      updateZoom((z) => z + delta);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [open, isImage, updateZoom]);

  // Fetch PDF / text file into local Blob URL for inline rendering inside the modal
  useEffect(() => {
    if (!needsDocFetch || !current?.signedUrl) return;

    const sourceUrl = current.signedUrl;
    let revokedUrl: string | null = null;
    const controller = new AbortController();

    const loadBytes = async (): Promise<ArrayBuffer> => {
      if (sourceUrl.startsWith('/api/')) {
        const res = await API.get<ArrayBuffer>(sourceUrl.slice(4), {
          responseType: 'arraybuffer',
          signal: controller.signal,
        });
        return res.data;
      }
      const res = await fetch(sourceUrl, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    };

    void loadBytes()
      .then((buf) => {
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
      let blob: Blob;
      if (current.signedUrl.startsWith('/api/')) {
        const res = await API.get<Blob>(current.signedUrl.slice(4), { responseType: 'blob' });
        blob = res.data;
      } else {
        const res = await fetch(current.signedUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        blob = await res.blob();
      }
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
  const zoomPct = Math.round(zoom * 100);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          'bg-card border-border text-foreground p-0 flex flex-col overflow-hidden gap-0',
          isImage
            ? 'w-[calc(100vw-1.25rem)] max-w-[calc(100vw-1.25rem)] sm:w-fit sm:min-w-[420px] sm:max-w-[min(92vw,1040px)] h-auto max-h-[92dvh]'
            : 'w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] sm:w-[94vw] sm:max-w-[94vw] lg:max-w-6xl h-[90dvh] max-h-[90dvh]'
        )}
      >
        {/* Header Bar — action controls sit cleanly to the left of the inline Close button (zero overlap) */}
        <DialogHeader className="flex flex-row items-center justify-between gap-2 sm:gap-3 border-b border-border px-3.5 sm:px-5 py-2.5 shrink-0 text-left space-y-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide',
                meta.badgeClass
              )}
            >
              {meta.badge}
            </span>
            <div className="min-w-0">
              <DialogTitle className="truncate text-sm font-bold text-foreground leading-snug">
                {current.fileName}
              </DialogTitle>
              <DialogDescription className="text-[11px] text-muted-foreground font-mono truncate">
                {meta.label} · {formatBytes(current.sizeBytes)}
                {items.length > 1 ? ` · ${safeIndex + 1} of ${items.length}` : ''}
              </DialogDescription>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isImage && current.signedUrl && (
              <div className="inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={zoom <= MIN_ZOOM}
                  onClick={() => updateZoom((z) => z - 0.25)}
                  aria-label="Zoom out"
                  title="Zoom out (scroll down)"
                  className="h-7 w-7"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </Button>
                <button
                  type="button"
                  onClick={() => updateZoom(() => 1)}
                  title="Reset zoom to 100%"
                  className="px-1.5 font-mono text-[11px] font-semibold text-foreground hover:text-primary cursor-pointer tabular-nums min-w-[42px] text-center"
                >
                  {zoomPct}%
                </button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={zoom >= MAX_ZOOM}
                  onClick={() => updateZoom((z) => z + 0.25)}
                  aria-label="Zoom in"
                  title="Zoom in (scroll up)"
                  className="h-7 w-7"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}

            {current.signedUrl && (
              <Button
                type="button"
                size="sm"
                onClick={() => void handleDownload()}
                disabled={isDownloading}
                className="h-8 gap-1.5 text-xs font-semibold px-2.5 sm:px-3"
              >
                {isDownloading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span className="hidden xs:inline sm:inline">Download</span>
              </Button>
            )}

            <div className="h-5 w-px bg-border mx-0.5" aria-hidden="true" />

            <WindowCloseButton
              onClick={() => onOpenChange(false)}
              aria-label="Close preview"
            />
          </div>
        </DialogHeader>

        {/* Preview Stage */}
        <div
          ref={imageStageRef}
          className={cn(
            'relative flex-1 min-h-0 bg-muted/35 flex items-center justify-center',
            isImage ? 'overflow-hidden p-2.5 sm:p-4' : 'overflow-auto p-2.5 sm:p-4'
          )}
          onPointerDown={(e) => {
            if (!isImage || zoom <= 1) return;
            dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
            setIsDragging(true);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!dragOriginRef.current || zoom <= 1) return;
            const dx = e.clientX - dragOriginRef.current.x;
            const dy = e.clientY - dragOriginRef.current.y;
            updatePan({ x: dragOriginRef.current.panX + dx, y: dragOriginRef.current.panY + dy });
          }}
          onPointerUp={() => {
            dragOriginRef.current = null;
            setIsDragging(false);
          }}
          onPointerCancel={() => {
            dragOriginRef.current = null;
            setIsDragging(false);
          }}
        >
          {!current.signedUrl ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
              <AlertTriangle className="h-7 w-7 text-amber-500" />
              <p className="text-sm font-medium text-foreground">File preview unavailable</p>
              <p className="text-xs">The signed link expired or could not be generated.</p>
            </div>
          ) : isImage ? (
            <div
              className={cn(
                'flex items-center justify-center select-none',
                zoom > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
              )}
              onDoubleClick={() => updateZoom((z) => (z > 1 ? 1 : 2))}
            >
              <img
                src={current.signedUrl}
                alt={current.fileName}
                draggable={false}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transition: isDragging ? 'none' : 'transform 120ms ease-out',
                }}
                className="block max-h-[calc(92dvh-5.5rem)] max-w-[calc(100vw-2.5rem)] sm:max-w-[min(88vw,980px)] w-auto h-auto object-contain rounded-xl shadow-md"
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

          {/* Subtle scroll-to-zoom hint on desktop images */}
          {isImage && current.signedUrl && zoom === 1 && (
            <div className="pointer-events-none hidden sm:block absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-medium text-white/90 backdrop-blur-xs">
              Scroll to zoom · Double-click to magnify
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
