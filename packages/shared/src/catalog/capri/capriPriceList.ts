// src/constants/prices/capri.ts
// COMPLETE, NON-TRUNCATED, PRODUCTION-READY Capri Series Pricing Constants
// 100% faithful port of your prototype JS data + all missing accessories, sidelites, locks
// Fully typed, tree-shakable, Vitest-ready, zero runtime cost
// Last updated: February 22, 2026

import type {
    PanelsCount,
    StandardSize,
    GlazingOption,
    ColorOption,
    TransomPricing,
    BrickmoldPrices,
    SizeBasedPricing,
    InstallationPricing,
    SidelitePrices,
    LocksetPricing,
    AccessoriesPricing,
    ScreenPricing,
} from '../types';

// ──────────────────────────────────────────────────────────────
// 1. CORE DOOR PRICING
// ──────────────────────────────────────────────────────────────

export const standardSizes: Record<PanelsCount, StandardSize[]> = {
    '2': [
        { w: 59.5, h: 79.25, price: 1400, label: "5' x 6'8\"" },
        { w: 59.5, h: 81.25, price: 1500, label: "5' x 6'10\"" },
        { w: 59.5, h: 95.25, price: 1770, label: "5' x 8'" },
        { w: 71.5, h: 79.25, price: 1490, label: "6' x 6'8\"" },
        { w: 71.5, h: 81.25, price: 1600, label: "6' x 6'10\"" },
        { w: 71.5, h: 95.25, price: 1920, label: "6' x 8'" },
        { w: 95.5, h: 79.25, price: 1920, label: "8' x 6'8\"" },
        { w: 95.5, h: 81.25, price: 2100, label: "8' x 6'10\"" },
        { w: 95.5, h: 95.25, price: 2270, label: "8' x 8'" },
    ],
    '3': [
        { w: 89, h: 79.25, price: 2100, label: "7.5' x 6'8\"" },
        { w: 89, h: 81.25, price: 2250, label: "7.5' x 6'10\"" },
        { w: 89, h: 95.25, price: 2655, label: "7.5' x 8'" },
        { w: 107, h: 79.25, price: 2240, label: "9' x 6'8\"" },
        { w: 107, h: 81.25, price: 2400, label: "9' x 6'10\"" },
        { w: 107, h: 95.25, price: 2880, label: "9' x 8'" },
        { w: 143, h: 79.25, price: 2880, label: "12' x 6'8\"" },
        { w: 143, h: 81.25, price: 3090, label: "12' x 6'10\"" },
        { w: 143, h: 95.25, price: 3405, label: "12' x 8'" },
    ],
    '4': [
        { w: 116.875, h: 79.25, price: 2800, label: "10' x 6'8\"" },
        { w: 116.875, h: 81.25, price: 3000, label: "10' x 6'10\"" },
        { w: 116.875, h: 95.25, price: 3540, label: "10' x 8'" },
        { w: 140.875, h: 79.25, price: 2980, label: "12' x 6'8\"" },
        { w: 140.875, h: 81.25, price: 3200, label: "12' x 6'10\"" },
        { w: 140.875, h: 95.25, price: 3840, label: "12' x 8'" },
        { w: 188.875, h: 79.25, price: 3840, label: "16' x 6'8\"" },
        { w: 188.875, h: 81.25, price: 4200, label: "16' x 6'10\"" },
        { w: 188.875, h: 95.25, price: 4540, label: "16' x 8'" },
    ],
};

// ──────────────────────────────────────────────────────────────
// 2. GLAZING OPTIONS (Group 1 + Group 2)
// ──────────────────────────────────────────────────────────────

const createGlazingOption = (name: string, p2: number[][], p3: number[][], p4: number[][]): GlazingOption => ({
    name,
    prices: { '2': p2, '3': p3, '4': p4 },
});

