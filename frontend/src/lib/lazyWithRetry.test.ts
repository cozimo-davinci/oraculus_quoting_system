import { describe, it, expect, vi } from 'vitest';
import {
  CHUNK_RELOAD_STORAGE_KEY,
  isChunkLoadError,
  reloadOnceForChunkError,
  registerVitePreloadErrorHandler,
} from './lazyWithRetry';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    store,
  };
}

describe('isChunkLoadError', () => {
  it('detects Chrome/Edge dynamic import failures', () => {
    const err = new TypeError(
      'Failed to fetch dynamically imported module: https://example.workers.dev/assets/Calculator-xS913yMd.js'
    );
    expect(isChunkLoadError(err)).toBe(true);
  });

  it('detects Safari and Firefox dynamic import failures', () => {
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
  });

  it('detects Vite preload CSS errors and ChunkLoadError', () => {
    const chunkErr = new Error('Loading chunk 42 failed');
    chunkErr.name = 'ChunkLoadError';
    expect(isChunkLoadError(chunkErr)).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/foo.css'))).toBe(true);
  });

  it('returns false for regular application errors', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('reloadOnceForChunkError', () => {
  it('reloads once and blocks immediate repeat reloads within the cooldown window', () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    let currentTime = 100_000;

    const first = reloadOnceForChunkError({
      storage,
      reload,
      now: () => currentTime,
      cooldownMs: 15_000,
    });
    expect(first).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBe('100000');

    currentTime = 105_000;
    const second = reloadOnceForChunkError({
      storage,
      reload,
      now: () => currentTime,
      cooldownMs: 15_000,
    });
    expect(second).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('allows reloading again after the cooldown window expires (subsequent deploys)', () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    let currentTime = 100_000;

    expect(
      reloadOnceForChunkError({ storage, reload, now: () => currentTime, cooldownMs: 15_000 })
    ).toBe(true);

    currentTime = 120_000;
    expect(
      reloadOnceForChunkError({ storage, reload, now: () => currentTime, cooldownMs: 15_000 })
    ).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload when storage is unavailable or throws', () => {
    const reload = vi.fn();
    const throwingStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };

    expect(reloadOnceForChunkError({ storage: null, reload })).toBe(false);
    expect(reloadOnceForChunkError({ storage: throwingStorage, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('registerVitePreloadErrorHandler', () => {
  it('calls preventDefault and reloads on first vite:preloadError, then lets subsequent errors bubble', () => {
    const listeners = new Map<string, EventListener>();
    const fakeWindow = {
      addEventListener(type: string, listener: EventListener) {
        listeners.set(type, listener);
      },
    } as Pick<Window, 'addEventListener'>;

    const storage = createMemoryStorage();
    const reload = vi.fn();

    registerVitePreloadErrorHandler(fakeWindow, {
      storage,
      reload,
      now: () => 50_000,
      cooldownMs: 15_000,
    });

    const handler = listeners.get('vite:preloadError');
    expect(handler).toBeDefined();

    const firstEvent = { preventDefault: vi.fn() } as unknown as Event;
    handler!(firstEvent);
    expect(firstEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);

    const secondEvent = { preventDefault: vi.fn() } as unknown as Event;
    handler!(secondEvent);
    expect(secondEvent.preventDefault).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
