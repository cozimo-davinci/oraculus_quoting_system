import capriPriceList, {
    standardSizes,
    customHeights,
    customWidths2,
    custom2PanelMatrix,
    customWidths3,
    custom3PanelMatrix,
    customWidths4,
    custom4PanelMatrix,
    daVinciPrices,
    paintPrices,
    tuttoNeroPrices,
    brickmoldPrices,
    transomData,
    glazingOptions,
    sidelites,
    miniBlindsWidths2,
    miniBlindsWidths3,
    miniBlindsWidths4,
    miniBlindsWhiteCustom,
    miniBlindsColourCustom,
} from './capri/capriPriceList';
import type { PanelsCount } from './types'
import type { TransomPricing, BrickmoldPrices } from './types';
import type { DoorSeries } from '../pricing/types';
import type { EffectiveCatalog, EffectiveCatalogRates } from './effectiveCatalog';
import amalfiPrices from './amalfi/amalfiPriceList';
import {
    getGlazingVariantMatch,
    resolveBaseGlazingOptionName,
    stripEsTag,
} from './glazingVariants';

// Helper to check if a shape is a radius shape vs straight shape
const isRadiusShape = (shape: string) => {
    return ['halfRound', 'ellipse', 'cord', 'extendedCord', 'extendedArch'].includes(shape);
};


// ──────────────────────────────────────────────────────────────
// 1. Base Price Helpers
// ──────────────────────────────────────────────────────────────

/**
 * Get price for a standard (predefined) size
 */
export function getStandardPrice(panels: PanelsCount, w: number, h: number): number {
    const sizes = standardSizes[panels];
    const match = sizes.find(s => Math.abs(s.w - w) < 0.2 && Math.abs(s.h - h) < 0.2);
    return match?.price ?? 0;
}

/**
 * Get price for a custom size (lookup in matrix)
 * Throws if height > 96" — caller should handle UI warning
 */
export function getCustomPrice(panels: PanelsCount, w: number, h: number): number {
    if (h > 96) {
        // In real app → throw new Error("Height exceeds 96\" limit");
        return 0;
    }

    let widths: readonly number[], matrix: number[][];
    switch (panels) {
        case '2':
            widths = customWidths2;
            matrix = custom2PanelMatrix;
            break;
        case '3':
            widths = customWidths3;
            matrix = custom3PanelMatrix;
            break;
        case '4':
            widths = customWidths4;
            matrix = custom4PanelMatrix;
            break;
    }

    // Find closest width bucket (≤ requested width)
    let wIndex = widths.findIndex(ww => w <= ww);
    if (wIndex === -1) wIndex = widths.length - 1;

    // Find closest height bucket (≤ requested height)
    let hIndex = customHeights.findIndex(hh => h <= hh);
    if (hIndex === -1) hIndex = customHeights.length - 1;

    return matrix[wIndex][hIndex];
}

// ──────────────────────────────────────────────────────────────
// 2. Add-on Bucket Helpers (DaVinci, Paint per side, Tutto Nero)
// ──────────────────────────────────────────────────────────────

/**
 * Get DaVinci package cost based on width & height buckets
 */
export function getDaVinciCost(panels: PanelsCount, w: number, h: number): number {
    const isTall = h > 82;
    const buckets = isTall ? daVinciPrices[panels].tall : daVinciPrices[panels].std;

    let index = 0;
    if (panels === '2') {
        if (w > 80) index = 2;
        else if (w > 65) index = 1;
    } else if (panels === '3') {
        if (w > 120) index = 2;
        else if (w > 100) index = 1;
    } else if (panels === '4') {
        if (w > 160) index = 2;
        else if (w > 130) index = 1;
    }

    return buckets[index];
}

/**
 * Paint cost per side (exterior or interior when not Standard White)
 */
export function getPaintCostPerSide(panels: PanelsCount, w: number, h: number): number {
    const isTall = h > 82;
    const buckets = isTall ? paintPrices[panels].tall : paintPrices[panels].std;

    let index = 0;
    if (panels === '2') {
        if (w > 80) index = 2;
        else if (w > 65) index = 1;
    } else if (panels === '3') {
        if (w > 120) index = 2;
        else if (w > 100) index = 1;
    } else if (panels === '4') {
        if (w > 160) index = 2;
        else if (w > 130) index = 1;
    }

    return buckets[index];
}

/**
 * Tutto Nero package cost
 */
export function getTuttoNeroCost(panels: PanelsCount, w: number, h: number): number {
    const isTall = h > 82;
    const buckets = isTall ? tuttoNeroPrices[panels].tall : tuttoNeroPrices[panels].std;

    let index = 0;
    if (panels === '2') {
        if (w > 80) index = 2;
        else if (w > 65) index = 1;
    } else if (panels === '3') {
        if (w > 120) index = 2;
        else if (w > 100) index = 1;
    } else if (panels === '4') {
        if (w > 160) index = 2;
        else if (w > 130) index = 1;
    }

    return buckets[index];
}