export const glazingOptions: GlazingOption[] = [
    // Group 1
    createGlazingOption("Mini Blinds White", [[1600, 1670, 0], [0, 0, 0], [0, 0, 0]], [[2400, 2500, 0], [0, 0, 0], [0, 0, 0]], [[3200, 3340, 0], [0, 0, 0], [0, 0, 0]]),
    createGlazingOption("Low e 180", [[580, 720, 1000], [620, 760, 1080], [720, 900, 1240]], [[870, 1080, 1500], [930, 1140, 1620], [1080, 1350, 1860]], [[1160, 1440, 2000], [1240, 1520, 2160], [1440, 1800, 2480]]),
    createGlazingOption("Low e 366", [[640, 800, 1120], [680, 840, 1160], [800, 1000, 1380]], [[960, 1200, 1680], [1020, 1260, 1740], [1200, 1500, 2070]], [[1280, 1600, 2240], [1360, 1680, 2320], [1600, 2000, 2760]]),
    createGlazingOption("Triple Glazed Clear/Clear/272", [[800, 960, 1280], [800, 960, 1280], [960, 1060, 1460]], [[1200, 1440, 1920], [1200, 1440, 1920], [1440, 1590, 2190]], [[1600, 1920, 2560], [1600, 1920, 2560], [1920, 2120, 2920]]),
    createGlazingOption("Triple Glazed 272/Clear/272", [[860, 1020, 1440], [860, 1020, 1440], [1020, 1320, 1760]], [[1290, 1530, 2160], [1290, 1530, 2160], [1530, 1980, 2640]], [[1720, 2040, 2880], [1720, 2040, 2880], [2040, 2640, 3520]]),
    createGlazingOption("Triple Glazed Clear/Clear/180(ES) or 366", [[1660, 2060, 2800], [1720, 2120, 2920], [2060, 2520, 3460]], [[2490, 3090, 4200], [2580, 3180, 4380], [3090, 3780, 5190]], [[3320, 4120, 5600], [3440, 4240, 5840], [4120, 5040, 6920]]),
    createGlazingOption("Triple Glazed 180(ES) or 366/Clear/180(ES) or 366", [[1860, 2280, 3120], [1900, 2340, 3220], [2280, 2800, 3840]], [[2790, 3420, 4680], [2850, 3510, 4830], [3420, 4200, 5760]], [[3720, 4560, 6240], [3800, 4680, 6440], [4560, 5600, 7680]]),
    createGlazingOption("180/i89 (ES) or 272/i89 or 366/i89", [[840, 1040, 1440], [880, 1080, 1500], [1040, 1280, 1760]], [[1260, 1560, 2160], [1320, 1620, 2250], [1560, 1920, 2640]], [[1680, 1680, 2080], [1760, 2160, 3000], [2080, 2560, 3520]]),
    createGlazingOption("Clear on Double i89 (ES)", [[680, 820, 1080], [700, 850, 1180], [800, 970, 1330]], [[1020, 1230, 1620], [1050, 1280, 1770], [1200, 1460, 2000]], [[1360, 1640, 2160], [1400, 1700, 2360], [1600, 1940, 2660]]),

    // Group 2
    createGlazingOption("Triple Glazed Low e 180/180/i89 (ES)", [[1860, 2280, 3120], [1900, 2340, 3220], [2280, 2800, 3840]], [[2790, 3420, 4680], [2850, 3510, 4830], [3420, 4200, 5760]], [[3720, 4560, 6240], [3800, 4680, 6440], [4560, 5600, 7680]]),
    createGlazingOption("Triple Glazed Low E 270/270/I89", [[1860, 2280, 3120], [1900, 2340, 3220], [2280, 2800, 3840]], [[2790, 3420, 4680], [2850, 3510, 4830], [3420, 4200, 5760]], [[3720, 4560, 6240], [3800, 4680, 6440], [4560, 5600, 7680]]),
    createGlazingOption("Triple Glazed Low E 366/366/I89", [[1860, 2280, 3120], [1900, 2340, 3220], [2280, 2800, 3840]], [[2790, 3420, 4680], [2850, 3510, 4830], [3420, 4200, 5760]], [[3720, 4560, 6240], [3800, 4680, 6440], [4560, 5600, 7680]]),
    createGlazingOption("Bronze, Grey or Obscure (Pattern 62) on Low e", [[900, 1080, 1500], [920, 1120, 1540], [1120, 1340, 1840]], [[1350, 1620, 2250], [1380, 1680, 2310], [1680, 2010, 2760]], [[1800, 2160, 3000], [1840, 2240, 3080], [2240, 2680, 3680]]),
    createGlazingOption("6mm Lami on 180, 272 or 366", [[1920, 2380, 3260], [1980, 2440, 3360], [2380, 2920, 4000]], [[2880, 3570, 4890], [2970, 3660, 5040], [3570, 4380, 6000]], [[3840, 4760, 6520], [3960, 4880, 6720], [4760, 5840, 8000]]),
    createGlazingOption("Preserve", [[63, 77, 105], [63, 77, 105], [70, 87.5, 122.5]], [[94.5, 115.5, 157.5], [94.5, 115.5, 157.5], [105, 131.3, 183.8]], [[126, 154, 210], [126, 154, 210], [140, 175, 245]]),
];

// ──────────────────────────────────────────────────────────────
// 3. CUSTOM SIZE MATRICES
// ──────────────────────────────────────────────────────────────

export const customHeights = [60, 64, 68, 72, 76, 80, 84, 88, 92, 96] as const;

export const customWidths2 = [48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96] as const;
export const custom2PanelMatrix: number[][] = [
    [2010, 2078, 2146, 2214, 2282, 2350, 2418, 2486, 2554, 2622],
    [2084, 2156, 2228, 2300, 2372, 2444, 2516, 2588, 2660, 2732],
    [2154, 2230, 2306, 2382, 2458, 2534, 2610, 2686, 2762, 2838],
    [2222, 2302, 2382, 2462, 2542, 2622, 2702, 2782, 2862, 2942],
    [2294, 2378, 2462, 2546, 2630, 2714, 2798, 2882, 2966, 3050],
    [2364, 2454, 2542, 2630, 2718, 2806, 2894, 2982, 3070, 3158],
    [2432, 2536, 2640, 2744, 2848, 2952, 3056, 3160, 3264, 3368],
    [2504, 2612, 2720, 2828, 2936, 3052, 3152, 3260, 3368, 3476],
    [2572, 2688, 2804, 2920, 3036, 3152, 3268, 3384, 3500, 3616],
    [2642, 2758, 2874, 2990, 3106, 3222, 3338, 3454, 3570, 3686],
    [2712, 2832, 2952, 3072, 3192, 3312, 3432, 3552, 3672, 3792],
    [2782, 2910, 3038, 3166, 3294, 3422, 3550, 3678, 3806, 3934],
    [2852, 2984, 3116, 3248, 3380, 3512, 3644, 3776, 3908, 4040],
];

export const customWidths3 = [90, 94, 98, 102, 106, 110, 114, 118, 122, 126, 130, 134, 138, 142] as const;
export const custom3PanelMatrix: number[][] = [
    [3104, 3224, 3344, 3464, 3584, 3704, 3824, 3944, 4064, 4184],
    [3172, 3296, 3420, 3544, 3668, 3792, 3916, 4040, 4164, 4288],
    [3240, 3368, 3496, 3624, 3752, 3880, 4008, 4136, 4264, 4392],
    [3308, 3440, 3572, 3704, 3836, 3968, 4100, 4232, 4364, 4496],
    [3376, 3512, 3648, 3784, 3920, 4056, 4192, 4328, 4464, 4600],
    [3444, 3596, 3748, 3900, 4052, 4204, 4356, 4508, 4660, 4812],
    [3512, 3668, 3824, 3980, 4136, 4292, 4448, 4604, 4760, 4916],
    [3580, 3740, 3900, 4060, 4220, 4380, 4540, 4700, 4860, 5020],
    [3648, 3816, 3984, 4152, 4320, 4488, 4656, 4824, 4992, 5160],
    [3716, 3888, 4060, 4232, 4404, 4576, 4748, 4920, 5092, 5264],
    [3784, 3960, 4136, 4312, 4488, 4664, 4840, 5016, 5192, 5368],
    [3852, 4032, 4212, 4392, 4572, 4752, 4932, 5112, 5292, 5472],
    [3920, 4104, 4288, 4472, 4656, 4840, 5024, 5208, 5392, 5576],
    [3988, 4176, 4364, 4552, 4740, 4928, 5116, 5304, 5492, 5680],
];

