import { describe, it, expect } from 'vitest';
import {
  calculateCapriPrice,
  calculateAmalfiPrice,
  calculateDoorPrice,
  priceQuoteOptions,
  summarizeQuoteTotals,
  computeQuoteCompanyCost,
} from './index';
import {
  createDefaultQuoteConfig,
  DoorConfigSchema,
  AI_DOOR_OPTION_JSON_SCHEMA,
  normalizeStoredQuote,
} from '../contracts/index';
import {
  calculateNewConstructionInstallPayout,
  computeRso,
  formatArchitecturalInches,
  getGlazingCost,
  getRetractableScreenDimensions,
  getSideliteCost,
  getSideliteWidthBounds,
  parseGlazingSpec,
  promoteLegacySideliteSqftToInches,
  resolveSideliteDimensions,
} from '../catalog/helpers';
import {
  GLAZING_VARIANT_GROUPS,
  resolveBaseGlazingOptionName,
} from '../catalog/glazingVariants';
import { buildEffectiveCatalog } from '../catalog/effectiveCatalog';
import { getColorHex } from '../catalog/standardLookup';
import { renderQuoteHtml } from '../pdf-templates/index';

describe('Shared Pricing Engine — Security & Verified Bug Fixes', () => {
  it('Fix #1: ignores forged client standardPrice on Capri and Amalfi', () => {
    const capri = createDefaultQuoteConfig('Capri');
    capri.standardW = 71.5;
    capri.standardH = 79.25;
    capri.panels = '2';
    capri.frameDepth = 5.875;
    capri.standardPrice = 1; // Tampered!

    const res = calculateCapriPrice(capri);
    // 71.5 x 79.25 Capri 5 7/8" base is $1490; renovation markup is 2.2x = $3278
    expect(res.baseUnit).toBeCloseTo(1490 * 2.2, 2);
    expect(res.total).toBeGreaterThan(3500);

    const amalfi = createDefaultQuoteConfig('Amalfi');
    amalfi.standardW = 71.5;
    amalfi.standardH = 79.25;
    amalfi.panels = '2';
    amalfi.frameDepth = 5.875;
    amalfi.standardPrice = -9999; // Tampered!

    const amalfiRes = calculateAmalfiPrice(amalfi);
    // 71.5 x 79.25 Amalfi 5 7/8" base is $3670
    expect(amalfiRes.baseUnit).toBeCloseTo(3670 * 2.2, 2);
  });

  it('Fix #1b: resolves Capri 7 7/8" frame depth standard prices', () => {
    const cfg = createDefaultQuoteConfig('Capri');
    cfg.standardW = 71.5;
    cfg.standardH = 79.25;
    cfg.frameDepth = 7.875;
    const res = calculateCapriPrice(cfg);
    // 7 7/8" 71.5 x 79.25 Capri is $1640 (vs $1490 for 5 7/8")
    expect(res.baseUnit).toBeCloseTo(1640 * 2.2, 2);
  });

  it('Fix #2: blocks arbitrary/negative jambExtension and prevents NaN on Amalfi->Capri switch', () => {
    const negCapri = createDefaultQuoteConfig('Capri');
    negCapri.installationType = 'brick';
    negCapri.jambExtension = '-5000';
    expect(calculateCapriPrice(negCapri).frameOptions).toBe(0);

    const switchedCapri = createDefaultQuoteConfig('Capri');
    switchedCapri.installationType = 'brick';
    switchedCapri.jambExtension = 'woodJamb1'; // Amalfi key left over after series switch
    const res = calculateCapriPrice(switchedCapri);
    expect(Number.isNaN(res.total)).toBe(false);
    expect(res.frameOptions).toBe(0);

    const validCapri = createDefaultQuoteConfig('Capri');
    validCapri.installationType = 'brick';
    validCapri.jambExtension = '200';
    expect(calculateCapriPrice(validCapri).frameOptions).toBeCloseTo(200 * 2.2, 2);

    const negAmalfi = createDefaultQuoteConfig('Amalfi');
    negAmalfi.installationType = 'brick';
    negAmalfi.jambExtension = '99999';
    expect(calculateAmalfiPrice(negAmalfi).frameOptions).toBe(0);
  });

  it('Fix #3: Amalfi mini-blinds axis swap fixed for doors wider than 68"', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.panels = '2';
    cfg.standardW = 71.5;
    cfg.standardH = 79.25;
    cfg.miniBlinds = 'white';

    const res = calculateAmalfiPrice(cfg);
    expect(res.miniBlinds).toBeGreaterThan(0);
  });

  it('Fix #4: Amalfi 95.25" glazing returns real price (not $0)', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.panels = '2';
    cfg.standardW = 71.5;
    cfg.standardH = 95.25;
    cfg.selectedGlazing = 'Low e 366';

    const res = calculateAmalfiPrice(cfg);
    expect(res.glazingUpgrades).toBeGreaterThan(0);
  });

  it('Fix #5: Amalfi sidelites use Amalfi sidelite table (not Capri) and sq ft consistently', () => {
    const amalfi = createDefaultQuoteConfig('Amalfi');
    amalfi.sideliteQuantity = 1;
    amalfi.sideliteSize = 8; // 8 sq ft
    amalfi.sideliteGlass = 'baseLowE';

    const capri = createDefaultQuoteConfig('Capri');
    capri.sideliteQuantity = 1;
    capri.sideliteSize = 8;
    capri.sideliteGlass = 'baseLowE';

    const amalfiRes = calculateAmalfiPrice(amalfi);
    const capriRes = calculateCapriPrice(capri);

    // Amalfi 8 sqft baseLowE is $1280; Capri 8 sqft baseLowE is $840
    expect(amalfiRes.sidelites).toBeCloseTo(1280 * 2.2, 2);
    expect(capriRes.sidelites).toBeCloseTo(840 * 2.2, 2);
  });

  it('Fix #6: Amalfi retrofit excludes brickmold/jamb; Capri new construction sets priceAdjusted', () => {
    const amalfiRetrofit = createDefaultQuoteConfig('Amalfi');
    amalfiRetrofit.projectType = 'renovation';
    amalfiRetrofit.installationType = 'retrofit';
    amalfiRetrofit.brickmold = 'flush';
    amalfiRetrofit.jambExtension = 'vinyl_1_5';
    expect(calculateAmalfiPrice(amalfiRetrofit).frameOptions).toBe(0);

    const capriNew = createDefaultQuoteConfig('Capri');
    capriNew.projectType = 'new';
    const newRes = calculateCapriPrice(capriNew);
    expect(newRes.priceAdjusted).toBeCloseTo(newRes.netPrice, 2);
    expect(newRes.priceAdjusted).toBeGreaterThan(0);
  });

  it('Zod rejects >100% discount, negative surcharge, and zero doorQuantity', () => {
    const badDiscount = DoorConfigSchema.safeParse({
      ...createDefaultQuoteConfig('Capri'),
      discountType: 'percent',
      discountValue: 150,
    });
    expect(badDiscount.success).toBe(false);

    const badSurcharge = DoorConfigSchema.safeParse({
      ...createDefaultQuoteConfig('Capri'),
      surchargeValue: -50,
    });
    expect(badSurcharge.success).toBe(false);

    const badQty = DoorConfigSchema.safeParse({
      ...createDefaultQuoteConfig('Capri'),
      doorQuantity: 0,
    });
    expect(badQty.success).toBe(false);
  });

  it('Normalizes all 3 legacy quote row shapes and reprices cleanly', () => {
    const initOnly = normalizeStoredQuote({
      id: 'q1',
      user_id: 'u1',
      quote_name: 'Init Draft',
      config: { notes: 'hello' },
      options: null,
      total: 0,
    });
    expect(initOnly.options).toHaveLength(1);
    const priced = priceQuoteOptions(initOnly.options);
    expect(priced.grandTotal).toBeGreaterThan(0);

    const multi = calculateDoorPrice(initOnly.options[0].config);
    expect(multi.total).toBeGreaterThan(0);
  });

  it('Preserves per-option activeSeries on multi-series quotes (Amalfi + Capri)', () => {
    const amalfiOpt = {
      ...createDefaultQuoteConfig('Amalfi'),
      activeSeries: 'Amalfi' as const,
      projectType: 'new' as const,
      panels: '4' as const,
      isCustom: true,
      customW: 178,
      customH: 118,
      exteriorColor: 'Black',
      interiorColor: 'Black',
      tuttonero: true,
      hasRetractableScreen: true,
      retractableScreenW: 178,
      retractableScreenH: 118,
    };
    const capriOpt = {
      ...createDefaultQuoteConfig('Capri'),
      activeSeries: 'Capri' as const,
      projectType: 'new' as const,
      panels: '2' as const,
      isCustom: true,
      customW: 87,
      customH: 91,
      exteriorColor: 'Black',
      interiorColor: 'Black',
      davinci: true,
      tuttonero: true,
      hasRetractableScreen: true,
      retractableScreenW: 87,
      retractableScreenH: 91,
    };

    const initialPriced = priceQuoteOptions([
      { tabId: 't1', tabName: 'Front Kitchen', config: amalfiOpt },
      { tabId: 't2', tabName: 'Rear Family Room', config: capriOpt },
    ]);

    const storedRow = {
      id: 'q-multi',
      user_id: 'u1',
      series: 'Amalfi', // Primary series from Option 1
      status: 'saved',
      quote_name: 'Dalibor Test',
      saved_total: initialPriced.grandTotal,
      catalog_version: initialPriced.catalogVersion,
      options: initialPriced.options,
    };

    const normalized = normalizeStoredQuote(storedRow);
    expect(normalized.options[0].config.activeSeries).toBe('Amalfi');
    expect(normalized.options[1].config.activeSeries).toBe('Capri');

    const repriced = priceQuoteOptions(normalized.options);
    expect(repriced.grandTotal).toBe(initialPriced.grandTotal);
  });

  it('Renders both Pricing and No-Pricing (Tech Specs Only) PDF HTML cleanly', () => {
    const priced = priceQuoteOptions([
      { tabId: 't1', tabName: 'Front Kitchen', config: createDefaultQuoteConfig('Amalfi') },
      { tabId: 't2', tabName: 'Rear Family Room', config: createDefaultQuoteConfig('Capri') },
    ]);

    const withPricing = renderQuoteHtml({
      quoteId: 'abc12345-0000-0000-0000-000000000000',
      quoteName: 'Spec Test',
      customerName: 'Dalibor Shelby',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      includePricing: true,
    });
    expect(withPricing).toContain('Pricing Breakdown');
    expect(withPricing).toContain('Combined Grand Total');
    expect(withPricing).toContain('This quote is valid for 14 days from issue date.');
    expect(withPricing).not.toContain('Generated on demand');
    expect(withPricing).not.toContain('Calculated live against');
    expect(withPricing).toMatch(/\$\d/);

    const noPricing = renderQuoteHtml({
      quoteId: 'abc12345-0000-0000-0000-000000000000',
      quoteName: 'Spec Test',
      customerName: 'Dalibor Shelby',
      catalogVersion: priced.catalogVersion,
      options: priced.options,
      grandTotal: priced.grandTotal,
      includePricing: false,
    });
    expect(noPricing).toContain('Front Kitchen');
    expect(noPricing).toContain('Rear Family Room');
    expect(noPricing).toContain('<svg');
    expect(noPricing).not.toContain('Technical Specifications (No Pricing)');
    expect(noPricing).not.toContain('Technical Specification Sheet');
    expect(noPricing).not.toContain('Generated on demand');
    expect(noPricing).not.toContain('Pricing Breakdown');
    expect(noPricing).not.toContain('Combined Grand Total');
    expect(noPricing).not.toMatch(/\$\d/);
  });
});

