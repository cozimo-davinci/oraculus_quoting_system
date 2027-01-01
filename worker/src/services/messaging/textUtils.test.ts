import { describe, expect, it } from 'vitest';
import {
  CHAT_MIME_ALLOWLIST,
  extractSafeLinks,
  normalizeChatMime,
  parseSingleByteRange,
  readBoundedStream,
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
    // UTF-8 BOM + whitespace padding before HTML/SVG payload must also be rejected
    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    const paddedHtml = enc.encode('   \n\t  <!-- pad -->   <script>alert(1)</script>');
    const bomPadded = new Uint8Array(bom.length + paddedHtml.length);
    bomPadded.set(bom, 0);
    bomPadded.set(paddedHtml, bom.length);
    expect(verifyAttachmentMagicBytes('text/plain', bomPadded)).toBe(false);
    expect(verifyAttachmentMagicBytes('text/csv', enc.encode('   \n <svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(false);
  });

  it('parses RFC 9110 single byte ranges and rejects malformed or out-of-bounds ranges', () => {
    expect(parseSingleByteRange('bytes=0-499', 1000)).toEqual({ start: 0, end: 499, length: 500 });
    expect(parseSingleByteRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999, length: 500 });
    expect(parseSingleByteRange('bytes=0-5000', 1000)).toEqual({ start: 0, end: 999, length: 1000 });
    expect(parseSingleByteRange('bytes=-200', 1000)).toEqual({ start: 800, end: 999, length: 200 });
    expect(parseSingleByteRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999, length: 1000 });
    // Invalid / unsatisfiable ranges
    expect(parseSingleByteRange('bytes=1000-', 1000)).toBeNull();
    expect(parseSingleByteRange('bytes=500-400', 1000)).toBeNull();
    expect(parseSingleByteRange('bytes=0-10, 20-30', 1000)).toBeNull();
    expect(parseSingleByteRange('bytes=-0', 1000)).toBeNull();
    expect(parseSingleByteRange('items=0-10', 1000)).toBeNull();
    expect(parseSingleByteRange('bytes=0-10', 0)).toBeNull();
  });

  it('reads bounded streams into exact Uint8Array and aborts on oversize', async () => {
    const makeStream = (parts: Uint8Array[]) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      });

    const ok = await readBoundedStream(
      makeStream([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]),
      5
    );
    expect(Array.from(ok)).toEqual([1, 2, 3, 4, 5]);

    await expect(
      readBoundedStream(makeStream([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])]), 5)
    ).rejects.toThrow('PAYLOAD_TOO_LARGE');
  });

  it('extracts only http(s) links and sanitizes filenames', () => {
    const links = extractSafeLinks('Check https://example.com/quote and javascript:alert(1) plus http://loom.com/v/123.');
    expect(links).toEqual(['https://example.com/quote', 'http://loom.com/v/123']);
    expect(sanitizeAttachmentFileName('../../evil:name?.pdf')).toBe('.._.._evil_name_.pdf');
  });
});