export const customWidths4 = [96, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 148, 152, 156, 160, 164, 168, 172, 176, 180, 184, 188, 192] as const;
export const custom4PanelMatrix: number[][] = [
    [3686, 3818, 3952, 4084, 4216, 4348, 4480, 4612, 4744, 4876],
    [3758, 3902, 4046, 4190, 4334, 4478, 4622, 4766, 4910, 5054],
    [3830, 3986, 4140, 4296, 4452, 4608, 4764, 4920, 5076, 5232],
    [3902, 4066, 4232, 4396, 4560, 4724, 4888, 5052, 5216, 5380],
    [3974, 4150, 4326, 4502, 4678, 4854, 5030, 5206, 5382, 5558],
    [4046, 4234, 4420, 4608, 4796, 4984, 5172, 5360, 5548, 5736],
    [4118, 4314, 4510, 4706, 4902, 5098, 5294, 5490, 5686, 5882],
    [4190, 4398, 4604, 4812, 5020, 5228, 5436, 5644, 5852, 6060],
    [4262, 4478, 4696, 4912, 5128, 5344, 5560, 5776, 5992, 6208],
    [4334, 4562, 4790, 5018, 5246, 5474, 5702, 5930, 6158, 6386],
    [4406, 4646, 4884, 5124, 5364, 5604, 5844, 6084, 6324, 6564],
    [4478, 4726, 4974, 5222, 5470, 5718, 5966, 6214, 6462, 6710],
    [4550, 4810, 5070, 5330, 5590, 5850, 6110, 6370, 6630, 6890],
    [4622, 4890, 5160, 5428, 5696, 5964, 6232, 6500, 6768, 7036],
    [4694, 4974, 5254, 5534, 5814, 6094, 6374, 6654, 6934, 7214],
    [4766, 5058, 5348, 5640, 5932, 6224, 6516, 6808, 7100, 7392],
    [4838, 5138, 5438, 5738, 6038, 6338, 6638, 6938, 7238, 7538],
    [4910, 5222, 5534, 5846, 6158, 6470, 6782, 7094, 7406, 7718],
    [4982, 5302, 5624, 5944, 6264, 6584, 6904, 7224, 7544, 7864],
    [5054, 5386, 5718, 6050, 6382, 6714, 7046, 7378, 7710, 8042],
    [5126, 5470, 5812, 6156, 6500, 6844, 7188, 7532, 7876, 8220],
    [5198, 5550, 5904, 6256, 6608, 6960, 7312, 7664, 8016, 8368],
    [5270, 5634, 5998, 6362, 6726, 7090, 7458, 7822, 8186, 8550],
    [5342, 5718, 6092, 6468, 6844, 7220, 7596, 7972, 8348, 8724],
    [5450, 5838, 6228, 6616, 7004, 7392, 7780, 8168, 8556, 8944],
];

// ──────────────────────────────────────────────────────────────
// 4. BUCKET-BASED ADD-ONS (DaVinci, Paint, Tutto Nero)
// ──────────────────────────────────────────────────────────────

export const daVinciPrices: SizeBasedPricing = {
    '2': { std: [500, 510, 530], tall: [540, 560, 590] },
    '3': { std: [500, 510, 530], tall: [540, 560, 590] },
    '4': { std: [990, 1010, 1060], tall: [1080, 1110, 1140] },
};

export const paintPrices: SizeBasedPricing = {
    '2': { std: [510, 550, 660], tall: [590, 630, 740] },
    '3': { std: [760, 810, 1000], tall: [890, 950, 1110] },
    '4': { std: [1040, 1100, 1320], tall: [1180, 1260, 1480] },
};

export const tuttoNeroPrices: SizeBasedPricing = {
    '2': { std: [240, 280, 380], tall: [260, 300, 400] },
    '3': { std: [360, 420, 570], tall: [390, 450, 600] },
    '4': { std: [480, 560, 760], tall: [520, 600, 800] },
};

// ──────────────────────────────────────────────────────────────
// 5. INSTALLATION & BRICKMOLD
// ──────────────────────────────────────────────────────────────

export const installPrices: InstallationPricing = {
    '2': { retrofit: 1000, brick: 1600, stud: 1600 },
    '3': { retrofit: 1400, brick: 2000, stud: 2000 },
    '4': { retrofit: 1800, brick: 2500, stud: 2500 },
};

