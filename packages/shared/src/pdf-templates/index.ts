import type { PricedOptionTab } from '../pricing/types';
import { renderDoorSvg, renderSharedDoorSvgDefs } from '../svg/renderDoorSvg';
import { CCWD_LOGO_DATA_URI } from './logoDataUri';
import {
  computeRso,
  formatArchitecturalInches,
  getRetractableScreenDimensions,
  parseGlazingSpec,
} from '../catalog/helpers';

export const PDF_TEMPLATE_VERSION = '2026.5';

export const PDF_FOOTER_TEMPLATE = `
  <div style="width: 100%; font-size: 10px; font-family: system-ui, -apple-system, sans-serif; color: #888; padding-right: 30px; text-align: right;">
    <div style="display: inline-block; padding: 4px 10px 0 10px; border-top: 3px solid #2c4a52;">
      Page <span class="pageNumber"></span> of <span class="totalPages"></span>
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
  .notes-top-section { padding: 22px 44px 4px 44px; }
  .notes-top-section .card { margin-bottom: 0; }
  .notes-top-section .card-title { break-after: avoid; page-break-after: avoid; }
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
  .price-row { display: flex; justify-content: space-between; font-size: 13px; padding: 6px 0; border-bottom: 1px dashed #e2e8f0; }
  .price-row:last-child { border-bottom: none; }
  .price-row.muted { color: #475569; }
  .price-row.total-row { font-size: 18px; font-weight: 800; color: #2c4a52; padding-top: 10px; border-top: 2px solid #2c4a52; margin-top: 6px; }
  .notes-box { background: #f8fafc; border-left: 4px solid #2c4a52; padding: 12px 14px; border-radius: 8px; font-size: 12.5px; line-height: 1.55; color: #334155; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; orphans: 3; widows: 3; }
  .grand-banner {
    background: linear-gradient(135deg, #2c4a52 0%, #1e3339 100%);
    color: #ffffff;
    border-radius: 18px;
    padding: 24px 28px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 12px;
  }
  .grand-label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.12em; color: #90ddf0; font-weight: 700; }
  .grand-val { font-size: 32px; font-weight: 800; }
  .validity { text-align: center; font-size: 11px; color: #64748b; padding: 20px 44px 28px; border-top: 1px solid #f1f5f9; }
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

function renderOptionBlock(
  opt: PricedOptionTab,
  idx: number,
  totalOptions: number,
  includePricing: boolean,
  hstPctLabel: string,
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
            opt.optionNotes
              ? `<div class="card"><div class="card-title">Option Notes</div><div class="notes-box">${escapeHtml(opt.optionNotes)}</div></div>`
              : ''
          }
        </div>

        ${
          includePricing
            ? (() => {
                const rawRowSum = priceLines.reduce((acc, [, amt]) => acc + (Number.isFinite(amt) ? amt : 0), 0);
                const ncAdjustment = c.projectType === 'new' ? Math.round((pb.subtotal - rawRowSum) * 100) / 100 : 0;
                return `<div>
                <div class="card">
                  <div class="card-title">Pricing Breakdown</div>
                  ${priceLines.map(([label, amount]) => `<div class="price-row muted"><span>${escapeHtml(label)}</span><span>${money(amount)}</span></div>`).join('')}
                  ${
                    c.projectType === 'new' && Math.abs(ncAdjustment) >= 0.01
                      ? `<div class="price-row muted"><span>Builder / New Construction Net Adjustment</span><span>${ncAdjustment < 0 ? `-${money(Math.abs(ncAdjustment))}` : `+${money(ncAdjustment)}`}</span></div>`
                      : ''
                  }
                  <div class="price-row"><span><strong>${c.projectType === 'new' ? 'Subtotal (New Construction Net)' : 'Subtotal'}</strong></span><span><strong>${money(pb.subtotal)}</strong></span></div>
                  ${pb.surchargeAmount > 0 ? `<div class="price-row muted"><span>Surcharge</span><span>+${money(pb.surchargeAmount)}</span></div>` : ''}
                  ${pb.discountAmount > 0 ? `<div class="price-row muted"><span>Discount</span><span>-${money(pb.discountAmount)}</span></div>` : ''}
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
        ? `<div class="notes-top-section"><div class="card"><div class="card-title">General Project Notes</div><div class="notes-box">${escapeHtml(trimmedNotes)}</div></div></div>`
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
        !includeCover && localIdx === 0
      )
    )
    .join('');

  const closingHtml = includeClosing
    ? `${
        includePricing && isMulti
          ? `<div class="section no-break">
              <div class="grand-banner">
                <div>
                  <div class="grand-label">Combined Grand Total (${totalOptionsCount} Options, incl. ${escapeHtml(hstPctLabel)} HST)</div>
                </div>
                <div class="grand-val">${money(input.grandTotal)}</div>
              </div>
            </div>`
          : ''
      }

      ${
        includePricing
          ? `<div class="validity">This quote is valid for 14 days from issue date.</div>`
          : ''
      }`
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
