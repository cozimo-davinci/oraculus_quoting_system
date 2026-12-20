import { useRef, useEffect } from 'react';
import { ArrowUp, Mic, Square, Loader2, X, Reply } from 'lucide-react';
import { cn } from '@/lib/utils';

interface AiPromptProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  isRunning: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  recordingSeconds: number;
  onToggleRecording: () => void;
  replyTo?: { id: string; role: 'user' | 'assistant'; content: string } | null;
  onCancelReply?: () => void;
  pendingVoiceMeta?: { audioPath: string; durationSec: number | null } | null;
  onClearVoiceMeta?: () => void;
  placeholder?: string;
  disabledHint?: string;
}

export function AiPrompt({
  value,
  onChange,
  onSubmit,
  isRunning,
  isRecording,
  isTranscribing,
  recordingSeconds,
  onToggleRecording,
  replyTo,
  onCancelReply,
  pendingVoiceMeta,
  onClearVoiceMeta,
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

  const canSend = value.trim().length > 0 && !isRunning && !isRecording && !isTranscribing;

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
          <span className="font-medium">
            Voice note attached ({pendingVoiceMeta.durationSec ? `${Math.round(pendingVoiceMeta.durationSec)}s` : 'ready'}) — edit transcript below or press Send
          </span>
          {onClearVoiceMeta && (
            <button type="button" onClick={onClearVoiceMeta} className="hover:opacity-75 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="px-4 pt-3 pb-2">
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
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
          placeholder={isRecording ? 'Listening... click Stop to transcribe' : placeholder}
          className="w-full resize-none bg-transparent text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none leading-relaxed max-h-40 custom-scrollbar"
        />
      </div>

      <div className="flex items-center justify-between px-3 pb-2.5 pt-1 gap-2">
        <div className="text-[11px] text-muted-foreground pl-1 truncate">
          {isRecording ? (
            <span className="inline-flex items-center gap-1.5 text-destructive font-semibold">
              <span className="w-2 h-2 rounded-full bg-destructive animate-pulse" />
              Recording {formatTimer(recordingSeconds)}
            </span>
          ) : isTranscribing ? (
            <span className="inline-flex items-center gap-1.5 text-primary font-medium">
              <Loader2 className="w-3 h-3 animate-spin" /> Transcribing voice message...
            </span>
          ) : isRunning ? (
            <span>{disabledHint || 'Dalibor is working — you can draft your next message...'}</span>
          ) : (
            <span>Enter to send &bull; Shift+Enter for new line</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleRecording}
            disabled={isTranscribing}
            title={isRecording ? 'Stop recording' : 'Record voice message'}
            className={cn(
              'inline-flex items-center justify-center h-9 w-9 rounded-full border transition-all cursor-pointer disabled:opacity-50',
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
            title={isRunning ? 'Wait for current turn to finish' : 'Send message'}
            className={cn(
              'inline-flex items-center justify-center h-9 w-9 rounded-full transition-all cursor-pointer',
              canSend
                ? 'bg-foreground text-background hover:opacity-90 shadow-xs'
                : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
            )}
          >
            {isRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
