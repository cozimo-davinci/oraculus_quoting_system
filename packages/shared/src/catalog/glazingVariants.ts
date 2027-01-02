import type { DoorSeries } from '../pricing/types';
import { glazingOptions as capriGlazingOptions } from './capri/capriPriceList';
import { amalfiGlazingOptions } from './amalfi/amalfiPriceList';

export interface GlazingVariantOption {
  /** Stored in config.selectedGlazing */
  value: string;
  /** Exact label shown in Drawing badge, PDF Low-E spec, and variant selector */
  label: string;
  /** Optional 2-axis coordinates for compact multi-axis selectors */
  axis1?: string;
  axis2?: string;
}

export interface GlazingVariantGroup {
  /** Canonical base catalog key in capriGlazingOptions / amalfiGlazingOptions */
  baseName: string;
  /** Clean tile title shown in FramePanel / GlazingModal */
  displayTitle: string;
  /** Concrete selectable variants mapped to this pricing tier */
  variants: GlazingVariantOption[];
  /** Optional 2-row axis metadata (e.g., Glass Type x Low-E) */
  axes?: {
    axis1Label: string;
    axis1Options: string[];
    axis2Label: string;
    axis2Options: string[];
  };
  glazingPackage: 'Double Glazed' | 'Triple Glazed';
  glassStrength: 'Tempered' | 'Laminated';
}

const BRONZE_GLASS_TYPES = ['Bronze', 'Grey', 'Obscure'] as const;
const BRONZE_LOW_E_COATINGS = ['180', '272', '366'] as const;

export const GLAZING_VARIANT_GROUPS: readonly GlazingVariantGroup[] = [
  {
    baseName: 'Triple Glazed Clear/Clear/180(ES) or 366',
    displayTitle: 'Triple Glazed Clear/Clear/180 or 366',
    glazingPackage: 'Triple Glazed',
    glassStrength: 'Tempered',
    variants: [
      { value: 'Triple Glazed Clear/Clear/180', label: 'Clear/Clear/180' },
      { value: 'Triple Glazed Clear/Clear/366', label: 'Clear/Clear/366' },
    ],
  },
  {
    baseName: 'Triple Glazed 180(ES) or 366/Clear/180(ES) or 366',
    displayTitle: 'Triple Glazed 180/Clear/180 or 366/Clear/366',
    glazingPackage: 'Triple Glazed',
    glassStrength: 'Tempered',
    variants: [
      { value: 'Triple Glazed 180/Clear/180', label: '180/Clear/180' },
      { value: 'Triple Glazed 366/Clear/366', label: '366/Clear/366' },
    ],
  },
  {
    baseName: '180/i89 (ES) or 272/i89 or 366/i89',
    displayTitle: 'Low-E / i89 (180, 272, 366)',
    glazingPackage: 'Double Glazed',
    glassStrength: 'Tempered',
    variants: [
      { value: '180/i89', label: '180/i89' },
      { value: '272/i89', label: '272/i89' },
      { value: '366/i89', label: '366/i89' },
    ],
  },
  {
    baseName: 'Bronze, Grey or Obscure (Pattern 62) on Low e',
    displayTitle: 'Bronze / Grey / Obscure on Low-E',
    glazingPackage: 'Double Glazed',
    glassStrength: 'Tempered',
    axes: {
      axis1Label: 'Glass Type',
      axis1Options: [...BRONZE_GLASS_TYPES],
      axis2Label: 'Low-E',
      axis2Options: [...BRONZE_LOW_E_COATINGS],
    },
    variants: BRONZE_GLASS_TYPES.flatMap((glassType) =>
      BRONZE_LOW_E_COATINGS.map((lowE) => ({
        value: `${glassType}/${lowE}`,
        label: `${glassType}/${lowE}`,
        axis1: glassType,
        axis2: lowE,
      }))
    ),
  },
  {
    baseName: '6mm Lami on 180, 272 or 366',
    displayTitle: '6mm Lami on 180 / 272 / 366',
    glazingPackage: 'Double Glazed',
    glassStrength: 'Laminated',
    variants: [
      { value: '6mm Lami Clear/6mm Lami 180', label: '6mm Lami Clear/6mm Lami 180' },
      { value: '6mm Lami Clear/6mm Lami 272', label: '6mm Lami Clear/6mm Lami 272' },
      { value: '6mm Lami Clear/6mm Lami 366', label: '6mm Lami Clear/6mm Lami 366' },
    ],
  },
];

/** Single-option clean display titles (strips "(ES)" and normalizes labels without altering catalog pricing keys) */
const SINGLE_DISPLAY_TITLES: Readonly<Record<string, string>> = {
  'Clear on Double i89 (ES)': 'Clear/i89',
  'Triple Glazed Low e 180/180/i89 (ES)': 'Triple Glazed Low-E 180/180/i89',
  'Triple Glazed Low E 270/270/I89': 'Triple Glazed Low-E 270/270/i89',
  'Triple Glazed Low E 366/366/I89': 'Triple Glazed Low-E 366/366/i89',
};

