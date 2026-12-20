import { describe, it, expect, beforeEach } from 'vitest';
import { createDefaultQuoteConfig } from '@sliding-doors/shared';
import {
  clearAllDraftBuffers,
  clearDraftBuffer,
  readDraftBuffer,
  writeDraftBuffer,
} from './draftCrashBuffer';

const memoryStore = new Map<string, string>();
const mockLocalStorage = {
  get length() {
    return memoryStore.size;
  },
  key(index: number) {
    return Array.from(memoryStore.keys())[index] ?? null;
  },
  getItem(key: string) {
    return memoryStore.has(key) ? memoryStore.get(key)! : null;
  },
  setItem(key: string, value: string) {
    memoryStore.set(key, String(value));
  },
  removeItem(key: string) {
    memoryStore.delete(key);
  },
  clear() {
    memoryStore.clear();
  },
};

Object.defineProperty(globalThis, 'localStorage', {
  value: mockLocalStorage,
  configurable: true,
});

const sampleMeta = {
  quoteName: 'Test Quote',
  customerName: 'Alice',
  customerEmail: 'alice@example.com',
  customerPhone: '555-0100',
  customerAddress: '123 Main St',
  customerCity: 'Toronto',
  customerProvince: 'ON',
  customerPostalCode: 'M5V 1A1',
  notes: 'Urgent',
};

describe('draftCrashBuffer (Stage 6)', () => {
  beforeEach(() => {
    memoryStore.clear();
  });

  it('scopes buffers strictly by userId and quoteId', () => {
    writeDraftBuffer({
      userId: 'user-a',
      quoteId: 'quote-1',
      editVersion: 3,
      quoteVersion: 2,
      quoteUpdatedAt: '2026-12-18T00:00:00Z',
      tabs: [{ id: 'tab-1', name: 'Door 1', notes: '', config: createDefaultQuoteConfig('Capri') }],
      meta: sampleMeta,
    });

    expect(readDraftBuffer('user-a', 'quote-1')?.meta.customerName).toBe('Alice');
    expect(readDraftBuffer('user-b', 'quote-1')).toBeNull();
    expect(readDraftBuffer('user-a', 'quote-2')).toBeNull();
  });

  it('clears a single quote buffer without disturbing others', () => {
    const tab = { id: 'tab-1', name: 'Door 1', notes: '', config: createDefaultQuoteConfig('Amalfi') };
    writeDraftBuffer({
      userId: 'user-a',
      quoteId: 'quote-1',
      editVersion: 1,
      quoteVersion: 1,
      quoteUpdatedAt: null,
      tabs: [tab],
      meta: sampleMeta,
    });
    writeDraftBuffer({
      userId: 'user-a',
      quoteId: 'quote-2',
      editVersion: 1,
      quoteVersion: 1,
      quoteUpdatedAt: null,
      tabs: [tab],
      meta: sampleMeta,
    });

    clearDraftBuffer('user-a', 'quote-1');
    expect(readDraftBuffer('user-a', 'quote-1')).toBeNull();
    expect(readDraftBuffer('user-a', 'quote-2')).not.toBeNull();
  });

  it('clearAllDraftBuffers wipes all draft buffers on logout/401 while keeping unrelated keys', () => {
    localStorage.setItem('theme', 'dark');
    const tab = { id: 'tab-1', name: 'Door 1', notes: '', config: createDefaultQuoteConfig('Capri') };
    writeDraftBuffer({
      userId: 'user-a',
      quoteId: 'quote-1',
      editVersion: 2,
      quoteVersion: 1,
      quoteUpdatedAt: null,
      tabs: [tab],
      meta: sampleMeta,
    });

    clearAllDraftBuffers();
    expect(readDraftBuffer('user-a', 'quote-1')).toBeNull();
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  it('evicts stale crash buffers older than 7 days (TTL)', () => {
    const tab = { id: 'tab-1', name: 'Door 1', notes: '', config: createDefaultQuoteConfig('Capri') };
    const key = 'sd_draft_buffer_v1:user-a:quote-old';
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        userId: 'user-a',
        quoteId: 'quote-old',
        editVersion: 1,
        quoteVersion: 1,
        quoteUpdatedAt: null,
        savedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
        tabs: [tab],
        meta: sampleMeta,
      })
    );
    expect(readDraftBuffer('user-a', 'quote-old')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });
});
