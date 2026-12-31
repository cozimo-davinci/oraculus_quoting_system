import { useRef, useState } from 'react';
import { DropdownMenu, Popover } from 'radix-ui';
import {
  Check,
  CheckCheck,
  Copy,
  Edit3,
  Expand,
  Languages,
  Loader2,
  MoreHorizontal,
  Reply,
  Trash2,
  X,
} from 'lucide-react';
import type { UserRole } from '@sliding-doors/shared';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { VoiceNote } from '@/components/ui/viora/voice-note';
import { SupportFileCard } from '@/components/support/SupportFileCard';
import type { SupportPreviewableAttachment } from '@/components/support/SupportAttachmentPreviewModal';
import { getFileTypeMeta } from '@/lib/fileTypeMeta';
import { SUPPORTED_LANGUAGES, getLanguageLabel } from '@/constants/languages';
import { cn } from '@/lib/utils';

export interface SupportAttachmentItem {
  id: string;
  messageId: string | null;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'audio';
  sizeBytes: number;
  durationSec: number | null;
  transcriptText: string | null;
  detectedLang: string | null;
  signedUrl: string | null;
  createdAt: string;
}

export interface SupportMessageItem {
  id: string;
  thread_user_id: string;
  sender_id: string;
  sender_role: UserRole;
  sender_name: string;
  body: string;
  read_at: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  reply_to_id: string | null;
  reply_to: {
    id: string;
    senderName: string;
    body: string;
    deleted: boolean;
    hasMedia: boolean;
  } | null;
  extracted_links: string[];
  has_media: boolean;
  attachments: SupportAttachmentItem[];
}

export interface MessageTranslationState {
  translatedText: string;
  detectedLang: string | null;
  sourceTranscript: string | null;
  targetLang: string;
  visible: boolean;
}

interface SupportMessageBubbleProps {
  message: SupportMessageItem;
  isMine: boolean;
  canModerateDelete: boolean;
  isHighlighted?: boolean;
  preferredLang: string;
  translation?: MessageTranslationState;
  isTranslating?: boolean;
  onReply: (message: SupportMessageItem) => void;
  onEdit: (messageId: string, body: string) => Promise<void>;
  onRequestDelete: (message: SupportMessageItem) => void;
  onTranslate: (messageId: string, targetLang: string) => Promise<void>;
  onToggleTranslationVisibility: (messageId: string) => void;
  onJumpToMessage?: (messageId: string) => void;
  onPreviewAttachments?: (items: SupportPreviewableAttachment[], startIndex: number) => void;
}

