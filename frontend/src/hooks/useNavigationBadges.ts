import { useQuery } from '@tanstack/react-query';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';

export interface NavigationBadges {
  inboxUnread: number;
  chatUnread: number;
  supportUnread: number;
}

/**
 * Single consolidated badge query for AppSidebar and Top Header Inbox bell.
 * Refreshed instantaneously via `useRealtimeHub` WebSocket push events with a 30s fallback poll.
 */
export function useNavigationBadges(): NavigationBadges {
  const { user } = useAuth();
  const { data } = useQuery<NavigationBadges>({
    queryKey: ['nav', 'badges'],
    queryFn: async () => {
      const { data: res } = await API.get('/inbox/badges');
      return {
        inboxUnread: Number(res?.inboxUnread || 0),
        chatUnread: Number(res?.chatUnread || 0),
        supportUnread: Number(res?.supportUnread || 0),
      };
    },
    enabled: Boolean(user),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 8_000,
  });

  return data ?? { inboxUnread: 0, chatUnread: 0, supportUnread: 0 };
}
