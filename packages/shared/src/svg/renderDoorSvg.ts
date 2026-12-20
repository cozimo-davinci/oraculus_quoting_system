import type { QuoteConfig } from '../pricing/types';
import { getColorHex } from '../catalog/standardLookup';
import { computeRso, formatArchitecturalInches } from '../catalog/helpers';

export interface RenderDoorSvgOptions {
  /** Unique prefix for all <defs> IDs (critical for multi-option PDFs to prevent ID collisions). */
  idPrefix?: string;
  /** Whether to include width/height/RSO dimension callouts around the door. */
  showDimensions?: boolean;
  /** Maximum rendered SVG height in pixels (defaults to 360). Pass `null` to omit inline `max-height`. */
  maxHeight?: number | null;
  /** Whether to render the SVG `<feDropShadow>` filter (defaults to `true`). Disable in large PDFs for speed. */
  includeShadow?: boolean;
  /** Whether to emit shared gradients/markers inside each SVG's `<defs>` (defaults to `true`). */
  standaloneDefs?: boolean;
  /** Prefix used by hoisted shared `<defs>` when `standaloneDefs` is `false` (defaults to `door-shared`). */
  sharedDefsPrefix?: string;
}

const DEFAULT_DIM_COLOR = '#475569';

function buildSharedDefsMarkup(prefix: string, dimColor: string = DEFAULT_DIM_COLOR): string {
  return `
    <linearGradient id="${prefix}-glass-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.92" />
      <stop offset="50%" stop-color="#bae6fd" stop-opacity="0.72" />
      <stop offset="100%" stop-color="#90ddf0" stop-opacity="0.82" />
    </linearGradient>
    <linearGradient id="${prefix}-frosted-grad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#f1f5f9" stop-opacity="0.95" />
      <stop offset="100%" stop-color="#cbd5e1" stop-opacity="0.95" />
    </linearGradient>
    <marker id="${prefix}-arrow-start" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 9 1.5 L 1 5 L 9 8.5 z" fill="${dimColor}" />
    </marker>
    <marker id="${prefix}-arrow-end" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${dimColor}" />
    </marker>`;
}

/**
 * Emits a hidden `<svg>` containing shared gradients and arrow markers once per document
 * so multi-option PDFs can render doors with `standaloneDefs: false`.
 */
export function renderSharedDoorSvgDefs(options: { idPrefix?: string; dimColor?: string } = {}): string {
  const prefix = (options.idPrefix || 'door-shared').replace(/[^A-Za-z0-9_-]/g, '');
  const dimColor = options.dimColor || DEFAULT_DIM_COLOR;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden;" aria-hidden="true"><defs>${buildSharedDefsMarkup(prefix, dimColor)}</defs></svg>`;
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isDarkHex(color: string): boolean {
  const hslMatch = /hsl\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*([\d.]+)%\s*\)/i.exec(color);
  if (hslMatch) {
    return parseFloat(hslMatch[1]) < 45;
  }
  const clean = color.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.45;
}

function getTransomPath(shape: string, x: number, y: number, w: number, h: number, legPercent: number): string {
  const leg = h * (Math.min(90, Math.max(0, legPercent)) / 100);
  const topY = y + (h - leg);
  const bottomY = y + h;

  switch (shape) {
    case 'triangle':
      return `M ${x},${bottomY} L ${x},${topY} L ${x + w / 2},${y} L ${x + w},${topY} L ${x + w},${bottomY} Z`;
    case 'trapezoid':
      return `M ${x},${bottomY} L ${x},${topY} L ${x + w * 0.25},${y} L ${x + w * 0.75},${y} L ${x + w},${topY} L ${x + w},${bottomY} Z`;
    case 'halfRound':
    case 'ellipse':
      return `M ${x},${bottomY} A ${w / 2},${h} 0 0,1 ${x + w},${bottomY} Z`;
    case 'extendedArch':
      return `M ${x},${bottomY} L ${x},${topY} A ${w / 2},${Math.max(4, h - leg)} 0 0,1 ${x + w},${topY} L ${x + w},${bottomY} Z`;
    case 'extendedCord':
    case 'cord': {
      // M14: Quadratic Bezier midpoint sits at 0.5 * (topY + ctrlY); ctrlY = 2*y - topY ensures the peak touches y
      const ctrlY = 2 * y - topY;
      return `M ${x},${bottomY} L ${x},${topY} Q ${x + w / 2},${ctrlY} ${x + w},${topY} L ${x + w},${bottomY} Z`;
    }
    default:
      return `M ${x},${bottomY} L ${x},${y} L ${x + w},${y} L ${x + w},${bottomY} Z`;
  }
}