export const brickmoldPrices: BrickmoldPrices = {
    'flush': {
        white: { '2': { std: [180, 200, 240], tall: [190, 210, 250] }, '3': { std: [240, 250, 280], tall: [260, 270, 290] }, '4': { std: [260, 280, 330], tall: [280, 290, 350] } },
        paint: { '2': { std: [260, 280, 320], tall: [280, 300, 330] }, '3': { std: [320, 380, 410], tall: [330, 400, 440] }, '4': { std: [390, 410, 460], tall: [420, 440, 500] } },
    },
    '5_8': {
        white: { '2': { std: [240, 260, 300], tall: [260, 280, 330] }, '3': { std: [300, 320, 360], tall: [320, 330, 370] }, '4': { std: [330, 360, 410], tall: [350, 370, 440] } },
        paint: { '2': { std: [320, 340, 380], tall: [350, 370, 390] }, '3': { std: [380, 450, 490], tall: [390, 480, 520] }, '4': { std: [460, 490, 540], tall: [500, 520, 590] } },
    },
    '1': {
        white: { '2': { std: [250, 270, 310], tall: [270, 290, 330] }, '3': { std: [310, 330, 380], tall: [330, 350, 400] }, '4': { std: [350, 380, 450], tall: [370, 400, 470] } },
        paint: { '2': { std: [330, 350, 390], tall: [360, 380, 420] }, '3': { std: [390, 460, 510], tall: [420, 500, 550] }, '4': { std: [480, 510, 580], tall: [520, 550, 620] } },
    },
    '1_3_16': {
        white: { '2': { std: [270, 290, 330], tall: [290, 310, 350] }, '3': { std: [330, 350, 400], tall: [350, 370, 420] }, '4': { std: [370, 400, 480], tall: [390, 420, 500] } },
        paint: { '2': { std: [350, 370, 410], tall: [380, 400, 440] }, '3': { std: [410, 480, 530], tall: [440, 520, 570] }, '4': { std: [500, 530, 610], tall: [520, 570, 650] } },
    },
    '1_half': {
        white: { '2': { std: [300, 320, 360], tall: [320, 340, 380] }, '3': { std: [360, 380, 430], tall: [380, 400, 440] }, '4': { std: [400, 430, 520], tall: [420, 440, 540] } },
        paint: { '2': { std: [380, 400, 440], tall: [410, 430, 470] }, '3': { std: [440, 510, 560], tall: [470, 550, 590] }, '4': { std: [530, 560, 650], tall: [570, 590, 670] } },
    },
    '2': {
        white: { '2': { std: [310, 340, 380], tall: [340, 360, 410] }, '3': { std: [380, 400, 460], tall: [410, 430, 480] }, '4': { std: [430, 460, 550], tall: [450, 480, 570] } },
        paint: { '2': { std: [390, 420, 460], tall: [430, 450, 500] }, '3': { std: [460, 530, 590], tall: [500, 580, 630] }, '4': { std: [560, 590, 680], tall: [600, 630, 700] } },
    },
    '3': {
        white: { '2': { std: [370, 410, 450], tall: [410, 430, 490] }, '3': { std: [450, 470, 540], tall: [490, 510, 560] }, '4': { std: [510, 540, 650], tall: [530, 560, 670] } },
        paint: { '2': { std: [450, 490, 530], tall: [500, 540, 580] }, '3': { std: [530, 600, 670], tall: [580, 660, 710] }, '4': { std: [640, 670, 780], tall: [680, 710, 800] } },
    },
};

// ──────────────────────────────────────────────────────────────
// 6. TRANSOM (4–28 sqft)
// ──────────────────────────────────────────────────────────────

export const transomData: Record<number, TransomPricing> = {
    4: { base: 380, loe366: 16, loei89: 50, triple: 80, privacy: 60, paint: 160 },
    5: { base: 450, loe366: 20, loei89: 60, triple: 100, privacy: 70, paint: 180 },
    6: { base: 520, loe366: 24, loei89: 70, triple: 120, privacy: 80, paint: 180 },
    7: { base: 590, loe366: 28, loei89: 80, triple: 140, privacy: 90, paint: 180 },
    8: { base: 680, loe366: 32, loei89: 90, triple: 160, privacy: 100, paint: 180 },
    9: { base: 750, loe366: 36, loei89: 100, triple: 180, privacy: 110, paint: 180 },
    10: { base: 820, loe366: 40, loei89: 110, triple: 200, privacy: 120, paint: 180 },
    11: { base: 890, loe366: 44, loei89: 120, triple: 220, privacy: 130, paint: 200 },
    12: { base: 960, loe366: 48, loei89: 130, triple: 240, privacy: 140, paint: 200 },
    13: { base: 1030, loe366: 52, loei89: 140, triple: 260, privacy: 150, paint: 200 },
    14: { base: 1100, loe366: 56, loei89: 150, triple: 280, privacy: 160, paint: 200 },
    15: { base: 1170, loe366: 60, loei89: 160, triple: 300, privacy: 170, paint: 200 },
    16: { base: 1240, loe366: 64, loei89: 170, triple: 320, privacy: 180, paint: 200 },
    17: { base: 1310, loe366: 68, loei89: 180, triple: 340, privacy: 190, paint: 220 },
    18: { base: 1380, loe366: 72, loei89: 190, triple: 360, privacy: 200, paint: 220 },
    19: { base: 1450, loe366: 76, loei89: 200, triple: 380, privacy: 210, paint: 220 },
    20: { base: 1520, loe366: 80, loei89: 210, triple: 400, privacy: 220, paint: 220 },
    21: { base: 1590, loe366: 84, loei89: 220, triple: 420, privacy: 230, paint: 220 },
    22: { base: 1660, loe366: 88, loei89: 230, triple: 440, privacy: 240, paint: 220 },
    23: { base: 1730, loe366: 92, loei89: 240, triple: 460, privacy: 250, paint: 240 },
    24: { base: 1800, loe366: 96, loei89: 250, triple: 480, privacy: 260, paint: 240 },
    25: { base: 1870, loe366: 100, loei89: 260, triple: 500, privacy: 270, paint: 240 },
    26: { base: 1940, loe366: 104, loei89: 270, triple: 520, privacy: 280, paint: 240 },
    27: { base: 2010, loe366: 108, loei89: 280, triple: 540, privacy: 290, paint: 240 },
    28: { base: 2080, loe366: 112, loei89: 290, triple: 560, privacy: 300, paint: 240 },
};

// ──────────────────────────────────────────────────────────────
// 7. GENTEK COLORS (FULL 60+)
// ──────────────────────────────────────────────────────────────

