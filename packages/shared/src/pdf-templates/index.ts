import type { PricedOptionTab, PriceBreakdown, QuoteConfig } from '../pricing/types';
import { summarizeQuoteTotals } from '../pricing/index';
import { PDF_VALIDITY_TEXT } from '../contracts/index';
import { renderDoorSvg, renderSharedDoorSvgDefs } from '../svg/renderDoorSvg';
import { CCWD_LOGO_DATA_URI } from './logoDataUri';
import {
  computeRso,
  formatArchitecturalInches,
  getRetractableScreenDimensions,
  parseGlazingSpec,
} from '../catalog/helpers';

export const PDF_TEMPLATE_VERSION = '2026.7';
export { PDF_VALIDITY_TEXT };

export const PDF_FOOTER_TEMPLATE = `
  <div style="width: 100%; padding: 0 24px 6px 24px; box-sizing: border-box; font-size: 9.5px; font-family: system-ui, -apple-system, sans-serif; color: #64748b; display: flex; align-items: flex-end; justify-content: space-between; gap: 12px;">
    <div style="width: 115px; flex-shrink: 0;"></div>
    <div style="flex: 1; text-align: center; padding-top: 4px; color: #64748b; white-space: nowrap;">
      ${PDF_VALIDITY_TEXT}
    </div>
    <div style="width: 115px; flex-shrink: 0; text-align: right; color: #888;">
      <div style="display: inline-block; padding: 4px 10px 0 10px; border-top: 3px solid #2c4a52; white-space: nowrap;">
        Page <span class="pageNumber"></span> of <span class="totalPages"></span>
      </div>
    </div>
  </div>
`;

