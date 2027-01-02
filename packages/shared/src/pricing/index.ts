import type {
  QuoteConfig,
  PriceBreakdown,
  PricedOptionTab,
  CompanyCostBreakdown,
  CompanyCostOptionBreakdown,
} from './types';
import { calculateCapriDetailed, type DetailedDoorPricing } from './calculateCapri';
import { calculateAmalfiDetailed } from './calculateAmalfi';
import { CATALOG_VERSION } from '../catalog/standardLookup';
import { BASE_CATALOG, type EffectiveCatalog } from '../catalog/effectiveCatalog';
import { createDefaultQuoteConfig } from '../contracts/index';

export * from './types';
export { calculateCapriPrice, calculateCapriDetailed } from './calculateCapri';
export type { DetailedDoorPricing } from './calculateCapri';
export { calculateAmalfiPrice, calculateAmalfiDetailed } from './calculateAmalfi';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function calculateDoorDetailed(
  config: QuoteConfig,
  catalog: EffectiveCatalog = BASE_CATALOG
): DetailedDoorPricing {
  if (config.activeSeries === 'Amalfi') {
    return calculateAmalfiDetailed(config, catalog);
  }
  if (config.activeSeries === 'Capri') {
    return calculateCapriDetailed(config, catalog);
  }
  throw new Error(`Unsupported door series: ${String(config.activeSeries)}`);
}

/**
 * Authoritative single entry point for pricing a door configuration across UI, Worker API, and AI tools.
 */
export function calculateDoorPrice(
  config: QuoteConfig,
  catalog: EffectiveCatalog = BASE_CATALOG
): PriceBreakdown {
  return calculateDoorDetailed(config, catalog).breakdown;
}

/**
 * Computes authoritative combined pre-tax total, HST tax, and after-tax grand total
 * across a list of priced quote options (penny-exact: preTaxTotal + taxTotal === grandTotal).
 */
export function summarizeQuoteTotals(
  options: Array<{ priceBreakdown?: Pick<PriceBreakdown, 'priceAdjusted' | 'subtotal'> }>,
  hstRate: number = BASE_CATALOG.rates.hstRate
): { preTaxTotal: number; taxTotal: number; grandTotal: number } {
  const preTaxTotal = round2(
    options.reduce(
      (sum, opt) => sum + Number(opt.priceBreakdown?.priceAdjusted ?? opt.priceBreakdown?.subtotal ?? 0),
      0
    )
  );
  const taxTotal = round2(preTaxTotal * hstRate);
  const grandTotal = round2(preTaxTotal + taxTotal);
  return { preTaxTotal, taxTotal, grandTotal };
}

/**
 * Reprices an entire multi-option quote against the active EffectiveCatalog.
 */
export function priceQuoteOptions(
  options: Array<{ tabId?: string; tabName: string; optionNotes?: string; config: QuoteConfig }>,
  catalog?: EffectiveCatalog
): {
  catalogVersion: string;
  options: PricedOptionTab[];
  preTaxTotal: number;
  taxTotal: number;
  grandTotal: number;
} {
  const effective = catalog ?? BASE_CATALOG;
  const priced: PricedOptionTab[] = options.map((opt) => ({
    tabId: opt.tabId,
    tabName: opt.tabName,
    optionNotes: opt.optionNotes,
    config: opt.config,
    priceBreakdown: calculateDoorPrice(opt.config, effective),
  }));

  const { preTaxTotal, taxTotal, grandTotal } = summarizeQuoteTotals(priced, effective.rates.hstRate);

  return {
    catalogVersion: catalog ? catalog.version : CATALOG_VERSION,
    options: priced,
    preTaxTotal,
    taxTotal,
    grandTotal,
  };
}

/**
 * Computes exact Dealer / Company Cost across all quote options:
 *   doorAndOptionsCost = (rawDoorAndOptionsCatalogPerDoor / 2) * doorQuantity
 *   installationCost   = rawInstallerPayoutPerDoor * doorQuantity
 *   retractableScreenCost = retractableScreenRetailTotal / 2
 * Never exposed in customer PriceBreakdown, quotes.options JSONB, or PDFs.
 */
