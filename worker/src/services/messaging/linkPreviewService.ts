import type { LinkPreviewDTO } from '@sliding-doors/shared';

const MAX_HTML_PREVIEW_BYTES = 64 * 1024; // 64 KiB is plenty for <head> OG/meta tags
const FETCH_TIMEOUT_MS = 3500;
const MAX_REDIRECT_HOPS = 2;

async function readPrefixBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

const memoryCache = new Map<string, { value: LinkPreviewDTO; expiresAt: number }>();
const MEMORY_CACHE_TTL_MS = 10 * 60_000;
const MEMORY_CACHE_MAX = 150;

/**
 * Validates that a URL is safe to fetch server-side (blocks SSRF against loopback,
 * RFC1918 private networks, link-local / cloud metadata IPs, IPv6 private ranges,
 * non-HTTP(S) schemes, embedded credentials, and non-standard ports).
 */
export function validateSafePreviewUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return null;

  // Block localhost / local domains / metadata hostnames
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog'
  ) {
    return null;
  }

  // Block IPv6 literals entirely (covers ::1, fc00::/7, fe80::/10, ::ffff:127.0.0.1, etc.)
  if (host.startsWith('[') || host.includes(':')) return null;

  // Block IPv4 literals & integer/hex/octal IP obfuscations
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return null;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64.0.0/10
      (a === 169 && b === 254) || // Link-local & AWS/GCP metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224 // Multicast / reserved
    ) {
      return null;
    }
  }

  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaTag(html: string, attrNames: string[]): string | null {
  const metaRe = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRe.exec(html)) !== null) {
    const tag = match[0];
    const keyMatch = /\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const key = (keyMatch?.[1] || keyMatch?.[2] || keyMatch?.[3] || '').trim().toLowerCase();
    if (!key || !attrNames.includes(key)) continue;

    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const content = (contentMatch?.[1] || contentMatch?.[2] || contentMatch?.[3] || '').trim();
    if (content) return decodeHtmlEntities(content);
  }
  return null;
}

function extractTitleTag(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match?.[1]) return null;
  const decoded = decodeHtmlEntities(match[1]);
  return decoded || null;
}

function extractFavicon(html: string, base: URL): string | null {
  const linkRe = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null) {
    const tag = match[0];
    const relMatch = /\brel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const rel = (relMatch?.[1] || relMatch?.[2] || relMatch?.[3] || '').toLowerCase();
    if (!rel.includes('icon')) continue;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const href = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim();
    if (!href) continue;
    try {
      const resolved = new URL(href, base);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
        return resolved.toString();
      }
    } catch {
      // ignore invalid icon href
    }
  }
  return `${base.origin}/favicon.ico`;
}

function resolveSafeImageUrl(raw: string | null, base: URL): string | null {
  if (!raw) return null;
  try {
    const resolved = new URL(raw, base);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    if (!validateSafePreviewUrl(resolved.toString())) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function buildFallbackLinkPreview(parsed: URL): LinkPreviewDTO {
  const host = parsed.hostname.replace(/^www\./i, '');
  const path = `${parsed.pathname}${parsed.hash || ''}`.replace(/\/$/, '') || '/';
  return {
    url: parsed.toString(),
    hostname: host,
    pathname: path,
    title: host,
    description: null,
    image: null,
    siteName: host,
    favicon: `${parsed.origin}/favicon.ico`,
  };
}

export function parseLinkPreviewFromHtml(html: string, parsed: URL): LinkPreviewDTO {
  const fallback = buildFallbackLinkPreview(parsed);
  const rawTitle =
    extractMetaTag(html, ['og:title', 'twitter:title']) || extractTitleTag(html) || fallback.title;
  const rawDesc = extractMetaTag(html, ['og:description', 'twitter:description', 'description']);
  const rawImage = extractMetaTag(html, ['og:image', 'twitter:image', 'twitter:image:src']);
  const rawSite = extractMetaTag(html, ['og:site_name']) || fallback.siteName;

  return {
    url: parsed.toString(),
    hostname: fallback.hostname,
    pathname: fallback.pathname,
    title: rawTitle.slice(0, 140),
    description: rawDesc ? rawDesc.slice(0, 220) : null,
    image: resolveSafeImageUrl(rawImage, parsed),
    siteName: rawSite ? rawSite.slice(0, 60) : fallback.hostname,
    favicon: extractFavicon(html, parsed),
  };
}

export async function fetchLinkPreviewMetadata(rawUrl: string): Promise<LinkPreviewDTO | null> {
  const parsed = validateSafePreviewUrl(rawUrl);
  if (!parsed) return null;

  const cacheKey = parsed.toString();
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  // Check Cloudflare Edge Cache when available
  const edgeCache = (typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined);
  const edgeCacheReq = new Request(`https://link-preview-cache.internal/?u=${encodeURIComponent(cacheKey)}`);
  if (edgeCache) {
    try {
      const hit = await edgeCache.match(edgeCacheReq);
      if (hit) {
        const data = (await hit.json()) as LinkPreviewDTO;
        memoryCache.set(cacheKey, { value: data, expiresAt: Date.now() + MEMORY_CACHE_TTL_MS });
        return data;
      }
    } catch {
      // ignore cache miss
    }
  }

  const fallback = buildFallbackLinkPreview(parsed);
  let result: LinkPreviewDTO = fallback;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    let currentUrl = parsed;
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'User-Agent': 'OraculusLinkPreview/1.0 (+https://oraculus.app)',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const nextUrl = validateSafePreviewUrl(new URL(location, currentUrl).toString());
        if (!nextUrl) {
          res = null;
          break;
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    if (res && res.ok && res.body) {
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        const htmlBytes = await readPrefixBytes(res.body, MAX_HTML_PREVIEW_BYTES);
        if (htmlBytes.byteLength > 0) {
          const html = new TextDecoder('utf-8').decode(htmlBytes);
          result = parseLinkPreviewFromHtml(html, currentUrl);
        }
      }
    }
  } catch {
    // Graceful fallback to hostname preview on timeout / network block
  } finally {
    clearTimeout(timeout);
  }

  if (memoryCache.size >= MEMORY_CACHE_MAX) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(cacheKey, { value: result, expiresAt: Date.now() + MEMORY_CACHE_TTL_MS });

  if (edgeCache) {
    try {
      await edgeCache.put(
        edgeCacheReq,
        new Response(JSON.stringify(result), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=3600',
          },
        })
      );
    } catch {
      // ignore cache write failure
    }
  }

  return result;
}
