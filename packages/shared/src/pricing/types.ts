import type { PanelsCount } from '../catalog/types';

export type DoorSeries = 'Capri' | 'Amalfi' | 'Rimini' | 'Aria';
export type SupportedSeries = 'Capri' | 'Amalfi';

export interface QuoteConfig {
  activeSeries: DoorSeries;

  projectType: 'new' | 'renovation';
  installationType: 'retrofit' | 'brick' | 'stud';
  panels: PanelsCount;
  operation: 'left' | 'right';
  isCustom: boolean;
  standardW: number;
  standardH: number;
  /** Display/legacy hint only; ignored by authoritative server/shared pricing lookup */
  standardPrice?: number;
  customW: number;
  customH: number;

  // Retractable Screen
  hasRetractableScreen: boolean;
  retractableScreenW: number;
  retractableScreenH: number;
  discountRetractableScreen?: boolean;

  // New Construction Installation
  includeNewConstructionInstall?: boolean;
  installMargin?: number;
  isLongDistanceInstall?: boolean;
  longDistanceRatePerSqft?: number;

  doorQuantity: number;
  frameDepth: number;

  exteriorColor: string;
  interiorColor: string;

  // Add-ons
  davinci: boolean;
  tuttonero: boolean;
  keylock: boolean;
  kicklock: boolean;
  topbolt: boolean;
  petmesh: boolean;
  selectedLock: string | null;
  miniBlinds: 'none' | 'white' | 'color';

  // Frame
  brickmold: string;
  jambExtension: string | number;

  // Grills
  grillStyle: 'none' | 'muntin' | 'georgian' | 'slimline' | 'sdl';
  grillCols: number;
  grillRows: number;

  // Transom
  transomSize: number;
  transomHeightInches?: number;
  transomSpan?: 'door-only' | 'full-unit';
  transomGlass: 'base' | 'loe366' | 'loei89' | 'triple';
  transomPrivacy: boolean;
  transomSplit: boolean;
  transomShape: string;
  transomLegHeight?: number;
  transomLegMode?: 'percent' | 'inches';
  transomLegInches?: number;
  transomFinish?: 'frameAndStop' | 'nailingFin' | 'drywallReturn' | 'brickmoldExt' | 'vinylCasing';

  // Glazing Options
  selectedGlazing: string | null;

  // Sidelites: sideliteWidthInches (whole inches, authoritative when present) vs legacy sideliteSize (sq ft: 8-32 Capri, 4-44 Amalfi)
  sideliteQuantity: 0 | 1 | 2;
  sidelitePosition: 'left' | 'right';
  sideliteSize: number;
  sideliteWidthInches?: number;
  sideliteGlass: 'baseLowE' | 'loe366' | 'loei89' | 'triple' | 'tinted';

  // Price Adjustments (Renovation only)
  discountValue: number;
  discountType: 'percent' | 'dollar';
  surchargeValue: number;
  surchargeType: 'percent' | 'dollar';

  // Order Notes
  notes?: string;

  // Customer & Quote Details
  quoteName?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerCity?: string;
  customerProvince?: string;
  customerPostalCode?: string;
}

export interface PriceBreakdown {
  baseUnit: number;
  colors: number;
  frameOptions: number;
  transom: number;
  sidelites: number;
  options: number;
  glazingUpgrades: number;
  installation: number;
  miniBlinds: number;
  retractableScreen: number;

  netPrice: number;
  discountAmount: number;
  surchargeAmount: number;
  priceAdjusted: number;

  subtotal: number;
  tax: number;
  total: number;
}

export interface PricedOptionTab {
  tabId?: string;
  tabName: string;
  optionNotes?: string;
  config: QuoteConfig;
  priceBreakdown: PriceBreakdown;
}

export interface CompanyCostOptionBreakdown {
  tabId?: string;
  tabName: string;
  doorQuantity: number;
  doorAndOptionsCost: number;
  installationCost: number;
  retractableScreenCost: number;
  totalCompanyCost: number;
  preTaxRetail: number;
  grossProfit: number;
  grossMarginPct: number;
}

export interface CompanyCostBreakdown {
  options: CompanyCostOptionBreakdown[];
  totals: {
    doorAndOptionsCost: number;
    installationCost: number;
    retractableScreenCost: number;
    totalCompanyCost: number;
    preTaxRetail: number;
    grossProfit: number;
    grossMarginPct: number;
  };
}
