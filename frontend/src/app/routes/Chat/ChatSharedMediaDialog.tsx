import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, FileText, Image as ImageIcon, Layers, Link2, Loader2, RefreshCw } from 'lucide-react';
import API from '@/services/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SupportFileCard } from '@/components/support/SupportFileCard';
import type { SupportPreviewableAttachment } from '@/components/support/SupportAttachmentPreviewModal';
import { QuoteShareCard } from '@/components/messaging/QuoteShareCard';
import { cn } from '@/lib/utils';
import type { ChatMediaBundle } from './types';

interface ChatSharedMediaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roomId: string;
  roomTitle: string;
  onPreviewAttachments: (items: SupportPreviewableAttachment[], index: number) => void;
}

export function ChatSharedMediaDialog({
  open,
  onOpenChange,
  roomId,
  roomTitle,
  onPreviewAttachments,
}: ChatSharedMediaDialogProps) {
  const [tab, setTab] = useState<'media' | 'files' | 'links' | 'quotes'>('media');

  const { data, isLoading, isError, refetch } = useQuery<ChatMediaBundle>({
    queryKey: ['chat', 'media', roomId],
    queryFn: async () => {
      const { data: res } = await API.get(`/chat/rooms/${roomId}/media`);
      return res;
    },
    enabled: open && Boolean(roomId),
  });

  const media = data?.media ?? [];
  const imageMedia = media.filter((a) => a.kind === 'image');
  const files = data?.files ?? [];
  const links = data?.links ?? [];
  const quotes = data?.quotes ?? [];

  const toPreviewList = (list: typeof media): SupportPreviewableAttachment[] =>
    list.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      kind: a.kind,
      sizeBytes: a.sizeBytes,
      signedUrl: a.contentUrl,
    }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-base">Shared in {roomTitle}</DialogTitle>
          <DialogDescription>Browse photos, files, links, and shared quotes from this chat.</DialogDescription>
        </DialogHeader>

        <div role="tablist" aria-label="Shared items" className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-muted/50 p-1">
          {[
            { id: 'media', label: `Media (${media.length})`, icon: ImageIcon },
            { id: 'files', label: `Files (${files.length})`, icon: FileText },
            { id: 'quotes', label: `Quotes (${quotes.length})`, icon: Layers },
            { id: 'links', label: `Links (${links.length})`, icon: Link2 },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={cn(
                'flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                tab === t.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <t.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </div>

        <div className="max-h-96 overflow-y-auto pr-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
              Loading shared items...
            </div>
          ) : isError ? (
            <div className="py-10 text-center space-y-2.5">
              <p className="text-xs text-destructive">Could not load shared items.</p>
              <Button size="sm" variant="outline" onClick={() => void refetch()}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
              </Button>
            </div>
          ) : tab === 'media' ? (
            media.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">No shared images or audio yet.</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {media.map((a) =>
                  a.kind === 'image' ? (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        const imgIdx = imageMedia.findIndex((i) => i.id === a.id);
                        onPreviewAttachments(toPreviewList(imageMedia), Math.max(0, imgIdx));
                      }}
                      className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-muted cursor-pointer"
                    >
                      <img
                        src={a.contentUrl}
                        alt={a.fileName}
                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      />
                    </button>
                  ) : (
                    <div key={a.id} className="col-span-2 sm:col-span-3 rounded-xl border border-border bg-card p-2.5">
                      <div className="text-xs font-medium truncate mb-1.5">{a.fileName}</div>
                      <audio controls preload="metadata" src={a.contentUrl} className="w-full h-8" />
                    </div>
                  )
                )}
              </div>
            )
          ) : tab === 'files' ? (
            files.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">No shared files yet.</div>
            ) : (
              <div className="flex flex-wrap gap-2.5">
                {files.map((f, idx) => (
                  <SupportFileCard
                    key={f.id}
                    fileName={f.fileName}
                    mimeType={f.mimeType}
                    sizeBytes={f.sizeBytes}
                    variant="bubble-other"
                    onPreview={() => onPreviewAttachments(toPreviewList(files), idx)}
                  />
                ))}
              </div>
            )
          ) : tab === 'quotes' ? (
            quotes.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">No quotes shared in this chat yet.</div>
            ) : (
              <div className="space-y-2.5">
                {quotes.map((q, idx) => (
                  <div key={`${q.messageId}-${q.card.quoteId}-${q.card.shareId || idx}`}>
                    <div className="text-[11px] text-muted-foreground mb-1">
                      Shared by {q.senderFirstName} · {new Date(q.createdAt).toLocaleDateString()}
                    </div>
                    <QuoteShareCard card={q.card} />
                  </div>
                ))}
              </div>
            )
          ) : links.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">No links shared yet.</div>
          ) : (
            <div className="space-y-2">
              {links.map((l, idx) => (
                <a
                  key={`${l.messageId}-${idx}`}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 hover:bg-accent/50 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-primary truncate">{l.url}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {l.senderFirstName} · {new Date(l.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </a>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
