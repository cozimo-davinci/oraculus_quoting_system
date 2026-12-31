import { lazy, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'sliding_doors:chunk_reload_at';
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  /unable to preload css/i,
  /chunkloaderror/i,
];

function extractErrorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  if (error && typeof error === 'object') {
    const record = error as { name?: unknown; message?: unknown };
    const name = typeof record.name === 'string' ? record.name : '';
    const message = typeof record.message === 'string' ? record.message : '';
    return `${name}: ${message}`;
  }
  return '';
}

/**
 * Returns true when an error indicates a stale or failed dynamic ES module / chunk load
 * (typically caused by an open browser tab referencing asset hashes from a previous deploy).
 */
export function isChunkLoadError(error: unknown): boolean {
  const text = extractErrorText(error);
  if (!text) return false;
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

export interface ReloadGuardOptions {
  now?: () => number;
  reload?: () => void;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  cooldownMs?: number;
}

/**
 * Reloads the page at most once per cooldown window to fetch the latest index.html and chunk hashes.
 * Returns true if a reload was triggered, false if skipped to prevent a reload loop.
 */
export function reloadOnceForChunkError(options: ReloadGuardOptions = {}): boolean {
  const now = options.now ?? (() => Date.now());
  const reload =
    options.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    });
  const cooldownMs = options.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS;

  let storage: Pick<Storage, 'getItem' | 'setItem'> | null = null;
  if ('storage' in options) {
    storage = options.storage ?? null;
  } else if (typeof window !== 'undefined') {
    try {
      storage = window.sessionStorage;
    } catch {
      storage = null;
    }
  }

  const currentTs = now();

  if (storage) {
    try {
      const rawLast = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      if (rawLast) {
        const lastTs = Number(rawLast);
        if (Number.isFinite(lastTs) && currentTs - lastTs < cooldownMs) {
          return false;
        }
      }
      storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(currentTs));
    } catch {
      // Storage unavailable (e.g., restricted privacy mode); avoid unbounded reload loops.
      return false;
    }
  } else {
    return false;
  }

  reload();
  return true;
}

type LazyComponent =
  Parameters<typeof lazy>[0] extends () => Promise<{ default: infer C }> ? C : never;

/**
 * Drop-in replacement for React.lazy() that transparently reloads once when a deployment
 * invalidates an older JS chunk hash, falling back to the nearest ErrorBoundary if retry fails.
 */
export function lazyWithRetry<T extends LazyComponent>(
  importer: () => Promise<{ default: T }>,
  options?: ReloadGuardOptions
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (error) {
      if (isChunkLoadError(error) && reloadOnceForChunkError(options)) {
        // Keep Suspense fallback mounted while the browser navigates to the fresh build.
        return new Promise<never>(() => {});
      }
      throw error;
    }
  });
}

/**
 * Listens for Vite's `vite:preloadError` event (fired when modulepreload/dynamic imports fail)
 * and performs a single cooldown-guarded reload to recover from stale deployments.
 */
export function registerVitePreloadErrorHandler(
  target: Pick<Window, 'addEventListener'> = window,
  options?: ReloadGuardOptions
): void {
  target.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForChunkError(options)) {
      event.preventDefault();
    }
  });
}