// ──────────────────────────────────────────────────────────────
// 3. Brickmold Cost
// ──────────────────────────────────────────────────────────────

/**
 * Brickmold cost — matches your exact bucket logic
 * @param type brickmold type ('flush', '5_8', etc.) or '0' for none
 * @param isPainted whether painted finish is selected
 */
export function getBrickmoldCost(
    series: DoorSeries,
    type: string,
    isPainted: boolean,
    w: number,
    h: number,
    panels: PanelsCount,
    catalog?: EffectiveCatalog
): number {
    if (type === '0') return 0;

    const overrides = series === 'Amalfi'
        ? catalog?.patch.amalfi?.brickmoldOverrides
        : catalog?.patch.capri?.brickmoldOverrides;
    if (overrides) {
        const specificKey = `${type}|${isPainted ? 'paint' : 'white'}|${panels}`;
        if (overrides[specificKey] !== undefined) return overrides[specificKey];
        if (overrides[type] !== undefined) return overrides[type];
    }

    const pricesToUse = series === 'Amalfi' ? amalfiPrices.amalfiBrickmoldPrices : brickmoldPrices;
    const data = pricesToUse[type as keyof BrickmoldPrices];
    if (!data) return 0;

    const finish = isPainted ? data.paint : data.white;
    const panelData = finish[panels];
    if (!panelData) return 0;

    const isTall = h > 82;
    const bucket = isTall ? panelData.tall : panelData.std;

    let wIndex = 0;
    if (panels === '2') {
        if (w > 80) wIndex = 2;
        else if (w > 65) wIndex = 1;
    } else if (panels === '3') {
        if (w > 120) wIndex = 2;
        else if (w > 100) wIndex = 1;
    } else if (panels === '4') {
        if (w > 160) wIndex = 2;
        else if (w > 130) wIndex = 1;
    }

    if (wIndex >= bucket.length) wIndex = bucket.length - 1;
    return bucket[wIndex];
}

// ──────────────────────────────────────────────────────────────
// 4. Glazing Cost
// ──────────────────────────────────────────────────────────────

/**
 * Get glazing upgrade cost for given option name, width & height
 * Returns 0 if option not found or price is 0 in matrix
 */
export function getGlazingCost(series: DoorSeries, optionName: string, panels: PanelsCount, w: number, h: number): number {
    const resolvedName = resolveBaseGlazingOptionName(optionName);

    // Amalfi "Preserve" is priced per sq ft ($2.50/sq ft per Amalfi 2024 price list)
    if (series === 'Amalfi' && resolvedName === 'Preserve') {
        const doorSqft = (w * h) / 144;
        return Math.round(doorSqft * 2.5 * 100) / 100;
    }

    const optionsToUse = series === 'Amalfi' ? amalfiPrices.amalfiGlazingOptions : glazingOptions;
    const option = optionsToUse.find(o => o.name === resolvedName);
    if (!option) return 0;

    const panelData = option.prices[panels];
    if (!panelData) return 0;

    // Height bucket — series-specific
    let hIndex = 0;
    if (series === 'Amalfi') {
        // Amalfi: 2 buckets (79.25" and 95.25")
        hIndex = h > 82 ? 1 : 0;
    } else {
        // Capri: 3 buckets (≤80, ≤82, >82)
        if (h <= 80) hIndex = 0;
        else if (h <= 82) hIndex = 1;
        else hIndex = 2;
    }

    // Width bucket
    let wIndex = 0;
    if (panels === '2') {
        if (w > 80) wIndex = 2;
        else if (w > 65) wIndex = 1;
    } else if (panels === '3') {
        if (w > 120) wIndex = 2;
        else if (w > 100) wIndex = 1;
    } else if (panels === '4') {
        if (w > 160) wIndex = 2;
        else if (w > 130) wIndex = 1;
    }

    // Clamp hIndex to available buckets (e.g. "Preserve" has only 1 height entry)
    const clampedH = Math.min(hIndex, panelData.length - 1);
    return panelData[clampedH]?.[wIndex] ?? 0;
}

// ──────────────────────────────────────────────────────────────
// 5. Transom Cost
// ──────────────────────────────────────────────────────────────

/**
 * Calculate total transom cost including upgrades
 */
