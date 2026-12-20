import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCheck,
  Crown,
  Inbox,
  Layers,
  Loader2,
  Mail,
  MessageSquare,
  Send,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type { UserRole } from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface SupportMessage {
  id: string;
  thread_user_id: string;
  sender_id: string;
  sender_role: UserRole;
  body: string;
  read_at: string | null;
  created_at: string;
}

interface SupportThreadSummary {
  threadUserId: string;
  email: string;
  role: UserRole;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderRole: UserRole;
  unreadCount: number;
  messageCount: number;
}

interface SupportMessagesResponse {
  threadUserId: string | null;
  threads?: SupportThreadSummary[];
  messages: SupportMessage[];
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

export default function Profile() {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const isSysAdmin = user?.role === 'sysadmin';

  const [fullNameInput, setFullNameInput] = useState(user?.fullName || '');
  const [isSavingName, setIsSavingName] = useState(false);

  useEffect(() => {
    setFullNameInput(user?.fullName || '');
  }, [user?.fullName]);

  const handleSaveFullName = async () => {
    if (isSavingName) return;
    setIsSavingName(true);
    try {
      await API.patch('/auth/me', { fullName: fullNameInput.trim() || null });
      await refreshUser();
      toast.success('Full name updated.');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to update full name.');
    } finally {
      setIsSavingName(false);
    }
  };

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [draftBody, setDraftBody] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const { data, isLoading, isFetching } = useQuery<SupportMessagesResponse>({
    queryKey: ['support', 'messages', isSysAdmin ? selectedThreadId : 'own'],
    queryFn: async () => {
      const params = isSysAdmin && selectedThreadId ? { threadUserId: selectedThreadId } : undefined;
      const { data: res } = await API.get('/support/messages', { params });
      return res as SupportMessagesResponse;
    },
    enabled: Boolean(user),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  // Derive activeThreadId without mutating selectedThreadId on initial load (prevents duplicate mount fetch)
  const activeThreadId = isSysAdmin ? selectedThreadId || data?.threadUserId || null : user?.id || null;
  const threads = data?.threads || [];
  const messages = data?.messages || [];

  const markReadMutation = useMutation({
    mutationFn: async (threadUserId: string) => {
      await API.post('/support/messages/read', { threadUserId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['support', 'unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
    },
  });

  const hasUnreadIncoming = Boolean(
    user && activeThreadId && messages.some((m) => m.sender_id !== user.id && !m.read_at)
  );

  useEffect(() => {
    if (hasUnreadIncoming && activeThreadId && !markReadMutation.isPending) {
      markReadMutation.mutate(activeThreadId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasUnreadIncoming, activeThreadId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeThreadId]);

  const sendMutation = useMutation({
    mutationFn: async (payload: { body: string; threadUserId?: string }) => {
      const { data: res } = await API.post('/support/messages', payload);
      return res;
    },
    onSuccess: () => {
      setDraftBody('');
      queryClient.invalidateQueries({ queryKey: ['support', 'messages'] });
      queryClient.invalidateQueries({ queryKey: ['support', 'unread-count'] });
    },
    onError: (err: unknown) => {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr.response?.data?.error || 'Failed to send message.');
    },
  });

  const handleSend = () => {
    const trimmed = draftBody.trim();
    if (!trimmed || sendMutation.isPending) return;
    if (isSysAdmin && !activeThreadId) {
      toast.error('Select a user thread to reply.');
      return;
    }
    sendMutation.mutate({
      body: trimmed,
      ...(isSysAdmin && activeThreadId ? { threadUserId: activeThreadId } : {}),
    });
  };

  if (!user) return null;

  const displaySource = user.fullName || user.email.split('@')[0] || 'U';
  const initials = displaySource
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('')
    .slice(0, 2) || 'U';
  const activeThreadMeta = threads.find((t) => t.threadUserId === activeThreadId) || null;
  const sysAdminHasNoThreads = isSysAdmin && !isLoading && threads.length === 0;
  const nameChanged = fullNameInput.trim() !== (user.fullName || '').trim();

  return (
    <div className="w-full max-w-6xl mx-auto min-w-0 space-y-5 sm:space-y-6 pb-8">
      {/* Account Overview Card */}
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-6 shadow-xs overflow-hidden space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 min-w-0">
          <div className="flex items-start sm:items-center gap-3 sm:gap-4 min-w-0 flex-1">
            <div className="flex h-11 w-11 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-primary text-base sm:text-lg font-bold text-primary-foreground shadow-sm">
              {initials}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h1 className="text-base sm:text-xl font-bold tracking-tight text-foreground break-all sm:truncate max-w-full">
                  {user.fullName || user.email}
                </h1>
                <RoleBadge role={user.role} />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {user.fullName && (
                  <span className="inline-flex items-center gap-1 break-all">
                    <Mail className="h-3.5 w-3.5 shrink-0" /> {user.email}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  Account ID: <code className="font-mono">{user.id.slice(0, 8)}...</code>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/60">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Layers className="h-3.5 w-3.5 text-primary" /> Assigned Product Series
            </span>
            <div className="flex flex-wrap gap-1.5">
              {user.allowedSeries.map((series) => (
                <Badge
                  key={series}
                  variant="outline"
                  className="border-primary/30 bg-primary/10 text-primary font-semibold"
                >
                  {series === 'Capri' ? 'Capri 3.0' : 'Amalfi 1.0'}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {/* Editable Full Name (used on PDFs and reassignment picker) */}
        <div className="pt-3 border-t border-border/70 flex flex-col sm:flex-row sm:items-end gap-2.5">
          <div className="space-y-1 flex-1 max-w-sm">
            <label htmlFor="profile-full-name" className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Full Name (Shown on PDFs &amp; Quotes)
            </label>
            <Input
              id="profile-full-name"
              value={fullNameInput}
              onChange={(e) => setFullNameInput(e.target.value)}
              maxLength={120}
              placeholder="e.g. Jane Doe"
              className="h-9 bg-background text-sm"
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={isSavingName || !nameChanged}
            onClick={() => void handleSaveFullName()}
            className="h-9 px-4 w-fit font-semibold"
          >
            {isSavingName ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
            Save Name
          </Button>
          {!user.fullName && (
            <span className="text-xs text-amber-700 dark:text-amber-300">
              Add your full name to enable &ldquo;Include sales rep name&rdquo; on exported PDFs.
            </span>
          )}
        </div>
      </div>

      {/* Internal Support Section */}
      <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden min-w-0">
        <div className="flex items-start sm:items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            {isSysAdmin ? (
              <Inbox className="h-5 w-5 text-primary shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <MessageSquare className="h-5 w-5 text-primary shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-foreground">
                {isSysAdmin ? 'All User Requests (SysAdmin Inbox)' : 'Support & Requests to SysAdmin'}
              </h2>
              <p className="text-xs text-muted-foreground">
                {isSysAdmin
                  ? 'Review product-access requests, bug reports, and questions from your team.'
                  : 'Report pricing questions, bugs, or request access to additional door series.'}
              </p>
            </div>
          </div>
          {isFetching && !isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />}
        </div>

        {/* Single clean empty state for SysAdmin when there are zero threads yet */}
        {sysAdminHasNoThreads ? (
          <div className="flex flex-col items-center justify-center text-center px-6 py-16 text-muted-foreground space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-muted/70 border border-border flex items-center justify-center">
              <Inbox className="h-6 w-6 opacity-60" />
            </div>
            <p className="text-sm font-semibold text-foreground">No user requests yet</p>
            <p className="text-xs max-w-sm leading-relaxed">
              Messages sent by sales reps or admins from their Profile page will appear here so you can reply directly.
            </p>
          </div>
        ) : (
          <div className={cn('grid min-w-0', isSysAdmin ? 'grid-cols-1 md:grid-cols-[290px_1fr]' : 'grid-cols-1')}>
            {/* SysAdmin Left Inbox Thread List (hidden on mobile while viewing a thread) */}
            {isSysAdmin && (
              <div
                className={cn(
                  'border-b md:border-b-0 md:border-r border-border bg-muted/20 overflow-y-auto max-h-[540px] min-w-0',
                  mobileShowChat ? 'hidden md:block' : 'block'
                )}
              >
                {isLoading ? (
                  <div className="flex h-40 items-center justify-center">
                    <Loader2 className="h-5 w-5 animate-spin text-primary" />
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {threads.map((thread) => {
                      const selected = thread.threadUserId === activeThreadId;
                      return (
                        <button
                          key={thread.threadUserId}
                          type="button"
                          onClick={() => {
                            setSelectedThreadId(thread.threadUserId);
                            setMobileShowChat(true);
                          }}
                          className={cn(
                            'w-full px-4 py-3.5 text-left transition-colors cursor-pointer hover:bg-accent/60',
                            selected && 'bg-primary/10 border-l-2 border-l-primary'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span className="truncate text-xs font-semibold text-foreground">{thread.email}</span>
                            {thread.unreadCount > 0 && (
                              <span className="shrink-0 rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {thread.unreadCount}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                            <span className="capitalize">{thread.role}</span>
                            <span>{new Date(thread.lastMessageAt).toLocaleDateString()}</span>
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground break-words">
                            {thread.lastMessage}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Conversation Pane (on mobile for SysAdmin, shown when a thread is opened) */}
            <div
              className={cn(
                'flex flex-col h-[62dvh] min-h-[380px] max-h-[580px] md:h-[540px] min-w-0',
                isSysAdmin && !mobileShowChat ? 'hidden md:flex' : 'flex'
              )}
            >
              {isSysAdmin && activeThreadMeta && (
                <div className="flex items-center justify-between border-b border-border px-3 sm:px-5 py-3 bg-card gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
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
                    <span className="font-semibold text-xs sm:text-sm text-foreground truncate">
                      {activeThreadMeta.email}
                    </span>
                    <RoleBadge role={activeThreadMeta.role} />
                  </div>
                  <span className="text-[11px] text-muted-foreground shrink-0 hidden sm:inline">
                    {activeThreadMeta.messageCount} message{activeThreadMeta.messageCount === 1 ? '' : 's'}
                  </span>
                </div>
              )}

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3 bg-background/50 custom-scrollbar">
                {isLoading ? (
                  <div className="flex h-full items-center justify-center">
                    <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground space-y-2 px-4">
                    <MessageSquare className="h-8 w-8 opacity-40" />
                    <p className="text-sm font-medium text-foreground">Start a conversation with SysAdmin</p>
                    <p className="text-xs max-w-sm">
                      Need access to another door series, spotted a pricing question, or want to suggest a feature? Send a note below.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.sender_id === user.id;
                    return (
                      <div key={msg.id} className={cn('flex flex-col', isMine ? 'items-end' : 'items-start')}>
                        <div
                          className={cn(
                            'max-w-[88%] sm:max-w-[80%] rounded-2xl px-3.5 sm:px-4 py-2.5 text-sm leading-relaxed shadow-xs whitespace-pre-wrap break-words',
                            isMine
                              ? 'bg-user-bubble text-user-bubble-foreground rounded-br-sm'
                              : 'bg-card border border-border text-foreground rounded-bl-sm'
                          )}
                        >
                          {!isMine && (
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                              {msg.sender_role === 'sysadmin' ? 'SysAdmin' : msg.sender_role}
                            </div>
                          )}
                          {msg.body}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                          <span>
                            {new Date(msg.created_at).toLocaleString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            })}
                          </span>
                          {isMine && msg.read_at && (
                            <span className="inline-flex items-center gap-0.5 text-primary" title="Read">
                              <CheckCheck className="h-3 w-3" /> Read
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="border-t border-border bg-card p-3 sm:p-4">
                <div className="flex items-end gap-2">
                  <Textarea
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    disabled={sendMutation.isPending || (isSysAdmin && !activeThreadId)}
                    placeholder={
                      isSysAdmin
                        ? activeThreadId
                          ? 'Reply to this user...'
                          : 'Select a user thread to reply'
                        : 'Write a message to SysAdmin...'
                    }
                    rows={2}
                    maxLength={4000}
                    className="min-h-[52px] max-h-36 resize-none bg-background border-input text-base sm:text-sm"
                  />
                  <Button
                    type="button"
                    onClick={handleSend}
                    disabled={!draftBody.trim() || sendMutation.isPending || (isSysAdmin && !activeThreadId)}
                    className="h-11 px-3 sm:px-4 shrink-0"
                    aria-label="Send support message"
                  >
                    {sendMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <Send className="h-4 w-4 sm:mr-1.5" />
                        <span className="hidden sm:inline">Send</span>
                      </>
                    )}
                  </Button>
                </div>
                <div className="mt-1.5 flex justify-end text-[10px] text-muted-foreground">
                  {draftBody.length} / 4000
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
