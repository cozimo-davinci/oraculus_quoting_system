import { Fragment } from 'react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import { Copy, Globe, Languages, Loader2, MoreHorizontal, Pencil, Reply, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { SupportFileCard } from '@/components/support/SupportFileCard';
import type { SupportPreviewableAttachment } from '@/components/support/SupportAttachmentPreviewModal';
import { QuoteShareCard } from '@/components/messaging/QuoteShareCard';
import { LinkHoverPreview } from '@/components/messaging/LinkHoverPreview';
import { getLanguageLabel } from '@/constants/languages';
import { cn } from '@/lib/utils';
import type { ChatMessageItem } from './types';

export interface ChatMessageTranslationState {
  targetLang: string;
  translatedText: string;
  transcriptText?: string | null;
  loading?: boolean;
}

interface ChatMessageItemBubbleProps {
  message: ChatMessageItem;
  isMine: boolean;
  canDelete: boolean;
  highlighted?: boolean;
  preferredLangCode: string;
  translation?: ChatMessageTranslationState;
  onReply: (msg: ChatMessageItem) => void;
  onEdit: (msg: ChatMessageItem) => void;
  onDelete: (msg: ChatMessageItem) => void;
  onTranslateQuick: (msg: ChatMessageItem, targetLang: string) => void;
  onOpenTranslatePicker: (msg: ChatMessageItem) => void;
  onJumpToMessage: (messageId: string) => void;
  onPreviewAttachments: (items: SupportPreviewableAttachment[], index: number) => void;
  onManageQuoteShares?: (quoteId: string, quoteName: string | null) => void;
}

const TOKEN_RE = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|@[A-Za-z0-9._-]+)/g;

