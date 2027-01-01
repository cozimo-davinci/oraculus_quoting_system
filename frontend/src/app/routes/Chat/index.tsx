import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  BellOff,
  FileStack,
  Globe,
  Layers,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Pencil,
  RefreshCw,
  Reply,
  Search,
  Share2,
  Square,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { hasRoleAtLeast, SUPPORTED_LANGUAGES } from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { getDefaultPreferredLanguage } from '@/constants/languages';
import {
  CHAT_FILE_ACCEPT,
  deletePendingChatAttachment,
  uploadChatAttachment,
  type UploadedChatAttachment,
} from '@/lib/chatUpload';
import { Button } from '@/components/ui/button';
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
import { SupportFileCard } from '@/components/support/SupportFileCard';
import { LetterLimit } from '@/components/ui/viora/letter-limit';
import {
  SupportAttachmentPreviewModal,
  type SupportPreviewableAttachment,
} from '@/components/support/SupportAttachmentPreviewModal';
import {
  ShareQuoteDialog,
  type SelectedQuoteSharePayload,
} from '@/components/messaging/ShareQuoteDialog';
import { ManageQuoteSharesDialog } from '@/components/messaging/ManageQuoteSharesDialog';
import { ComposerLinkChip } from '@/components/messaging/LinkHoverPreview';
import { extractComposerLinks } from '@/lib/extractLinks';
import { cn } from '@/lib/utils';
import {
  GroupInfoDialog,
  NewDmDialog,
  NewGroupDialog,
} from './NewConversationDialogs';
import { ChatSharedMediaDialog } from './ChatSharedMediaDialog';
import {
  ChatMessageItemBubble,
  type ChatMessageTranslationState,
} from './ChatMessageItemBubble';
import type {
  ChatDirectoryUser,
  ChatMessageItem,
  ChatRoomDetail,
  ChatRoomSummary,
} from './types';

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Tracks mobile soft-keyboard shrinkage via `window.visualViewport` so the composer
 * stays above the iOS/Android keyboard instead of being hidden underneath it.
 */
function useVisualViewportHeight(enabled: boolean): number | null {
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.visualViewport) {
      return;
    }
    const vv = window.visualViewport;
    const sync = () => {
      // Only override CSS height when the virtual keyboard noticeably shrinks the viewport
      if (vv.height < window.innerHeight - 90) {
        setHeight(Math.max(320, Math.floor(vv.height - 80)));
      } else {
        setHeight(null);
      }
    };
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    sync();
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, [enabled]);

  return enabled ? height : null;
}