/** Aliases for single-option glazing strings so clean values map back to their pricing key */
const SINGLE_GLAZING_ALIASES: Readonly<Record<string, string>> = {
  'Clear/i89': 'Clear on Double i89 (ES)',
  'Triple Glazed Low-E 180/180/i89': 'Triple Glazed Low e 180/180/i89 (ES)',
  'Triple Glazed Low-E 270/270/i89': 'Triple Glazed Low E 270/270/I89',
  'Triple Glazed Low-E 366/366/i89': 'Triple Glazed Low E 366/366/I89',
};

const GROUP_BY_BASE = new Map<string, GlazingVariantGroup>();
const VARIANT_LOOKUP = new Map<string, { group: GlazingVariantGroup; variant: GlazingVariantOption }>();

for (const group of GLAZING_VARIANT_GROUPS) {
  GROUP_BY_BASE.set(group.baseName, group);
  for (const variant of group.variants) {
    VARIANT_LOOKUP.set(variant.value, { group, variant });
  }
}

/**
 * Strip "(ES)" annotations cleanly from any glazing label.
 */
export function stripEsTag(text: string): string {
  return text.replace(/\s*\(ES\)/gi, '').replace(/\s+/g, ' ').trim();
}

/**
 * Resolve any concrete glazing variant or clean alias back to its canonical pricing key
 * in capriGlazingOptions / amalfiGlazingOptions. Legacy base keys pass through unchanged.
 */
export function resolveBaseGlazingOptionName(selectedGlazing: string | null | undefined): string {
  const raw = (selectedGlazing || '').trim();
  if (!raw) return '';
  const variantMatch = VARIANT_LOOKUP.get(raw);
  if (variantMatch) return variantMatch.group.baseName;
  const aliasMatch = SINGLE_GLAZING_ALIASES[raw];
  if (aliasMatch) return aliasMatch;
  return raw;
}

/**
 * Look up the variant group for either a base catalog option name or one of its concrete variants.
 */
export function getGlazingVariantGroup(nameOrBase: string | null | undefined): GlazingVariantGroup | null {
  const raw = (nameOrBase || '').trim();
  if (!raw) return null;
  const direct = GROUP_BY_BASE.get(raw);
  if (direct) return direct;
  const variantMatch = VARIANT_LOOKUP.get(raw);
  return variantMatch ? variantMatch.group : null;
}

/**
 * Look up exact variant metadata if selectedGlazing is a concrete variant.
 */
export function getGlazingVariantMatch(
  selectedGlazing: string | null | undefined
): { group: GlazingVariantGroup; variant: GlazingVariantOption } | null {
  const raw = (selectedGlazing || '').trim();
  if (!raw) return null;
  return VARIANT_LOOKUP.get(raw) ?? null;
}

/**
 * Clean human-facing title for a base catalog glazing option in the Calculator UI.
 */
export function getGlazingDisplayTitle(baseName: string): string {
  const group = GROUP_BY_BASE.get(baseName);
  if (group) return group.displayTitle;
  const single = SINGLE_DISPLAY_TITLES[baseName];
  if (single) return single;
  return stripEsTag(baseName);
}

/**
 * Returns true if the current selectedGlazing value belongs to the given base catalog option.
 */
export function isGlazingOptionSelected(
  selectedGlazing: string | null | undefined,
  baseOptionName: string
): boolean {
  if (!selectedGlazing) return false;
  return resolveBaseGlazingOptionName(selectedGlazing) === baseOptionName;
}

export interface ExpandedGlazingChoice {
  /** Concrete value stored in config.selectedGlazing */
  value: string;
  /** Human-readable dropdown label */
  label: string;
  /** Underlying pricing tier key */
  baseName: string;
}

/**
 * Returns concrete selectable glazing choices (expanding multi-variant groups)
 * for Global Options dropdowns and Dalibor AI catalog listings.
 */
export function getExpandedGlazingChoices(series?: DoorSeries): ExpandedGlazingChoice[] {
  const baseList = series
    ? series === 'Amalfi'
      ? amalfiGlazingOptions
      : capriGlazingOptions
    : [...capriGlazingOptions, ...amalfiGlazingOptions];

  const seenValues = new Set<string>();
  const out: ExpandedGlazingChoice[] = [];

  for (const opt of baseList) {
    const group = GROUP_BY_BASE.get(opt.name);
    if (group) {
      for (const variant of group.variants) {
        if (seenValues.has(variant.value)) continue;
        seenValues.add(variant.value);
        const prefix = group.glazingPackage === 'Triple Glazed' ? 'Triple Glazed — ' : '';
        out.push({
          value: variant.value,
          label: `${prefix}${variant.label}`,
          baseName: opt.name,
        });
      }
    } else {
      const value = opt.name;
      if (seenValues.has(value)) continue;
      seenValues.add(value);
      out.push({
        value,
        label: getGlazingDisplayTitle(opt.name),
        baseName: opt.name,
      });
    }
  }

  return out;
}
