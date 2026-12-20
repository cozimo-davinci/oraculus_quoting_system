import type { OptionTab } from '@/app/store/quoteStore';

const DRAFT_BUFFER_PREFIX = 'sd_draft_buffer_v1:';
const DRAFT_BUFFER_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7-day TTL (B14)

export interface DraftBufferMeta {
  quoteName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  customerProvince: string;
  customerPostalCode: string;
  notes: string;
}

export interface DraftCrashSnapshot {
  version: 1;
  userId: string;
  quoteId: string;
  savedAt: number;
  editVersion: number;
  quoteVersion: number | null;
  quoteUpdatedAt: string | null;
  tabs: OptionTab[];
  meta: DraftBufferMeta;
}

function getKey(userId: string, quoteId: string): string {
  return `${DRAFT_BUFFER_PREFIX}${userId}:${quoteId}`;
}

export function writeDraftBuffer(snapshot: Omit<DraftCrashSnapshot, 'version' | 'savedAt'>): void {
  if (!snapshot.userId || !snapshot.quoteId) return;
  try {
    const payload: DraftCrashSnapshot = {
      version: 1,
      savedAt: Date.now(),
      ...snapshot,
    };
    localStorage.setItem(getKey(snapshot.userId, snapshot.quoteId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode unavailability
  }
}

export function readDraftBuffer(userId: string | null | undefined, quoteId: string | null | undefined): DraftCrashSnapshot | null {
  if (!userId || !quoteId) return null;
  try {
    const raw = localStorage.getItem(getKey(userId, quoteId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DraftCrashSnapshot>;
    if (
      parsed.version !== 1 ||
      parsed.userId !== userId ||
      parsed.quoteId !== quoteId ||
      !Array.isArray(parsed.tabs) ||
      parsed.tabs.length === 0 ||
      !parsed.meta
    ) {
      return null;
    }
    if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > DRAFT_BUFFER_TTL_MS) {
      localStorage.removeItem(getKey(userId, quoteId));
      return null;
    }
    return parsed as DraftCrashSnapshot;
  } catch {
    return null;
  }
}

export function clearDraftBuffer(userId: string | null | undefined, quoteId: string | null | undefined): void {
  if (!userId || !quoteId) return;
  try {
    localStorage.removeItem(getKey(userId, quoteId));
  } catch {
    // Ignore storage errors
  }
}

export function clearAllDraftBuffers(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DRAFT_BUFFER_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}