export interface RenderQuotePdfInput {
  quoteId: string;
  quoteName?: string;
  date?: string;
  customerName?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  notes?: string;
  catalogVersion: string;
  options: PricedOptionTab[];
  grandTotal: number;
  includePricing?: boolean;
  /** Optional live sales rep full name rendered inside HTML (enters PDF cache key). */
  salesRepName?: string;
  /** Optional live HST rate (defaults to 0.13 -> 13%). */
  hstRate?: number;
  /** Optional chunked PDF parameters for large (20..100 option) quotes merged via pdf-lib. */
  chunkIndex?: number;
  totalChunks?: number;
  optionOffset?: number;
  totalOptionsCount?: number;
  suppressFooter?: boolean;
  /** Complete list of options for the Final Price Summary page when rendering the closing chunk. */
  summaryOptions?: PricedOptionTab[];
}

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(n: number | undefined): string {
  const safe = Number.isFinite(n) ? Number(n) : 0;
  return `$${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatPercentLabel(pct: number): string {
  const rounded = round2(pct);
  return `${Number(rounded.toFixed(2))}%`;
}

function getDiscountPercentLabel(
  config: Pick<QuoteConfig, 'discountType' | 'discountValue'>,
  pb: Pick<PriceBreakdown, 'subtotal' | 'surchargeAmount' | 'discountAmount'>
): string | null {
  if (pb.discountAmount <= 0) return null;
  if (config.discountType === 'percent' && config.discountValue > 0) {
    return formatPercentLabel(config.discountValue);
  }
  const base = pb.subtotal + pb.surchargeAmount;
  if (base > 0) {
    return formatPercentLabel((pb.discountAmount / base) * 100);
  }
  return null;
}

function getSurchargePercentLabel(
  config: Pick<QuoteConfig, 'surchargeType' | 'surchargeValue'>,
  pb: Pick<PriceBreakdown, 'surchargeAmount'>
): string | null {
  if (pb.surchargeAmount <= 0) return null;
  if (config.surchargeType === 'percent' && config.surchargeValue > 0) {
    return formatPercentLabel(config.surchargeValue);
  }
  return null;
}

const PRECOMPILED_PDF_CSS = `
  @page { size: A4; margin: 20px 20px 46px 20px; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Outfit', 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
    background: #ffffff;
    color: #1a1a1a;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    line-height: 1.45;
  }
  .doc-root { max-width: 850px; margin: 0 auto; background: #ffffff; }
  .hero {
    position: relative;
    background: linear-gradient(135deg, #2c4a52 0%, #1e3339 100%);
    color: #ffffff;
    padding: 40px 44px 48px 44px;
    overflow: hidden;
  }
  .hero-glow {
    position: absolute;
    top: -30px;
    right: -30px;
    width: 240px;
    height: 240px;
    border-radius: 9999px;
    background: radial-gradient(circle, rgba(144,221,240,0.22) 0%, rgba(144,221,240,0) 70%);
  }
  .hero-top { display: flex; justify-content: space-between; align-items: flex-start; position: relative; z-index: 2; }
  .badge-row { display: flex; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
  .badge {
    padding: 4px 12px;
    background: rgba(255,255,255,0.12);
    border: 1px solid rgba(255,255,255,0.22);
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #ffffff;
  }
  .badge-accent { color: #90ddf0; }
  .hero h1 { font-size: 40px; font-weight: 800; letter-spacing: -0.02em; margin-top: 2px; }
  .hero-meta { text-align: right; }
  .hero-id { font-size: 26px; font-weight: 700; letter-spacing: -0.01em; }
  .hero-date { font-size: 12px; color: rgba(255,255,255,0.72); text-transform: uppercase; letter-spacing: 0.1em; margin-top: 4px; }
  .hero-rep { font-size: 12px; color: rgba(255,255,255,0.9); font-weight: 600; margin-top: 6px; }
  .hero-cards { display: flex; gap: 20px; margin-top: 28px; position: relative; z-index: 2; }
  .customer-card {
    flex: 1;
    padding: 20px 22px;
    background: rgba(0,0,0,0.24);
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 16px;
  }
  .customer-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.12em; color: rgba(255,255,255,0.55); font-weight: 600; margin-bottom: 4px; }
  .customer-name { font-size: 22px; font-weight: 700; margin-bottom: 8px; }
  .customer-line { font-size: 13px; color: rgba(255,255,255,0.85); margin-top: 4px; display: flex; gap: 16px; flex-wrap: wrap; }
  .logo-card {
    width: 210px;
    padding: 16px;
    background: rgba(0,0,0,0.24);
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .logo-card img { max-width: 100%; max-height: 92px; object-fit: contain; border-radius: 6px; }
  .section { padding: 28px 44px; }
  .notes-top-section { padding: 20px 44px 4px 44px; }
  .notes-top-section .notes-pass { margin-bottom: 0; }
  .notes-pass-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    border-bottom: 1px solid #f1f5f9;
    padding-bottom: 8px;
    margin-bottom: 10px;
    break-after: avoid;
    page-break-after: avoid;
  }
  .notes-pass-title-group { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .notes-pass-icon {
    width: 20px;
    height: 20px;
    border-radius: 6px;
    background: #2c4a52;
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .notes-pass-title {
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #2c4a52;
  }
  .notes-pass-tag {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 9999px;
    background: #f1f5f9;
    border: 1px solid #e2e8f0;
    color: #475569;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    white-space: nowrap;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  .notes-pass-text {
    font-size: 12.5px;
    line-height: 1.55;
    color: #1e293b;
    overflow-wrap: anywhere;
    word-break: break-word;
    orphans: 3;
    widows: 3;
  }
  .notes-para { margin: 0; }
  .notes-para + .notes-para { margin-top: 4px; }
  .notes-gap { height: 7px; }
  .notes-bullet {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin-top: 4px;
  }
  .notes-bullet:first-child { margin-top: 0; }
  .notes-dot {
    width: 5px;
    height: 5px;
    border-radius: 9999px;
    background: #2c4a52;
    margin-top: 7px;
    flex-shrink: 0;
  }
  /* Horizontal Boarding Pass (full-width notes when concise/medium) */
  .notes-pass--horizontal {
    display: flex;
    align-items: stretch;
    width: 100%;
    margin-bottom: 16px;
    background: #ffffff;
  }
  .notes-pass-main {
    flex: 1;
    min-width: 0;
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-right: none;
    border-radius: 16px 0 0 16px;
    padding: 16px 20px;
  }
  .notes-pass-tear-v {
    position: relative;
    width: 18px;
    flex-shrink: 0;
    background: linear-gradient(90deg, #ffffff 0%, #ffffff 50%, #fafcfd 50%, #fafcfd 100%);
    border-top: 1px solid #e5e7eb;
    border-bottom: 1px solid #e5e7eb;
    display: flex;
    justify-content: center;
    padding: 14px 0;
  }
  .notes-pass-tear-v-line {
    height: 100%;
    border-left: 1.5px dashed #cbd5e1;
  }
  .notes-notch-top,
  .notes-notch-bottom {
    position: absolute;
    left: 0;
    width: 18px;
    height: 10px;
    display: block;
    pointer-events: none;
  }
  .notes-notch-top { top: -1px; }
  .notes-notch-bottom { bottom: -1px; }
  .notes-pass-stub-v {
    width: 214px;
    flex-shrink: 0;
    background: #fafcfd;
    border: 1px solid #e5e7eb;
    border-left: none;
    border-radius: 0 16px 16px 0;
    padding: 14px 18px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 10px;
  }
  .stub-meta-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
  }
  /* Vertical Boarding Pass (narrow two-col option notes & very long flowable notes) */
  .notes-pass--vertical {
    width: 100%;
    margin-bottom: 16px;
    background: #ffffff;
  }
  .notes-pass-body {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-bottom: none;
    border-radius: 16px 16px 0 0;
    padding: 16px 20px 12px 20px;
  }
  .notes-pass-footer {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .notes-pass-tear-h {
    position: relative;
    height: 18px;
    background: linear-gradient(180deg, #ffffff 0%, #ffffff 50%, #fafcfd 50%, #fafcfd 100%);
    border-left: 1px solid #e5e7eb;
    border-right: 1px solid #e5e7eb;
    display: flex;
    align-items: center;
    padding: 0 16px;
  }
  .notes-pass-tear-h-line {
    width: 100%;
    border-top: 1.5px dashed #cbd5e1;
  }
  .notes-notch-left,
  .notes-notch-right {
    position: absolute;
    top: 0;
    width: 10px;
    height: 18px;
    display: block;
    pointer-events: none;
  }
  .notes-notch-left { left: -1px; }
  .notes-notch-right { right: -1px; }
  .notes-pass-stub-h {
    background: #fafcfd;
    border: 1px solid #e5e7eb;
    border-top: none;
    border-radius: 0 0 16px 16px;
    padding: 10px 20px 12px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .stub-val { font-size: 12px; font-weight: 700; color: #0f172a; margin-top: 1px; line-height: 1.3; overflow-wrap: anywhere; }
  .stub-sub { font-size: 10.5px; color: #64748b; margin-top: 2px; }
  .stub-mono { font-variant-numeric: tabular-nums; }
  .stub-right { text-align: right; flex-shrink: 0; }
  .stub-barcode { width: 100%; color: #1e3339; }
  .stub-barcode-h { flex: 1; min-width: 96px; max-width: 190px; }
  .stub-barcode svg { display: block; width: 100%; height: 26px; }
  .option-header {
    background: linear-gradient(90deg, #2c4a52 0%, #1e3339 100%);
    border-radius: 14px;
    padding: 14px 20px;
    margin-bottom: 20px;
    display: flex;
    align-items: center;
    gap: 14px;
    color: #ffffff;
  }
  .option-num {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: rgba(255,255,255,0.16);
    border: 1px solid rgba(255,255,255,0.24);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 18px;
    font-weight: 800;
  }
  .option-title { font-size: 17px; font-weight: 700; }
  .option-sub { font-size: 11px; color: #90ddf0; text-transform: uppercase; letter-spacing: 0.1em; font-weight: 600; }
  .preview-card {
    background: #ece8e8;
    border-radius: 20px;
    padding: 20px;
    border: 1px solid rgba(0,0,0,0.06);
    margin-bottom: 22px;
  }
  .preview-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: #64748b; text-align: center; margin-bottom: 12px; }
  .preview-stage {
    background: #ffffff;
    border-radius: 14px;
    padding: 18px;
    border: 1px solid #e2e8f0;
    text-align: center;
  }
  .outside-pill {
    display: inline-block;
    margin-top: 10px;
    background: #111827;
    color: #ffffff;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    padding: 6px 14px;
    border-radius: 9999px;
  }
  .two-col { display: grid; grid-template-columns: 7fr 5fr; gap: 20px; align-items: start; }
  .single-col { display: block; }
  .card {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 16px;
    padding: 18px 20px;
    margin-bottom: 16px;
  }
  .card-title { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; color: #2c4a52; margin-bottom: 12px; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; }
  .spec-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; font-size: 12.5px; }
  .spec-grid-wide { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px 18px; font-size: 12.5px; }
  .spec-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; font-weight: 600; }
  .spec-val { font-size: 13px; font-weight: 600; color: #0f172a; margin-top: 2px; }
  .price-row { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; padding: 6px 0; border-bottom: 1px dashed #e2e8f0; }
  .price-row:last-child { border-bottom: none; }
  .price-row.muted { color: #475569; }
  .price-row.subtotal-divider { border-top: 1px solid #cbd5e1; padding-top: 8px; margin-top: 4px; color: #0f172a; }
  .price-row.discount-row { color: #047857; font-weight: 600; }
  .price-row.surcharge-row { color: #b91c1c; font-weight: 600; }
  .price-row.total-row { font-size: 18px; font-weight: 800; color: #2c4a52; padding-top: 10px; border-top: 2px solid #2c4a52; margin-top: 6px; }
  .summary-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .summary-table th { text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; padding: 0 8px 10px 8px; border-bottom: 1px solid #e2e8f0; }
  .summary-table th.num, .summary-table td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .summary-table td { padding: 10px 8px; border-bottom: 1px dashed #e2e8f0; vertical-align: middle; }
  .summary-table tr { break-inside: avoid; page-break-inside: avoid; }
  .summary-table tr:last-child td { border-bottom: none; }
  .summary-idx { width: 32px; color: #64748b; font-weight: 700; }
  .summary-item-name { font-weight: 700; color: #0f172a; }
  .summary-item-meta { font-size: 11px; color: #64748b; margin-top: 2px; }
  .summary-item-price { font-weight: 700; color: #0f172a; font-size: 13.5px; }
  .summary-totals-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 16px 20px; margin-top: 16px; }
  .grand-banner {
    background: linear-gradient(135deg, #2c4a52 0%, #1e3339 100%);
    color: #ffffff;
    border-radius: 18px;
    padding: 24px 28px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 16px;
  }
  .grand-label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.12em; color: #90ddf0; font-weight: 700; }
  .grand-val { font-size: 32px; font-weight: 800; font-variant-numeric: tabular-nums; }
  .validity-screen-only { text-align: center; font-size: 11px; color: #64748b; padding: 20px 44px 28px; border-top: 1px solid #f1f5f9; }
  @media print { .validity-screen-only { display: none; } }
  .no-break { page-break-inside: avoid; break-inside: avoid; }
  .page-break { page-break-before: always; break-before: page; }
`;

function formatInstallType(type: string): string {
  if (type === 'brick') return 'Brick-to-Brick';
  if (type === 'stud') return 'Stud-to-Stud';
  return 'Retrofit';
}

function renderSpecCell(label: string, value: string): string {
  return `<div><div class="spec-label">${escapeHtml(label)}</div><div class="spec-val">${escapeHtml(value)}</div></div>`;
}

/** Deterministic crisp vector SVG barcode seeded from quote/option metadata (zero JS, strict-CSP safe). */
function renderTicketBarcodeSvg(seed: string): string {
  let n = 7;
  for (let i = 0; i < seed.length; i++) {
    n = (n * 31 + seed.charCodeAt(i)) % 2_147_483_647;
  }
  const rects: string[] = [];
  let x = 0;
  while (x < 200) {
    n = (n * 16_807) % 2_147_483_647;
    const w = 1 + (n % 3);
    n = (n * 16_807) % 2_147_483_647;
    const gap = 1 + (n % 3);
    rects.push(`<rect x="${x}" y="0" width="${w}" height="28" fill="currentColor" />`);
    x += w + gap;
  }
  return `<svg class="pdf-ticket-barcode" viewBox="0 0 200 28" preserveAspectRatio="none" aria-hidden="true">${rects.join('')}</svg>`;
}

/** Formats raw multi-line notes cleanly onto the card surface without nested boxes. */
function renderNotesBodyHtml(rawNotes: string): string {
  const lines = rawNotes.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let previousBlank = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (blocks.length > 0 && !previousBlank) {
        blocks.push('<div class="notes-gap"></div>');
        previousBlank = true;
      }
      continue;
    }
    previousBlank = false;
    const bulletMatch = trimmed.match(/^(?:[-•*▪])\s+(.+)$/);
    if (bulletMatch) {
      blocks.push(
        `<div class="notes-bullet"><span class="notes-dot"></span><span>${escapeHtml(bulletMatch[1])}</span></div>`
      );
    } else {
      blocks.push(`<p class="notes-para">${escapeHtml(trimmed)}</p>`);
    }
  }

  return `<div class="notes-pass-text">${blocks.join('')}</div>`;
}

interface RenderNotesPassInput {
  title: string;
  tag: string;
  notes: string;
  barcodeSeed: string;
  shortId: string;
  displayDate: string;
  salesRepName?: string;
  allowHorizontal: boolean;
}

function renderNotesPass(opts: RenderNotesPassInput): string {
  const trimmed = opts.notes.trim();
  if (!trimmed) return '';

  const lineCount = trimmed.replace(/\r\n/g, '\n').split('\n').length;
  const isLongNote = trimmed.length > 480 || lineCount > 6;
  const useHorizontal = opts.allowHorizontal && !isLongNote;
  const repName = (opts.salesRepName || '').trim();
  const barcodeSvg = renderTicketBarcodeSvg(opts.barcodeSeed);
  const notesBodyHtml = renderNotesBodyHtml(trimmed);

  const headerHtml = `<div class="notes-pass-head">
    <div class="notes-pass-title-group">
      <span class="notes-pass-icon">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="16" y1="13" x2="8" y2="13"></line>
          <line x1="16" y1="17" x2="8" y2="17"></line>
        </svg>
      </span>
      <span class="notes-pass-title">${escapeHtml(opts.title)}</span>
    </div>
    <span class="notes-pass-tag">${escapeHtml(opts.tag)}</span>
  </div>`;

  if (useHorizontal) {
    const stubMetaHtml = repName
      ? `<div class="stub-meta-row">
          <div style="min-width: 0;">
            <div class="spec-label">Prepared By</div>
            <div class="stub-val">${escapeHtml(repName)}</div>
          </div>
          <div class="stub-right">
            <div class="spec-label">Issued</div>
            <div class="stub-val stub-mono">${escapeHtml(opts.displayDate)}</div>
          </div>
        </div>`
      : `<div class="stub-meta-row">
          <div>
            <div class="spec-label">Quote Ref</div>
            <div class="stub-val stub-mono">#${escapeHtml(opts.shortId)}</div>
          </div>
          <div class="stub-right">
            <div class="spec-label">Issued</div>
            <div class="stub-val stub-mono">${escapeHtml(opts.displayDate)}</div>
          </div>
        </div>`;

    return `<div class="notes-pass notes-pass--horizontal no-break">
      <div class="notes-pass-main">
        ${headerHtml}
        ${notesBodyHtml}
      </div>
      <div class="notes-pass-tear-v">
        <svg class="notes-notch-top" viewBox="0 0 18 10" aria-hidden="true">
          <path d="M -0.5 -1 L -0.5 0 A 9 9 0 0 0 18.5 0 L 18.5 -1 Z" fill="#ffffff"></path>
          <path d="M 0.5 0.5 A 8.5 8.5 0 0 0 17.5 0.5" fill="none" stroke="#e5e7eb" stroke-width="1"></path>
        </svg>
        <div class="notes-pass-tear-v-line"></div>
        <svg class="notes-notch-bottom" viewBox="0 0 18 10" aria-hidden="true">
          <path d="M -0.5 11 L -0.5 10 A 9 9 0 0 1 18.5 10 L 18.5 11 Z" fill="#ffffff"></path>
          <path d="M 0.5 9.5 A 8.5 8.5 0 0 1 17.5 9.5" fill="none" stroke="#e5e7eb" stroke-width="1"></path>
        </svg>
      </div>
      <div class="notes-pass-stub-v">
        ${stubMetaHtml}
        <div class="stub-barcode">${barcodeSvg}</div>
      </div>
    </div>`;
  }

  const verticalStubRightHtml = repName
    ? `<div class="stub-right">
        <div class="spec-label">Prepared By</div>
        <div class="stub-val">${escapeHtml(repName)}</div>
        <div class="stub-sub stub-mono">${escapeHtml(opts.displayDate)}</div>
      </div>`
    : `<div class="stub-right">
        <div class="spec-label">Quote Ref</div>
        <div class="stub-val stub-mono">#${escapeHtml(opts.shortId)}</div>
        <div class="stub-sub stub-mono">${escapeHtml(opts.displayDate)}</div>
      </div>`;

  return `<div class="notes-pass notes-pass--vertical${isLongNote ? '' : ' no-break'}">
    <div class="notes-pass-body">
      ${headerHtml}
      ${notesBodyHtml}
    </div>
    <div class="notes-pass-footer">
      <div class="notes-pass-tear-h">
        <svg class="notes-notch-left" viewBox="0 0 10 18" aria-hidden="true">
          <path d="M -1 -0.5 L 0 -0.5 A 9 9 0 0 1 0 18.5 L -1 18.5 Z" fill="#ffffff"></path>
          <path d="M 0.5 0.5 A 8.5 8.5 0 0 1 0.5 17.5" fill="none" stroke="#e5e7eb" stroke-width="1"></path>
        </svg>
        <div class="notes-pass-tear-h-line"></div>
        <svg class="notes-notch-right" viewBox="0 0 10 18" aria-hidden="true">
          <path d="M 11 -0.5 L 10 -0.5 A 9 9 0 0 0 10 18.5 L 11 18.5 Z" fill="#ffffff"></path>
          <path d="M 9.5 0.5 A 8.5 8.5 0 0 0 9.5 17.5" fill="none" stroke="#e5e7eb" stroke-width="1"></path>
        </svg>
      </div>
      <div class="notes-pass-stub-h">
        <div class="stub-barcode stub-barcode-h">${barcodeSvg}</div>
        ${verticalStubRightHtml}
      </div>
    </div>
  </div>`;
}

function renderOptionBlock(
  opt: PricedOptionTab,
  idx: number,
  totalOptions: number,
  includePricing: boolean,
  hstPctLabel: string,
  shortId: string,
  displayDate: string,
  salesRepName?: string,
  suppressLeadingBreak = false
): string {
  const c = opt.config;
  const pb = opt.priceBreakdown;
  const rso = computeRso(c);
  const glazingSpec = parseGlazingSpec(c.selectedGlazing);
  const activeW = rso.activeW;
  const activeH = rso.activeH;
  const operationLabel = c.panels === '4' ? 'Bi-Part' : c.operation === 'right' ? 'Right' : 'Left';

  const doorSvg = renderDoorSvg(c, {
    idPrefix: `opt-${idx}`,
    showDimensions: true,
    includeShadow: false,
    standaloneDefs: false,
    sharedDefsPrefix: 'pdf-door-shared',
  });

  const addons: string[] = [];
  if (c.davinci) addons.push('DaVinci Package');
  if (c.tuttonero) addons.push('Tutto Nero Package');
  if (c.keylock) addons.push('Key Lock');
  if (c.kicklock) addons.push('Kick Lock');
  if (c.topbolt) addons.push('Top Bolt');
  if (c.petmesh) addons.push('Pet Mesh Screen');
  if (c.selectedLock) addons.push(`Lockset: ${c.selectedLock}`);
  if (c.miniBlinds !== 'none') addons.push(`Mini Blinds (${c.miniBlinds})`);
  if (c.grillStyle !== 'none') addons.push(`Grills: ${c.grillStyle} (${c.grillCols}×${c.grillRows})`);
  if (c.hasRetractableScreen) {
    const screenDims = getRetractableScreenDimensions(c);
    addons.push(
      `Retractable Screen (${formatArchitecturalInches(screenDims.operableW)} × ${formatArchitecturalInches(screenDims.heightH)}, ${screenDims.sqft} sq ft${
        c.discountRetractableScreen === false ? ', discount excluded' : ''
      })`
    );
  }

  // Build Door Specifications cells — omit unselected options (zero "None" placeholder rows)
  const specCells: string[] = [
    renderSpecCell('Series & Panels', `${c.activeSeries} (${c.panels} Panels)`),
    renderSpecCell(
      'Dimensions',
      `${formatArchitecturalInches(activeW)} W × ${formatArchitecturalInches(activeH)} H (${c.isCustom ? 'Custom' : 'Standard'})`
    ),
    renderSpecCell(
      'Door RSO Requirements',
      `${formatArchitecturalInches(rso.doorRsoW)} W × ${formatArchitecturalInches(rso.doorRsoH)} H`
    ),
  ];

  if (rso.hasExtras) {
    specCells.push(
      renderSpecCell(
        'Total Unit RSO',
        `${formatArchitecturalInches(rso.unitRsoW)} W × ${formatArchitecturalInches(rso.unitRsoH)} H${
          rso.isShapedTransomEstimate ? ' (est.)' : ''
        }`
      )
    );
  }

  specCells.push(renderSpecCell('Project Type', c.projectType === 'new' ? 'New Construction' : 'Renovation'));

  if (c.projectType === 'renovation') {
    specCells.push(renderSpecCell('Installation', formatInstallType(c.installationType)));
  } else if (c.includeNewConstructionInstall) {
    specCells.push(
      renderSpecCell(
        'Installation',
        c.isLongDistanceInstall ? 'Long-Distance Installation' : 'New Construction Installation'
      )
    );
  }

  specCells.push(renderSpecCell('Operation / Qty', `${operationLabel} • Qty ${c.doorQuantity}`));
  specCells.push(renderSpecCell('Exterior Color', c.exteriorColor));
  specCells.push(renderSpecCell('Interior Color', c.interiorColor));
  specCells.push(renderSpecCell('Frame Depth', `${c.frameDepth}"`));
  specCells.push(renderSpecCell('Glazing Package', glazingSpec.glazingPackage));
  specCells.push(renderSpecCell('Low-E', glazingSpec.glazingLowE));
  specCells.push(renderSpecCell('Glass Strength', glazingSpec.glassStrength));

  const hasBrickmold = Boolean(c.brickmold && c.brickmold !== '0');
  const hasJamb = Boolean(c.jambExtension && c.jambExtension !== '0' && c.jambExtension !== 0);
  if (hasBrickmold || hasJamb) {
    const parts: string[] = [];
    if (hasBrickmold) parts.push(`Brickmold: ${c.brickmold}`);
    if (hasJamb) parts.push(`Jamb: ${c.jambExtension}`);
    specCells.push(renderSpecCell('Brickmold / Jamb', parts.join(' • ')));
  }

  if (rso.hasTransom) {
    const isShaped = Boolean(c.transomShape && c.transomShape !== 'rectangular');
    const spanLabel =
      c.sideliteQuantity > 0 ? (c.transomSpan === 'full-unit' ? 'Full Unit' : 'Door Only') : '';
    const transomSummary = isShaped
      ? `${c.transomShape} • ${c.transomSize} sq ft (${c.transomGlass})`
      : `${formatArchitecturalInches(rso.transomH)} H (${Math.ceil((rso.transomW * rso.transomH) / 144)} sq ft${
          spanLabel ? `, ${spanLabel}` : ''
        }, ${c.transomGlass})`;
    specCells.push(renderSpecCell('Transom', transomSummary));
  }

  if (c.sideliteQuantity > 0) {
    const sideLabel = c.sideliteQuantity === 2 ? 'Both Sides' : c.sidelitePosition;
    const widthLabel = formatArchitecturalInches(rso.oneSideliteW);
    const hasExplicitWidth =
      c.sideliteWidthInches !== undefined && c.sideliteWidthInches !== null && Number(c.sideliteWidthInches) > 0;
    const sideliteSummary = hasExplicitWidth
      ? `${c.sideliteQuantity} × ${widthLabel} W (${rso.sideliteBilledSqft} sq ft, ${sideLabel})`
      : `${c.sideliteQuantity} × ${c.sideliteSize} sq ft (~${widthLabel} W, ${sideLabel})`;
    specCells.push(renderSpecCell('Sidelites', sideliteSummary));
  }

  if (addons.length > 0) {
    specCells.push(renderSpecCell('Add-ons', addons.join(', ')));
  }

  const installPriceLabel =
    c.projectType === 'new' && c.includeNewConstructionInstall && c.isLongDistanceInstall
      ? 'Long-Distance Installation'
      : 'Installation';

  const priceLines: Array<[string, number]> = includePricing
    ? (
        [
          ['Base Door Unit', pb.baseUnit],
          ['Color / Paint', pb.colors],
          ['Frame & Extensions', pb.frameOptions],
          ['Transom', pb.transom],
          ['Sidelites', pb.sidelites],
          ['Hardware & Options', pb.options],
          ['Glazing Upgrades', pb.glazingUpgrades],
          ['Mini Blinds', pb.miniBlinds],
          ['Retractable Screen', pb.retractableScreen],
          [installPriceLabel, pb.installation],
        ] as Array<[string, number]>
      ).filter(([, val]) => val > 0)
    : [];

  return `
    ${totalOptions > 1 && !suppressLeadingBreak ? '<div class="page-break"></div>' : ''}
    <div class="section">
      ${
        totalOptions > 1
          ? `<div class="option-header no-break">
              <div class="option-num">${idx + 1}</div>
              <div>
                <div class="option-title">${escapeHtml(opt.tabName || `Option ${idx + 1}`)}</div>
                <div class="option-sub">${escapeHtml(c.panels)}-Panel ${escapeHtml(c.activeSeries)} Series &bull; ${escapeHtml(
              c.projectType === 'new' ? 'New Construction' : 'Renovation'
            )}</div>
              </div>
            </div>`
          : ''
      }

      <div class="preview-card no-break">
        <div class="preview-title">${escapeHtml(opt.tabName || `Option ${idx + 1}`)} — Configuration Preview</div>
        <div class="preview-stage">
          ${doorSvg}
          <div><span class="outside-pill">OUTSIDE VIEW</span></div>
        </div>
      </div>

      <div class="${includePricing ? 'two-col' : 'single-col'} no-break">
        <div>
          <div class="card">
            <div class="card-title">Door Specifications</div>
            <div class="${includePricing ? 'spec-grid' : 'spec-grid-wide'}">
              ${specCells.join('\n              ')}
            </div>
          </div>

          ${
            opt.optionNotes && opt.optionNotes.trim()
              ? renderNotesPass({
                  title: 'Option Notes',
                  tag: totalOptions > 1 ? `Option ${idx + 1}` : `#${shortId}`,
                  notes: opt.optionNotes,
                  barcodeSeed: `${shortId}-OPT-${idx + 1}-${opt.tabId || opt.tabName || ''}`,
                  shortId,
                  displayDate,
                  salesRepName,
                  allowHorizontal: !includePricing,
                })
              : ''
          }
        </div>

        ${
          includePricing
            ? (() => {
                const hasDiscount = pb.discountAmount > 0;
                const hasSurcharge = pb.surchargeAmount > 0;
                const discountPctLabel = getDiscountPercentLabel(c, pb);
                const surchargePctLabel = getSurchargePercentLabel(c, pb);
                const priceBeforeDiscount = round2(pb.subtotal + pb.surchargeAmount);

                let summaryRowsHtml = '';
                if (hasDiscount) {
                  if (hasSurcharge) {
                    summaryRowsHtml += `<div class="price-row subtotal-divider"><span><strong>Subtotal</strong></span><span><strong>${money(pb.subtotal)}</strong></span></div>`;
                    summaryRowsHtml += `<div class="price-row surcharge-row"><span>Surcharge${surchargePctLabel ? ` (${escapeHtml(surchargePctLabel)})` : ''}</span><span>+${money(pb.surchargeAmount)}</span></div>`;
                    summaryRowsHtml += `<div class="price-row"><span><strong>Price Before Discount</strong></span><span><strong>${money(priceBeforeDiscount)}</strong></span></div>`;
                  } else {
                    summaryRowsHtml += `<div class="price-row subtotal-divider"><span><strong>Price Before Discount</strong></span><span><strong>${money(pb.subtotal)}</strong></span></div>`;
                  }
                  summaryRowsHtml += `<div class="price-row discount-row"><span>Discount${discountPctLabel ? ` (${escapeHtml(discountPctLabel)})` : ''}</span><span>-${money(pb.discountAmount)}</span></div>`;
                  summaryRowsHtml += `<div class="price-row subtotal-divider"><span><strong>Discounted Total (Pre-Tax)</strong></span><span><strong>${money(pb.priceAdjusted)}</strong></span></div>`;
                } else if (hasSurcharge) {
                  summaryRowsHtml += `<div class="price-row subtotal-divider"><span><strong>Subtotal</strong></span><span><strong>${money(pb.subtotal)}</strong></span></div>`;
                  summaryRowsHtml += `<div class="price-row surcharge-row"><span>Surcharge${surchargePctLabel ? ` (${escapeHtml(surchargePctLabel)})` : ''}</span><span>+${money(pb.surchargeAmount)}</span></div>`;
                  summaryRowsHtml += `<div class="price-row subtotal-divider"><span><strong>Adjusted Subtotal (Pre-Tax)</strong></span><span><strong>${money(pb.priceAdjusted)}</strong></span></div>`;
                } else {
                  summaryRowsHtml += `<div class="price-row subtotal-divider"><span><strong>Subtotal</strong></span><span><strong>${money(pb.subtotal)}</strong></span></div>`;
                }

                return `<div>
                <div class="card">
                  <div class="card-title">Pricing Breakdown</div>
                  ${priceLines.map(([label, amount]) => `<div class="price-row muted"><span>${escapeHtml(label)}</span><span>${money(amount)}</span></div>`).join('')}
                  ${summaryRowsHtml}
                  <div class="price-row muted"><span>HST (${escapeHtml(hstPctLabel)})</span><span>${money(pb.tax)}</span></div>
                  <div class="price-row total-row"><span>Option Total</span><span>${money(pb.total)}</span></div>
                </div>
              </div>`;
              })()
            : ''
        }
      </div>
    </div>
  `;
}

/**
 * Generates self-contained, XSS-safe HTML with strict CSP and precompiled CSS for Cloudflare Browser Run REST /pdf.
 */
export function renderQuoteHtml(input: RenderQuotePdfInput): string {
  const includePricing = input.includePricing !== false;
  const optionOffset = Math.max(0, input.optionOffset ?? 0);
  const totalOptionsCount = Math.max(input.options.length, input.totalOptionsCount ?? input.options.length);
  const isChunked = input.chunkIndex !== undefined && input.totalChunks !== undefined && input.totalChunks > 1;
  const includeCover = !isChunked || input.chunkIndex === 0;
  const includeClosing = !isChunked || input.chunkIndex === input.totalChunks! - 1;
  const isMulti = totalOptionsCount > 1;
  const firstSeries = input.options[0]?.config.activeSeries || 'Capri';
  const firstProject = input.options[0]?.config.projectType === 'new' ? 'New Construction' : 'Renovation';
  const shortId = (input.quoteId || 'DRAFT').substring(0, 8).toUpperCase();
  const displayDate = input.date || new Date().toLocaleDateString('en-US');
  const fullAddress = [input.address, input.city, input.province, input.postalCode].filter(Boolean).join(', ');
  const trimmedNotes = (input.notes || '').trim();
  const hstRate = Number.isFinite(input.hstRate) ? Number(input.hstRate) : 0.13;
  const hstPctLabel = `${Number((hstRate * 100).toFixed(2))}%`;

  const coverHtml = includeCover
    ? `<div class="hero">
      <div class="hero-glow"></div>
      <div class="hero-top">
        <div>
          <div class="badge-row">
            <span class="badge badge-accent">${escapeHtml(isMulti ? (includePricing ? 'Multi-Option Quote' : 'Multi-Option Tech Specs') : `${firstSeries} Series`)}</span>
            <span class="badge">${escapeHtml(isMulti ? `${totalOptionsCount} Configurations` : firstProject)}</span>
            ${includePricing ? `<span class="badge">Catalog v${escapeHtml(input.catalogVersion)}</span>` : ''}
          </div>
          <h1>${escapeHtml(input.quoteName || (includePricing ? 'Door Quote' : 'Door Specifications'))}</h1>
        </div>
        <div class="hero-meta">
          <div class="hero-id">#${escapeHtml(shortId)}</div>
          <div class="hero-date">${escapeHtml(displayDate)}</div>
          ${input.salesRepName && input.salesRepName.trim() ? `<div class="hero-rep">Sales Rep: ${escapeHtml(input.salesRepName.trim())}</div>` : ''}
        </div>
      </div>

      <div class="hero-cards">
        <div class="customer-card">
          <div class="customer-label">Prepared For</div>
          <div class="customer-name">${escapeHtml(input.customerName || 'Valued Customer')}</div>
          ${
            input.email || input.phone
              ? `<div class="customer-line">
                  ${input.email ? `<span>${escapeHtml(input.email)}</span>` : ''}
                  ${input.phone ? `<span>${escapeHtml(input.phone)}</span>` : ''}
                </div>`
              : ''
          }
          ${fullAddress ? `<div class="customer-line"><span>${escapeHtml(fullAddress)}</span></div>` : ''}
        </div>
        <div class="logo-card">
          <img src="${CCWD_LOGO_DATA_URI}" alt="CCWD Logo" />
        </div>
      </div>
    </div>

    ${
      trimmedNotes
        ? `<div class="notes-top-section">${renderNotesPass({
            title: 'Project Details',
            tag: isMulti ? `${totalOptionsCount} Options` : `#${shortId}`,
            notes: trimmedNotes,
            barcodeSeed: `${shortId}-PROJECT-${input.quoteName || ''}`,
            shortId,
            displayDate,
            salesRepName: input.salesRepName,
            allowHorizontal: true,
          })}</div>`
        : ''
    }`
    : '';

  const optionsHtml = input.options
    .map((opt, localIdx) =>
      renderOptionBlock(
        opt,
        optionOffset + localIdx,
        totalOptionsCount,
        includePricing,
        hstPctLabel,
        shortId,
        displayDate,
        input.salesRepName,
        !includeCover && localIdx === 0
      )
    )
    .join('');

  const summaryItems =
    input.summaryOptions && input.summaryOptions.length > 0 ? input.summaryOptions : input.options;
  const rollupTotals = summarizeQuoteTotals(summaryItems, hstRate);
  const summaryCount = Math.max(totalOptionsCount, summaryItems.length);

  const closingHtml = includeClosing
    ? `${
        includePricing && isMulti
          ? `<div class="page-break"></div>
            <div class="section summary-page">
              <div class="option-header no-break">
                <div class="option-num">&Sigma;</div>
                <div>
                  <div class="option-title">Final Price Summary</div>
                  <div class="option-sub">${summaryCount} Options &bull; Pre-Tax Rollup &amp; Tax Summary</div>
                </div>
              </div>

              <div class="card">
                <div class="card-title">Itemized Pre-Tax Totals</div>
                <table class="summary-table">
                  <thead>
                    <tr>
                      <th class="summary-idx">#</th>
                      <th>Line Item</th>
                      <th class="num">Pre-Tax Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${summaryItems
                      .map((opt, i) => {
                        const cfg = opt.config;
                        const preTax = Number.isFinite(opt.priceBreakdown?.priceAdjusted)
                          ? opt.priceBreakdown.priceAdjusted
                          : opt.priceBreakdown?.subtotal ?? 0;
                        return `<tr>
                          <td class="summary-idx">${i + 1}</td>
                          <td>
                            <div class="summary-item-name">${escapeHtml(opt.tabName || `Option ${i + 1}`)}</div>
                            <div class="summary-item-meta">${escapeHtml(cfg.activeSeries)} Series &bull; ${escapeHtml(cfg.panels)}-Panel &bull; Qty ${escapeHtml(cfg.doorQuantity)}</div>
                          </td>
                          <td class="num summary-item-price">${money(preTax)}</td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>

              <div class="no-break">
                <div class="summary-totals-card">
                  <div class="price-row">
                    <span><strong>Combined Pre-Tax Total</strong></span>
                    <span><strong>${money(rollupTotals.preTaxTotal)}</strong></span>
                  </div>
                  <div class="price-row muted">
                    <span>HST (${escapeHtml(hstPctLabel)})</span>
                    <span>${money(rollupTotals.taxTotal)}</span>
                  </div>
                </div>

                <div class="grand-banner">
                  <div>
                    <div class="grand-label">Combined Grand Total (${summaryCount} Options, incl. ${escapeHtml(hstPctLabel)} HST)</div>
                  </div>
                  <div class="grand-val">${money(rollupTotals.grandTotal)}</div>
                </div>
              </div>
            </div>`
          : ''
      }

      <div class="validity-screen-only">${escapeHtml(PDF_VALIDITY_TEXT)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;" />
  <title>${includePricing ? 'Quote' : 'Technical Specifications'} #${escapeHtml(shortId)}</title>
  <style>${PRECOMPILED_PDF_CSS}</style>
</head>
<body>
  ${renderSharedDoorSvgDefs({ idPrefix: 'pdf-door-shared' })}
  <div class="doc-root">
    ${coverHtml}
    ${optionsHtml}
    ${closingHtml}
  </div>
</body>
</html>`;
}
