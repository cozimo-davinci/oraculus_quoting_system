import { useQuery } from '@tanstack/react-query';
import {
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Volume2,
} from 'lucide-react';
import API from '@/services/api';
import { formatBytes } from '@/lib/supportUpload';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { VoiceNote } from '@/components/ui/viora/voice-note';

interface SharedAttachment {
  id: string;
  messageId: string | null;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'audio';
  sizeBytes: number;
  durationSec: number | null;
  transcriptText: string | null;
  signedUrl: string | null;
  createdAt: string;
}

interface SharedLink {
  url: string;
  messageId: string;
  snippet: string;
  createdAt: string;
}

interface SharedMediaResponse {
  media: SharedAttachment[];
  files: SharedAttachment[];
  links: SharedLink[];
}

interface SupportSharedMediaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadUserId: string | null;
  threadTitle: string;
}

export function SupportSharedMediaDialog({
  open,
  onOpenChange,
  threadUserId,
  threadTitle,
}: SupportSharedMediaDialogProps) {
  const { data, isLoading } = useQuery<SharedMediaResponse>({
    queryKey: ['support', 'media', threadUserId],
    queryFn: async () => {
      const { data: res } = await API.get(`/support/threads/${encodeURIComponent(threadUserId!)}/media`);
      return res as SharedMediaResponse;
    },
    enabled: open && Boolean(threadUserId),
    staleTime: 15_000,
  });

  const images = (data?.media || []).filter((m) => m.kind === 'image');
  const audios = (data?.media || []).filter((m) => m.kind === 'audio');
  const files = data?.files || [];
  const links = data?.links || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border text-foreground sm:max-w-xl max-h-[82dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Shared Media, Files &amp; Links</DialogTitle>
          <DialogDescription>Attachments and links shared in {threadTitle}.</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex h-48 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : (
          <Tabs defaultValue="media" className="flex-1 min-h-0 flex flex-col space-y-3">
            <TabsList className="grid grid-cols-3 bg-muted/60 p-1 rounded-xl">
              <TabsTrigger value="media" className="text-xs gap-1.5">
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Media ({images.length + audios.length})</span>
              </TabsTrigger>
              <TabsTrigger value="files" className="text-xs gap-1.5">
                <FileText className="h-3.5 w-3.5" />
                <span>Files ({files.length})</span>
              </TabsTrigger>
              <TabsTrigger value="links" className="text-xs gap-1.5">
                <Link2 className="h-3.5 w-3.5" />
                <span>Links ({links.length})</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="media" className="flex-1 overflow-y-auto pr-1 space-y-4 custom-scrollbar">
              {images.length === 0 && audios.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  No images or audio notes shared in this conversation yet.
                </div>
              ) : (
                <>
                  {images.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {images.map((img) => (
                        <a
                          key={img.id}
                          href={img.signedUrl || '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-muted/40"
                        >
                          {img.signedUrl ? (
                            <img
                              src={img.signedUrl}
                              alt={img.fileName}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                              Unavailable
                            </div>
                          )}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5 text-[10px] text-white truncate">
                            {img.fileName}
                          </div>
                        </a>
                      ))}
                    </div>
                  )}

                  {audios.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Volume2 className="h-3.5 w-3.5" /> Audio Messages
                      </div>
                      {audios.map((aud) => (
                        <div key={aud.id} className="rounded-xl border border-border bg-background p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span className="truncate font-medium text-foreground">{aud.fileName}</span>
                            <span>{new Date(aud.createdAt).toLocaleDateString()}</span>
                          </div>
                          <VoiceNote
                            messageId={aud.messageId || aud.id}
                            audioSrc={aud.signedUrl}
                            durationSec={aud.durationSec}
                            transcript={aud.transcriptText}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </TabsContent>

            <TabsContent value="files" className="flex-1 overflow-y-auto pr-1 space-y-2 custom-scrollbar">
              {files.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  No PDF files shared in this conversation yet.
                </div>
              ) : (
                files.map((file) => (
                  <a
                    key={file.id}
                    href={file.signedUrl || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background p-3 hover:bg-accent/60 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-foreground">{file.fileName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {formatBytes(file.sizeBytes)} · {new Date(file.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                    <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </a>
                ))
              )}
            </TabsContent>

            <TabsContent value="links" className="flex-1 overflow-y-auto pr-1 space-y-2 custom-scrollbar">
              {links.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  No links shared in this conversation yet.
                </div>
              ) : (
                links.map((item, idx) => (
                  <a
                    key={`${item.messageId}-${idx}`}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-xl border border-border bg-background p-3 hover:bg-accent/60 transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-primary underline-offset-2 hover:underline">
                        {item.url}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    </div>
                    {item.snippet && (
                      <p className="line-clamp-2 text-[11px] text-muted-foreground">{item.snippet}</p>
                    )}
                    <div className="text-[10px] text-muted-foreground">
                      {new Date(item.createdAt).toLocaleDateString()}
                    </div>
                  </a>
                ))
              )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
