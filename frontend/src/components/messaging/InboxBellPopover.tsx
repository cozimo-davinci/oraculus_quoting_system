import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, ExternalLink, Inbox, Loader2, RefreshCw, Settings } from 'lucide-react';
import { Popover } from 'radix-ui';
import API from '@/services/api';
import { useNavigationBadges } from '@/hooks/useNavigationBadges';
import { Button } from '@/components/ui/button';
import { prefetchRoute } from '@/lib/routePrefetch';

interface InboxNotificationItem {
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

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function InboxBellPopover() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { inboxUnread } = useNavigationBadges();
  const [open, setOpen] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery<{ items: InboxNotificationItem[]; unreadCount: number }>({
    queryKey: ['inbox', 'personal', 'preview'],
    queryFn: async () => {
      const { data: res } = await API.get('/inbox/personal?limit=8');
      return res;
    },
    enabled: open,
    staleTime: 10_000,
  });

  const markReadMutation = useMutation({
    mutationFn: async (id: string) => {
      await API.post(`/inbox/personal/${id}/read`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: async () => {
      await API.post('/inbox/personal/read-all');
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
    },
  });

  const items = data?.items ?? [];
  const hasUnread = inboxUnread > 0 || items.some((i) => !i.readAt);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          onMouseEnter={() => prefetchRoute('/inbox/personal')}
          aria-label={inboxUnread > 0 ? `Inbox, ${inboxUnread} unread notifications` : 'Inbox'}
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border/70 bg-background/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          <Bell className="h-4 w-4" />
          {inboxUnread > 0 && (
            <span className="absolute -right-1 -top-1 flex min-w-4 h-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white tabular-nums ring-2 ring-background">
              {inboxUnread > 99 ? '99+' : inboxUnread}
            </span>
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl outline-none animate-in fade-in-0 zoom-in-95"
        >
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <Inbox className="h-4 w-4 text-primary" />
              <span className="text-sm font-semibold">Inbox</span>
              {inboxUnread > 0 && (
                <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary tabular-nums">
                  {inboxUnread} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {hasUnread && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={markAllMutation.isPending}
                  onClick={() => markAllMutation.mutate()}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <CheckCheck className="h-3.5 w-3.5 mr-1" />
                  Read all
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                title="Notification Settings"
                aria-label="Notification settings"
                onClick={() => {
                  setOpen(false);
                  navigate('/profile/notifications');
                }}
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
              >
                <Settings className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border/60">
            {isLoading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Loading notifications...
              </div>
            ) : isError ? (
              <div className="py-8 px-4 text-center space-y-2">
                <p className="text-xs text-destructive">Failed to load notifications.</p>
                <Button size="xs" variant="outline" onClick={() => void refetch()}>
                  <RefreshCw className="h-3 w-3 mr-1" /> Retry
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-muted-foreground">
                You are all caught up.
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (!item.readAt) markReadMutation.mutate(item.id);
                    setOpen(false);
                    if (item.deepLink) navigate(item.deepLink);
                    else navigate('/inbox/personal');
                  }}
                  className={`flex w-full flex-col gap-0.5 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/60 cursor-pointer ${
                    !item.readAt ? 'bg-primary/[0.04]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground line-clamp-1">
                      {!item.readAt && (
                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary mr-1.5 align-middle" />
                      )}
                      {item.title}
                      {item.eventCount > 1 && (
                        <span className="ml-1 text-[10px] font-medium text-muted-foreground">
                          (×{item.eventCount})
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                  </div>
                  {item.body && (
                    <span className="text-xs text-muted-foreground line-clamp-2">{item.body}</span>
                  )}
                </button>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t border-border bg-muted/30 px-3 py-2 rounded-b-2xl">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/inbox/personal');
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
            >
              Open Full Inbox <ExternalLink className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/inbox/global');
              }}
              className="text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Global Activity
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
