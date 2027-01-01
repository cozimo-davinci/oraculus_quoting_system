import { describe, expect, it } from 'vitest';
import {
  parseLinkPreviewFromHtml,
  validateSafePreviewUrl,
} from './linkPreviewService';

describe('linkPreviewService security & parsing', () => {
  it('blocks localhost, private IPs, metadata hosts, credentials, and non-HTTP schemes', () => {
    expect(validateSafePreviewUrl('https://dragon-scroll.netlify.app/#main')?.hostname).toBe(
      'dragon-scroll.netlify.app'
    );
    expect(validateSafePreviewUrl('http://localhost:3000/test')).toBeNull();
    expect(validateSafePreviewUrl('http://127.0.0.1/secret')).toBeNull();
    expect(validateSafePreviewUrl('http://169.254.169.254/latest/meta-data/')).toBeNull();
    expect(validateSafePreviewUrl('http://10.0.0.1/internal')).toBeNull();
    expect(validateSafePreviewUrl('http://192.168.1.10/router')).toBeNull();
    expect(validateSafePreviewUrl('http://172.16.0.5/admin')).toBeNull();
    expect(validateSafePreviewUrl('http://[::1]/')).toBeNull();
    expect(validateSafePreviewUrl('https://user:pass@example.com/')).toBeNull();
    expect(validateSafePreviewUrl('https://example.com:8443/')).toBeNull();
    expect(validateSafePreviewUrl('javascript:alert(1)')).toBeNull();
    expect(validateSafePreviewUrl('file:///etc/passwd')).toBeNull();
  });

  it('extracts Open Graph metadata, decodes HTML entities, and resolves relative image/favicon URLs', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Fallback Title</title>
          <meta property="og:title" content="Dragon Scroll &amp; Specs" />
          <meta name="description" content="Interactive guide &quot;live&quot; preview" />
          <meta property="og:image" content="/og-cover.png" />
          <meta property="og:site_name" content="Dragon Scroll" />
          <link rel="icon" href="/favicon.svg" />
        </head>
      </html>
    `;
    const parsed = parseLinkPreviewFromHtml(html, new URL('https://dragon-scroll.netlify.app/#main'));
    expect(parsed.title).toBe('Dragon Scroll & Specs');
    expect(parsed.description).toBe('Interactive guide "live" preview');
    expect(parsed.image).toBe('https://dragon-scroll.netlify.app/og-cover.png');
    expect(parsed.siteName).toBe('Dragon Scroll');
    expect(parsed.favicon).toBe('https://dragon-scroll.netlify.app/favicon.svg');
  });
});