export const colors: ColorOption[] = [
    { name: 'Bright White', hsl: 'hsl(0, 0%, 98%)' },
    { name: 'Ice White', hsl: 'hsl(200, 10%, 95%)' },
    { name: 'Rainware White', hsl: 'hsl(200, 5%, 96%)' },
    { name: 'Snow White', hsl: 'hsl(0, 0%, 99%)' },
    { name: 'Standard White', hsl: 'hsl(0, 0%, 100%)' },
    { name: 'Almond', hsl: 'hsl(40, 30%, 80%)' },
    { name: 'Almond Light', hsl: 'hsl(40, 25%, 85%)' },
    { name: 'Almond Medium', hsl: 'hsl(40, 35%, 75%)' },
    { name: 'Linen', hsl: 'hsl(50, 20%, 82%)' },
    { name: 'Pearl', hsl: 'hsl(50, 15%, 78%)' },
    { name: 'Sandstone', hsl: 'hsl(45, 25%, 85%)' },
    { name: 'Sandstone Light', hsl: 'hsl(45, 20%, 90%)' },
    { name: 'Pebble', hsl: 'hsl(50, 15%, 70%)' },
    { name: 'Wicker', hsl: 'hsl(40, 35%, 75%)' },
    { name: 'Maize', hsl: 'hsl(50, 40%, 80%)' },
    { name: 'Monterey Sand', hsl: 'hsl(45, 30%, 78%)' },
    { name: 'Antique Ivory', hsl: 'hsl(45, 35%, 82%)' },
    { name: 'Dover Gray', hsl: 'hsl(210, 15%, 60%)' },
    { name: 'Dover Gray Light', hsl: 'hsl(210, 10%, 75%)' },
    { name: 'Dover Gray Medium', hsl: 'hsl(210, 12%, 55%)' },
    { name: 'Dover Gray Dark', hsl: 'hsl(210, 15%, 40%)' },
    { name: 'Storm', hsl: 'hsl(210, 20%, 45%)' },
    { name: 'Slate', hsl: 'hsl(200, 10%, 35%)' },
    { name: 'Chesapeake Gray', hsl: 'hsl(200, 15%, 50%)' },
    { name: 'Hudson Slate', hsl: 'hsl(200, 12%, 30%)' },
    { name: 'Iron Ore', hsl: 'hsl(0, 0%, 20%)' },
    { name: 'Graphite', hsl: 'hsl(0, 0%, 25%)' },
    { name: 'Sage', hsl: 'hsl(140, 25%, 55%)' },
    { name: 'Sage Light', hsl: 'hsl(140, 20%, 70%)' },
    { name: 'Sage Medium', hsl: 'hsl(140, 30%, 50%)' },
    { name: 'Sage Dark', hsl: 'hsl(140, 35%, 35%)' },
    { name: 'Juniper Grove', hsl: 'hsl(140, 40%, 45%)' },
    { name: 'Forest Green', hsl: 'hsl(120, 50%, 30%)' },
    { name: 'Ivy Green', hsl: 'hsl(130, 45%, 35%)' },
    { name: 'Moonlit Moss', hsl: 'hsl(140, 35%, 40%)' },
    { name: 'Meadow Fern', hsl: 'hsl(130, 40%, 50%)' },
    { name: 'Canyon Clay', hsl: 'hsl(30, 40%, 60%)' },
    { name: 'Sable', hsl: 'hsl(30, 35%, 40%)' },
    { name: 'Chestnut Brown', hsl: 'hsl(25, 50%, 30%)' },
    { name: 'Espresso', hsl: 'hsl(25, 60%, 20%)' },
    { name: 'Saddle Brown', hsl: 'hsl(30, 45%, 35%)' },
    { name: 'Nutmeg', hsl: 'hsl(25, 40%, 45%)' },
    { name: 'Brownstone', hsl: 'hsl(30, 35%, 50%)' },
    { name: 'Antique Brown', hsl: 'hsl(35, 30%, 55%)' },
    { name: 'Black', hsl: 'hsl(0, 0%, 5%)' },
    { name: 'Midnight Surf', hsl: 'hsl(220, 30%, 25%)' },
    { name: 'Marine Dusk', hsl: 'hsl(220, 35%, 20%)' },
    { name: 'Coastal Blue', hsl: 'hsl(210, 40%, 30%)' },
    { name: 'Rockwell Blue', hsl: 'hsl(210, 35%, 35%)' },
    { name: 'Wedgewood Blue', hsl: 'hsl(210, 30%, 50%)' },
    { name: 'Mist Blue', hsl: 'hsl(210, 25%, 70%)' },
    { name: 'Old World Blue', hsl: 'hsl(220, 40%, 40%)' },
    { name: 'Dark Drift', hsl: 'hsl(40, 20%, 30%)' },
    { name: 'Windswept Smoke', hsl: 'hsl(40, 15%, 35%)' },
    { name: 'Smoked Timber', hsl: 'hsl(35, 20%, 25%)' },
    { name: 'Majestic Brick', hsl: 'hsl(10, 50%, 40%)' },
    { name: 'Burgundy', hsl: 'hsl(350, 50%, 25%)' },
    { name: 'Venetian Red', hsl: 'hsl(10, 60%, 35%)' },
    { name: 'Harvest Wheat', hsl: 'hsl(50, 40%, 70%)' },
    { name: 'Cedar XL', hsl: 'hsl(25, 60%, 35%)' },
    { name: 'Walnut XL', hsl: 'hsl(30, 50%, 25%)' },
    { name: 'Acadia XL', hsl: 'hsl(30, 40%, 50%)' },
    { name: 'Country Red XL', hsl: 'hsl(10, 55%, 40%)' },
    { name: 'Scotia Blue XL', hsl: 'hsl(210, 45%, 35%)' },
    { name: 'Mist Grey XL', hsl: 'hsl(200, 15%, 60%)' },
];

// ──────────────────────────────────────────────────────────────
// 8. ACCESSORIES, SIDELITES, LOCKSETS (NEW COMPLETE DATA)
// ──────────────────────────────────────────────────────────────

