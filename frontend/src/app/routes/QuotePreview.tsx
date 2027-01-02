import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  PDF_GET_OPTIONS_THRESHOLD,
  PDF_CHUNK_THRESHOLD,
  summarizeQuoteTotals,
  type PricedOptionTab,
} from '@sliding-doors/shared';
import { renderQuoteHtml } from '@sliding-doors/shared/pdf-templates';
import { renderChunkedQuotePdf, type ChunkMergeProgress } from '@/lib/chunkedPdfMerge';
import { Button } from '@/components/ui/button';
import {
  Download,
  FileText,
  ArrowLeft,
  Eye,
  Pencil,
  RefreshCw,
  AlertTriangle,
  Printer,
  DollarSign,
  ExternalLink,
  Smartphone,
  FileCode2,
  Loader2,
} from 'lucide-react';
import API from '@/services/api';
import { readPdfOptionSelection } from '@/lib/lineItemClipboard';
import { QUOTE_REVOKED_EVENT } from '@/hooks/useRealtimeHub';

interface HydratedQuoteState {
  quoteId: string;
  quoteName: string;
  customerName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  province: string;
  postalCode: string;
  notes: string;
  catalogVersion: string;
  liveTotal: number;
  savedTotal: number;
  priceDelta: number;
  catalogChanged: boolean;
  assignedToName: string | null;
  canEdit: boolean;
  accessMode?: string;
  sharedByName?: string | null;
  options: PricedOptionTab[];
}

const MOBILE_DOC_VIEW_CSS = `
  html, body {
    margin: 0;
    padding: 0;
    background: transparent !important;
    overflow-x: hidden;
  }
  body {
    padding: 12px 12px 24px 12px;
  }
  .doc-root {
    width: 100%;
    max-width: 850px;
    margin: 0 auto;
    border-radius: 12px;
    overflow: hidden;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.12);
  }
  .preview-stage svg {
    max-width: 100% !important;
    height: auto !important;
  }
  .page-break {
    border-top: 2px dashed #cbd5e1;
    margin-top: 12px;
    padding-top: 24px;
  }
  @media (max-width: 720px) {
    .doc-root {
      border-radius: 10px;
    }
    .hero {
      padding: 20px 16px 24px 16px !important;
    }
    .hero-top {
      flex-direction: column !important;
      gap: 10px !important;
    }
    .hero-meta {
      text-align: left !important;
    }
    .hero h1 {
      font-size: 24px !important;
    }
    .hero-id {
      font-size: 18px !important;
    }
    .hero-cards {
      flex-direction: column !important;
      gap: 12px !important;
      margin-top: 16px !important;
    }
    .customer-card {
      padding: 14px 16px !important;
    }
    .customer-name {
      font-size: 18px !important;
    }
    .logo-card {
      width: 100% !important;
      padding: 12px !important;
    }
    .logo-card img {
      max-height: 56px !important;
    }
    .section,
    .notes-top-section {
      padding: 16px !important;
    }
    .option-header {
      padding: 12px 14px !important;
      gap: 10px !important;
    }
    .option-title {
      font-size: 15px !important;
    }
    .preview-card {
      padding: 12px !important;
      border-radius: 14px !important;
    }
    .preview-stage {
      padding: 10px !important;
    }
    .two-col {
      grid-template-columns: 1fr !important;
      gap: 14px !important;
    }
    .spec-grid,
    .spec-grid-wide {
      grid-template-columns: 1fr 1fr !important;
      gap: 10px 12px !important;
    }
    .card {
      padding: 14px !important;
    }
    .notes-pass--horizontal {
      flex-direction: column !important;
    }
    .notes-pass-main {
      border-right: 1px solid #e5e7eb !important;
      border-bottom: none !important;
      border-radius: 14px 14px 0 0 !important;
      padding: 14px !important;
    }
    .notes-pass-tear-v {
      display: none !important;
    }
    .notes-pass-stub-v {
      width: 100% !important;
      border-left: 1px solid #e5e7eb !important;
      border-top: 1.5px dashed #cbd5e1 !important;
      border-radius: 0 0 14px 14px !important;
      padding: 12px 14px !important;
    }
    .notes-pass-body {
      padding: 14px 14px 12px 14px !important;
    }
    .notes-pass-stub-h {
      padding: 10px 14px 12px 14px !important;
    }
    .grand-banner {
      flex-direction: column !important;
      align-items: flex-start !important;
      gap: 8px !important;
      padding: 18px 16px !important;
    }
    .grand-val {
      font-size: 26px !important;
    }
    .validity {
      padding: 16px !important;
    }
  }
  @media (max-width: 400px) {
    .spec-grid,
    .spec-grid-wide {
      grid-template-columns: 1fr !important;
    }
  }
`;

