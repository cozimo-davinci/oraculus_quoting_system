import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  normalizeAllowedSeries,
  normalizeUserRole,
  type ActiveDoorSeries,
  type UserRole,
} from '@sliding-doors/shared';
import API, { attemptRefresh, clearLastRefreshTs, consumeLastRefreshedUser } from '@/services/api';
import { queryClient } from '@/lib/queryClient';
import { clearPreferredLanguageCache, setPreferredLanguageCache } from '@/constants/languages';
import { clearAllPdfOptionSelections, clearCopiedLineItem } from '@/lib/lineItemClipboard';
import { clearAllDraftBuffers } from '@/lib/draftCrashBuffer';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string | null;
  preferredLanguage: string | null;
  role: UserRole;
  allowedSeries: ActiveDoorSeries[];
}

function parseAuthUser(raw: Record<string, unknown> | null | undefined): AuthUser | null {
  if (!raw || !raw.id) return null;
  const role = normalizeUserRole(raw.role);
  const allowedSeries = role === 'sysadmin' ? ['Capri', 'Amalfi'] as ActiveDoorSeries[] : normalizeAllowedSeries(raw.allowedSeries);
  const fullName = typeof raw.fullName === 'string' && raw.fullName.trim().length > 0 ? raw.fullName.trim() : null;
  const preferredLanguage =
    typeof raw.preferredLanguage === 'string' && raw.preferredLanguage.trim().length > 0
      ? raw.preferredLanguage.trim()
      : null;
  if (preferredLanguage) {
    setPreferredLanguageCache(preferredLanguage);
  }
  return {
    id: String(raw.id),
    email: String(raw.email || ''),
    fullName,
    preferredLanguage,
    role,
    allowedSeries,
  };
}

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthRedirecting: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthRedirecting, setIsAuthRedirecting] = useState(false);

  const refreshUser = useCallback(async () => {
    const fetchMe = async () => {
      const { data } = await API.get('/auth/me');
      return data?.authenticated ? parseAuthUser(data.user) : null;
    };
    try {
      const parsed = await fetchMe();
      if (parsed) {
        setUser(parsed);
        setIsAuthRedirecting(false);
        return;
      }
      setIsAuthRedirecting(true);
      setUser(null);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        // Coalesce expired-cookie boot refresh through the cross-tab Web Locks mutex
        const refreshed = await attemptRefresh();
        if (refreshed) {
          // Reuse user returned directly by POST /api/auth/refresh (avoids a 3rd sequential /auth/me round-trip)
          const refreshedUser = parseAuthUser(consumeLastRefreshedUser());
          if (refreshedUser) {
            setUser(refreshedUser);
            setIsAuthRedirecting(false);
            return;
          }
          try {
            const parsed = await fetchMe();
            if (parsed) {
              setUser(parsed);
              setIsAuthRedirecting(false);
              return;
            }
          } catch {
            // Fall through to signed-out state
          }
        }
      }
      setIsAuthRedirecting(true);
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const onAuthRedirect = () => {
      clearCopiedLineItem();
      clearAllDraftBuffers();
      clearAllPdfOptionSelections();
      clearPreferredLanguageCache();
      queryClient.clear();
      setIsAuthRedirecting(true);
      setUser(null);
    };
    window.addEventListener('sd:auth-redirect', onAuthRedirect);
    refreshUser();
    return () => window.removeEventListener('sd:auth-redirect', onAuthRedirect);
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const { data } = await API.post('/auth/login', { email, password });
    const loggedInUser = parseAuthUser(data?.user);
    if (!loggedInUser) {
      throw new Error('Login failed: no user returned');
    }
    setIsAuthRedirecting(false);
    setUser(loggedInUser);
    return loggedInUser;
  }, []);

  const logout = useCallback(async () => {
    setIsAuthRedirecting(true);
    try {
      await API.post('/auth/logout');
    } catch {
      // Clear local state regardless of network failure
    }
    clearLastRefreshTs();
    clearCopiedLineItem();
    clearAllDraftBuffers();
    clearAllPdfOptionSelections();
    clearPreferredLanguageCache();
    localStorage.removeItem('cctools-calc-session-id');
    queryClient.clear();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, isLoading, isAuthRedirecting, login, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