export const accessories: AccessoriesPricing = {
    tuttoNero: {
        perSide: { '2': 4.20, '3': 5.20, '4': 6.00 },
        bothSides: { '2': 8.40, '3': 10.40, '4': 12.00 },
        package: { '2': 2.50, '3': 3.00, '4': 3.50 },
    },
    grills: {
        perOpening: {
            white: 12.50,
            twoTone: 15.50,
            georgianWhite: 15.00,
            georgianTwoTone: 17.10,
        },
        minCharge: {
            '2': { white: 300, twoTone: 370, georgianWhite: 360, georgianTwoTone: 410 },
            '3': { white: 450, twoTone: 550, georgianWhite: 480, georgianTwoTone: 600 },
            '4': { white: 600, twoTone: 740, georgianWhite: 720, georgianTwoTone: 820 },
        },
    },
    brickmoldSillExtension: {
        perUnitedInch: {
            flush: 1.60,
            '5_8': 2.10,
            '1': 2.20,
            '1_3_16': 2.30,
            '1_half': 2.40,
            '2': 2.50,
            '3': 2.90,
        },
        paintBrickmold: 0.70,
        sillExtensionOnly: 15.60, // per foot
    },
    casingAndRosettes: {
        perUnitedInch: {
            casing_2_3_8: 1.60,
            casing_3_3_8: 1.80,
            extension_1_1_2: 2.00,
            extension_2_1_2: 2.20,
            extension_3_3_8: 2.40,
        },
    },
    vinylExtensions: {
        perUnitedInch: {
            '1_3_8': 0.80,
            '1_half': 0.90,
            '2': 1.10,
            '2_half': 1.10,
            '3_3_8': 1.40,
        },
    },
    woodExtensions: {
        perUnitedInch: {
            '3_4_to_2_1_4': 0.90,
            '2_3_8_to_4_5_8': 1.00,
            drywallReturn: 0.60,
            nailingFin: 0.60,
            paintAny: 0.70,
        },
    },
};

export const screens: ScreenPricing = {
    daVinci: {
        paintGrade: { '2': 3.90, '3': 2.80, '4': 5.00 },
        satinNickel: { '2': 4.50, '3': 3.60, '4': 5.80 },
    },
    standard: { white: 2.50, painted: 2.80 },
    robusto: { white: 3.50, painted: 3.90 },
    retractableScreen: { price_per_sqft: 25, installed: 150, painted: 220 }
};

// ──────────────────────────────────────────────────────────────
// SHAPED TRANSOMS (BENDING / CURVED TRANSOMS) – Capri 3.0 FULL TABLE
//     Fixed shape add-on prices + Glass upcharge per sqft (straight vs radius) + Grill charges
// ──────────────────────────────────────────────────────────────

export const capriShapedTransoms = {
    // Fixed shape pricing by frame/stop type
    shapes: {
        halfRound: {
            frameAndStop: 550,
            nailingFin: 180,
            drywallReturn: 380,
            brickmoldExt: 540,
            vinylCasing: 540,
        },
        ellipse: {
            frameAndStop: 1000,
            nailingFin: 240,
            drywallReturn: 270,
            brickmoldExt: 810,
            vinylCasing: 540,
        },
        cord: {
            frameAndStop: 720,
            nailingFin: 220,
            drywallReturn: 240,
            brickmoldExt: 540,
            vinylCasing: 540,
        },
        extendedCord: {
            frameAndStop: 810,
            nailingFin: 220,
            drywallReturn: 240,
            brickmoldExt: 540,
            vinylCasing: 540,
        },
        extendedArch: {
            frameAndStop: 810,
            nailingFin: 280,
            drywallReturn: 280,
            brickmoldExt: 540,
            vinylCasing: 540,
        },
        triangle: {
            frameAndStop: 600,
            nailingFin: 240,
            drywallReturn: 240,
            brickmoldExt: 630,
            vinylCasing: 540,
        },
        trapezoid: {
            frameAndStop: 630,
            nailingFin: 240,
            drywallReturn: 240,
            brickmoldExt: 630,
            vinylCasing: 540,
        },
    } as const,

    // Glass upcharge per square foot
    glassUpchargePerSqft: {
        straightShapes: {
            lowE180or272: 0,                    // Included
            lowE366: 2.40,
            tripleClearClear180or272: 30.00,
            triple180Clear180or272: 39.00,
            tripleClearClear366: 32.40,
            triple366Clear366: 34.80,
            i89: 12.40,
            clearDoubleI89: 20.40,
            tintedPattern62: 19.00,
            preserve: 2.50,
        },
        radiusShapes: {
            lowE180or272: 20.00,
            lowE366: 22.40,
            tripleClearClear180or272: 70.00,
            triple180Clear180or272: 86.00,
            tripleClearClear366: 92.40,
            triple366Clear366: 114.80,
            i89: 32.40,
            clearDoubleI89: 35.00,
            tintedPattern62: 72.00,
            preserve: 3.50,
        },
    } as const,

    // Grill charges specific to shaped transoms
    grillCharges: {
        muntin58: {
            white: 17.00,
            twoTone: 36.00,
        },
        contour58: {
            white: 23.00,
            twoTone: 60.00,
        },
        slimline: 60.00,                        // Round or Square
        rectangle: {
            muntinWhite: 12.50,
            muntinTwoTone: 15.50,
            contourWhite: 15.00,
            contourTwoTone: 17.10,
        },
    } as const,
} as const;