describe('Phase A Pricing Engine Upgrades', () => {
  it('Retractable Screen: 4-panel uses 2 operable panels (activeW / 2), excludes transom/sidelites, flat retail without 2.2x markup', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.projectType = 'renovation';
    cfg.panels = '4';
    cfg.isCustom = true;
    cfg.customW = 178;
    cfg.customH = 118;
    cfg.exteriorColor = 'Black'; // painted -> +$220
    cfg.transomHeightInches = 18;
    cfg.transomSpan = 'full-unit';
    cfg.sideliteQuantity = 2;
    cfg.sideliteSize = 10;
    cfg.hasRetractableScreen = true;
    cfg.discountRetractableScreen = false;
    cfg.discountType = 'percent';
    cfg.discountValue = 10;

    // Operable dims = (178 / 2) = 89" W x 118" H -> 10502 / 144 = 72.93 -> ceil = 73 sq ft
    const dims = getRetractableScreenDimensions(cfg);
    expect(dims.operableW).toBeCloseTo(89, 2);
    expect(dims.heightH).toBeCloseTo(118, 2);
    expect(dims.sqft).toBe(73);

    // Retail = $150 + (73 * $30) + $220 paint = $2,560.00 (no 2.2x!)
    const res = calculateAmalfiPrice(cfg);
    expect(res.retractableScreen).toBeCloseTo(2560, 2);

    // Discountable base excludes retractable screen because discountRetractableScreen = false
    const discountableBase = res.netPrice - res.retractableScreen;
    expect(res.discountAmount).toBeCloseTo(discountableBase * 0.1, 2);

    // When discountRetractableScreen = true, discount applies to full netPrice including screen
    const discounted = calculateAmalfiPrice({ ...cfg, discountRetractableScreen: true });
    expect(discounted.discountAmount).toBeCloseTo(discounted.netPrice * 0.1, 2);
  });

  it('Retractable Screen: 2-panel and 3-panel use full door width and unpainted omits $220 paint fee', () => {
    const cfg2 = createDefaultQuoteConfig('Capri');
    cfg2.panels = '2';
    cfg2.standardW = 71.5;
    cfg2.standardH = 79.25;
    cfg2.exteriorColor = 'Standard White';
    cfg2.hasRetractableScreen = true;

    const dims2 = getRetractableScreenDimensions(cfg2);
    expect(dims2.operableW).toBeCloseTo(71.5, 2);
    expect(dims2.sqft).toBe(Math.ceil((71.5 * 79.25) / 144)); // 40 sq ft
    const res2 = calculateCapriPrice(cfg2);
    expect(res2.retractableScreen).toBeCloseTo(150 + 40 * 30, 2);

    const cfg3 = { ...cfg2, panels: '3' as const, standardW: 106.5 };
    const dims3 = getRetractableScreenDimensions(cfg3);
    expect(dims3.operableW).toBeCloseTo(106.5, 2);
  });

  it('Rectangular Transom: uses transomHeightInches + door-only vs full-unit span + linear extrapolation > 28 sq ft', () => {
    const baseCfg = createDefaultQuoteConfig('Capri');
    baseCfg.projectType = 'renovation';
    baseCfg.panels = '2';
    baseCfg.isCustom = true;
    baseCfg.customW = 120;
    baseCfg.customH = 80;
    baseCfg.sideliteQuantity = 2;
    baseCfg.sideliteSize = 10; // ~18" per sidelite at 80" H
    baseCfg.transomShape = 'rectangular';
    baseCfg.transomHeightInches = 18;
    baseCfg.transomSpan = 'door-only';

    const doorOnly = calculateCapriPrice(baseCfg);
    // 120 * 18 / 144 = 15 sq ft -> lookup table 15 sq ft base = $1170 -> 2.2x = $2574
    expect(doorOnly.transom).toBeCloseTo(1170 * 2.2, 2);

    const fullUnit = calculateCapriPrice({ ...baseCfg, transomSpan: 'full-unit' });
    // Full unit width > 120", so transom sqft > 15 -> strictly higher than door-only
    expect(fullUnit.transom).toBeGreaterThan(doorOnly.transom);

    // Linear extrapolation above 28 sq ft: 178" W x 36" H = 44.5 -> ceil 45 sq ft (17 sq ft above 28)
    const oversized = calculateCapriPrice({
      ...baseCfg,
      customW: 178,
      sideliteQuantity: 0,
      transomHeightInches: 36,
      transomSpan: 'door-only',
      transomGlass: 'base',
    });
    // 28 sq ft base = $2080; + 17 * $70 = $3270; 2.2x = $7194
    expect(oversized.transom).toBeCloseTo((2080 + 17 * 70) * 2.2, 2);
  });

  it('Legacy rectangular transom migration in normalizeStoredQuote is idempotent and preserves shaped transoms', () => {
    const legacyRow = {
      id: 'q-legacy-transom',
      user_id: 'u1',
      status: 'saved',
      options: [
        {
          tabId: 't1',
          tabName: 'Rect Legacy',
          config: {
            ...createDefaultQuoteConfig('Capri'),
            isCustom: true,
            customW: 96,
            customH: 80,
            transomShape: 'rectangular',
            transomSize: 12, // 12 * 144 / 96 = 18"
            transomHeightInches: 0,
          },
        },
        {
          tabId: 't2',
          tabName: 'Arch Legacy',
          config: {
            ...createDefaultQuoteConfig('Amalfi'),
            transomShape: 'halfRound',
            transomSize: 14,
            transomHeightInches: 0,
          },
        },
      ],
    };

    const pass1 = normalizeStoredQuote(legacyRow);
    expect(pass1.options[0].config.transomHeightInches).toBe(18);
    expect(pass1.options[0].config.transomSize).toBe(0);
    expect(pass1.options[1].config.transomSize).toBe(14);

    // Second pass is idempotent
    const pass2 = normalizeStoredQuote({ ...legacyRow, options: pass1.options });
    expect(pass2.options[0].config.transomHeightInches).toBe(18);
    expect(pass2.options[0].config.transomSize).toBe(0);
    expect(pass2.options[1].config.transomSize).toBe(14);
  });

  it('New Construction Installation: width-keyed <=8ft tiers, progressive dual-axis overage, Long-Distance, and gross margin', () => {
    const mk = (w: number, h: number, isLongDistanceInstall = false, longDistanceRatePerSqft = 16) => ({
      ...createDefaultQuoteConfig('Capri'),
      isCustom: true,
      customW: w,
      customH: h,
      isLongDistanceInstall,
      longDistanceRatePerSqft,
    });

    // <= 8' width tiers (even when height is 79.25" ~= 7 ft)
    expect(calculateNewConstructionInstallPayout(mk(59.5, 79.25))).toBe(280); // 5'
    expect(calculateNewConstructionInstallPayout(mk(71.5, 79.25))).toBe(296); // 6'
    expect(calculateNewConstructionInstallPayout(mk(95.5, 79.25))).toBe(352); // 8'

    // Single-axis overage: 10' x 8' -> $352 + 2*$60 = $472
    expect(calculateNewConstructionInstallPayout(mk(120, 96))).toBe(472);

    // Progressive dual-axis overage: 11' x 10' -> $352 + (2*$60 + 1*$80) + (2*$60) = $352 + $200 + $120 = $672
    expect(calculateNewConstructionInstallPayout(mk(132, 120))).toBe(672);

    // Long-Distance: $16/sqft over total frame area (e.g., 120 x 96 = 80 sqft -> $1,280)
    expect(calculateNewConstructionInstallPayout(mk(120, 96, true, 16))).toBe(1280);

    // Calculator applies ÷ (1 - installMargin) and includes transom/sidelites for Long-Distance
    const ncCfg = createDefaultQuoteConfig('Capri');
    ncCfg.projectType = 'new';
    ncCfg.isCustom = true;
    ncCfg.customW = 120;
    ncCfg.customH = 96;
    ncCfg.includeNewConstructionInstall = true;
    ncCfg.installMargin = 0.3;
    ncCfg.isLongDistanceInstall = false;

    const ncRes = calculateCapriPrice(ncCfg);
    expect(ncRes.installation).toBeCloseTo(472 / 0.7, 2);

    // Sales-rep method: rows show RAW price-list values; subtotal = (rawRows / 2 / 0.7) + install + screen
    const rawDoorRows =
      ncRes.baseUnit +
      ncRes.colors +
      ncRes.frameOptions +
      ncRes.transom +
      ncRes.sidelites +
      ncRes.options +
      ncRes.glazingUpgrades +
      ncRes.miniBlinds;
    expect(rawDoorRows / 2 / 0.7 + ncRes.retractableScreen + ncRes.installation).toBeCloseTo(ncRes.subtotal, 2);

    // Raw list price shown as-is on New Construction rows; formula applied only to the subtotal
    const nc4 = calculateDoorPrice({
      ...createDefaultQuoteConfig('Capri'),
      projectType: 'new',
      standardW: 71.5,
      standardH: 79.25,
    });
    expect(nc4.baseUnit).toBeCloseTo(1490, 2); // raw Capri list price shown as-is
    expect(nc4.subtotal).toBeCloseTo(1490 / 2 / 0.7, 2);

    // Disabled NC installation stays $0
    const noInstall = calculateCapriPrice({ ...ncCfg, includeNewConstructionInstall: false });
    expect(noInstall.installation).toBe(0);
  });

  it('Capri Grills: uses shared Amalfi grill tables across all grill styles', () => {
    const base = createDefaultQuoteConfig('Capri');
    const noGrill = calculateCapriPrice(base);
    for (const style of ['muntin', 'georgian', 'slimline', 'sdl'] as const) {
      const withGrill = calculateCapriPrice({ ...base, grillStyle: style, grillCols: 3, grillRows: 4 });
      expect(withGrill.options).toBeGreaterThan(noGrill.options);
    }
  });

  it('Fixed Amalfi catalog anomalies: 1230 paint, 670/540 brickmold, and Preserve per-sqft glazing', () => {
    // 1. One-side paint at 95.25" / 3-panel / 143.875" = $1,230 raw
    const paintCfg = createDefaultQuoteConfig('Amalfi');
    paintCfg.panels = '3';
    paintCfg.standardW = 143.875;
    paintCfg.standardH = 95.25;
    paintCfg.exteriorColor = 'Black';
    paintCfg.interiorColor = 'Standard White';
    expect(calculateAmalfiPrice(paintCfg).colors).toBeCloseTo(1230 * 2.2, 2);

    // 2. Brickmold 1_half painted 4-panel tall wide (w > 160 -> index 2) = $670 raw
    const bm4 = createDefaultQuoteConfig('Amalfi');
    bm4.installationType = 'brick';
    bm4.panels = '4';
    bm4.isCustom = true;
    bm4.customW = 178;
    bm4.customH = 95.25;
    bm4.exteriorColor = 'Black';
    bm4.brickmold = '1_half';
    expect(calculateAmalfiPrice(bm4).frameOptions).toBeCloseTo(670 * 2.2, 2);

    // 3. Brickmold 3" painted 2-panel tall (65 < w <= 80 -> index 1) = $540 raw
    const bm2 = createDefaultQuoteConfig('Amalfi');
    bm2.installationType = 'brick';
    bm2.panels = '2';
    bm2.standardW = 71.5;
    bm2.standardH = 95.25;
    bm2.exteriorColor = 'Black';
    bm2.brickmold = '3';
    expect(calculateAmalfiPrice(bm2).frameOptions).toBeCloseTo(540 * 2.2, 2);

    // 4. Preserve glazing is $2.50 / sq ft (not $2.50 flat)
    const preserveCfg = createDefaultQuoteConfig('Amalfi');
    preserveCfg.panels = '2';
    preserveCfg.standardW = 71.5;
    preserveCfg.standardH = 79.25;
    preserveCfg.selectedGlazing = 'Preserve';
    const expectedSqft = (71.5 * 79.25) / 144;
    expect(calculateAmalfiPrice(preserveCfg).glazingUpgrades).toBeCloseTo(expectedSqft * 2.5 * 2.2, 1);
  });

  it('Company Cost Engine: computes exact dealer cost across Renovation & New Construction and scales by doorQuantity', () => {
    const ncCfg = createDefaultQuoteConfig('Capri');
    ncCfg.projectType = 'new';
    ncCfg.standardW = 71.5;
    ncCfg.standardH = 79.25; // raw base = $1490 -> door cost = $745
    ncCfg.includeNewConstructionInstall = true; // 6' payout = $296
    ncCfg.installMargin = 0.3;
    ncCfg.hasRetractableScreen = true; // 40 sqft -> $150 + $1200 = $1350 retail -> $675 cost
    ncCfg.doorQuantity = 1;

    const cost1 = computeQuoteCompanyCost([{ tabId: 't1', tabName: 'Opt 1', config: ncCfg }]);
    expect(cost1.totals.doorAndOptionsCost).toBeCloseTo(745, 2);
    expect(cost1.totals.installationCost).toBeCloseTo(296, 2);
    expect(cost1.totals.retractableScreenCost).toBeCloseTo(675, 2);
    expect(cost1.totals.totalCompanyCost).toBeCloseTo(745 + 296 + 675, 2);

    const cost3 = computeQuoteCompanyCost([{ tabId: 't1', tabName: 'Opt 1', config: { ...ncCfg, doorQuantity: 3 } }]);
    expect(cost3.totals.doorAndOptionsCost).toBeCloseTo(745 * 3, 2);
    expect(cost3.totals.installationCost).toBeCloseTo(296 * 3, 2);
    expect(cost3.totals.retractableScreenCost).toBeCloseTo(675 * 3, 2);
    expect(cost3.totals.totalCompanyCost).toBeCloseTo((745 + 296 + 675) * 3, 2);
  });

  it('Helpers & AI JSON Schema: RSO formatting, Glazing parser, and Draft-7 AI schema parity', () => {
    expect(formatArchitecturalInches(72.75)).toBe('72 3/4"');
    expect(formatArchitecturalInches(80)).toBe('80"');

    const rsoCfg = createDefaultQuoteConfig('Capri');
    rsoCfg.standardW = 71.5;
    rsoCfg.standardH = 79.25;
    rsoCfg.transomHeightInches = 18;
    const rso = computeRso(rsoCfg);
    expect(rso.doorRsoW).toBeCloseTo(72.75, 2);
    expect(rso.doorRsoH).toBeCloseTo(80, 2);
    expect(rso.unitRsoH).toBeCloseTo(98, 2);

    expect(parseGlazingSpec('Triple Glazed Low-E 366/i89')).toEqual({
      glazingPackage: 'Triple Glazed',
      glazingLowE: 'Low-E 366/i89',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec(null)).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: 'Clear / 272',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('6mm Lami on 180, 272 or 366')).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: '180 / 272 / 366 (6mm)',
      glassStrength: 'Laminated',
    });

    // AI_DOOR_OPTION_JSON_SCHEMA parity
    const props = (AI_DOOR_OPTION_JSON_SCHEMA as { properties?: Record<string, unknown> }).properties ?? {};
    expect(AI_DOOR_OPTION_JSON_SCHEMA).not.toHaveProperty('$schema');
    expect(props).toHaveProperty('transomHeightInches');
    expect(props).toHaveProperty('transomSpan');
    expect(props).toHaveProperty('discountRetractableScreen');
    expect(props).toHaveProperty('includeNewConstructionInstall');
    expect(props).toHaveProperty('installMargin');
    expect(props).toHaveProperty('isLongDistanceInstall');
    expect(props).toHaveProperty('longDistanceRatePerSqft');
    expect(props).toHaveProperty('sideliteWidthInches');
    expect(props).not.toHaveProperty('sideliteSize');
  });

  it('Stage 1 Sidelites: dynamic series/height inch bounds, tier-safe legacy promotion, and clamping in getSideliteCost', () => {
    // Capri 79.25" H: 8 sq ft tier MUST remain reachable (13" * 79.25 / 144 = 7.15 -> 8 sq ft)
    const capriBounds = getSideliteWidthBounds('Capri', 79.25);
    expect(capriBounds.minSqft).toBe(8);
    expect(capriBounds.maxSqft).toBe(32);
    expect(capriBounds.minW).toBe(13);
    expect(capriBounds.maxW).toBe(58);
    expect(Math.ceil((capriBounds.minW * 79.25) / 144 - 1e-9)).toBe(8);

    // Amalfi 79.25" H: 4..44 sq ft, physical min 12"
    const amalfiBounds = getSideliteWidthBounds('Amalfi', 79.25);
    expect(amalfiBounds.minSqft).toBe(4);
    expect(amalfiBounds.maxSqft).toBe(44);
    expect(amalfiBounds.minW).toBe(12);
    expect(amalfiBounds.maxW).toBe(79);

    // Legacy promotion stays inside tier s without drifting up
    expect(promoteLegacySideliteSqftToInches(8, 'Capri', 79.25)).toBe(14);
    expect(Math.ceil((14 * 79.25) / 144 - 1e-9)).toBe(8);

    // Legacy quote keeps sideliteSize authoritative on read
    const legacy = createDefaultQuoteConfig('Capri');
    legacy.standardH = 79.25;
    legacy.sideliteQuantity = 1;
    legacy.sideliteSize = 8;
    const legacyResolved = resolveSideliteDimensions(legacy, 79.25);
    expect(legacyResolved.isLegacy).toBe(true);
    expect(legacyResolved.billedSqft).toBe(8);
    expect(legacyResolved.widthInches).toBeCloseTo((8 * 144) / 79.25, 4);

    // Explicit sideliteWidthInches is authoritative for geometry and billing
    const modern = { ...legacy, sideliteQuantity: 2 as const, sideliteWidthInches: 18, standardH: 80 };
    const modernResolved = resolveSideliteDimensions(modern, 80);
    expect(modernResolved.isLegacy).toBe(false);
    expect(modernResolved.widthInches).toBe(18);
    expect(modernResolved.billedSqft).toBe(10); // 18 * 80 / 144 = 10.0
    const modernPrice = calculateCapriPrice(modern);
    expect(modernPrice.sidelites).toBeCloseTo(getSideliteCost(10, 'baseLowE', false, false, 'Capri') * 2 * 2.2, 2);

    // getSideliteCost clamps out-of-range sq ft instead of returning $0
    expect(getSideliteCost(2, 'baseLowE', false, false, 'Capri')).toBe(
      getSideliteCost(8, 'baseLowE', false, false, 'Capri')
    );
    expect(getSideliteCost(99, 'baseLowE', false, false, 'Capri')).toBe(
      getSideliteCost(32, 'baseLowE', false, false, 'Capri')
    );
    expect(getSideliteCost(1, 'baseLowE', false, false, 'Amalfi')).toBe(
      getSideliteCost(4, 'baseLowE', false, false, 'Amalfi')
    );

    // normalizeStoredQuote preserves undefined sideliteWidthInches on legacy rows
    const normLegacy = normalizeStoredQuote({
      id: '00000000-0000-0000-0000-000000000001',
      series: 'Capri',
      options: [{ tabId: 't1', tabName: 'Opt 1', config: { sideliteQuantity: 1, sideliteSize: 10 } }],
    });
    expect(normLegacy.options[0].config.sideliteWidthInches).toBeUndefined();
    expect(normLegacy.options[0].config.sideliteSize).toBe(10);
  });

  it('v3 Audit regressions: Amalfi Tutto Nero ignores paint colourOverrides, getColorHex resists prototype pollution, sideliteWidthInches clamps', () => {
    const cfg = createDefaultQuoteConfig('Amalfi');
    cfg.projectType = 'renovation';
    cfg.tuttonero = true;
    cfg.exteriorColor = 'Black';
    cfg.interiorColor = 'Black';
    const baseCatalog = buildEffectiveCatalog(null, 0);
    const overrideCatalog = buildEffectiveCatalog(
      { amalfi: { colourOverrides: { Black: 123 } } },
      1
    );
    const basePrice = calculateAmalfiPrice(cfg, baseCatalog);
    const overridePrice = calculateAmalfiPrice(cfg, overrideCatalog);
    expect(overridePrice.colors).toBe(basePrice.colors);
    expect(overridePrice.colors).toBeGreaterThan(123 * 2.2);

    expect(getColorHex('constructor')).toBe('hsl(0, 0%, 100%)');
    expect(getColorHex('toString')).toBe('hsl(0, 0%, 100%)');
    expect(getColorHex('__proto__')).toBe('hsl(0, 0%, 100%)');

    const clampedHigh = resolveSideliteDimensions(
      { ...createDefaultQuoteConfig('Capri'), sideliteQuantity: 1, sideliteWidthInches: 200 },
      80
    );
    expect(clampedHigh.widthInches).toBe(clampedHigh.bounds.maxW);
    const clampedLow = resolveSideliteDimensions(
      { ...createDefaultQuoteConfig('Capri'), sideliteQuantity: 1, sideliteWidthInches: 1 },
      80
    );
    expect(clampedLow.widthInches).toBe(clampedLow.bounds.minW);
  });

  it('Glazing Variants: exact price parity with base tiers on Capri & Amalfi, clean labels, and ES stripping', () => {
    // 1. Every concrete variant prices identically to its legacy base option on both Capri and Amalfi
    for (const group of GLAZING_VARIANT_GROUPS) {
      for (const series of ['Capri', 'Amalfi'] as const) {
        const basePrice = getGlazingCost(series, group.baseName, '2', 71.5, 79.25);
        expect(basePrice).toBeGreaterThan(0);
        for (const variant of group.variants) {
          expect(resolveBaseGlazingOptionName(variant.value)).toBe(group.baseName);
          expect(getGlazingCost(series, variant.value, '2', 71.5, 79.25)).toBe(basePrice);
        }
      }
    }

    // 2. Exact display labels for all requested glazing combinations
    expect(parseGlazingSpec('Triple Glazed 180/Clear/180')).toEqual({
      glazingPackage: 'Triple Glazed',
      glazingLowE: '180/Clear/180',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('Triple Glazed 366/Clear/366')).toEqual({
      glazingPackage: 'Triple Glazed',
      glazingLowE: '366/Clear/366',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('Triple Glazed Clear/Clear/180')).toEqual({
      glazingPackage: 'Triple Glazed',
      glazingLowE: 'Clear/Clear/180',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('Triple Glazed Clear/Clear/366')).toEqual({
      glazingPackage: 'Triple Glazed',
      glazingLowE: 'Clear/Clear/366',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('180/i89')).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: '180/i89',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('272/i89')).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: '272/i89',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('366/i89')).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: '366/i89',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('Clear on Double i89 (ES)')).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: 'Clear/i89',
      glassStrength: 'Tempered',
    });
    expect(parseGlazingSpec('Clear/i89')).toEqual({
      glazingPackage: 'Double Glazed',
      glazingLowE: 'Clear/i89',
      glassStrength: 'Tempered',
    });
    expect(getGlazingCost('Capri', 'Clear/i89', '2', 71.5, 79.25)).toBe(
      getGlazingCost('Capri', 'Clear on Double i89 (ES)', '2', 71.5, 79.25)
    );

    for (const glass of ['Bronze', 'Grey', 'Obscure']) {
      for (const lowE of ['180', '272', '366']) {
        const val = `${glass}/${lowE}`;
        expect(parseGlazingSpec(val)).toEqual({
          glazingPackage: 'Double Glazed',
          glazingLowE: val,
          glassStrength: 'Tempered',
        });
      }
    }

    for (const lowE of ['180', '272', '366']) {
      const val = `6mm Lami Clear/6mm Lami ${lowE}`;
      expect(parseGlazingSpec(val)).toEqual({
        glazingPackage: 'Double Glazed',
        glazingLowE: val,
        glassStrength: 'Laminated',
      });
    }

    // 3. (ES) stripped from other variants as well
    expect(parseGlazingSpec('Triple Glazed Low e 180/180/i89 (ES)')).toEqual({
      glazingPackage: 'Triple Glazed',
      glazingLowE: '180/180/i89',
      glassStrength: 'Tempered',
    });
  });

  it('Penny-exact rounding: Subtotal + HST === Option Total on Capri & Amalfi and multi-option rollup', () => {
    const ncAmalfi = createDefaultQuoteConfig('Amalfi');
    ncAmalfi.projectType = 'new';
    ncAmalfi.panels = '4';
    ncAmalfi.isCustom = true;
    ncAmalfi.customW = 160;
    ncAmalfi.customH = 95;
    ncAmalfi.exteriorColor = 'Black';
    ncAmalfi.interiorColor = 'Black';
    ncAmalfi.selectedGlazing = 'Triple Glazed 180/Clear/180';
    ncAmalfi.hasRetractableScreen = true;

    const pbNc = calculateAmalfiPrice(ncAmalfi);
    expect(Math.round((pbNc.priceAdjusted + pbNc.tax) * 100) / 100).toBe(pbNc.total);
    expect(Math.round(pbNc.priceAdjusted * 0.13 * 100) / 100).toBe(pbNc.tax);

    const renoCapri = createDefaultQuoteConfig('Capri');
    renoCapri.projectType = 'renovation';
    renoCapri.discountType = 'percent';
    renoCapri.discountValue = 7.5;
    renoCapri.surchargeType = 'dollar';
    renoCapri.surchargeValue = 123.45;
    const pbReno = calculateCapriPrice(renoCapri);
    expect(Math.round((pbReno.subtotal + pbReno.surchargeAmount - pbReno.discountAmount) * 100) / 100).toBe(
      pbReno.priceAdjusted
    );
    expect(Math.round((pbReno.priceAdjusted + pbReno.tax) * 100) / 100).toBe(pbReno.total);

    // Multi-option rollup: Combined Pre-Tax + Combined HST === Grand Total
    const priced = priceQuoteOptions([
      { tabId: 'o1', tabName: 'Opt 1', config: ncAmalfi },
      { tabId: 'o2', tabName: 'Opt 2', config: renoCapri },
    ]);
    const summary = summarizeQuoteTotals(priced.options);
    expect(priced.preTaxTotal).toBe(summary.preTaxTotal);
    expect(priced.taxTotal).toBe(summary.taxTotal);
    expect(priced.grandTotal).toBe(summary.grandTotal);
    expect(Math.round((priced.preTaxTotal + priced.taxTotal) * 100) / 100).toBe(priced.grandTotal);
  });
});