function detectMobilePdfUnsupported(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isNarrow = window.innerWidth < 768;
  return isIOS || isAndroid || isNarrow;
}

/**
 * Renders the exact shared PDF HTML inside a sandboxed iframe (sandbox="", preserving the
 * embedded Content-Security-Policy default-src 'none') so mobile browsers get smooth multi-page
 * scrolling with strict script/origin isolation.
 */
function QuoteDocumentSandboxedFrame({ html }: { html: string }) {
  const srcDoc = useMemo(() => {
    if (!html) return '';
    const styleInjection = `<style>${MOBILE_DOC_VIEW_CSS}</style>`;
    if (html.includes('</head>')) {
      return html.replace('</head>', `${styleInjection}</head>`);
    }
    return `${styleInjection}${html}`;
  }, [html]);

  return (
    <iframe
      title="Quote Scroll View"
      sandbox=""
      srcDoc={srcDoc}
      className="w-full h-full border-0 bg-transparent"
    />
  );
}

export default function QuotePreview() {
  const { id: quoteId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const includePricing = searchParams.get('pricing') !== 'false';
  const includeRepName = searchParams.get('rep') === 'true' || searchParams.get('includeRepName') === 'true';
  const rawOptionsParam = searchParams.get('options') || '';
  const rawSelToken = searchParams.get('sel') || '';
  const { selectedOptionIds, expiredSelToken } = useMemo(() => {
    if (rawSelToken) {
      const fromStorage = readPdfOptionSelection(rawSelToken);
      if (fromStorage && fromStorage.length > 0) {
        return { selectedOptionIds: fromStorage, expiredSelToken: false };
      }
      return { selectedOptionIds: null as string[] | null, expiredSelToken: true };
    }
    if (!rawOptionsParam.trim()) return { selectedOptionIds: null as string[] | null, expiredSelToken: false };
    const ids = Array.from(
      new Set(
        rawOptionsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    return { selectedOptionIds: ids.length > 0 ? ids : null, expiredSelToken: false };
  }, [rawOptionsParam, rawSelToken]);

  const [isLoadingMeta, setIsLoadingMeta] = useState(true);
  const [isLoadingPdf, setIsLoadingPdf] = useState(true);
  const [chunkProgress, setChunkProgress] = useState<ChunkMergeProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState<HydratedQuoteState | null>(null);
  const [viewMode, setViewMode] = useState<'document' | 'pdf'>(() =>
    detectMobilePdfUnsupported() ? 'document' : 'pdf'
  );

  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onRevoked = (ev: Event) => {
      const detail = (ev as CustomEvent<{ quoteId?: string }>).detail;
      if (detail?.quoteId && detail.quoteId === quoteId) {
        setPdfBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        setHydrated(null);
        setError('Your read-only access to this quote was revoked.');
      }
    };
    window.addEventListener(QUOTE_REVOKED_EVENT, onRevoked);
    return () => window.removeEventListener(QUOTE_REVOKED_EVENT, onRevoked);
  }, [quoteId]);

  const setPricingMode = (withPricing: boolean) => {
    if (withPricing === includePricing) return;
    const next = new URLSearchParams(searchParams);
    if (withPricing) {
      next.delete('pricing');
    } else {
      next.set('pricing', 'false');
    }
    setSearchParams(next, { replace: true });
  };

  const buildPdfQueryString = useCallback(() => {
    const params = new URLSearchParams();
    if (!includePricing) params.set('pricing', 'false');
    if (includeRepName) params.set('rep', 'true');
    if (selectedOptionIds && selectedOptionIds.length > 0) {
      params.set('options', selectedOptionIds.join(','));
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }, [includePricing, includeRepName, selectedOptionIds]);

  const metaSeqRef = useRef(0);
  const pdfSeqRef = useRef(0);

  // 1. Hydrate quote metadata only when quoteId changes (never re-fetched on pricing/rep toggles)
  const loadQuoteMeta = useCallback(async (signal?: AbortSignal) => {
    if (!quoteId) {
      setError('No Quote ID provided');
      setIsLoadingMeta(false);
      setIsLoadingPdf(false);
      return;
    }
    const seq = ++metaSeqRef.current;
    setIsLoadingMeta(true);
    setError(null);
    try {
      const metaRes = await API.get(`/quotes/${encodeURIComponent(quoteId)}`, { signal });
      if (seq !== metaSeqRef.current) return;
      const d = metaRes.data;
      setHydrated({
        quoteId,
        quoteName: d.quote?.quoteName || 'Door Quote',
        customerName: d.quote?.customerName || '',
        email: d.quote?.email || '',
        phone: d.quote?.phone || '',
        address: d.quote?.address || '',
        city: d.quote?.city || '',
        province: d.quote?.province || '',
        postalCode: d.quote?.postalCode || '',
        notes: d.quote?.notes || '',
        catalogVersion: d.catalogVersion || '',
        liveTotal: Number(d.liveTotal || 0),
        savedTotal: Number(d.savedTotal || 0),
        priceDelta: Number(d.priceDelta || 0),
        catalogChanged: Boolean(d.catalogChanged),
        assignedToName: typeof d.assignedToName === 'string' ? d.assignedToName : null,
        canEdit: d.canEdit !== false,
        accessMode: typeof d.accessMode === 'string' ? d.accessMode : undefined,
        sharedByName: typeof d.sharedByName === 'string' ? d.sharedByName : null,
        options: Array.isArray(d.options) ? (d.options as PricedOptionTab[]) : [],
      });
    } catch (err: unknown) {
      const maybeAxios = err as { code?: string; name?: string; response?: { status?: number; data?: { error?: string } } };
      if (maybeAxios.code === 'ERR_CANCELED' || maybeAxios.name === 'CanceledError') return;
      if (seq !== metaSeqRef.current) return;
      if (maybeAxios.response?.status === 404) {
        setError('Quote not found or you do not have access to view it.');
      } else {
        setError(maybeAxios.response?.data?.error || 'Failed to load quote details.');
      }
      setIsLoadingPdf(false);
    } finally {
      if (seq === metaSeqRef.current) setIsLoadingMeta(false);
    }
  }, [quoteId]);

  // 2. Render PDF bytes via Cloudflare Browser Run with AbortController + sequence guard
  // Automatically switches to chunked cached rendering + client-side pdf-lib merge above PDF_CHUNK_THRESHOLD
  // (or as automatic fallback if a single-pass render times out).
  const loadPdfBytes = useCallback(async (signal?: AbortSignal) => {
    if (!quoteId || !hydrated) return;
    const seq = ++pdfSeqRef.current;
    setIsLoadingPdf(true);
    setPdfError(null);
    setChunkProgress(null);

    const activeOptionIds = (
      selectedOptionIds && selectedOptionIds.length > 0
        ? hydrated.options
            .filter((o) => Boolean(o.tabId && selectedOptionIds.includes(o.tabId)))
            .map((o) => String(o.tabId))
        : hydrated.options.map((o) => String(o.tabId || ''))
    ).filter(Boolean);

    const runChunked = async () => {
      const mergedBytes = await renderChunkedQuotePdf({
        optionIds: activeOptionIds,
        signal,
        onProgress: (p) => {
          if (seq === pdfSeqRef.current) setChunkProgress(p);
        },
        fetchChunk: async (chunkPayload) => {
          const res = await API.post(
            `/quotes/${encodeURIComponent(quoteId)}/pdf`,
            {
              ...chunkPayload,
              includePricing,
              includeRepName,
            },
            { responseType: 'arraybuffer', timeout: 60_000, signal }
          );
          return res.data as ArrayBuffer;
        },
      });
      if (seq !== pdfSeqRef.current) return;
      const mergedBuf = mergedBytes.buffer.slice(
        mergedBytes.byteOffset,
        mergedBytes.byteOffset + mergedBytes.byteLength
      ) as ArrayBuffer;
      const nextUrl = window.URL.createObjectURL(new Blob([mergedBuf], { type: 'application/pdf' }));
      setPdfBlobUrl((prev) => {
        if (prev) window.URL.revokeObjectURL(prev);
        return nextUrl;
      });
    };

    try {
      if (activeOptionIds.length > PDF_CHUNK_THRESHOLD) {
        await runChunked();
        return;
      }

      try {
        const usePost = Boolean(selectedOptionIds && selectedOptionIds.length > PDF_GET_OPTIONS_THRESHOLD);
        const pdfRes = usePost
          ? await API.post(
              `/quotes/${encodeURIComponent(quoteId)}/pdf`,
              { optionIds: selectedOptionIds, includePricing, includeRepName },
              { responseType: 'blob', timeout: 60_000, signal }
            )
          : await API.get(`/quotes/${encodeURIComponent(quoteId)}/pdf${buildPdfQueryString()}`, {
              responseType: 'blob',
              timeout: 60_000,
              signal,
            });
        if (seq !== pdfSeqRef.current) return;
        const nextUrl = window.URL.createObjectURL(new Blob([pdfRes.data], { type: 'application/pdf' }));
        setPdfBlobUrl((prev) => {
          if (prev) window.URL.revokeObjectURL(prev);
          return nextUrl;
        });
      } catch (singleErr: unknown) {
        const maybeAxios = singleErr as { code?: string; name?: string; response?: { status?: number } };
        const isTimeoutOrGateway =
          maybeAxios.code === 'ECONNABORTED' ||
          maybeAxios.response?.status === 504 ||
          maybeAxios.response?.status === 524;
        if (isTimeoutOrGateway && activeOptionIds.length > 5 && !signal?.aborted) {
          await runChunked();
          return;
        }
        throw singleErr;
      }
    } catch (err: unknown) {
      const maybeAxios = err as { code?: string; name?: string; response?: { status?: number; data?: { error?: string } } };
      if (maybeAxios.code === 'ERR_CANCELED' || maybeAxios.name === 'CanceledError') return;
      if (seq !== pdfSeqRef.current) return;
      if (maybeAxios.response?.status === 429) {
        setPdfError('PDF renderer is momentarily busy. You can still view the document below or tap Retry.');
      } else {
        setPdfError(maybeAxios.response?.data?.error || 'PDF download temporarily unavailable.');
      }
    } finally {
      if (seq === pdfSeqRef.current) {
        setIsLoadingPdf(false);
        setChunkProgress(null);
      }
    }
  }, [quoteId, hydrated, buildPdfQueryString, selectedOptionIds, includePricing, includeRepName]);

  useEffect(() => {
    const controller = new AbortController();
    void loadQuoteMeta(controller.signal);
    return () => controller.abort();
  }, [loadQuoteMeta]);

  useEffect(() => {
    if (!hydrated || error) return;
    const controller = new AbortController();
    void loadPdfBytes(controller.signal);
    return () => controller.abort();
  }, [hydrated?.quoteId, error, loadPdfBytes]);

  const loadQuoteAndPdf = useCallback(() => {
    void loadQuoteMeta();
    void loadPdfBytes();
  }, [loadQuoteMeta, loadPdfBytes]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) window.URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  const displayedOptions = useMemo(() => {
    if (!hydrated) return [];
    if (!selectedOptionIds) return hydrated.options;
    const filtered = hydrated.options.filter((opt) => Boolean(opt.tabId && selectedOptionIds.includes(opt.tabId)));
    return filtered.length > 0 ? filtered : hydrated.options;
  }, [hydrated, selectedOptionIds]);

  const displayedTotal = useMemo(() => {
    if (!hydrated) return 0;
    if (!selectedOptionIds || displayedOptions.length === hydrated.options.length) {
      return hydrated.liveTotal;
    }
    return summarizeQuoteTotals(displayedOptions).grandTotal;
  }, [hydrated, selectedOptionIds, displayedOptions]);

  const renderedHtml = useMemo(() => {
    if (!hydrated || displayedOptions.length === 0) return '';
    return renderQuoteHtml({
      quoteId: hydrated.quoteId,
      quoteName: hydrated.quoteName || undefined,
      customerName: hydrated.customerName || undefined,
      email: hydrated.email || undefined,
      phone: hydrated.phone || undefined,
      address: hydrated.address || undefined,
      city: hydrated.city || undefined,
      province: hydrated.province || undefined,
      postalCode: hydrated.postalCode || undefined,
      notes: hydrated.notes || undefined,
      catalogVersion: hydrated.catalogVersion,
      options: displayedOptions,
      grandTotal: displayedTotal,
      includePricing,
      salesRepName: includeRepName && hydrated.assignedToName ? hydrated.assignedToName : undefined,
    });
  }, [hydrated, displayedOptions, displayedTotal, includePricing, includeRepName]);

  const handleDownload = () => {
    if (!quoteId || !pdfBlobUrl) return;
    const safeName = (hydrated?.quoteName || hydrated?.customerName || quoteId.slice(0, 8)).replace(
      /[^A-Za-z0-9_-]/g,
      '_'
    );
    const prefix = includePricing ? 'Quote' : 'TechSpecs';
    const link = document.createElement('a');
    link.href = pdfBlobUrl;
    link.setAttribute('download', `${prefix}_${safeName}.pdf`);
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleOpenNativePdf = () => {
    if (!quoteId) return;
    if (pdfBlobUrl) {
      window.open(pdfBlobUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (selectedOptionIds && selectedOptionIds.length > PDF_GET_OPTIONS_THRESHOLD) {
      setPdfError('Selected subset exceeds URL limit — wait for PDF generation or tap Retry PDF.');
      return;
    }
    const url = `/api/quotes/${encodeURIComponent(quoteId)}/pdf${buildPdfQueryString()}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handlePrint = () => {
    if (viewMode === 'pdf' && iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.print();
      return;
    }
    // On mobile/document view, open the real PDF for native print / AirPrint
    handleOpenNativePdf();
  };

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background p-4">
        <div className="p-6 sm:p-8 bg-card border border-destructive/30 rounded-2xl shadow-lg max-w-lg w-full text-center space-y-4">
          <AlertTriangle className="h-12 w-12 text-amber-500 mx-auto" />
          <h2 className="text-xl sm:text-2xl font-bold text-foreground">Quote Rendering Issue</h2>
          <p className="text-muted-foreground text-sm">{error}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button onClick={loadQuoteAndPdf}>
              <RefreshCw className="w-4 h-4 mr-2" /> Retry
            </Button>
            <Button onClick={() => navigate('/dashboard')} variant="outline">
              Back to Dashboard
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const showFullSpinner = isLoadingMeta || (viewMode === 'pdf' && isLoadingPdf && !pdfBlobUrl);

  if (showFullSpinner) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-4 space-y-5">
        <div className="w-16 h-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center shadow-sm">
          <Loader2 className="w-8 h-8 text-primary animate-spin" />
        </div>
        <div className="text-center space-y-2">
          <h2 className="text-lg sm:text-xl font-bold text-foreground">Rendering Latest Quote PDF</h2>
          <p className="text-sm text-muted-foreground animate-pulse">
            {chunkProgress
              ? chunkProgress.phase === 'merging'
                ? `Merging ${chunkProgress.totalChunks} PDF sections & numbering pages...`
                : `Rendering section ${Math.min(chunkProgress.completedChunks + 1, chunkProgress.totalChunks)} of ${chunkProgress.totalChunks}...`
              : 'Calculating live catalog prices and building vector drawings...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-dvh w-full max-w-full overflow-hidden bg-muted">
      {/* Responsive Top Bar Navigation */}
      <header className="bg-card border-b border-border px-3 sm:px-6 py-2.5 sm:py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 shrink-0 shadow-xs z-10 w-full">
        {/* Row 1: Title + Back on mobile */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => navigate('/dashboard')}
              className="lg:hidden shrink-0"
              aria-label="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div className="hidden sm:flex w-9 h-9 rounded-lg bg-primary/10 items-center justify-center border border-primary/20 shrink-0">
              <FileText className="text-primary w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-sm sm:text-base text-foreground leading-tight truncate">
                {hydrated?.quoteName || 'Quote Preview'}
              </h1>
              <p className="text-[11px] sm:text-xs text-muted-foreground font-mono truncate">
                #{quoteId?.substring(0, 8).toUpperCase()} &bull; {hydrated?.catalogVersion} &bull;{' '}
                {includePricing ? 'Pricing' : 'No Pricing'}
              </p>
            </div>
          </div>

          {/* Primary Download Button always reachable on mobile top-right */}
          <div className="flex items-center gap-1.5 lg:hidden shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={handleOpenNativePdf}
              disabled={isLoadingPdf && !pdfBlobUrl}
              className="h-8 px-2.5 text-xs"
              title="Open native multi-page PDF"
            >
              {isLoadingPdf && !pdfBlobUrl ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5" />
              )}
              <span className="ml-1 hidden xs:inline">Open PDF</span>
            </Button>
            <Button
              size="sm"
              onClick={handleDownload}
              disabled={!pdfBlobUrl}
              className="h-8 px-2.5 text-xs font-semibold"
            >
              {isLoadingPdf && !pdfBlobUrl ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span className="ml-1">PDF</span>
            </Button>
          </div>
        </div>

        {/* Row 2 (mobile) / Right Side (desktop): Mode toggles + Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Pricing / No Pricing Pill Switcher */}
          <div className="inline-flex items-center rounded-full bg-muted border border-border p-0.5">
            <button
              type="button"
              onClick={() => setPricingMode(true)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 sm:px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
                includePricing
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <DollarSign className="w-3.5 h-3.5" /> Pricing
            </button>
            <button
              type="button"
              onClick={() => setPricingMode(false)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 sm:px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
                !includePricing
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <FileText className="w-3.5 h-3.5" /> No Pricing
            </button>
          </div>

          {/* View Mode Switcher: Responsive Multi-Page Document vs Embedded PDF */}
          <div className="inline-flex items-center rounded-full bg-muted border border-border p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('document')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                viewMode === 'document'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              title="Responsive multi-page scrollable view (recommended on phones)"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Scroll View</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('pdf')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                viewMode === 'pdf'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              title="Embedded desktop PDF viewer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>PDF Frame</span>
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate('/dashboard')}
            className="hidden lg:inline-flex h-9"
          >
            <ArrowLeft className="w-4 h-4 mr-1.5" /> Dashboard
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/calculator?quoteId=${quoteId}`)}
            className="h-8 lg:h-9 text-xs sm:text-sm"
          >
            {hydrated && !hydrated.canEdit ? (
              <Eye className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5" />
            ) : (
              <Pencil className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5" />
            )}
            <span>{hydrated && !hydrated.canEdit ? 'View Read-Only' : 'Edit'}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handlePrint}
            className="hidden sm:inline-flex h-8 lg:h-9 text-xs sm:text-sm"
          >
            <Printer className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5" /> Print
          </Button>
          <Button
            size="sm"
            onClick={handleDownload}
            disabled={!pdfBlobUrl}
            className="hidden lg:inline-flex h-9 font-semibold"
          >
            {isLoadingPdf && !pdfBlobUrl ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
            ) : (
              <Download className="w-4 h-4 mr-1.5" />
            )}
            Download PDF
          </Button>
        </div>
      </header>

      {/* Read-only access banner for shared viewers */}
      {hydrated && !hydrated.canEdit && (
        <div className="bg-primary/10 border-b border-primary/25 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-foreground shrink-0">
          <span className="flex items-center gap-2">
            <Eye className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>
              <strong>Read-only access</strong>
              {hydrated.accessMode === 'chat_readonly'
                ? ` — Shared with you${hydrated.sharedByName ? ` by ${hydrated.sharedByName}` : ''} via Team Chat.`
                : ' — You have view-only access to this quote.'}
            </span>
          </span>
        </div>
      )}

      {/* Price Delta Banner (stacks cleanly on mobile) */}
      {includePricing && hydrated?.catalogChanged && Math.abs(hydrated.priceDelta) >= 0.01 && (
        <div className="bg-amber-950/95 border-b border-amber-500/40 px-3 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-amber-100 text-xs sm:text-sm shrink-0">
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              Repriced live to Catalog <strong>{hydrated.catalogVersion}</strong>: previously{' '}
              <strong>${hydrated.savedTotal.toFixed(2)}</strong> &rarr; now{' '}
              <strong>${hydrated.liveTotal.toFixed(2)}</strong> (
              {hydrated.priceDelta > 0
                ? `+$${hydrated.priceDelta.toFixed(2)}`
                : `-$${Math.abs(hydrated.priceDelta).toFixed(2)}`}
              ).
            </span>
          </div>
          {hydrated.canEdit && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate(`/calculator?quoteId=${quoteId}`)}
              className="bg-amber-900/50 border-amber-400/60 text-amber-100 hover:bg-amber-500 hover:text-black font-semibold h-7 text-xs shrink-0 self-start sm:self-auto"
            >
              Review in Calculator
            </Button>
          )}
        </div>
      )}

      {/* Expired Option Subset Token Warning */}
      {expiredSelToken && (
        <div className="bg-amber-500/15 border-b border-amber-500/35 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100 shrink-0">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            Your selected subset of line items expired in this browser tab, so all line items are shown. Re-export from the Calculator to filter options.
          </span>
          <Button size="xs" variant="outline" onClick={() => navigate(`/calculator?quoteId=${quoteId}`)} className="shrink-0">
            Open Calculator
          </Button>
        </div>
      )}

      {/* Non-blocking PDF render warning (Document View still works!) */}
      {pdfError && (
        <div className="bg-destructive/10 border-b border-destructive/30 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs text-destructive shrink-0">
          <span>{pdfError}</span>
          <Button size="xs" variant="outline" onClick={() => void loadPdfBytes()}>
            <RefreshCw className="w-3 h-3 mr-1" /> Retry PDF
          </Button>
        </div>
      )}

      {/* Main Viewer Area */}
      {viewMode === 'document' ? (
        <div className="flex-1 min-h-0 w-full flex flex-col bg-muted/80">
          {renderedHtml ? (
            <>
              <div className="flex-1 min-h-0 w-full">
                <QuoteDocumentSandboxedFrame html={renderedHtml} />
              </div>
              <div className="shrink-0 border-t border-border bg-card/95 backdrop-blur-sm px-3 py-2 flex flex-wrap items-center justify-center gap-2">
                <Button variant="outline" size="sm" onClick={handleOpenNativePdf} disabled={isLoadingPdf && !pdfBlobUrl}>
                  <ExternalLink className="w-4 h-4 mr-1.5" /> Open Full Native PDF
                </Button>
                <Button size="sm" onClick={handleDownload} disabled={!pdfBlobUrl}>
                  <Download className="w-4 h-4 mr-1.5" /> Download PDF File
                </Button>
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              No quote options available to display.
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 w-full bg-gray-200 dark:bg-zinc-900 p-2 sm:p-4 md:p-6 overflow-hidden flex justify-center shadow-inner">
          {pdfBlobUrl ? (
            <div className="w-full max-w-[1600px] h-full shadow-2xl rounded-sm overflow-hidden bg-white ring-1 ring-black/5">
              <iframe ref={iframeRef} src={pdfBlobUrl} className="w-full h-full border-none" title="Quote PDF" />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <span>Preparing PDF document...</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
