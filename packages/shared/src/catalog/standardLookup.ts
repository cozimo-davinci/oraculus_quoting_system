import type { PanelsCount, StandardSize } from './types';
import capriCatalog, {
  standardSizes as capriStandardSizes5_875,
  colors as capriColors,
  glazingOptions as capriGlazingOptions,
  locksets as capriLocksets,
  brickmoldPrices as capriBrickmoldPrices,
  installPrices as capriInstallPrices,
  transomData,
  sidelites as capriSidelites,
} from './capri/capriPriceList';
import amalfiCatalog, {
  amalfiStandardSizes5_875,
  amalfiStandardSizes7_875,
  amalfiWoodSillDrywall,
  amalfiVinylExtensions,
  amalfiGlazingOptions,
  amalfiBrickmoldPrices,
  installPrices as amalfiInstallPrices,
  sidelites as amalfiSidelites,
  amalfiTuttoNeroPackage,
  amalfiInteriorGrills,
  amalfiSimulatedDividedLites,
  amalfiScreens,
  amalfiAccessoriesPricing,
} from './amalfi/amalfiPriceList';
import type { DoorSeries } from '../pricing/types';
import type { EffectiveCatalog } from './effectiveCatalog';

/**
 * Bump whenever any price table changes so reopened quotes can surface price deltas.
 */
export const CATALOG_VERSION = '2026.2';

/**
 * Capri 7 7/8" frame depth standard sizes (reconciled from seedPriceData.ts / Capri 3.0 price list).
 */
export const capriStandardSizes7_875: Record<PanelsCount, StandardSize[]> = {
  '2': [
    { w: 59.5, h: 79.25, price: 1540, label: "5' x 6'8\" (7 7/8\")" },
    { w: 59.5, h: 81.25, price: 1640, label: "5' x 6'10\" (7 7/8\")" },
    { w: 59.5, h: 95.25, price: 1950, label: "5' x 8' (7 7/8\")" },
    { w: 71.5, h: 79.25, price: 1640, label: "6' x 6'8\" (7 7/8\")" },
    { w: 71.5, h: 81.25, price: 1750, label: "6' x 6'10\" (7 7/8\")" },
    { w: 71.5, h: 95.25, price: 2090, label: "6' x 8' (7 7/8\")" },
    { w: 95.5, h: 79.25, price: 2080, label: "8' x 6'8\" (7 7/8\")" },
    { w: 95.5, h: 81.25, price: 2250, label: "8' x 6'10\" (7 7/8\")" },
    { w: 95.5, h: 95.25, price: 2460, label: "8' x 8' (7 7/8\")" },
  ],
  '3': [
    { w: 89, h: 79.25, price: 2260, label: "7.5' x 6'8\" (7 7/8\")" },
    { w: 89, h: 81.25, price: 2410, label: "7.5' x 6'10\" (7 7/8\")" },
    { w: 89, h: 95.25, price: 2835, label: "7.5' x 8' (7 7/8\")" },
    { w: 107, h: 79.25, price: 2420, label: "9' x 6'8\" (7 7/8\")" },
    { w: 107, h: 81.25, price: 2580, label: "9' x 6'10\" (7 7/8\")" },
    { w: 107, h: 95.25, price: 3080, label: "9' x 8' (7 7/8\")" },
    { w: 143, h: 79.25, price: 3080, label: "12' x 6'8\" (7 7/8\")" },
    { w: 143, h: 81.25, price: 3290, label: "12' x 6'10\" (7 7/8\")" },
    { w: 143, h: 95.25, price: 3625, label: "12' x 8' (7 7/8\")" },
  ],
  '4': [
    { w: 116.875, h: 79.25, price: 2990, label: "10' x 6'8\" (7 7/8\")" },
    { w: 116.875, h: 81.25, price: 3200, label: "10' x 6'10\" (7 7/8\")" },
    { w: 116.875, h: 95.25, price: 3760, label: "10' x 8' (7 7/8\")" },
    { w: 140.875, h: 79.25, price: 3180, label: "12' x 6'8\" (7 7/8\")" },
    { w: 140.875, h: 81.25, price: 3400, label: "12' x 6'10\" (7 7/8\")" },
    { w: 140.875, h: 95.25, price: 4070, label: "12' x 8' (7 7/8\")" },
    { w: 188.875, h: 79.25, price: 4050, label: "16' x 6'8\" (7 7/8\")" },
    { w: 188.875, h: 81.25, price: 4530, label: "16' x 6'10\" (7 7/8\")" },
    { w: 188.875, h: 95.25, price: 4780, label: "16' x 8' (7 7/8\")" },
  ],
};

/**
 * Authoritative Capri jamb extension allowlist (prevents arbitrary/negative number injection
 * while keeping backward compatibility with legacy numeric strings '0'|'150'|'180'|'200'|'250').
 */
