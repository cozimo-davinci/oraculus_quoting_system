import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeHubEvent } from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';

export const QUOTE_REVOKED_EVENT = 'oraculus:quote-access-revoked';

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Maintains a single WebSocket connection to the Cloudflare Durable Object `WorkspaceRealtimeHub`
 * per authenticated browser tab, plus visible-tab activity heartbeats for the 30-min email digest latch.
 * Automatically falls back to React Query polling whenever the socket is closed or unavailable.
 */
export function useRealtimeHub(): void {
  const { user, logout, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const tabIdRef = useRef<string | null>(null);
  const lastInteractionRef = useRef<number>(0);

  useEffect(() => {
    if (!user) return;
    if (!tabIdRef.current) {
      tabIdRef.current = createTabId();
    }
    lastInteractionRef.current = Date.now();

    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let attempt = 0;

    const markInteraction = () => {
      lastInteractionRef.current = Date.now();
    };

    const isTabActivelyUsed = () =>
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Date.now() - lastInteractionRef.current < 10 * 60_000;

    const sendHeartbeat = () => {
      if (!isTabActivelyUsed()) return;
      void API.post('/inbox/heartbeat').catch(() => {});
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'presence', active: true }));
        } catch {
          // ignore
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        markInteraction();
        sendHeartbeat();
      } else if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'presence', active: false }));
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('pointerdown', markInteraction, { passive: true });
    window.addEventListener('keydown', markInteraction, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Send an initial active heartbeat right away and every 60s while actively visible
    sendHeartbeat();
    heartbeatTimer = window.setInterval(sendHeartbeat, 60_000);

    const handleEvent = (ev: RealtimeHubEvent) => {
      switch (ev.type) {
        case 'chat_message':
        case 'chat_message_updated':
          void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
          if (ev.roomId) {
            void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', ev.roomId] });
            void queryClient.invalidateQueries({ queryKey: ['chat', 'media', ev.roomId] });
          }
          void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
          break;
        case 'chat_room_updated':
          void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
          if (ev.roomId) {
            void queryClient.invalidateQueries({ queryKey: ['chat', 'room', ev.roomId] });
          }
          void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
          break;
        case 'notification_new':
          void queryClient.invalidateQueries({ queryKey: ['inbox', 'personal'] });
          void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
          break;
        case 'activity_new':
          void queryClient.invalidateQueries({ queryKey: ['inbox', 'global'] });
          break;
        case 'support_updated':
          void queryClient.invalidateQueries({ queryKey: ['support'] });
          void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
          break;
        case 'quote_access_revoked':
          void queryClient.invalidateQueries({ queryKey: ['chat'] });
          void queryClient.invalidateQueries({ queryKey: ['quotes'] });
          if (ev.quoteId) {
            window.dispatchEvent(
              new CustomEvent(QUOTE_REVOKED_EVENT, { detail: { quoteId: ev.quoteId } })
            );
          }
          break;
        case 'session_policy_changed':
          void refreshUser();
          void queryClient.invalidateQueries({ queryKey: ['inbox', 'global'] });
          break;
        case 'force_disconnect':
          closed = true;
          void logout();
          break;
        default:
          break;
      }
    };

    const connect = async () => {
      if (closed) return;
      try {
        const { data } = await API.post<{ enabled?: boolean; ticket?: string | null }>('/realtime/ticket');
        if (closed || !data?.enabled || !data?.ticket) {
          return;
        }
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${proto}//${window.location.host}/api/realtime/ws?ticket=${encodeURIComponent(data.ticket)}&tabId=${encodeURIComponent(tabIdRef.current || '')}`;
        const socket = new WebSocket(wsUrl);
        ws = socket;

        socket.onopen = () => {
          attempt = 0;
          // Catch up any queries missed while disconnected
          void queryClient.invalidateQueries({ queryKey: ['nav', 'badges'] });
          void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
          if (pingTimer) window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              try {
                socket.send(JSON.stringify({ type: 'ping', active: isTabActivelyUsed() }));
              } catch {
                // ignore
              }
            }
          }, 45_000);
        };

        socket.onmessage = (msgEv) => {
          if (typeof msgEv.data !== 'string') return;
          try {
            const parsed = JSON.parse(msgEv.data) as RealtimeHubEvent;
            handleEvent(parsed);
          } catch {
            // ignore malformed frame
          }
        };

        socket.onclose = (closeEv) => {
          if (pingTimer) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (closeEv.code === 4001) {
            closed = true;
            void logout();
            return;
          }
          if (!closed) {
            attempt = Math.min(attempt + 1, 6);
            const delayMs = Math.min(30_000, 1500 * Math.pow(2, attempt - 1));
            reconnectTimer = window.setTimeout(() => {
              void connect();
            }, delayMs);
          }
        };

        socket.onerror = () => {
          try {
            socket.close();
          } catch {
            // ignore
          }
        };
      } catch {
        if (!closed) {
          attempt = Math.min(attempt + 1, 6);
          const delayMs = Math.min(30_000, 3000 * Math.pow(2, attempt - 1));
          reconnectTimer = window.setTimeout(() => {
            void connect();
          }, delayMs);
        }
      }
    };

    void connect();

    return () => {
      closed = true;
      window.removeEventListener('pointerdown', markInteraction);
      window.removeEventListener('keydown', markInteraction);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (ws) {
        try {
          ws.close(1000, 'Unmount');
        } catch {
          // ignore
        }
      }
    };
  }, [user, queryClient, logout, refreshUser]);
}
