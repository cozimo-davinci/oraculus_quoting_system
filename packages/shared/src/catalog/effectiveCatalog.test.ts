import { describe, expect, it } from 'vitest';
import {
  BASE_CATALOG,
  CatalogPatchSchema,
  buildEffectiveCatalog,
  standardDoorPriceKey,
} from './effectiveCatalog';
import {
  calculateDoorPrice,
  computeQuoteCompanyCost,
  priceQuoteOptions,
  validateEffectiveCatalogSmoke,
} from '../pricing/index';
import { createDefaultQuoteConfig } from '../contracts/index';

describe('CatalogPatchSchema validation', () => {
  it('rejects negative values, NaN, Infinity, and unknown fields', () => {
    expect(CatalogPatchSchema.safeParse({ rates: { hstRate: -0.05 } }).success).toBe(false);
    expect(CatalogPatchSchema.safeParse({ rates: { renovationMarkup: Number.NaN } }).success).toBe(false);
    expect(CatalogPatchSchema.safeParse({ rates: { retractableScreenPerSqft: Infinity } }).success).toBe(false);
    expect(CatalogPatchSchema.safeParse({ unknownSection: {} }).success).toBe(false);
    expect(
      CatalogPatchSchema.safeParse({ capri: { standardDoorPrices: { '79.25|2|71.5|5.875': -10 } } }).success
    ).toBe(false);
  });

  it('accepts valid partial patches', () => {
    const res = CatalogPatchSchema.safeParse({
      rates: { retractableScreenPerSqft: 35, ncInstallTier5: 300 },
      capri: { standardDoorPrices: { '79.25|2|71.5|5.875': 1600 } },
      transomOverrides: { '12': { base: 999 } },
    });
    expect(res.success).toBe(true);
  });
});

describe('buildEffectiveCatalog & live pricing overrides', () => {
  it('applies Capri standard price, rate, transom, and install overrides consistently', () => {
    const cfg = {
      ...createDefaultQuoteConfig('Capri'),
      standardW: 71.5,
      standardH: 79.25,
      frameDepth: 5.875,
      panels: '2' as const,
      projectType: 'renovation' as const,
      installationType: 'retrofit' as const,
      hasRetractableScreen: true,
    };

    const basePb = calculateDoorPrice(cfg, BASE_CATALOG);
    const basePriceKey = standardDoorPriceKey(79.25, '2', 71.5, 5.875);
    const baseDoorEntry = BASE_CATALOG.capriStandardSizes5_875['2'].find(
      (s) => s.w === 71.5 && s.h === 79.25
    )!;

    const patched = buildEffectiveCatalog(
      {
        rates: { retractableScreenPerSqft: 40 },
        capri: {
          standardDoorPrices: {
            [basePriceKey]: baseDoorEntry.price + 100,
          },
        },
      },
      3
    );

    expect(patched.version).toBe('2026.2-v3');
    const nextPb = calculateDoorPrice(cfg, patched);

    // Base unit jumps by $100 * 2.2 = $220
    expect(nextPb.baseUnit - basePb.baseUnit).toBeCloseTo(220, 2);
    // Retractable screen (71.5 * 79.25 / 144 = ceil 40 sqft) jumps by 40 * ($40 - $30) = $400
    expect(nextPb.retractableScreen - basePb.retractableScreen).toBeCloseTo(400, 2);

    const pricedQuote = priceQuoteOptions([{ tabName: 'Option 1', config: cfg }], patched);
    expect(pricedQuote.catalogVersion).toBe('2026.2-v3');

    const baseCost = computeQuoteCompanyCost([{ tabName: 'Option 1', config: cfg }], BASE_CATALOG);
    const patchedCost = computeQuoteCompanyCost([{ tabName: 'Option 1', config: cfg }], patched);
    // Door cost increases by $100 / 2 = $50; screen cost increases by $400 / 2 = $200
    expect(patchedCost.totals.doorAndOptionsCost - baseCost.totals.doorAndOptionsCost).toBeCloseTo(50, 2);
    expect(patchedCost.totals.retractableScreenCost - baseCost.totals.retractableScreenCost).toBeCloseTo(200, 2);
  });

  it('passes deterministic smoke validation on baseline and patched catalogs', () => {
    const baseSmoke = validateEffectiveCatalogSmoke(BASE_CATALOG);
    expect(baseSmoke.ok).toBe(true);
    expect(baseSmoke.samples.length).toBe(4);

    const patched = buildEffectiveCatalog({ rates: { hstRate: 0.15 } }, 1);
    const patchedSmoke = validateEffectiveCatalogSmoke(patched);
    expect(patchedSmoke.ok).toBe(true);
    expect(patchedSmoke.samples[0].total).toBeGreaterThan(baseSmoke.samples[0].total);
  });
});