export const sidelites: SidelitePrices = {
    8: { baseLowE: 840, loe366: 32, loei89: 90, triple: 320, tinted: 90, paint: 180 },
    9: { baseLowE: 950, loe366: 36, loei89: 100, triple: 360, tinted: 100, paint: 180 },
    10: { baseLowE: 1060, loe366: 40, loei89: 110, triple: 400, tinted: 110, paint: 180 },
    11: { baseLowE: 1170, loe366: 44, loei89: 120, triple: 440, tinted: 120, paint: 200 },
    12: { baseLowE: 1280, loe366: 48, loei89: 130, triple: 480, tinted: 130, paint: 200 },
    13: { baseLowE: 1390, loe366: 52, loei89: 140, triple: 520, tinted: 140, paint: 200 },
    14: { baseLowE: 1500, loe366: 56, loei89: 150, triple: 560, tinted: 150, paint: 200 },
    15: { baseLowE: 1610, loe366: 60, loei89: 160, triple: 600, tinted: 160, paint: 200 },
    16: { baseLowE: 1720, loe366: 64, loei89: 170, triple: 640, tinted: 170, paint: 200 },
    17: { baseLowE: 1830, loe366: 68, loei89: 180, triple: 680, tinted: 180, paint: 220 },
    18: { baseLowE: 1940, loe366: 72, loei89: 190, triple: 720, tinted: 190, paint: 220 },
    19: { baseLowE: 2050, loe366: 76, loei89: 200, triple: 760, tinted: 200, paint: 220 },
    20: { baseLowE: 2160, loe366: 80, loei89: 210, triple: 800, tinted: 210, paint: 220 },
    21: { baseLowE: 2270, loe366: 84, loei89: 220, triple: 840, tinted: 220, paint: 220 },
    22: { baseLowE: 2380, loe366: 88, loei89: 230, triple: 880, tinted: 230, paint: 220 },
    23: { baseLowE: 2490, loe366: 92, loei89: 240, triple: 920, tinted: 240, paint: 240 },
    24: { baseLowE: 2600, loe366: 96, loei89: 250, triple: 960, tinted: 250, paint: 240 },
    25: { baseLowE: 2710, loe366: 100, loei89: 260, triple: 1000, tinted: 260, paint: 240 },
    26: { baseLowE: 2820, loe366: 104, loei89: 270, triple: 1040, tinted: 270, paint: 240 },
    27: { baseLowE: 2930, loe366: 108, loei89: 280, triple: 1080, tinted: 280, paint: 240 },
    28: { baseLowE: 3020, loe366: 112, loei89: 290, triple: 1120, tinted: 290, paint: 240 },
    29: { baseLowE: 3130, loe366: 116, loei89: 300, triple: 1160, tinted: 300, paint: 260 },
    30: { baseLowE: 3260, loe366: 120, loei89: 310, triple: 1200, tinted: 310, paint: 260 },
    31: { baseLowE: 3370, loe366: 124, loei89: 320, triple: 1240, tinted: 320, paint: 260 },
    32: { baseLowE: 3480, loe366: 128, loei89: 330, triple: 1280, tinted: 330, paint: 260 },
};

export const locksets: LocksetPricing = {
    series: [
        {
            name: 'Siena Series',
            description: 'Double D Handle with Twin Point Lock',
            finishes: ['White', 'Black', 'Black Out/White In'],
            price: 130,
        },
        {
            name: 'Milano Series',
            description: 'Elongated Double D Handle with Twin Point Lock',
            finishes: ['White', 'Black', 'Black Out/White In', 'Bright Brass', 'Antique Brass', 'Brushed Chrome', 'Bright Chrome', 'Black Nickel', 'Satin Nickel', 'Oil Rubbed Bronze'],
            price: 100, // base, metallic 250
            metallicPrice: 250,
        },
        {
            name: 'Verona Series',
            description: 'Elongated Double D Handle with Twin Point Lock',
            finishes: ['White', 'Black', 'Black Out/White In', 'Bright Brass', 'Antique Brass', 'Brushed Chrome', 'Bright Chrome', 'Black Nickel', 'Satin Nickel', 'Oil Rubbed Bronze'],
            price: 100,
            metallicPrice: 250,
        },
        {
            name: 'Sorrento Series Paint Grade',
            description: 'Rectangular Grip Handle with Twin Point Lock',
            finishes: ['White', 'Black', 'Black Out/White In'],
            price: 140,
        },
        {
            name: 'Sorrento Series Metallic',
            description: 'Rectangular Grip Handle with Twin Point Lock',
            finishes: ['Satin Nickel'],
            price: 290,
        },
        {
            name: 'San Remo Series Paint Grade',
            description: 'Contemporary Design with Thumbturn and Twin Point Lock',
            finishes: ['White', 'Black', 'Black Out/White In'],
            price: 350,
        },
        {
            name: 'San Remo Series Metallic',
            description: 'Contemporary Design with Thumbturn and Twin Point Lock',
            finishes: ['Satin Nickel'],
            price: 500,
        },
    ],
    addons: {
        keylock: 60,
        kicklock: 60,
        topBolt: 70,
    },
};

// ──────────────────────────────────────────────────────────────
// MINI BLINDS CUSTOM UPGRADE PRICING (Blinds Only = add-on cost)
// Height buckets: [72, 76, 80, 84, 88, 89.25]
// ──────────────────────────────────────────────────────────────

export const miniBlindsWidths2 = [48, 52, 56, 60, 64, 68, 72, 76, 80, 80.5] as const;
export const miniBlindsWidths3 = [72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 124] as const;
export const miniBlindsWidths4 = [96, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 148, 152, 156, 160] as const;

