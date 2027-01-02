import { describe, it, expect } from 'vitest';
import { renderQuoteHtml, PDF_TEMPLATE_VERSION, PDF_FOOTER_TEMPLATE, PDF_VALIDITY_TEXT } from './index';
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

    expect(PDF_TEMPLATE_VERSION).toBe('2026.7');
    // Font stack preserved
    expect(html).toContain("'Outfit'");
    // Project Type remains in Door Specifications, but Pricing Breakdown omits New Construction/Builder adjustment lines
    expect(html).toContain('Project Type');
    expect(html).toContain('New Construction');
    expect(html).not.toContain('Subtotal (New Construction Net)');
    expect(html).not.toContain('Builder / New Construction Net Adjustment');
    expect(html).not.toContain('Door &amp; Options (Builder Net)');
    expect(html).not.toContain('(Flat Retail)');
    // Centered validity notice is embedded in every page footer template
    expect(PDF_FOOTER_TEMPLATE).toContain(PDF_VALIDITY_TEXT);
    expect(PDF_FOOTER_TEMPLATE).toContain('text-align: center');
    expect(PDF_FOOTER_TEMPLATE).toContain('class="pageNumber"');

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

  it('supports chunked PDF rendering (cover-only chunk 0, continuation chunks, closing grand total) and benchmarks 100-item HTML generation', () => {
    const baseCapri = createDefaultQuoteConfig('Capri');
    const baseAmalfi = createDefaultQuoteConfig('Amalfi');
    const hundredInputs = Array.from({ length: 100 }, (_, i) => ({
      tabId: `opt-${i + 1}`,
      tabName: `Door ${i + 1}`,
      config: i % 2 === 0 ? baseCapri : baseAmalfi,
    }));

    const startMs = Date.now();
    const priced = priceQuoteOptions(hundredInputs);
    const chunk0 = renderQuoteHtml({
      quoteId: '88888888-8888-8888-8888-888888888888',
      quoteName: '100-Door Tower Project',
      notes: 'Deliver in phased batches.',
      catalogVersion: priced.catalogVersion,
      options: priced.options.slice(0, 15),
      grandTotal: priced.grandTotal,
      chunkIndex: 0,
      totalChunks: 7,
      optionOffset: 0,
      totalOptionsCount: 100,
      suppressFooter: true,
    });
    const chunk1 = renderQuoteHtml({
      quoteId: '88888888-8888-8888-8888-888888888888',
      quoteName: '100-Door Tower Project',
      catalogVersion: priced.catalogVersion,
      options: priced.options.slice(15, 30),
      grandTotal: priced.grandTotal,
      chunkIndex: 1,
      totalChunks: 7,
      optionOffset: 15,
      totalOptionsCount: 100,
      suppressFooter: true,
    });
    const chunkLast = renderQuoteHtml({
      quoteId: '88888888-8888-8888-8888-888888888888',
      quoteName: '100-Door Tower Project',
      catalogVersion: priced.catalogVersion,
      options: priced.options.slice(90, 100),
      summaryOptions: priced.options,
      grandTotal: priced.grandTotal,
      chunkIndex: 6,
      totalChunks: 7,
      optionOffset: 90,
      totalOptionsCount: 100,
      suppressFooter: true,
    });
    const elapsedMs = Date.now() - startMs;

    // Chunk 0 has Hero + Notes + 100 Configurations badge, but omits Grand Total / Validity
    expect(chunk0).toContain('100 Configurations');
    expect(chunk0).toContain('Deliver in phased batches.');
    expect(chunk0).not.toContain('Combined Grand Total');

    // Continuation chunk omits Hero & starts cleanly at Option 16 without a leading blank page-break
    expect(chunk1).not.toContain('class="hero"');
    expect(chunk1).toContain('<div class="option-num">16</div>');
    expect(chunk1).not.toContain('Combined Grand Total');

    // Final chunk has Option 100 + dedicated Final Price Summary page with all 100 options + Combined Grand Total
    expect(chunkLast).toContain('<div class="option-num">100</div>');
    expect(chunkLast).toContain('<div class="page-break"></div>\n            <div class="section summary-page">');
    expect(chunkLast).toContain('Final Price Summary');
    expect(chunkLast).toContain('Door 1');
    expect(chunkLast).toContain('Door 100');
    expect(chunkLast).toContain('Combined Pre-Tax Total');
    expect(chunkLast).toContain('Combined Grand Total (100 Options');
    expect(chunkLast).toContain(PDF_VALIDITY_TEXT);

    // Performance budget: pricing + chunk HTML renders well under 2 seconds even in CI/dev
    expect(elapsedMs).toBeLessThan(2000);
  });

  it('renders disambiguated glazing variant labels without (ES) in both Pricing and No-Price PDFs', () => {
    const cases: Array<{ selectedGlazing: string; expectedPkg: string; expectedLowE: string; expectedStrength: string }> = [
      { selectedGlazing: 'Triple Glazed 180/Clear/180', expectedPkg: 'Triple Glazed', expectedLowE: '180/Clear/180', expectedStrength: 'Tempered' },
      { selectedGlazing: 'Triple Glazed 366/Clear/366', expectedPkg: 'Triple Glazed', expectedLowE: '366/Clear/366', expectedStrength: 'Tempered' },
      { selectedGlazing: 'Triple Glazed Clear/Clear/180', expectedPkg: 'Triple Glazed', expectedLowE: 'Clear/Clear/180', expectedStrength: 'Tempered' },
      { selectedGlazing: '272/i89', expectedPkg: 'Double Glazed', expectedLowE: '272/i89', expectedStrength: 'Tempered' },
      { selectedGlazing: 'Clear on Double i89 (ES)', expectedPkg: 'Double Glazed', expectedLowE: 'Clear/i89', expectedStrength: 'Tempered' },
      { selectedGlazing: 'Obscure/366', expectedPkg: 'Double Glazed', expectedLowE: 'Obscure/366', expectedStrength: 'Tempered' },
      { selectedGlazing: '6mm Lami Clear/6mm Lami 272', expectedPkg: 'Double Glazed', expectedLowE: '6mm Lami Clear/6mm Lami 272', expectedStrength: 'Laminated' },
      { selectedGlazing: 'Triple Glazed Low e 180/180/i89 (ES)', expectedPkg: 'Triple Glazed', expectedLowE: '180/180/i89', expectedStrength: 'Tempered' },
    ];

    for (const includePricing of [true, false]) {
      for (const tc of cases) {
        const cfg = createDefaultQuoteConfig('Capri');
        cfg.selectedGlazing = tc.selectedGlazing;
        const priced = priceQuoteOptions([{ tabId: 'g1', tabName: 'Patio', config: cfg }]);
        const html = renderQuoteHtml({
          quoteId: '99999999-9999-9999-9999-999999999999',
          quoteName: 'Glazing Variant PDF Test',
          catalogVersion: priced.catalogVersion,
          options: priced.options,
          grandTotal: priced.grandTotal,
          includePricing,
        });
        expect(html).toContain(`<div class="spec-val">${tc.expectedPkg}</div>`);
        expect(html).toContain(`<div class="spec-val">${tc.expectedLowE}</div>`);
        expect(html).toContain(`<div class="spec-val">${tc.expectedStrength}</div>`);
        expect(html).not.toContain('(ES)');
      }
    }
  });

  it('renders Renovation Discount flow (Price Before Discount -> Discount % + $ -> Discounted Total -> HST -> Total) and dedicated multi-option Final Price Summary page', () => {
    const pctOpt = createDefaultQuoteConfig('Capri');
    pctOpt.projectType = 'renovation';
    pctOpt.discountType = 'percent';
    pctOpt.discountValue = 10;

    const dollarOpt = createDefaultQuoteConfig('Amalfi');
    dollarOpt.projectType = 'renovation';
    dollarOpt.discountType = 'dollar';
    dollarOpt.discountValue = 500;

    const priced = priceQuoteOptions([
      { tabId: 'r1', tabName: 'Main Patio', config: pctOpt },
      { tabId: 'r2', tabName: 'Garden Walkout', config: dollarOpt },
    ]);

    const html = renderQuoteHtml({
      quoteId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      quoteName: 'Renovation Discount Summary Test',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      includePricing: true,
    });

    // Percent discount order check
    const beforeIdx = html.indexOf('Price Before Discount');
    const discIdx = html.indexOf('Discount (10%)');
    const discTotalIdx = html.indexOf('Discounted Total (Pre-Tax)');
    const hstIdx = html.indexOf('HST (13%)', discTotalIdx);
    const totalIdx = html.indexOf('Option Total', hstIdx);
    expect(beforeIdx).toBeGreaterThan(-1);
    expect(discIdx).toBeGreaterThan(beforeIdx);
    expect(discTotalIdx).toBeGreaterThan(discIdx);
    expect(hstIdx).toBeGreaterThan(discTotalIdx);
    expect(totalIdx).toBeGreaterThan(hstIdx);

    // Fixed dollar discount also shows percentage alongside dollar value
    expect(html).toMatch(/Discount \(\d+(\.\d+)?%\)/);

    // Dedicated Final Price Summary page starts on a new page with itemized pre-tax totals
    expect(html).toContain('<div class="page-break"></div>\n            <div class="section summary-page">');
    expect(html).toContain('Final Price Summary');
    expect(html).toContain('Itemized Pre-Tax Totals');
    expect(html).toContain('Combined Pre-Tax Total');
    expect(html).toContain('Combined Grand Total (2 Options, incl. 13% HST)');
  });

  it('renders boarding-pass Project Details & Option Notes with SVG barcodes in Pricing and No-Pricing PDFs, gating Prepared By on salesRepName', () => {
    const cfg = createDefaultQuoteConfig('Capri');
    const priced = priceQuoteOptions([
      {
        tabId: 'opt-bp-1',
        tabName: 'Main Patio',
        optionNotes: '- Confirm sill pan flashing\n- Keyed exterior cylinder',
        config: cfg,
      },
    ]);

    for (const includePricing of [true, false]) {
      // Default: salesRepName omitted -> Prepared By must NOT appear
      const defaultHtml = renderQuoteHtml({
        quoteId: 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff',
        quoteName: 'Boarding Pass Verification',
        notes: 'Site access via side gate.\n- Deliver before 11am',
        catalogVersion: priced.catalogVersion,
        options: priced.options,
        grandTotal: priced.grandTotal,
        includePricing,
      });

      expect(defaultHtml).toContain('Project Details');
      expect(defaultHtml).toContain('Option Notes');
      expect(defaultHtml).toContain('class="notes-bullet"');
      // Both general and option tickets include deterministic SVG barcodes
      const barcodes = defaultHtml.match(/class="pdf-ticket-barcode"/g) || [];
      expect(barcodes.length).toBe(2);
      expect(defaultHtml).not.toContain('Prepared By');
      expect(defaultHtml).toContain('Quote Ref');

      // General Project Details uses horizontal pass; Option Notes uses vertical in Pricing (two-col) and horizontal in No-Pricing (single-col)
      expect(defaultHtml).toContain('class="notes-pass notes-pass--horizontal');
      if (includePricing) {
        expect(defaultHtml).toContain('class="notes-pass notes-pass--vertical');
      } else {
        expect(defaultHtml).not.toContain('class="notes-pass notes-pass--vertical');
      }

      // With salesRepName toggled ON -> Prepared By renders in both stubs
      const withRepHtml = renderQuoteHtml({
        quoteId: 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff',
        quoteName: 'Boarding Pass Verification',
        notes: 'Site access via side gate.',
        catalogVersion: priced.catalogVersion,
        options: priced.options,
        grandTotal: priced.grandTotal,
        includePricing,
        salesRepName: 'Alex Mercer',
      });
      const preparedMatches = withRepHtml.match(/Prepared By/g) || [];
      expect(preparedMatches.length).toBe(2);
      expect(withRepHtml).toContain('Alex Mercer');
    }

    // Blank / whitespace-only notes render zero ticket cards
    const emptyPriced = priceQuoteOptions([{ tabId: 'opt-empty', tabName: 'Main', optionNotes: '   ', config: cfg }]);
    const emptyHtml = renderQuoteHtml({
      quoteId: 'cccccccc-dddd-eeee-ffff-000000000000',
      notes: '   \n  ',
      catalogVersion: emptyPriced.catalogVersion,
      options: emptyPriced.options,
      grandTotal: emptyPriced.grandTotal,
      includePricing: true,
    });
    expect(emptyHtml).not.toContain('class="pdf-ticket-barcode"');
    expect(emptyHtml).not.toContain('Project Details');
    expect(emptyHtml).not.toContain('Option Notes');

    // Very long project notes (>480 chars) automatically switch to flowable vertical ticket without outer no-break
    const longNoteHtml = renderQuoteHtml({
      quoteId: 'dddddddd-eeee-ffff-0000-111111111111',
      notes: 'Detailed installation scope. '.repeat(25),
      catalogVersion: emptyPriced.catalogVersion,
      options: emptyPriced.options,
      grandTotal: emptyPriced.grandTotal,
      includePricing: true,
    });
    expect(longNoteHtml).toContain('class="notes-pass notes-pass--vertical"');
    expect(longNoteHtml).not.toContain('class="notes-pass notes-pass--vertical no-break"');
  });
});
