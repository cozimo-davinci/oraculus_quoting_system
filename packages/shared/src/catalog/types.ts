export type PanelsCount = '2' | '3' | '4';

export interface StandardSize {
    w: number;
    h: number;
    price: number;
    label: string;
}

export interface GlazingOption {
    name: string;
    prices: Record<PanelsCount, number[][]>;
}

export interface ColorOption {
    name: string;
    hsl: string;
}

export interface TransomPricing {
    base: number;
    loe366: number;
    loei89: number;
    triple: number;
    privacy: number;
    paint: number;
}

export interface SizeBasedPricing {
    '2': { std: number[]; tall: number[] };
    '3': { std: number[]; tall: number[] };
    '4': { std: number[]; tall: number[] };
}

export type InstallationPricing = {
    [K in PanelsCount]: { retrofit: number; brick: number; stud: number };
}

export interface BrickmoldPrices {
    [type: string]: {
        white: Record<PanelsCount, { std: number[]; tall: number[] }>;
        paint: Record<PanelsCount, { std: number[]; tall: number[] }>;
    };
}

export interface AccessoriesPricing {
    tuttoNero: {
        perSide: Record<PanelsCount, number>;
        bothSides: Record<PanelsCount, number>;
        package: Record<PanelsCount, number>;
    };
    grills: {
        perOpening: { white: number; twoTone: number; georgianWhite: number; georgianTwoTone: number };
        minCharge: Record<PanelsCount, { white: number; twoTone: number; georgianWhite: number; georgianTwoTone: number }>;
    };
    brickmoldSillExtension: {
        perUnitedInch: Record<string, number>;
        paintBrickmold: number;
        sillExtensionOnly: number;
    };
    casingAndRosettes: {
        perUnitedInch: {
            casing_2_3_8: number;   // 2 3/8" casing
            casing_3_3_8: number;   // 3 3/8" casing
            extension_1_1_2: number;
            extension_2_1_2: number;
            extension_3_3_8: number;
        };
    };
    vinylExtensions: { perUnitedInch: Record<string, number> };
    woodExtensions: { perUnitedInch: Record<string, number> };
}

export interface ScreenPricing {
    daVinci?: { paintGrade: Record<PanelsCount, number>; satinNickel: Record<PanelsCount, number> };
    standard?: { white: number; painted: number };
    robusto: {
        petResistantMeshAdd?: Record<string, Record<PanelsCount, Record<string, number>>>;
        betterviewMeshAdd?: Record<string, Record<PanelsCount, Record<string, number>>>;
        white?: number;
        painted?: number;
    };
    retractableScreen?: {
        price_per_sqft: number;
        installed: number;
        painted: number;
    };
    hBar?: {
        white: Record<string, Record<string, number>>;
        painted: Record<string, Record<string, number>>;
    };
    standardIncluded?: boolean;
}

export interface SidelitePrices {
    [sqft: number]: {
        baseLowE: number;
        loe366: number;
        loei89: number;
        triple: number;
        tinted: number;
        paint: number;
    };
}

export interface LocksetPricing {
    series: Array<{
        name: string;
        description: string;
        finishes: string[];
        price: number;
        metallicPrice?: number;
    }>;
    addons: { keylock: number; kicklock: number; topBolt: number };
}