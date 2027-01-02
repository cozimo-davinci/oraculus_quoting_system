import { create } from 'zustand';
import { toast } from 'sonner';
import type { QuoteConfig, PriceBreakdown, DoorSeries, PanelsCount } from '@sliding-doors/shared';
import {
    MAX_QUOTE_OPTIONS,
    createDefaultQuoteConfig,
    capriStandardSizes5_875 as standardSizes,
    capriStandardSizes7_875,
    amalfiStandardSizes5_875,
    amalfiStandardSizes7_875,
    capriGlazingOptions,
    amalfiGlazingOptions,
    resolveBaseGlazingOptionName,
    capriLocksets,
    capriBrickmoldPrices,
    amalfiBrickmoldPrices,
    amalfiWoodSillDrywall,
    amalfiVinylExtensions,
    getJambExtensionOptions,
    getSideliteWidthBounds,
    promoteLegacySideliteSqftToInches,
    formatArchitecturalInches,
} from '@sliding-doors/shared';

export interface OptionTab {
    id: string;
    name: string;
    notes?: string;
    config: QuoteConfig;
    doorImage?: string;
    priceBreakdown?: PriceBreakdown;
}

export interface QuoteMetadata {
    quoteName: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    customerAddress: string;
    customerCity: string;
    customerProvince: string;
    customerPostalCode: string;
    notes: string;
}

export interface HistorySnapshot {
    meta: QuoteMetadata;
    optionTabs: Array<{
        id: string;
        name: string;
        notes?: string;
        config: QuoteConfig;
    }>;
    activeOptionTabId: string;
}

export interface ChangeHistoryEntry {
    id: string;
    label: string;
    fieldKey: string;
    timestamp: number;
    before: HistorySnapshot;
}

export interface GlobalOptionsPatch {
    projectType?: 'new' | 'renovation';
    installationType?: 'retrofit' | 'brick' | 'stud';
    exteriorColor?: string;
    interiorColor?: string;
    selectedGlazing?: string | null;
    brickmold?: string;
    jambExtension?: string | number;
    selectedLock?: string | null;
    tuttonero?: boolean;
    davinci?: boolean;
    miniBlinds?: 'none' | 'white' | 'color';
    grillStyle?: 'none' | 'muntin' | 'georgian' | 'slimline' | 'sdl';
    grillCols?: number;
    grillRows?: number;
    hasRetractableScreen?: boolean;
    discountRetractableScreen?: boolean;
    includeNewConstructionInstall?: boolean;
    installMargin?: number;
    isLongDistanceInstall?: boolean;
    longDistanceRatePerSqft?: number;
}

export interface GlobalOptionsSkipItem {
    tabName: string;
    field: string;
    reason: string;
}

export interface GlobalOptionsResult {
    appliedCount: number;
    skipped: GlobalOptionsSkipItem[];
}

export interface AiDraftOptionInput {
    tabId?: string;
    tabName: string;
    optionNotes?: string;
    config: QuoteConfig;
}

export interface AiDraftMetaInput {
    quoteName?: string;
    customerName?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    notes?: string;
}

const MAX_HISTORY_ENTRIES = 50;
const COALESCE_WINDOW_MS = 800;

