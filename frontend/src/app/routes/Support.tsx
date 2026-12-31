import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCheck,
  Crown,
  Inbox,
  Loader2,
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

export default function Support() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isSysAdmin = user?.role === 'sysadmin';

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
    if (
      hasUnreadIncoming &&
      activeThreadId &&
      !markReadMutation.isPending &&
      document.visibilityState === 'visible'
    ) {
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

  const activeThreadMeta = threads.find((t) => t.threadUserId === activeThreadId) || null;
  const sysAdminHasNoThreads = isSysAdmin && !isLoading && threads.length === 0;

  return (
    <div className="w-full max-w-6xl mx-auto min-w-0 pb-6">
      <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden min-w-0">
        <div className="flex items-start sm:items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            {isSysAdmin ? (
              <Inbox className="h-5 w-5 text-primary shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <MessageSquare className="h-5 w-5 text-primary shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-foreground">
                {isSysAdmin ? 'Support Inbox (SysAdmin)' : 'Support Chat'}
              </h1>
              <p className="text-xs text-muted-foreground">
                {isSysAdmin
                  ? 'Review product-access requests, bug reports, and questions from your team.'
                  : 'Report pricing questions, bugs, or request access to additional product series.'}
              </p>
            </div>
          </div>
          {isFetching && !isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />}
        </div>

        {sysAdminHasNoThreads ? (
          <div className="flex flex-col items-center justify-center text-center px-6 py-16 text-muted-foreground space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-muted/70 border border-border flex items-center justify-center">
              <Inbox className="h-6 w-6 opacity-60" />
            </div>
            <p className="text-sm font-semibold text-foreground">No user requests yet</p>
            <p className="text-xs max-w-sm leading-relaxed">
              Messages sent by sales reps or admins from Support Chat will appear here so you can reply directly.
            </p>
          </div>
        ) : (
          <div className={cn('grid min-w-0', isSysAdmin ? 'grid-cols-1 md:grid-cols-[300px_1fr]' : 'grid-cols-1')}>
            {isSysAdmin && (
              <div
                className={cn(
                  'border-b md:border-b-0 md:border-r border-border bg-muted/20 overflow-y-auto h-[calc(100dvh-13rem)] min-h-[420px] max-h-[680px] min-w-0',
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

            <div
              className={cn(
                'flex flex-col h-[calc(100dvh-13rem)] min-h-[420px] max-h-[680px] min-w-0',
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
                      Need access to another product series, spotted a pricing question, or want to suggest a feature? Send a note below.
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
