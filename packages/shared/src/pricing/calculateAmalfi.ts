import type { QuoteConfig, PriceBreakdown } from './types';
import type { DetailedDoorPricing } from './calculateCapri';
import amalfiPrices from '../catalog/amalfi/amalfiPriceList';
import {
  getTransomCost,
  getShapedTransomCost,
  getSideliteCost,
  getGrillCost,
  getMiniBlindsCost,
  getGlazingCost,
  getRetractableScreenDimensions,
  computeRso,
  calculateNewConstructionInstallPayout,
} from '../catalog/helpers';
import { lookupStandardBasePrice } from '../catalog/standardLookup';
import { BASE_CATALOG, type EffectiveCatalog } from '../catalog/effectiveCatalog';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function calculateAmalfiDetailed(
  config: QuoteConfig,
  catalog: EffectiveCatalog = BASE_CATALOG
): DetailedDoorPricing {
  const rates = catalog.rates;
  const amalfiOverrides = catalog.patch.amalfi;
  const panels = config.panels;
  const w = config.isCustom ? config.customW : config.standardW;
  const h = config.isCustom ? config.customH : config.standardH;

  // Enforce safe numeric bounds even if called directly without Zod
  const doorQuantity = Math.max(1, Math.min(100, Math.floor(Number(config.doorQuantity) || 1)));
  const discountValue = Math.max(
    0,
    config.discountType === 'percent' ? Math.min(100, Number(config.discountValue) || 0) : Number(config.discountValue) || 0
  );
  const surchargeValue = Math.max(0, Number(config.surchargeValue) || 0);

  let basePrice = 0;

  if (!config.isCustom) {
    // Authoritative catalog lookup — never trust client-supplied standardPrice
    basePrice = lookupStandardBasePrice('Amalfi', config.frameDepth, panels, w, h, catalog);
  } else {
    let widths: readonly number[];
    let matrix: number[][];
    if (panels === '2') {
      widths = amalfiPrices.amalfiCustomWidths2;
      matrix = amalfiPrices.amalfiCustom2PanelMatrix;
    } else if (panels === '3') {
      widths = amalfiPrices.amalfiCustomWidths3;
      matrix = amalfiPrices.amalfiCustom3PanelMatrix;
    } else {
      widths = amalfiPrices.amalfiCustomWidths4;
      matrix = amalfiPrices.amalfiCustom4PanelMatrix;
    }

    let wIndex = widths.findIndex((ww) => w <= ww);
    if (wIndex === -1) wIndex = widths.length - 1;

    let hIndex = amalfiPrices.amalfiCustomHeights.findIndex((hh) => h <= hh);
    if (hIndex === -1) hIndex = amalfiPrices.amalfiCustomHeights.length - 1;

    basePrice = matrix[hIndex]?.[wIndex] || 0;
  }

  // 1. Paint / Color (Exterior or Interior)
  let paintCost = 0;
  const hasExtPaint = Boolean(config.exteriorColor && config.exteriorColor !== 'Standard White');
  const hasIntPaint = Boolean(config.interiorColor && config.interiorColor !== 'Standard White');
  const heightGroup = h <= 82 ? '79.25' : '95.25';

  const colourOverrides = amalfiOverrides?.colourOverrides;
  const colourOverrideKey = `${panels}|${heightGroup}`;
  const flatColorPerSide =
    colourOverrides?.[colourOverrideKey] ??
    colourOverrides?.[panels] ??
    colourOverrides?.['perSide'];

  if (flatColorPerSide !== undefined) {
    if (hasExtPaint) paintCost += flatColorPerSide;
    if (hasIntPaint) paintCost += flatColorPerSide;
  } else if (config.isCustom) {
    const unitedInch = w + h;
    const rates = amalfiPrices.amalfiColourPerUnitedInch;
    if (hasExtPaint && hasIntPaint && config.exteriorColor === config.interiorColor) {
      paintCost = unitedInch * rates.bothSides[panels];
    } else {
      if (hasExtPaint) paintCost += unitedInch * rates.oneSide[panels];
      if (hasIntPaint) paintCost += unitedInch * rates.oneSide[panels];
    }
  } else {
    const getColorCost = (table: Record<string, Record<string, Record<string, number>>>) => {
      const hBucket = table[heightGroup]?.[panels];
      if (!hBucket) return 0;
      const widthKeys = Object.keys(hBucket).map(Number).sort((a, b) => a - b);
      const wKey = widthKeys.find((ww) => w <= ww) || widthKeys[widthKeys.length - 1];
      return hBucket[wKey.toString() as keyof typeof hBucket] || 0;
    };

    if (hasExtPaint && hasIntPaint && config.exteriorColor === config.interiorColor) {
      paintCost = getColorCost(amalfiPrices.amalfiColourBothSides);
    } else {
      if (hasExtPaint) paintCost += getColorCost(amalfiPrices.amalfiColourOneSide);
      if (hasIntPaint) paintCost += getColorCost(amalfiPrices.amalfiColourOneSide);
    }
  }

  // 2. Packages (Tutto Nero)
  let packageCost = 0;
  if (config.tuttonero) {
    if (config.isCustom) {
      const unitedInch = w + h;
      packageCost = unitedInch * amalfiPrices.amalfiColourPerUnitedInch.tuttoNero[panels];
    } else {
      const bucket = amalfiPrices.amalfiTuttoNeroPackage[panels];
      const widthKeys = Object.keys(bucket).map(Number).sort((a, b) => a - b);
      const wKey = widthKeys.find((ww) => w <= ww) || widthKeys[widthKeys.length - 1];
      packageCost += (bucket as Record<string, number>)[wKey.toString()] || 0;
    }
  }

  // 3. Hardware / Locks
  const lockOverrides = amalfiOverrides?.locksetOverrides;
  let hardwareCost = 0;
  if (config.selectedLock === 'multipoint') {
    hardwareCost += lockOverrides?.['multipoint'] ?? 150;
  }
  if (config.keylock) hardwareCost += lockOverrides?.['keylock'] ?? 50;
  if (config.kicklock) hardwareCost += lockOverrides?.['kicklock'] ?? 25;
  if (config.topbolt) hardwareCost += lockOverrides?.['topbolt'] ?? 25;

  // 4. Screens (Pet Mesh)
  let screenCost = 0;
  if (config.petmesh) {
    const meshTable = amalfiPrices.amalfiScreens.robusto.petResistantMeshAdd as Record<
      string,
      Record<string, Record<string, number>>
    >;
    if (meshTable) {
      const bucket = meshTable[heightGroup]?.[panels];
      if (bucket) {
        const widthKeys = Object.keys(bucket).map(Number).sort((a, b) => a - b);
        const wKey = widthKeys.find((ww) => w <= ww) || widthKeys[widthKeys.length - 1];
        screenCost += bucket[wKey.toString() as keyof typeof bucket] || 0;
      }
    }
  }

  // 5. Blinds
  let blindsCost = 0;
  if (config.miniBlinds && config.miniBlinds !== 'none') {
    blindsCost = getMiniBlindsCost('Amalfi', panels, w, h, config.miniBlinds === 'white');
  }

  // 6 & 7. Brickmold & Jamb Extension (disabled on renovation + retrofit)
  let brickmoldCost = 0;
  let jambCost = 0;
  if (!(config.projectType === 'renovation' && config.installationType === 'retrofit')) {
    if (config.brickmold !== '0') {
      const bmOverrides = amalfiOverrides?.brickmoldOverrides;
      const bmSpecific = bmOverrides?.[`${config.brickmold}|${hasExtPaint ? 'paint' : 'white'}|${panels}`];
      const bmFlat = bmOverrides?.[config.brickmold];
      if (bmSpecific !== undefined) {
        brickmoldCost = bmSpecific;
      } else if (bmFlat !== undefined) {
        brickmoldCost = bmFlat;
      } else {
        const brickmoldData =
          amalfiPrices.amalfiBrickmoldPrices[config.brickmold as keyof typeof amalfiPrices.amalfiBrickmoldPrices];
        if (brickmoldData) {
          const finish = hasExtPaint ? brickmoldData.paint : brickmoldData.white;
          const panelData = finish[panels];
          if (panelData) {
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
            brickmoldCost = bucket[wIndex] ?? 0;
          }
        }
      }
    }

    // Strict allowlist lookup only — never accept arbitrary raw dollar numbers
    const jambKey = typeof config.jambExtension === 'string' ? config.jambExtension : String(config.jambExtension ?? '0');
    if (jambKey !== '0' && amalfiOverrides?.jambOverrides?.[jambKey] !== undefined) {
      jambCost = amalfiOverrides.jambOverrides[jambKey];
    } else if (typeof config.jambExtension === 'string' && config.jambExtension.startsWith('vinyl_')) {
      const extKey = config.jambExtension.replace('vinyl_', '') as keyof typeof amalfiPrices.amalfiVinylExtensions;
      const vinylData = amalfiPrices.amalfiVinylExtensions[extKey];
      if (vinylData) {
        const table = hasExtPaint || hasIntPaint ? vinylData.painted : vinylData.white;
        const hBucket = table[heightGroup]?.[panels];
        if (hBucket) {
          const widthKeys = Object.keys(hBucket).map(Number).sort((a, b) => a - b);
          const wKey = widthKeys.find((ww) => w <= ww) || widthKeys[widthKeys.length - 1];
          jambCost = hBucket[wKey as keyof typeof hBucket] || 0;
        }
      }
    } else if (
      typeof config.jambExtension === 'string' &&
      Object.prototype.hasOwnProperty.call(amalfiPrices.amalfiWoodSillDrywall, config.jambExtension)
    ) {
      const extKey = config.jambExtension as keyof typeof amalfiPrices.amalfiWoodSillDrywall;
      const extensionData = amalfiPrices.amalfiWoodSillDrywall[extKey];
      if (extensionData) {
        const targetHeights = Object.keys(extensionData).map(Number).sort((a, b) => a - b);
        const matchedH = targetHeights.find((th) => h <= th) || targetHeights[targetHeights.length - 1];
        const hBucket = extensionData[matchedH.toString() as keyof typeof extensionData];
        if (hBucket) {
          const panelBucket = (hBucket as unknown as Record<string, Record<string, number>>)[panels];
          if (panelBucket) {
            const widthKeys = Object.keys(panelBucket).map(Number).sort((a, b) => a - b);
            const wKey = widthKeys.find((ww) => w <= ww) || widthKeys[widthKeys.length - 1];
            jambCost = panelBucket[wKey.toString()] || 0;
          }
        }
      }
    }
  }

  // 8. Transom (rectangular uses transomHeightInches + transomSpan; shaped uses sq ft in transomSize)
  const rso = computeRso({ ...config, activeSeries: 'Amalfi' });
  let transomCost = 0;
  if (config.transomShape && config.transomShape !== 'rectangular') {
    if (config.transomSize > 0) {
      const transomSqft = Math.min(28, Math.max(4, Math.ceil(config.transomSize)));
      const extFinish = config.transomFinish || 'frameAndStop';
      transomCost = getShapedTransomCost(
        'Amalfi',
        config.transomShape,
        transomSqft,
        config.transomGlass,
        config.grillStyle,
        extFinish
      );
    }
  } else {
    const rectH = Number(config.transomHeightInches || 0);
    if (rectH > 0) {
      const transomSqft = Math.ceil((rso.transomW * rectH) / 144);
      transomCost = getTransomCost(transomSqft, config.transomGlass, config.transomPrivacy, hasExtPaint, hasIntPaint, catalog);
    } else if (config.transomSize > 0) {
      // Legacy fallback if called with raw unmigrated sq ft
      const transomSqft = Math.ceil(config.transomSize);
      transomCost = getTransomCost(transomSqft, config.transomGlass, config.transomPrivacy, hasExtPaint, hasIntPaint, catalog);
    }
  }

  // 9. Glazing Options
  let glazingCost = 0;
  if (config.selectedGlazing) {
    glazingCost = getGlazingCost('Amalfi', config.selectedGlazing, panels, w, h);
  }

  // 10. Sidelites (resolved via sideliteWidthInches when set, or legacy sideliteSize sq ft)
  let sideliteCost = 0;
  if (config.sideliteQuantity > 0 && rso.sideliteBilledSqft > 0) {
    const oneSideliteCost = getSideliteCost(rso.sideliteBilledSqft, config.sideliteGlass, hasExtPaint, hasIntPaint, 'Amalfi');
    sideliteCost = oneSideliteCost * config.sideliteQuantity;
  }

  // 11. Grills
  let grillCost = 0;
  if (config.grillStyle && config.grillStyle !== 'none') {
    grillCost = getGrillCost('Amalfi', config.grillStyle, hasExtPaint, hasIntPaint, panels, w, h, catalog);
  }

  // 12. Retractable Screen — flat pre-tax retail (never multiplied by 2.2x or 1/2/0.7)
  let retractableScreenPerDoorRetail = 0;
  if (config.hasRetractableScreen) {
    const screenDims = getRetractableScreenDimensions(config);
    if (screenDims.sqft > 0) {
      retractableScreenPerDoorRetail =
        rates.retractableScreenBaseFee +
        screenDims.sqft * rates.retractableScreenPerSqft +
        (hasExtPaint ? rates.retractableScreenPaintFee : 0);
    }
  }
  const retractableScreenRetailTotal = retractableScreenPerDoorRetail * doorQuantity;

  const optCost = packageCost + hardwareCost + screenCost + grillCost;
  const frameOpt = brickmoldCost + jambCost;
  const rawDoorAndOptionsCatalogPerDoor =
    basePrice + frameOpt + transomCost + sideliteCost + paintCost + optCost + glazingCost + blindsCost;

  let rawInstallerPayoutPerDoor = 0;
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

  let subtotalDisplay = 0;
  let tax = 0;
  let finalPrice = 0;
  let discountAmount = 0;
  let surchargeAmount = 0;
  let netPrice = 0;
  let priceAdjusted = 0;

  if (config.projectType === 'new') {
    // Sales-rep method: breakdown rows show RAW price-list values (per door × qty);
    // the New Construction formula ((raw / 2) / (1 - margin)) is applied to the combined door subtotal.
    const ncScale = 1 / 2 / (1 - rates.newConstructionDefaultMargin);

    m_base = round2(basePrice * doorQuantity);
    m_colors = round2(paintCost * doorQuantity);
    m_frame = round2(frameOpt * doorQuantity);
    m_transom = round2(transomCost * doorQuantity);
    m_sidelites = round2(sideliteCost * doorQuantity);
    m_options = round2(optCost * doorQuantity);
    m_glazing = round2(glazingCost * doorQuantity);
    m_blinds = round2(blindsCost * doorQuantity);

    if (config.includeNewConstructionInstall) {
      const margin = Math.min(0.85, Math.max(0.05, Number(config.installMargin ?? rates.newConstructionDefaultMargin)));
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
    rawInstallerPayoutPerDoor = catalog.amalfiInstallPrices[panels][config.installationType] || 0;

    m_base = round2(basePrice * markup * doorQuantity);
    m_frame = round2(frameOpt * markup * doorQuantity);
    m_transom = round2(transomCost * markup * doorQuantity);
    m_sidelites = round2(sideliteCost * markup * doorQuantity);
    m_colors = round2(paintCost * markup * doorQuantity);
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

    const includeScreenInDiscount = config.discountRetractableScreen !== false;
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

export function calculateAmalfiPrice(
  config: QuoteConfig,
  catalog: EffectiveCatalog = BASE_CATALOG
): PriceBreakdown {
  return calculateAmalfiDetailed(config, catalog).breakdown;
}
