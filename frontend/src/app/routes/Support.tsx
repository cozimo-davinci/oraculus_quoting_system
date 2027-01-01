import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  FolderOpen,
  Inbox,
  Languages,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Shield,
  Square,
  User as UserIcon,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { UserRole } from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LetterLimit } from '@/components/ui/viora/letter-limit';
import {
  SupportMessageBubble,
  type MessageTranslationState,
  type SupportMessageItem,
} from '@/components/support/SupportMessageBubble';
import { SupportSharedMediaDialog } from '@/components/support/SupportSharedMediaDialog';
import { SupportFileCard } from '@/components/support/SupportFileCard';
import { ComposerLinkChip } from '@/components/messaging/LinkHoverPreview';
import { extractComposerLinks } from '@/lib/extractLinks';
import {
  SupportAttachmentPreviewModal,
  type SupportPreviewableAttachment,
} from '@/components/support/SupportAttachmentPreviewModal';
import {
  deletePendingSupportAttachment,
  formatBytes,
  uploadSupportAttachment,
  type UploadedSupportAttachment,
} from '@/lib/supportUpload';
import { getDefaultPreferredLanguage, SUPPORTED_LANGUAGES } from '@/constants/languages';
import { cn } from '@/lib/utils';

interface SupportThreadSummary {
  threadUserId: string;
  email: string;
  fullName: string | null;
  role: UserRole;
  status: 'open' | 'resolved';
  resolvedAt: string | null;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderRole: UserRole;
  unreadCount: number;
  messageCount: number;
}

interface SupportMessagesResponse {
  threadUserId: string | null;
  threadStatus: 'open' | 'resolved';
  maxUploadBytes: number;
  maxAsrAudioBytes: number;
  hasMore: boolean;
  nextCursor: string | null;
  threads?: SupportThreadSummary[];
  messages: SupportMessageItem[];
}

function getInitials(fullName: string | null | undefined, email: string): string {
  const src = fullName?.trim();
  if (src) {
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return src.slice(0, 2).toUpperCase();
  }
  const local = email.split('@')[0] || 'U';
  return local.slice(0, 2).toUpperCase();
}

function formatThreadTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function RoleBadge({ role }: { role: UserRole }) {
  if (role === 'sysadmin') {
    return (
      <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/20 shrink-0">
        <Crown className="h-3 w-3" /> SysAdmin
      </Badge>
    );
  }
  if (role === 'admin') {
    return (
      <Badge variant="default" className="gap-1 shrink-0">
        <Shield className="h-3 w-3" /> Admin
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <UserIcon className="h-3 w-3" /> Sales Rep
    </Badge>
  );
}

export default function Support() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isSysAdmin = user?.role === 'sysadmin';

  // Thread inbox filters (SysAdmin)
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [threadStatusFilter, setThreadStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [threadSearch, setThreadSearch] = useState('');
  const [debouncedThreadSearch] = useDebounce(threadSearch, 250);
  const [mobileShowChat, setMobileShowChat] = useState(false);

  // Composer state (per-thread text drafts prevent cross-thread leak)
  const [draftsByThread, setDraftsByThread] = useState<Record<string, string>>({});
  const [replyTo, setReplyTo] = useState<SupportMessageItem | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<UploadedSupportAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const recordingSecRef = useRef<number>(0);
  const cancelRecordingRef = useRef<boolean>(false);

  // Pagination (older messages loaded via cursor)
  const [olderMessages, setOlderMessages] = useState<SupportMessageItem[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const olderLoadedAtRef = useRef<number | null>(null);

  // Delete confirmation dialog
  const [deleteTargetMsg, setDeleteTargetMsg] = useState<SupportMessageItem | null>(null);
  const [isDeletingMsg, setIsDeletingMsg] = useState(false);

  // Tab visibility state for immediate read-receipt dispatch on tab return
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );

  // In-chat search, Shared Media modal, and Lightbox/Document Preview modal
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [debouncedInChatQuery] = useDebounce(inChatQuery, 250);
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [showSharedMedia, setShowSharedMedia] = useState(false);
  const [previewModal, setPreviewModal] = useState<{
    open: boolean;
    items: SupportPreviewableAttachment[];
    index: number;
  }>({ open: false, items: [], index: 0 });
  const pendingPreviewsRef = useRef<UploadedSupportAttachment[]>([]);
  pendingPreviewsRef.current = pendingAttachments;

  const openAttachmentPreview = useCallback(
    (items: SupportPreviewableAttachment[], startIndex: number) => {
      if (items.length === 0) return;
      setPreviewModal({ open: true, items, index: startIndex });
    },
    []
  );

  const revokeAttachmentPreviews = useCallback((list: UploadedSupportAttachment[]) => {
    for (const att of list) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    }
  }, []);

  // Translations map (ephemeral UI toggle + server cached) + top-level language picker modal
  const [translations, setTranslations] = useState<Record<string, MessageTranslationState>>({});
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [translateTargetMsg, setTranslateTargetMsg] = useState<SupportMessageItem | null>(null);
  const [translateLangFilter, setTranslateLangFilter] = useState('');
  const preferredLang = getDefaultPreferredLanguage(user?.preferredLanguage);

  const filteredTranslateLanguages = translateLangFilter.trim()
    ? SUPPORTED_LANGUAGES.filter((l) =>
        `${l.name} ${l.nativeName} ${l.code}`
          .toLowerCase()
          .includes(translateLangFilter.trim().toLowerCase())
      )
    : SUPPORTED_LANGUAGES;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastThreadRef = useRef<string | null>(null);
  const activeThreadRef = useRef<string | null>(null);
  const lastLatestMsgIdRef = useRef<string | null>(null);
  const forceScrollBottomRef = useRef<boolean>(false);

  const { data, isLoading, isFetching, isError, refetch } = useQuery<SupportMessagesResponse>({
    queryKey: [
      'support',
      'messages',
      isSysAdmin ? selectedThreadId : 'own',
      isSysAdmin ? threadStatusFilter : 'all',
      isSysAdmin ? debouncedThreadSearch.trim() : '',
    ],
    queryFn: async () => {
      const params: Record<string, string> = {};
      if (isSysAdmin && selectedThreadId) params.threadUserId = selectedThreadId;
      if (isSysAdmin && threadStatusFilter !== 'all') params.status = threadStatusFilter;
      if (isSysAdmin && debouncedThreadSearch.trim()) params.threadSearch = debouncedThreadSearch.trim();
      const { data: res } = await API.get('/support/messages', { params });
      return res as SupportMessagesResponse;
    },
    enabled: Boolean(user),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const activeThreadId = isSysAdmin ? selectedThreadId || data?.threadUserId || null : user?.id || null;
  activeThreadRef.current = activeThreadId;
  const draftKey = activeThreadId || '__default__';
  const draftBody = draftsByThread[draftKey] ?? '';
  const setDraftBody = useCallback(
    (next: string) => {
      setDraftsByThread((prev) => ({ ...prev, [draftKey]: next }));
    },
    [draftKey]
  );

  const activeThreadStatus = data?.threadStatus ?? 'open';
  const maxUploadBytes = data?.maxUploadBytes ?? 10 * 1024 * 1024;
  const threads = data?.threads || [];
  const latestMessages = data?.messages || [];

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      setIsTabVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  const stopRecording = useCallback((discard: boolean) => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (discard) {
      cancelRecordingRef.current = true;
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setIsRecording(false);
    setRecordingSec(0);
    recordingSecRef.current = 0;
  }, []);

  // Reset older pagination / composer thread-scoped state when switching threads
  useEffect(() => {
    if (lastThreadRef.current !== activeThreadId) {
      lastThreadRef.current = activeThreadId;
      stopRecording(true);
      setOlderMessages([]);
      olderLoadedAtRef.current = null;
      setOlderCursor(data?.nextCursor ?? null);
      setHasMoreOlder(Boolean(data?.hasMore));
      setReplyTo(null);
      revokeAttachmentPreviews(pendingPreviewsRef.current);
      setPendingAttachments([]);
      setInChatQuery('');
      setShowInChatSearch(false);
      lastLatestMsgIdRef.current = null;
      forceScrollBottomRef.current = true;
    }
  }, [activeThreadId, data?.hasMore, data?.nextCursor, stopRecording, revokeAttachmentPreviews]);

  // If older paginated messages have been held >45 min, reset older pages so expired 1h signed URLs are not left broken
  useEffect(() => {
    if (olderMessages.length === 0 || !olderLoadedAtRef.current) return;
    const remainingMs = Math.max(1000, 45 * 60_000 - (Date.now() - olderLoadedAtRef.current));
    const timer = window.setTimeout(() => {
      setOlderMessages([]);
      olderLoadedAtRef.current = null;
      setOlderCursor(data?.nextCursor ?? null);
      setHasMoreOlder(Boolean(data?.hasMore));
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [olderMessages.length, data?.nextCursor, data?.hasMore]);

  useEffect(() => {
    if (olderMessages.length === 0) {
      setOlderCursor(data?.nextCursor ?? null);
      setHasMoreOlder(Boolean(data?.hasMore));
    }
  }, [data?.hasMore, data?.nextCursor, olderMessages.length]);

  // Merge older paginated messages + latest poll window cleanly (deduped by id)
  const allMessages: SupportMessageItem[] = (() => {
    if (olderMessages.length === 0) return latestMessages;
    const seen = new Set(latestMessages.map((m) => m.id));
    return [...olderMessages.filter((m) => !seen.has(m.id)), ...latestMessages];
  })();

  // Auto-resize composer textarea (Dalibor style)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [draftBody]);

  // Server-side in-chat FTS search
  const searchQuery = useQuery<{ matches: Array<{ id: string; body: string; created_at: string }> }>({
    queryKey: ['support', 'search', activeThreadId, debouncedInChatQuery.trim()],
    queryFn: async () => {
      const { data: res } = await API.get(
        `/support/threads/${encodeURIComponent(activeThreadId!)}/search`,
        { params: { q: debouncedInChatQuery.trim() } }
      );
      return res;
    },
    enabled: showInChatSearch && Boolean(activeThreadId) && debouncedInChatQuery.trim().length > 0,
    staleTime: 10_000,
  });

  const searchMatches = searchQuery.data?.matches || [];
  const firstSearchMatchId = searchMatches[0]?.id ?? null;

  const scrollToMessage = useCallback((messageId: string) => {
    setHighlightedMsgId(messageId);
    const el = document.getElementById(`support-msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      toast.info('That message is older — click "Load older messages" above to scroll to it.');
    }
    window.setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === messageId ? null : cur));
    }, 2200);
  }, []);

  useEffect(() => {
    setSearchMatchIdx(0);
    if (firstSearchMatchId) {
      scrollToMessage(firstSearchMatchId);
    }
  }, [firstSearchMatchId, debouncedInChatQuery, scrollToMessage]);

  const markReadMutation = useMutation({
    mutationFn: async (threadUserId: string) => {
      await API.post('/support/messages/read', { threadUserId });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['support', 'unread-count'] });
      void queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
    },
  });

  const hasUnreadIncoming = Boolean(
    user && activeThreadId && latestMessages.some((m) => m.sender_id !== user.id && !m.read_at && !m.deleted_at)
  );

  useEffect(() => {
    if (
      hasUnreadIncoming &&
      activeThreadId &&
      !markReadMutation.isPending &&
      isTabVisible
    ) {
      markReadMutation.mutate(activeThreadId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasUnreadIncoming, activeThreadId, isTabVisible]);

  const latestLastMessageId = latestMessages.length > 0 ? latestMessages[latestMessages.length - 1].id : null;

  useEffect(() => {
    if (showInChatSearch) return;
    const isNewTail = latestLastMessageId !== lastLatestMsgIdRef.current;
    if (!forceScrollBottomRef.current && !isNewTail) return;

    const feed = feedRef.current;
    const isNearBottom = !feed || feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 140;
    const shouldScroll = forceScrollBottomRef.current || lastLatestMsgIdRef.current === null || isNearBottom;

    lastLatestMsgIdRef.current = latestLastMessageId;
    if (shouldScroll) {
      forceScrollBottomRef.current = false;
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [latestLastMessageId, activeThreadId, showInChatSearch]);

  useEffect(() => {
    return () => {
      stopRecording(true);
      revokeAttachmentPreviews(pendingPreviewsRef.current);
    };
  }, [stopRecording, revokeAttachmentPreviews]);

  const handleLoadOlder = async () => {
    if (!activeThreadId || !olderCursor || isLoadingOlder) return;
    const targetThread = activeThreadId;
    setIsLoadingOlder(true);
    try {
      const { data: res } = await API.get('/support/messages', {
        params: { threadUserId: targetThread, before: olderCursor, limit: 50 },
      });
      if (activeThreadRef.current !== targetThread) return;
      const olderBatch = (res?.messages || []) as SupportMessageItem[];
      setOlderMessages((prev) => [...olderBatch, ...prev]);
      olderLoadedAtRef.current = Date.now();
      setOlderCursor(res?.nextCursor ?? null);
      setHasMoreOlder(Boolean(res?.hasMore));
    } catch {
      toast.error('Failed to load older messages.');
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const sendMutation = useMutation({
    mutationFn: async (payload: {
      body: string;
      threadUserId?: string;
      replyToId?: string | null;
      attachmentIds?: string[];
    }) => {
      const { data: res } = await API.post('/support/messages', payload);
      return res;
    },
    onSuccess: () => {
      forceScrollBottomRef.current = true;
      setDraftBody('');
      setReplyTo(null);
      revokeAttachmentPreviews(pendingPreviewsRef.current);
      setPendingAttachments([]);
      queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
      queryClient.invalidateQueries({ queryKey: ['support', 'unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['support', 'media', activeThreadId] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to send message.');
    },
  });

  const statusMutation = useMutation({
    mutationFn: async (nextStatus: 'open' | 'resolved') => {
      await API.patch(`/support/threads/${encodeURIComponent(activeThreadId!)}/status`, {
        status: nextStatus,
      });
      return nextStatus;
    },
    onSuccess: (nextStatus) => {
      toast.success(nextStatus === 'resolved' ? 'Thread marked as resolved.' : 'Thread reopened.');
      queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to update thread status.');
    },
  });

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0 || isUploading) return;
    if (isSysAdmin && !activeThreadId) {
      toast.error('Select a user thread before attaching files.');
      return;
    }
    const targetThread = activeThreadId;
    const remainingSlots = Math.max(0, 5 - pendingAttachments.length);
    if (remainingSlots === 0) {
      toast.error('Maximum 5 attachments per message.');
      return;
    }

    setIsUploading(true);
    try {
      const selected = Array.from(files).slice(0, remainingSlots);
      for (const file of selected) {
        try {
          const uploaded = await uploadSupportAttachment(file, {
            maxBytes: maxUploadBytes,
            threadUserId: isSysAdmin && targetThread ? targetThread : undefined,
          });
          if (activeThreadRef.current !== targetThread) {
            if (uploaded.previewUrl) URL.revokeObjectURL(uploaded.previewUrl);
            void deletePendingSupportAttachment(uploaded.attachmentId);
            continue;
          }
          setPendingAttachments((prev) => [...prev, uploaded]);
          if (uploaded.compressed && uploaded.originalBytes) {
            toast.info(
              `Optimized "${file.name}" from ${formatBytes(uploaded.originalBytes)} to ${formatBytes(uploaded.sizeBytes)}.`
            );
          }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : `Failed to upload ${file.name}.`);
        }
      }
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleToggleRecording = async () => {
    if (isRecording) {
      stopRecording(false);
      return;
    }

    if (isSysAdmin && !activeThreadId) {
      toast.error('Select a user thread before recording a voice note.');
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      toast.error('Microphone recording is not supported in this browser.');
      return;
    }

    const targetThread = activeThreadId;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
      const preferredMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidates.find((c) => MediaRecorder.isTypeSupported(c))
          : undefined;

      const options: MediaRecorderOptions = preferredMime
        ? { mimeType: preferredMime, audioBitsPerSecond: 48_000 }
        : { audioBitsPerSecond: 48_000 };

      const recorder = new MediaRecorder(stream, options);
      cancelRecordingRef.current = false;
      recordChunksRef.current = [];
      recordStartRef.current = Date.now();
      recordingSecRef.current = 0;
      setRecordingSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        if (cancelRecordingRef.current) {
          cancelRecordingRef.current = false;
          recordChunksRef.current = [];
          return;
        }
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const rawMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0].trim().toLowerCase();
        const baseMime =
          rawMime === 'audio/mp4' || rawMime === 'audio/ogg' || rawMime === 'audio/webm'
            ? rawMime
            : 'audio/webm';
        const ext = baseMime === 'audio/mp4' ? 'm4a' : baseMime === 'audio/ogg' ? 'ogg' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: baseMime });
        recordChunksRef.current = [];

        if (blob.size < 500) {
          toast.info('Voice recording was too short to send.');
          return;
        }

        const audioFile = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: baseMime });
        setIsUploading(true);
        void uploadSupportAttachment(audioFile, {
          maxBytes: maxUploadBytes,
          threadUserId: isSysAdmin && targetThread ? targetThread : undefined,
          durationSec,
        })
          .then((uploaded) => {
            if (activeThreadRef.current !== targetThread) {
              void deletePendingSupportAttachment(uploaded.attachmentId);
              return;
            }
            setPendingAttachments((prev) => [...prev, uploaded]);
            toast.success('Voice note ready to send.');
          })
          .catch((err) => {
            toast.error(err instanceof Error ? err.message : 'Failed to upload voice note.');
          })
          .finally(() => setIsUploading(false));
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        recordingSecRef.current += 1;
        if (recordingSecRef.current >= 300) {
          stopRecording(false);
          toast.info('Voice recording reached the 5-minute limit.');
          return;
        }
        setRecordingSec(recordingSecRef.current);
      }, 1000);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      toast.error('Microphone access denied or unavailable.');
    }
  };

  const handleSend = () => {
    const trimmed = draftBody.trim();
    if ((!trimmed && pendingAttachments.length === 0) || sendMutation.isPending || isUploading || isRecording) {
      return;
    }
    if (isSysAdmin && !activeThreadId) {
      toast.error('Select a user thread to reply.');
      return;
    }
    sendMutation.mutate({
      body: trimmed,
      ...(isSysAdmin && activeThreadId ? { threadUserId: activeThreadId } : {}),
      ...(replyTo ? { replyToId: replyTo.id } : {}),
      ...(pendingAttachments.length > 0
        ? { attachmentIds: pendingAttachments.map((a) => a.attachmentId) }
        : {}),
    });
  };

  const handleEditMessage = async (messageId: string, body: string) => {
    try {
      const { data: res } = await API.patch(`/support/messages/${encodeURIComponent(messageId)}`, { body });
      toast.success('Message updated.');
      const editedAt = String(res?.message?.edited_at || new Date().toISOString());
      setOlderMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, body, edited_at: editedAt } : m))
      );
      setTranslations((prev) => {
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to edit message.');
      throw err;
    }
  };

  const handleConfirmDeleteMessage = async () => {
    if (!deleteTargetMsg || isDeletingMsg) return;
    const messageId = deleteTargetMsg.id;
    setIsDeletingMsg(true);
    try {
      await API.delete(`/support/messages/${encodeURIComponent(messageId)}`);
      const deletedAt = new Date().toISOString();
      setOlderMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, body: '', deleted_at: deletedAt, has_media: false, attachments: [], reply_to: null }
            : m
        )
      );
      setTranslations((prev) => {
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
      setDeleteTargetMsg(null);
      toast.success('Message deleted.');
      await queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
      await queryClient.invalidateQueries({ queryKey: ['support', 'media', activeThreadId] });
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to delete message.');
    } finally {
      setIsDeletingMsg(false);
    }
  };

  const handleTranslateMessage = async (messageId: string, targetLang: string) => {
    setTranslatingId(messageId);
    try {
      const { data: res } = await API.post(`/support/messages/${encodeURIComponent(messageId)}/translate`, {
        targetLang,
      });
      setTranslations((prev) => ({
        ...prev,
        [messageId]: {
          translatedText: String(res.translatedText || ''),
          detectedLang: res.detectedLang ? String(res.detectedLang) : null,
          sourceTranscript: res.sourceTranscript ? String(res.sourceTranscript) : null,
          targetLang: String(res.targetLang || targetLang),
          visible: true,
        },
      }));
      if (res.sourceTranscript) {
        const transcriptStr = String(res.sourceTranscript);
        setOlderMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  attachments: m.attachments.map((att, idx) =>
                    att.kind === 'audio' && idx === m.attachments.findIndex((a) => a.kind === 'audio')
                      ? { ...att, transcriptText: transcriptStr }
                      : att
                  ),
                }
              : m
          )
        );
        await queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to translate message.');
    } finally {
      setTranslatingId(null);
    }
  };

  const handleToggleTranslation = (messageId: string) => {
    setTranslations((prev) => {
      const existing = prev[messageId];
      if (!existing) return prev;
      return {
        ...prev,
        [messageId]: { ...existing, visible: !existing.visible },
      };
    });
  };

  if (!user) return null;

  const activeThreadMeta = threads.find((t) => t.threadUserId === activeThreadId) || null;
  const activeThreadTitle = isSysAdmin
    ? activeThreadMeta?.fullName || activeThreadMeta?.email || 'Support Thread'
    : 'SysAdmin Support';
  const sysAdminHasNoThreads =
    isSysAdmin && !isLoading && threads.length === 0 && threadStatusFilter === 'all' && !debouncedThreadSearch.trim();
  const canSend =
    (draftBody.trim().length > 0 || pendingAttachments.length > 0) &&
    draftBody.length <= 4000 &&
    !sendMutation.isPending &&
    !isUploading &&
    !isRecording &&
    (!isSysAdmin || Boolean(activeThreadId));

  const formatTimer = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className="w-full max-w-6xl mx-auto min-w-0 pb-4">
      <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden min-w-0">
        {sysAdminHasNoThreads ? (
          <div className="flex flex-col items-center justify-center text-center px-6 py-20 text-muted-foreground space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-muted/70 border border-border flex items-center justify-center">
              <Inbox className="h-6 w-6 opacity-60" />
            </div>
            <p className="text-sm font-semibold text-foreground">No support threads yet</p>
            <p className="text-xs max-w-sm leading-relaxed">
              Messages sent by sales reps or admins from Support Chat will appear here so you can triage and reply directly.
            </p>
          </div>
        ) : (
          <div className={cn('grid min-w-0', isSysAdmin ? 'grid-cols-1 md:grid-cols-[320px_1fr]' : 'grid-cols-1')}>
            {/* Telegram-style SysAdmin Thread List */}
            {isSysAdmin && (
              <div
                className={cn(
                  'flex flex-col border-b md:border-b-0 md:border-r border-border bg-muted/15 h-[calc(100dvh-9.5rem)] md:min-h-[480px] max-h-[780px] min-w-0',
                  mobileShowChat ? 'hidden md:flex' : 'flex'
                )}
              >
                <div className="p-3 border-b border-border space-y-2.5 bg-card/80">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Inbox className="h-4 w-4 text-primary" />
                      <h1 className="text-sm font-bold text-foreground">Support Inbox</h1>
                    </div>
                    {isFetching && !isLoading && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                    )}
                  </div>

                  {/* Thread Search */}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={threadSearch}
                      onChange={(e) => setThreadSearch(e.target.value)}
                      placeholder="Search threads..."
                      aria-label="Search support threads"
                      className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {threadSearch && (
                      <button
                        type="button"
                        onClick={() => setThreadSearch('')}
                        aria-label="Clear thread search"
                        className="absolute right-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Open / Resolved Filter Pills */}
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/70 p-0.5">
                    {(['all', 'open', 'resolved'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={threadStatusFilter === st}
                        onClick={() => {
                          setThreadStatusFilter(st);
                          setSelectedThreadId(null);
                        }}
                        className={cn(
                          'rounded-md py-1 text-[11px] font-semibold capitalize transition-colors cursor-pointer',
                          threadStatusFilter === st
                            ? 'bg-card text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Dense Telegram-like Thread Rows */}
                <div className="flex-1 overflow-y-auto divide-y divide-border/70 custom-scrollbar">
                  {isLoading ? (
                    <div className="flex h-40 items-center justify-center">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                    </div>
                  ) : threads.length === 0 ? (
                    <div className="px-4 py-12 text-center text-xs text-muted-foreground">
                      No threads match this filter.
                    </div>
                  ) : (
                    threads.map((thread) => {
                      const selected = thread.threadUserId === activeThreadId;
                      const displayTitle = thread.fullName || thread.email;
                      const initials = getInitials(thread.fullName, thread.email);
                      return (
                        <button
                          key={thread.threadUserId}
                          type="button"
                          onClick={() => {
                            setSelectedThreadId(thread.threadUserId);
                            setMobileShowChat(true);
                          }}
                          className={cn(
                            'flex w-full items-start gap-3 px-3.5 py-3 text-left transition-colors cursor-pointer hover:bg-accent/55',
                            selected && 'bg-primary/10 border-l-2 border-l-primary'
                          )}
                        >
                          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary border border-primary/20">
                            {initials}
                            {thread.status === 'resolved' && (
                              <span
                                title="Resolved"
                                className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-card"
                              >
                                <CheckCircle2 className="h-2.5 w-2.5" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-foreground">
                                {displayTitle}
                              </span>
                              <span className="text-[10px] text-muted-foreground shrink-0 tabular-nums">
                                {formatThreadTime(thread.lastMessageAt)}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <p className="truncate text-xs text-muted-foreground">
                                {thread.lastMessage || 'No messages yet'}
                              </p>
                              {thread.unreadCount > 0 && (
                                <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground tabular-nums">
                                  {thread.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Main Conversation Pane */}
            <div
              className={cn(
                'flex flex-col h-[calc(100dvh-9.5rem)] md:min-h-[480px] max-h-[780px] min-w-0',
                isSysAdmin && !mobileShowChat ? 'hidden md:flex' : 'flex'
              )}
            >
              {/* Thread Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 sm:px-5 py-3 bg-card min-w-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  {isSysAdmin && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setMobileShowChat(false)}
                      className="md:hidden shrink-0"
                      aria-label="Back to Inbox"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </Button>
                  )}
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary border border-primary/20">
                    {isSysAdmin
                      ? getInitials(activeThreadMeta?.fullName, activeThreadMeta?.email || 'U')
                      : 'SA'}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="truncate text-sm font-bold text-foreground">{activeThreadTitle}</h2>
                      {isSysAdmin && activeThreadMeta && <RoleBadge role={activeThreadMeta.role} />}
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[10px] px-1.5 py-0 capitalize shrink-0',
                          activeThreadStatus === 'resolved'
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-primary/30 bg-primary/10 text-primary'
                        )}
                      >
                        {activeThreadStatus}
                      </Badge>
                    </div>
                    {isSysAdmin && activeThreadMeta?.fullName && (
                      <p className="truncate text-[11px] text-muted-foreground">{activeThreadMeta.email}</p>
                    )}
                    {!isSysAdmin && (
                      <p className="truncate text-[11px] text-muted-foreground">
                        Direct support line for pricing, bugs, and access requests
                      </p>
                    )}
                  </div>
                </div>

                {/* Thread Header Controls: Shared Media, In-Chat Search, Resolve Toggle */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeThreadId && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setShowSharedMedia(true)}
                      className="h-8 gap-1.5 text-xs"
                      title="View shared media, PDF files, and links"
                      aria-label="View shared media, PDF files, and links"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-primary" />
                      <span className="hidden sm:inline">Shared Media</span>
                    </Button>
                  )}

                  {activeThreadId && (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant={showInChatSearch ? 'default' : 'outline'}
                      onClick={() => {
                        setShowInChatSearch((prev) => !prev);
                        if (showInChatSearch) setInChatQuery('');
                      }}
                      title="Search in chat"
                      aria-label="Search in chat"
                    >
                      <Search className="h-3.5 w-3.5" />
                    </Button>
                  )}

                  {isSysAdmin && activeThreadId && (
                    <Button
                      type="button"
                      size="sm"
                      variant={activeThreadStatus === 'resolved' ? 'outline' : 'secondary'}
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate(activeThreadStatus === 'resolved' ? 'open' : 'resolved')
                      }
                      title={activeThreadStatus === 'resolved' ? 'Reopen thread' : 'Mark thread as resolved'}
                      aria-label={activeThreadStatus === 'resolved' ? 'Reopen thread' : 'Mark thread as resolved'}
                      className="h-8 gap-1.5 text-xs"
                    >
                      {activeThreadStatus === 'resolved' ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Reopen</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span className="hidden sm:inline">Resolve</span>
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {/* In-Chat Search Strip */}
              {showInChatSearch && (
                <div className="flex items-center gap-2 border-b border-border bg-muted/35 px-3.5 sm:px-5 py-2">
                  <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <input
                    type="text"
                    value={inChatQuery}
                    onChange={(e) => setInChatQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setShowInChatSearch(false);
                        setInChatQuery('');
                      } else if (e.key === 'Enter' && searchMatches.length > 0) {
                        e.preventDefault();
                        const delta = e.shiftKey ? -1 : 1;
                        const nextIdx = (searchMatchIdx + delta + searchMatches.length) % searchMatches.length;
                        setSearchMatchIdx(nextIdx);
                        scrollToMessage(searchMatches[nextIdx].id);
                      }
                    }}
                    placeholder="Search in chat..."
                    aria-label="Search messages in this chat"
                    autoFocus
                    className="h-7 flex-1 min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
                  />
                  {searchQuery.isFetching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                  ) : debouncedInChatQuery.trim() ? (
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground shrink-0 tabular-nums">
                      <span>
                        {searchMatches.length > 0
                          ? `${searchMatchIdx + 1} of ${searchMatches.length}`
                          : '0 matches'}
                      </span>
                      {searchMatches.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const nextIdx = (searchMatchIdx + 1) % searchMatches.length;
                              setSearchMatchIdx(nextIdx);
                              scrollToMessage(searchMatches[nextIdx].id);
                            }}
                            className="p-0.5 hover:text-foreground cursor-pointer"
                            aria-label="Older match"
                          >
                            <ChevronUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextIdx =
                                (searchMatchIdx - 1 + searchMatches.length) % searchMatches.length;
                              setSearchMatchIdx(nextIdx);
                              scrollToMessage(searchMatches[nextIdx].id);
                            }}
                            className="p-0.5 hover:text-foreground cursor-pointer"
                            aria-label="Newer match"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setShowInChatSearch(false);
                      setInChatQuery('');
                    }}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                    aria-label="Close in-chat search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Message Feed */}
              <div
                ref={feedRef}
                className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-3.5 bg-background/50 custom-scrollbar"
              >
                {hasMoreOlder && (
                  <div className="flex justify-center pb-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={isLoadingOlder}
                      onClick={() => void handleLoadOlder()}
                    >
                      {isLoadingOlder && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                      Load older messages
                    </Button>
                  </div>
                )}

                {isLoading ? (
                  <div className="flex h-full items-center justify-center">
                    <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  </div>
                ) : isError && !data ? (
                  <div className="flex h-full flex-col items-center justify-center text-center space-y-2.5 px-4">
                    <AlertTriangle className="h-7 w-7 text-destructive" />
                    <p className="text-sm font-medium text-foreground">Could not load messages</p>
                    <Button type="button" size="sm" variant="outline" onClick={() => void refetch()} className="gap-1.5">
                      <RefreshCw className="h-3.5 w-3.5" /> Retry
                    </Button>
                  </div>
                ) : allMessages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground space-y-2 px-4">
                    <MessageSquare className="h-8 w-8 opacity-40" />
                    <p className="text-sm font-medium text-foreground">Start a conversation with SysAdmin</p>
                    <p className="text-xs max-w-sm">
                      Send text, PDFs, screenshots, or voice notes. Right-click or tap the menu on any message to reply, edit, or translate.
                    </p>
                  </div>
                ) : (
                  allMessages.map((msg) => (
                    <SupportMessageBubble
                      key={msg.id}
                      message={msg}
                      isMine={msg.sender_id === user.id}
                      canModerateDelete={isSysAdmin}
                      isHighlighted={highlightedMsgId === msg.id}
                      preferredLang={preferredLang}
                      translation={translations[msg.id]}
                      isTranslating={translatingId === msg.id}
                      onReply={(target) => {
                        setReplyTo(target);
                        textareaRef.current?.focus();
                      }}
                      onEdit={handleEditMessage}
                      onRequestDelete={(target) => setDeleteTargetMsg(target)}
                      onTranslate={handleTranslateMessage}
                      onRequestTranslatePicker={(target) => {
                        setTranslateLangFilter('');
                        setTranslateTargetMsg(target);
                      }}
                      onToggleTranslationVisibility={handleToggleTranslation}
                      onJumpToMessage={scrollToMessage}
                      onPreviewAttachments={openAttachmentPreview}
                    />
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Dalibor-style Rounded Composer */}
              <div className="border-t border-border bg-background/80 p-3 sm:p-4">
                <div className="rounded-3xl bg-card border border-border shadow-md transition-shadow focus-within:ring-2 focus-within:ring-primary/25 overflow-hidden">
                  {replyTo && (
                    <div className="flex items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border text-xs text-muted-foreground">
                      <div className="flex items-center gap-2 min-w-0">
                        <Reply className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span className="truncate">
                          Replying to <strong className="text-foreground">{replyTo.sender_name}</strong>:{' '}
                          &ldquo;{(replyTo.body || '[Attachment]').slice(0, 90)}&rdquo;
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        className="hover:text-foreground cursor-pointer shrink-0"
                        aria-label="Cancel reply"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {pendingAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2.5 px-4 pt-3 pb-2.5 border-b border-border/50 bg-muted/20">
                      {pendingAttachments.map((att) => {
                        const pendingPreviewables: SupportPreviewableAttachment[] = pendingAttachments
                          .filter((item) => item.kind !== 'audio' && Boolean(item.previewUrl))
                          .map((item) => ({
                            id: item.attachmentId,
                            fileName: item.fileName,
                            mimeType: item.mimeType,
                            kind: item.kind,
                            sizeBytes: item.sizeBytes,
                            signedUrl: item.previewUrl ?? null,
                          }));
                        const previewIdx = pendingPreviewables.findIndex(
                          (item) => item.id === att.attachmentId
                        );
                        return (
                          <SupportFileCard
                            key={att.attachmentId}
                            fileName={att.fileName}
                            mimeType={att.mimeType}
                            sizeBytes={att.sizeBytes}
                            thumbnailUrl={att.kind === 'image' ? att.previewUrl : null}
                            variant="composer"
                            onPreview={
                              previewIdx >= 0
                                ? () => openAttachmentPreview(pendingPreviewables, previewIdx)
                                : undefined
                            }
                            onRemove={() => {
                              if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
                              setPendingAttachments((prev) =>
                                prev.filter((item) => item.attachmentId !== att.attachmentId)
                              );
                              void deletePendingSupportAttachment(att.attachmentId);
                            }}
                          />
                        );
                      })}
                    </div>
                  )}

                  {(() => {
                    const detectedLinks = extractComposerLinks(draftBody);
                    if (detectedLinks.length === 0) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2.5 pb-1.5 border-b border-border/40 bg-muted/15">
                        {detectedLinks.map((url) => (
                          <ComposerLinkChip key={url} url={url} />
                        ))}
                      </div>
                    );
                  })()}

                  <div className="px-4 pt-3 pb-1.5">
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={draftBody}
                      maxLength={4000}
                      disabled={sendMutation.isPending || (isSysAdmin && !activeThreadId)}
                      onChange={(e) => setDraftBody(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (canSend) handleSend();
                        }
                      }}
                      placeholder={
                        isRecording
                          ? `Recording voice note (${formatTimer(recordingSec)})... click Stop when done`
                          : isSysAdmin
                            ? activeThreadId
                              ? 'Reply to this thread...'
                              : 'Select a thread to reply'
                            : 'Write a message, attach PDFs/images, or record a voice note...'
                      }
                      className="w-full resize-none bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none leading-relaxed max-h-[150px]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
                    <div className="flex items-center gap-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".pdf,image/jpeg,image/png,image/webp,image/gif,audio/webm,audio/mp4,audio/mpeg,audio/ogg,audio/wav"
                        className="hidden"
                        onChange={(e) => void handleFilesSelected(e.target.files)}
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={isUploading || isRecording || (isSysAdmin && !activeThreadId)}
                        onClick={() => fileInputRef.current?.click()}
                        title={`Attach PDF, image, or audio (up to ${Math.round(maxUploadBytes / (1024 * 1024))} MB)`}
                        aria-label="Attach file"
                        className="rounded-full"
                      >
                        {isUploading ? (
                          <Loader2 className="h-4 w-4 animate-spin text-primary" />
                        ) : (
                          <Paperclip className="h-4 w-4" />
                        )}
                      </Button>

                      <Button
                        type="button"
                        size={isRecording ? 'sm' : 'icon-sm'}
                        variant={isRecording ? 'destructive' : 'ghost'}
                        disabled={isUploading || (isSysAdmin && !activeThreadId)}
                        onClick={() => void handleToggleRecording()}
                        title={isRecording ? 'Stop and attach recording' : 'Record voice message'}
                        aria-label={isRecording ? 'Stop and attach recording' : 'Record voice message'}
                        className="rounded-full gap-1.5"
                      >
                        {isRecording ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            <span className="font-mono text-xs tabular-nums">{formatTimer(recordingSec)}</span>
                          </>
                        ) : (
                          <Mic className="h-4 w-4" />
                        )}
                      </Button>

                      {isRecording && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => {
                            stopRecording(true);
                            toast.info('Voice recording discarded.');
                          }}
                          title="Discard recording"
                          aria-label="Discard voice recording"
                          className="rounded-full text-muted-foreground hover:text-destructive"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5">
                      <LetterLimit current={draftBody.length} max={4000} />
                      <Button
                        type="button"
                        size="icon-sm"
                        onClick={handleSend}
                        disabled={!canSend}
                        aria-label="Send message"
                        className="rounded-full h-8 w-8"
                      >
                        {sendMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ArrowUp className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <SupportSharedMediaDialog
        open={showSharedMedia}
        onOpenChange={setShowSharedMedia}
        threadUserId={activeThreadId}
        threadTitle={activeThreadTitle}
        onPreviewAttachments={openAttachmentPreview}
      />

      <SupportAttachmentPreviewModal
        open={previewModal.open}
        onOpenChange={(open) => setPreviewModal((prev) => ({ ...prev, open }))}
        items={previewModal.items}
        initialIndex={previewModal.index}
      />

      {/* Top-level 76-Language Translation Picker Modal (avoids Radix ContextMenu/Popover dismiss races) */}
      <Dialog
        open={Boolean(translateTargetMsg)}
        onOpenChange={(open) => {
          if (!open) {
            setTranslateTargetMsg(null);
            setTranslateLangFilter('');
          }
        }}
      >
        <DialogContent className="bg-card border-border text-foreground sm:max-w-md max-h-[82dvh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Languages className="h-4 w-4 text-primary" />
              Translate message
            </DialogTitle>
            <DialogDescription>
              Choose any of {SUPPORTED_LANGUAGES.length} supported languages.
            </DialogDescription>
          </DialogHeader>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={translateLangFilter}
              onChange={(e) => setTranslateLangFilter(e.target.value)}
              placeholder="Search language (e.g. Spanish, French, Ukrainian)..."
              aria-label="Filter translation languages"
              autoFocus
              className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-8 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-primary/25"
            />
            {translateLangFilter && (
              <button
                type="button"
                onClick={() => setTranslateLangFilter('')}
                aria-label="Clear language search"
                className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5 custom-scrollbar">
            {filteredTranslateLanguages.length === 0 ? (
              <div className="col-span-full py-10 text-center text-xs text-muted-foreground">
                No matching languages
              </div>
            ) : (
              filteredTranslateLanguages.map((lang) => {
                const isPreferred = lang.code === preferredLang;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => {
                      const targetId = translateTargetMsg?.id;
                      setTranslateTargetMsg(null);
                      setTranslateLangFilter('');
                      if (targetId) {
                        void handleTranslateMessage(targetId, lang.code);
                      }
                    }}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer',
                      isPreferred
                        ? 'border-primary/45 bg-primary/10 text-foreground hover:bg-primary/15'
                        : 'border-border bg-background text-foreground hover:bg-accent'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{lang.name}</div>
                      <div className="text-[10px] text-muted-foreground truncate">{lang.nativeName}</div>
                    </div>
                    <span className="font-mono text-[10px] uppercase text-muted-foreground shrink-0">
                      {lang.code}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTargetMsg)}
        onOpenChange={(open) => !isDeletingMsg && !open && setDeleteTargetMsg(null)}
      >
        <AlertDialogContent className="bg-card border-border text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">Delete this message?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the message content, any attachments, and cached translations from this
              conversation. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingMsg}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeletingMsg}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmDeleteMessage();
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {isDeletingMsg ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Deleting...
                </>
              ) : (
                'Delete Message'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
