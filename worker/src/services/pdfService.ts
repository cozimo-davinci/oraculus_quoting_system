import {
  renderQuoteHtml,
  PDF_FOOTER_TEMPLATE,
  PDF_TEMPLATE_VERSION,
  type RenderQuotePdfInput,
} from '@sliding-doors/shared/pdf-templates';
import type { Env } from '../env';
import { logJson } from '../env';

const MAX_CACHEABLE_PDF_BYTES = 5 * 1024 * 1024; // Avoid stream-tee RAM spikes on giant 100-page PDFs (M8)

// Isolate-local single-flight map to deduplicate concurrent cache misses for identical quote PDFs (M8)
const inFlightPdfBytes = new Map<string, Promise<ArrayBuffer>>();

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface PdfRenderResult {
  pdfResponse: Response;
  cacheHit: boolean;
  durationMs: number;
}

/**
 * Renders a quote HTML payload to PDF via Cloudflare Browser Run REST /pdf Quick Action
 * (duration-only billing) with single-flight dedup and short-TTL edge caching.
 */
export async function renderQuotePdfBytes(
  env: Env,
  input: RenderQuotePdfInput,
  requestId: string,
  cacheOrigin: string,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<PdfRenderResult> {
  const startedAt = Date.now();
  const includePricing = input.includePricing !== false;
  const html = renderQuoteHtml({ ...input, includePricing });

  const pdfOptions = {
    format: 'a4',
    printBackground: true,
    preferCSSPageSize: false, // M8: allow margin.bottom (46px) to render footerTemplate cleanly
    margin: { top: '20px', bottom: '46px', left: '20px', right: '20px' },
    displayHeaderFooter: !input.suppressFooter,
    headerTemplate: '<div></div>',
    footerTemplate: input.suppressFooter ? '<div></div>' : PDF_FOOTER_TEMPLATE,
  };

  const hash = await sha256Hex(
    JSON.stringify({
      v: PDF_TEMPLATE_VERSION,
      c: input.catalogVersion,
      p: includePricing,
      pdfOptions,
      html,
    })
  );

  // Content-addressed Workers Cache API lookup
  const cacheKey = new Request(`${cacheOrigin}/__internal-pdf-cache/${hash}`, { method: 'GET' });
  const edgeCache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      return {
        pdfResponse: cached,
        cacheHit: true,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  if (!env.CF_ACCOUNT_ID || !env.CF_BROWSER_RUN_TOKEN) {
    throw new Error('Cloudflare Browser Run credentials (CF_ACCOUNT_ID, CF_BROWSER_RUN_TOKEN) are not configured');
  }

  // Coalesce concurrent requests for the exact same PDF hash inside this isolate
  const existingFlight = inFlightPdfBytes.get(hash);
  if (existingFlight) {
    const sharedBuf = await existingFlight;
    return {
      pdfResponse: new Response(sharedBuf.slice(0), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      }),
      cacheHit: true,
      durationMs: Date.now() - startedAt,
    };
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/browser-rendering/pdf`;

  const fetchPdf = async (): Promise<Response> => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.CF_BROWSER_RUN_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        html,
        gotoOptions: {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        },
        pdfOptions,
      }),
      signal: AbortSignal.timeout(55_000),
    });

    if (res.status === 429) {
      const retryAfter = res.headers.get('Retry-After') || '10';
      logJson('warn', { requestId, event: 'browser_run_rate_limited', retryAfter });
      const err = new Error(`PDF service is temporarily busy. Please retry in ${retryAfter} seconds.`);
      (err as Error & { status?: number; retryAfter?: string }).status = 429;
      (err as Error & { status?: number; retryAfter?: string }).retryAfter = retryAfter;
      throw err;
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      logJson('error', {
        requestId,
        event: 'browser_run_failed',
        status: res.status,
        detail: detail.slice(0, 500),
      });
      throw new Error(`Browser Run PDF rendering failed (HTTP ${res.status})`);
    }
    return res;
  };

  // For normal quotes (<= 25 options), share single-flight buffer & cache; for giant quotes, stream directly to cap isolate RAM
  const shouldSingleFlightAndBuffer = input.options.length <= 25;
  if (shouldSingleFlightAndBuffer) {
    let flightPromise!: Promise<ArrayBuffer>;
    flightPromise = (async () => {
      try {
        const res = await fetchPdf();
        const buf = await res.arrayBuffer();
        if (edgeCache && buf.byteLength <= MAX_CACHEABLE_PDF_BYTES) {
          const cacheable = new Response(buf.slice(0), {
            headers: {
              'Content-Type': 'application/pdf',
              'Cache-Control': 'public, max-age=1800',
            },
          });
          const putPromise = edgeCache.put(cacheKey, cacheable).catch((cacheErr) => {
            logJson('warn', {
              requestId,
              event: 'pdf_edge_cache_put_failed',
              message: (cacheErr as Error).message,
            });
          });
          if (waitUntil) waitUntil(putPromise);
          else await putPromise;
        }
        return buf;
      } finally {
        if (inFlightPdfBytes.get(hash) === flightPromise) {
          inFlightPdfBytes.delete(hash);
        }
      }
    })();
    inFlightPdfBytes.set(hash, flightPromise);

    const buf = await flightPromise;
    const durationMs = Date.now() - startedAt;
    logJson('info', {
      requestId,
      event: 'browser_run_pdf_rendered',
      durationMs,
      contentLength: String(buf.byteLength),
      optionsCount: input.options.length,
      includePricing,
    });
    return {
      pdfResponse: new Response(buf, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      }),
      cacheHit: false,
      durationMs,
    };
  }

  const res = await fetchPdf();
  const durationMs = Date.now() - startedAt;
  const contentLen = Number(res.headers.get('content-length') || 0);

  if (edgeCache && contentLen > 0 && contentLen <= MAX_CACHEABLE_PDF_BYTES) {
    const cacheable = new Response(res.clone().body, {
      headers: {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'public, max-age=1800',
      },
    });
    const putPromise = edgeCache.put(cacheKey, cacheable).catch((cacheErr) => {
      logJson('warn', {
        requestId,
        event: 'pdf_edge_cache_put_failed',
        message: (cacheErr as Error).message,
      });
    });
    if (waitUntil) waitUntil(putPromise);
    else await putPromise;
  }

  logJson('info', {
    requestId,
    event: 'browser_run_pdf_rendered',
    durationMs,
    contentLength: res.headers.get('content-length') || undefined,
    optionsCount: input.options.length,
    includePricing,
  });

  return { pdfResponse: res, cacheHit: false, durationMs };
}