export const miniBlindsWhiteCustom: Record<PanelsCount, number[][]> = {
    '2': [
        [2100, 2180, 2230, 2270, 2390, 2430], // 48
        [2230, 2310, 2370, 2420, 2520, 2580], // 52
        [2300, 2450, 2490, 2550, 2680, 2730], // 56
        [2510, 2560, 2620, 2650, 2780, 2840], // 60
        [2610, 2670, 2700, 2750, 2900, 2960], // 64
        [2700, 2740, 2800, 2850, 2970, 3050], // 68
        [2750, 2820, 2900, 2950, 3020, 0], // 72
        [2850, 2920, 3000, 3020, 0, 0], // 76
        [2950, 3000, 3050, 0, 0, 0], // 80
        [2950, 3000, 0, 0, 0, 0], // 80.5
    ],
    '3': [
        [3150, 3270, 3345, 3405, 3585, 3645], // 72
        [3250, 3405, 3575, 3545, 3730, 3795], // 76
        [3350, 3540, 3705, 3685, 3875, 3945], // 80
        [3450, 3675, 3735, 3825, 4020, 4095], // 84
        [3605, 3785, 3840, 3925, 4130, 4210], // 88
        [3760, 3895, 3945, 4025, 4240, 4325], // 92
        [3915, 4005, 4050, 4125, 4350, 4440], // 96
        [3985, 4080, 4150, 4225, 4410, 4555], // 100
        [4055, 4155, 4250, 4325, 4470, 4670], // 104
        [4125, 4230, 4350, 4425, 4530, 0], // 108
        [4225, 4320, 4450, 4525, 0, 0], // 112
        [4325, 4410, 4550, 0, 0, 0], // 116
        [4425, 4500, 4650, 0, 0, 0], // 120
        [4500, 4590, 0, 0, 0, 0], // 124
    ],
    '4': [
        [4200, 4360, 4460, 4540, 4780, 4860], // 96
        [4330, 4490, 4600, 4690, 4910, 5010], // 100
        [4460, 4620, 4740, 4840, 5040, 5160], // 104
        [4530, 4760, 4860, 4970, 5200, 5310], // 108
        [4600, 4900, 4980, 5100, 5360, 5460], // 112
        [4810, 5010, 5110, 5200, 5460, 5570], // 116
        [5020, 5120, 5240, 5300, 5560, 5680], // 120
        [5120, 5230, 5320, 5400, 5680, 5800], // 124
        [5220, 5340, 5400, 5500, 5800, 5920], // 128
        [5310, 5410, 5500, 5600, 5870, 6010], // 132
        [5400, 5480, 5600, 5700, 5940, 6100], // 136
        [5450, 5560, 5700, 5800, 5990, 6150], // 140
        [5500, 5640, 5800, 5900, 0, 0], // 144
        [5600, 5740, 5900, 5970, 0, 0], // 148
        [5700, 5840, 5970, 0, 0, 0], // 152
        [5800, 5920, 6040, 0, 0, 0], // 156
        [5900, 6000, 0, 0, 0, 0], // 160
    ],
};

export const miniBlindsColourCustom: Record<PanelsCount, number[][]> = {
    '2': [
        [2310, 2398, 2453, 2497, 2629, 2673], // 48
        [2453, 2541, 2607, 2662, 2772, 2838], // 52
        [2530, 2695, 2739, 2805, 2948, 3003], // 56
        [2761, 2816, 2882, 2915, 3058, 3124], // 60
        [2871, 2937, 2970, 3025, 3190, 3256], // 64
        [2970, 3014, 3038, 3135, 3267, 3355], // 68
        [3025, 3102, 3190, 3245, 3322, 0], // 72
        [3135, 3212, 3300, 3322, 0, 0], // 76
        [3245, 3300, 3355, 0, 0, 0], // 80
        [3355, 3322, 0, 0, 0, 0], // 80.5
    ],
    '3': [
        [3465, 3600, 3680, 3750, 3955, 4010], // 72
        [3575, 3750, 3825, 3905, 4110, 4175], // 76
        [3685, 3900, 3970, 4060, 4265, 4340], // 80
        [3795, 4050, 4110, 4210, 4420, 4505], // 84
        [3970, 4170, 4225, 4330, 4545, 4625], // 88
        [4140, 4290, 4340, 4450, 4665, 4745], // 92
        [4310, 4410, 4455, 4560, 4785, 4855], // 96
        [4390, 4500, 4565, 4665, 4885, 4965], // 100
        [4465, 4585, 4675, 4770, 4995, 5075], // 104
        [4540, 4670, 4785, 4870, 5095, 0], // 108
        [4650, 4765, 4870, 4970, 0, 0], // 112
        [4760, 4860, 4955, 0, 0, 0], // 116
        [4870, 4955, 5035, 0, 0, 0], // 120
        [4955, 5050, 0, 0, 0, 0], // 124
    ],
    '4': [
        [4620, 4796, 4906, 4994, 5258, 5346], // 96
        [4763, 4939, 5060, 5159, 5401, 5511], // 100
        [4906, 5082, 5214, 5324, 5544, 5676], // 104
        [4983, 5236, 5346, 5467, 5270, 5841], // 108
        [5060, 5390, 5478, 5610, 5896, 6006], // 112
        [5291, 5511, 5621, 5720, 6006, 6127], // 116
        [5522, 5632, 5764, 5830, 6116, 6248], // 120
        [5632, 5753, 5852, 5940, 6248, 6380], // 124
        [5742, 5874, 5940, 6050, 6380, 6512], // 128
        [5841, 5951, 6008, 6160, 6457, 6611], // 132
        [5940, 6028, 6076, 6270, 6534, 6710], // 136
        [5995, 6116, 6228, 6380, 6589, 6765], // 140
        [6050, 6204, 6380, 6490, 0, 0], // 144
        [6160, 6314, 6490, 6567, 0, 0], // 148
        [6270, 6424, 6600, 0, 0, 0], // 152
        [6380, 6512, 6655, 0, 0, 0], // 156
        [6490, 6600, 0, 0, 0, 0], // 160
    ],
};


export default {
    standardSizes,
    glazingOptions,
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
    installPrices,
    brickmoldPrices,
    transomData,
    colors,
    accessories,
    screens,
    sidelites,
    locksets,
    capriShapedTransoms,
    miniBlindsWidths2,
    miniBlindsWidths3,
    miniBlindsWidths4,
    miniBlindsWhiteCustom,
    miniBlindsColourCustom,
} as const;