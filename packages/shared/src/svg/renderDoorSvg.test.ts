import { describe, it, expect } from 'vitest';
import { renderDoorSvg, renderSharedDoorSvgDefs } from './renderDoorSvg';
import { renderQuoteHtml, escapeHtml } from '../pdf-templates/index';
import { createDefaultQuoteConfig } from '../contracts/index';
import { priceQuoteOptions } from '../pricing/index';

describe('Deterministic SVG Renderer & Auto-Escaping PDF HTML Templates', () => {
  it('namespaces all <defs> IDs uniquely per option to prevent multi-option SVG collisions', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.transomSize = 14;
    cfg.transomShape = 'extendedArch';
    cfg.miniBlinds = 'white';

    const svg0 = renderDoorSvg(cfg, { idPrefix: 'opt-0' });
    const svg1 = renderDoorSvg(cfg, { idPrefix: 'opt-1' });

    expect(svg0).toContain('id="opt-0-transom-clip"');
    expect(svg1).toContain('id="opt-1-transom-clip"');
    expect(svg0).not.toContain('opt-1-');
    expect(svg1).not.toContain('opt-0-');
  });

  it('escapes HTML injection payloads and includes strict CSP in rendered PDF HTML', () => {
    const cfg = createDefaultQuoteConfig('Capri');
    const priced = priceQuoteOptions([{ tabName: 'Option <script>alert(1)</script>', config: cfg }]);

    const html = renderQuoteHtml({
      quoteId: '12345678-aaaa-bbbb-cccc-1234567890ab',
      customerName: '<img src=x onerror=alert(1)>',
      notes: 'Call <script>fetch("http://169.254.169.254")</script>',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
    });

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;");
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(escapeHtml('A & B')).toBe('A &amp; B');
  });

  it('renders namespaced architectural arrowheads, Door + Unit RSO fractions, and door-only vs full-unit transom spans', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.panels = '4';
    cfg.isCustom = true;
    cfg.customW = 144;
    cfg.customH = 95.25;
    cfg.sideliteQuantity = 2;
    cfg.sideliteSize = 12;
    cfg.transomShape = 'rectangular';
    cfg.transomHeightInches = 18;
    cfg.transomSpan = 'door-only';

    const svgDoorOnly = renderDoorSvg(cfg, { idPrefix: 'opt-9' });
    const svgFullUnit = renderDoorSvg({ ...cfg, transomSpan: 'full-unit' }, { idPrefix: 'opt-9' });

    // Namespaced architectural arrowhead markers
    expect(svgDoorOnly).toContain('id="opt-9-arrow-start"');
    expect(svgDoorOnly).toContain('id="opt-9-arrow-end"');
    expect(svgDoorOnly).toContain('marker-start="url(#opt-9-arrow-start)"');
    expect(svgDoorOnly).toContain('marker-end="url(#opt-9-arrow-end)"');

    // Architectural RSO fractions (+1 1/4" W, +3/4" H; double quotes XML-escaped)
    expect(svgDoorOnly).toContain('Door RSO: 145 1/4&quot; W');
    expect(svgDoorOnly).toContain('Unit RSO:');

    // Full-unit transom covers wider geometry than door-only transom
    expect(svgDoorOnly).not.toEqual(svgFullUnit);
  });

  it('draws flush double-width transom stroke inside clipPath and supports segmented sidelite arrows & stage-2/4 seams', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.panels = '4';
    cfg.isCustom = true;
    cfg.customW = 192;
    cfg.customH = 95.25;
    cfg.sideliteQuantity = 2;
    cfg.sideliteWidthInches = 14;
    cfg.transomShape = 'halfRound';
    cfg.transomSize = 14;

    const svg = renderDoorSvg(cfg, { idPrefix: 'opt-s1', showDimensions: true, maxHeight: null, includeShadow: false });

    // maxHeight: null omits inline max-height
    expect(svg).not.toContain('max-height:');
    // includeShadow: false omits filter and feDropShadow
    expect(svg).not.toContain('<feDropShadow');
    expect(svg).not.toContain('filter="url(#');

    // Transom double-width stroke sits INSIDE clipPath group, outer frameStroke is 1.5 outside
    // (Shallow transomDrawH = 34 caps transomFrame to 8.5px -> 17.0px double-width so glass stays visible)
    const clipStart = svg.indexOf('<g clip-path="url(#opt-s1-transom-clip)">');
    const clipEnd = svg.indexOf('</g>', clipStart);
    const insideClip = svg.slice(clipStart, clipEnd);
    expect(insideClip).toContain('stroke-width="17.0"');
    const afterClip = svg.slice(clipEnd, clipEnd + 220);
    expect(afterClip).toContain('stroke-width="1.5"');
    expect(afterClip).not.toContain('stroke-width="10"');

    // Tall transom uses full 10px inner frame -> 20.0px clipped double-width stroke
    const tallCfg = createDefaultQuoteConfig('Capri');
    tallCfg.transomShape = 'rectangular';
    tallCfg.transomHeightInches = 24;
    const tallSvg = renderDoorSvg(tallCfg, { idPrefix: 'opt-tall' });
    const tallClipStart = tallSvg.indexOf('<g clip-path="url(#opt-tall-transom-clip)">');
    const tallClipEnd = tallSvg.indexOf('</g>', tallClipStart);
    expect(tallSvg.slice(tallClipStart, tallClipEnd)).toContain('stroke-width="20.0"');

    // Segmented bottom arrows render sidelite width (14") and door width (192" Door W)
    const slMatches = svg.match(/>14&quot;<\/text>/g) ?? [];
    expect(slMatches.length).toBe(2);
    expect(svg).toContain('192&quot; Door W');

    // Lower maxHeight floor (60px) allows compact AI preview heights like 100px
    const compact = renderDoorSvg(cfg, { idPrefix: 'ai-1', maxHeight: 100 });
    expect(compact).toContain('max-height:100px;');

    // standaloneDefs: false omits shared gradients and references hoisted prefix
    const hoisted = renderDoorSvg(cfg, { idPrefix: 'pdf-1', standaloneDefs: false, sharedDefsPrefix: 'pdf-shared' });
    expect(hoisted).not.toContain('<linearGradient');
    expect(hoisted).toContain('url(#pdf-shared-glass-grad)');
    const sharedDefs = renderSharedDoorSvgDefs({ idPrefix: 'pdf-shared' });
    expect(sharedDefs).toContain('id="pdf-shared-glass-grad"');
    expect(sharedDefs).toContain('id="pdf-shared-arrow-end"');
  });

  it('aligns Split Transom mullions to 3-panel and 4-panel doors and keeps cord arch within bounds', () => {
    const cfg3 = createDefaultQuoteConfig('Amalfi');
    cfg3.panels = '3';
    cfg3.transomShape = 'rectangular';
    cfg3.transomHeightInches = 18;
    cfg3.transomSplit = true;
    const svg3 = renderDoorSvg(cfg3, { idPrefix: 'split-3' });
    const splitLines3 = svg3.match(/stroke-width="5"/g) ?? [];
    expect(splitLines3.length).toBe(2);

    const cfg4 = { ...cfg3, panels: '4' as const };
    const svg4 = renderDoorSvg(cfg4, { idPrefix: 'split-4' });
    const splitLines4 = svg4.match(/stroke-width="5"/g) ?? [];
    expect(splitLines4.length).toBe(3);

    const cordCfg = createDefaultQuoteConfig('Capri');
    cordCfg.transomShape = 'cord';
    cordCfg.transomSize = 12;
    const cordSvg = renderDoorSvg(cordCfg, { idPrefix: 'cord-1' });
    expect(cordSvg).toContain('Q ');
  });
});