function renderGrillOverlay(
  x: number,
  y: number,
  w: number,
  h: number,
  style: QuoteConfig['grillStyle'],
  cols: number,
  rows: number,
  strokeColor: string
): string {
  if (!style || style === 'none') return '';
  const safeCols = Math.max(1, Math.min(12, Math.floor(cols || 2)));
  const safeRows = Math.max(1, Math.min(12, Math.floor(rows || 2)));
  const strokeW = style === 'sdl' ? 4 : style === 'georgian' ? 3 : style === 'muntin' ? 2.2 : 1.5;

  const lines: string[] = [];
  for (let c = 1; c < safeCols; c++) {
    const gx = x + (w * c) / safeCols;
    lines.push(`<line x1="${gx.toFixed(1)}" y1="${y.toFixed(1)}" x2="${gx.toFixed(1)}" y2="${(y + h).toFixed(1)}" stroke="${strokeColor}" stroke-width="${strokeW}" />`);
  }
  for (let r = 1; r < safeRows; r++) {
    const gy = y + (h * r) / safeRows;
    lines.push(`<line x1="${x.toFixed(1)}" y1="${gy.toFixed(1)}" x2="${(x + w).toFixed(1)}" y2="${gy.toFixed(1)}" stroke="${strokeColor}" stroke-width="${strokeW}" />`);
  }
  return lines.join('');
}

/**
 * Deterministic pure-TypeScript SVG door renderer.
 * Zero DOM dependencies — produces identical vector output in React UI, Cloudflare Worker PDFs, and AI previews.
 */