export function getTransomCost(
    sqft: number,
    glassType: 'base' | 'loe366' | 'loei89' | 'triple',
    privacy: boolean,
    exteriorIsPainted: boolean,
    interiorIsPainted: boolean,
    catalog?: EffectiveCatalog
): number {
    if (!Number.isFinite(sqft) || sqft <= 0) return 0;

    const table = catalog?.transomData ?? transomData;
    const ceiledSqft = Math.ceil(sqft);
    const clampedBaseSqft = Math.max(4, Math.min(28, ceiledSqft));
    const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
    const bucketKey = keys.find((k) => k >= clampedBaseSqft) ?? keys[keys.length - 1];
    const p: TransomPricing = table[bucketKey];
    if (!p) return 0;

    let cost = p.base;

    if (glassType === 'loe366') cost += p.loe366;
    else if (glassType === 'loei89') cost += p.loei89;
    else if (glassType === 'triple') cost += p.triple;

    if (privacy) cost += p.privacy;

    // Linear extrapolation above 28 sq ft using verified manufacturer marginal increments
    if (ceiledSqft > 28) {
        const extraSqft = ceiledSqft - 28;
        cost += extraSqft * 70;
        if (glassType === 'loe366') cost += extraSqft * 4;
        else if (glassType === 'loei89') cost += extraSqft * 10;
        else if (glassType === 'triple') cost += extraSqft * 20;
        if (privacy) cost += extraSqft * 10;
    }

    // Paint — per side when not Standard White (capped at 28 sq ft tier $240/side)
    if (exteriorIsPainted) cost += p.paint;
    if (interiorIsPainted) cost += p.paint;

    return cost;
}

/**
 * Calculate cost for Shaped Transoms across Capri and Amalfi series
 */
export function getShapedTransomCost(
    series: 'Capri' | 'Amalfi',
    shape: string,
    sqft: number,
    glassType: string,
    grillStyle: string,
    exteriorFinishType: 'frameAndStop' | 'nailingFin' | 'drywallReturn' | 'brickmoldExt' | 'vinylCasing'
): number {
    const list = series === 'Amalfi' ? amalfiPrices.amalfiShapedTransoms : capriPriceList.capriShapedTransoms;
    let cost = 0;

    // 1. Base cost by exterior finish
    const shapeData = (list.shapes as Record<string, Record<string, number>>)[shape];
    if (shapeData) {
        cost += shapeData[exteriorFinishType] || 0;
    } else {
        return 0; // Shape not supported
    }

    // 2. Glass Upcharge
    const category = isRadiusShape(shape) ? list.glassUpchargePerSqft.radiusShapes : list.glassUpchargePerSqft.straightShapes;

    // Map existing logic to price list categories
    let glassKey = 'lowE180or272';
    if (glassType === 'loe366') glassKey = 'lowE366';
    if (glassType === 'loei89') glassKey = 'i89';
    if (glassType === 'triple') glassKey = 'tripleClearClear180or272';
    // If there were a way to select privacy/tinted, it would map to tintedPattern62 etc.

    const upchargePerSqft = (category as Record<string, number>)[glassKey] || 0;
    cost += (upchargePerSqft * sqft);

    // 3. Grill Surcharge (if applicable)
    if (grillStyle !== 'none') {
        if (grillStyle === 'slimline') cost += list.grillCharges.slimline;
        else if (grillStyle === 'muntin') cost += list.grillCharges.muntin58.white; // Defaulting to white, could be expanded for two-tone
        else if (grillStyle === 'georgian' || grillStyle === 'sdl') cost += list.grillCharges.contour58.white;
    }

    return cost;
}

// ──────────────────────────────────────────────────────────────
// 6. Sidelite Cost
// ──────────────────────────────────────────────────────────────

export interface SideliteWidthBounds {
    minW: number;
    maxW: number;
    minSqft: number;
    maxSqft: number;
    keys: number[];
}

export interface ResolvedSideliteDimensions {
    hasSidelite: boolean;
    isLegacy: boolean;
    widthInches: number;
    billedSqft: number;
    bounds: SideliteWidthBounds;
}

/**
 * Returns the sorted sq ft table keys and dynamic integer-inch width bounds
 * for a sidelite on the given series and door height.
 * Uses `floor(((minSqft - 1) * 144) / doorH + 1e-9) + 1` so the minimum sq ft
 * tier remains reachable (e.g. 8 sq ft on Capri at 79.25" H -> 13").
 */
export function getSideliteWidthBounds(series: DoorSeries, doorH: number): SideliteWidthBounds {
    const table = series === 'Amalfi' ? amalfiPrices.sidelites : sidelites;
    const keys = Object.keys(table).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    const minSqft = keys.length > 0 ? keys[0] : series === 'Amalfi' ? 4 : 8;
    const maxSqft = keys.length > 0 ? keys[keys.length - 1] : series === 'Amalfi' ? 44 : 32;
    const safeH = Math.max(1, Number(doorH) || 79.25);

    const rawMinW = Math.floor(((minSqft - 1) * 144) / safeH + 1e-9) + 1;
    const minW = Math.max(12, rawMinW);
    const rawMaxW = Math.floor((maxSqft * 144) / safeH + 1e-9);
    const maxW = Math.max(minW, rawMaxW);

    return { minW, maxW, minSqft, maxSqft, keys };
}

