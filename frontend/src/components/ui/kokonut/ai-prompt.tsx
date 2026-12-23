import { useRef, useEffect, type ReactNode } from 'react';
import { ArrowUp, ListPlus, Mic, Square, Loader2, X, Reply } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LetterLimit } from '@/components/ui/viora/letter-limit';
import { AiAttachmentList, type ChatAttachmentItem } from './ai-attachment';
import { AiUploadButton } from './ai-upload';

interface AiPromptProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  isRunning: boolean;
  /** True when user cannot send OR queue (e.g. read-only quote or unsaved calculator edits). */
  isBlocked?: boolean;
  /** Allow queueing follow-up messages while Dalibor is running. */
  canQueue?: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  recordingSeconds: number;
  onToggleRecording: () => void;
  replyTo?: { id: string; role: 'user' | 'assistant'; content: string } | null;
  onCancelReply?: () => void;
  pendingVoiceMeta?: { audioPath: string; durationSec: number | null; trimmedSeconds?: number } | null;
  onClearVoiceMeta?: () => void;
  attachments?: ChatAttachmentItem[];
  onFilesSelected?: (files: FileList) => void;
  onRemoveAttachment?: (id: string) => void;
  contextSlot?: ReactNode;
  maxLength?: number;
  placeholder?: string;
  disabledHint?: string;
}

export function AiPrompt({
  value,
  onChange,
  onSubmit,
  isRunning,
  isBlocked = false,
  canQueue = false,
  isRecording,
  isTranscribing,
  recordingSeconds,
  onToggleRecording,
  replyTo,
  onCancelReply,
  pendingVoiceMeta,
  onClearVoiceMeta,
  attachments = [],
  onFilesSelected,
  onRemoveAttachment,
  contextSlot,
  maxLength = 4000,
  placeholder = 'Describe doors, sizes, finishes, or ask to modify a quote...',
  disabledHint,
}: AiPromptProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  const hasContent = value.trim().length > 0 || attachments.length > 0;
  const overLimit = value.length > maxLength;
  const isQueueMode = isRunning && canQueue && !isBlocked;
  const canSend =
    hasContent &&
    !overLimit &&
    !isBlocked &&
    !isRecording &&
    !isTranscribing &&
    (!isRunning || canQueue);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="rounded-3xl bg-card border border-border shadow-md transition-shadow focus-within:ring-2 focus-within:ring-primary/25 overflow-hidden">
      {replyTo && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border text-xs text-muted-foreground">
          <div className="flex items-center gap-2 min-w-0">
            <Reply className="w-3.5 h-3.5 text-primary shrink-0" />
            <span className="truncate">
              Replying to <strong className="text-foreground">{replyTo.role}</strong>: &ldquo;{replyTo.content.slice(0, 90)}&rdquo;
            </span>
          </div>
          {onCancelReply && (
            <button type="button" onClick={onCancelReply} className="hover:text-foreground cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {pendingVoiceMeta && (
        <div className="flex items-center justify-between gap-2 px-4 py-1.5 bg-primary/10 border-b border-primary/20 text-xs text-primary">
          <span className="font-medium truncate">
            Voice note attached ({pendingVoiceMeta.durationSec ? `${Math.round(pendingVoiceMeta.durationSec)}s` : 'ready'}
            {pendingVoiceMeta.trimmedSeconds && pendingVoiceMeta.trimmedSeconds >= 0.4
              ? `, trimmed ${pendingVoiceMeta.trimmedSeconds.toFixed(1)}s silence`
              : ''}
            ) — edit transcript or press Send
          </span>
          {onClearVoiceMeta && (
            <button type="button" onClick={onClearVoiceMeta} className="hover:opacity-75 cursor-pointer shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {attachments.length > 0 && (
        <div className="px-4 pt-2.5 pb-1 border-b border-border/50 bg-muted/20">
          <AiAttachmentList items={attachments} onRemove={onRemoveAttachment} />
        </div>
      )}

      <div className="px-4 pt-3 pb-2">
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          maxLength={maxLength}
          disabled={isBlocked}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => {
            setTimeout(() => {
              textareaRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }, 150);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (canSend) onSubmit();
            }
          }}
          placeholder={
            isRecording
              ? 'Listening... click Stop to transcribe'
              : isQueueMode
                ? 'Type a follow-up message to queue next...'
                : placeholder
          }
          className="w-full resize-none bg-transparent text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none leading-relaxed max-h-40 custom-scrollbar disabled:opacity-60"
        />
      </div>

      <div className="flex items-center justify-between px-3 pb-2.5 pt-1 gap-2">
        <div className="flex items-center gap-2 min-w-0 pl-1">
          <div className="text-[11px] text-muted-foreground truncate">
            {isRecording ? (
              <span className="inline-flex items-center gap-1.5 text-destructive font-semibold">
                <span className="w-2 h-2 rounded-full bg-destructive animate-pulse" />
                Recording {formatTimer(recordingSeconds)}
              </span>
            ) : isTranscribing ? (
              <span className="inline-flex items-center gap-1.5 text-primary font-medium">
                <Loader2 className="w-3 h-3 animate-spin" /> Cleaning &amp; transcribing voice...
              </span>
            ) : isBlocked ? (
              <span>{disabledHint || 'Editing is currently disabled.'}</span>
            ) : isQueueMode ? (
              <span>Dalibor is working &bull; Enter queues your next message</span>
            ) : (
              <span className="hidden sm:inline">Enter to send &bull; Shift+Enter for new line</span>
            )}
          </div>
          {contextSlot}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <LetterLimit current={value.length} max={maxLength} showFrom={Math.floor(maxLength * 0.5)} />

          {onFilesSelected && (
            <AiUploadButton
              disabled={isBlocked || isRecording || isTranscribing}
              onFilesSelected={onFilesSelected}
            />
          )}

          <button
            type="button"
            onClick={onToggleRecording}
            disabled={isBlocked || isTranscribing}
            title={isRecording ? 'Stop recording' : 'Record voice message (auto-trims silence)'}
            className={cn(
              'inline-flex items-center justify-center h-9 w-9 rounded-full border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
              isRecording
                ? 'bg-destructive text-white border-destructive animate-pulse'
                : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-accent'
            )}
          >
            {isTranscribing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isRecording ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onSubmit}
            disabled={!canSend}
            title={isQueueMode ? 'Queue message to send next' : isRunning ? 'Wait for current turn to finish' : 'Send message'}
            className={cn(
              'inline-flex items-center justify-center h-9 w-9 rounded-full transition-all cursor-pointer',
              canSend
                ? 'bg-foreground text-background hover:opacity-90 shadow-xs'
                : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
            )}
          >
            {isQueueMode ? (
              <ListPlus className="w-4 h-4" />
            ) : isRunning && !canQueue ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