const generateTabId = () => `tab-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

function extractQuoteMetadata(state: QuoteConfig): QuoteMetadata {
    return {
        quoteName: state.quoteName || '',
        customerName: state.customerName || '',
        customerEmail: state.customerEmail || '',
        customerPhone: state.customerPhone || '',
        customerAddress: state.customerAddress || '',
        customerCity: state.customerCity || '',
        customerProvince: state.customerProvince || '',
        customerPostalCode: state.customerPostalCode || '',
        notes: state.notes || '',
    };
}

function extractConfigFromState(state: QuoteConfig): QuoteConfig {
    return {
        activeSeries: state.activeSeries,
        projectType: state.projectType,
        installationType: state.installationType,
        panels: state.panels,
        operation: state.operation,
        isCustom: state.isCustom,
        standardW: state.standardW,
        standardH: state.standardH,
        standardPrice: state.standardPrice,
        customW: state.customW,
        customH: state.customH,
        doorQuantity: state.doorQuantity,
        exteriorColor: state.exteriorColor,
        interiorColor: state.interiorColor,
        miniBlinds: state.miniBlinds,
        davinci: state.davinci,
        tuttonero: state.tuttonero,
        selectedLock: state.selectedLock,
        keylock: state.keylock,
        kicklock: state.kicklock,
        topbolt: state.topbolt,
        petmesh: state.petmesh,
        frameDepth: state.frameDepth,
        grillStyle: state.grillStyle,
        grillCols: state.grillCols,
        grillRows: state.grillRows,
        brickmold: state.brickmold,
        jambExtension: state.jambExtension,
        transomSize: state.transomSize,
        transomHeightInches: state.transomHeightInches,
        transomSpan: state.transomSpan,
        transomGlass: state.transomGlass,
        transomPrivacy: state.transomPrivacy,
        transomSplit: state.transomSplit,
        transomShape: state.transomShape,
        transomLegHeight: state.transomLegHeight,
        transomLegMode: state.transomLegMode,
        transomLegInches: state.transomLegInches,
        transomFinish: state.transomFinish,
        selectedGlazing: state.selectedGlazing,
        sideliteQuantity: state.sideliteQuantity,
        sidelitePosition: state.sidelitePosition,
        sideliteSize: state.sideliteSize,
        sideliteWidthInches: state.sideliteWidthInches,
        sideliteGlass: state.sideliteGlass,
        discountValue: state.discountValue,
        discountType: state.discountType,
        surchargeValue: state.surchargeValue,
        surchargeType: state.surchargeType,
        hasRetractableScreen: state.hasRetractableScreen,
        retractableScreenW: state.retractableScreenW,
        retractableScreenH: state.retractableScreenH,
        discountRetractableScreen: state.discountRetractableScreen,
        includeNewConstructionInstall: state.includeNewConstructionInstall,
        installMargin: state.installMargin,
        isLongDistanceInstall: state.isLongDistanceInstall,
        longDistanceRatePerSqft: state.longDistanceRatePerSqft,
        notes: state.notes,
        quoteName: state.quoteName,
        customerName: state.customerName,
        customerEmail: state.customerEmail,
        customerPhone: state.customerPhone,
        customerAddress: state.customerAddress,
        customerCity: state.customerCity,
        customerProvince: state.customerProvince,
        customerPostalCode: state.customerPostalCode,
    };
}

function buildHistorySnapshot(state: QuoteState): HistorySnapshot {
    const meta = extractQuoteMetadata(state);
    const activeCfg = extractConfigFromState(state);
    return {
        meta,
        activeOptionTabId: state.activeOptionTabId,
        optionTabs: state.optionTabs.map((t) => ({
            id: t.id,
            name: t.name,
            notes: t.notes || '',
            config: t.id === state.activeOptionTabId ? activeCfg : { ...t.config, ...meta },
        })),
    };
}

function serializeCanonicalSnapshot(meta: QuoteMetadata, optionTabs: Array<{ id: string; name: string; notes?: string; config: QuoteConfig }>): string {
    return JSON.stringify({
        meta,
        tabs: optionTabs.map((t) => ({
            id: t.id,
            name: t.name,
            notes: t.notes || '',
            config: extractConfigFromState({ ...t.config, ...meta }),
        })),
    });
}

function clampSideliteWidthForChange(
    state: QuoteState,
    nextSeries: DoorSeries,
    nextIsCustom: boolean,
    nextStandardH: number,
    nextCustomH: number
): Partial<QuoteConfig> {
    if (state.sideliteQuantity <= 0 || state.sideliteWidthInches === undefined) {
        return {};
    }
    const prevH = state.isCustom ? state.customH : state.standardH;
    const nextH = nextIsCustom ? nextCustomH : nextStandardH;
    if (nextH <= 0) return {};

    const bounds = getSideliteWidthBounds(nextSeries, nextH);
    const currentW = state.sideliteWidthInches;
    if (currentW < bounds.minW || currentW > bounds.maxW) {
        const clamped = Math.min(bounds.maxW, Math.max(bounds.minW, currentW));
        const billedSqft = Math.min(bounds.maxSqft, Math.max(bounds.minSqft, Math.ceil((clamped * nextH) / 144 - 1e-9)));
        toast.info(
            `Sidelite width adjusted from ${currentW}" to ${clamped}" to fit ${nextSeries} (${bounds.minSqft}–${bounds.maxSqft} sq ft) at ${formatArchitecturalInches(nextH)} H.`
        );
        return { sideliteWidthInches: clamped, sideliteSize: billedSqft };
    }
    if (nextH !== prevH || nextSeries !== state.activeSeries) {
        const billedSqft = Math.min(bounds.maxSqft, Math.max(bounds.minSqft, Math.ceil((currentW * nextH) / 144 - 1e-9)));
        if (billedSqft !== state.sideliteSize) {
            return { sideliteSize: billedSqft };
        }
    }
    return {};
}

function isGlazingCompatible(series: DoorSeries, glazing: string | null): boolean {
    if (glazing === null || glazing === '') return true;
    const baseName = resolveBaseGlazingOptionName(glazing);
    const list = series === 'Amalfi' ? amalfiGlazingOptions : capriGlazingOptions;
    return list.some((opt) => opt.name === baseName);
}

function isLockCompatible(series: DoorSeries, lock: string | null): boolean {
    if (lock === null || lock === '') return true;
    if (series === 'Amalfi') return lock === 'multipoint';
    // B15: capriLocksets has shape { series: [{ name, ... }], addons: {...} }
    return capriLocksets.series.some((s) => s.name === lock);
}

function isBrickmoldCompatible(series: DoorSeries, brickmold: string): boolean {
    if (brickmold === '0' || !brickmold) return true;
    const table = series === 'Amalfi' ? amalfiBrickmoldPrices : capriBrickmoldPrices;
    return Object.prototype.hasOwnProperty.call(table, brickmold);
}

function isJambCompatible(series: DoorSeries, jamb: string | number): boolean {
    const str = String(jamb ?? '0');
    if (str === '0' || str === '') return true;
    // B15: Single-source valid jamb keys from shared getJambExtensionOptions + vinyl/wood tables
    if (getJambExtensionOptions(series).some((o) => String(o.value) === str)) {
        return true;
    }
    if (series === 'Amalfi') {
        if (str.startsWith('vinyl_')) {
            return Object.prototype.hasOwnProperty.call(amalfiVinylExtensions, str.replace('vinyl_', ''));
        }
        return Object.prototype.hasOwnProperty.call(amalfiWoodSillDrywall, str);
    }
    return false;
}

// ── QuoteState interface ──────────────────────────────────────────────
export interface QuoteState extends QuoteConfig {
    // UI State (excluded from dirty tracking)
    activeTab: 'config' | 'frame' | 'accessories';
    configSubTab: 'door' | 'install';
    frameSubTab: 'ext' | 'transom' | 'glazing' | 'sidelites';
    accessoriesSubTab: 'general' | 'blinds' | 'grills' | 'screens';

    setFrameDepth: (depth: number) => void;

    setTab: (main?: 'config' | 'frame' | 'accessories', config?: 'door' | 'install', frame?: 'ext' | 'transom' | 'glazing' | 'sidelites', accessories?: 'general' | 'blinds' | 'grills' | 'screens') => void;

    doorQuantity: number;
    setDoorQuantity: (qty: number) => void;

    setSelectedLock: (lock: string | null) => void;

    // Actions
    setProjectType: (type: 'new' | 'renovation') => void;
    setInstallationType: (type: 'retrofit' | 'brick' | 'stud') => void;
    setPanels: (panels: PanelsCount) => void;
    setOperation: (op: 'left' | 'right') => void;
    setIsCustom: (isCustom: boolean) => void;
    setStandardSize: (w: number, h: number, price: number) => void;
    setCustomSize: (w: number, h: number) => void;
    setExteriorColor: (color: string) => void;
    setInteriorColor: (color: string) => void;

    setMiniBlinds: (type: 'none' | 'white' | 'color') => void;

    setRetractableScreen: (val: boolean) => void;
    setRetractableScreenSize: (w: number, h: number) => void;
    setDiscountRetractableScreen: (val: boolean) => void;
    setIncludeNewConstructionInstall: (val: boolean) => void;
    setInstallMargin: (margin: number) => void;
    setLongDistanceInstall: (val: boolean) => void;
    setLongDistanceRatePerSqft: (rate: number) => void;

    toggleOption: (key: 'davinci' | 'tuttonero' | 'keylock' | 'kicklock' | 'topbolt' | 'petmesh') => void;

    setBrickmold: (type: string) => void;
    setJambExtension: (val: string | number) => void;

    setTransomSize: (size: number) => void;
    setTransomHeightInches: (inches: number) => void;
    setTransomSpan: (span: 'door-only' | 'full-unit') => void;
    setTransomGlass: (glass: 'base' | 'loe366' | 'loei89' | 'triple') => void;
    toggleTransomPrivacy: () => void;
    toggleTransomSplit: () => void;
    setTransomShape: (shape: string) => void;
    setTransomLegHeight: (height: number) => void;
    setTransomLegMode: (mode: 'percent' | 'inches') => void;
    setTransomLegInches: (inches: number) => void;
    setTransomFinish: (finish: 'frameAndStop' | 'nailingFin' | 'drywallReturn' | 'brickmoldExt' | 'vinylCasing') => void;

    setSelectedGlazing: (glazing: string | null) => void;

    // Sidelites
    setSideliteQuantity: (quantity: 0 | 1 | 2) => void;
    setSidelitePosition: (pos: 'left' | 'right') => void;
    setSideliteSize: (size: number) => void;
    setSideliteWidthInches: (width: number) => void;
    setSideliteGlass: (glass: 'baseLowE' | 'loe366' | 'loei89' | 'triple' | 'tinted') => void;

    // Grills
    setGrillStyle: (style: 'none' | 'muntin' | 'georgian' | 'slimline' | 'sdl') => void;
    setGrillPattern: (cols: number, rows: number) => void;

    setDiscount: (value: number, type: 'percent' | 'dollar') => void;
    setSurcharge: (value: number, type: 'percent' | 'dollar') => void;

    setSeries: (series: DoorSeries) => void;
    setNotes: (notes: string) => void;
    setCustomerDetails: (details: Partial<QuoteState>) => void;
    resetConfig: () => void;
    resetConfigAndTabs: (initialData?: Partial<QuoteState>) => void;

    // Granular Resets
    resetColors: () => void;
    resetTransom: () => void;
    resetSidelites: () => void;
    resetGlazing: () => void;
    resetBrickmold: () => void;
    resetJambExtension: () => void;
    resetLocks: () => void;
    resetPackages: () => void;
    resetBlinds: () => void;
    resetGrills: () => void;
    resetScreens: () => void;

    // ── Option Tab Management ─────────────────────────────────────────
    optionTabs: OptionTab[];
    activeOptionTabId: string;

    addOptionTab: (defaultSeries?: DoorSeries) => boolean;
    duplicateOptionTab: (tabId: string) => boolean;
    insertOptionTab: (input: { name: string; notes?: string; config: Partial<QuoteConfig> }, atIndex?: number) => boolean;
    moveOptionTab: (tabId: string, toIndex: number) => void;
    removeOptionTab: (tabId: string) => void;
    switchOptionTab: (tabId: string) => void;
    renameOptionTab: (tabId: string, newName: string) => void;
    setOptionTabNotes: (tabId: string, notes: string) => void;
    reorderOptionTabs: (newTabs: OptionTab[]) => void;
    setTabDoorImage: (tabId: string, doorImage: string) => void;
    setTabPriceBreakdown: (tabId: string, priceBreakdown: PriceBreakdown) => void;
    saveCurrentTabConfig: () => void;
    getAllOptionTabs: () => OptionTab[];
    loadTabsFromDrafts: (tabs: OptionTab[]) => void;

    // ── Phase B: Dirty Tracking, Coalesced Undo, Global Options, AI Draft Apply ─
    isDirty: boolean;
    editVersion: number;
    lastSavedSnapshot: string;
    lastSavedFullState: HistorySnapshot;
    changeHistory: ChangeHistoryEntry[];

    hydrateSavedQuote: (tabs: OptionTab[], meta: Partial<QuoteMetadata>, updatedAt?: string | null, version?: number | null) => void;
    markSaved: (
        updatedAt?: string | null,
        savedEditVersion?: number,
        opts?: {
            savedSnapshot?: HistorySnapshot;
            serverOptions?: Array<{ tabId?: string; id?: string; priceBreakdown?: PriceBreakdown }>;
            quoteVersion?: number | null;
        }
    ) => void;
    getHistorySnapshot: () => HistorySnapshot;
    revertToHistoryStep: (entryId: string) => void;
    discardUnsavedChanges: () => void;
    applyGlobalOptions: (targetTabIds: string[], patch: GlobalOptionsPatch) => GlobalOptionsResult;
    applyAiDraftProposal: (options: AiDraftOptionInput[], meta?: AiDraftMetaInput) => void;
    restoreCrashBuffer: (tabs: OptionTab[], meta: QuoteMetadata) => void;

    sessionId: string;
    setSessionId: (id: string) => void;
    quoteUpdatedAt: string | null;
    setQuoteUpdatedAt: (ts: string | null) => void;
    quoteVersion: number | null;
    setQuoteVersion: (v: number | null) => void;
}

const initialUIState = {
    activeTab: 'config' as const,
    configSubTab: 'door' as const,
    frameSubTab: 'ext' as const,
    accessoriesSubTab: 'general' as const,
};

// N6: Single-sourced from shared createDefaultQuoteConfig('Capri') so defaults never drift
const initialConfig: QuoteConfig = {
    ...createDefaultQuoteConfig('Capri'),
    notes: '',
    quoteName: '',
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    customerCity: '',
    customerProvince: '',
    customerPostalCode: '',
};

const firstTabId = generateTabId();
const initialOptionTabs: OptionTab[] = [
    {
        id: firstTabId,
        name: 'Option 1',
        notes: '',
        config: { ...initialConfig },
    },
];

const initialMeta = extractQuoteMetadata(initialConfig);
const initialCanonical = serializeCanonicalSnapshot(initialMeta, initialOptionTabs);
const initialSavedFull: HistorySnapshot = {
    meta: initialMeta,
    activeOptionTabId: firstTabId,
    optionTabs: initialOptionTabs.map((t) => ({ id: t.id, name: t.name, notes: t.notes || '', config: { ...t.config } })),
};

export const useQuoteStore = create<QuoteState>((set, get) => {
    /**
     * Applies an editable state mutation with canonical dirty calculation and 800ms same-field coalesced undo history.
     */
    const commitEdit = (
        label: string,
        fieldKey: string,
        updater: (state: QuoteState) => Partial<QuoteState> | null
    ) => {
        set((state) => {
            const beforeSnap = buildHistorySnapshot(state);
            const beforeCanonical = serializeCanonicalSnapshot(beforeSnap.meta, beforeSnap.optionTabs);

            const patch = updater(state);
            if (!patch) return state;

            const mergedState = { ...state, ...patch } as QuoteState;
            const nextMeta = extractQuoteMetadata(mergedState);
            const nextActiveCfg = extractConfigFromState(mergedState);
            const nextActiveTabId = mergedState.activeOptionTabId;

            const syncedTabs: OptionTab[] = mergedState.optionTabs.map((tab) =>
                tab.id === nextActiveTabId
                    ? { ...tab, config: nextActiveCfg }
                    : { ...tab, config: { ...tab.config, ...nextMeta } }
            );

            const nextCanonical = serializeCanonicalSnapshot(nextMeta, syncedTabs);
            if (nextCanonical === beforeCanonical) {
                return { ...patch, optionTabs: syncedTabs };
            }

            const now = Date.now();
            const prevHistory = state.changeHistory;
            const lastEntry = prevHistory[prevHistory.length - 1];
            let nextHistory: ChangeHistoryEntry[];

            if (lastEntry && lastEntry.fieldKey === fieldKey && now - lastEntry.timestamp <= COALESCE_WINDOW_MS) {
                // Coalesce rapid consecutive edits on the same field — preserve original `before` snapshot
                nextHistory = [
                    ...prevHistory.slice(0, -1),
                    {
                        ...lastEntry,
                        label,
                        timestamp: now,
                    },
                ];
            } else {
                const entry: ChangeHistoryEntry = {
                    id: `hist-${now}-${Math.random().toString(36).slice(2, 6)}`,
                    label,
                    fieldKey,
                    timestamp: now,
                    before: beforeSnap,
                };
                nextHistory = [...prevHistory, entry].slice(-MAX_HISTORY_ENTRIES);
            }

            return {
                ...patch,
                optionTabs: syncedTabs,
                isDirty: nextCanonical !== state.lastSavedSnapshot,
                editVersion: state.editVersion + 1,
                changeHistory: nextHistory,
            };
        });
    };

    return {
        ...initialUIState,
        ...initialConfig,

        // ── Option Tab State ──────────────────────────────────────────────
        optionTabs: initialOptionTabs,
        activeOptionTabId: firstTabId,
        sessionId: crypto.randomUUID(),
        quoteUpdatedAt: null,
        quoteVersion: null,

        // ── Phase B Dirty & Undo State ────────────────────────────────────
        isDirty: false,
        editVersion: 0,
        lastSavedSnapshot: initialCanonical,
        lastSavedFullState: initialSavedFull,
        changeHistory: [],

        // ── Hydration & Save Lifecycle ────────────────────────────────────
        hydrateSavedQuote: (tabs, meta, updatedAt, version) => set((state) => {
            const safeTabs: OptionTab[] = tabs.length > 0 ? tabs : initialOptionTabs;
            const mergedMeta: QuoteMetadata = {
                quoteName: meta.quoteName ?? '',
                customerName: meta.customerName ?? '',
                customerEmail: meta.customerEmail ?? '',
                customerPhone: meta.customerPhone ?? '',
                customerAddress: meta.customerAddress ?? '',
                customerCity: meta.customerCity ?? '',
                customerProvince: meta.customerProvince ?? '',
                customerPostalCode: meta.customerPostalCode ?? '',
                notes: meta.notes ?? '',
            };
            const hydratedTabs: OptionTab[] = safeTabs.map((t) => ({
                ...t,
                notes: t.notes || '',
                config: { ...t.config, sideliteWidthInches: t.config.sideliteWidthInches, ...mergedMeta },
            }));
            const firstTab = hydratedTabs[0];
            const canonical = serializeCanonicalSnapshot(mergedMeta, hydratedTabs);
            const fullSnap: HistorySnapshot = {
                meta: mergedMeta,
                activeOptionTabId: firstTab.id,
                optionTabs: hydratedTabs.map((t) => ({
                    id: t.id,
                    name: t.name,
                    notes: t.notes || '',
                    config: extractConfigFromState(t.config),
                })),
            };
            return {
                ...state,
                ...firstTab.config,
                ...mergedMeta,
                optionTabs: hydratedTabs,
                activeOptionTabId: firstTab.id,
                quoteUpdatedAt: updatedAt ?? null,
                quoteVersion: version ?? null,
                isDirty: false,
                editVersion: 0,
                lastSavedSnapshot: canonical,
                lastSavedFullState: fullSnap,
                changeHistory: [],
            };
        }),

        getHistorySnapshot: () => buildHistorySnapshot(get()),

        markSaved: (updatedAt, savedEditVersion, opts) => set((state) => {
            const versionPatch = opts?.quoteVersion !== undefined ? { quoteVersion: opts.quoteVersion } : {};
            const updatedAtPatch = updatedAt !== undefined ? { quoteUpdatedAt: updatedAt } : {};

            // Build lookup of authoritative server-computed priceBreakdowns (if provided)
            const breakdownByTabId = new Map<string, PriceBreakdown>();
            if (Array.isArray(opts?.serverOptions)) {
                for (const sOpt of opts.serverOptions) {
                    const key = sOpt.tabId || sOpt.id;
                    if (key && sOpt.priceBreakdown) {
                        breakdownByTabId.set(String(key), sOpt.priceBreakdown);
                    }
                }
            }

            // Always record the latest server updatedAt/version so subsequent saves never send a stale token.
            // If edits occurred while the PUT was in flight, advance lastSavedSnapshot to the committed S1 snapshot
            // (so reverting S2 -> S1 clears isDirty immediately) and preserve remaining dirty edits & changeHistory.
            if (savedEditVersion !== undefined && savedEditVersion !== state.editVersion) {
                const currentSnap = buildHistorySnapshot(state);
                const currentCanonical = serializeCanonicalSnapshot(currentSnap.meta, currentSnap.optionTabs);
                const nextSavedSnap = opts?.savedSnapshot ?? state.lastSavedFullState;
                const nextSavedCanonical = opts?.savedSnapshot
                    ? serializeCanonicalSnapshot(opts.savedSnapshot.meta, opts.savedSnapshot.optionTabs)
                    : state.lastSavedSnapshot;
                return {
                    isDirty: currentCanonical !== nextSavedCanonical,
                    lastSavedSnapshot: nextSavedCanonical,
                    lastSavedFullState: nextSavedSnap,
                    ...updatedAtPatch,
                    ...versionPatch,
                };
            }
            const snap = buildHistorySnapshot(state);
            const canonical = serializeCanonicalSnapshot(snap.meta, snap.optionTabs);
            const syncedTabs: OptionTab[] = state.optionTabs.map((tab) => {
                const base =
                    tab.id === state.activeOptionTabId
                        ? { ...tab, config: extractConfigFromState(state) }
                        : { ...tab, config: { ...tab.config, ...snap.meta } };
                const serverPb = breakdownByTabId.get(tab.id);
                return serverPb ? { ...base, priceBreakdown: serverPb } : base;
            });
            return {
                optionTabs: syncedTabs,
                isDirty: false,
                lastSavedSnapshot: canonical,
                lastSavedFullState: snap,
                changeHistory: [],
                ...updatedAtPatch,
                ...versionPatch,
            };
        }),

        revertToHistoryStep: (entryId) => set((state) => {
            const idx = state.changeHistory.findIndex((e) => e.id === entryId);
            if (idx === -1) return state;
            const targetBefore = state.changeHistory[idx].before;
            const restoredTabs: OptionTab[] = targetBefore.optionTabs.map((t) => ({
                id: t.id,
                name: t.name,
                notes: t.notes || '',
                config: { ...t.config, ...targetBefore.meta },
            }));
            const activeTab =
                restoredTabs.find((t) => t.id === targetBefore.activeOptionTabId) || restoredTabs[0];
            const canonical = serializeCanonicalSnapshot(targetBefore.meta, restoredTabs);
            return {
                ...activeTab.config,
                sideliteWidthInches: activeTab.config.sideliteWidthInches,
                ...targetBefore.meta,
                optionTabs: restoredTabs,
                activeOptionTabId: activeTab.id,
                changeHistory: state.changeHistory.slice(0, idx),
                editVersion: state.editVersion + 1,
                isDirty: canonical !== state.lastSavedSnapshot,
            };
        }),

        discardUnsavedChanges: () => set((state) => {
            const saved = state.lastSavedFullState;
            const restoredTabs: OptionTab[] = saved.optionTabs.map((t) => ({
                id: t.id,
                name: t.name,
                notes: t.notes || '',
                config: { ...t.config, ...saved.meta },
            }));
            const activeTab = restoredTabs.find((t) => t.id === saved.activeOptionTabId) || restoredTabs[0];
            return {
                ...activeTab.config,
                sideliteWidthInches: activeTab.config.sideliteWidthInches,
                ...saved.meta,
                optionTabs: restoredTabs,
                activeOptionTabId: activeTab.id,
                changeHistory: [],
                editVersion: state.editVersion + 1,
                isDirty: false,
            };
        }),

        applyGlobalOptions: (targetTabIds, patch) => {
            const state = get();
            const targetSet = new Set(targetTabIds);
            const skipped: GlobalOptionsSkipItem[] = [];
            let appliedCount = 0;

            const currentMeta = extractQuoteMetadata(state);
            const currentTabs = state.getAllOptionTabs();

            const nextTabs: OptionTab[] = currentTabs.map((tab) => {
                if (!targetSet.has(tab.id)) return tab;

                const series = tab.config.activeSeries;
                const nextCfg: QuoteConfig = { ...tab.config };
                let tabModified = false;

                const setIfProvided = <K extends keyof QuoteConfig>(key: K, val: QuoteConfig[K] | undefined) => {
                    if (val !== undefined) {
                        nextCfg[key] = val;
                        tabModified = true;
                    }
                };

                setIfProvided('projectType', patch.projectType);
                setIfProvided('installationType', patch.installationType);
                setIfProvided('exteriorColor', patch.exteriorColor);
                setIfProvided('interiorColor', patch.interiorColor);
                setIfProvided('tuttonero', patch.tuttonero);
                setIfProvided('miniBlinds', patch.miniBlinds);
                setIfProvided('grillStyle', patch.grillStyle);
                setIfProvided('grillCols', patch.grillCols);
                setIfProvided('grillRows', patch.grillRows);
                setIfProvided('hasRetractableScreen', patch.hasRetractableScreen);
                setIfProvided('discountRetractableScreen', patch.discountRetractableScreen);
                setIfProvided('includeNewConstructionInstall', patch.includeNewConstructionInstall);
                if (patch.installMargin !== undefined) {
                    nextCfg.installMargin = Math.min(0.85, Math.max(0.05, patch.installMargin));
                    tabModified = true;
                }
                setIfProvided('isLongDistanceInstall', patch.isLongDistanceInstall);
                if (patch.longDistanceRatePerSqft !== undefined) {
                    nextCfg.longDistanceRatePerSqft = Math.min(500, Math.max(1, patch.longDistanceRatePerSqft));
                    tabModified = true;
                }

                // Series-validated options
                if (patch.davinci !== undefined) {
                    if (series === 'Amalfi' && patch.davinci) {
                        skipped.push({ tabName: tab.name, field: 'DaVinci Package', reason: 'Capri-only option' });
                    } else {
                        nextCfg.davinci = patch.davinci;
                        tabModified = true;
                    }
                }

                if (patch.selectedGlazing !== undefined) {
                    if (isGlazingCompatible(series, patch.selectedGlazing)) {
                        nextCfg.selectedGlazing = patch.selectedGlazing;
                        tabModified = true;
                    } else {
                        skipped.push({
                            tabName: tab.name,
                            field: 'Glazing',
                            reason: `"${patch.selectedGlazing}" is not available on ${series}`,
                        });
                    }
                }

                if (patch.selectedLock !== undefined) {
                    if (isLockCompatible(series, patch.selectedLock)) {
                        nextCfg.selectedLock = patch.selectedLock;
                        tabModified = true;
                    } else {
                        skipped.push({
                            tabName: tab.name,
                            field: 'Lockset',
                            reason: `"${patch.selectedLock}" is not available on ${series}`,
                        });
                    }
                }

                if (patch.brickmold !== undefined) {
                    if (isBrickmoldCompatible(series, patch.brickmold)) {
                        nextCfg.brickmold = patch.brickmold;
                        tabModified = true;
                    } else {
                        skipped.push({
                            tabName: tab.name,
                            field: 'Brickmold',
                            reason: `Unsupported brickmold on ${series}`,
                        });
                    }
                }

                if (patch.jambExtension !== undefined) {
                    if (isJambCompatible(series, patch.jambExtension)) {
                        nextCfg.jambExtension = patch.jambExtension;
                        tabModified = true;
                    } else {
                        skipped.push({
                            tabName: tab.name,
                            field: 'Jamb Extension',
                            reason: `Jamb key "${patch.jambExtension}" is incompatible with ${series}`,
                        });
                    }
                }

                if (tabModified) appliedCount++;
                return { ...tab, config: { ...nextCfg, ...currentMeta } };
            });

            if (appliedCount > 0) {
                const activeNext = nextTabs.find((t) => t.id === state.activeOptionTabId) || nextTabs[0];
                commitEdit(
                    `Global Options applied to ${appliedCount} line item${appliedCount === 1 ? '' : 's'}`,
                    `global-options-${Date.now()}`,
                    () => ({
                        ...activeNext.config,
                        ...currentMeta,
                        optionTabs: nextTabs,
                    })
                );
            }

            return { appliedCount, skipped };
        },

        applyAiDraftProposal: (options, meta) => {
            if (!Array.isArray(options) || options.length === 0) return;
            commitEdit(
                `Applied AI proposal (${options.length} line item${options.length === 1 ? '' : 's'})`,
                `ai-draft-${Date.now()}`,
                (state) => {
                    const existingMeta = extractQuoteMetadata(state);
                    const mergedMeta: QuoteMetadata = {
                        quoteName: meta?.quoteName?.trim() || existingMeta.quoteName,
                        customerName: meta?.customerName?.trim() || existingMeta.customerName,
                        customerEmail: meta?.email?.trim() || existingMeta.customerEmail,
                        customerPhone: meta?.phone?.trim() || existingMeta.customerPhone,
                        customerAddress: meta?.address?.trim() || existingMeta.customerAddress,
                        customerCity: meta?.city?.trim() || existingMeta.customerCity,
                        customerProvince: meta?.province?.trim() || existingMeta.customerProvince,
                        customerPostalCode: meta?.postalCode?.trim() || existingMeta.customerPostalCode,
                        notes: meta?.notes?.trim() || existingMeta.notes,
                    };

                    const existingById = new Map(state.optionTabs.map((t) => [t.id, t]));
                    const existingByName = new Map(state.optionTabs.map((t) => [t.name.toLowerCase(), t]));

                    const nextTabs: OptionTab[] = options.map((opt, idx) => {
                        const matchedId =
                            (opt.tabId && existingById.has(opt.tabId) ? opt.tabId : undefined) ||
                            existingByName.get((opt.tabName || '').toLowerCase())?.id ||
                            opt.tabId ||
                            generateTabId();
                        return {
                            id: matchedId,
                            name: opt.tabName || `Option ${idx + 1}`,
                            notes: opt.optionNotes || '',
                            config: { ...opt.config, sideliteWidthInches: opt.config.sideliteWidthInches, ...mergedMeta },
                        };
                    });

                    const preservedActive =
                        nextTabs.find((t) => t.id === state.activeOptionTabId) || nextTabs[0];

                    return {
                        ...preservedActive.config,
                        ...mergedMeta,
                        optionTabs: nextTabs,
                        activeOptionTabId: preservedActive.id,
                    };
                }
            );
        },

        // B14: Lossless crash-buffer restore — preserves exact tab IDs and intentionally cleared empty strings
        restoreCrashBuffer: (tabs, meta) => {
            if (!Array.isArray(tabs) || tabs.length === 0) return;
            commitEdit('Restored local unsaved edits', `crash-restore-${Date.now()}`, (state) => {
                const safeMeta: QuoteMetadata = {
                    quoteName: meta.quoteName ?? '',
                    customerName: meta.customerName ?? '',
                    customerEmail: meta.customerEmail ?? '',
                    customerPhone: meta.customerPhone ?? '',
                    customerAddress: meta.customerAddress ?? '',
                    customerCity: meta.customerCity ?? '',
                    customerProvince: meta.customerProvince ?? '',
                    customerPostalCode: meta.customerPostalCode ?? '',
                    notes: meta.notes ?? '',
                };
                const nextTabs: OptionTab[] = tabs.slice(0, MAX_QUOTE_OPTIONS).map((t, idx) => ({
                    id: t.id || generateTabId(),
                    name: t.name || `Line Item ${idx + 1}`,
                    notes: t.notes ?? '',
                    config: { ...initialConfig, ...t.config, ...safeMeta },
                    priceBreakdown: t.priceBreakdown,
                }));
                const active = nextTabs.find((t) => t.id === state.activeOptionTabId) || nextTabs[0];
                return {
                    ...active.config,
                    sideliteWidthInches: active.config.sideliteWidthInches,
                    ...safeMeta,
                    optionTabs: nextTabs,
                    activeOptionTabId: active.id,
                };
            });
        },

        // ── Option Tab Actions ────────────────────────────────────────────
        addOptionTab: (defaultSeries?: DoorSeries) => {
            if (get().optionTabs.length >= MAX_QUOTE_OPTIONS) {
                toast.error(`Maximum of ${MAX_QUOTE_OPTIONS} line items per quote reached.`);
                return false;
            }
            commitEdit('Added line item', `tab-add-${Date.now()}`, (state) => {
                if (state.optionTabs.length >= MAX_QUOTE_OPTIONS) return null;
                const meta = extractQuoteMetadata(state);
                const updatedTabs = state.optionTabs.map((tab) =>
                    tab.id === state.activeOptionTabId
                        ? { ...tab, config: extractConfigFromState(state) }
                        : tab
                );
                const newTabId = generateTabId();
                const newTabName = `Line Item ${updatedTabs.length + 1}`;
                const seriesToUse = defaultSeries || state.activeSeries || 'Capri';
                const newTabConfig: QuoteConfig = { ...initialConfig, ...meta, activeSeries: seriesToUse };
                const newTab: OptionTab = {
                    id: newTabId,
                    name: newTabName,
                    notes: '',
                    config: newTabConfig,
                };
                return {
                    optionTabs: [...updatedTabs, newTab],
                    activeOptionTabId: newTabId,
                    ...newTabConfig,
                    sideliteWidthInches: newTabConfig.sideliteWidthInches,
                };
            });
            return true;
        },

        duplicateOptionTab: (tabId: string) => {
            if (get().optionTabs.length >= MAX_QUOTE_OPTIONS) {
                toast.error(`Maximum of ${MAX_QUOTE_OPTIONS} line items per quote reached.`);
                return false;
            }
            let duplicated = false;
            commitEdit('Duplicated line item', `tab-dup-${Date.now()}`, (state) => {
                if (state.optionTabs.length >= MAX_QUOTE_OPTIONS) return null;
                const meta = extractQuoteMetadata(state);
                const updatedTabs = state.optionTabs.map((tab) =>
                    tab.id === state.activeOptionTabId
                        ? { ...tab, config: extractConfigFromState(state) }
                        : tab
                );
                const sourceIdx = updatedTabs.findIndex((t) => t.id === tabId);
                if (sourceIdx === -1) return null;
                const source = updatedTabs[sourceIdx];
                const baseName = (source.name || `Line Item ${sourceIdx + 1}`).trim();
                const suffix = ' (Copy)';
                const nextName =
                    baseName.length + suffix.length <= 120
                        ? `${baseName}${suffix}`
                        : `${baseName.slice(0, 120 - suffix.length)}${suffix}`;
                const clonedConfig: QuoteConfig = {
                    ...initialConfig,
                    ...source.config,
                    ...meta,
                };
                const newTab: OptionTab = {
                    id: generateTabId(),
                    name: nextName,
                    notes: source.notes || '',
                    config: clonedConfig,
                };
                const nextTabs = [...updatedTabs];
                nextTabs.splice(sourceIdx + 1, 0, newTab);
                duplicated = true;
                return {
                    optionTabs: nextTabs,
                    activeOptionTabId: newTab.id,
                    ...clonedConfig,
                    sideliteWidthInches: clonedConfig.sideliteWidthInches,
                };
            });
            return duplicated;
        },

        insertOptionTab: (input: { name: string; notes?: string; config: Partial<QuoteConfig> }, atIndex?: number) => {
            if (get().optionTabs.length >= MAX_QUOTE_OPTIONS) {
                toast.error(`Maximum of ${MAX_QUOTE_OPTIONS} line items per quote reached.`);
                return false;
            }
            let inserted = false;
            commitEdit('Pasted line item', `tab-insert-${Date.now()}`, (state) => {
                if (state.optionTabs.length >= MAX_QUOTE_OPTIONS) return null;
                const meta = extractQuoteMetadata(state);
                const updatedTabs = state.optionTabs.map((tab) =>
                    tab.id === state.activeOptionTabId
                        ? { ...tab, config: extractConfigFromState(state) }
                        : tab
                );
                const nextConfig: QuoteConfig = {
                    ...initialConfig,
                    ...input.config,
                    ...meta,
                };
                const newTab: OptionTab = {
                    id: generateTabId(),
                    name: (input.name || `Line Item ${updatedTabs.length + 1}`).trim().slice(0, 120),
                    notes: input.notes || '',
                    config: nextConfig,
                };
                const nextTabs = [...updatedTabs];
                const idx =
                    atIndex === undefined
                        ? nextTabs.length
                        : Math.max(0, Math.min(nextTabs.length, Math.trunc(atIndex)));
                nextTabs.splice(idx, 0, newTab);
                inserted = true;
                return {
                    optionTabs: nextTabs,
                    activeOptionTabId: newTab.id,
                    ...nextConfig,
                    sideliteWidthInches: nextConfig.sideliteWidthInches,
                };
            });
            return inserted;
        },

        moveOptionTab: (tabId: string, toIndex: number) =>
            commitEdit('Reordered line items', `tab-move-${Date.now()}`, (state) => {
                const fromIndex = state.optionTabs.findIndex((t) => t.id === tabId);
                if (fromIndex === -1) return null;
                const clamped = Math.max(0, Math.min(state.optionTabs.length - 1, Math.trunc(toIndex)));
                if (fromIndex === clamped) return null;
                const nextTabs = [...state.optionTabs];
                const [moved] = nextTabs.splice(fromIndex, 1);
                nextTabs.splice(clamped, 0, moved);
                return { optionTabs: nextTabs };
            }),

        removeOptionTab: (tabId: string) =>
            commitEdit('Removed line item', `tab-remove-${Date.now()}`, (state) => {
                if (state.optionTabs.length <= 1) return null;
                const tabIndex = state.optionTabs.findIndex((t) => t.id === tabId);
                if (tabIndex === -1) return null;

                const remainingTabs = state.optionTabs.filter((t) => t.id !== tabId);
                if (state.activeOptionTabId === tabId) {
                    const newActiveIndex = Math.min(tabIndex, remainingTabs.length - 1);
                    const newActiveTab = remainingTabs[newActiveIndex];
                    return {
                        optionTabs: remainingTabs,
                        activeOptionTabId: newActiveTab.id,
                        ...newActiveTab.config,
                        sideliteWidthInches: newActiveTab.config.sideliteWidthInches,
                        ...extractQuoteMetadata(state),
                    };
                }
                return { optionTabs: remainingTabs };
            }),

        // UI navigation — NEVER dirties quote
        switchOptionTab: (tabId: string) => set((state) => {
            if (tabId === state.activeOptionTabId) return state;
            const targetTab = state.optionTabs.find((t) => t.id === tabId);
            if (!targetTab) return state;

            const sharedMeta = extractQuoteMetadata(state);
            const updatedTabs = state.optionTabs.map((tab) =>
                tab.id === state.activeOptionTabId
                    ? { ...tab, config: extractConfigFromState(state) }
                    : tab
            );
            return {
                optionTabs: updatedTabs,
                activeOptionTabId: tabId,
                ...targetTab.config,
                sideliteWidthInches: targetTab.config.sideliteWidthInches,
                ...sharedMeta,
            };
        }),

        renameOptionTab: (tabId: string, newName: string) =>
            commitEdit(`Renamed option to "${newName}"`, `rename-tab-${tabId}`, (state) => ({
                optionTabs: state.optionTabs.map((tab) =>
                    tab.id === tabId ? { ...tab, name: newName } : tab
                ),
            })),

        setOptionTabNotes: (tabId: string, notes: string) =>
            commitEdit('Updated option notes', `notes-tab-${tabId}`, (state) => ({
                optionTabs: state.optionTabs.map((tab) =>
                    tab.id === tabId ? { ...tab, notes } : tab
                ),
            })),

        reorderOptionTabs: (newTabs: OptionTab[]) =>
            commitEdit('Reordered line items', `reorder-tabs-${Date.now()}`, () => ({
                optionTabs: newTabs,
            })),

        // Derived/cache setters — NEVER dirty quote
        setTabDoorImage: (tabId: string, doorImage: string) => set((state) => ({
            optionTabs: state.optionTabs.map((tab) =>
                tab.id === tabId ? { ...tab, doorImage } : tab
            ),
        })),

        setTabPriceBreakdown: (tabId: string, priceBreakdown: PriceBreakdown) => set((state) => ({
            optionTabs: state.optionTabs.map((tab) =>
                tab.id === tabId ? { ...tab, priceBreakdown } : tab
            ),
        })),

        saveCurrentTabConfig: () => set((state) => ({
            optionTabs: state.optionTabs.map((tab) =>
                tab.id === state.activeOptionTabId
                    ? { ...tab, config: extractConfigFromState(state) }
                    : tab
            ),
        })),

        getAllOptionTabs: () => {
            const state = get();
            return state.optionTabs.map((tab) =>
                tab.id === state.activeOptionTabId
                    ? { ...tab, config: extractConfigFromState(state) }
                    : tab
            );
        },

        loadTabsFromDrafts: (tabs: OptionTab[]) => set(() => {
            if (tabs.length === 0) return {};
            const firstTab = tabs[0];
            return {
                optionTabs: tabs,
                activeOptionTabId: firstTab.id,
                ...firstTab.config,
                sideliteWidthInches: firstTab.config.sideliteWidthInches,
            };
        }),

        // UI navigation — NEVER dirties quote
        setTab: (main, config, frame, accessories) => set((state) => ({
            activeTab: main || state.activeTab,
            configSubTab: config || state.configSubTab,
            frameSubTab: frame || state.frameSubTab,
            accessoriesSubTab: accessories || state.accessoriesSubTab,
        })),

        // ── Editable Door Config Setters ──────────────────────────────────
        setFrameDepth: (depth: number) =>
            commitEdit(`Frame depth → ${depth === 7.875 ? '7 7/8"' : '5 7/8"'}`, 'frameDepth', (state) => {
                if (!state.isCustom) {
                    const list =
                        state.activeSeries === 'Amalfi'
                            ? depth === 7.875
                                ? amalfiStandardSizes7_875
                                : amalfiStandardSizes5_875
                            : depth === 7.875
                                ? capriStandardSizes7_875
                                : standardSizes;
                    const size = list[state.panels]?.find((s) => s.w === state.standardW && s.h === state.standardH);
                    if (size) return { frameDepth: depth, standardPrice: size.price };
                }
                return { frameDepth: depth };
            }),

        setNotes: (notes: string) => commitEdit('Updated project notes', 'notes', () => ({ notes })),
        setDoorQuantity: (qty) => commitEdit(`Door quantity → ${Math.max(1, qty)}`, 'doorQuantity', () => ({ doorQuantity: Math.max(1, qty) })),
        setSelectedLock: (lock) => commitEdit(`Lockset → ${lock || 'Standard'}`, 'selectedLock', () => ({ selectedLock: lock })),
        setProjectType: (type) => commitEdit(`Project type → ${type === 'new' ? 'New Construction' : 'Renovation'}`, 'projectType', () => ({ projectType: type, configSubTab: 'door' })),
        setInstallationType: (type) => commitEdit(`Installation type → ${type}`, 'installationType', () => ({ installationType: type })),
        setPanels: (panels) =>
            commitEdit(`Panels → ${panels}-Panel`, 'panels', (state) => {
                let w = 59.5, h = 79.25, price = 1400;
                if (state.activeSeries === 'Amalfi') {
                    const list = state.frameDepth === 7.875 ? amalfiStandardSizes7_875 : amalfiStandardSizes5_875;
                    w = list[panels]?.[0]?.w || 59.5;
                    h = list[panels]?.[0]?.h || 79.25;
                    price = list[panels]?.[0]?.price || 3435;
                } else {
                    const list = state.frameDepth === 7.875 ? capriStandardSizes7_875 : standardSizes;
                    w = list[panels]?.[0]?.w || 59.5;
                    h = list[panels]?.[0]?.h || 79.25;
                    price = list[panels]?.[0]?.price || 1400;
                }
                return {
                    panels,
                    standardW: w,
                    standardH: h,
                    standardPrice: price,
                    ...clampSideliteWidthForChange(state, state.activeSeries, state.isCustom, h, state.customH),
                };
            }),
        setOperation: (op) => commitEdit(`Operation → ${op}`, 'operation', () => ({ operation: op })),
        setIsCustom: (isCustom) =>
            commitEdit(`Size mode → ${isCustom ? 'Custom' : 'Standard'}`, 'isCustom', (state) => ({
                isCustom,
                ...clampSideliteWidthForChange(state, state.activeSeries, isCustom, state.standardH, state.customH),
            })),
        setStandardSize: (w, h, price) =>
            commitEdit(`Standard size → ${w}" × ${h}"`, 'standardSize', (state) => ({
                standardW: w,
                standardH: h,
                standardPrice: price,
                ...clampSideliteWidthForChange(state, state.activeSeries, state.isCustom, h, state.customH),
            })),
        setCustomSize: (w, h) =>
            commitEdit(`Custom size → ${w}" × ${h}"`, 'customSize', (state) => ({
                customW: w,
                customH: h,
                ...clampSideliteWidthForChange(state, state.activeSeries, state.isCustom, state.standardH, h),
            })),
        setExteriorColor: (color) => commitEdit(`Exterior color → ${color}`, 'exteriorColor', () => ({ exteriorColor: color })),
        setInteriorColor: (color) => commitEdit(`Interior color → ${color}`, 'interiorColor', () => ({ interiorColor: color })),
        setMiniBlinds: (type) => commitEdit(`Mini blinds → ${type}`, 'miniBlinds', () => ({ miniBlinds: type })),
        setRetractableScreen: (val) => commitEdit(`Retractable screen → ${val ? 'On' : 'Off'}`, 'hasRetractableScreen', () => ({ hasRetractableScreen: val })),
        setRetractableScreenSize: (w, h) => commitEdit('Updated screen dimensions', 'retractableScreenSize', () => ({ retractableScreenW: w, retractableScreenH: h })),
        setDiscountRetractableScreen: (val) => commitEdit(`Discount retractable screen → ${val ? 'Yes' : 'No'}`, 'discountRetractableScreen', () => ({ discountRetractableScreen: val })),
        setIncludeNewConstructionInstall: (val) => commitEdit(`New Construction install → ${val ? 'Included' : 'Excluded'}`, 'includeNewConstructionInstall', () => ({ includeNewConstructionInstall: val })),
        setInstallMargin: (margin) => commitEdit(`Install margin → ${Math.round(Math.min(0.85, Math.max(0.05, margin)) * 100)}%`, 'installMargin', () => ({ installMargin: Math.min(0.85, Math.max(0.05, margin)) })),
        setLongDistanceInstall: (val) => commitEdit(`Long-Distance install → ${val ? 'On' : 'Off'}`, 'isLongDistanceInstall', () => ({ isLongDistanceInstall: val })),
        setLongDistanceRatePerSqft: (rate) => commitEdit(`Long-Distance rate → $${Math.min(500, Math.max(1, rate))}/sq ft`, 'longDistanceRatePerSqft', () => ({ longDistanceRatePerSqft: Math.min(500, Math.max(1, rate)) })),

        toggleOption: (key) => commitEdit(`Toggled ${key}`, `toggle-${key}`, (state) => ({ [key]: !state[key] })),

        setBrickmold: (type) => commitEdit(`Brickmold → ${type}`, 'brickmold', () => ({ brickmold: type })),
        setJambExtension: (val) => commitEdit(`Jamb extension → ${val}`, 'jambExtension', () => ({ jambExtension: val })),

        setTransomSize: (size) => commitEdit(`Shaped transom → ${size} sq ft`, 'transomSize', () => ({ transomSize: size })),
        setTransomHeightInches: (inches) => commitEdit(`Transom height → ${Math.max(0, Math.min(48, inches))}"`, 'transomHeightInches', () => ({ transomHeightInches: Math.max(0, Math.min(48, inches)) })),
        setTransomSpan: (span) => commitEdit(`Transom span → ${span === 'full-unit' ? 'Full Unit' : 'Door Only'}`, 'transomSpan', () => ({ transomSpan: span })),
        setTransomGlass: (glass) => commitEdit(`Transom glass → ${glass}`, 'transomGlass', () => ({ transomGlass: glass })),
        toggleTransomPrivacy: () => commitEdit('Toggled transom privacy', 'transomPrivacy', (state) => ({ transomPrivacy: !state.transomPrivacy })),
        toggleTransomSplit: () => commitEdit('Toggled transom split', 'transomSplit', (state) => ({ transomSplit: !state.transomSplit })),
        setTransomShape: (shape) => commitEdit(`Transom shape → ${shape}`, 'transomShape', () => ({ transomShape: shape })),
        setTransomLegHeight: (height) => commitEdit(`Transom leg height → ${height}%`, 'transomLegHeight', () => ({ transomLegHeight: height })),
        setTransomLegMode: (mode) => commitEdit(`Transom leg mode → ${mode}`, 'transomLegMode', () => ({ transomLegMode: mode })),
        setTransomLegInches: (inches) => commitEdit(`Transom leg → ${inches}"`, 'transomLegInches', () => ({ transomLegInches: inches })),
        setTransomFinish: (finish) => commitEdit(`Transom finish → ${finish}`, 'transomFinish', () => ({ transomFinish: finish })),

        setSelectedGlazing: (glazing) => commitEdit(`Glazing → ${glazing || 'Standard'}`, 'selectedGlazing', () => ({ selectedGlazing: glazing })),

        setSideliteQuantity: (quantity) =>
            commitEdit(`Sidelites → ${quantity}`, 'sideliteQuantity', (state) => {
                if (quantity > 0 && state.sideliteQuantity === 0 && state.sideliteWidthInches === undefined) {
                    const activeH = state.isCustom ? state.customH : state.standardH;
                    const width = promoteLegacySideliteSqftToInches(state.sideliteSize, state.activeSeries, activeH);
                    const bounds = getSideliteWidthBounds(state.activeSeries, activeH);
                    const billedSqft = Math.min(bounds.maxSqft, Math.max(bounds.minSqft, Math.ceil((width * activeH) / 144 - 1e-9)));
                    return { sideliteQuantity: quantity, sideliteWidthInches: width, sideliteSize: billedSqft };
                }
                return { sideliteQuantity: quantity };
            }),
        setSidelitePosition: (pos) => commitEdit(`Sidelite position → ${pos}`, 'sidelitePosition', () => ({ sidelitePosition: pos })),
        setSideliteSize: (size) => commitEdit(`Sidelite size → ${size} sq ft`, 'sideliteSize', () => ({ sideliteSize: size })),
        setSideliteWidthInches: (width) =>
            commitEdit(`Sidelite width → ${Math.round(width)}"`, 'sideliteWidthInches', (state) => {
                const activeH = state.isCustom ? state.customH : state.standardH;
                const bounds = getSideliteWidthBounds(state.activeSeries, activeH);
                const clamped = Math.min(bounds.maxW, Math.max(bounds.minW, Math.round(Number(width) || bounds.minW)));
                const billedSqft = Math.min(bounds.maxSqft, Math.max(bounds.minSqft, Math.ceil((clamped * activeH) / 144 - 1e-9)));
                return { sideliteWidthInches: clamped, sideliteSize: billedSqft };
            }),
        setSideliteGlass: (glass) => commitEdit(`Sidelite glass → ${glass}`, 'sideliteGlass', () => ({ sideliteGlass: glass })),

        setGrillStyle: (style) => commitEdit(`Grills → ${style}`, 'grillStyle', () => ({ grillStyle: style })),
        setGrillPattern: (cols, rows) => commitEdit(`Grill grid → ${cols}×${rows}`, 'grillPattern', () => ({ grillCols: cols, grillRows: rows })),

        setDiscount: (value, type) => commitEdit(`Discount → ${type === 'percent' ? `${value}%` : `$${value}`}`, 'discount', () => ({ discountValue: value, discountType: type })),
        setSurcharge: (value, type) => commitEdit(`Surcharge → ${type === 'percent' ? `${value}%` : `$${value}`}`, 'surcharge', () => ({ surchargeValue: value, surchargeType: type })),

        setSeries: (series) =>
            commitEdit(`Series → ${series}`, 'activeSeries', (state) => {
                let w = 59.5, h = 79.25, price = 1400;
                const panels = state.panels;
                if (series === 'Amalfi') {
                    const list = state.frameDepth === 7.875 ? amalfiStandardSizes7_875 : amalfiStandardSizes5_875;
                    w = list[panels]?.[0]?.w || 59.5;
                    h = list[panels]?.[0]?.h || 79.25;
                    price = list[panels]?.[0]?.price || 3435;
                } else {
                    const list = state.frameDepth === 7.875 ? capriStandardSizes7_875 : standardSizes;
                    w = list[panels]?.[0]?.w || 59.5;
                    h = list[panels]?.[0]?.h || 79.25;
                    price = list[panels]?.[0]?.price || 1400;
                }
                return {
                    activeSeries: series,
                    standardW: w,
                    standardH: h,
                    standardPrice: price,
                    jambExtension: '0',
                    brickmold: '0',
                    selectedLock: null,
                    selectedGlazing: null,
                    grillStyle: 'none',
                    davinci: false,
                    tuttonero: false,
                    ...clampSideliteWidthForChange(state, series, state.isCustom, h, state.customH),
                };
            }),

        setCustomerDetails: (details) =>
            commitEdit('Updated customer details', 'customerDetails', (state) => {
                const nextState = { ...state, ...details };
                const sharedMeta = extractQuoteMetadata(nextState);
                return {
                    ...details,
                    optionTabs: state.optionTabs.map((tab) => ({
                        ...tab,
                        config: { ...tab.config, ...sharedMeta },
                    })),
                };
            }),

        resetConfig: () =>
            commitEdit('Reset active door configuration', `reset-config-${Date.now()}`, (state) => ({
                ...initialConfig,
                ...extractQuoteMetadata(state),
            })),

        resetConfigAndTabs: (initialData) => set(() => {
            const mergedInitial = { ...initialConfig, ...initialData };
            const newFirstTabId = crypto.randomUUID();
            const newTabs: OptionTab[] = [{
                id: newFirstTabId,
                name: 'Option 1',
                notes: '',
                config: mergedInitial,
            }];
            const meta = extractQuoteMetadata(mergedInitial);
            const canonical = serializeCanonicalSnapshot(meta, newTabs);
            return {
                ...mergedInitial,
                optionTabs: newTabs,
                activeOptionTabId: newFirstTabId,
                activeTab: 'config',
                isDirty: false,
                lastSavedSnapshot: canonical,
                lastSavedFullState: {
                    meta,
                    activeOptionTabId: newFirstTabId,
                    optionTabs: newTabs.map((t) => ({ id: t.id, name: t.name, notes: '', config: { ...t.config } })),
                },
                changeHistory: [],
                editVersion: 0,
                quoteUpdatedAt: null,
                quoteVersion: null,
            };
        }),

        setSessionId: (id: string) => set({ sessionId: id }),
        setQuoteUpdatedAt: (ts: string | null) => set({ quoteUpdatedAt: ts }),
        setQuoteVersion: (v: number | null) => set({ quoteVersion: v }),

        // Granular Resets
        resetColors: () => commitEdit('Reset colors', 'reset-colors', () => ({ exteriorColor: 'Standard White', interiorColor: 'Standard White' })),
        resetTransom: () => commitEdit('Reset transom', 'reset-transom', () => ({ transomSize: 0, transomHeightInches: 0, transomSpan: 'door-only' as const, transomGlass: 'base' as const, transomPrivacy: false, transomSplit: false, transomLegHeight: 50, transomLegMode: 'percent' as const, transomLegInches: 5, transomFinish: 'frameAndStop' as const })),
        resetSidelites: () => commitEdit('Reset sidelites', 'reset-sidelites', () => ({ sideliteQuantity: 0 as const, sidelitePosition: 'left' as const, sideliteSize: 8, sideliteWidthInches: undefined, sideliteGlass: 'baseLowE' as const })),
        resetGlazing: () => commitEdit('Reset glazing', 'reset-glazing', () => ({ selectedGlazing: null })),
        resetBrickmold: () => commitEdit('Reset brickmold', 'reset-brickmold', () => ({ brickmold: '0' })),
        resetJambExtension: () => commitEdit('Reset jamb extension', 'reset-jamb', () => ({ jambExtension: '0' })),
        resetLocks: () => commitEdit('Reset locks', 'reset-locks', () => ({ selectedLock: null, keylock: false, kicklock: false, topbolt: false })),
        resetPackages: () => commitEdit('Reset packages', 'reset-packages', () => ({ davinci: false, tuttonero: false })),
        resetBlinds: () => commitEdit('Reset mini blinds', 'reset-blinds', () => ({ miniBlinds: 'none' as const })),
        resetGrills: () => commitEdit('Reset grills', 'reset-grills', () => ({ grillStyle: 'none' as const, grillCols: 2, grillRows: 3 })),
        resetScreens: () => commitEdit('Reset retractable screen', 'reset-screens', () => ({ hasRetractableScreen: false, retractableScreenW: 0, retractableScreenH: 0, discountRetractableScreen: true })),
    };
});