/**
 * Converts a legacy sq ft sidelite tier to a tier-safe integer width in inches.
 * Provably stays inside tier `s` for all `doorH <= 120"` (within physical min/max bounds).
 */
export function promoteLegacySideliteSqftToInches(
    sideliteSize: number,
    series: DoorSeries,
    doorH: number
): number {
    const safeH = Math.max(1, Number(doorH) || 79.25);
    const bounds = getSideliteWidthBounds(series, safeH);
    const targetSqft = Number(sideliteSize) > 0 ? Number(sideliteSize) : bounds.minSqft;
    const raw = Math.floor((targetSqft * 144) / safeH + 1e-9);
    return Math.min(bounds.maxW, Math.max(bounds.minW, raw));
}

/**
 * Single source of truth for sidelite geometry and billed sq ft tier.
 * - When `sideliteWidthInches` is present, it is authoritative for UI, RSO, SVG, and PDF.
 * - When absent (legacy quote), `sideliteSize` remains authoritative with zero read-time drift.
 */
export function resolveSideliteDimensions(
    config: {
        sideliteQuantity: number;
        sideliteSize: number;
        sideliteWidthInches?: number;
        activeSeries?: DoorSeries;
    },
    activeH: number
): ResolvedSideliteDimensions {
    const series: DoorSeries = config.activeSeries === 'Amalfi' ? 'Amalfi' : 'Capri';
    const bounds = getSideliteWidthBounds(series, activeH);
    const qty = Number(config.sideliteQuantity) || 0;

    if (qty <= 0) {
        return { hasSidelite: false, isLegacy: false, widthInches: 0, billedSqft: 0, bounds };
    }

    const explicitW = config.sideliteWidthInches;
    if (explicitW !== undefined && explicitW !== null && Number.isFinite(Number(explicitW)) && Number(explicitW) > 0) {
        // M14: Clamp explicit width to valid [minW, maxW] so SVG/RSO/PDF always match the billed sq ft tier
        const widthInches = Math.min(bounds.maxW, Math.max(bounds.minW, Math.round(Number(explicitW))));
        const rawSqft = activeH > 0 ? Math.ceil((widthInches * activeH) / 144 - 1e-9) : bounds.minSqft;
        const billedSqft = Math.min(bounds.maxSqft, Math.max(bounds.minSqft, rawSqft));
        return { hasSidelite: true, isLegacy: false, widthInches, billedSqft, bounds };
    }

    const legacySize = Number(config.sideliteSize) || 0;
    const widthInches = activeH > 0 ? (legacySize * 144) / activeH : 0;
    const billedSqft =
        legacySize > 0
            ? Math.min(bounds.maxSqft, Math.max(bounds.minSqft, Math.ceil(legacySize)))
            : bounds.minSqft;
    return { hasSidelite: true, isLegacy: true, widthInches, billedSqft, bounds };
}

export function getSideliteCost(
    sqft: number,
    glassType: 'baseLowE' | 'loe366' | 'loei89' | 'triple' | 'tinted',
    exteriorIsPainted: boolean,
    interiorIsPainted: boolean,
    series: DoorSeries = 'Capri'
): number {
    const table = series === 'Amalfi' ? amalfiPrices.sidelites : sidelites;
    const keys = Object.keys(table).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    if (keys.length === 0) return 0;
    const minSqft = keys[0];
    const maxSqft = keys[keys.length - 1];
    const requestedSqft = Math.max(minSqft, Math.min(maxSqft, Math.ceil(sqft - 1e-9)));
    const matchedKey = keys.find((k) => k >= requestedSqft) ?? maxSqft;

    const s = table[matchedKey];
    if (!s) return 0;

    let cost = s.baseLowE;

    if (glassType === 'loe366') cost += s.loe366;
    else if (glassType === 'loei89') cost += s.loei89;
    else if (glassType === 'triple') cost += s.triple;
    else if (glassType === 'tinted') cost += s.tinted;

    // Paint — per side when not Standard White
    if (exteriorIsPainted) cost += s.paint;
    if (interiorIsPainted) cost += s.paint;

    return cost;
}

// ──────────────────────────────────────────────────────────────
// 7. Mini Blinds Cost
// ──────────────────────────────────────────────────────────────

/**
 * Get Mini Blinds add-on cost for custom size
 * @param isWhite true = White, false = Colour
 */