export const CAPRI_JAMB_EXTENSION_PRICES: Readonly<Record<string, number>> = {
  '0': 0,
  none: 0,
  '150': 150,
  '180': 180,
  '200': 200,
  '250': 250,
  wood_2_inch: 150,
  wood_3_inch: 180,
  vinyl_2_inch: 200,
  vinyl_3_inch: 250,
};

export function resolveCapriJambExtensionPrice(
  jambExtension: string | number | undefined,
  catalog?: EffectiveCatalog
): number {
  if (jambExtension === undefined || jambExtension === null || jambExtension === '') return 0;
  const key = String(jambExtension).trim();
  const table = catalog ? catalog.capriJambPrices : CAPRI_JAMB_EXTENSION_PRICES;
  if (Object.prototype.hasOwnProperty.call(table, key)) {
    return table[key];
  }
  // Never accept arbitrary/negative numbers or non-Capri keys (prevents NaN on Amalfi -> Capri switch)
  return 0;
}

export function isValidAmalfiJambKey(key: string): boolean {
  if (key === '0' || key === 'none' || key === '') return true;
  if (key.startsWith('vinyl_')) {
    const extKey = key.replace('vinyl_', '');
    return Object.prototype.hasOwnProperty.call(amalfiVinylExtensions, extKey);
  }
  return Object.prototype.hasOwnProperty.call(amalfiWoodSillDrywall, key);
}

/**
 * Authoritative standard-size price lookup. Never trusts client-supplied `standardPrice`.
 */
export function lookupStandardBasePrice(
  series: DoorSeries,
  frameDepth: number | undefined,
  panels: PanelsCount,
  w: number,
  h: number,
  catalog?: EffectiveCatalog
): number {
  const isDeepFrame = frameDepth !== undefined && frameDepth >= 7;

  if (series === 'Amalfi') {
    const table = isDeepFrame
      ? (catalog?.amalfiStandardSizes7_875 ?? amalfiStandardSizes7_875)
      : (catalog?.amalfiStandardSizes5_875 ?? amalfiStandardSizes5_875);
    const sizes = table[panels] || [];
    const exact = sizes.find((s) => Math.abs(s.w - w) < 0.25 && Math.abs(s.h - h) < 0.25);
    if (exact) return exact.price;
    // Fallback to nearest standard size >= (w, h) to handle minor rounding differences
    const nearest = sizes.find((s) => s.w >= w - 0.25 && s.h >= h - 0.25) || sizes[sizes.length - 1];
    return nearest?.price ?? 0;
  }

  // Capri (default)
  const table = isDeepFrame
    ? (catalog?.capriStandardSizes7_875 ?? capriStandardSizes7_875)
    : (catalog?.capriStandardSizes5_875 ?? capriStandardSizes5_875);
  const sizes = table[panels] || [];
  const exact = sizes.find((s) => Math.abs(s.w - w) < 0.25 && Math.abs(s.h - h) < 0.25);
  if (exact) return exact.price;
  const nearest = sizes.find((s) => s.w >= w - 0.25 && s.h >= h - 0.25) || sizes[sizes.length - 1];
  return nearest?.price ?? 0;
}

/**
 * Single-sourced 66-color CSS map (HSL) used by both DoorVisualizer / SVG renderer and UI swatches.
 */
export const COLOR_HEX_MAP: Readonly<Record<string, string>> = Object.freeze(
  capriColors.reduce<Record<string, string>>((acc, c) => {
    acc[c.name] = c.hsl;
    return acc;
  }, { 'Standard White': 'hsl(0, 0%, 100%)' })
);

export function getColorHex(colorName: string | undefined): string {
  if (!colorName) return 'hsl(0, 0%, 100%)';
  return Object.prototype.hasOwnProperty.call(COLOR_HEX_MAP, colorName)
    ? COLOR_HEX_MAP[colorName]
    : 'hsl(0, 0%, 100%)';
}

export {
  capriCatalog,
  amalfiCatalog,
  capriStandardSizes5_875,
  amalfiStandardSizes5_875,
  amalfiStandardSizes7_875,
  capriColors,
  capriGlazingOptions,
  amalfiGlazingOptions,
  capriLocksets,
  capriBrickmoldPrices,
  amalfiBrickmoldPrices,
  capriInstallPrices,
  amalfiInstallPrices,
  transomData,
  capriSidelites,
  amalfiSidelites,
  amalfiTuttoNeroPackage,
  amalfiInteriorGrills,
  amalfiSimulatedDividedLites,
  amalfiScreens,
  amalfiAccessoriesPricing,
  amalfiWoodSillDrywall,
  amalfiVinylExtensions,
};
