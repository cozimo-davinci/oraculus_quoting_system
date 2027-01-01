import type { UserRole } from '@sliding-doors/shared';

const URL_RE = /\bhttps?:\/\/[^\s<>"{}|\\^`[\]]+/gi;
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export type ChatAttachmentKind = 'image' | 'pdf' | 'file' | 'audio';

export const MAX_CHAT_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB for images, PDFs, allowed documents
export const MAX_CHAT_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB hard cap for voice notes & Whisper ASR
export const MAX_DAILY_CHAT_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB / 24h anti-flooding cap
export const MAX_PENDING_CHAT_UPLOADS = 12;

/**
 * Strict allowlist for Team Chat attachments.
 * Explicitly bans HTML, SVG, JavaScript, executables, and video files (deferred).
 */
export const CHAT_MIME_ALLOWLIST: Record<
  string,
  { kind: ChatAttachmentKind; ext: string; maxBytes: number }
> = {
  'image/jpeg': { kind: 'image', ext: 'jpg', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'image/png': { kind: 'image', ext: 'png', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'image/webp': { kind: 'image', ext: 'webp', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'image/gif': { kind: 'image', ext: 'gif', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'application/pdf': { kind: 'pdf', ext: 'pdf', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'text/csv': { kind: 'file', ext: 'csv', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'text/plain': { kind: 'file', ext: 'txt', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'application/json': { kind: 'file', ext: 'json', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    kind: 'file',
    ext: 'xlsx',
    maxBytes: MAX_CHAT_UPLOAD_BYTES,
  },
  'application/vnd.ms-excel': { kind: 'file', ext: 'xls', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    kind: 'file',
    ext: 'docx',
    maxBytes: MAX_CHAT_UPLOAD_BYTES,
  },
  'application/msword': { kind: 'file', ext: 'doc', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'application/zip': { kind: 'file', ext: 'zip', maxBytes: MAX_CHAT_UPLOAD_BYTES },
  'audio/webm': { kind: 'audio', ext: 'webm', maxBytes: MAX_CHAT_AUDIO_BYTES },
  'audio/mp4': { kind: 'audio', ext: 'm4a', maxBytes: MAX_CHAT_AUDIO_BYTES },
  'audio/mpeg': { kind: 'audio', ext: 'mp3', maxBytes: MAX_CHAT_AUDIO_BYTES },
  'audio/ogg': { kind: 'audio', ext: 'ogg', maxBytes: MAX_CHAT_AUDIO_BYTES },
  'audio/wav': { kind: 'audio', ext: 'wav', maxBytes: MAX_CHAT_AUDIO_BYTES },
};

export function normalizeChatMime(rawMime: string): string {
  const base = rawMime.split(';')[0]?.trim().toLowerCase() || '';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'image/jpg') return 'image/jpeg';
  if (base === 'application/csv') return 'text/csv';
  return base;
}

export function sanitizeAttachmentFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return cleaned || 'attachment';
}

export function extractSafeLinks(text: string): string[] {
  if (!text) return [];
  const matches = text.match(URL_RE) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const href = parsed.toString();
      if (href.length > 2048) continue;
      if (!seen.has(href)) {
        seen.add(href);
        out.push(href);
        if (out.length >= 10) break;
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return out;
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractFirstName(fullName: string | null | undefined, email?: string | null, role?: UserRole): string {
  const trimmed = fullName?.trim();
  if (trimmed) {
    const parts = trimmed.split(/\s+/).filter(Boolean);
    return parts[0] || trimmed;
  }
  if (email && email.includes('@')) {
    const local = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim();
    if (local) {
      const first = local.split(/\s+/)[0];
      if (first) return first.charAt(0).toUpperCase() + first.slice(1);
    }
  }
  if (role === 'sysadmin') return 'SysAdmin';
  if (role === 'admin') return 'Admin';
  return 'Teammate';
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const parts: string[] = [];
  const step = 49_152;
  for (let offset = 0; offset < bytes.length; offset += step) {
    const end = Math.min(bytes.length, offset + step);
    let chunk = '';
    let i = offset;
    for (; i + 2 < end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      chunk +=
        B64_CHARS[(n >>> 18) & 63] +
        B64_CHARS[(n >>> 12) & 63] +
        B64_CHARS[(n >>> 6) & 63] +
        B64_CHARS[n & 63];
    }
    if (i < end) {
      const b0 = bytes[i];
      const b1 = i + 1 < end ? bytes[i + 1] : 0;
      const n = (b0 << 16) | (b1 << 8);
      chunk += B64_CHARS[(n >>> 18) & 63] + B64_CHARS[(n >>> 12) & 63];
      chunk += i + 1 < end ? B64_CHARS[(n >>> 6) & 63] + '=' : '==';
    }
    parts.push(chunk);
  }
  return parts.join('');
}

export interface ParsedByteRange {
  start: number;
  end: number;
  length: number;
}

/**
 * Parses a single RFC 9110 HTTP byte range (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`)
 * against an authoritative object byte size. Returns `null` when unsatisfiable or malformed (-> 416).
 */
export function parseSingleByteRange(rangeHeader: string, totalSize: number): ParsedByteRange | null {
  if (!Number.isFinite(totalSize) || totalSize <= 0) return null;
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  if (!rawStart && rawEnd) {
    // Suffix range: last N bytes
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    const len = Math.min(suffix, totalSize);
    const start = totalSize - len;
    return { start, end: totalSize - 1, length: len };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return null;

  const end = rawEnd ? Math.min(Number(rawEnd), totalSize - 1) : totalSize - 1;
  if (!Number.isSafeInteger(end) || end < start) return null;

  return { start, end, length: end - start + 1 };
}

/**
 * Reads a ReadableStream into a fixed-length Uint8Array while enforcing a hard byte cap
 * (aborts immediately on Transfer-Encoding: chunked oversizes, and produces an exact-length
 * buffer required by Cloudflare R2Bucket.put()).
 */
export async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('PAYLOAD_TOO_LARGE');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Verifies the leading bytes of an uploaded object against its declared MIME type
 * (inspects up to 4 KiB for text/CSV/JSON, strips UTF-8 BOM, and blocks disguised HTML/SVG/scripts/NUL bytes).
 */
export function verifyAttachmentMagicBytes(mimeType: string, header: Uint8Array): boolean {
  if (header.length === 0) return false;
  const startsWithAscii = (str: string, offset = 0): boolean => {
    if (header.length < offset + str.length) return false;
    for (let i = 0; i < str.length; i++) {
      if (header[offset + i] !== str.charCodeAt(i)) return false;
    }
    return true;
  };

  switch (mimeType) {
    case 'application/pdf':
      return startsWithAscii('%PDF-');
    case 'image/png':
      return header.length >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47;
    case 'image/jpeg':
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    case 'image/gif':
      return startsWithAscii('GIF87a') || startsWithAscii('GIF89a');
    case 'image/webp':
      return startsWithAscii('RIFF') && startsWithAscii('WEBP', 8);
    case 'audio/wav':
      return startsWithAscii('RIFF') && startsWithAscii('WAVE', 8);
    case 'audio/ogg':
      return startsWithAscii('OggS');
    case 'audio/webm':
      return header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
    case 'audio/mp4':
      return header.length >= 8 && startsWithAscii('ftyp', 4);
    case 'audio/mpeg':
      return (
        startsWithAscii('ID3') ||
        (header.length >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0)
      );
    case 'application/zip':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return header.length >= 4 && header[0] === 0x50 && header[1] === 0x4b && (header[2] === 0x03 || header[2] === 0x05);
    case 'application/vnd.ms-excel':
    case 'application/msword':
      return header.length >= 4 && header[0] === 0xd0 && header[1] === 0xcf && header[2] === 0x11 && header[3] === 0xe0;
    case 'text/csv':
    case 'text/plain':
    case 'application/json': {
      // Strip optional UTF-8 BOM (EF BB BF)
      const slice =
        header.length >= 3 && header[0] === 0xef && header[1] === 0xbb && header[2] === 0xbf
          ? header.subarray(3)
          : header;
      for (let i = 0; i < slice.length; i++) {
        const b = slice[i];
        // Reject NUL and non-whitespace ASCII control bytes
        if (b === 0x00 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d)) {
          return false;
        }
      }
      const decoded = new TextDecoder('utf-8').decode(slice).trimStart().toLowerCase();
      const withoutLeadingComments = decoded.replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
      if (
        withoutLeadingComments.startsWith('<!doctype') ||
        withoutLeadingComments.startsWith('<html') ||
        withoutLeadingComments.startsWith('<svg') ||
        withoutLeadingComments.startsWith('<script') ||
        withoutLeadingComments.startsWith('<?xml') ||
        /<(?:script|svg|iframe|object|embed)\b/.test(withoutLeadingComments)
      ) {
        return false;
      }
      if (mimeType === 'application/json') {
        const first = withoutLeadingComments.charAt(0);
        if (first !== '{' && first !== '[' && first !== '"' && !/^[0-9tfn-]/.test(first)) {
          return false;
        }
      }
      return true;
    }
    default:
      return false;
  }
}
