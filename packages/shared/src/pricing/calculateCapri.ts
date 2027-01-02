import type { QuoteConfig, PriceBreakdown } from './types';
import {
  getCustomPrice,
  getDaVinciCost,
  getPaintCostPerSide,
  getTuttoNeroCost,
  getBrickmoldCost,
  getTransomCost,
  getShapedTransomCost,
  getGlazingCost,
  getSideliteCost,
  getMiniBlindsCost,
  getGrillCost,
  getRetractableScreenDimensions,
  computeRso,
  calculateNewConstructionInstallPayout,
} from '../catalog/helpers';
import capriPriceList from '../catalog/capri/capriPriceList';
import { lookupStandardBasePrice, resolveCapriJambExtensionPrice } from '../catalog/standardLookup';
import { BASE_CATALOG, type EffectiveCatalog } from '../catalog/effectiveCatalog';

const { locksets } = capriPriceList;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface DetailedDoorPricing {
  breakdown: PriceBreakdown;
  doorQuantity: number;
  rawDoorAndOptionsCatalogPerDoor: number;
  rawInstallerPayoutPerDoor: number;
  retractableScreenRetailTotal: number;
}

export function calculateCapriDetailed(
  config: QuoteConfig,
  catalog: EffectiveCatalog = BASE_CATALOG
): DetailedDoorPricing {
  const rates = catalog.rates;
  const capriOverrides = catalog.patch.capri;
  const {
    projectType,
    installationType,
    panels,
    isCustom,
    standardW,
    standardH,
    customW,
    customH,
    frameDepth,
    exteriorColor,
    interiorColor,
    davinci,
    tuttonero,
    keylock,
    kicklock,
    topbolt,
    petmesh,
    selectedLock,
    brickmold,
    jambExtension,
    transomSize,
    transomHeightInches,
    transomGlass,
    transomPrivacy,
    selectedGlazing,
    sideliteQuantity,
    sideliteGlass,
    miniBlinds,
    hasRetractableScreen,
    discountRetractableScreen,
    includeNewConstructionInstall,
    installMargin,
    transomShape,
    transomFinish,
    grillStyle,
  } = config;

  // Enforce safe numeric bounds even if called directly without Zod
  const doorQuantity = Math.max(1, Math.min(100, Math.floor(Number(config.doorQuantity) || 1)));
  const discountValue = Math.max(
    0,
    config.discountType === 'percent' ? Math.min(100, Number(config.discountValue) || 0) : Number(config.discountValue) || 0
  );
  const surchargeValue = Math.max(0, Number(config.surchargeValue) || 0);

  let base = 0;
  let w = 0;
  let h = 0;

  if (isCustom) {
    w = customW || 0;
    h = customH || 0;
    // Clamp height to supported Capri custom matrix (max 96") rather than returning $0 for 97-98"
    const clampedH = Math.min(96, Math.max(60, h));
    base = getCustomPrice(panels, w, clampedH);
  } else {
    w = standardW;
    h = standardH;
    // Authoritative catalog lookup — never trust client-supplied standardPrice
    base = lookupStandardBasePrice('Capri', frameDepth, panels, w, h, catalog);
  }

  const hasExtPaint = Boolean(exteriorColor && exteriorColor !== 'Standard White');
  const hasIntPaint = Boolean(interiorColor && interiorColor !== 'Standard White');

  // Colors
  let colorCost = 0;
  const colourKey = `${panels}|${h > 82 ? 'tall' : 'std'}`;
  const paintPerSide =
    capriOverrides?.colourOverrides?.[colourKey] ??
    capriOverrides?.colourOverrides?.[panels] ??
    capriOverrides?.colourOverrides?.['perSide'] ??
    getPaintCostPerSide(panels, w, h);
  if (hasExtPaint) colorCost += paintPerSide;
  if (hasIntPaint) colorCost += paintPerSide;

  // Extensions and Frame Options (disabled if retrofit renovation)
  let extTotal = 0;
  if (!(projectType === 'renovation' && installationType === 'retrofit')) {
    const bmCost = getBrickmoldCost('Capri', brickmold, hasExtPaint, w, h, panels, catalog);
    const jambCost = resolveCapriJambExtensionPrice(jambExtension, catalog);
    extTotal = bmCost + jambCost;
  }

  // Transom (rectangular uses transomHeightInches + transomSpan; shaped uses sq ft in transomSize)
  const rso = computeRso({ ...config, activeSeries: 'Capri' });
  let transomCost = 0;
  if (transomShape && transomShape !== 'rectangular') {
    if (transomSize > 0) {
      const transomSqft = Math.min(28, Math.max(4, Math.ceil(transomSize)));
      const extFinish = transomFinish || 'frameAndStop';
      transomCost = getShapedTransomCost('Capri', transomShape, transomSqft, transomGlass, grillStyle, extFinish);
    }
  } else {
    const rectH = Number(transomHeightInches || 0);
    if (rectH > 0) {
      const transomSqft = Math.ceil((rso.transomW * rectH) / 144);
      transomCost = getTransomCost(transomSqft, transomGlass, transomPrivacy, hasExtPaint, hasIntPaint, catalog);
    } else if (transomSize > 0) {
      // Legacy fallback if called with raw unmigrated sq ft
      const transomSqft = Math.ceil(transomSize);
      transomCost = getTransomCost(transomSqft, transomGlass, transomPrivacy, hasExtPaint, hasIntPaint, catalog);
    }
  }

  // Sidelites (resolved via sideliteWidthInches when set, or legacy sideliteSize sq ft)
  let sideliteCost = 0;
  if (sideliteQuantity > 0 && rso.sideliteBilledSqft > 0) {
    sideliteCost =
      getSideliteCost(rso.sideliteBilledSqft, sideliteGlass, hasExtPaint, hasIntPaint, 'Capri') * sideliteQuantity;
  }

  // Shared Grills (Capri uses Amalfi grill pricing tables)
  let grillCost = 0;
  if (grillStyle && grillStyle !== 'none') {
    grillCost = getGrillCost('Capri', grillStyle, hasExtPaint, hasIntPaint, panels, w, h, catalog);
  }

  // Options
  const lockOverrides = capriOverrides?.locksetOverrides;
  let optCost = grillCost;
  if (davinci) optCost += getDaVinciCost(panels, w, h);
  if (tuttonero) optCost += getTuttoNeroCost(panels, w, h);
  if (keylock) optCost += lockOverrides?.['keylock'] ?? 60;
  if (kicklock) optCost += lockOverrides?.['kicklock'] ?? 60;
  if (topbolt) optCost += lockOverrides?.['topbolt'] ?? 70;
  if (petmesh) optCost += lockOverrides?.['petmesh'] ?? 110;

  if (selectedLock) {
    if (lockOverrides?.[selectedLock] !== undefined) {
      optCost += lockOverrides[selectedLock];
    } else {
      const lockOption = locksets.series.find((s: { name: string; price?: number }) => s.name === selectedLock);
      if (lockOption && lockOption.price) {
        optCost += lockOption.price;
      }
    }
  }

  // Glazing
  let glazingCost = 0;
  if (selectedGlazing) {
    glazingCost = getGlazingCost('Capri', selectedGlazing, panels, w, h);
  }

  // Mini Blinds
  let blindsCost = 0;
  if (miniBlinds !== 'none') {
    blindsCost = getMiniBlindsCost('Capri', panels, w, h, miniBlinds === 'white');
  }

  // Retractable Screen — flat pre-tax retail (never multiplied by 2.2x or 1/2/0.7)
  let retractableScreenPerDoorRetail = 0;
  if (hasRetractableScreen) {
    const screenDims = getRetractableScreenDimensions(config);
    if (screenDims.sqft > 0) {
      retractableScreenPerDoorRetail =
        rates.retractableScreenBaseFee +
        screenDims.sqft * rates.retractableScreenPerSqft +
        (hasExtPaint ? rates.retractableScreenPaintFee : 0);
    }
  }
  const retractableScreenRetailTotal = retractableScreenPerDoorRetail * doorQuantity;

  const rawDoorAndOptionsCatalogPerDoor =
    base + extTotal + transomCost + sideliteCost + colorCost + optCost + glazingCost + blindsCost;

  let rawInstallerPayoutPerDoor = 0;
  let finalPrice = 0;
  let subtotalDisplay = 0;
  let priceAdjusted = 0;
  let tax = 0;

  let m_base = 0;
  let m_colors = 0;
  let m_frame = 0;
  let m_transom = 0;
  let m_sidelites = 0;
  let m_options = 0;
  let m_glazing = 0;
  let m_install = 0;
  let m_blinds = 0;
  const m_screen = round2(retractableScreenRetailTotal);

  let discountAmount = 0;
  let surchargeAmount = 0;
  let netPrice = 0;

  if (projectType === 'new') {
    // Sales-rep method: breakdown rows show RAW price-list values (per door × qty);
    // the New Construction formula ((raw / 2) / (1 - margin)) is applied to the combined door subtotal.
    const ncScale = 1 / 2 / (1 - rates.newConstructionDefaultMargin);

    m_base = round2(base * doorQuantity);
    m_colors = round2(colorCost * doorQuantity);
    m_frame = round2(extTotal * doorQuantity);
    m_transom = round2(transomCost * doorQuantity);
    m_sidelites = round2(sideliteCost * doorQuantity);
    m_options = round2(optCost * doorQuantity);
    m_glazing = round2(glazingCost * doorQuantity);
    m_blinds = round2(blindsCost * doorQuantity);

    if (includeNewConstructionInstall) {
      const margin = Math.min(0.85, Math.max(0.05, Number(installMargin ?? rates.newConstructionDefaultMargin)));
      rawInstallerPayoutPerDoor = calculateNewConstructionInstallPayout(config, catalog);
      m_install = round2((rawInstallerPayoutPerDoor / (1 - margin)) * doorQuantity);
    }

    const rawDoorRowsTotal =
      m_base + m_colors + m_frame + m_transom + m_sidelites + m_options + m_glazing + m_blinds;

    netPrice = round2(rawDoorRowsTotal * ncScale + m_install + m_screen);
    subtotalDisplay = netPrice;
    priceAdjusted = netPrice;
    tax = round2(priceAdjusted * rates.hstRate);
    finalPrice = round2(priceAdjusted + tax);
  } else {
    const markup = rates.renovationMarkup;
    rawInstallerPayoutPerDoor = catalog.capriInstallPrices[panels][installationType] || 0;

    m_base = round2(base * markup * doorQuantity);
    m_frame = round2(extTotal * markup * doorQuantity);
    m_transom = round2(transomCost * markup * doorQuantity);
    m_sidelites = round2(sideliteCost * markup * doorQuantity);
    m_colors = round2(colorCost * markup * doorQuantity);
    m_options = round2(optCost * markup * doorQuantity);
    m_glazing = round2(glazingCost * markup * doorQuantity);
    m_install = round2(rawInstallerPayoutPerDoor * markup * doorQuantity);
    m_blinds = round2(blindsCost * markup * doorQuantity);

    netPrice = round2(
      m_base +
        m_frame +
        m_transom +
        m_sidelites +
        m_colors +
        m_options +
        m_install +
        m_glazing +
        m_blinds +
        m_screen
    );

    if (config.surchargeType === 'percent') {
      surchargeAmount = round2(netPrice * (surchargeValue / 100));
    } else {
      surchargeAmount = round2(surchargeValue);
    }

    const includeScreenInDiscount = discountRetractableScreen !== false;
    const discountableBase = includeScreenInDiscount
      ? round2(netPrice + surchargeAmount)
      : round2(Math.max(0, netPrice - m_screen + surchargeAmount));

    if (config.discountType === 'percent') {
      discountAmount = round2(discountableBase * (discountValue / 100));
    } else {
      discountAmount = round2(Math.min(discountValue, discountableBase));
    }

    priceAdjusted = round2(Math.max(0, netPrice + surchargeAmount - discountAmount));
    subtotalDisplay = netPrice;
    tax = round2(priceAdjusted * rates.hstRate);
    finalPrice = round2(priceAdjusted + tax);
  }

  return {
    doorQuantity,
    rawDoorAndOptionsCatalogPerDoor,
    rawInstallerPayoutPerDoor,
    retractableScreenRetailTotal,
    breakdown: {
      baseUnit: m_base,
      colors: m_colors,
      frameOptions: m_frame,
      transom: m_transom,
      sidelites: m_sidelites,
      options: m_options,
      glazingUpgrades: m_glazing,
      installation: m_install,
      miniBlinds: m_blinds,
      retractableScreen: m_screen,
      netPrice,
      priceAdjusted,
      discountAmount,
      surchargeAmount,
      subtotal: subtotalDisplay,
      tax,
      total: finalPrice,
    },
  };
}

export function calculateCapriPrice(
  config: QuoteConfig,
  catalog: EffectiveCatalog = BASE_CATALOG
): PriceBreakdown {
  return calculateCapriDetailed(config, catalog).breakdown;
}