export function SupportMessageBubble({
  message,
  isMine,
  canModerateDelete,
  isHighlighted = false,
  preferredLang,
  translation,
  isTranslating = false,
  onReply,
  onEdit,
  onRequestDelete,
  onTranslate,
  onToggleTranslationVisibility,
  onJumpToMessage,
  onPreviewAttachments,
}: SupportMessageBubbleProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.body);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [langFilter, setLangFilter] = useState('');
  const openingLangPickerRef = useRef(false);

  const openLangPicker = () => {
    openingLangPickerRef.current = true;
    // Defer opening until Radix ContextMenu / DropdownMenu finishes closing so its dismiss/focus-return doesn't immediately close the Popover
    window.setTimeout(() => {
      setShowLangPicker(true);
    }, 0);
  };

  const isDeleted = Boolean(message.deleted_at);
  const canEdit = isMine && !isDeleted && message.body.trim().length > 0;
  const canDelete = (isMine || canModerateDelete) && !isDeleted;
  const imageAttachments = message.attachments.filter((a) => a.kind === 'image');
  const fileAttachments = message.attachments.filter((a) => a.kind !== 'image' && a.kind !== 'audio');
  const audioAttachments = message.attachments.filter((a) => a.kind === 'audio');
  const previewableAttachments: SupportPreviewableAttachment[] = [
    ...imageAttachments,
    ...fileAttachments,
  ].map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    kind: a.kind,
    sizeBytes: a.sizeBytes,
    signedUrl: a.signedUrl,
  }));
  const hasAudio = audioAttachments.length > 0;
  const canTranslate = !isDeleted && (message.body.trim().length > 0 || hasAudio);

  const handleCopy = async () => {
    const textToCopy =
      message.body.trim() ||
      message.attachments.map((a) => a.transcriptText || a.fileName).join('\n');
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleSaveEdit = async () => {
    const trimmed = editDraft.trim();
    if (!trimmed || trimmed === message.body.trim()) {
      setIsEditing(false);
      return;
    }
    setIsSavingEdit(true);
    try {
      await onEdit(message.id, trimmed);
      setIsEditing(false);
    } catch {
      // Toast already surfaced by Support.tsx; keep edit mode open so user can retry or cancel
    } finally {
      setIsSavingEdit(false);
    }
  };

  const triggerTranslate = (langCode: string) => {
    setShowLangPicker(false);
    setLangFilter('');
    void onTranslate(message.id, langCode);
  };

  const filteredLangs = langFilter.trim()
    ? SUPPORTED_LANGUAGES.filter((l) =>
        `${l.name} ${l.nativeName} ${l.code}`.toLowerCase().includes(langFilter.trim().toLowerCase())
      )
    : SUPPORTED_LANGUAGES;

  const bubbleContent = (
    <div
      id={`support-msg-${message.id}`}
      className={cn(
        'group/msg flex flex-col transition-colors rounded-xl px-1 py-0.5',
        isMine ? 'items-end' : 'items-start',
        isHighlighted && 'bg-primary/10 ring-1 ring-primary/30'
      )}
    >
      {/* First name above bubble */}
      <div className="mb-1 flex items-center gap-1.5 px-1.5 text-[11px] font-semibold text-muted-foreground">
        <span className="text-foreground/85">{message.sender_name}</span>
        {message.sender_role === 'sysadmin' && (
          <span className="rounded bg-amber-500/15 px-1.5 py-0 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
            SysAdmin
          </span>
        )}
      </div>

      <div
        className={cn(
          'flex items-center gap-1.5 max-w-[92%] sm:max-w-[84%]',
          isMine ? 'flex-row-reverse' : 'flex-row'
        )}
      >
        <div
          className={cn(
            'rounded-2xl text-sm leading-relaxed shadow-xs space-y-2',
            // Consistent, responsive bubble widths across mobile, tablet, and desktop:
            // - Single-image bubbles hug the image width so text wraps neatly underneath with zero empty side gap.
            // - Multi-image bubbles match the 2-column grid width cleanly.
            // - Text/file bubbles stay within a crisp, comfortable reading measure.
            !isDeleted && !isEditing && imageAttachments.length === 1
              ? 'w-[min(78vw,310px)] sm:w-[310px] p-2.5'
              : !isDeleted && !isEditing && imageAttachments.length > 1
                ? 'w-[min(82vw,340px)] sm:w-[340px] p-2.5'
                : 'w-fit min-w-[120px] max-w-[min(82vw,420px)] md:max-w-[480px] lg:max-w-[540px] px-3.5 sm:px-4 py-2.5',
            isDeleted
              ? 'bg-muted/50 border border-dashed border-border text-muted-foreground italic'
              : isMine
                ? 'bg-user-bubble text-user-bubble-foreground border border-user-bubble-border rounded-br-sm'
                : 'bg-card border border-border text-foreground rounded-bl-sm'
          )}
        >
          {/* Quoted reply snippet */}
          {!isDeleted && message.reply_to && (
            <button
              type="button"
              onClick={() => onJumpToMessage?.(message.reply_to!.id)}
              className={cn(
                'block w-full rounded-lg border-l-2 px-2.5 py-1.5 text-left text-xs transition-opacity hover:opacity-90 cursor-pointer',
                isMine
                  ? 'border-l-primary bg-primary/10 dark:bg-black/25 text-user-bubble-foreground/90'
                  : 'border-l-primary bg-muted/70 text-muted-foreground'
              )}
            >
              <div className="font-semibold text-[11px] truncate">{message.reply_to.senderName}</div>
              <div className="truncate opacity-85">
                {message.reply_to.deleted
                  ? 'Deleted message'
                  : message.reply_to.body || (message.reply_to.hasMedia ? '[Attachment]' : '')}
              </div>
            </button>
          )}

          {isDeleted ? (
            <p className="text-xs">This message was deleted.</p>
          ) : isEditing ? (
            <div className="space-y-2 min-w-[220px] sm:min-w-[300px]">
              <Textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={3}
                maxLength={4000}
                className="bg-background text-foreground text-sm resize-none"
                autoFocus
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setEditDraft(message.body);
                    setIsEditing(false);
                  }}
                >
                  <X className="h-3 w-3 mr-1" /> Cancel
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={isSavingEdit || !editDraft.trim()}
                  onClick={() => void handleSaveEdit()}
                >
                  {isSavingEdit ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Check className="h-3 w-3 mr-1" />}
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Attachments (grouped tightly: images gallery, rounded-square file cards, voice notes) */}
              {imageAttachments.length > 0 && (
                imageAttachments.length === 1 ? (
                  (() => {
                    const img = imageAttachments[0];
                    const meta = getFileTypeMeta(img.fileName, img.mimeType);
                    if (!img.signedUrl) {
                      return (
                        <div className="w-fit rounded-xl border border-black/10 dark:border-white/10 bg-black/5 px-3 py-2 text-xs opacity-75">
                          Image unavailable ({img.fileName})
                        </div>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => onPreviewAttachments?.(previewableAttachments, 0)}
                        title={`Preview ${img.fileName}`}
                        className="group/img relative block w-full overflow-hidden rounded-xl border border-black/10 dark:border-white/15 bg-black/5 shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <img
                          src={img.signedUrl}
                          alt={img.fileName}
                          loading="lazy"
                          className="block w-full max-h-[360px] object-cover transition-transform duration-200 group-hover/img:scale-[1.015]"
                        />
                        <span
                          className={cn(
                            'pointer-events-none absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase shadow-xs opacity-90',
                            meta.badgeClass
                          )}
                        >
                          {meta.badge}
                        </span>
                        <span className="pointer-events-none absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover/img:opacity-100">
                          <Expand className="h-3.5 w-3.5" />
                        </span>
                      </button>
                    );
                  })()
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 w-full max-w-[340px]">
                    {imageAttachments.map((img, idx) => {
                      const meta = getFileTypeMeta(img.fileName, img.mimeType);
                      const spanWide = imageAttachments.length === 3 && idx === 0;
                      if (!img.signedUrl) {
                        return (
                          <div
                            key={img.id}
                            className={cn(
                              'flex items-center justify-center rounded-xl border border-black/10 dark:border-white/15 bg-black/5 px-2 text-center text-[11px] opacity-75',
                              spanWide ? 'col-span-2 aspect-[16/10]' : 'aspect-square'
                            )}
                          >
                            Image unavailable
                          </div>
                        );
                      }
                      return (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => onPreviewAttachments?.(previewableAttachments, idx)}
                          title={`Preview ${img.fileName}`}
                          className={cn(
                            'group/img relative overflow-hidden rounded-xl border border-black/10 dark:border-white/15 bg-black/5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            spanWide ? 'col-span-2 aspect-[16/10]' : 'aspect-square'
                          )}
                        >
                          <img
                            src={img.signedUrl}
                            alt={img.fileName}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover/img:scale-105"
                          />
                          <span
                            className={cn(
                              'pointer-events-none absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase shadow-xs opacity-90',
                              meta.badgeClass
                            )}
                          >
                            {meta.badge}
                          </span>
                          <span className="pointer-events-none absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover/img:opacity-100">
                            <Expand className="h-3 w-3" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )
              )}

              {fileAttachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {fileAttachments.map((att, idx) => (
                    <SupportFileCard
                      key={att.id}
                      fileName={att.fileName}
                      mimeType={att.mimeType}
                      sizeBytes={att.sizeBytes}
                      variant={isMine ? 'bubble-mine' : 'bubble-other'}
                      disabled={!att.signedUrl}
                      onPreview={
                        att.signedUrl
                          ? () =>
                              onPreviewAttachments?.(
                                previewableAttachments,
                                imageAttachments.length + idx
                              )
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}

              {audioAttachments.length > 0 && (
                <div className="space-y-2">
                  {audioAttachments.map((att) => (
                    <div key={att.id} className="text-foreground">
                      <VoiceNote
                        messageId={message.id}
                        audioSrc={att.signedUrl}
                        durationSec={att.durationSec}
                        transcript={att.transcriptText}
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Message text */}
              {message.body && (
                <div
                  className={cn(
                    'whitespace-pre-wrap break-words',
                    imageAttachments.length > 0 && 'px-1 pb-0.5'
                  )}
                >
                  {message.body}
                </div>
              )}
            </>
          )}
        </div>

        {/* Always-accessible hover / touch action trigger + anchored Radix Popover for 76-language picker */}
        {!isDeleted && !isEditing && (
          <Popover.Root
            open={showLangPicker}
            onOpenChange={(next) => {
              setShowLangPicker(next);
              if (!next) setLangFilter('');
            }}
          >
            <Popover.Anchor asChild>
              <div className="shrink-0">
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      aria-label="Message actions"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-70 sm:opacity-0 sm:group-hover/msg:opacity-100 focus:opacity-100 hover:bg-accent hover:text-foreground transition-all cursor-pointer"
                    >
                      {isTranslating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      ) : (
                        <MoreHorizontal className="h-4 w-4" />
                      )}
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      align={isMine ? 'end' : 'start'}
                      sideOffset={4}
                      onCloseAutoFocus={(e) => {
                        if (openingLangPickerRef.current) {
                          e.preventDefault();
                          openingLangPickerRef.current = false;
                        }
                      }}
                      className="z-50 min-w-[175px] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95"
                    >
                      <DropdownMenu.Item
                        onSelect={() => onReply(message)}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                      >
                        <Reply className="h-3.5 w-3.5 text-primary" /> Reply
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        onSelect={() => void handleCopy()}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                      >
                        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied ? 'Copied' : 'Copy'}
                      </DropdownMenu.Item>
                      {canTranslate && (
                        <>
                          <DropdownMenu.Item
                            onSelect={() => triggerTranslate(preferredLang)}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                          >
                            <Languages className="h-3.5 w-3.5 text-primary" />
                            Translate ({preferredLang.toUpperCase()})
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            onSelect={openLangPicker}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                          >
                            <Languages className="h-3.5 w-3.5 text-muted-foreground" />
                            Translate to other...
                          </DropdownMenu.Item>
                        </>
                      )}
                      {canEdit && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            setEditDraft(message.body);
                            setIsEditing(true);
                          }}
                          className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Edit
                        </DropdownMenu.Item>
                      )}
                      {canDelete && (
                        <>
                          <DropdownMenu.Separator className="my-1 h-px bg-border" />
                          <DropdownMenu.Item
                            onSelect={() => onRequestDelete(message)}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive cursor-pointer outline-none hover:bg-destructive/10 focus:bg-destructive/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </DropdownMenu.Item>
                        </>
                      )}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>
            </Popover.Anchor>

            <Popover.Portal>
              <Popover.Content
                align={isMine ? 'end' : 'start'}
                sideOffset={6}
                collisionPadding={12}
                className="z-50 w-64 rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-xl space-y-2 animate-in fade-in-0 zoom-in-95"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-foreground">
                    Translate ({SUPPORTED_LANGUAGES.length} languages)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowLangPicker(false)}
                    aria-label="Close language picker"
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  value={langFilter}
                  onChange={(e) => setLangFilter(e.target.value)}
                  placeholder="Search 75+ languages..."
                  aria-label="Filter translation languages"
                  autoFocus
                  className="w-full h-8 rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/20"
                />
                <div className="max-h-48 overflow-y-auto space-y-0.5 custom-scrollbar">
                  {filteredLangs.length === 0 ? (
                    <div className="py-4 text-center text-xs text-muted-foreground">
                      No matching languages
                    </div>
                  ) : (
                    filteredLangs.map((l) => (
                      <button
                        key={l.code}
                        type="button"
                        onClick={() => triggerTranslate(l.code)}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-accent cursor-pointer"
                      >
                        <span className="truncate">{l.name}</span>
                        <span className="text-[10px] text-muted-foreground ml-2 shrink-0">{l.nativeName}</span>
                      </button>
                    ))
                  )}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
      </div>

      {/* Non-destructive inline translation display */}
      {translation && translation.visible && !isDeleted && (
        <div className="mt-1.5 max-w-[88%] sm:max-w-[78%] rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground space-y-1">
          <div className="flex items-center justify-between gap-3 text-[10px] text-primary font-semibold">
            <span className="inline-flex items-center gap-1">
              <Languages className="h-3 w-3" />
              Translated to {getLanguageLabel(translation.targetLang)}
              {translation.detectedLang ? ` (from ${translation.detectedLang.toUpperCase()})` : ''}
            </span>
            <button
              type="button"
              onClick={() => onToggleTranslationVisibility(message.id)}
              className="hover:underline cursor-pointer"
            >
              Hide
            </button>
          </div>
          <p className="whitespace-pre-wrap break-words leading-relaxed">{translation.translatedText}</p>
        </div>
      )}

      {/* Timestamp, edited tag, translation restore link, read receipt */}
      <div className="mt-1 flex items-center gap-1.5 px-1.5 text-[10px] text-muted-foreground">
        <span>
          {new Date(message.created_at).toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          })}
        </span>
        {message.edited_at && !isDeleted && <span>· edited</span>}
        {translation && !translation.visible && !isDeleted && (
          <button
            type="button"
            onClick={() => onToggleTranslationVisibility(message.id)}
            className="text-primary hover:underline cursor-pointer"
          >
            · Show translation
          </button>
        )}
        {isMine && message.read_at && !isDeleted && (
          <span className="inline-flex items-center gap-0.5 text-primary" title="Read">
            <CheckCheck className="h-3 w-3" /> Read
          </span>
        )}
      </div>
    </div>
  );

  if (isDeleted || isEditing) {
    return bubbleContent;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{bubbleContent}</ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          if (openingLangPickerRef.current) {
            e.preventDefault();
            openingLangPickerRef.current = false;
          }
        }}
      >
        <ContextMenuItem onSelect={() => onReply(message)}>
          <Reply className="h-3.5 w-3.5 text-primary" /> Reply
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void handleCopy()}>
          <Copy className="h-3.5 w-3.5" /> Copy
        </ContextMenuItem>
        {canTranslate && (
          <>
            <ContextMenuItem onSelect={() => triggerTranslate(preferredLang)}>
              <Languages className="h-3.5 w-3.5 text-primary" /> Translate ({preferredLang.toUpperCase()})
            </ContextMenuItem>
            <ContextMenuItem onSelect={openLangPicker}>
              <Languages className="h-3.5 w-3.5 text-muted-foreground" /> Translate to other...
            </ContextMenuItem>
          </>
        )}
        {canEdit && (
          <ContextMenuItem
            onSelect={() => {
              setEditDraft(message.body);
              setIsEditing(true);
            }}
          >
            <Edit3 className="h-3.5 w-3.5" /> Edit
          </ContextMenuItem>
        )}
        {canDelete && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onSelect={() => onRequestDelete(message)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