export function getMiniBlindsCost(
    series: DoorSeries,
    panels: PanelsCount,
    width: number,
    height: number,
    isWhite: boolean = true
): number {
    if (series === 'Amalfi') {
        const matrix = isWhite ? amalfiPrices.miniBlindsWhiteCustomAmalfi : amalfiPrices.miniBlindsColourCustomAmalfi;
        const panelMatrix = matrix[panels];
        if (!panelMatrix) return 0;

        // Amalfi custom blinds matrices are indexed [widthRow][heightCol]
        const widths =
            panels === '2'
                ? [48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 85]
                : panels === '3'
                    ? [72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 124]
                    : [96, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 148, 152, 156, 160];

        const heightBuckets = [72, 76, 80, 84, 88, 89.25];

        let wIndex = widths.findIndex(w => width <= w);
        if (wIndex === -1) wIndex = widths.length - 1;

        let hIndex = heightBuckets.findIndex(h => height <= h);
        if (hIndex === -1) hIndex = heightBuckets.length - 1;

        return panelMatrix[wIndex]?.[hIndex] ?? 0;
    }

    // Default Capri Logic
    const matrix = isWhite ? miniBlindsWhiteCustom : miniBlindsColourCustom;
    const panelMatrix = matrix[panels];
    if (!panelMatrix) return 0;

    const heightBuckets = [72, 76, 80, 84, 88, 89.25];
    let hIndex = heightBuckets.findIndex(h => height <= h);
    if (hIndex === -1) hIndex = heightBuckets.length - 1;

    let widths: readonly number[];
    if (panels === '2') widths = miniBlindsWidths2;
    else if (panels === '3') widths = miniBlindsWidths3;
    else widths = miniBlindsWidths4;

    let wIndex = widths.findIndex(w => width <= w);
    if (wIndex === -1) wIndex = widths.length - 1;

    return panelMatrix[wIndex]?.[hIndex] ?? 0;
}

// ──────────────────────────────────────────────────────────────
// 8. Grills Cost
// ──────────────────────────────────────────────────────────────

export function getGrillCost(
    series: DoorSeries,
    grillStyle: string,
    isExtPainted: boolean,
    isIntPainted: boolean,
    panels: PanelsCount,
    w: number,
    h: number,
    catalog?: EffectiveCatalog
): number {
    if ((series !== 'Amalfi' && series !== 'Capri') || grillStyle === 'none' || grillStyle === '') return 0;

    const grillOverrides = catalog?.patch.amalfi?.grillOverrides;
    if (grillOverrides) {
        const panelKey = `${grillStyle}|${panels}`;
        if (grillOverrides[panelKey] !== undefined) return grillOverrides[panelKey];
        if (grillOverrides[grillStyle] !== undefined) return grillOverrides[grillStyle];
    }

    const heightGrp = h <= 82 ? '79.25' : '95.25';

    // Width Index
    let wIndex = 0;
    if (panels === '2') {
        if (w > 80) wIndex = 2; else if (w > 65) wIndex = 1;
    } else if (panels === '3') {
        if (w > 120) wIndex = 2; else if (w > 100) wIndex = 1;
    } else if (panels === '4') {
        if (w > 160) wIndex = 2; else if (w > 130) wIndex = 1;
    }

    if (grillStyle === 'sdl') {
        const sdlBase = amalfiPrices.amalfiSimulatedDividedLites.addToBasePricing[heightGrp]?.[panels];
        const baseCost = sdlBase ? Object.values(sdlBase)[wIndex] || 0 : 0;

        return baseCost;
    }

    // Interior Grills
    let table: Record<string, Record<string, Record<string, number>>> | undefined;
    const isPainted = isExtPainted || isIntPainted;

    if (grillStyle === 'muntin') {
        table = isPainted ? amalfiPrices.amalfiInteriorGrills.muntinTwoTone : amalfiPrices.amalfiInteriorGrills.muntinWhite;
    } else if (grillStyle === 'georgian') {
        table = isPainted ? amalfiPrices.amalfiInteriorGrills.georgianTwoTone : amalfiPrices.amalfiInteriorGrills.georgianWhite;
    } else if (grillStyle === 'slimline') {
        table = amalfiPrices.amalfiInteriorGrills.slimline; // same price regardless of white/brass/pewter standardly recorded in table
    }

    if (table) {
        const bucket = table[heightGrp]?.[panels];
        if (bucket) {
            return Object.values(bucket)[wIndex] || 0;
        }
    }

    return 0;
}

// ──────────────────────────────────────────────────────────────
// 9. Jamb Options
// ──────────────────────────────────────────────────────────────

