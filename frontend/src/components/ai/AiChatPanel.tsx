import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ExternalLink,
  FileText,
  DollarSign,
  Loader2,
  AlertCircle,
  RotateCcw,
  Copy,
  Check,
  Reply,
  Pencil,
  Save,
  Bot,
  FileInput,
  Square,
} from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import { Button } from '@/components/ui/button';
import { useQuoteStore } from '@/app/store/quoteStore';
import { DotField } from '@/components/ui/kokonut/dot-field';
import { AiPrompt } from '@/components/ui/kokonut/ai-prompt';
import { AiSuggestions } from '@/components/ui/kokonut/ai-suggestions';
import { AiToolCalls, type ToolTraceItem } from '@/components/ui/kokonut/ai-tool-calls';
import { AiReasoning } from '@/components/ui/kokonut/ai-reasoning';
import { AiContextMeter } from '@/components/ui/kokonut/ai-context-meter';
import { AiMessageQueue, type QueuedChatMessage } from '@/components/ui/kokonut/ai-message-queue';
import { AiPlan } from '@/components/ui/kokonut/ai-plan';
import { AiTerminal } from '@/components/ui/kokonut/ai-terminal';
import { AiCheckpoint } from '@/components/ui/kokonut/ai-checkpoint';
import { type ChatAttachmentItem } from '@/components/ui/kokonut/ai-attachment';
import { AiUploadDropOverlay, parseAttachmentFiles } from '@/components/ui/kokonut/ai-upload';
import { FluidOrb } from '@/components/ui/viora/fluid-orb';
import { VoiceNote } from '@/components/ui/viora/voice-note';
import { preprocessVoiceBlob } from '@/lib/audioPreprocess';

interface InternalQueuedMessage extends QueuedChatMessage {
  fullContent: string;
  replyTo?: { id: string; role: 'user' | 'assistant'; content: string } | null;
  pendingVoice?: { audioPath: string; durationSec: number | null; trimmedSeconds?: number } | null;
}

const MAX_QUEUED_MESSAGES = 5;
const MAX_PROMPT_CHARS = 4000;

function composeMessageWithAttachments(text: string, attachments: ChatAttachmentItem[]): string {
  const base = text.trim();
  if (attachments.length === 0) return base.slice(0, MAX_PROMPT_CHARS);
  const attBlock = attachments
    .map((a) => `[Attached Spec: ${a.name}]\n${a.textContent}`)
    .join('\n\n');
  const combined = base ? `${base}\n\n${attBlock}` : attBlock;
  return combined.length > MAX_PROMPT_CHARS
    ? `${combined.slice(0, MAX_PROMPT_CHARS - 16)}\n…[truncated]`
    : combined;
}

export interface ProposalOptionPreview {
  tabName: string;
  series: string;
  panels: string;
  dimensions: string;
  total: number;
  svg: string;
}

export interface AgentProgressStep {
  id: string;
  label: string;
  status: 'running' | 'ok' | 'error';
  tool?: string;
  summary?: string;
  durationMs?: number;
}

export interface AgentProgressState {
  phase: 'starting' | 'thinking' | 'tool' | 'pricing' | 'saving';
  label: string;
  updatedAt: string;
  steps: AgentProgressStep[];
}

export interface ProposalSnapshot {
  proposalId: string;
  expiresAt: string;
  targetQuoteId: string | null;
  quoteName: string;
  customerName: string | null;
  catalogVersion: string;
  grandTotal: number;
  options: ProposalOptionPreview[];
  confirmed?: {
    quoteId: string;
    mode: 'save' | 'link' | 'pdf';
    includePricing?: boolean;
    postVersion?: number | null;
    wasCreated?: boolean;
    canRevert?: boolean;
    calculatorUrl: string;
    pdfUrl: string | null;
  };
  reverted?: {
    at: string;
    wasCreated: boolean;
    quoteId: string | null;
  };
}