export function renderDoorSvg(config: QuoteConfig, options: RenderDoorSvgOptions = {}): string {
  const idPrefix = (options.idPrefix || 'door-0').replace(/[^A-Za-z0-9_-]/g, '');
  const showDimensions = options.showDimensions ?? true;
  const maxHeightPx =
    options.maxHeight === null ? null : Math.max(60, Math.min(900, options.maxHeight ?? 360));
  const includeShadow = options.includeShadow ?? true;
  const standaloneDefs = options.standaloneDefs ?? true;
  const sharedPrefix = standaloneDefs
    ? idPrefix
    : (options.sharedDefsPrefix || 'door-shared').replace(/[^A-Za-z0-9_-]/g, '');

  const frameHex = getColorHex(config.exteriorColor);
  const frameStroke = isDarkHex(frameHex) ? '#334155' : '#94a3b8';
  const handleColor = config.tuttonero || isDarkHex(frameHex) ? '#111827' : '#475569';
  const grillColor = isDarkHex(frameHex) ? frameHex : '#f8fafc';

  const panelCount = Math.max(2, Math.min(4, parseInt(config.panels, 10) || 2));
  const rso = computeRso(config);
  const activeW = Math.max(36, rso.activeW || 71.5);
  const activeH = Math.max(60, rso.activeH || 79.25);

  const hasVisualBlinds = config.miniBlinds !== 'none' || config.selectedGlazing === 'Mini Blinds White';
  const blindsColor = config.miniBlinds === 'color' ? '#cbd5e1' : '#f8fafc';

  const hasLeftSidelite =
    config.sideliteQuantity === 2 || (config.sideliteQuantity === 1 && config.sidelitePosition === 'left');
  const hasRightSidelite =
    config.sideliteQuantity === 2 || (config.sideliteQuantity === 1 && config.sidelitePosition === 'right');

  const sideliteWidthInches = config.sideliteQuantity > 0 ? rso.oneSideliteW : 0;
  const totalLogicalW = activeW + config.sideliteQuantity * sideliteWidthInches;

  const maxW = 540;
  const maxH = 380;
  const aspectRatio = totalLogicalW / activeH;
  let drawH = maxH;
  let drawW = drawH * aspectRatio;
  if (drawW > maxW) {
    drawW = maxW;
    drawH = maxW / aspectRatio;
  }

  const doorDrawW = drawW * (activeW / totalLogicalW);
  const sideliteDrawW = drawW * (sideliteWidthInches / totalLogicalW);

  const hasTransom = rso.hasTransom;
  const transomHLogical = rso.transomH || 12;
  const transomDrawH = hasTransom
    ? Math.max(34, Math.min(drawH * 0.42, drawH * (transomHLogical / activeH)))
    : 0;
  const transomGap = hasTransom ? 6 : 0;

  const effectiveLegPercent =
    config.transomLegMode === 'inches' && transomHLogical > 0
      ? Math.min(90, ((config.transomLegInches ?? 5) / transomHLogical) * 100)
      : (config.transomLegHeight ?? 50);

  const hasNarrowSideliteLabel =
    showDimensions && config.sideliteQuantity > 0 && sideliteDrawW < 46;
  const padX = showDimensions ? 60 : 20;
  const padTop = showDimensions ? 34 : 16;
  const padBottom = showDimensions
    ? rso.hasExtras
      ? hasNarrowSideliteLabel
        ? 86
        : 76
      : 56
    : 16;

  const unitX = padX;
  const transomY = padTop;
  const doorY = padTop + transomDrawH + transomGap;
  const vbW = Math.ceil(drawW + padX * 2);
  const vbH = Math.ceil(doorY + drawH + padBottom);

  const isFullUnitTransom = config.sideliteQuantity > 0 && config.transomSpan === 'full-unit';
  const transomX = isFullUnitTransom || config.sideliteQuantity === 0
    ? unitX
    : unitX + (hasLeftSidelite ? sideliteDrawW : 0);
  const transomDrawW = isFullUnitTransom || config.sideliteQuantity === 0 ? drawW : doorDrawW;

  const glassGradId = `${sharedPrefix}-glass-grad`;
  const frostedGradId = `${sharedPrefix}-frosted-grad`;
  const blindsPatId = `${idPrefix}-blinds-pat`;
  const transomClipId = `${idPrefix}-transom-clip`;
  const shadowId = `${idPrefix}-shadow`;
  const arrowStartId = `${sharedPrefix}-arrow-start`;
  const arrowEndId = `${sharedPrefix}-arrow-end`;

  const outerFrame = 10;
  const sashFrame = 8;
  const dimColor = DEFAULT_DIM_COLOR;

  const transomPath = hasTransom
    ? getTransomPath(
        config.transomShape || 'rectangular',
        transomX,
        transomY,
        transomDrawW,
        transomDrawH,
        effectiveLegPercent
      )
    : '';

  const parts: string[] = [];

  // <defs> with strictly namespaced IDs (shared defs can be hoisted when standaloneDefs is false)
  const defsInner: string[] = [];
  if (standaloneDefs) {
    defsInner.push(buildSharedDefsMarkup(sharedPrefix, dimColor));
  }
  if (standaloneDefs || hasVisualBlinds) {
    defsInner.push(`
    <pattern id="${blindsPatId}" width="10" height="7" patternUnits="userSpaceOnUse">
      <rect width="10" height="4.5" fill="${blindsColor}" fill-opacity="0.88" />
      <line x1="0" y1="5.5" x2="10" y2="5.5" stroke="#64748b" stroke-opacity="0.35" stroke-width="0.8" />
    </pattern>`);
  }
  if (includeShadow) {
    defsInner.push(`
    <filter id="${shadowId}" x="-5%" y="-5%" width="110%" height="110%">
      <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#0f172a" flood-opacity="0.16" />
    </filter>`);
  }
  if (hasTransom) {
    defsInner.push(`<clipPath id="${transomClipId}"><path d="${transomPath}" /></clipPath>`);
  }
  if (defsInner.length > 0) {
    parts.push(`<defs>${defsInner.join('')}</defs>`);
  }

  // Main unit group with optional drop shadow
  parts.push(includeShadow ? `<g filter="url(#${shadowId})">` : `<g>`);

  // ── TRANSOM ──
  if (hasTransom) {
    const tPath = transomPath;
    const tFill = config.transomPrivacy ? `url(#${frostedGradId})` : `url(#${glassGradId})`;
    const transomFrame = Math.min(outerFrame, Math.max(4, transomDrawH * 0.25));

    parts.push(`<g clip-path="url(#${transomClipId})">`);
    parts.push(`<path d="${tPath}" fill="${tFill}" />`);

    // Split mullions matching sidelite boundaries and door panel divisions (M14)
    if (config.transomSplit) {
      const doorStartX = unitX + (hasLeftSidelite ? sideliteDrawW : 0);
      const panelW = doorDrawW / panelCount;
      if (isFullUnitTransom) {
        if (hasLeftSidelite) {
          const mx = unitX + sideliteDrawW;
          parts.push(`<line x1="${mx.toFixed(1)}" y1="${transomY}" x2="${mx.toFixed(1)}" y2="${transomY + transomDrawH}" stroke="${frameHex}" stroke-width="6" />`);
        }
        if (hasRightSidelite) {
          const mx = unitX + drawW - sideliteDrawW;
          parts.push(`<line x1="${mx.toFixed(1)}" y1="${transomY}" x2="${mx.toFixed(1)}" y2="${transomY + transomDrawH}" stroke="${frameHex}" stroke-width="6" />`);
        }
      }
      for (let i = 1; i < panelCount; i++) {
        const mx = doorStartX + panelW * i;
        parts.push(`<line x1="${mx.toFixed(1)}" y1="${transomY}" x2="${mx.toFixed(1)}" y2="${transomY + transomDrawH}" stroke="${frameHex}" stroke-width="5" />`);
      }
    }

    if (config.grillStyle && config.grillStyle !== 'none') {
      parts.push(
        renderGrillOverlay(transomX + 6, transomY + 4, transomDrawW - 12, transomDrawH - 8, config.grillStyle, config.grillCols, 1, grillColor)
      );
    }

    // Double-width stroke clipped inside transomClipId slices off the outer half so every
    // curved and angled transom shape stays pixel-flush with the door/sidelite frame.
    parts.push(`<path d="${tPath}" fill="none" stroke="${frameHex}" stroke-width="${(transomFrame * 2).toFixed(1)}" stroke-linejoin="round" />`);
    parts.push(`</g>`);
    parts.push(`<path d="${tPath}" fill="none" stroke="${frameStroke}" stroke-width="1.5" stroke-linejoin="round" />`);
  }

  // ── MAIN DOOR + SIDELITE OUTER FRAME ──
  parts.push(
    `<rect x="${unitX}" y="${doorY}" width="${drawW.toFixed(1)}" height="${drawH.toFixed(1)}" rx="3" fill="${frameHex}" stroke="${frameStroke}" stroke-width="1.5" />`
  );

  // Helper to render a sidelite pane
  const renderSidelite = (sx: number, sw: number) => {
    const gx = sx + sashFrame;
    const gy = doorY + sashFrame;
    const gw = Math.max(8, sw - sashFrame * 2);
    const gh = Math.max(20, drawH - sashFrame * 2);
    const fill = config.sideliteGlass === 'tinted' ? `url(#${frostedGradId})` : `url(#${glassGradId})`;
    parts.push(`<rect x="${sx.toFixed(1)}" y="${doorY + 4}" width="${sw.toFixed(1)}" height="${(drawH - 8).toFixed(1)}" fill="${frameHex}" stroke="${frameStroke}" stroke-width="1" />`);
    parts.push(`<rect x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" width="${gw.toFixed(1)}" height="${gh.toFixed(1)}" fill="${fill}" stroke="${frameStroke}" stroke-width="0.9" />`);
    if (config.grillStyle && config.grillStyle !== 'none') {
      parts.push(renderGrillOverlay(gx, gy, gw, gh, config.grillStyle, 1, config.grillRows, grillColor));
    }
    parts.push(
      `<text x="${(gx + gw / 2).toFixed(1)}" y="${(gy + gh / 2 + 5).toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#1e3339" fill-opacity="0.55">SL</text>`
    );
  };

  let doorStartX = unitX + outerFrame / 2;
  const innerDoorH = drawH - outerFrame;
  const innerDoorY = doorY + outerFrame / 2;

  if (hasLeftSidelite) {
    renderSidelite(unitX + outerFrame / 2, sideliteDrawW - outerFrame / 2);
    doorStartX = unitX + sideliteDrawW;
  }

  const doorAreaW = doorDrawW - (hasLeftSidelite ? 0 : outerFrame / 2) - (hasRightSidelite ? 0 : outerFrame / 2);
  const panelW = doorAreaW / panelCount;

  // Determine active (operating) panel indices & slide direction (Outside View)
  // 2-panel: left -> panel 0 slides right; right -> panel 1 slides left
  // 3-panel: left -> panel 0 slides right; right -> panel 2 slides left
  // 4-panel: Bi-Part center-parting -> panel 1 slides left, panel 2 slides right
  const getPanelBehavior = (idx: number): 'fixed' | 'slide-right' | 'slide-left' => {
    if (panelCount === 4) {
      if (idx === 1) return 'slide-left';
      if (idx === 2) return 'slide-right';
      return 'fixed';
    }
    if (config.operation === 'left' && idx === 0) return 'slide-right';
    if (config.operation === 'right' && idx === panelCount - 1) return 'slide-left';
    return 'fixed';
  };

  for (let i = 0; i < panelCount; i++) {
    const px = doorStartX + i * panelW;
    const gx = px + sashFrame;
    const gy = innerDoorY + sashFrame;
    const gw = Math.max(12, panelW - sashFrame * 2);
    const gh = Math.max(24, innerDoorH - sashFrame * 2);
    const behavior = getPanelBehavior(i);

    parts.push(
      `<rect x="${px.toFixed(1)}" y="${innerDoorY.toFixed(1)}" width="${panelW.toFixed(1)}" height="${innerDoorH.toFixed(1)}" fill="${frameHex}" stroke="${frameStroke}" stroke-width="1.2" />`
    );
    parts.push(
      `<rect x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" width="${gw.toFixed(1)}" height="${gh.toFixed(1)}" fill="url(#${glassGradId})" stroke="${frameStroke}" stroke-width="0.9" />`
    );
    parts.push(
      `<polygon points="${gx.toFixed(1)},${gy.toFixed(1)} ${(gx + gw * 0.45).toFixed(1)},${gy.toFixed(1)} ${gx.toFixed(1)},${(gy + gh * 0.4).toFixed(1)}" fill="#ffffff" fill-opacity="0.28" />`
    );

    if (hasVisualBlinds) {
      parts.push(`<rect x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" width="${gw.toFixed(1)}" height="${gh.toFixed(1)}" fill="url(#${blindsPatId})" />`);
    }

    if (config.grillStyle && config.grillStyle !== 'none') {
      parts.push(renderGrillOverlay(gx, gy, gw, gh, config.grillStyle, config.grillCols, config.grillRows, grillColor));
    }

    const cx = gx + gw / 2;
    const cy = gy + gh / 2;
    if (behavior === 'slide-right') {
      parts.push(
        `<g stroke="#1e3339" stroke-opacity="0.72" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
          `<line x1="${(cx - 18).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(cx + 18).toFixed(1)}" y2="${cy.toFixed(1)}" />` +
          `<polyline points="${(cx + 10).toFixed(1)},${(cy - 7).toFixed(1)} ${(cx + 18).toFixed(1)},${cy.toFixed(1)} ${(cx + 10).toFixed(1)},${(cy + 7).toFixed(1)}" />` +
          `</g>`
      );
      parts.push(
        `<rect x="${(px + 2.5).toFixed(1)}" y="${(cy - 22).toFixed(1)}" width="3.5" height="44" rx="1.75" fill="${handleColor}" />`
      );
    } else if (behavior === 'slide-left') {
      parts.push(
        `<g stroke="#1e3339" stroke-opacity="0.72" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
          `<line x1="${(cx + 18).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(cx - 18).toFixed(1)}" y2="${cy.toFixed(1)}" />` +
          `<polyline points="${(cx - 10).toFixed(1)},${(cy - 7).toFixed(1)} ${(cx - 18).toFixed(1)},${cy.toFixed(1)} ${(cx - 10).toFixed(1)},${(cy + 7).toFixed(1)}" />` +
          `</g>`
      );
      parts.push(
        `<rect x="${(px + panelW - 6).toFixed(1)}" y="${(cy - 22).toFixed(1)}" width="3.5" height="44" rx="1.75" fill="${handleColor}" />`
      );
    } else {
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${(cy + 5).toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" fill="#1e3339" fill-opacity="0.45">O</text>`
      );
    }
  }

  if (hasRightSidelite) {
    renderSidelite(unitX + drawW - sideliteDrawW, sideliteDrawW - outerFrame / 2);
  }

  parts.push(`</g>`);

  // ── ARCHITECTURAL DIMENSION CALLOUTS & RSO ──
  if (showDimensions) {
    const bottomLineY = doorY + drawH + 16;
    const doorRsoLabel = `Door RSO: ${formatArchitecturalInches(rso.doorRsoW)} W × ${formatArchitecturalInches(rso.doorRsoH)} H`;
    const unitRsoLabel = rso.hasExtras
      ? `Unit RSO: ${formatArchitecturalInches(rso.unitRsoW)} W × ${formatArchitecturalInches(rso.unitRsoH)} H${rso.isShapedTransomEstimate ? ' (est.)' : ''}`
      : '';

    const bottomDimParts: string[] = [];
    let rsoOffsetY = bottomLineY + 30;

    if (config.sideliteQuantity > 0 && sideliteWidthInches > 0) {
      const segments: Array<{ x1: number; x2: number; label: string; isSidelite: boolean }> = [];
      let cursorX = unitX;
      const slLabel = formatArchitecturalInches(sideliteWidthInches);
      if (hasLeftSidelite) {
        segments.push({ x1: cursorX, x2: cursorX + sideliteDrawW, label: slLabel, isSidelite: true });
        cursorX += sideliteDrawW;
      }
      segments.push({
        x1: cursorX,
        x2: cursorX + doorDrawW,
        label: doorDrawW < 105 ? `${formatArchitecturalInches(activeW)} W` : `${formatArchitecturalInches(activeW)} Door W`,
        isSidelite: false,
      });
      cursorX += doorDrawW;
      if (hasRightSidelite) {
        segments.push({ x1: cursorX, x2: cursorX + sideliteDrawW, label: slLabel, isSidelite: true });
      }

      // Vertical boundary tick marks between sidelites and door
      const tickXs = new Set<number>();
      for (const seg of segments) {
        tickXs.add(Number(seg.x1.toFixed(1)));
        tickXs.add(Number(seg.x2.toFixed(1)));
      }
      for (const tx of tickXs) {
        bottomDimParts.push(
          `<line x1="${tx.toFixed(1)}" y1="${bottomLineY - 4}" x2="${tx.toFixed(1)}" y2="${bottomLineY + 4}" stroke="${dimColor}" stroke-width="1" />`
        );
      }

      for (const seg of segments) {
        const segW = seg.x2 - seg.x1;
        const midX = (seg.x1 + seg.x2) / 2;
        const useArrows = segW >= 22;
        bottomDimParts.push(
          `<line x1="${seg.x1.toFixed(1)}" y1="${bottomLineY}" x2="${seg.x2.toFixed(1)}" y2="${bottomLineY}" stroke="${dimColor}" stroke-width="1.2"${
            useArrows ? ` marker-start="url(#${arrowStartId})" marker-end="url(#${arrowEndId})"` : ''
          } />`
        );
        const isCompact = seg.isSidelite && segW < 46;
        const fontSize = seg.isSidelite ? (segW < 34 ? 8.5 : segW < 46 ? 9 : 10.5) : 11;
        const labelY = isCompact ? bottomLineY + 23 : bottomLineY + 15;
        bottomDimParts.push(
          `<text x="${midX.toFixed(1)}" y="${labelY}" text-anchor="middle" font-size="${fontSize}">${escapeXml(seg.label)}</text>`
        );
      }

      if (hasNarrowSideliteLabel) {
        rsoOffsetY = bottomLineY + 40;
      }
    } else {
      const widthLabel = `${formatArchitecturalInches(activeW)} W`;
      bottomDimParts.push(
        `<line x1="${unitX}" y1="${bottomLineY}" x2="${(unitX + drawW).toFixed(1)}" y2="${bottomLineY}" stroke="${dimColor}" stroke-width="1.2" marker-start="url(#${arrowStartId})" marker-end="url(#${arrowEndId})" />`
      );
      bottomDimParts.push(
        `<text x="${(unitX + drawW / 2).toFixed(1)}" y="${bottomLineY + 15}" text-anchor="middle">${escapeXml(widthLabel)}</text>`
      );
    }

    parts.push(
      `<g font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="${dimColor}">` +
        bottomDimParts.join('') +
        `<text x="${(unitX + drawW / 2).toFixed(1)}" y="${rsoOffsetY}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748b">${escapeXml(doorRsoLabel)}</text>` +
        (unitRsoLabel
          ? `<text x="${(unitX + drawW / 2).toFixed(1)}" y="${rsoOffsetY + 14}" text-anchor="middle" font-size="10" font-weight="600" fill="#2c4a52">${escapeXml(unitRsoLabel)}</text>`
          : '') +
        `<line x1="${unitX - 18}" y1="${doorY}" x2="${unitX - 18}" y2="${(doorY + drawH).toFixed(1)}" stroke="${dimColor}" stroke-width="1.2" marker-start="url(#${arrowStartId})" marker-end="url(#${arrowEndId})" />` +
        `<text x="${unitX - 28}" y="${(doorY + drawH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 ${unitX - 28} ${(doorY + drawH / 2).toFixed(1)})">${escapeXml(`${formatArchitecturalInches(activeH)} H`)}</text>` +
        (hasTransom
          ? `<line x1="${unitX - 18}" y1="${transomY}" x2="${unitX - 18}" y2="${(transomY + transomDrawH).toFixed(1)}" stroke="${dimColor}" stroke-width="1.2" marker-start="url(#${arrowStartId})" marker-end="url(#${arrowEndId})" />` +
            `<text x="${unitX - 28}" y="${(transomY + transomDrawH / 2).toFixed(1)}" text-anchor="middle" font-size="9.5" transform="rotate(-90 ${unitX - 28} ${(transomY + transomDrawH / 2).toFixed(1)})">${escapeXml(formatArchitecturalInches(rso.transomH))}</text>`
          : '') +
        `</g>`
    );
  }

  const maxHeightStyle = maxHeightPx === null ? '' : `max-height:${maxHeightPx}px;`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}" width="100%" height="100%" role="img" aria-label="${escapeXml(
    `${config.activeSeries} ${panelCount}-panel sliding door ${activeW}x${activeH}`
  )}" style="${maxHeightStyle}display:block;margin:0 auto;">${parts.join('')}</svg>`;
}