export function computeQuoteCompanyCost(
  options: Array<{ tabId?: string; tabName: string; config: QuoteConfig }>,
  catalog: EffectiveCatalog = BASE_CATALOG
): CompanyCostBreakdown {
  const optionBreakdowns: CompanyCostOptionBreakdown[] = options.map((opt) => {
    const detailed = calculateDoorDetailed(opt.config, catalog);
    const doorAndOptionsCost = round2((detailed.rawDoorAndOptionsCatalogPerDoor / 2) * detailed.doorQuantity);
    const installationCost = round2(detailed.rawInstallerPayoutPerDoor * detailed.doorQuantity);
    const retractableScreenCost = round2(detailed.retractableScreenRetailTotal / 2);
    const totalCompanyCost = round2(doorAndOptionsCost + installationCost + retractableScreenCost);
    const preTaxRetail = round2(detailed.breakdown.priceAdjusted);
    const grossProfit = round2(preTaxRetail - totalCompanyCost);
    const grossMarginPct = preTaxRetail > 0 ? round2((grossProfit / preTaxRetail) * 100) : 0;

    return {
      tabId: opt.tabId,
      tabName: opt.tabName,
      doorQuantity: detailed.doorQuantity,
      doorAndOptionsCost,
      installationCost,
      retractableScreenCost,
      totalCompanyCost,
      preTaxRetail,
      grossProfit,
      grossMarginPct,
    };
  });

  const totals = optionBreakdowns.reduce(
    (acc, item) => ({
      doorAndOptionsCost: round2(acc.doorAndOptionsCost + item.doorAndOptionsCost),
      installationCost: round2(acc.installationCost + item.installationCost),
      retractableScreenCost: round2(acc.retractableScreenCost + item.retractableScreenCost),
      totalCompanyCost: round2(acc.totalCompanyCost + item.totalCompanyCost),
      preTaxRetail: round2(acc.preTaxRetail + item.preTaxRetail),
      grossProfit: 0,
      grossMarginPct: 0,
    }),
    {
      doorAndOptionsCost: 0,
      installationCost: 0,
      retractableScreenCost: 0,
      totalCompanyCost: 0,
      preTaxRetail: 0,
      grossProfit: 0,
      grossMarginPct: 0,
    }
  );

  totals.grossProfit = round2(totals.preTaxRetail - totals.totalCompanyCost);
  totals.grossMarginPct = totals.preTaxRetail > 0 ? round2((totals.grossProfit / totals.preTaxRetail) * 100) : 0;

  return {
    options: optionBreakdowns,
    totals,
  };
}

export interface CatalogSmokeSample {
  name: string;
  total: number;
  dealerCost: number;
}

/**
 * Deterministic smoke validation run before saving a Product Vault draft or publishing a revision.
 * Asserts finite, non-negative breakdowns and positive totals across Capri & Amalfi representative quotes.
 */
export function validateEffectiveCatalogSmoke(catalog: EffectiveCatalog): {
  ok: true;
  samples: CatalogSmokeSample[];
} {
  const cases: Array<{ name: string; config: QuoteConfig }> = [
    {
      name: 'Capri 2-Panel Renovation Standard',
      config: {
        ...createDefaultQuoteConfig('Capri'),
        exteriorColor: 'Black',
        hasRetractableScreen: true,
        transomHeightInches: 18,
      },
    },
    {
      name: 'Capri 4-Panel New Construction + Install + Screen',
      config: {
        ...createDefaultQuoteConfig('Capri'),
        projectType: 'new',
        panels: '4',
        isCustom: true,
        customW: 178,
        customH: 95,
        includeNewConstructionInstall: true,
        hasRetractableScreen: true,
      },
    },
    {
      name: 'Amalfi 2-Panel Renovation Standard',
      config: {
        ...createDefaultQuoteConfig('Amalfi'),
        exteriorColor: 'Black',
        interiorColor: 'Black',
        tuttonero: true,
        grillStyle: 'sdl',
      },
    },
    {
      name: 'Amalfi 4-Panel New Construction Long-Distance',
      config: {
        ...createDefaultQuoteConfig('Amalfi'),
        projectType: 'new',
        panels: '4',
        isCustom: true,
        customW: 180,
        customH: 118,
        includeNewConstructionInstall: true,
        isLongDistanceInstall: true,
        hasRetractableScreen: true,
      },
    },
  ];

  const samples: CatalogSmokeSample[] = [];
  for (const testCase of cases) {
    const detailed = calculateDoorDetailed(testCase.config, catalog);
    const pb = detailed.breakdown;
    const numericEntries = Object.entries(pb) as Array<[string, number]>;
    for (const [field, val] of numericEntries) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        throw new Error(`Catalog smoke check failed on "${testCase.name}": invalid ${field}=${String(val)}`);
      }
    }
    if (pb.total <= 0) {
      throw new Error(`Catalog smoke check failed on "${testCase.name}": total must be > 0 (got ${pb.total})`);
    }
    const cost = computeQuoteCompanyCost([{ tabName: testCase.name, config: testCase.config }], catalog);
    if (!Number.isFinite(cost.totals.totalCompanyCost) || cost.totals.totalCompanyCost < 0) {
      throw new Error(`Catalog smoke check failed on "${testCase.name}": invalid dealer cost`);
    }
    samples.push({
      name: testCase.name,
      total: round2(pb.total),
      dealerCost: cost.totals.totalCompanyCost,
    });
  }

  return { ok: true, samples };
}