export function getJambExtensionOptions(series: DoorSeries) {
    if (series === 'Amalfi') {
        return [
            { value: '0', label: 'None / Standard' },
            { value: 'woodJamb1', label: 'Wood Extension (from 3/4" to 2 1/4")' },
            { value: 'woodJamb2', label: 'Wood Extension (from 2 3/8" to 4 5/8")' },
            { value: 'drywallReturn', label: '3/4" Drywall Return' },
            { value: 'drywallReturnVariant', label: 'Drywall Return (3/4" add to paint)' },
            { value: 'sillExtension', label: '1 1/4" Sill Extension' },
            { value: 'sillExtensionLarge', label: '4 1/2" Aluminum Plate' },
            { value: 'drywallReturnFinal', label: 'Nailing Flange' },
        ];
    }

    // Capri default
    return [
        { value: '0', label: 'None / Standard' },
        { value: '150', label: '4 5/8" Wood (Primed) ($150)' },
        { value: '200', label: '6 5/8" Wood (Primed) ($200)' },
        { value: '180', label: '4 5/8" Vinyl Clad ($180)' },
        { value: '250', label: '6 5/8" Vinyl Clad ($250)' }
    ];
}

export function getAmalfiExtensionCost(
    extKey: string,
    w: number,
    h: number,
    panels: PanelsCount
): number {
    if (extKey === '0') return 0;

    if (extKey in amalfiPrices.amalfiWoodSillDrywall) {
        const extensionData = amalfiPrices.amalfiWoodSillDrywall[extKey as keyof typeof amalfiPrices.amalfiWoodSillDrywall];
        if (extensionData) {
            const targetHeights = Object.keys(extensionData).map(Number).sort((a, b) => a - b);
            const matchedH = targetHeights.find(th => h <= th) || targetHeights[targetHeights.length - 1];

            const hBucket = extensionData[matchedH.toString() as keyof typeof extensionData];
            if (hBucket) {
                const panelBucket = (hBucket as unknown as Record<string, Record<string, number>>)[panels];
                if (panelBucket) {
                    const widthKeys = Object.keys(panelBucket).map(Number).sort((a, b) => a - b);
                    const wKey = widthKeys.find(ww => w <= ww) || widthKeys[widthKeys.length - 1];
                    return panelBucket[wKey.toString()] || 0;
                }
            }
        }
    }
    return 0;
}

/**
 * Amalfi Tutto Nero package cost (standard bucket or custom united-inch).
 */
export function getAmalfiTuttoNeroCost(
    panels: PanelsCount,
    w: number,
    h: number,
    isCustom: boolean
): number {
    if (isCustom) {
        return Math.round((w + h) * amalfiPrices.amalfiColourPerUnitedInch.tuttoNero[panels] * 100) / 100;
    }
    const bucket = amalfiPrices.amalfiTuttoNeroPackage[panels];
    const widthKeys = Object.keys(bucket).map(Number).sort((a, b) => a - b);
    const wKey = widthKeys.find((ww) => w <= ww) || widthKeys[widthKeys.length - 1];
    return (bucket as Record<string, number>)[wKey.toString()] || 0;
}

/**
 * Format decimal inches as architectural fractions rounded to nearest 1/8" (e.g. 72.75 -> 72 3/4").
 */
export function formatArchitecturalInches(inches: number): string {
    if (!Number.isFinite(inches)) return '0"';
    const roundedEighths = Math.round(inches * 8);
    const whole = Math.floor(roundedEighths / 8);
    const rem = Math.abs(roundedEighths % 8);
    if (rem === 0) return `${whole}"`;
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const d = gcd(rem, 8);
    const num = rem / d;
    const den = 8 / d;
    return whole === 0 ? `${num}/${den}"` : `${whole} ${num}/${den}"`;
}

export interface ParsedGlazingSpec {
    glazingPackage: 'Double Glazed' | 'Triple Glazed';
    glazingLowE: string;
    glassStrength: 'Tempered' | 'Laminated';
}

/**
 * Derive Glazing Package (Double / Triple), Low-E schema, and Glass Strength (Tempered / Laminated) from selectedGlazing.
 */