function renderFormattedText(body: string) {
  const parts = body.split(TOKEN_RE);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const cleanedUrl = part.replace(/[.,!?;:)\]]+$/, '');
      const trailing = part.slice(cleanedUrl.length);
      return (
        <Fragment key={idx}>
          <LinkHoverPreview url={cleanedUrl} side="top" align="start">
            <a
              href={cleanedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline decoration-primary/60 underline-offset-2 hover:decoration-primary break-all transition-colors"
            >
              {cleanedUrl}
            </a>
          </LinkHoverPreview>
          {trailing}
        </Fragment>
      );
    }
    if (part.startsWith('@') && part.length > 1) {
      return (
        <span
          key={idx}
          className="rounded bg-primary/15 px-1 py-0.5 font-semibold text-primary"
        >
          {part}
        </span>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function ChatMessageItemBubble({
  message,
  isMine,
  canDelete,
  highlighted = false,
  preferredLangCode,
  translation,
  onReply,
  onEdit,
  onDelete,
  onTranslateQuick,
  onOpenTranslatePicker,
  onJumpToMessage,
  onPreviewAttachments,
  onManageQuoteShares,
}: ChatMessageItemBubbleProps) {
  const isDeleted = Boolean(message.deletedAt);
  const images = message.attachments.filter((a) => a.kind === 'image');
  const audios = message.attachments.filter((a) => a.kind === 'audio');
  const docs = message.attachments.filter((a) => a.kind === 'pdf' || a.kind === 'file');

  const previewableItems: SupportPreviewableAttachment[] = message.attachments
    .filter((a) => a.kind !== 'audio')
    .map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      kind: a.kind,
      sizeBytes: a.sizeBytes,
      signedUrl: a.contentUrl,
    }));

  const hasMedia = images.length > 0;
  const canTranslate = !isDeleted && (message.body.trim().length > 0 || audios.length > 0);
  const preferredLangLabel = getLanguageLabel(preferredLangCode);

  const timeLabel = new Date(message.createdAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  const bubbleContent = (
    <div
      id={`chat-msg-${message.id}`}
      className={cn(
        'group/msg flex flex-col gap-1 transition-all',
        isMine ? 'items-end' : 'items-start',
        highlighted && 'ring-2 ring-primary/60 rounded-2xl p-1 -m-1 bg-primary/5'
      )}
    >
      <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-muted-foreground">
        <span>{message.senderFirstName}</span>
        {message.isDeactivated && (
          <span className="rounded bg-muted px-1 py-0.5 text-[9px] uppercase tracking-wider">
            Former
          </span>
        )}
      </div>

      <div className={cn('flex items-end gap-1.5 max-w-full', isMine ? 'flex-row-reverse' : 'flex-row')}>
        <div
          className={cn(
            'rounded-2xl border px-3.5 py-2.5 shadow-xs transition-colors',
            hasMedia
              ? 'w-fit max-w-[min(82vw,340px)] sm:max-w-[360px]'
              : 'max-w-[min(82vw,440px)] sm:max-w-[min(74%,560px)]',
            isDeleted
              ? 'border-border/60 bg-muted/40 text-muted-foreground italic'
              : isMine
                ? 'bg-[var(--user-bubble)] text-[var(--user-bubble-foreground)] border-[var(--user-bubble-border)]'
                : 'bg-card text-card-foreground border-border'
          )}
        >
          {/* Reply snippet */}
          {!isDeleted && message.replyTo && (
            <button
              type="button"
              onClick={() => onJumpToMessage(message.replyTo!.id)}
              className={cn(
                'mb-2 flex w-full flex-col rounded-lg border-l-2 px-2.5 py-1 text-left text-[11px] cursor-pointer transition-colors',
                isMine
                  ? 'border-primary bg-background/60 text-foreground/85 hover:bg-background/85'
                  : 'border-primary bg-muted/60 text-muted-foreground hover:bg-muted'
              )}
            >
              <span className="font-semibold text-foreground">{message.replyTo.senderFirstName}</span>
              <span className="truncate">
                {message.replyTo.deleted
                  ? 'Original message deleted'
                  : message.replyTo.body?.trim() || '[Attachment / Quote]'}
              </span>
            </button>
          )}

          {isDeleted ? (
            <span className="text-xs">This message was deleted.</span>
          ) : (
            <>
              {/* Images */}
              {images.length > 0 && (
                <div
                  className={cn(
                    'mb-2 grid gap-1.5',
                    images.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                  )}
                >
                  {images.map((img) => {
                    const previewIdx = previewableItems.findIndex((p) => p.id === img.id);
                    return (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => onPreviewAttachments(previewableItems, Math.max(0, previewIdx))}
                        className="overflow-hidden rounded-xl border border-black/10 bg-black/5 cursor-pointer block"
                      >
                        <img
                          src={img.contentUrl}
                          alt={img.fileName}
                          loading="lazy"
                          className="max-h-64 w-full object-cover transition-transform hover:scale-[1.02]"
                        />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Documents / PDFs */}
              {docs.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {docs.map((doc) => {
                    const previewIdx = previewableItems.findIndex((p) => p.id === doc.id);
                    return (
                      <SupportFileCard
                        key={doc.id}
                        fileName={doc.fileName}
                        mimeType={doc.mimeType}
                        sizeBytes={doc.sizeBytes}
                        variant={isMine ? 'bubble-mine' : 'bubble-other'}
                        onPreview={() => onPreviewAttachments(previewableItems, Math.max(0, previewIdx))}
                      />
                    );
                  })}
                </div>
              )}

              {/* Voice / Audio notes */}
              {audios.length > 0 && (
                <div className="mb-2 space-y-1.5">
                  {audios.map((aud) => (
                    <div
                      key={aud.id}
                      className={cn(
                        'rounded-xl px-2.5 py-2 border border-border/50',
                        isMine ? 'bg-background/60' : 'bg-muted/60'
                      )}
                    >
                      <audio controls preload="metadata" src={aud.contentUrl} className="h-8 w-56 max-w-full" />
                      {aud.transcriptText && (
                        <p className="mt-1 text-[11px] opacity-85 whitespace-pre-wrap">
                          Transcript: {aud.transcriptText}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Message Text */}
              {message.body && (
                <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                  {renderFormattedText(message.body)}
                </p>
              )}

              {/* Interactive Quote Share Cards (supports 1 or multiple live cards in a single message) */}
              {(() => {
                const cards =
                  message.quoteCards && message.quoteCards.length > 0
                    ? message.quoteCards
                    : message.quoteCard
                      ? [message.quoteCard]
                      : [];
                if (cards.length === 0) return null;
                return (
                  <div className="space-y-2">
                    {cards.map((card, idx) => (
                      <QuoteShareCard
                        key={`${card.quoteId}-${card.shareId || idx}`}
                        card={card}
                        onManageAccess={isMine ? onManageQuoteShares : undefined}
                      />
                    ))}
                  </div>
                );
              })()}

              {/* On-demand Translation Output */}
              {translation && (
                <div
                  className={cn(
                    'mt-2 rounded-xl border px-2.5 py-2 text-xs',
                    isMine
                      ? 'border-primary/25 bg-background/65 text-foreground'
                      : 'border-border bg-muted/50 text-foreground'
                  )}
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider opacity-80 mb-1">
                    {translation.loading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Languages className="h-3 w-3" />
                    )}
                    <span>
                      {translation.loading
                        ? `Translating to ${getLanguageLabel(translation.targetLang)}...`
                        : `Translated (${getLanguageLabel(translation.targetLang)})`}
                    </span>
                  </div>
                  {!translation.loading && (
                    <>
                      {translation.transcriptText && !audios.some((a) => a.transcriptText) && (
                        <p className="mb-1 text-[11px] opacity-80 whitespace-pre-wrap break-words">
                          Transcript: {translation.transcriptText}
                        </p>
                      )}
                      <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {translation.translatedText}
                      </p>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Visible hover / keyboard / touch-accessible quick actions */}
        {!isDeleted && (
          <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity pb-0.5">
            <button
              type="button"
              onClick={() => onReply(message)}
              aria-label="Reply to message"
              title="Reply"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <Reply className="h-3.5 w-3.5" />
            </button>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label="More message actions"
                  title="More actions"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align={isMine ? 'end' : 'start'}
                  sideOffset={4}
                  className="z-50 min-w-[200px] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95"
                >
                  <DropdownMenu.Item
                    onSelect={() => onReply(message)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                  >
                    <Reply className="h-3.5 w-3.5 text-primary" /> Reply
                  </DropdownMenu.Item>
                  {message.body && (
                    <DropdownMenu.Item
                      onSelect={() => {
                        void navigator.clipboard.writeText(message.body);
                        toast.success('Copied message text');
                      }}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                    >
                      <Copy className="h-3.5 w-3.5 text-muted-foreground" /> Copy text
                    </DropdownMenu.Item>
                  )}
                  {canTranslate && (
                    <>
                      <DropdownMenu.Separator className="my-1 h-px bg-border" />
                      <DropdownMenu.Item
                        onSelect={() => onTranslateQuick(message, preferredLangCode)}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                      >
                        <Languages className="h-3.5 w-3.5 text-primary" />
                        Translate to {preferredLangLabel}
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        onSelect={() => onOpenTranslatePicker(message)}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                      >
                        <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                        Translate to other...
                      </DropdownMenu.Item>
                    </>
                  )}
                  {(isMine || canDelete) && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
                  {isMine && (
                    <DropdownMenu.Item
                      onSelect={() => onEdit(message)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                    >
                      <Pencil className="h-3.5 w-3.5 text-muted-foreground" /> Edit
                    </DropdownMenu.Item>
                  )}
                  {canDelete && (
                    <DropdownMenu.Item
                      onSelect={() => onDelete(message)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive cursor-pointer outline-none hover:bg-destructive/10 focus:bg-destructive/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </DropdownMenu.Item>
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground tabular-nums">
        <span>{timeLabel}</span>
        {message.editedAt && !isDeleted && <span>· edited</span>}
      </div>
    </div>
  );

  if (isDeleted) return bubbleContent;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{bubbleContent}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 min-w-[200px] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95">
          <ContextMenu.Item
            onSelect={() => onReply(message)}
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
          >
            <Reply className="h-3.5 w-3.5 text-primary" /> Reply
          </ContextMenu.Item>
          {message.body && (
            <ContextMenu.Item
              onSelect={() => {
                void navigator.clipboard.writeText(message.body);
                toast.success('Copied message text');
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
            >
              <Copy className="h-3.5 w-3.5 text-muted-foreground" /> Copy text
            </ContextMenu.Item>
          )}
          {canTranslate && (
            <>
              <ContextMenu.Separator className="my-1 h-px bg-border" />
              <ContextMenu.Item
                onSelect={() => onTranslateQuick(message, preferredLangCode)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
              >
                <Languages className="h-3.5 w-3.5 text-primary" />
                Translate to {preferredLangLabel}
              </ContextMenu.Item>
              <ContextMenu.Item
                onSelect={() => onOpenTranslatePicker(message)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
              >
                <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                Translate to other...
              </ContextMenu.Item>
            </>
          )}
          {(isMine || canDelete) && <ContextMenu.Separator className="my-1 h-px bg-border" />}
          {isMine && (
            <ContextMenu.Item
              onSelect={() => onEdit(message)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
            >
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" /> Edit
            </ContextMenu.Item>
          )}
          {canDelete && (
            <ContextMenu.Item
              onSelect={() => onDelete(message)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive cursor-pointer outline-none hover:bg-destructive/10 focus:bg-destructive/10"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </ContextMenu.Item>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
