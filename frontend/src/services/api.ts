import axios, { type AxiosResponse, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { toast } from 'sonner';
import { queryClient } from '@/lib/queryClient';

const rawBackendUrl = import.meta.env.VITE_BACKEND_URL;
const baseURL = rawBackendUrl ? `${rawBackendUrl.replace(/\/+$/, '')}/api` : '/api';

const API = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 15_000,
});

const REFRESH_TS_KEY = 'sd-auth-refreshed-at';
let refreshPromise: Promise<boolean> | null = null;
let lastRefreshedUser: Record<string, unknown> | null = null;
let lastNotifiedCatalogVersion: string | null = null;
let authRedirectDispatched = false;

export function consumeLastRefreshedUser(): Record<string, unknown> | null {
  const u = lastRefreshedUser;
  lastRefreshedUser = null;
  return u;
}

function readLastRefreshTs(): number {
  try {
    return Number(localStorage.getItem(REFRESH_TS_KEY) || 0);
  } catch {
    return 0;
  }
}

function writeLastRefreshTs(ts: number): void {
  try {
    localStorage.setItem(REFRESH_TS_KEY, String(ts));
  } catch {
    // Ignore storage unavailability in restricted contexts
  }
}

export function clearLastRefreshTs(): void {
  try {
    localStorage.removeItem(REFRESH_TS_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

async function runSingleRefresh(): Promise<boolean> {
  return axios
    .post(`${baseURL}/auth/refresh`, {}, { withCredentials: true, timeout: 10_000 })
    .then((res) => {
      lastRefreshedUser =
        res.data?.authenticated && res.data?.user && typeof res.data.user === 'object'
          ? (res.data.user as Record<string, unknown>)
          : null;
      return true;
    })
    .catch(() => {
      lastRefreshedUser = null;
      return false;
    });
}

export async function attemptRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    const requestedAt = Date.now();
    const runChecked = async (): Promise<boolean> => {
      // Skip a redundant refresh if another tab already refreshed while we waited on the lock
      if (readLastRefreshTs() >= requestedAt - 2_000) {
        return true;
      }
      const ok = await runSingleRefresh();
      if (ok) writeLastRefreshTs(Date.now());
      return ok;
    };
    const exec = async (): Promise<boolean> => {
      // Coordinate session refresh across multiple open tabs when Web Locks API is available
      if (typeof navigator !== 'undefined' && navigator.locks?.request) {
        return navigator.locks.request('sd-auth-refresh', runChecked);
      }
      return runChecked();
    };
    refreshPromise = exec().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

API.interceptors.response.use(
  (response: AxiosResponse) => {
    const serverCatalogVersion = response.headers?.['x-catalog-version'] as string | undefined;
    if (serverCatalogVersion) {
      const cached = queryClient.getQueryData<{ version?: string }>(['catalog', 'active']);
      if (cached?.version && cached.version !== serverCatalogVersion) {
        queryClient.invalidateQueries({ queryKey: ['catalog', 'active'] });
        if (
          lastNotifiedCatalogVersion !== serverCatalogVersion &&
          window.location.pathname.startsWith('/calculator')
        ) {
          lastNotifiedCatalogVersion = serverCatalogVersion;
          toast.info(`Catalog prices updated (${serverCatalogVersion}) — live totals refreshed.`);
        }
      }
    }
    return response;
  },
  async (error: AxiosError) => {
    const originalRequest = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    const url = originalRequest?.url || '';

    // Silently refresh HttpOnly session once on 401 for non-auth endpoints
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !url.includes('/auth/login') &&
      !url.includes('/auth/refresh') &&
      !url.includes('/auth/me')
    ) {
      originalRequest._retry = true;
      const refreshed = await attemptRefresh();
      if (refreshed) {
        return API(originalRequest);
      }
      if (!authRedirectDispatched && window.location.pathname !== '/login') {
        authRedirectDispatched = true;
        window.dispatchEvent(new CustomEvent('sd:auth-redirect'));
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  }
);

export function isAuthRedirectInProgress(): boolean {
  return authRedirectDispatched;
}

export default API;
