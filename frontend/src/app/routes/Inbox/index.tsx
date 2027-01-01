import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  AtSign,
  Bell,
  Check,
  CheckCheck,
  Database,
  FileText,
  Globe,
  Inbox as InboxIcon,
  Loader2,
  MessageSquare,
  RefreshCw,
  Settings,
  Share2,
  Shield,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import { useNavigationBadges } from '@/hooks/useNavigationBadges';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PersonalNotification {
  id: string;
  category: string;
  title: string;
  body: string;
  actorName: string | null;
  deepLink: string | null;
  eventCount: number;
  readAt: string | null;
  updatedAt: string;
}

interface GlobalActivityEvent {
  id: string;
  audience: string;
  seriesKey: string | null;
  category: string;
  actorName: string | null;
  title: string;
  body: string;
  deepLink: string | null;
  isNew: boolean;
  createdAt: string;
}

function getCategoryIcon(category: string) {
  switch (category) {
    case 'mention':
      return <AtSign className="h-4 w-4 text-primary" />;
    case 'dm':
    case 'support':
      return <MessageSquare className="h-4 w-4 text-primary" />;
    case 'quote_assigned':
      return <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    case 'quote_shared':
      return <Share2 className="h-4 w-4 text-primary" />;
    case 'quote_pdf':
    case 'quote_updated':
    case 'quote_created':
      return <FileText className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'vault_updated':
      return <Database className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />;
    case 'account_access':
    case 'user_updated':
    case 'user_disabled':
    case 'user_created':
      return <Shield className="h-4 w-4 text-rose-600 dark:text-rose-400" />;
    default:
      return <Bell className="h-4 w-4 text-muted-foreground" />;
  }
}