export default function TeamChatPage() {
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const mobileViewportHeight = useVisualViewportHeight(isMobile);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { channelId } = useParams<{ channelId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetMsgParam = searchParams.get('msg');

  const [roomFilter, setRoomFilter] = useState('');
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');
  const [debouncedInChatSearch] = useDebounce(inChatSearch, 300);
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [sharedMediaOpen, setSharedMediaOpen] = useState(false);
  const [shareQuoteOpen, setShareQuoteOpen] = useState(false);
  const [manageSharesTarget, setManageSharesTarget] = useState<{
    quoteId: string;
    quoteName: string | null;
  } | null>(null);

  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessageItem | null>(null);
  const [deleteConfirmMsg, setDeleteConfirmMsg] = useState<ChatMessageItem | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<UploadedChatAttachment[]>([]);
  const [pendingQuoteShares, setPendingQuoteShares] = useState<SelectedQuoteSharePayload[]>([]);
  const [mentionedIds, setMentionedIds] = useState<string[]>([]);
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Older paginated messages prepended before the latest 60-message window
  const [olderMessages, setOlderMessages] = useState<ChatMessageItem[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number>(0);
  const recordingTimerRef = useRef<number | null>(null);
  const discardRecordingRef = useRef<boolean>(false);

  // Top-level translation & preview modals
  const [translations, setTranslations] = useState<Record<string, ChatMessageTranslationState>>({});
  const [translateTargetMsg, setTranslateTargetMsg] = useState<ChatMessageItem | null>(null);
  const [langSearch, setLangSearch] = useState('');
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    items: SupportPreviewableAttachment[];
    index: number;
  }>({ open: false, items: [], index: 0 });
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const hasInitialScrolledRoomRef = useRef<string | null>(null);
  const pendingAttachmentsRef = useRef<UploadedChatAttachment[]>([]);
  const dragDepthRef = useRef<number>(0);

  useEffect(() => {
    pendingAttachmentsRef.current = pendingAttachments;
  }, [pendingAttachments]);

  const preferredLangCode = getDefaultPreferredLanguage(user?.preferredLanguage);
  const canDeleteAny = hasRoleAtLeast(user?.role, 'admin');

  // 1. Directory & Rooms
  const directoryQuery = useQuery<{ users: ChatDirectoryUser[] }>({
    queryKey: ['chat', 'directory'],
    queryFn: async () => {
      const { data } = await API.get('/chat/directory');
      return data;
    },
    staleTime: 5 * 60_000,
  });

  const roomsQuery = useQuery<{ rooms: ChatRoomSummary[] }>({
    queryKey: ['chat', 'rooms'],
    queryFn: async () => {
      const { data } = await API.get('/chat/rooms');
      return data;
    },
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const directory = useMemo(() => directoryQuery.data?.users ?? [], [directoryQuery.data?.users]);
  const rooms = useMemo(() => roomsQuery.data?.rooms ?? [], [roomsQuery.data?.rooms]);

  const activeRoomId = channelId || (!isMobile && rooms[0]?.id ? rooms[0].id : null);
  const activeRoomSummary = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId]
  );

  // Stop & discard any active voice recording cleanly
  const stopAndDiscardRecording = useCallback(() => {
    discardRecordingRef.current = true;
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const rec = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    const stream = recordingStreamRef.current;
    recordingStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    setIsRecording(false);
    setRecordingElapsedSec(0);
  }, []);

  // Clean up composer, pending uploads, pagination, and active mic on room switch
  const prevRoomIdRef = useRef<string | null>(activeRoomId);
  useEffect(() => {
    if (prevRoomIdRef.current === activeRoomId) return;
    prevRoomIdRef.current = activeRoomId;

    const orphaned = pendingAttachmentsRef.current;
    if (orphaned.length > 0) {
      orphaned.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
        void deletePendingChatAttachment(att.id);
      });
    }
    stopAndDiscardRecording();
    isNearBottomRef.current = true;
    hasInitialScrolledRoomRef.current = null;
    dragDepthRef.current = 0;

    // Reset room-scoped draft UI cleanly
    setComposerText('');
    setReplyTo(null);
    setEditingMsg(null);
    setDeleteConfirmMsg(null);
    setPendingAttachments([]);
    setPendingQuoteShares([]);
    setMentionedIds([]);
    setMentionActiveIdx(0);
    setInChatSearch('');
    setInChatSearchOpen(false);
    setOlderMessages([]);
    setOlderHasMore(null);
    setShowJumpToLatest(false);
    setIsDraggingFile(false);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }, [activeRoomId, stopAndDiscardRecording]);

  // Unmount cleanup (timers, mic stream, blob URLs)
  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        discardRecordingRef.current = true;
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
      const stream = recordingStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      pendingAttachmentsRef.current.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
    };
  }, []);

  // 2. Active Room Detail & Messages (focused 4s poll fallback; pushed instantaneously by WorkspaceRealtimeHub)
  const roomDetailQuery = useQuery<ChatRoomDetail>({
    queryKey: ['chat', 'room', activeRoomId],
    queryFn: async () => {
      const { data } = await API.get(`/chat/rooms/${activeRoomId}`);
      return data;
    },
    enabled: Boolean(activeRoomId),
    staleTime: 30_000,
  });

  const activeSearchTerm = debouncedInChatSearch.trim();
  const messagesQuery = useQuery<{ messages: ChatMessageItem[]; hasMore: boolean; lastSeq: number }>({
    queryKey: ['chat', 'messages', activeRoomId, activeSearchTerm],
    queryFn: async () => {
      const { data } = await API.get(`/chat/rooms/${activeRoomId}/messages`, {
        params: {
          limit: 60,
          q: activeSearchTerm || undefined,
        },
      });
      return data;
    },
    enabled: Boolean(activeRoomId),
    refetchInterval: 4_000,
    refetchIntervalInBackground: false,
  });

  const latestMessages = useMemo(
    () => messagesQuery.data?.messages ?? [],
    [messagesQuery.data?.messages]
  );

  // Merge paginated older messages with the live latest window (when not filtering by search)
  const messages = useMemo(() => {
    if (activeSearchTerm || olderMessages.length === 0) return latestMessages;
    const byId = new Map<string, ChatMessageItem>();
    for (const m of olderMessages) byId.set(m.id, m);
    for (const m of latestMessages) byId.set(m.id, m);
    return Array.from(byId.values()).sort((a, b) => a.seq - b.seq);
  }, [activeSearchTerm, olderMessages, latestMessages]);

  const canLoadOlder =
    !activeSearchTerm &&
    Boolean(olderHasMore ?? messagesQuery.data?.hasMore) &&
    messages.length > 0;

  const handleLoadOlderMessages = async () => {
    if (!activeRoomId || isLoadingOlder || messages.length === 0) return;
    const earliestSeq = messages[0].seq;
    const container = messagesContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const prevScrollTop = container?.scrollTop ?? 0;

    setIsLoadingOlder(true);
    try {
      const { data } = await API.get<{ messages: ChatMessageItem[]; hasMore: boolean }>(
        `/chat/rooms/${activeRoomId}/messages`,
        { params: { limit: 60, beforeSeq: earliestSeq } }
      );
      const fetched = data.messages ?? [];
      setOlderMessages((prev) => {
        const map = new Map<string, ChatMessageItem>();
        for (const m of fetched) map.set(m.id, m);
        for (const m of prev) map.set(m.id, m);
        return Array.from(map.values()).sort((a, b) => a.seq - b.seq);
      });
      setOlderHasMore(Boolean(data.hasMore));

      // Preserve visual scroll offset after prepending older messages
      window.requestAnimationFrame(() => {
        const el = messagesContainerRef.current;
        if (el) {
          el.scrollTop = el.scrollHeight - prevScrollHeight + prevScrollTop;
        }
      });
    } catch {
      toast.error('Failed to load older messages');
    } finally {
      setIsLoadingOlder(false);
    }
  };

  // Mark room read whenever latest seq advances while viewing it (rolls back on failure)
  const lastMarkedSeqRef = useRef<string>('');
  useEffect(() => {
    if (!activeRoomId || !messagesQuery.data?.lastSeq) return;
    const key = `${activeRoomId}:${messagesQuery.data.lastSeq}`;
    if (lastMarkedSeqRef.current === key) return;
    lastMarkedSeqRef.current = key;
    void API.post(`/chat/rooms/${activeRoomId}/read`, {
      lastReadSeq: messagesQuery.data.lastSeq,
    })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
        void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
        void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
      })
      .catch(() => {
        if (lastMarkedSeqRef.current === key) {
          lastMarkedSeqRef.current = '';
        }
      });
  }, [activeRoomId, messagesQuery.data?.lastSeq, queryClient]);

  // Highlight helper using a persistent ref so URL param cleanup never cancels the highlight
  const triggerMessageHighlight = useCallback((messageId: string) => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    setHighlightedMsgId(messageId);
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedMsgId(null);
    }, 2500);
  }, []);

  // Deep-link ?msg= scroll & smart bottom auto-scroll (never steals scroll when reading history)
  const latestMessageId = messages.length > 0 ? messages[messages.length - 1].id : null;
  useEffect(() => {
    if (!messages.length || !activeRoomId) return;
    if (targetMsgParam) {
      const targetEl = document.getElementById(`chat-msg-${targetMsgParam}`);
      if (targetEl) {
        hasInitialScrolledRoomRef.current = activeRoomId;
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        triggerMessageHighlight(targetMsgParam);
        const next = new URLSearchParams(searchParams);
        next.delete('msg');
        setSearchParams(next, { replace: true });
      }
      return;
    }

    const isFirstScrollForRoom = hasInitialScrolledRoomRef.current !== activeRoomId;
    if (isFirstScrollForRoom) {
      hasInitialScrolledRoomRef.current = activeRoomId;
      isNearBottomRef.current = true;
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
      return;
    }

    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [
    latestMessageId,
    messages.length,
    activeRoomId,
    targetMsgParam,
    searchParams,
    setSearchParams,
    triggerMessageHighlight,
  ]);

  const handleFeedScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 140;
    isNearBottomRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom && messages.length > 8);
  };

  // @mention autocomplete derived cleanly from composer text (disabled while editing a message)
  const mentionQuery = useMemo(() => {
    if (editingMsg) return null;
    const match = composerText.match(/(?:^|\s)@([A-Za-z0-9._-]{0,30})$/);
    return match ? match[1].toLowerCase() : null;
  }, [composerText, editingMsg]);

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const roomMembers = roomDetailQuery.data?.members ?? [];
    return roomMembers
      .filter((m) => m.userId !== user?.id && m.isActive)
      .filter((m) => {
        if (!mentionQuery) return true;
        return (
          m.firstName.toLowerCase().includes(mentionQuery) ||
          (m.fullName || '').toLowerCase().includes(mentionQuery) ||
          m.email.toLowerCase().includes(mentionQuery)
        );
      })
      .slice(0, 6);
  }, [mentionQuery, roomDetailQuery.data?.members, user?.id]);

  const safeMentionIdx =
    mentionCandidates.length > 0 ? Math.min(mentionActiveIdx, mentionCandidates.length - 1) : 0;

  const insertMention = (member: { userId: string; firstName: string }) => {
    setComposerText((prev) => prev.replace(/(^|\s)@[A-Za-z0-9._-]*$/, `$1@${member.firstName} `));
    setMentionedIds((prev) => (prev.includes(member.userId) ? prev : [...prev, member.userId]));
    setMentionActiveIdx(0);
    textareaRef.current?.focus();
  };

  // Auto-grow composer textarea (matches Support Chat 150px ceiling)
  const adjustTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, []);

  // Send / Edit / Delete / Mute mutations
  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!activeRoomId) return;
      const trimmed = composerText.trim();
      if (editingMsg) {
        await API.patch(`/chat/messages/${editingMsg.id}`, { body: trimmed });
        return;
      }

      // Prune mentionedIds to only users whose @firstName token is still present in the message
      const roomMembers = roomDetailQuery.data?.members ?? [];
      const memberById = new Map(roomMembers.map((m) => [m.userId, m]));
      const activeMentionIds = mentionedIds.filter((uid) => {
        const m = memberById.get(uid);
        if (!m) return false;
        const escaped = m.firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|\\s)@${escaped}(?=$|\\s|[.,!?;:])`, 'i').test(trimmed);
      });

      await API.post(`/chat/rooms/${activeRoomId}/messages`, {
        body: trimmed,
        replyToId: replyTo?.id ?? null,
        attachmentIds: pendingAttachments.map((a) => a.id),
        mentionedUserIds: activeMentionIds,
        quoteShares: pendingQuoteShares.map((q) => ({
          quoteId: q.quoteId,
          mode: q.mode,
          grantReadAccess: q.grantReadAccess,
          includePricing: q.includePricing,
        })),
      });
    },
    onSuccess: () => {
      setComposerText('');
      setReplyTo(null);
      setEditingMsg(null);
      setPendingAttachments((prev) => {
        prev.forEach((p) => {
          if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        });
        return [];
      });
      setPendingQuoteShares([]);
      setMentionedIds([]);
      setMentionActiveIdx(0);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      isNearBottomRef.current = true;
      void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', activeRoomId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to send message');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (messageId: string) => {
      await API.delete(`/chat/messages/${messageId}`);
    },
    onSuccess: () => {
      setDeleteConfirmMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', activeRoomId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
    },
    onError: () => toast.error('Failed to delete message'),
  });

  const muteMutation = useMutation({
    mutationFn: async (mute: boolean) => {
      if (!activeRoomId) return;
      const mutedUntil = mute ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString() : null;
      await API.patch(`/chat/rooms/${activeRoomId}/mute`, { mutedUntil });
    },
    onSuccess: (_, mute) => {
      toast.success(mute ? 'Conversation muted' : 'Conversation unmuted');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
    },
  });

  // File uploads (picker, paste, drag-and-drop)
  const handleFilesSelected = async (fileList: FileList | File[] | null) => {
    if (!fileList || !activeRoomId || editingMsg) return;
    const allFiles = Array.from(fileList);
    if (allFiles.length === 0) return;

    const remainingSlots = Math.max(0, 6 - pendingAttachmentsRef.current.length);
    if (remainingSlots === 0) {
      toast.warning('Maximum 6 attachments per message.');
      return;
    }
    if (allFiles.length > remainingSlots) {
      toast.warning(`Maximum 6 attachments per message — uploading first ${remainingSlots}.`);
    }
    const files = allFiles.slice(0, remainingSlots);

    setIsUploading(true);
    try {
      for (const file of files) {
        const uploaded = await uploadChatAttachment(activeRoomId, file);
        setPendingAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      toast.error((err as Error).message || 'Upload failed');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Voice recording with live elapsed timer + Cancel / Stop & Attach
  const startVoiceRecording = async () => {
    if (!activeRoomId || isRecording || isUploading || editingMsg) return;
    if (pendingAttachmentsRef.current.length >= 6) {
      toast.warning('Maximum 6 attachments per message.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordingChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      discardRecordingRef.current = false;
      recordingStreamRef.current = stream;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordingChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        if (recordingStreamRef.current === stream) {
          recordingStreamRef.current = null;
        }
        setIsRecording(false);
        setRecordingElapsedSec(0);

        if (discardRecordingRef.current) {
          recordingChunksRef.current = [];
          return;
        }

        const blob = new Blob(recordingChunksRef.current, { type: mimeType });
        recordingChunksRef.current = [];
        if (blob.size === 0) return;

        const durationSec = Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1000));
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const voiceFile = new File([blob], `voice-${Date.now()}.${ext}`, { type: mimeType });
        setIsUploading(true);
        try {
          const uploaded = await uploadChatAttachment(activeRoomId, voiceFile, { durationSec });
          setPendingAttachments((prev) => [...prev, uploaded]);
        } catch (err) {
          toast.error((err as Error).message || 'Voice upload failed');
        } finally {
          setIsUploading(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingElapsedSec(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingElapsedSec(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
      }, 500);
    } catch {
      toast.error('Microphone permission is required for voice messages.');
    }
  };

  const stopAndAttachRecording = () => {
    if (!isRecording || !mediaRecorderRef.current) return;
    discardRecordingRef.current = false;
    mediaRecorderRef.current.stop();
  };

  // On-demand 76-language translation
  const handleTranslate = useCallback(async (msg: ChatMessageItem, targetLang: string) => {
    setTranslations((prev) => ({
      ...prev,
      [msg.id]: { targetLang, translatedText: '', loading: true },
    }));
    try {
      const { data } = await API.post<{
        targetLang: string;
        translatedText: string;
        transcriptText?: string | null;
      }>(`/chat/messages/${msg.id}/translate`, { targetLang });
      setTranslations((prev) => ({
        ...prev,
        [msg.id]: {
          targetLang: data.targetLang,
          translatedText: data.translatedText,
          transcriptText: data.transcriptText ?? null,
          loading: false,
        },
      }));
    } catch (err: unknown) {
      const errMsg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(errMsg || 'Translation failed');
      setTranslations((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }
  }, []);

  const filteredRooms = useMemo(() => {
    if (!roomFilter.trim()) return rooms;
    const q = roomFilter.toLowerCase();
    return rooms.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.lastMessagePreview.toLowerCase().includes(q) ||
        (r.peer?.email || '').toLowerCase().includes(q)
    );
  }, [rooms, roomFilter]);

  const filteredLanguages = useMemo(() => {
    if (!langSearch.trim()) return SUPPORTED_LANGUAGES;
    const q = langSearch.toLowerCase();
    return SUPPORTED_LANGUAGES.filter(
      (l) => l.name.toLowerCase().includes(q) || l.code.toLowerCase().includes(q)
    );
  }, [langSearch]);

  const jumpToMessage = (messageId: string) => {
    const el = document.getElementById(`chat-msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      triggerMessageHighlight(messageId);
    } else {
      toast.info('Original message is older — load older messages to view it.');
    }
  };

  const detectedComposerLinks = useMemo(
    () => extractComposerLinks(composerText),
    [composerText]
  );

  const showRoomList = !isMobile || !channelId;
  const showChatPane = !isMobile || Boolean(channelId);
  const canSend =
    !sendMutation.isPending &&
    !isUploading &&
    !isRecording &&
    (editingMsg
      ? composerText.trim().length > 0 && composerText.trim() !== editingMsg.body.trim()
      : composerText.trim().length > 0 ||
        pendingAttachments.length > 0 ||
        pendingQuoteShares.length > 0);

  return (
    <div
      style={mobileViewportHeight ? { height: `${mobileViewportHeight}px` } : undefined}
      className="flex h-[calc(100dvh-6.25rem)] md:h-[calc(100dvh-6.75rem)] w-full max-w-7xl mx-auto overflow-hidden rounded-2xl border border-border bg-card shadow-xs"
    >
      {/* Left Sidebar: DM & Group Conversations */}
      {showRoomList && (
        <aside className="flex w-full md:w-80 lg:w-84 shrink-0 flex-col border-r border-border bg-card">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-3">
            <div>
              <h1 className="text-base font-bold text-foreground flex items-center gap-1.5">
                <MessageSquare className="h-4 w-4 text-primary" />
                Team Chat
              </h1>
              <p className="text-[11px] text-muted-foreground">Teammate DMs, groups &amp; quote sharing</p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="icon-sm"
                variant="outline"
                title="New Direct Message"
                aria-label="New direct message"
                onClick={() => setNewDmOpen(true)}
                className="h-8 w-8"
              >
                <MessageSquarePlus className="h-4 w-4" />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                title="Create Group Chat"
                aria-label="Create group chat"
                onClick={() => setNewGroupOpen(true)}
                className="h-8 w-8"
              >
                <Users className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="p-2.5 border-b border-border/60">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={roomFilter}
                onChange={(e) => setRoomFilter(e.target.value)}
                placeholder="Search chats..."
                aria-label="Search conversations"
                className="w-full h-8 rounded-xl border border-border bg-background pl-8 pr-3 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-border/50">
            {roomsQuery.isLoading ? (
              <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Loading conversations...
              </div>
            ) : roomsQuery.isError ? (
              <div className="py-12 px-4 text-center space-y-2.5">
                <p className="text-xs text-destructive">Could not load conversations.</p>
                <Button size="sm" variant="outline" onClick={() => void roomsQuery.refetch()}>
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
                </Button>
              </div>
            ) : filteredRooms.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <MessageSquare className="h-7 w-7 mx-auto text-muted-foreground/40" />
                <div className="text-xs font-semibold text-foreground">No conversations yet</div>
                <p className="text-[11px] text-muted-foreground">
                  Start a direct message or create a group chat to share quotes and files.
                </p>
                <div className="flex justify-center gap-2 pt-1">
                  <Button size="sm" variant="default" onClick={() => setNewDmOpen(true)} className="h-8 text-xs">
                    New DM
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setNewGroupOpen(true)} className="h-8 text-xs">
                    New Group
                  </Button>
                </div>
              </div>
            ) : (
              filteredRooms.map((room) => {
                const isSelected = room.id === activeRoomId;
                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => navigate(`/chat/${room.id}`)}
                    className={cn(
                      'flex w-full items-center gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-accent/50 cursor-pointer',
                      isSelected && 'bg-primary/10'
                    )}
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary font-bold text-xs">
                      {room.type === 'group' ? (
                        <Users className="h-4 w-4" />
                      ) : (
                        room.title.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-sm font-semibold text-foreground truncate flex items-center gap-1">
                          {room.title}
                          {room.isMuted && <BellOff className="h-3 w-3 text-muted-foreground shrink-0" />}
                        </span>
                        <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                          {formatShortTime(room.lastMessageAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-xs text-muted-foreground truncate">
                          {room.lastSenderName && room.type === 'group' ? `${room.lastSenderName}: ` : ''}
                          {room.lastMessagePreview || 'No messages yet'}
                        </span>
                        {room.unreadCount > 0 && (
                          <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground tabular-nums">
                            {room.unreadCount > 99 ? '99+' : room.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Right Pane: Active Conversation */}
      {showChatPane && (
        <section
          className="relative flex flex-1 flex-col min-w-0 bg-background/40"
          onDragEnter={(e) => {
            if (!activeRoomId || editingMsg) return;
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            dragDepthRef.current += 1;
            setIsDraggingFile(true);
          }}
          onDragOver={(e) => {
            if (!activeRoomId || editingMsg) return;
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
          }}
          onDragLeave={(e) => {
            if (!activeRoomId) return;
            e.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setIsDraggingFile(false);
          }}
          onDrop={(e) => {
            if (!activeRoomId || editingMsg) return;
            e.preventDefault();
            dragDepthRef.current = 0;
            setIsDraggingFile(false);
            if (e.dataTransfer.files?.length) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
        >
          {isDraggingFile && (
            <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-background/90 backdrop-blur-xs text-primary">
              <Upload className="h-8 w-8 mb-2" />
              <span className="text-sm font-bold">Drop files to attach</span>
              <span className="text-xs text-muted-foreground mt-0.5">
                Images, PDFs, CSV/Office docs (≤10 MB), or audio (≤5 MB)
              </span>
            </div>
          )}

          {!activeRoomId || !activeRoomSummary ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-muted-foreground">
              <MessageSquare className="h-10 w-10 opacity-30 mb-3" />
              <h2 className="text-base font-semibold text-foreground">Select a conversation</h2>
              <p className="text-xs max-w-sm mt-1">
                Collaborate on quotes, tag teammates with @mentions, and share PDFs, images, or voice notes.
                For tracked bug reports or access tickets, use Support Chat.
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-3 sm:px-4 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  {isMobile && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Back to conversations"
                      onClick={() => navigate('/chat')}
                      className="h-8 w-8 shrink-0"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </Button>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-foreground truncate">
                      {activeRoomSummary.title}
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {activeRoomSummary.type === 'group'
                        ? `${activeRoomSummary.memberCount} members`
                        : activeRoomSummary.peer?.email || 'Direct Message'}
                    </div>
                  </div>
                </div>

                {/* Center / Right Action Pills */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSharedMediaOpen(true)}
                    aria-label="View shared media, files, quotes, and links"
                    className="h-8 px-2.5 text-xs rounded-full"
                    title="Shared media, files, quotes & links"
                  >
                    <FileStack className="h-3.5 w-3.5 sm:mr-1.5" />
                    <span className="hidden sm:inline">Shared</span>
                  </Button>
                  <Button
                    size="icon-sm"
                    variant={inChatSearchOpen ? 'secondary' : 'outline'}
                    aria-label="Search in conversation"
                    aria-pressed={inChatSearchOpen}
                    onClick={() => {
                      setInChatSearchOpen((prev) => !prev);
                      if (inChatSearchOpen) setInChatSearch('');
                    }}
                    title="Search in conversation"
                    className="h-8 w-8 rounded-full"
                  >
                    <Search className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label={activeRoomSummary.isMuted ? 'Unmute conversation' : 'Mute conversation'}
                    aria-pressed={activeRoomSummary.isMuted}
                    onClick={() => muteMutation.mutate(!activeRoomSummary.isMuted)}
                    title={activeRoomSummary.isMuted ? 'Unmute conversation' : 'Mute conversation'}
                    className="h-8 w-8 rounded-full"
                  >
                    {activeRoomSummary.isMuted ? (
                      <BellOff className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <Bell className="h-3.5 w-3.5" />
                    )}
                  </Button>
                  {activeRoomSummary.type === 'group' && (
                    <Button
                      size="icon-sm"
                      variant="outline"
                      aria-label="Group details and members"
                      onClick={() => setGroupInfoOpen(true)}
                      title="Group details & members"
                      className="h-8 w-8 rounded-full"
                    >
                      <Users className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Optional In-Chat Search Bar */}
              {inChatSearchOpen && (
                <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-2">
                  <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <input
                    type="text"
                    value={inChatSearch}
                    onChange={(e) => setInChatSearch(e.target.value)}
                    placeholder="Search messages or transcripts in this chat..."
                    aria-label="Search messages in conversation"
                    className="flex-1 bg-transparent text-xs text-foreground outline-none"
                    autoFocus
                  />
                  {inChatSearch && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setInChatSearch('')}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Messages Feed */}
              <div className="relative flex-1 min-h-0 flex flex-col">
                <div
                  ref={messagesContainerRef}
                  onScroll={handleFeedScroll}
                  className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3.5"
                >
                  {canLoadOlder && (
                    <div className="flex justify-center pb-1">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isLoadingOlder}
                        onClick={() => void handleLoadOlderMessages()}
                        className="rounded-full text-xs"
                      >
                        {isLoadingOlder ? (
                          <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                        ) : null}
                        Load older messages
                      </Button>
                    </div>
                  )}

                  {messagesQuery.isLoading ? (
                    <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Loading messages...
                    </div>
                  ) : messagesQuery.isError ? (
                    <div className="py-12 text-center space-y-2.5">
                      <p className="text-xs text-destructive">Failed to load messages.</p>
                      <Button size="sm" variant="outline" onClick={() => void messagesQuery.refetch()}>
                        <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
                      </Button>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-muted-foreground">
                      {activeSearchTerm
                        ? 'No messages match your search.'
                        : 'No messages yet. Say hello or share a quote below.'}
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = Boolean(msg.senderId && msg.senderId === user?.id);
                      return (
                        <ChatMessageItemBubble
                          key={msg.id}
                          message={msg}
                          isMine={isMine}
                          canDelete={isMine || canDeleteAny}
                          highlighted={highlightedMsgId === msg.id}
                          preferredLangCode={preferredLangCode}
                          translation={translations[msg.id]}
                          onReply={(m) => {
                            setEditingMsg(null);
                            setReplyTo(m);
                            textareaRef.current?.focus();
                          }}
                          onEdit={(m) => {
                            setReplyTo(null);
                            setEditingMsg(m);
                            setComposerText(m.body);
                            window.requestAnimationFrame(() => {
                              adjustTextareaHeight();
                              textareaRef.current?.focus();
                            });
                          }}
                          onDelete={(m) => setDeleteConfirmMsg(m)}
                          onTranslateQuick={(m, lang) => void handleTranslate(m, lang)}
                          onOpenTranslatePicker={(m) => {
                            setLangSearch('');
                            setTranslateTargetMsg(m);
                          }}
                          onJumpToMessage={jumpToMessage}
                          onPreviewAttachments={(items, idx) =>
                            setPreviewState({ open: true, items, index: idx })
                          }
                          onManageQuoteShares={(quoteId, quoteName) =>
                            setManageSharesTarget({ quoteId, quoteName })
                          }
                        />
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Floating Jump-to-Latest Button */}
                {showJumpToLatest && (
                  <button
                    type="button"
                    onClick={() => {
                      isNearBottomRef.current = true;
                      setShowJumpToLatest(false);
                      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="absolute bottom-3 right-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-border bg-card/95 px-3 py-1.5 text-xs font-semibold text-foreground shadow-md backdrop-blur-xs hover:bg-accent cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5 text-primary" />
                    Jump to latest
                  </button>
                )}
              </div>

              {/* Dalibor / Support-style Rounded Composer */}
              <div className="relative border-t border-border bg-background/80 p-3 sm:p-4">
                {/* @mention Autocomplete Popover */}
                {mentionCandidates.length > 0 && (
                  <div
                    role="listbox"
                    aria-label="Mention a teammate"
                    className="absolute bottom-full left-3 right-3 sm:left-4 sm:right-4 mb-1.5 max-w-xs rounded-xl border border-border bg-popover p-1 shadow-xl z-50"
                  >
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Tag teammate
                    </div>
                    {mentionCandidates.map((m, idx) => (
                      <button
                        key={m.userId}
                        type="button"
                        role="option"
                        aria-selected={idx === safeMentionIdx}
                        onClick={() => insertMention(m)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs cursor-pointer',
                          idx === safeMentionIdx ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/70'
                        )}
                      >
                        <span className="font-semibold text-foreground truncate">
                          {m.fullName || m.firstName}
                        </span>
                        <span className="text-[10px] text-muted-foreground truncate">{m.role}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="rounded-3xl bg-card border border-border shadow-md transition-shadow focus-within:ring-2 focus-within:ring-primary/25 overflow-hidden">
                  {/* Reply / Edit Banner */}
                  {(replyTo || editingMsg) && (
                    <div className="flex items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border text-xs text-muted-foreground">
                      <div className="flex items-center gap-2 min-w-0">
                        {editingMsg ? (
                          <Pencil className="h-3.5 w-3.5 text-primary shrink-0" />
                        ) : (
                          <Reply className="h-3.5 w-3.5 text-primary shrink-0" />
                        )}
                        <span className="truncate">
                          {editingMsg ? (
                            <>
                              Editing message:{' '}
                              <strong className="text-foreground">
                                &ldquo;{editingMsg.body.slice(0, 90)}&rdquo;
                              </strong>
                            </>
                          ) : (
                            <>
                              Replying to{' '}
                              <strong className="text-foreground">{replyTo?.senderFirstName}</strong>:{' '}
                              &ldquo;{(replyTo?.body || '[Attachment]').slice(0, 90)}&rdquo;
                            </>
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label={editingMsg ? 'Cancel editing' : 'Cancel reply'}
                        onClick={() => {
                          setReplyTo(null);
                          setEditingMsg(null);
                          if (editingMsg) {
                            setComposerText('');
                            if (textareaRef.current) textareaRef.current.style.height = 'auto';
                          }
                        }}
                        className="hover:text-foreground cursor-pointer shrink-0"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Staged Rounded-Square File & Quote Cards (consistent with Support Chat; supports multiple mixed quotes) */}
                  {(pendingAttachments.length > 0 || pendingQuoteShares.length > 0) && (() => {
                    const pendingPreviewables: SupportPreviewableAttachment[] = pendingAttachments
                      .filter((item) => item.kind !== 'audio' && Boolean(item.previewUrl))
                      .map((item) => ({
                        id: item.id,
                        fileName: item.fileName,
                        mimeType: item.mimeType,
                        kind: item.kind,
                        sizeBytes: item.sizeBytes,
                        signedUrl: item.previewUrl ?? null,
                      }));

                    return (
                      <div className="flex flex-wrap gap-2.5 px-4 pt-3 pb-2.5 border-b border-border/50 bg-muted/20">
                        {pendingQuoteShares.map((q) => {
                          const shareKey = `${q.quoteId}:${q.mode}`;
                          const removeThisQuote = () =>
                            setPendingQuoteShares((prev) =>
                              prev.filter((item) => `${item.quoteId}:${item.mode}` !== shareKey)
                            );
                          return q.mode === 'pdf_snapshot' ? (
                            <SupportFileCard
                              key={shareKey}
                              fileName={`${q.quoteName}.pdf`}
                              mimeType="application/pdf"
                              sizeBytes={0}
                              subtitle={q.includePricing ? 'Static PDF · Priced' : 'Static PDF · No Price'}
                              variant="composer"
                              onPreview={() => {
                                const qs = q.includePricing ? '' : '?pricing=false';
                                window.open(
                                  `/quote/preview/${encodeURIComponent(q.quoteId)}${qs}`,
                                  '_blank',
                                  'noopener,noreferrer'
                                );
                              }}
                              onRemove={removeThisQuote}
                            />
                          ) : (
                            <SupportFileCard
                              key={shareKey}
                              fileName={q.quoteName}
                              mimeType="application/octet-stream"
                              sizeBytes={0}
                              subtitle={q.grantReadAccess ? 'Live · Read-Only' : 'Live Quote Card'}
                              badgeOverride="QUOTE"
                              badgeClassOverride="bg-primary text-primary-foreground"
                              stageClassOverride="bg-primary/10 dark:bg-primary/15 border-primary/25"
                              stageIconOverride={<Layers className="h-7 w-7 text-primary" />}
                              variant="composer"
                              onPreview={() => {
                                window.open(
                                  `/quote/preview/${encodeURIComponent(q.quoteId)}`,
                                  '_blank',
                                  'noopener,noreferrer'
                                );
                              }}
                              onRemove={removeThisQuote}
                            />
                          );
                        })}

                        {pendingAttachments.map((att) => {
                          const previewIdx = pendingPreviewables.findIndex((p) => p.id === att.id);
                          return (
                            <SupportFileCard
                              key={att.id}
                              fileName={att.fileName}
                              mimeType={att.mimeType}
                              sizeBytes={att.sizeBytes}
                              thumbnailUrl={att.kind === 'image' ? att.previewUrl : null}
                              variant="composer"
                              onPreview={
                                previewIdx >= 0
                                  ? () =>
                                      setPreviewState({
                                        open: true,
                                        items: pendingPreviewables,
                                        index: previewIdx,
                                      })
                                  : undefined
                              }
                              onRemove={() => {
                                if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
                                setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id));
                                void deletePendingChatAttachment(att.id);
                              }}
                            />
                          );
                        })}
                      </div>
                    );
                  })()}

                  {/* Detected Links Strip (identified as interactive links with hover preview right in the composer) */}
                  {detectedComposerLinks.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2.5 pb-1.5 border-b border-border/40 bg-muted/15">
                      {detectedComposerLinks.map((url) => (
                        <ComposerLinkChip key={url} url={url} />
                      ))}
                    </div>
                  )}

                  {/* Message Textarea */}
                  <div className="px-4 pt-3 pb-1.5">
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={composerText}
                      maxLength={4000}
                      disabled={sendMutation.isPending}
                      onChange={(e) => {
                        setComposerText(e.target.value);
                        setMentionActiveIdx(0);
                        adjustTextareaHeight();
                      }}
                      onPaste={(e) => {
                        if (editingMsg || isRecording) return;
                        const files = Array.from(e.clipboardData.files || []).filter((f) =>
                          f.type.startsWith('image/')
                        );
                        if (files.length > 0) {
                          e.preventDefault();
                          void handleFilesSelected(files);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (mentionCandidates.length > 0) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setMentionActiveIdx((prev) => (prev + 1) % mentionCandidates.length);
                            return;
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setMentionActiveIdx(
                              (prev) => (prev - 1 + mentionCandidates.length) % mentionCandidates.length
                            );
                            return;
                          }
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            const picked = mentionCandidates[safeMentionIdx];
                            if (picked) insertMention(picked);
                            return;
                          }
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setComposerText((prev) => prev.replace(/(^|\s)@[A-Za-z0-9._-]*$/, '$1'));
                            return;
                          }
                        }

                        if (e.key === 'Enter' && !e.shiftKey && !isMobile) {
                          e.preventDefault();
                          if (canSend) sendMutation.mutate();
                        }
                      }}
                      placeholder={
                        isRecording
                          ? `Recording voice note (${formatDuration(recordingElapsedSec)})... click Stop when done`
                          : editingMsg
                            ? 'Edit your message...'
                            : 'Write a message, attach files/quotes, or type @ to mention...'
                      }
                      className="w-full resize-none bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none leading-relaxed max-h-[150px] overflow-y-auto"
                    />
                  </div>

                  {/* Bottom Toolbar */}
                  <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
                    <div className="flex items-center gap-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept={CHAT_FILE_ACCEPT}
                        onChange={(e) => void handleFilesSelected(e.target.files)}
                        className="hidden"
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={isUploading || isRecording || Boolean(editingMsg)}
                        onClick={() => fileInputRef.current?.click()}
                        title="Attach image, PDF, CSV, Office doc, or audio (up to 10 MB)"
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
                        size="icon-sm"
                        variant="ghost"
                        disabled={isRecording || Boolean(editingMsg)}
                        onClick={() => setShareQuoteOpen(true)}
                        title="Share quote card or static PDF copy"
                        aria-label="Share quote"
                        className="rounded-full"
                      >
                        <Share2 className="h-4 w-4" />
                      </Button>

                      <Button
                        type="button"
                        size={isRecording ? 'sm' : 'icon-sm'}
                        variant={isRecording ? 'destructive' : 'ghost'}
                        disabled={isUploading || Boolean(editingMsg)}
                        onClick={() =>
                          isRecording ? stopAndAttachRecording() : void startVoiceRecording()
                        }
                        title={isRecording ? 'Stop and attach recording' : 'Record voice message'}
                        aria-label={isRecording ? 'Stop and attach recording' : 'Record voice message'}
                        aria-pressed={isRecording}
                        className="rounded-full gap-1.5"
                      >
                        {isRecording ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            <span className="font-mono text-xs tabular-nums">
                              {formatDuration(recordingElapsedSec)}
                            </span>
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
                            stopAndDiscardRecording();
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
                      <LetterLimit current={composerText.length} max={4000} />
                      <Button
                        type="button"
                        size="icon-sm"
                        disabled={!canSend}
                        onClick={() => sendMutation.mutate()}
                        aria-label={editingMsg ? 'Save edited message' : 'Send message'}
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
            </>
          )}
        </section>
      )}

      {/* Modals */}
      <NewDmDialog
        open={newDmOpen}
        onOpenChange={setNewDmOpen}
        directory={directory}
        isLoadingDirectory={directoryQuery.isLoading}
        currentUserId={user?.id || ''}
        onRoomReady={(rid) => navigate(`/chat/${rid}`)}
      />
      <NewGroupDialog
        open={newGroupOpen}
        onOpenChange={setNewGroupOpen}
        directory={directory}
        isLoadingDirectory={directoryQuery.isLoading}
        currentUserId={user?.id || ''}
        onRoomReady={(rid) => navigate(`/chat/${rid}`)}
      />
      <GroupInfoDialog
        open={groupInfoOpen}
        onOpenChange={setGroupInfoOpen}
        detail={roomDetailQuery.data}
        directory={directory}
        currentUserId={user?.id || ''}
        onLeftGroup={() => navigate('/chat')}
      />
      {activeRoomId && activeRoomSummary && (
        <>
          <ChatSharedMediaDialog
            open={sharedMediaOpen}
            onOpenChange={setSharedMediaOpen}
            roomId={activeRoomId}
            roomTitle={activeRoomSummary.title}
            onPreviewAttachments={(items, idx) =>
              setPreviewState({ open: true, items, index: idx })
            }
          />
          <ShareQuoteDialog
            open={shareQuoteOpen}
            onOpenChange={setShareQuoteOpen}
            roomType={activeRoomSummary.type}
            dmPeer={
              activeRoomSummary.type === 'dm' && activeRoomSummary.peer
                ? {
                    id: activeRoomSummary.peer.id,
                    firstName: activeRoomSummary.peer.firstName,
                    role: activeRoomSummary.peer.role,
                  }
                : null
            }
            onSelectQuote={(payload) => {
              setPendingQuoteShares((prev) => {
                const exists = prev.some(
                  (q) => q.quoteId === payload.quoteId && q.mode === payload.mode
                );
                if (exists) {
                  toast.info('That quote is already attached in this mode.');
                  return prev;
                }
                if (prev.length >= 5) {
                  toast.warning('You can attach up to 5 quotes per message.');
                  return prev;
                }
                return [...prev, payload];
              });
            }}
          />
        </>
      )}

      <ManageQuoteSharesDialog
        open={Boolean(manageSharesTarget)}
        onOpenChange={(open) => {
          if (!open) setManageSharesTarget(null);
        }}
        quoteId={manageSharesTarget?.quoteId ?? null}
        quoteName={manageSharesTarget?.quoteName}
      />

      {/* Delete Message Confirmation Dialog */}
      <AlertDialog
        open={Boolean(deleteConfirmMsg)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirmMsg(null);
        }}
      >
        <AlertDialogContent className="bg-card border-border text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete message?</AlertDialogTitle>
            <AlertDialogDescription>
              This message will be replaced with a deleted placeholder for everyone in the conversation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteConfirmMsg) deleteMutation.mutate(deleteConfirmMsg.id);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Top-Level Searchable 76-Language Translation Dialog */}
      <Dialog
        open={Boolean(translateTargetMsg)}
        onOpenChange={(next) => {
          if (!next) setTranslateTargetMsg(null);
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Globe className="h-4 w-4 text-primary" />
              Translate Message
            </DialogTitle>
            <DialogDescription>Select any of the 76 supported languages.</DialogDescription>
          </DialogHeader>
          <input
            type="text"
            value={langSearch}
            onChange={(e) => setLangSearch(e.target.value)}
            placeholder="Search language..."
            className="w-full h-9 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            autoFocus
          />
          <div className="max-h-72 overflow-y-auto grid grid-cols-2 gap-1.5 pr-1">
            {filteredLanguages.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  const target = translateTargetMsg;
                  setTranslateTargetMsg(null);
                  if (target) void handleTranslate(target, lang.code);
                }}
                className="flex items-center justify-between rounded-xl border border-border/70 bg-card px-2.5 py-2 text-left text-xs hover:bg-accent cursor-pointer"
              >
                <span className="font-medium text-foreground truncate">{lang.name}</span>
                <span className="text-[10px] font-mono uppercase text-muted-foreground ml-1">
                  {lang.code}
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <SupportAttachmentPreviewModal
        open={previewState.open}
        onOpenChange={(open) => setPreviewState((prev) => ({ ...prev, open }))}
        items={previewState.items}
        initialIndex={previewState.index}
      />
    </div>
  );
}
