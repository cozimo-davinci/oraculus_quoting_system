import { describe, expect, it } from 'vitest';
import {
  CHAT_MIME_ALLOWLIST,
  extractSafeLinks,
  normalizeChatMime,
  sanitizeAttachmentFileName,
  verifyAttachmentMagicBytes,
} from './textUtils';

describe('messaging/textUtils security & parsing', () => {
  it('blocks XSS, executable, and deferred video MIME types', () => {
    expect(CHAT_MIME_ALLOWLIST['text/html']).toBeUndefined();
    expect(CHAT_MIME_ALLOWLIST['image/svg+xml']).toBeUndefined();
    expect(CHAT_MIME_ALLOWLIST['application/javascript']).toBeUndefined();
    expect(CHAT_MIME_ALLOWLIST['video/mp4']).toBeUndefined();
    expect(CHAT_MIME_ALLOWLIST['video/quicktime']).toBeUndefined();
    expect(CHAT_MIME_ALLOWLIST['application/pdf']?.kind).toBe('pdf');
    expect(CHAT_MIME_ALLOWLIST['text/csv']?.kind).toBe('file');
    expect(CHAT_MIME_ALLOWLIST['audio/webm']?.kind).toBe('audio');
  });

  it('normalizes legacy audio/image/csv MIME aliases', () => {
    expect(normalizeChatMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeChatMime('audio/x-wav')).toBe('audio/wav');
    expect(normalizeChatMime('image/jpg')).toBe('image/jpeg');
    expect(normalizeChatMime('application/csv')).toBe('text/csv');
  });

  it('verifies magic bytes and rejects disguised HTML/SVG payloads', () => {
    const enc = new TextEncoder();
    expect(verifyAttachmentMagicBytes('application/pdf', enc.encode('%PDF-1.7\n'))).toBe(true);
    expect(verifyAttachmentMagicBytes('application/pdf', enc.encode('<html><body>xss</body></html>'))).toBe(false);
    expect(verifyAttachmentMagicBytes('image/png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe(true);
    expect(verifyAttachmentMagicBytes('image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(verifyAttachmentMagicBytes('text/csv', enc.encode('col1,col2\n1,2\n'))).toBe(true);
    expect(verifyAttachmentMagicBytes('text/plain', enc.encode('<svg onload=alert(1)>'))).toBe(false);
    expect(verifyAttachmentMagicBytes('text/plain', enc.encode('<!DOCTYPE html><script>alert(1)</script>'))).toBe(false);
  });

  it('extracts only http(s) links and sanitizes filenames', () => {
    const links = extractSafeLinks('Check https://example.com/quote and javascript:alert(1) plus http://loom.com/v/123.');
    expect(links).toEqual(['https://example.com/quote', 'http://loom.com/v/123']);
    expect(sanitizeAttachmentFileName('../../evil:name?.pdf')).toBe('.._.._evil_name_.pdf');
  });
});
