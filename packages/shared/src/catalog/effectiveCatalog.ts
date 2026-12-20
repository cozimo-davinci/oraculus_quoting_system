import { z } from 'zod';
import type { PanelsCount, StandardSize, TransomPricing } from './types';
import {
  CATALOG_VERSION,
  CAPRI_JAMB_EXTENSION_PRICES,
  capriStandardSizes5_875,
  capriStandardSizes7_875,
  amalfiStandardSizes5_875,
  amalfiStandardSizes7_875,
  capriInstallPrices,
  amalfiInstallPrices,
  transomData as baseTransomData,
} from './standardLookup';

const nonNegNum = z.number().finite().min(0);

export const CatalogRatesPatchSchema = z
  .object({
    renovationMarkup: z.number().finite().min(1).max(5).optional(),
    newConstructionDefaultMargin: z.number().finite().min(0.05).max(0.85).optional(),
    hstRate: z.number().finite().min(0).max(0.3).optional(),
    retractableScreenBaseFee: z.number().finite().min(0).max(2000).optional(),
    retractableScreenPerSqft: z.number().finite().min(0).max(500).optional(),
    retractableScreenPaintFee: z.number().finite().min(0).max(2000).optional(),
    ncInstallTier5: z.number().finite().min(0).max(5000).optional(),
    ncInstallTier6: z.number().finite().min(0).max(5000).optional(),
    ncInstallTier8: z.number().finite().min(0).max(5000).optional(),
    ncInstallOver8Rate: z.number().finite().min(0).max(1000).optional(),
    ncInstallOver10Rate: z.number().finite().min(0).max(1000).optional(),
    ncInstallOver12Rate: z.number().finite().min(0).max(1000).optional(),
    longDistanceDefaultRatePerSqft: z.number().finite().min(1).max(500).optional(),
  })
  .strict();

export const CapriPatchSchema = z
  .object({
    standardDoorPrices: z.record(z.string(), nonNegNum).optional(),
    colourOverrides: z.record(z.string(), nonNegNum).optional(),
    locksetOverrides: z.record(z.string(), nonNegNum).optional(),
    brickmoldOverrides: z.record(z.string(), nonNegNum).optional(),
    jambOverrides: z.record(z.string(), nonNegNum).optional(),
    installOverrides: z.record(z.string(), nonNegNum).optional(),
  })
  .strict();

export const AmalfiPatchSchema = z
  .object({
    standardDoorPrices: z.record(z.string(), nonNegNum).optional(),
    colourOverrides: z.record(z.string(), nonNegNum).optional(),
    locksetOverrides: z.record(z.string(), nonNegNum).optional(),
    brickmoldOverrides: z.record(z.string(), nonNegNum).optional(),
    jambOverrides: z.record(z.string(), nonNegNum).optional(),
    grillOverrides: z.record(z.string(), nonNegNum).optional(),
    installOverrides: z.record(z.string(), nonNegNum).optional(),
  })
  .strict();

export const TransomEntryPatchSchema = z
  .object({
    base: nonNegNum.optional(),
    lowE366: nonNegNum.optional(),
    i89: nonNegNum.optional(),
    triple: nonNegNum.optional(),
    privacy: nonNegNum.optional(),
    paintPerSide: nonNegNum.optional(),
  })
  .strict();

export const CatalogPatchSchema = z
  .object({
    rates: CatalogRatesPatchSchema.optional(),
    capri: CapriPatchSchema.optional(),
    amalfi: AmalfiPatchSchema.optional(),
    transomOverrides: z.record(z.string(), TransomEntryPatchSchema).optional(),
  })
  .strict();

export type CatalogPatch = z.infer<typeof CatalogPatchSchema>;

export interface EffectiveCatalogRates {
  renovationMarkup: number;
  newConstructionDefaultMargin: number;
  hstRate: number;
  retractableScreenBaseFee: number;
  retractableScreenPerSqft: number;
  retractableScreenPaintFee: number;
  ncInstallTier5: number;
  ncInstallTier6: number;
  ncInstallTier8: number;
  ncInstallOver8Rate: number;
  ncInstallOver10Rate: number;
  ncInstallOver12Rate: number;
  longDistanceDefaultRatePerSqft: number;
}

export const DEFAULT_CATALOG_RATES: Readonly<EffectiveCatalogRates> = Object.freeze({
  renovationMarkup: 2.2,
  newConstructionDefaultMargin: 0.3,
  hstRate: 0.13,
  retractableScreenBaseFee: 150,
  retractableScreenPerSqft: 30,
  retractableScreenPaintFee: 220,
  ncInstallTier5: 280,
  ncInstallTier6: 296,
  ncInstallTier8: 352,
  ncInstallOver8Rate: 60,
  ncInstallOver10Rate: 80,
  ncInstallOver12Rate: 120,
  longDistanceDefaultRatePerSqft: 16,
});

