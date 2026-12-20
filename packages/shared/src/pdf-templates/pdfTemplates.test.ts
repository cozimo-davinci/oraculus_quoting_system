import { describe, it, expect } from 'vitest';
import { renderQuoteHtml, PDF_TEMPLATE_VERSION } from './index';
import { createDefaultQuoteConfig } from '../contracts/index';
import { priceQuoteOptions } from '../pricing/index';

describe('Phase A PDF Templates — Spec Cleanup, Notes Placement, Bi-Part, RSO, Glazing Split', () => {
  it('places General Quote Notes on Page 1 immediately after hero and omits unselected None spec rows', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.panels = '4';
    cfg.isCustom = true;
    cfg.customW = 178;
    cfg.customH = 118;
    cfg.projectType = 'new';
    cfg.includeNewConstructionInstall = false;
    cfg.brickmold = '0';
    cfg.jambExtension = 0;
    cfg.transomHeightInches = 0;
    cfg.transomSize = 0;
    cfg.sideliteQuantity = 0;
    cfg.selectedGlazing = 'Triple Glazed Low-E 366/i89';
    cfg.hasRetractableScreen = true;

    const priced = priceQuoteOptions([{ tabId: 't1', tabName: 'Main Patio', config: cfg }]);
    const html = renderQuoteHtml({
      quoteId: '11111111-2222-3333-4444-555555555555',
      quoteName: 'Phase A Spec Verification',
      customerName: 'Dalibor Shelby',
      notes: 'Deliver through rear driveway gate.',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      includePricing: true,
    });

    expect(PDF_TEMPLATE_VERSION).toBe('2026.5');
    // Font stack preserved
    expect(html).toContain("'Outfit'");
    // New Construction PDF explicitly labels net subtotal and margin adjustment
    expect(html).toContain('Subtotal (New Construction Net)');
    expect(html).toContain('Builder / New Construction Net Adjustment');

    // General Project Notes on Page 1 BEFORE first option section
    const heroIdx = html.indexOf('class="hero"');
    const notesIdx = html.indexOf('Deliver through rear driveway gate.');
    const firstOptionIdx = html.indexOf('class="section"');
    expect(heroIdx).toBeGreaterThan(-1);
    expect(notesIdx).toBeGreaterThan(heroIdx);
    expect(notesIdx).toBeLessThan(firstOptionIdx);

    // 4-panel operation renders as Bi-Part
    expect(html).toContain('Bi-Part');
    expect(html).not.toContain('Left Slide');
    expect(html).not.toContain('Right Slide');

    // Unselected specs omitted (no None / None clutter)
    expect(html).not.toContain('None / None');
    expect(html).not.toContain('Brickmold / Jamb');
    expect(html).not.toContain('Transom</div>');
    expect(html).not.toContain('Sidelites</div>');

    // Glazing split into Glazing Package + Low-E + Glass Strength
    expect(html).toContain('Glazing Package');
    expect(html).toContain('Triple Glazed');
    expect(html).toContain('Low-E');
    expect(html).toContain('Low-E 366/i89');
    expect(html).toContain('Glass Strength');
    expect(html).toContain('Tempered');

    // Auto-derived operable retractable screen dimensions (178 / 2 = 89" x 118")
    expect(html).toContain('89&quot;');
    expect(html).toContain('73 sq ft');

    // RSO dimensions displayed
    expect(html).toContain('Door RSO');
    expect(html).toContain('179 1/4&quot;');
    expect(html).toContain('118 3/4&quot;');

    // New construction without install omits Installation row
    expect(html).not.toContain('Long-Distance Installation');

    // Zero dealer cost / company cost leakage
    expect(html.toLowerCase()).not.toContain('dealer cost');
    expect(html.toLowerCase()).not.toContain('company cost');
    expect(html.toLowerCase()).not.toContain('installer payout');
  });

  it('displays Long-Distance Installation label when enabled on New Construction and Total Unit RSO when transom/sidelites exist', () => {
    const cfg = createDefaultQuoteConfig('Capri');
    cfg.projectType = 'new';
    cfg.includeNewConstructionInstall = true;
    cfg.isLongDistanceInstall = true;
    cfg.longDistanceRatePerSqft = 18;
    cfg.transomShape = 'rectangular';
    cfg.transomHeightInches = 18;
    cfg.transomSpan = 'full-unit';
    cfg.sideliteQuantity = 1;
    cfg.sideliteSize = 8;

    const priced = priceQuoteOptions([{ tabId: 't1', tabName: 'Sunroom', config: cfg }]);
    const html = renderQuoteHtml({
      quoteId: '22222222-3333-4444-5555-666666666666',
      quoteName: 'Long Distance Test',
      customerName: 'Alex Mercer',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      includePricing: true,
    });

    expect(html).toContain('Long-Distance Installation');
    expect(html).toContain('Total Unit RSO');
    expect(html).toContain('Full Unit');
    expect(html).toContain('Glass Strength');
    expect(html).toContain('Tempered');

    // Switching glazing to 6mm Laminated switches Glass Strength to Laminated
    const lamiCfg = { ...cfg, selectedGlazing: '6mm Lami on 180, 272 or 366' };
    const lamiPriced = priceQuoteOptions([{ tabId: 't1', tabName: 'Sunroom Lami', config: lamiCfg }]);
    const lamiHtml = renderQuoteHtml({
      quoteId: '33333333-4444-5555-6666-777777777777',
      quoteName: 'Laminated Spec Test',
      customerName: 'Alex Mercer',
      catalogVersion: lamiPriced.catalogVersion,
      options: lamiPriced.options,
      grandTotal: lamiPriced.grandTotal,
      includePricing: false,
    });
    expect(lamiHtml).toContain('Glass Strength');
    expect(lamiHtml).toContain('Laminated');
    expect(lamiHtml).not.toContain('>Tempered<');
  });

  it('prints explicit sidelite width in inches with derived sq ft tier, and preserves legacy sq ft on read', () => {
    const modern = createDefaultQuoteConfig('Capri');
    modern.standardW = 71.5;
    modern.standardH = 80;
    modern.sideliteQuantity = 2;
    modern.sideliteWidthInches = 18;
    const modernPriced = priceQuoteOptions([{ tabId: 't1', tabName: 'Modern SL', config: modern }]);
    const modernHtml = renderQuoteHtml({
      quoteId: '44444444-4444-4444-4444-444444444444',
      catalogVersion: modernPriced.catalogVersion,
      options: modernPriced.options,
      grandTotal: modernPriced.grandTotal,
    });
    expect(modernHtml).toContain('2 × 18&quot; W (10 sq ft, Both Sides)');

    const legacy = createDefaultQuoteConfig('Capri');
    legacy.standardH = 79.25;
    legacy.sideliteQuantity = 1;
    legacy.sideliteSize = 8;
    const legacyPriced = priceQuoteOptions([{ tabId: 't1', tabName: 'Legacy SL', config: legacy }]);
    const legacyHtml = renderQuoteHtml({
      quoteId: '55555555-5555-5555-5555-555555555555',
      catalogVersion: legacyPriced.catalogVersion,
      options: legacyPriced.options,
      grandTotal: legacyPriced.grandTotal,
    });
    expect(legacyHtml).toContain('1 × 8 sq ft (~14 1/2&quot; W, left)');
  });

  it('wraps long unbreakable tokens in General Project Notes and allows natural page breaks without no-break', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    const priced = priceQuoteOptions([{ tabId: 't1', tabName: 'Patio', config: cfg }]);
    const longToken = 'https://example.com/' + 'a'.repeat(180);
    const html = renderQuoteHtml({
      quoteId: '66666666-7777-8888-9999-000000000000',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      notes: longToken,
    });

    expect(html).toContain('overflow-wrap: anywhere');
    expect(html).toContain('class="notes-top-section"');
    expect(html).not.toContain('class="notes-top-section no-break"');
    expect(html).toContain(longToken);
  });

  it('hoists shared SVG defs once and disables feDropShadow across multi-option PDFs', () => {
    const cfg1 = createDefaultQuoteConfig('Capri');
    const cfg2 = createDefaultQuoteConfig('Amalfi');
    const priced = priceQuoteOptions([
      { tabId: 't1', tabName: 'Front', config: cfg1 },
      { tabId: 't2', tabName: 'Rear', config: cfg2 },
    ]);
    const html = renderQuoteHtml({
      quoteId: '77777777-8888-9999-0000-111111111111',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
    });

    const gradMatches = html.match(/id="pdf-door-shared-glass-grad"/g) || [];
    expect(gradMatches.length).toBe(1);
    expect(html).not.toContain('<feDropShadow');
    expect(html).not.toContain('Sales Rep:');

    const withRep = renderQuoteHtml({
      quoteId: '77777777-8888-9999-0000-111111111111',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      salesRepName: 'Jane Doe',
      hstRate: 0.15,
    });
    expect(withRep).toContain('Sales Rep: Jane Doe');
    expect(withRep).toContain('HST (15%)');
  });
});
