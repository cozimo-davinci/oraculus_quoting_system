import { useEffect, useRef, useState } from 'react';
import { Play, Pause, FileText, Loader2, Volume2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface VoiceNoteProps {
  messageId: string;
  /** Optional direct signed URL (e.g. Support Chat Storage). Falls back to `/api/ai/voice/:messageId`. */
  audioSrc?: string | null;
  durationSec?: number | null;
  transcript?: string | null;
  className?: string;
}

const BARS = [35, 65, 50, 85, 60, 95, 45, 75, 90, 55, 70, 40, 80, 60, 50, 75, 45, 65];

function formatSec(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * VioraUI-inspired Voice Note player streaming authenticated audio from
 * GET /api/ai/voice/:messageId with an inline Transcript toggle.
 */
export function VoiceNote({ messageId, audioSrc, durationSec, transcript, className }: VoiceNoteProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const durationRef = useRef<number>(durationSec || 0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [resolvedDuration, setResolvedDuration] = useState<number>(durationSec || 0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const nextDur = durationSec || 0;
    durationRef.current = nextDur;
    setResolvedDuration(nextDur);
  }, [durationSec]);

  // Clean up object URL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  // Pause & tear down audio element on unmount or message change
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.onloadedmetadata = null;
        audioRef.current.ontimeupdate = null;
        audioRef.current.onended = null;
        audioRef.current = null;
      }
      setIsPlaying(false);
      setProgress(0);
      setCurrentTime(0);
    };
  }, [messageId]);

  // Refresh signed URL on an existing paused audio element when Storage URL rotates
  useEffect(() => {
    if (audioSrc && audioRef.current && audioRef.current.paused && audioRef.current.src !== audioSrc) {
      audioRef.current.src = audioSrc;
    }
  }, [audioSrc]);

  const handleTogglePlay = async () => {
    setError(null);

    if (isPlaying && audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }

    // If audioSrc was explicitly passed as null (e.g. Support attachment failed to sign), do not fall back to /api/ai/voice
    if (audioSrc === null) {
      setError('Audio unavailable');
      return;
    }

    let url = audioSrc ?? audioUrl;
    if (!url) {
      setIsLoading(true);
      try {
        const res = await fetch(`/api/ai/voice/${encodeURIComponent(messageId)}`, {
          credentials: 'include',
        });
        if (!res.ok) throw new Error('Audio unavailable');
        const blob = await res.blob();
        url = URL.createObjectURL(blob);
        setAudioUrl(url);
      } catch {
        setError('Audio unavailable');
        setIsLoading(false);
        return;
      } finally {
        setIsLoading(false);
      }
    }

    if (!audioRef.current) {
      const audio = new Audio(url);
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          durationRef.current = audio.duration;
          setResolvedDuration(audio.duration);
        }
      };
      audio.ontimeupdate = () => {
        setCurrentTime(audio.currentTime);
        const total =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : durationRef.current || 1;
        setProgress(Math.min(1, audio.currentTime / total));
      };
      audio.onended = () => {
        setIsPlaying(false);
        setProgress(0);
        setCurrentTime(0);
      };
      audioRef.current = audio;
    }

    try {
      await audioRef.current.play();
      setIsPlaying(true);
    } catch {
      setError('Playback blocked');
    }
  };

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex items-center gap-2 sm:gap-3 rounded-2xl bg-background/70 border border-border/80 px-2.5 sm:px-3 py-2 min-w-0">
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          disabled={isLoading}
          className="h-8 w-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 hover:bg-primary/90 transition-colors cursor-pointer"
          aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
        >
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : isPlaying ? (
            <Pause className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
          )}
        </button>

        {/* Waveform Bars */}
        <div className="flex items-center gap-[3px] h-7 flex-1 min-w-[64px]">
          {BARS.map((heightPct, idx) => {
            const barProgress = (idx + 1) / BARS.length;
            const active = barProgress <= progress;
            return (
              <div
                key={idx}
                style={{ height: `${heightPct}%` }}
                className={cn(
                  'flex-1 rounded-full transition-colors',
                  active ? 'bg-primary' : 'bg-muted-foreground/30'
                )}
              />
            );
          })}
        </div>

        <span className="text-[11px] font-mono text-muted-foreground shrink-0 flex items-center gap-1 tabular-nums">
          <Volume2 className="w-3 h-3" />
          {isPlaying ? formatSec(currentTime) : formatSec(resolvedDuration)}
        </span>

        {transcript && (
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            aria-label={showTranscript ? 'Hide transcript' : 'Show transcript'}
            aria-expanded={showTranscript}
            title="Toggle transcript"
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0',
              showTranscript
                ? 'bg-primary/15 border-primary/40 text-primary'
                : 'bg-card border-border text-muted-foreground hover:text-foreground'
            )}
          >
            <FileText className="w-3 h-3" />
            <span className="hidden sm:inline">Transcript</span>
          </button>
        )}
      </div>

      {error && <p className="text-[11px] text-destructive px-1">{error}</p>}

      {showTranscript && transcript && (
        <div className="rounded-xl bg-background/60 border border-border/70 px-3 py-2 text-xs text-foreground/90 leading-relaxed whitespace-pre-wrap">
          {transcript}
        </div>
      )}
    </div>
  );
}