export function parseGlazingSpec(selectedGlazing: string | null | undefined): ParsedGlazingSpec {
    const raw = (selectedGlazing || '').trim();
    if (!raw) {
        return {
            glazingPackage: 'Double Glazed',
            glazingLowE: 'Clear / 272',
            glassStrength: 'Tempered',
        };
    }

    // Exact match for concrete disambiguated glazing variants
    const variantMatch = getGlazingVariantMatch(raw);
    if (variantMatch) {
        return {
            glazingPackage: variantMatch.group.glazingPackage,
            glazingLowE: variantMatch.variant.label,
            glassStrength: variantMatch.group.glassStrength,
        };
    }

    const lower = raw.toLowerCase();
    const glassStrength: 'Tempered' | 'Laminated' = lower.includes('lami') ? 'Laminated' : 'Tempered';

    if (lower.includes('triple glazed')) {
        const stripped = stripEsTag(
            raw
                .replace(/triple glazed/i, '')
                .replace(/low\s+e/i, '')
                .replace(/i89/gi, 'i89')
        );
        return {
            glazingPackage: 'Triple Glazed',
            glazingLowE: stripped || 'Triple Low-E',
            glassStrength,
        };
    }

    if (lower === 'low e 180') return { glazingPackage: 'Double Glazed', glazingLowE: 'Clear / 180', glassStrength };
    if (lower === 'low e 366') return { glazingPackage: 'Double Glazed', glazingLowE: 'Clear / 366', glassStrength };
    if (lower.includes('double i89') || lower === 'clear/i89') {
        return { glazingPackage: 'Double Glazed', glazingLowE: 'Clear/i89', glassStrength };
    }
    if (lower.includes('/i89')) {
        return { glazingPackage: 'Double Glazed', glazingLowE: stripEsTag(raw.replace(/i89/gi, 'i89')), glassStrength };
    }
    if (lower.includes('pattern 62') || lower.includes('bronze')) {
        return { glazingPackage: 'Double Glazed', glazingLowE: 'Bronze / Grey / Obscure (Pattern 62) on Low-E', glassStrength };
    }
    if (lower.includes('6mm lami') || lower.includes('lami')) {
        return { glazingPackage: 'Double Glazed', glazingLowE: '180 / 272 / 366 (6mm)', glassStrength: 'Laminated' };
    }
    if (lower === 'preserve') {
        return { glazingPackage: 'Double Glazed', glazingLowE: 'Preserve Protective Coating on Low-E', glassStrength };
    }

    return {
        glazingPackage: 'Double Glazed',
        glazingLowE: stripEsTag(raw),
        glassStrength,
    };
}

export interface RetractableScreenDimensions {
    operableW: number;
    heightH: number;
    sqft: number;
}

/**
 * Retractable screen operable dimensions:
 * - 2-panel & 3-panel: full door width x door height
 * - 4-panel: 2 operable center panels (door width / 2) x door height
 * Strictly excludes transoms and sidelites.
 */
export function getRetractableScreenDimensions(config: {
    panels: PanelsCount;
    isCustom: boolean;
    standardW: number;
    standardH: number;
    customW: number;
    customH: number;
}): RetractableScreenDimensions {
    const activeW = config.isCustom ? Number(config.customW) || 0 : Number(config.standardW) || 0;
    const activeH = config.isCustom ? Number(config.customH) || 0 : Number(config.standardH) || 0;
    const operableW = config.panels === '4' ? activeW / 2 : activeW;
    const sqft = operableW > 0 && activeH > 0 ? Math.ceil((operableW * activeH) / 144) : 0;
    return { operableW, heightH: activeH, sqft };
}

export interface ComputedRso {
    activeW: number;
    activeH: number;
    oneSideliteW: number;
    sideliteBilledSqft: number;
    totalSideliteW: number;
    transomW: number;
    transomH: number;
    hasTransom: boolean;
    isShapedTransomEstimate: boolean;
    totalUnitW: number;
    totalUnitH: number;
    doorRsoW: number;
    doorRsoH: number;
    unitRsoW: number;
    unitRsoH: number;
    hasExtras: boolean;
}

/**
 * Computes Door-Only RSO (+1 1/4" W, +3/4" H) and Total-Unit RSO (including transoms & sidelites).
 */
