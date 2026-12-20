import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useQuoteStore } from './quoteStore';
import { createDefaultQuoteConfig, calculateDoorPrice } from '@sliding-doors/shared';

describe('quoteStore — Phase B Dirty Guard, 800ms Coalesced Undo, Global Options & AI Draft Apply', () => {
  beforeEach(() => {
    useQuoteStore.getState().resetConfigAndTabs();
  });

  it('canonical isDirty stays false on hydration and derived/UI setters (setTabPriceBreakdown, setTab, switchOptionTab)', () => {
    const tab1 = { id: 'tab-capri', name: 'Front Door', notes: '', config: createDefaultQuoteConfig('Capri') };
    const tab2 = { id: 'tab-amalfi', name: 'Rear Patio', notes: '', config: createDefaultQuoteConfig('Amalfi') };

    useQuoteStore.getState().hydrateSavedQuote([tab1, tab2], { quoteName: 'Clean Quote', customerName: 'Dalibor' }, '2026-12-16T00:00:00Z');
    expect(useQuoteStore.getState().isDirty).toBe(false);
    expect(useQuoteStore.getState().changeHistory).toHaveLength(0);

    // Derived/UI mutations MUST NOT dirty the quote
    useQuoteStore.getState().setTabPriceBreakdown('tab-capri', calculateDoorPrice(tab1.config));
    useQuoteStore.getState().setTabDoorImage('tab-capri', 'data:image/svg+xml,...');
    useQuoteStore.getState().setTab('frame', 'install', 'transom', 'grills');
    useQuoteStore.getState().switchOptionTab('tab-amalfi');

    expect(useQuoteStore.getState().isDirty).toBe(false);
    expect(useQuoteStore.getState().changeHistory).toHaveLength(0);

    // Real edit dirties quote; reverting or editing back clears isDirty
    useQuoteStore.getState().setExteriorColor('Black');
    expect(useQuoteStore.getState().isDirty).toBe(true);
    expect(useQuoteStore.getState().changeHistory).toHaveLength(1);

    useQuoteStore.getState().setExteriorColor('Standard White');
    expect(useQuoteStore.getState().isDirty).toBe(false);
  });

  it('coalesces rapid edits on the same field within 800ms and reverts cleanly step-by-step', () => {
    vi.useFakeTimers();
    try {
      const tab1 = { id: 'tab-1', name: 'Option 1', notes: '', config: createDefaultQuoteConfig('Capri') };
      useQuoteStore.getState().hydrateSavedQuote([tab1], { quoteName: 'Coalesce Test' });

      vi.setSystemTime(new Date('2026-12-16T12:00:00.000Z'));
      useQuoteStore.getState().setCustomSize(80, 90);
      vi.advanceTimersByTime(300);
      useQuoteStore.getState().setCustomSize(82, 90);
      vi.advanceTimersByTime(300);
      useQuoteStore.getState().setCustomSize(84, 90);

      // All 3 rapid edits coalesce into 1 history entry
      expect(useQuoteStore.getState().changeHistory).toHaveLength(1);
      expect(useQuoteStore.getState().customW).toBe(84);

      // After > 800ms, a new edit creates a second entry
      vi.advanceTimersByTime(1000);
      useQuoteStore.getState().setExteriorColor('Black');
      expect(useQuoteStore.getState().changeHistory).toHaveLength(2);

      // Revert second entry only -> restores color while keeping customW = 84
      const secondId = useQuoteStore.getState().changeHistory[1].id;
      useQuoteStore.getState().revertToHistoryStep(secondId);
      expect(useQuoteStore.getState().exteriorColor).toBe('Standard White');
      expect(useQuoteStore.getState().customW).toBe(84);
      expect(useQuoteStore.getState().changeHistory).toHaveLength(1);

      // Discard all unsaved changes -> returns to clean saved snapshot
      useQuoteStore.getState().discardUnsavedChanges();
      expect(useQuoteStore.getState().isDirty).toBe(false);
      expect(useQuoteStore.getState().customW).toBe(71.5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('applyGlobalOptions skips incompatible cross-series options and pushes 1 atomic undoable entry', () => {
    const capriTab = { id: 'tab-capri', name: 'Kitchen (Capri)', notes: '', config: createDefaultQuoteConfig('Capri') };
    const amalfiTab = { id: 'tab-amalfi', name: 'Patio (Amalfi)', notes: '', config: createDefaultQuoteConfig('Amalfi') };
    useQuoteStore.getState().hydrateSavedQuote([capriTab, amalfiTab], { quoteName: 'Multi-Series' });

    const result = useQuoteStore.getState().applyGlobalOptions(['tab-capri', 'tab-amalfi'], {
      exteriorColor: 'Black',
      tuttonero: true,
      davinci: true, // Capri-only -> must be skipped on Amalfi
    });

    expect(result.appliedCount).toBe(2);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].tabName).toBe('Patio (Amalfi)');
    expect(result.skipped[0].field).toBe('DaVinci Package');

    const tabs = useQuoteStore.getState().getAllOptionTabs();
    expect(tabs[0].config.exteriorColor).toBe('Black');
    expect(tabs[0].config.davinci).toBe(true);
    expect(tabs[1].config.exteriorColor).toBe('Black');
    expect(tabs[1].config.tuttonero).toBe(true);
    expect(tabs[1].config.davinci).toBe(false);
    expect(useQuoteStore.getState().changeHistory).toHaveLength(1);

    // 1-click undo reverts BOTH tabs atomically
    useQuoteStore.getState().revertToHistoryStep(useQuoteStore.getState().changeHistory[0].id);
    const reverted = useQuoteStore.getState().getAllOptionTabs();
    expect(reverted[0].config.exteriorColor).toBe('Standard White');
    expect(reverted[1].config.exteriorColor).toBe('Standard White');
    expect(useQuoteStore.getState().isDirty).toBe(false);
  });

  it('applyAiDraftProposal preserves existing tabIds and customer metadata as 1 undoable entry', () => {
    const tab1 = { id: 'stable-tab-uuid-1', name: 'Front Kitchen', notes: '', config: createDefaultQuoteConfig('Amalfi') };
    useQuoteStore.getState().hydrateSavedQuote([tab1], {
      quoteName: 'Dalibor Residence',
      customerName: 'Dalibor Shelby',
      customerEmail: 'dalibor@example.com',
    });

    const updatedCfg = { ...createDefaultQuoteConfig('Amalfi'), exteriorColor: 'Black', panels: '4' as const };
    useQuoteStore.getState().applyAiDraftProposal(
      [{ tabId: 'stable-tab-uuid-1', tabName: 'Front Kitchen', config: updatedCfg }],
      { quoteName: 'Dalibor Residence' }
    );

    const state = useQuoteStore.getState();
    expect(state.isDirty).toBe(true);
    expect(state.optionTabs[0].id).toBe('stable-tab-uuid-1');
    expect(state.exteriorColor).toBe('Black');
    expect(state.customerEmail).toBe('dalibor@example.com'); // Preserved!
    expect(state.changeHistory).toHaveLength(1);

    state.markSaved('2026-12-16T01:00:00Z');
    expect(useQuoteStore.getState().isDirty).toBe(false);
    expect(useQuoteStore.getState().quoteUpdatedAt).toBe('2026-12-16T01:00:00Z');
  });

  it('preserves isDirty and changeHistory when an edit lands while a save is in flight', () => {
    const store = useQuoteStore.getState();
    store.hydrateSavedQuote(
      [{ id: 't1', name: 'Option 1', notes: '', config: createDefaultQuoteConfig('Capri') }],
      { quoteName: 'Test' },
      '2026-12-17T01:00:00Z'
    );

    useQuoteStore.getState().setExteriorColor('Black');
    const versionAtSaveStart = useQuoteStore.getState().editVersion;
    expect(useQuoteStore.getState().isDirty).toBe(true);

    // User edits again while PUT for versionAtSaveStart is still in flight
    useQuoteStore.getState().setDoorQuantity(2);
    expect(useQuoteStore.getState().editVersion).toBeGreaterThan(versionAtSaveStart);

    // In-flight PUT #1 completes with T2
    useQuoteStore.getState().markSaved('2026-12-17T01:00:05Z', versionAtSaveStart);
    expect(useQuoteStore.getState().quoteUpdatedAt).toBe('2026-12-17T01:00:05Z');
    expect(useQuoteStore.getState().isDirty).toBe(true);
    expect(useQuoteStore.getState().changeHistory.length).toBeGreaterThan(0);

    // Trailing PUT #2 completes with T3 at current editVersion
    const versionAtSecondSave = useQuoteStore.getState().editVersion;
    useQuoteStore.getState().markSaved('2026-12-17T01:00:09Z', versionAtSecondSave);
    expect(useQuoteStore.getState().quoteUpdatedAt).toBe('2026-12-17T01:00:09Z');
    expect(useQuoteStore.getState().isDirty).toBe(false);
    expect(useQuoteStore.getState().changeHistory).toHaveLength(0);
  });

  it('advances lastSavedSnapshot to committed S1 on mid-flight edit and merges server priceBreakdown', () => {
    const baseCfg = createDefaultQuoteConfig('Capri');
    useQuoteStore.getState().hydrateSavedQuote(
      [{ id: 't1', name: 'Option 1', notes: '', config: baseCfg }],
      { quoteName: 'Snapshot Test' },
      '2026-12-17T01:00:00Z',
      1
    );

    // Edit S1
    useQuoteStore.getState().setExteriorColor('Black');
    const v1 = useQuoteStore.getState().editVersion;
    const snap1 = useQuoteStore.getState().getHistorySnapshot();

    // Edit S2 while S1 is in flight
    useQuoteStore.getState().setDoorQuantity(3);

    // S1 finishes -> lastSavedSnapshot advances to S1, still dirty because of S2
    useQuoteStore.getState().markSaved('2026-12-17T01:00:05Z', v1, { savedSnapshot: snap1, quoteVersion: 2 });
    expect(useQuoteStore.getState().isDirty).toBe(true);
    expect(useQuoteStore.getState().quoteVersion).toBe(2);

    // Reverting S2 back to S1 clears isDirty immediately without another save
    useQuoteStore.getState().setDoorQuantity(1);
    expect(useQuoteStore.getState().isDirty).toBe(false);

    // Server priceBreakdown reconciliation
    const serverPb = { ...calculateDoorPrice(baseCfg), total: 9999.99 };
    const vNow = useQuoteStore.getState().editVersion;
    useQuoteStore.getState().markSaved('2026-12-17T01:00:10Z', vNow, {
      serverOptions: [{ tabId: 't1', priceBreakdown: serverPb }],
      quoteVersion: 3,
    });
    expect(useQuoteStore.getState().optionTabs[0].priceBreakdown?.total).toBe(9999.99);
    expect(useQuoteStore.getState().quoteVersion).toBe(3);
  });

  it('auto-clamps sideliteWidthInches on door height/series change and isolates legacy tabs on switch', () => {
    const legacyTabCfg = { ...createDefaultQuoteConfig('Capri'), sideliteQuantity: 1 as const, sideliteSize: 8 };
    const modernTabCfg = {
      ...createDefaultQuoteConfig('Capri'),
      isCustom: true,
      customW: 72,
      customH: 80,
      sideliteQuantity: 1 as const,
      sideliteWidthInches: 55,
      sideliteSize: 31,
    };

    useQuoteStore.getState().hydrateSavedQuote(
      [
        { id: 'modern', name: 'Modern', notes: '', config: modernTabCfg },
        { id: 'legacy', name: 'Legacy', notes: '', config: legacyTabCfg },
      ],
      { quoteName: 'Sidelite Test' },
      '2026-12-17T01:00:00Z',
      1
    );

    expect(useQuoteStore.getState().sideliteWidthInches).toBe(55);

    // Raising height from 80" to 120" on Capri shrinks maxW from 57" to 38" -> auto-clamp
    useQuoteStore.getState().setCustomSize(72, 120);
    expect(useQuoteStore.getState().sideliteWidthInches).toBe(38);
    expect(useQuoteStore.getState().sideliteSize).toBe(32);

    // Switching to legacy tab MUST clear sideliteWidthInches back to undefined
    useQuoteStore.getState().switchOptionTab('legacy');
    expect(useQuoteStore.getState().sideliteWidthInches).toBeUndefined();
    expect(useQuoteStore.getState().sideliteSize).toBe(8);

    // Switching back restores 38"
    useQuoteStore.getState().switchOptionTab('modern');
    expect(useQuoteStore.getState().sideliteWidthInches).toBe(38);
  });

  it('duplicates, inserts, moves line items with shift-down semantics, and enforces 100-item cap', () => {
    const cfgA = { ...createDefaultQuoteConfig('Capri'), doorQuantity: 2 };
    const cfgB = { ...createDefaultQuoteConfig('Amalfi'), sideliteQuantity: 1 as const, sideliteWidthInches: 20 };
    const cfgC = { ...createDefaultQuoteConfig('Capri'), doorQuantity: 4 };

    useQuoteStore.getState().hydrateSavedQuote(
      [
        { id: 'a', name: 'Front', notes: 'n1', config: cfgA },
        { id: 'b', name: 'Middle', notes: '', config: cfgB },
        { id: 'c', name: 'Rear', notes: '', config: cfgC },
      ],
      { quoteName: 'Ops Test' },
      '2026-12-17T01:00:00Z',
      1
    );

    // Move index 2 ('Rear') to index 0 -> shifts Front, Middle down
    useQuoteStore.getState().moveOptionTab('c', 0);
    expect(useQuoteStore.getState().optionTabs.map((t) => t.id)).toEqual(['c', 'a', 'b']);

    // Duplicate 'b' (index 2) -> inserted right after at index 3 with fresh ID and preserved sideliteWidthInches
    const dupOk = useQuoteStore.getState().duplicateOptionTab('b');
    expect(dupOk).toBe(true);
    const tabsAfterDup = useQuoteStore.getState().optionTabs;
    expect(tabsAfterDup).toHaveLength(4);
    expect(tabsAfterDup[3].name).toBe('Middle (Copy)');
    expect(tabsAfterDup[3].id).not.toBe('b');
    expect(useQuoteStore.getState().sideliteWidthInches).toBe(20);

    // Insert pasted tab at index 1 without sideliteWidthInches -> clears top-level sideliteWidthInches
    const insOk = useQuoteStore.getState().insertOptionTab({ name: 'Pasted', config: cfgA }, 1);
    expect(insOk).toBe(true);
    expect(useQuoteStore.getState().optionTabs[1].name).toBe('Pasted');
    expect(useQuoteStore.getState().sideliteWidthInches).toBeUndefined();

    // Hydrate 100 tabs and confirm addOptionTab/duplicateOptionTab/insertOptionTab are blocked
    const full = Array.from({ length: 100 }, (_, i) => ({
      id: `t-${i}`,
      name: `Item ${i + 1}`,
      notes: '',
      config: cfgA,
    }));
    useQuoteStore.getState().hydrateSavedQuote(full, { quoteName: 'Full' }, '2026-12-17T01:00:00Z', 1);
    expect(useQuoteStore.getState().addOptionTab('Capri')).toBe(false);
    expect(useQuoteStore.getState().duplicateOptionTab('t-0')).toBe(false);
    expect(useQuoteStore.getState().insertOptionTab({ name: 'Extra', config: cfgA })).toBe(false);
    expect(useQuoteStore.getState().optionTabs).toHaveLength(100);
  });

  it('v3 Audit regressions: applyGlobalOptions respects Capri locksets & series jambs, and restoreCrashBuffer preserves cleared empty fields', () => {
    const capriTab = { id: 'c1', name: 'Capri 1', notes: '', config: createDefaultQuoteConfig('Capri') };
    const amalfiTab = { id: 'a1', name: 'Amalfi 1', notes: '', config: createDefaultQuoteConfig('Amalfi') };
    useQuoteStore.getState().hydrateSavedQuote(
      [capriTab, amalfiTab],
      { quoteName: 'Original Name', customerName: 'Jane', notes: 'Initial Note' },
      '2026-12-18T00:00:00Z',
      1
    );

    // B15: Capri lockset series ('Siena Series') should apply to Capri tab and skip Amalfi
    const lockRes = useQuoteStore.getState().applyGlobalOptions(['c1', 'a1'], { selectedLock: 'Siena Series' });
    expect(lockRes.appliedCount).toBe(1);
    expect(useQuoteStore.getState().optionTabs.find((t) => t.id === 'c1')?.config.selectedLock).toBe('Siena Series');

    // B15: Capri jamb extension ('150') applies to Capri, skips Amalfi; Amalfi jamb ('woodJamb1') applies to Amalfi, skips Capri
    const capriJambRes = useQuoteStore.getState().applyGlobalOptions(['c1', 'a1'], { jambExtension: '150' });
    expect(capriJambRes.appliedCount).toBe(1);
    expect(useQuoteStore.getState().optionTabs.find((t) => t.id === 'c1')?.config.jambExtension).toBe('150');
    expect(useQuoteStore.getState().optionTabs.find((t) => t.id === 'a1')?.config.jambExtension).toBe('0');

    const amalfiJambRes = useQuoteStore.getState().applyGlobalOptions(['c1', 'a1'], { jambExtension: 'woodJamb1' });
    expect(amalfiJambRes.appliedCount).toBe(1);
    expect(useQuoteStore.getState().optionTabs.find((t) => t.id === 'a1')?.config.jambExtension).toBe('woodJamb1');
    expect(useQuoteStore.getState().optionTabs.find((t) => t.id === 'c1')?.config.jambExtension).toBe('150');

    // B14: restoreCrashBuffer must restore intentionally cleared empty strings (not fall back to previous server text)
    useQuoteStore.getState().restoreCrashBuffer(
      [capriTab],
      {
        quoteName: 'Original Name',
        customerName: '',
        customerEmail: '',
        customerPhone: '',
        customerAddress: '',
        customerCity: '',
        customerProvince: '',
        customerPostalCode: '',
        notes: '',
      }
    );
    expect(useQuoteStore.getState().customerName).toBe('');
    expect(useQuoteStore.getState().notes).toBe('');
    expect(useQuoteStore.getState().isDirty).toBe(true);
  });
});