function formatWhen(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function InboxPage() {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { inboxUnread } = useNavigationBadges();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const lastSeenSyncedAtRef = useRef<number>(0);

  const activeTab = tab === 'global' ? 'global' : tab === 'personal' ? 'personal' : null;

  const personalQuery = useQuery<{ items: PersonalNotification[]; unreadCount: number }>({
    queryKey: ['inbox', 'personal', { unreadOnly }],
    queryFn: async () => {
      const { data } = await API.get('/inbox/personal', {
        params: { unreadOnly: unreadOnly ? 'true' : undefined, limit: 50 },
      });
      return data;
    },
    enabled: activeTab === 'personal',
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const globalQuery = useQuery<{
    items: GlobalActivityEvent[];
    scopeLabel: string;
    globalLastSeenAt: string | null;
  }>({
    queryKey: ['inbox', 'global'],
    queryFn: async () => {
      const { data } = await API.get('/inbox/global', { params: { limit: 50 } });
      return data;
    },
    enabled: activeTab === 'global',
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  // Update global watermark strictly when fresh Global Activity data finishes loading
  useEffect(() => {
    if (
      activeTab === 'global' &&
      globalQuery.isSuccess &&
      !globalQuery.isFetching &&
      globalQuery.dataUpdatedAt > lastSeenSyncedAtRef.current
    ) {
      lastSeenSyncedAtRef.current = globalQuery.dataUpdatedAt;
      void API.post('/inbox/global/seen').catch(() => {});
    }
  }, [activeTab, globalQuery.isSuccess, globalQuery.isFetching, globalQuery.dataUpdatedAt]);

  const markReadMutation = useMutation({
    mutationFn: async (id: string) => {
      await API.post(`/inbox/personal/${id}/read`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async (id: string) => {
      await API.post(`/inbox/personal/${id}/archive`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
    },
    onError: () => toast.error('Failed to archive notification'),
  });

  const markAllMutation = useMutation({
    mutationFn: async () => {
      await API.post('/inbox/personal/read-all');
    },
    onSuccess: () => {
      toast.success('All personal notifications marked as read');
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
    },
  });

  if (!activeTab) {
    return <Navigate to="/inbox/personal" replace />;
  }

  const personalItems = personalQuery.data?.items ?? [];
  const personalUnread =
    activeTab === 'personal' && personalQuery.data
      ? personalQuery.data.unreadCount
      : inboxUnread;
  const globalItems = globalQuery.data?.items ?? [];

  return (
    <div className="w-full max-w-4xl mx-auto min-w-0 space-y-4 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-xs">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <InboxIcon className="h-6 w-6 text-primary" />
            Inbox
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Track @mentions, quote handoffs, read-only shares, and workspace updates.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate('/profile/notifications')}
            className="h-9"
          >
            <Settings className="h-4 w-4 mr-1.5" />
            Rules
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => {
              if (activeTab === 'personal') void personalQuery.refetch();
              else void globalQuery.refetch();
            }}
            aria-label="Refresh inbox"
          >
            <RefreshCw
              className={cn(
                'h-4 w-4',
                (personalQuery.isFetching || globalQuery.isFetching) && 'animate-spin'
              )}
            />
          </Button>
        </div>
      </div>

      {/* Tab Switcher + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div role="tablist" aria-label="Inbox sections" className="inline-flex items-center rounded-xl border border-border bg-muted/50 p-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'personal'}
            onClick={() => navigate('/inbox/personal')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer',
              activeTab === 'personal'
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Bell className="h-3.5 w-3.5" />
            Personal
            {personalUnread > 0 && (
              <span className="rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                {personalUnread}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'global'}
            onClick={() => navigate('/inbox/global')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer',
              activeTab === 'global'
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Globe className="h-3.5 w-3.5" />
            Global Activity
          </button>
        </div>

        {activeTab === 'personal' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly((prev) => !prev)}
              className={cn(
                'h-8 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer',
                unreadOnly
                  ? 'border-primary/50 bg-primary/15 text-primary'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              Unread only
            </button>
            {personalUnread > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={markAllMutation.isPending}
                onClick={() => markAllMutation.mutate()}
                className="h-8 text-xs"
              >
                <CheckCheck className="h-3.5 w-3.5 mr-1.5" />
                Mark all read
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Personal Tab Content */}
      {activeTab === 'personal' ? (
        <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
          {personalQuery.isLoading ? (
            <div className="flex items-center justify-center py-14 text-sm text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              Loading personal notifications...
            </div>
          ) : personalQuery.isError ? (
            <div className="py-14 px-6 text-center space-y-3">
              <div className="text-sm font-semibold text-destructive">
                Could not load personal notifications
              </div>
              <Button size="sm" variant="outline" onClick={() => void personalQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
              </Button>
            </div>
          ) : personalItems.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <Bell className="h-8 w-8 mx-auto text-muted-foreground/40 mb-2" />
              <div className="text-sm font-semibold text-foreground">
                {unreadOnly ? 'No unread notifications' : 'Your Personal Inbox is clear'}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Mentions, quote assignments, read-only shares, and permission updates will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {personalItems.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-accent/40',
                    !item.readAt && 'bg-primary/[0.04]'
                  )}
                >
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted border border-border/60">
                    {getCategoryIcon(item.category)}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!item.readAt) markReadMutation.mutate(item.id);
                      if (item.deepLink) navigate(item.deepLink);
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      {!item.readAt && <span className="h-2 w-2 rounded-full bg-primary shrink-0" />}
                      <span className="text-sm font-semibold text-foreground">{item.title}</span>
                      {item.eventCount > 1 && (
                        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          {item.eventCount} updates
                        </span>
                      )}
                    </div>
                    {item.body && (
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{item.body}</p>
                    )}
                    <div className="text-[11px] text-muted-foreground mt-1 tabular-nums">
                      {formatWhen(item.updatedAt)}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {!item.readAt && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title="Mark read"
                        aria-label="Mark notification as read"
                        onClick={() => markReadMutation.mutate(item.id)}
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      >
                        <Check className="h-4 w-4" />
                      </Button>
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      title="Archive"
                      aria-label="Archive notification"
                      onClick={() => archiveMutation.mutate(item.id)}
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    >
                      <Archive className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Global Tab Content */
        <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
          <div className="border-b border-border bg-muted/30 px-4 py-2.5 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              {globalQuery.data?.scopeLabel || 'Global Activity'}
            </span>
            <span className="text-[11px] text-muted-foreground">
              Live-filtered by your role &amp; product series
            </span>
          </div>
          {globalQuery.isLoading ? (
            <div className="flex items-center justify-center py-14 text-sm text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              Loading global activity...
            </div>
          ) : globalQuery.isError ? (
            <div className="py-14 px-6 text-center space-y-3">
              <div className="text-sm font-semibold text-destructive">
                Could not load global activity
              </div>
              <Button size="sm" variant="outline" onClick={() => void globalQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
              </Button>
            </div>
          ) : globalItems.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <Globe className="h-8 w-8 mx-auto text-muted-foreground/40 mb-2" />
              <div className="text-sm font-semibold text-foreground">No global activity yet</div>
              <p className="text-xs text-muted-foreground mt-1">
                Catalog updates, documentation changes, and workspace events will show here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {globalItems.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    if (ev.deepLink) navigate(ev.deepLink);
                  }}
                  className={cn(
                    'flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-accent/40 cursor-pointer',
                    ev.isNew && 'bg-primary/[0.03]'
                  )}
                >
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted border border-border/60">
                    {getCategoryIcon(ev.category)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-foreground">{ev.title}</span>
                      {ev.seriesKey && (
                        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">
                          {ev.seriesKey}
                        </span>
                      )}
                      {ev.audience === 'admin' && (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                          Admin Feed
                        </span>
                      )}
                    </div>
                    {ev.body && (
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{ev.body}</p>
                    )}
                    <div className="text-[11px] text-muted-foreground mt-1 tabular-nums">
                      {ev.actorName ? `${ev.actorName} · ` : ''}
                      {formatWhen(ev.createdAt)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