export function computeRso(config: {
    activeSeries?: DoorSeries;
    isCustom: boolean;
    standardW: number;
    standardH: number;
    customW: number;
    customH: number;
    sideliteQuantity: number;
    sideliteSize: number;
    sideliteWidthInches?: number;
    transomShape?: string;
    transomHeightInches?: number;
    transomSize?: number;
    transomSpan?: 'door-only' | 'full-unit';
}): ComputedRso {
    const activeW = config.isCustom ? Number(config.customW) || 0 : Number(config.standardW) || 0;
    const activeH = config.isCustom ? Number(config.customH) || 0 : Number(config.standardH) || 0;
    const sideliteQty = Number(config.sideliteQuantity) || 0;
    const sidelite = resolveSideliteDimensions(config, activeH);
    const oneSideliteW = sidelite.widthInches;
    const totalSideliteW = sideliteQty * oneSideliteW;

    const span = config.transomSpan || 'door-only';
    const transomW = sideliteQty > 0 && span === 'full-unit' ? activeW + totalSideliteW : activeW;

    const isShaped = Boolean(config.transomShape && config.transomShape !== 'rectangular');
    let transomH = 0;
    let hasTransom = false;
    let isShapedTransomEstimate = false;

    if (isShaped) {
        const shapedSqft = Number(config.transomSize) || 0;
        if (shapedSqft > 0) {
            hasTransom = true;
            if (Number(config.transomHeightInches) > 0) {
                transomH = Number(config.transomHeightInches);
            } else if (transomW > 0) {
                transomH = Math.round(((shapedSqft * 144) / transomW) * 2) / 2;
                isShapedTransomEstimate = true;
            }
        }
    } else {
        const rectH = Number(config.transomHeightInches) || 0;
        if (rectH > 0) {
            hasTransom = true;
            transomH = rectH;
        }
    }

    const totalUnitW = activeW + totalSideliteW;
    const totalUnitH = activeH + transomH;
    const hasExtras = sideliteQty > 0 || hasTransom;

    return {
        activeW,
        activeH,
        oneSideliteW,
        sideliteBilledSqft: sidelite.billedSqft,
        totalSideliteW,
        transomW,
        transomH,
        hasTransom,
        isShapedTransomEstimate,
        totalUnitW,
        totalUnitH,
        doorRsoW: activeW + 1.25,
        doorRsoH: activeH + 0.75,
        unitRsoW: totalUnitW + 1.25,
        unitRsoH: totalUnitH + 0.75,
        hasExtras,
    };
}

/**
 * Progressive over-8' overage per axis:
 * - <= 8': $0
 * - 9'..10': +$60/ft
 * - 11'..12': +$80/ft
 * - > 12': +$120/ft
 */
export function overEightInstallOverage(
    ft: number,
    rates?: Pick<EffectiveCatalogRates, 'ncInstallOver8Rate' | 'ncInstallOver10Rate' | 'ncInstallOver12Rate'>
): number {
    if (ft <= 8) return 0;
    const r8 = rates?.ncInstallOver8Rate ?? 60;
    const r10 = rates?.ncInstallOver10Rate ?? 80;
    const r12 = rates?.ncInstallOver12Rate ?? 120;
    let overage = 0;
    const tier9to10 = Math.min(ft, 10) - 8;
    if (tier9to10 > 0) overage += tier9to10 * r8;
    const tier11to12 = Math.max(0, Math.min(ft, 12) - 10);
    if (tier11to12 > 0) overage += tier11to12 * r10;
    const tierOver12 = Math.max(0, ft - 12);
    if (tierOver12 > 0) overage += tierOver12 * r12;
    return overage;
}

/**
 * Raw installer payout per door for New Construction installation:
 * - Long-Distance mode: Math.ceil((totalUnitW * totalUnitH) / 144) * longDistanceRatePerSqft
 * - Standard Tiered mode (door frame only):
 *   - wFt <= 8 && hFt <= 8: keyed by width (<=5 -> $280, <=6 -> $296, <=8 -> $352)
 *   - wFt > 8 || hFt > 8: $352 base once + overEightInstallOverage(wFt) + overEightInstallOverage(hFt)
 */
export function calculateNewConstructionInstallPayout(
    config: {
        activeSeries?: DoorSeries;
        isCustom: boolean;
        standardW: number;
        standardH: number;
        customW: number;
        customH: number;
        sideliteQuantity: number;
        sideliteSize: number;
        sideliteWidthInches?: number;
        transomShape?: string;
        transomHeightInches?: number;
        transomSize?: number;
        transomSpan?: 'door-only' | 'full-unit';
        isLongDistanceInstall?: boolean;
        longDistanceRatePerSqft?: number;
    },
    catalog?: EffectiveCatalog
): number {
    const rates = catalog?.rates;
    const rso = computeRso(config);
    if (config.isLongDistanceInstall) {
        const defaultLdRate = rates?.longDistanceDefaultRatePerSqft ?? 16;
        const rate = Math.max(0, Number(config.longDistanceRatePerSqft ?? defaultLdRate));
        const unitSqft = rso.totalUnitW > 0 && rso.totalUnitH > 0 ? Math.ceil((rso.totalUnitW * rso.totalUnitH) / 144) : 0;
        return unitSqft * rate;
    }

    const tier5 = rates?.ncInstallTier5 ?? 280;
    const tier6 = rates?.ncInstallTier6 ?? 296;
    const tier8 = rates?.ncInstallTier8 ?? 352;

    const wFt = Math.ceil(rso.activeW / 12);
    const hFt = Math.ceil(rso.activeH / 12);
    if (wFt <= 8 && hFt <= 8) {
        if (wFt <= 5) return tier5;
        if (wFt <= 6) return tier6;
        return tier8;
    }

    return tier8 + overEightInstallOverage(wFt, rates) + overEightInstallOverage(hFt, rates);
}