function normalizeProposalSvg(rawSvg: string, scopeKey: string): string {
  if (!rawSvg) return '';
  const safeScope = scopeKey.replace(/[^A-Za-z0-9_-]/g, '');

  // M10: Parse & sanitize SVG via DOMParser before injecting into the DOM
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
      return '';
    }
    const FORBIDDEN_TAGS = new Set([
      'script',
      'foreignobject',
      'iframe',
      'object',
      'embed',
      'applet',
      'link',
      'meta',
      'audio',
      'video',
      'animate',
      'set',
    ]);
    const walk = (el: Element) => {
      for (const child of Array.from(el.children)) {
        const tag = child.tagName.toLowerCase();
        if (FORBIDDEN_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        walk(child);
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (name === 'href' || name === 'xlink:href' || name === 'src') {
          // Only allow local fragment refs (#...) inside door SVGs
          if (!val.startsWith('#')) {
            el.removeAttribute(attr.name);
          }
        } else if (name === 'style' && /url\s*\(|expression\s*\(|javascript:/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
    };
    walk(root);

    if (root.getAttribute('height') === '100%') {
      root.setAttribute('height', 'auto');
    }
    const existingStyle = root.getAttribute('style');
    if (existingStyle) {
      const cleanedStyle = existingStyle.replace(/max-height\s*:\s*[^;]*;?/gi, '').trim();
      if (cleanedStyle) root.setAttribute('style', cleanedStyle);
      else root.removeAttribute('style');
    }

    // Namespace <defs> IDs per card instance so persisted proposals never collide in the DOM
    let out = new XMLSerializer().serializeToString(root);
    const ids = new Set<string>();
    const idRegex = /\bid="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = idRegex.exec(out)) !== null) {
      if (m[1]) ids.add(m[1]);
    }
    for (const id of ids) {
      if (id.startsWith(`${safeScope}-`)) continue;
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const nextId = `${safeScope}-${id}`;
      out = out
        .replace(new RegExp(`id="${escaped}"`, 'g'), `id="${nextId}"`)
        .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${nextId})`)
        .replace(new RegExp(`href="#${escaped}"`, 'g'), `href="#${nextId}"`);
    }
    return out;
  }

  return '';
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  edited?: boolean;
  replyTo?: { id: string; role: 'user' | 'assistant'; content: string } | null;
  proposal?: ProposalSnapshot | null;
  audioPath?: string | null;
  audioDurationSec?: number | null;
  reasoning?: string | null;
  toolTrace?: ToolTraceItem[] | null;
}

export interface ConversationMeta {
  id: string;
  title: string;
  quote_id?: string | null;
  status: 'idle' | 'running' | 'error';
  active_run_id?: string | null;
  progress?: AgentProgressState | null;
  last_heartbeat_at?: string | null;
  last_error?: string | null;
  updated_at: string;
}

interface AiChatPanelProps {
  mode: 'standalone' | 'calculator-draft';
  conversationId: string | null;
  onConversationCreated?: (conv: ConversationMeta) => void;
  onConversationUpdated?: () => void;
  quoteId?: string | null;
  canEditQuote?: boolean;
  isCalculatorDirty?: boolean;
  isSavingCalculator?: boolean;
  onSaveCalculatorFirst?: () => Promise<boolean>;
  onAppliedToDraft?: () => void;
}

const STANDALONE_SUGGESTIONS = [
  {
    label: '4-Panel Amalfi Patio Door',
    prompt:
      'Create a quote named Main Patio: Amalfi 4-panel custom 178 by 118, New Construction, Black interior and exterior, Tutto Nero, retractable screen.',
  },
  {
    label: 'Capri 2-Panel Renovation',
    prompt:
      'Price a Capri 2-panel standard 71.5 by 79.25 renovation retrofit in Black exterior, White interior, DaVinci package.',
  },
  {
    label: 'Multi-Door Quote',
    prompt:
      'Create a 2-door quote: Door 1 Front Kitchen Capri 2-panel 71.5x79.25 Black exterior; Door 2 Rear Family Room Amalfi 3-panel 107.875x95.25 White with 18 inch transom.',
  },
];

const CALCULATOR_SUGGESTIONS = [
  {
    label: 'Add Black Paint & Tutto Nero',
    prompt: 'Load this quote and update all doors to Black interior and exterior with Tutto Nero package.',
  },
  {
    label: 'Add Retractable Screens',
    prompt: 'Load this quote and enable retractable screens on all doors, keeping screens excluded from discounts.',
  },
  {
    label: 'Add a 2nd Door Option',
    prompt: 'Load this quote and add a second line item: Capri 2-panel 71.5 by 79.25 renovation retrofit in Black exterior.',
  },
];

export function AiChatPanel({
  mode,
  conversationId,
  onConversationCreated,
  onConversationUpdated,
  quoteId,
  canEditQuote = true,
  isCalculatorDirty = false,
  isSavingCalculator = false,
  onSaveCalculatorFirst,
  onAppliedToDraft,
}: AiChatPanelProps) {
  const navigate = useNavigate();

  const [activeConv, setActiveConv] = useState<ConversationMeta | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [input, setInput] = useState('');
  const [replyTo, setReplyTo] = useState<{ id: string; role: 'user' | 'assistant'; content: string } | null>(null);
  const [pendingVoice, setPendingVoice] = useState<{
    audioPath: string;
    durationSec: number | null;
    trimmedSeconds?: number;
  } | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachmentItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [queuedMessages, setQueuedMessages] = useState<InternalQueuedMessage[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [revertingProposalId, setRevertingProposalId] = useState<string | null>(null);
  const [applyingProposalId, setApplyingProposalId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  // Voice Recording
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (mediaRecorderRef.current) {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.ondataavailable = null;
        if (mediaRecorderRef.current.state !== 'inactive') {
          try {
            mediaRecorderRef.current.stop();
          } catch {
            // ignore teardown error
          }
        }
        mediaRecorderRef.current = null;
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
    };
  }, []);

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const fetchSeqRef = useRef(0);
  const lastUpdatedAtRef = useRef<string | undefined>(undefined);
  const lastProgressKeyRef = useRef<string | undefined>(undefined);
  const onConversationUpdatedRef = useRef(onConversationUpdated);
  onConversationUpdatedRef.current = onConversationUpdated;

  const fetchConversation = useCallback(
    async (
      convId: string,
      silent = false
    ): Promise<{ status?: string; updatedAt?: string; progressKey?: string } | null> => {
      const seq = ++fetchSeqRef.current;
      if (!silent) setIsLoading(true);
      try {
        const { data } = await API.get(`/ai/conversations/${encodeURIComponent(convId)}`);
        if (seq !== fetchSeqRef.current) return null;
        const conv = (data.conversation || null) as ConversationMeta | null;
        setActiveConv(conv);
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        if (conv?.status === 'error' && conv?.last_error) {
          setErrorBanner(String(conv.last_error));
        } else {
          setErrorBanner(null);
        }
        const progressKey = conv?.progress
          ? `${conv.progress.updatedAt}:${conv.progress.steps?.length ?? 0}:${conv.progress.label}`
          : '';
        return { status: conv?.status, updatedAt: conv?.updated_at, progressKey };
      } catch (err) {
        if (seq === fetchSeqRef.current && !silent) {
          console.error('Failed to hydrate Dalibor conversation:', err);
          setErrorBanner('Unable to load conversation.');
        }
        return null;
      } finally {
        if (seq === fetchSeqRef.current && !silent) setIsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    setQueuedMessages([]);
    setAttachments([]);
    if (conversationId) {
      void fetchConversation(conversationId);
    } else {
      fetchSeqRef.current += 1;
      setActiveConv(null);
      setMessages([]);
      setErrorBanner(null);
    }
  }, [conversationId, fetchConversation]);

  // Chained backoff polling while conversation is running (pauses in hidden tabs, capped at 10 min, no overlap).
  // `activeConv?.updated_at` is intentionally kept in a ref (not deps) so progress updates never reset `MAX_POLL_MS`.
  lastUpdatedAtRef.current = activeConv?.updated_at;
  lastProgressKeyRef.current = activeConv?.progress
    ? `${activeConv.progress.updatedAt}:${activeConv.progress.steps?.length ?? 0}:${activeConv.progress.label}`
    : '';

  useEffect(() => {
    const convId = activeConv?.id;
    const initialStatus = activeConv?.status;
    setPollTimedOut(false);
    if (!convId || initialStatus !== 'running') return;

    const MAX_POLL_MS = 10 * 60_000;
    const startedAt = Date.now();
    let cancelled = false;
    let timerId: number | null = null;
    let consecutiveUnchanged = 0;
    let lastUpdatedAt = lastUpdatedAtRef.current;
    let lastProgressKey = lastProgressKeyRef.current;
    let lastStatus: string = initialStatus;

    const scheduleNext = () => {
      if (cancelled) return;
      if (Date.now() - startedAt >= MAX_POLL_MS) {
        setPollTimedOut(true);
        return;
      }
      const delayMs =
        consecutiveUnchanged < 4 ? 1800 : consecutiveUnchanged < 10 ? 3000 : 4500;
      timerId = window.setTimeout(() => void tick(), delayMs);
    };

    const tick = async () => {
      if (cancelled || document.hidden) return;
      const result = await fetchConversation(convId, true);
      if (cancelled) return;
      if (result) {
        const statusChanged = result.status !== lastStatus;
        const updatedChanged = result.updatedAt !== lastUpdatedAt;
        const progressChanged = result.progressKey !== lastProgressKey;
        if (statusChanged || updatedChanged || progressChanged) {
          consecutiveUnchanged = 0;
          lastStatus = result.status || lastStatus;
          lastUpdatedAt = result.updatedAt || lastUpdatedAt;
          lastProgressKey = result.progressKey ?? lastProgressKey;
          if (statusChanged || updatedChanged) {
            onConversationUpdatedRef.current?.();
          }
        } else {
          consecutiveUnchanged += 1;
        }
        if (result.status && result.status !== 'running') {
          return; // Stop polling immediately once workflow completes
        }
      } else {
        consecutiveUnchanged += 1;
      }
      scheduleNext();
    };

    const onVisibilityChange = () => {
      if (cancelled || document.hidden) return;
      if (timerId !== null) window.clearTimeout(timerId);
      void tick();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeConv?.id, activeConv?.status, fetchConversation]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeConv?.status, activeConv?.progress?.steps?.length]);

  useEffect(() => {
    if (!isRecording) return;
    const interval = window.setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(interval);
  }, [isRecording]);

  const ensureConversation = async (): Promise<string | null> => {
    if (activeConv?.id) return activeConv.id;
    try {
      const { data } = await API.post('/ai/conversations', {
        title: mode === 'calculator-draft' ? 'Calculator Quote Chat' : 'New Quote Chat',
        ...(quoteId ? { quoteId } : {}),
      });
      const created = data.conversation as ConversationMeta;
      setActiveConv(created);
      onConversationCreated?.(created);
      return created.id;
    } catch {
      toast.error('Failed to start conversation with Dalibor');
      return null;
    }
  };

  const isReadOnlyCalculator = mode === 'calculator-draft' && !canEditQuote;
  const isComposerBlocked = isReadOnlyCalculator || (mode === 'calculator-draft' && isCalculatorDirty);

  const handleFilesSelected = useCallback(
    async (files: FileList | File[]) => {
      if (isComposerBlocked) return;
      const { added, errors } = await parseAttachmentFiles(files, attachments.length);
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added]);
        toast.success(
          `Attached ${added.length} spec file${added.length === 1 ? '' : 's'} for Dalibor.`
        );
      }
      for (const errMsg of errors) {
        toast.warning(errMsg);
      }
    },
    [attachments.length, isComposerBlocked]
  );

  const dispatchMessage = useCallback(
    async (opts: {
      content: string;
      voice?: { audioPath: string; durationSec: number | null } | null;
      reply?: { id: string; role: 'user' | 'assistant'; content: string } | null;
    }) => {
      setIsSubmitting(true);
      setErrorBanner(null);
      try {
        const convId = await ensureConversation();
        if (!convId) return;

        const { data } = await API.post(`/ai/conversations/${encodeURIComponent(convId)}/messages`, {
          content: opts.content,
          ...(quoteId ? { quoteId } : {}),
          ...(opts.voice ? { audioPath: opts.voice.audioPath, audioDurationSec: opts.voice.durationSec } : {}),
          ...(opts.reply ? { replyTo: opts.reply } : {}),
        });

        if (data.userMessage) {
          setMessages((prev) => [...prev, data.userMessage as ChatMessageItem]);
        }
        setActiveConv((prev) => (prev ? { ...prev, status: 'running', last_error: null } : prev));
        onConversationUpdatedRef.current?.();
      } catch (err: unknown) {
        const axiosErr = err as { response?: { status?: number; data?: { error?: string } } };
        if (axiosErr?.response?.status === 409) {
          toast.info('Dalibor is still finishing the previous turn. Please wait a moment.');
        } else {
          setErrorBanner(axiosErr?.response?.data?.error || 'Failed to send message.');
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quoteId, activeConv?.id, mode]
  );

  const handleSend = async (overrideText?: string) => {
    const rawText = overrideText !== undefined ? overrideText : input;
    const activeAttachments = overrideText !== undefined ? [] : attachments;
    const composed = composeMessageWithAttachments(rawText, activeAttachments);
    if (!composed || isReadOnlyCalculator) return;

    if (mode === 'calculator-draft' && isCalculatorDirty) {
      toast.warning('Save your quote first so Dalibor reads your latest edits.');
      return;
    }

    // If Dalibor is currently running, queue the follow-up message (up to 5)
    if (isSubmitting || activeConv?.status === 'running') {
      if (queuedMessages.length >= MAX_QUEUED_MESSAGES) {
        toast.warning(`Queue is full (max ${MAX_QUEUED_MESSAGES} messages).`);
        return;
      }
      const previewLabel =
        rawText.trim() ||
        activeAttachments.map((a) => a.name).join(', ');
      setQueuedMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          content: previewLabel,
          fullContent: composed,
          createdAt: Date.now(),
          attachmentCount: activeAttachments.length,
          hasVoice: Boolean(pendingVoice),
          replyTo,
          pendingVoice,
        },
      ]);
      if (overrideText === undefined) {
        setInput('');
        setAttachments([]);
        setReplyTo(null);
        setPendingVoice(null);
      }
      toast.info('Message queued — will send automatically when Dalibor finishes.');
      return;
    }

    const voiceToSend = overrideText === undefined ? pendingVoice : null;
    const replyToSend = overrideText === undefined ? replyTo : null;
    if (overrideText === undefined) {
      setInput('');
      setAttachments([]);
      setReplyTo(null);
      setPendingVoice(null);
    }

    await dispatchMessage({
      content: composed,
      voice: voiceToSend,
      reply: replyToSend,
    });
  };

  // Auto-dispatch next queued message once Dalibor finishes its active turn
  useEffect(() => {
    if (
      queuedMessages.length === 0 ||
      isSubmitting ||
      activeConv?.status !== 'idle' ||
      isComposerBlocked
    ) {
      return;
    }
    const [nextItem, ...rest] = queuedMessages;
    setQueuedMessages(rest);
    void dispatchMessage({
      content: nextItem.fullContent,
      voice: nextItem.pendingVoice ?? null,
      reply: nextItem.replyTo ?? null,
    });
  }, [queuedMessages, isSubmitting, activeConv?.status, isComposerBlocked, dispatchMessage]);

  const handleRetry = async () => {
    if (!activeConv?.id || activeConv.status === 'running' || isReadOnlyCalculator) return;
    if (mode === 'calculator-draft' && isCalculatorDirty) {
      toast.warning('Save your quote first so Dalibor reads your latest edits.');
      return;
    }
    setErrorBanner(null);
    try {
      await API.post(`/ai/conversations/${encodeURIComponent(activeConv.id)}/retry`);
      setActiveConv((prev) =>
        prev
          ? {
              ...prev,
              status: 'running',
              last_error: null,
              progress: {
                phase: 'starting',
                label: 'Retrying request with Dalibor...',
                updatedAt: new Date().toISOString(),
                steps: [],
              },
            }
          : prev
      );
    } catch {
      toast.error('Retry failed');
    }
  };

  const handleCancelRun = async () => {
    if (!activeConv?.id || isCancelling) return;
    setIsCancelling(true);
    try {
      await API.post(`/ai/conversations/${encodeURIComponent(activeConv.id)}/cancel`);
      setActiveConv((prev) => (prev ? { ...prev, status: 'idle', active_run_id: null, progress: null } : prev));
      toast.info('Stopped Dalibor.');
      onConversationUpdated?.();
    } catch {
      toast.error('Could not stop the active run.');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleToggleRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';

      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      chunksRef.current = [];
      recordStartRef.current = Date.now();
      setRecordingSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 100) / 10);
        const blob = new Blob(chunksRef.current, { type: preferredMime.split(';')[0] });
        if (blob.size === 0) return;
        if (blob.size > 5 * 1024 * 1024) {
          toast.error('Voice clip exceeds 5 MB limit. Please record a shorter clip.');
          return;
        }

        setIsTranscribing(true);
        try {
          const fallbackExt = preferredMime.includes('mp4') ? 'mp4' : 'webm';
          const processed = await preprocessVoiceBlob(blob, fallbackExt, durationSec);
          const fd = new FormData();
          fd.append('audio', processed.blob, `voice.${processed.ext}`);
          fd.append('durationSec', String(processed.durationSec));
          const { data } = await API.post('/ai/transcribe', fd, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 60_000,
          });
          const transcript = String(data?.text || '').trim();
          if (transcript) {
            setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
          }
          if (data?.audioPath) {
            setPendingVoice({
              audioPath: String(data.audioPath),
              durationSec: typeof data.durationSec === 'number' ? data.durationSec : processed.durationSec,
              trimmedSeconds: processed.trimmedSeconds,
            });
          }
          if (processed.wasPreprocessed && processed.trimmedSeconds >= 0.4) {
            toast.success(`Trimmed ${processed.trimmedSeconds.toFixed(1)}s of silence before transcribing.`);
          }
          if (!transcript) {
            toast.warning('No speech detected. Please try speaking closer to the microphone.');
          }
        } catch {
          toast.error('Voice transcription failed.');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      toast.error('Microphone permission denied or unavailable.');
    }
  };

  const handleConfirmProposal = async (
    proposalId: string,
    confirmMode: 'save' | 'link' | 'pdf',
    includePricing = true
  ) => {
    const key = `${proposalId}:${confirmMode}:${includePricing}`;
    setConfirmingKey(key);
    try {
      const { data } = await API.post(`/ai/proposals/${encodeURIComponent(proposalId)}/confirm`, {
        mode: confirmMode,
        includePricing,
      });
      toast.success('Quote saved');
      if (activeConv?.id) {
        await fetchConversation(activeConv.id, true);
      }
      if (confirmMode === 'pdf' && data.quoteId) {
        const suffix = includePricing ? '' : '?pricing=false';
        window.open(`/quote/preview/${encodeURIComponent(data.quoteId)}${suffix}`, '_blank');
      } else if (confirmMode === 'link' && data.calculatorUrl) {
        navigate(String(data.calculatorUrl));
      }
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr?.response?.data?.error || 'Failed to save quote proposal');
      if (activeConv?.id) await fetchConversation(activeConv.id, true);
    } finally {
      setConfirmingKey(null);
    }
  };

  const handleRevertProposal = async (proposalId: string) => {
    setRevertingProposalId(proposalId);
    try {
      const { data } = await API.post(`/ai/proposals/${encodeURIComponent(proposalId)}/revert`);
      toast.success(data?.wasCreated ? 'Created quote removed' : 'Quote restored to previous version');
      if (activeConv?.id) {
        await fetchConversation(activeConv.id, true);
      }
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr?.response?.data?.error || 'Could not undo Dalibor changes');
      if (activeConv?.id) await fetchConversation(activeConv.id, true);
    } finally {
      setRevertingProposalId(null);
    }
  };

  const handleApplyToCalculatorDraft = async (proposalId: string) => {
    if (isReadOnlyCalculator) {
      toast.info('This quote is read-only or locked by another editor.');
      return;
    }
    setApplyingProposalId(proposalId);
    try {
      const { data } = await API.get(`/ai/proposals/${encodeURIComponent(proposalId)}`);
      if (!Array.isArray(data?.options) || data.options.length === 0) {
        throw new Error('Proposal contains no door options');
      }
      useQuoteStore.getState().applyAiDraftProposal(data.options, data.meta);
      toast.success('Applied Dalibor changes (unsaved)', {
        description: 'Review your quote and click Save Quote when ready.',
      });
      onAppliedToDraft?.();
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr?.response?.data?.error || 'Failed to apply proposal to Calculator');
    } finally {
      setApplyingProposalId(null);
    }
  };

  const handleSaveEdit = async (msgId: string) => {
    const clean = editingText.trim();
    if (!clean || isSubmitting || activeConv?.status === 'running' || isReadOnlyCalculator) return;
    if (mode === 'calculator-draft' && isCalculatorDirty) {
      toast.warning('Save your quote first so Dalibor reads your latest edits.');
      return;
    }
    try {
      await API.patch(`/ai/messages/${encodeURIComponent(msgId)}`, { content: clean, resend: true });
      setEditingMsgId(null);
      setActiveConv((prev) =>
        prev
          ? {
              ...prev,
              status: 'running',
              last_error: null,
              progress: {
                phase: 'starting',
                label: 'Restarting Dalibor with updated message...',
                updatedAt: new Date().toISOString(),
                steps: [],
              },
            }
          : prev
      );
      if (activeConv?.id) await fetchConversation(activeConv.id, true);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number; data?: { error?: string } } };
      if (axiosErr?.response?.status === 409) {
        toast.info('Dalibor is still working on this conversation. Wait or stop it first.');
      } else {
        toast.error(axiosErr?.response?.data?.error || 'Failed to update message');
      }
    }
  };

  const isRunning = activeConv?.status === 'running' || isSubmitting;
  const orbState = isRecording ? 'listening' : isRunning ? 'thinking' : 'idle';
  const suggestions = mode === 'calculator-draft' ? CALCULATOR_SUGGESTIONS : STANDALONE_SUGGESTIONS;

  return (
    <div
      className="relative flex flex-col h-full w-full overflow-hidden bg-background text-foreground"
      onDragOver={(e) => {
        if (isComposerBlocked) return;
        if (Array.from(e.dataTransfer.types || []).includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (!isComposerBlocked && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleFilesSelected(e.dataTransfer.files);
        }
      }}
    >
      <DotField />
      <AiUploadDropOverlay visible={isDragOver} />

      {/* Read-Only / Locked Banner for Embedded Calculator Drawer */}
      {isReadOnlyCalculator && (
        <div className="relative z-10 mx-4 mt-3 flex items-center gap-2 rounded-xl border border-border bg-muted/70 px-3.5 py-2.5 text-xs text-muted-foreground">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>Quote is read-only or locked by another editor. You can review past Dalibor chats, but new edits are disabled.</span>
        </div>
      )}

      {/* Dirty-Draft Guard Banner for Embedded Calculator Drawer */}
      {mode === 'calculator-draft' && !isReadOnlyCalculator && isCalculatorDirty && (
        <div className="relative z-10 mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Save your quote before asking Dalibor so it sees your latest edits.</span>
          </div>
          {onSaveCalculatorFirst && (
            <Button
              size="xs"
              disabled={isSavingCalculator}
              onClick={async () => {
                await onSaveCalculatorFirst();
              }}
              className="shrink-0"
            >
              {isSavingCalculator ? (
                <Loader2 className="w-3 h-3 mr-1 animate-spin" />
              ) : (
                <Save className="w-3 h-3 mr-1" />
              )}
              {isSavingCalculator ? 'Saving...' : 'Save Quote'}
            </Button>
          )}
        </div>
      )}

      {errorBanner && (
        <div className="relative z-10 mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
          <span className="truncate">{errorBanner}</span>
          {activeConv?.status === 'error' && (
            <Button size="xs" variant="outline" onClick={() => void handleRetry()} className="shrink-0">
              <RotateCcw className="w-3 h-3 mr-1" /> Retry
            </Button>
          )}
        </div>
      )}

      {pollTimedOut && activeConv?.id && activeConv.status === 'running' && (
        <div className="relative z-10 mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-100">
          <span>Live status polling paused after 10 minutes. Dalibor may still be finishing in the background.</span>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setPollTimedOut(false);
              void fetchConversation(activeConv.id);
            }}
            className="shrink-0"
          >
            <RotateCcw className="w-3 h-3 mr-1" /> Refresh Status
          </Button>
        </div>
      )}

      {/* Scrollable Message Stream */}
      <div className="relative z-10 flex-1 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar px-4 py-5 space-y-5">
        {isLoading ? (
          <div className="flex h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
            <span>Loading conversation...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center max-w-xl mx-auto py-10 space-y-5">
            <FluidOrb state={orbState} size="lg" />
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-foreground tracking-tight">Dalibor</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {mode === 'calculator-draft'
                  ? 'Dictate or type edits for this quote. Changes apply straight to your open quote as one undoable step.'
                  : 'Describe doors, custom dimensions, finishes, or upgrades by text or voice. Dalibor builds quotes using the official catalog.'}
              </p>
            </div>
            <AiSuggestions
              suggestions={suggestions}
              disabled={isRunning || isReadOnlyCalculator || (mode === 'calculator-draft' && isCalculatorDirty)}
              onSelect={(prompt) => void handleSend(prompt)}
            />
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const timeStr = new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} max-w-3xl mx-auto w-full`}>
                <div className={`group relative max-w-[88%] sm:max-w-[82%] space-y-2 ${isUser ? 'items-end' : 'items-start'}`}>
                  {/* Persisted Reasoning, Plan, Tool Trace & Terminal Console (Assistant only) */}
                  {!isUser && msg.reasoning && <AiReasoning reasoning={msg.reasoning} />}
                  {!isUser && msg.toolTrace && msg.toolTrace.length > 0 && (
                    <div className="space-y-1.5">
                      {msg.toolTrace.length >= 2 && (
                        <AiPlan
                          title="Completed Quoting Plan"
                          defaultExpanded={false}
                          steps={msg.toolTrace.map((t, i) => ({
                            id: `${msg.id}-step-${i}`,
                            label: t.summary || t.name,
                            detail: t.name,
                            status: t.status,
                            durationMs: t.durationMs,
                          }))}
                        />
                      )}
                      <AiToolCalls traces={msg.toolTrace} />
                      <AiTerminal traces={msg.toolTrace} />
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    className={`rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-2xs ${
                      isUser
                        ? 'bg-user-bubble text-user-bubble-foreground border border-user-bubble-border rounded-br-sm'
                        : 'bg-card text-card-foreground border border-border rounded-bl-sm'
                    }`}
                  >
                    {msg.replyTo && (
                      <div className="mb-2 pl-2.5 border-l-2 border-primary/50 text-xs opacity-75 truncate">
                        {msg.replyTo.content.slice(0, 100)}
                      </div>
                    )}

                    {/* Persistent Voice Note Playback + Transcript Toggle */}
                    {isUser && msg.audioPath && (
                      <VoiceNote
                        messageId={msg.id}
                        durationSec={msg.audioDurationSec}
                        transcript={msg.content}
                        className="mb-2"
                      />
                    )}

                    {editingMsgId === msg.id ? (
                      <div className="space-y-2">
                        <textarea
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          rows={3}
                          className="w-full rounded-lg border border-input bg-background p-2 text-sm text-foreground"
                        />
                        <div className="flex justify-end gap-2">
                          <Button size="xs" variant="ghost" onClick={() => setEditingMsgId(null)}>
                            Cancel
                          </Button>
                          <Button
                            size="xs"
                            disabled={isRunning || isReadOnlyCalculator || (mode === 'calculator-draft' && isCalculatorDirty)}
                            onClick={() => void handleSaveEdit(msg.id)}
                          >
                            Save &amp; Re-run
                          </Button>
                        </div>
                      </div>
                    ) : (
                      (!isUser || !msg.audioPath) && (
                        <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                      )
                    )}
                  </div>

                  {/* Action Row + Timestamp */}
                  <div className={`flex items-center gap-2 px-1 text-[11px] text-muted-foreground ${isUser ? 'justify-end' : 'justify-start'}`}>
                    <span>{timeStr}</span>
                    {msg.edited && <span className="italic">(edited)</span>}
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(msg.content);
                        setCopiedId(msg.id);
                        if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
                        copiedTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:text-foreground transition-opacity cursor-pointer"
                      title="Copy"
                    >
                      {copiedId === msg.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyTo({ id: msg.id, role: msg.role, content: msg.content })}
                      className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:text-foreground transition-opacity cursor-pointer"
                      title="Reply"
                    >
                      <Reply className="w-3 h-3" />
                    </button>
                    {isUser && !msg.audioPath && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => {
                          setEditingMsgId(msg.id);
                          setEditingText(msg.content);
                        }}
                        className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:text-foreground transition-opacity cursor-pointer disabled:opacity-30"
                        title="Edit & Re-run"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {/* Verified Quote Proposal Card */}
                  {!isUser && msg.proposal && (() => {
                    const proposal = msg.proposal;
                    const isExpired =
                      !proposal.confirmed &&
                      !proposal.reverted &&
                      Boolean(proposal.expiresAt) &&
                      new Date(proposal.expiresAt).getTime() < Date.now();
                    const pdfSuffix = proposal.confirmed?.includePricing === false ? '?pricing=false' : '';

                    return (
                      <div className="@container rounded-2xl border border-border bg-card shadow-sm overflow-hidden w-full">
                        <div className="px-4 py-3 bg-muted/50 border-b border-border flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-foreground truncate">{proposal.quoteName}</div>
                            <div className="text-[11px] text-muted-foreground font-mono">
                              {proposal.options.length} Door{proposal.options.length === 1 ? '' : 's'} &bull; Catalog v
                              {proposal.catalogVersion}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Total (incl. HST)</div>
                            <div className="text-base font-bold font-mono text-primary">
                              ${proposal.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                          </div>
                        </div>

                        <div
                          className={`p-3.5 grid gap-3 ${
                            mode === 'calculator-draft' ? 'grid-cols-1' : 'grid-cols-1 @md:grid-cols-2'
                          }`}
                        >
                          {proposal.options.map((opt, idx) => (
                            <div
                              key={idx}
                              className="min-w-0 overflow-hidden rounded-xl border border-border bg-background p-3 flex flex-col gap-2"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                                <span className="font-bold text-foreground truncate">{opt.tabName}</span>
                                <span className="font-mono font-semibold text-primary shrink-0">${opt.total.toFixed(2)}</span>
                              </div>
                              <div className="text-[11px] text-muted-foreground truncate">
                                {opt.series} &bull; {opt.panels}-Panel &bull; {opt.dimensions}
                              </div>
                              <div
                                className="w-full h-36 rounded-lg bg-[#F2F0E9]/90 p-1.5 flex items-center justify-center overflow-hidden [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:h-auto"
                                dangerouslySetInnerHTML={{
                                  __html: normalizeProposalSvg(opt.svg, `m-${msg.id.slice(0, 6)}-${idx}`),
                                }}
                              />
                            </div>
                          ))}
                        </div>

                        {/* Proposal Actions & Checkpoint State — mode-aware */}
                        <div className="px-4 py-3 bg-muted/35 border-t border-border flex flex-wrap items-center gap-2">
                          {proposal.reverted ? (
                            <AiCheckpoint
                              status="reverted"
                              wasCreated={proposal.reverted.wasCreated}
                            />
                          ) : isExpired ? (
                            <AiCheckpoint status="expired" />
                          ) : mode === 'calculator-draft' ? (
                            <Button
                              size="sm"
                              disabled={isReadOnlyCalculator || applyingProposalId === proposal.proposalId}
                              onClick={() => void handleApplyToCalculatorDraft(proposal.proposalId)}
                              className="font-semibold"
                            >
                              {applyingProposalId === proposal.proposalId ? (
                                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                              ) : (
                                <FileInput className="w-4 h-4 mr-1.5" />
                              )}
                              Apply to Quote (Unsaved)
                            </Button>
                          ) : proposal.confirmed ? (
                            <AiCheckpoint
                              status="saved"
                              quoteId={proposal.confirmed.quoteId}
                              version={proposal.confirmed.postVersion}
                              wasCreated={proposal.confirmed.wasCreated}
                              canRevert={proposal.confirmed.canRevert !== false}
                              isReverting={revertingProposalId === proposal.proposalId}
                              onOpenCalculator={() => navigate(proposal.confirmed!.calculatorUrl)}
                              onViewPdf={() =>
                                window.open(
                                  `/quote/preview/${encodeURIComponent(proposal.confirmed!.quoteId)}${pdfSuffix}`,
                                  '_blank'
                                )
                              }
                              onRevert={() => void handleRevertProposal(proposal.proposalId)}
                            />
                          ) : (
                            <>
                              <Button
                                size="sm"
                                disabled={Boolean(confirmingKey)}
                                onClick={() => void handleConfirmProposal(proposal.proposalId, 'save', true)}
                              >
                                {confirmingKey === `${proposal.proposalId}:save:true` ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                ) : (
                                  <Save className="w-3.5 h-3.5 mr-1.5" />
                                )}
                                Save Quote
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={Boolean(confirmingKey)}
                                onClick={() => void handleConfirmProposal(proposal.proposalId, 'link', true)}
                              >
                                {confirmingKey === `${proposal.proposalId}:link:true` ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                ) : (
                                  <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                                )}
                                Save &amp; Open in Calculator
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={Boolean(confirmingKey)}
                                onClick={() => void handleConfirmProposal(proposal.proposalId, 'pdf', true)}
                              >
                                {confirmingKey === `${proposal.proposalId}:pdf:true` ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                ) : (
                                  <DollarSign className="w-3.5 h-3.5 mr-1" />
                                )}
                                Save &amp; PDF (Pricing)
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={Boolean(confirmingKey)}
                                onClick={() => void handleConfirmProposal(proposal.proposalId, 'pdf', false)}
                              >
                                {confirmingKey === `${proposal.proposalId}:pdf:false` ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                ) : (
                                  <FileText className="w-3.5 h-3.5 mr-1" />
                                )}
                                Save &amp; PDF (No Pricing)
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            );
          })
        )}

        {/* Live Progress Indicator + Structured Execution Plan */}
        {activeConv?.status === 'running' && (
          <div className="flex items-start gap-3 max-w-3xl mx-auto w-full">
            <FluidOrb state="thinking" size="sm" className="mt-0.5" />
            <div className="rounded-2xl bg-card border border-border px-4 py-3 text-xs text-foreground shadow-2xs space-y-2.5 max-w-[85%] sm:max-w-[78%] w-full">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Bot className="w-3.5 h-3.5 text-primary animate-pulse shrink-0" />
                  <span className="font-medium truncate">
                    {activeConv.progress?.label || 'Dalibor is working on your quote...'}
                  </span>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={isCancelling}
                  onClick={() => void handleCancelRun()}
                  className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive shrink-0"
                >
                  <Square className="w-2.5 h-2.5 mr-1 fill-current" />
                  {isCancelling ? 'Stopping...' : 'Stop'}
                </Button>
              </div>
              {activeConv.progress?.steps && activeConv.progress.steps.length > 0 && (
                <AiPlan
                  title="Live Quoting Plan"
                  defaultExpanded
                  steps={activeConv.progress.steps.map((st) => ({
                    id: st.id,
                    label: st.summary || st.label,
                    detail: st.tool,
                    status: st.status,
                    durationMs: st.durationMs,
                  }))}
                />
              )}
            </div>
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Bottom Floating Claude Duet Composer + Message Queue + Context Meter */}
      <div className="relative z-10 px-3 sm:px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4 pt-2 max-w-3xl mx-auto w-full shrink-0">
        <AiMessageQueue
          items={queuedMessages}
          onRemove={(id) => setQueuedMessages((prev) => prev.filter((item) => item.id !== id))}
          onMoveToFront={(id) =>
            setQueuedMessages((prev) => {
              const idx = prev.findIndex((i) => i.id === id);
              if (idx <= 0) return prev;
              const next = [...prev];
              const [moved] = next.splice(idx, 1);
              next.unshift(moved);
              return next;
            })
          }
          onClearAll={() => setQueuedMessages([])}
        />

        <AiPrompt
          value={input}
          onChange={setInput}
          onSubmit={() => void handleSend()}
          isRunning={isRunning}
          isBlocked={isComposerBlocked}
          canQueue={!isComposerBlocked}
          isRecording={isRecording}
          isTranscribing={isTranscribing}
          recordingSeconds={recordingSeconds}
          onToggleRecording={() => {
            if (!isComposerBlocked) void handleToggleRecording();
          }}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          pendingVoiceMeta={pendingVoice}
          onClearVoiceMeta={() => setPendingVoice(null)}
          attachments={attachments}
          onFilesSelected={(files) => void handleFilesSelected(files)}
          onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
          contextSlot={<AiContextMeter messages={messages} draftText={input} />}
          maxLength={MAX_PROMPT_CHARS}
          disabledHint={
            isReadOnlyCalculator
              ? 'This quote is read-only or locked by another editor'
              : mode === 'calculator-draft' && isCalculatorDirty
                ? 'Save your quote above before sending to Dalibor'
                : 'Dalibor is working — press Enter to queue your next message'
          }
        />
      </div>
    </div>
  );
}
