import type { QuoteConfig } from '@sliding-doors/shared';
import { stripDuplicatedQuoteMeta } from '@sliding-doors/shared';

const CLIPBOARD_KEY = 'sd_copied_line_item_v1';
const PDF_SEL_PREFIX = 'sd_pdf_selection_v1:';
const PDF_SEL_TTL_MS = 10 * 60 * 1000;

export interface CopiedLineItem {
  userId: string;
  name: string;
  notes?: string;
  config: Partial<QuoteConfig>;
  copiedAt: number;
}

export function saveCopiedLineItem(
  userId: string,
  item: { name: string; notes?: string; config: QuoteConfig }
): void {
  try {
    const payload: CopiedLineItem = {
      userId,
      name: (item.name || 'Line Item').trim().slice(0, 120),
      notes: item.notes?.trim() ? item.notes.slice(0, 4000) : undefined,
      config: stripDuplicatedQuoteMeta(item.config as unknown as Record<string, unknown>) as Partial<QuoteConfig>,
      copiedAt: Date.now(),
    };
    localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export function readCopiedLineItem(userId: string | undefined | null): CopiedLineItem | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CopiedLineItem;
    if (!parsed || parsed.userId !== userId || !parsed.config || typeof parsed.config !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCopiedLineItem(): void {
  try {
    localStorage.removeItem(CLIPBOARD_KEY);
  } catch {
    // Ignore
  }
}

export function storePdfOptionSelection(optionIds: string[]): string {
  const token = crypto.randomUUID().slice(0, 12);
  try {
    const now = Date.now();
    // Prune expired cross-tab selection tokens opportunistically
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(PDF_SEL_PREFIX)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(key) || '{}') as { expiresAt?: number };
        if (!entry.expiresAt || entry.expiresAt < now) {
          localStorage.removeItem(key);
        }
      } catch {
        localStorage.removeItem(key);
      }
    }
    localStorage.setItem(
      `${PDF_SEL_PREFIX}${token}`,
      JSON.stringify({ ids: optionIds, expiresAt: now + PDF_SEL_TTL_MS })
    );
  } catch {
    // Ignore
  }
  return token;
}

export function readPdfOptionSelection(token: string | null | undefined): string[] | null {
  if (!token) return null;
  try {
    const raw = localStorage.getItem(`${PDF_SEL_PREFIX}${token}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ids?: unknown; expiresAt?: number };
    if (!Array.isArray(parsed.ids) || (parsed.expiresAt && parsed.expiresAt < Date.now())) {
      localStorage.removeItem(`${PDF_SEL_PREFIX}${token}`);
      return null;
    }
    const ids = parsed.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    return ids.length > 0 ? ids : null;
  } catch {
    return null;
  }
}

export function clearAllPdfOptionSelections(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PDF_SEL_PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Ignore
  }
}