export interface EffectiveCatalog {
  version: string;
  revision: number;
  patch: CatalogPatch;
  rates: EffectiveCatalogRates;
  capriStandardSizes5_875: Record<PanelsCount, StandardSize[]>;
  capriStandardSizes7_875: Record<PanelsCount, StandardSize[]>;
  amalfiStandardSizes5_875: Record<PanelsCount, StandardSize[]>;
  amalfiStandardSizes7_875: Record<PanelsCount, StandardSize[]>;
  capriJambPrices: Record<string, number>;
  capriInstallPrices: Record<PanelsCount, Record<'retrofit' | 'brick' | 'stud', number>>;
  amalfiInstallPrices: Record<PanelsCount, Record<'retrofit' | 'brick' | 'stud', number>>;
  transomData: Record<number, TransomPricing>;
}

export function formatCatalogVersion(revision: number): string {
  const safeRev = Number.isInteger(revision) && revision >= 0 ? revision : 0;
  return `${CATALOG_VERSION}-v${safeRev}`;
}

export function standardDoorPriceKey(
  h: number,
  panels: PanelsCount,
  w: number,
  frameDepth: number
): string {
  const depthKey = frameDepth >= 7 ? '7.875' : '5.875';
  return `${h}|${panels}|${w}|${depthKey}`;
}

function cloneStandardTable(
  source: Record<PanelsCount, StandardSize[]>,
  frameDepth: number,
  overrides?: Record<string, number>
): Record<PanelsCount, StandardSize[]> {
  const out = { '2': [], '3': [], '4': [] } as Record<PanelsCount, StandardSize[]>;
  for (const panels of ['2', '3', '4'] as const) {
    out[panels] = (source[panels] || []).map((entry) => {
      const key = standardDoorPriceKey(entry.h, panels, entry.w, frameDepth);
      const override = overrides?.[key];
      return {
        ...entry,
        price: override !== undefined ? override : entry.price,
      };
    });
  }
  return out;
}

function cloneInstallTable(
  source: Record<PanelsCount, Record<'retrofit' | 'brick' | 'stud', number>>,
  overrides?: Record<string, number>
): Record<PanelsCount, Record<'retrofit' | 'brick' | 'stud', number>> {
  const out = {} as Record<PanelsCount, Record<'retrofit' | 'brick' | 'stud', number>>;
  for (const panels of ['2', '3', '4'] as const) {
    out[panels] = {
      retrofit: overrides?.[`${panels}|retrofit`] ?? source[panels].retrofit,
      brick: overrides?.[`${panels}|brick`] ?? source[panels].brick,
      stud: overrides?.[`${panels}|stud`] ?? source[panels].stud,
    };
  }
  return out;
}

function cloneTransomTable(
  overrides?: CatalogPatch['transomOverrides']
): Record<number, TransomPricing> {
  const out: Record<number, TransomPricing> = {};
  for (const [k, v] of Object.entries(baseTransomData)) {
    const numKey = Number(k);
    const ov = overrides?.[k];
    out[numKey] = {
      base: ov?.base ?? v.base,
      loe366: ov?.lowE366 ?? v.loe366,
      loei89: ov?.i89 ?? v.loei89,
      triple: ov?.triple ?? v.triple,
      privacy: ov?.privacy ?? v.privacy,
      paint: ov?.paintPerSide ?? v.paint,
    };
  }
  return out;
}

/**
 * Compiles an immutable EffectiveCatalog by overlaying a validated CatalogPatch onto the static baseline catalog.
 */
export function buildEffectiveCatalog(rawPatch: unknown = {}, revision = 0): EffectiveCatalog {
  const patch = CatalogPatchSchema.parse(rawPatch ?? {});
  const rates: EffectiveCatalogRates = {
    ...DEFAULT_CATALOG_RATES,
    ...(patch.rates ?? {}),
  };

  return {
    version: formatCatalogVersion(revision),
    revision,
    patch,
    rates,
    capriStandardSizes5_875: cloneStandardTable(
      capriStandardSizes5_875,
      5.875,
      patch.capri?.standardDoorPrices
    ),
    capriStandardSizes7_875: cloneStandardTable(
      capriStandardSizes7_875,
      7.875,
      patch.capri?.standardDoorPrices
    ),
    amalfiStandardSizes5_875: cloneStandardTable(
      amalfiStandardSizes5_875,
      5.875,
      patch.amalfi?.standardDoorPrices
    ),
    amalfiStandardSizes7_875: cloneStandardTable(
      amalfiStandardSizes7_875,
      7.875,
      patch.amalfi?.standardDoorPrices
    ),
    capriJambPrices: {
      ...CAPRI_JAMB_EXTENSION_PRICES,
      ...(patch.capri?.jambOverrides ?? {}),
    },
    capriInstallPrices: cloneInstallTable(capriInstallPrices, patch.capri?.installOverrides),
    amalfiInstallPrices: cloneInstallTable(amalfiInstallPrices, patch.amalfi?.installOverrides),
    transomData: cloneTransomTable(patch.transomOverrides),
  };
}

export const BASE_CATALOG: EffectiveCatalog = buildEffectiveCatalog({}, 0);
