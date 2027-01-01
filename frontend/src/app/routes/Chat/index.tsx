import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bell,
  BellOff,
  FileStack,
  Globe,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Search,
  Send,
  Share2,
  Square,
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
  uploadChatAttachment,
  type UploadedChatAttachment,
} from '@/lib/chatUpload';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SupportFileCard } from '@/components/support/SupportFileCard';
import {
  SupportAttachmentPreviewModal,
  type SupportPreviewableAttachment,
} from '@/components/support/SupportAttachmentPreviewModal';
import {
  ShareQuoteDialog,
  type SelectedQuoteSharePayload,
} from '@/components/messaging/ShareQuoteDialog';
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

export default function TeamChatPage() {
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { channelId } = useParams<{ channelId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetMsgParam = searchParams.get('msg');

  const [roomFilter, setRoomFilter] = useState('');
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [sharedMediaOpen, setSharedMediaOpen] = useState(false);
  const [shareQuoteOpen, setShareQuoteOpen] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessageItem | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<UploadedChatAttachment[]>([]);
  const [pendingQuoteShare, setPendingQuoteShare] = useState<SelectedQuoteSharePayload | null>(null);
  const [mentionedIds, setMentionedIds] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number>(0);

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
  const messagesEndRef = useRef<HTMLDivElement>(null);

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

  const messagesQuery = useQuery<{ messages: ChatMessageItem[]; hasMore: boolean; lastSeq: number }>({
    queryKey: ['chat', 'messages', activeRoomId, inChatSearch.trim()],
    queryFn: async () => {
      const { data } = await API.get(`/chat/rooms/${activeRoomId}/messages`, {
        params: {
          limit: 60,
          q: inChatSearch.trim() || undefined,
        },
      });
      return data;
    },
    enabled: Boolean(activeRoomId),
    refetchInterval: 4_000,
    refetchIntervalInBackground: false,
  });

  const messages = useMemo(() => messagesQuery.data?.messages ?? [], [messagesQuery.data?.messages]);

  // Mark room read whenever latest seq advances while viewing it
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
      })
      .catch(() => {});
  }, [activeRoomId, messagesQuery.data?.lastSeq, queryClient]);

  // Auto-scroll to bottom on new messages unless deep-linking to a specific message
  useEffect(() => {
    if (!messages.length) return;
    if (targetMsgParam) {
      const targetEl = document.getElementById(`chat-msg-${targetMsgParam}`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedMsgId(targetMsgParam);
        const timer = window.setTimeout(() => setHighlightedMsgId(null), 2500);
        const next = new URLSearchParams(searchParams);
        next.delete('msg');
        setSearchParams(next, { replace: true });
        return () => window.clearTimeout(timer);
      }
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeRoomId, targetMsgParam, searchParams, setSearchParams]);

  // @mention autocomplete derived cleanly from composer text
  const mentionQuery = useMemo(() => {
    const match = composerText.match(/(?:^|\s)@([A-Za-z0-9._-]{0,30})$/);
    return match ? match[1].toLowerCase() : null;
  }, [composerText]);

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

  const insertMention = (member: { userId: string; firstName: string }) => {
    setComposerText((prev) => prev.replace(/(^|\s)@[A-Za-z0-9._-]*$/, `$1@${member.firstName} `));
    setMentionedIds((prev) => (prev.includes(member.userId) ? prev : [...prev, member.userId]));
  };

  // Send / Edit / Delete / Mute mutations
  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!activeRoomId) return;
      if (editingMsg) {
        await API.patch(`/chat/messages/${editingMsg.id}`, { body: composerText.trim() });
        return;
      }
      await API.post(`/chat/rooms/${activeRoomId}/messages`, {
        body: composerText.trim(),
        replyToId: replyTo?.id ?? null,
        attachmentIds: pendingAttachments.map((a) => a.id),
        mentionedUserIds: mentionedIds,
        quoteShare: pendingQuoteShare
          ? {
              quoteId: pendingQuoteShare.quoteId,
              mode: pendingQuoteShare.mode,
              grantReadAccess: pendingQuoteShare.grantReadAccess,
              includePricing: pendingQuoteShare.includePricing,
            }
          : null,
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
      setPendingQuoteShare(null);
      setMentionedIds([]);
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

  // File uploads
  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || !activeRoomId) return;
    const files = Array.from(fileList).slice(0, Math.max(0, 6 - pendingAttachments.length));
    if (files.length === 0) return;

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

  // Voice recording
  const toggleVoiceRecording = async () => {
    if (!activeRoomId) return;
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordingChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordingChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordingChunksRef.current, { type: mimeType });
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
    } catch {
      toast.error('Microphone permission is required for voice messages.');
    }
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
      setHighlightedMsgId(messageId);
      window.setTimeout(() => setHighlightedMsgId(null), 2000);
    }
  };

  const showRoomList = !isMobile || !channelId;
  const showChatPane = !isMobile || Boolean(channelId);
  const canSend =
    !sendMutation.isPending &&
    !isUploading &&
    (composerText.trim().length > 0 || pendingAttachments.length > 0 || Boolean(pendingQuoteShare));

  return (
    <div className="flex h-[calc(100dvh-6.25rem)] md:h-[calc(100dvh-6.75rem)] w-full max-w-7xl mx-auto overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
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
                onClick={() => setNewDmOpen(true)}
                className="h-8 w-8"
              >
                <MessageSquarePlus className="h-4 w-4" />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                title="Create Group Chat"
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
        <section className="flex flex-1 flex-col min-w-0 bg-background/40">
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
                    className="h-8 px-2.5 text-xs rounded-full"
                    title="Shared media, files, quotes & links"
                  >
                    <FileStack className="h-3.5 w-3.5 sm:mr-1.5" />
                    <span className="hidden sm:inline">Shared</span>
                  </Button>
                  <Button
                    size="icon-sm"
                    variant={inChatSearchOpen ? 'secondary' : 'outline'}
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
                    className="flex-1 bg-transparent text-xs text-foreground outline-none"
                    autoFocus
                  />
                  {inChatSearch && (
                    <button
                      type="button"
                      onClick={() => setInChatSearch('')}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3.5">
                {messagesQuery.isLoading ? (
                  <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Loading messages...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted-foreground">
                    {inChatSearch.trim()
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
                        }}
                        onEdit={(m) => {
                          setReplyTo(null);
                          setEditingMsg(m);
                          setComposerText(m.body);
                        }}
                        onDelete={(m) => deleteMutation.mutate(m.id)}
                        onTranslateQuick={(m, lang) => void handleTranslate(m, lang)}
                        onOpenTranslatePicker={(m) => {
                          setLangSearch('');
                          setTranslateTargetMsg(m);
                        }}
                        onJumpToMessage={jumpToMessage}
                        onPreviewAttachments={(items, idx) =>
                          setPreviewState({ open: true, items, index: idx })
                        }
                      />
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer Area */}
              <div className="relative border-t border-border bg-card p-2.5 sm:p-3 space-y-2">
                {/* @mention Autocomplete Popover */}
                {mentionCandidates.length > 0 && (
                  <div className="absolute bottom-full left-3 right-3 mb-1.5 max-w-xs rounded-xl border border-border bg-popover p-1 shadow-xl z-30">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Tag teammate
                    </div>
                    {mentionCandidates.map((m) => (
                      <button
                        key={m.userId}
                        type="button"
                        onClick={() => insertMention(m)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-accent cursor-pointer"
                      >
                        <span className="font-semibold text-foreground truncate">
                          {m.fullName || m.firstName}
                        </span>
                        <span className="text-[10px] text-muted-foreground truncate">{m.role}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Reply / Edit indicator */}
                {(replyTo || editingMsg) && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-1.5 text-xs">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-primary">
                        {editingMsg ? 'Editing message: ' : `Replying to ${replyTo?.senderFirstName}: `}
                      </span>
                      <span className="text-muted-foreground">
                        {(editingMsg?.body || replyTo?.body || '[Attachment]').slice(0, 100)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(null);
                        setEditingMsg(null);
                        if (editingMsg) setComposerText('');
                      }}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Pending Quote Share Chip */}
                {pendingQuoteShare && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Share2 className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="font-semibold text-foreground truncate">
                        {pendingQuoteShare.quoteName}
                      </span>
                      <span className="shrink-0 rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {pendingQuoteShare.mode === 'live_card'
                          ? pendingQuoteShare.grantReadAccess
                            ? 'Live Card + Read Access'
                            : 'Live Card'
                          : 'Static PDF Copy'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingQuoteShare(null)}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Pending File Cards */}
                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {pendingAttachments.map((att) => (
                      <SupportFileCard
                        key={att.id}
                        fileName={att.fileName}
                        mimeType={att.mimeType}
                        sizeBytes={att.sizeBytes}
                        thumbnailUrl={att.previewUrl}
                        variant="composer"
                        onRemove={() => {
                          if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
                          setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id));
                        }}
                      />
                    ))}
                  </div>
                )}

                {/* Input Row */}
                <div className="flex items-end gap-1.5 rounded-2xl border border-border bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring/40">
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
                    disabled={isUploading || Boolean(editingMsg)}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach image, PDF, CSV, Office doc, or audio"
                    className="h-8 w-8 rounded-xl shrink-0"
                  >
                    {isUploading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Paperclip className="h-4 w-4" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={Boolean(editingMsg)}
                    onClick={() => setShareQuoteOpen(true)}
                    title="Share quote card or PDF copy"
                    className="h-8 w-8 rounded-xl shrink-0"
                  >
                    <Share2 className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant={isRecording ? 'destructive' : 'ghost'}
                    disabled={isUploading || Boolean(editingMsg)}
                    onClick={() => void toggleVoiceRecording()}
                    title={isRecording ? 'Stop recording' : 'Record voice note'}
                    className="h-8 w-8 rounded-xl shrink-0"
                  >
                    {isRecording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
                  </Button>

                  <textarea
                    rows={1}
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (canSend) sendMutation.mutate();
                      }
                    }}
                    placeholder="Write a message... Type @ to mention a teammate"
                    className="flex-1 resize-none bg-transparent py-1.5 px-1 text-sm text-foreground placeholder:text-muted-foreground outline-none max-h-32"
                  />

                  <Button
                    type="button"
                    size="icon-sm"
                    disabled={!canSend}
                    onClick={() => sendMutation.mutate()}
                    className="h-8 w-8 rounded-xl shrink-0"
                    aria-label="Send message"
                  >
                    {sendMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </Button>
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
        currentUserId={user?.id || ''}
        onRoomReady={(rid) => navigate(`/chat/${rid}`)}
      />
      <NewGroupDialog
        open={newGroupOpen}
        onOpenChange={setNewGroupOpen}
        directory={directory}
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
            onSelectQuote={(payload) => setPendingQuoteShare(payload)}
          />
        </>
      )}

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
