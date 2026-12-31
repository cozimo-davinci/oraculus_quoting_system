import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import {
  BASE_CATALOG,
  DEFAULT_CATALOG_RATES,
  buildEffectiveCatalog,
  standardDoorPriceKey,
  validateEffectiveCatalogSmoke,
  type ActiveDoorSeries,
  type CatalogPatch,
  type EffectiveCatalogRates,
  type PanelsCount,
} from '@sliding-doors/shared';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface CatalogRevisionRecord {
  version: number;
  versionLabel: string;
  status: 'draft' | 'published' | 'archived';
  patch: CatalogPatch;
  changeSummary: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ProductVaultDocRecord {
  id: string;
  series: ActiveDoorSeries;
  topic: string;
  title: string;
  contentMd: string;
  specsJson: Record<string, unknown>;
  updatedBy: string | null;
  updatedAt: string;
}

const RATE_FIELDS: Array<{
  key: keyof EffectiveCatalogRates;
  label: string;
  step: string;
  hint: string;
}> = [
  { key: 'renovationMarkup', label: 'Renovation Markup Multiplier', step: '0.05', hint: 'Default 2.2x' },
  { key: 'newConstructionDefaultMargin', label: 'New Construction Margin (0.05–0.85)', step: '0.01', hint: 'Default 0.30 (30%)' },
  { key: 'hstRate', label: 'HST Tax Rate', step: '0.01', hint: 'Default 0.13 (13%)' },
  { key: 'retractableScreenBaseFee', label: 'Retractable Screen Install Fee ($)', step: '1', hint: 'Default $150' },
  { key: 'retractableScreenPerSqft', label: 'Retractable Screen Rate ($/sq ft)', step: '1', hint: 'Default $30/sq ft' },
  { key: 'retractableScreenPaintFee', label: 'Retractable Screen Paint Add-On ($)', step: '1', hint: 'Default $220' },
  { key: 'ncInstallTier5', label: 'NC Install Base ≤ 5\' ($)', step: '1', hint: 'Default $280' },
  { key: 'ncInstallTier6', label: 'NC Install Base ≤ 6\' ($)', step: '1', hint: 'Default $296' },
  { key: 'ncInstallTier8', label: 'NC Install Base ≤ 8\' ($)', step: '1', hint: 'Default $352' },
  { key: 'ncInstallOver8Rate', label: 'NC Install Over 8\' (9\'–10\', $/ft)', step: '1', hint: 'Default $60/ft' },
  { key: 'ncInstallOver10Rate', label: 'NC Install Over 10\' (11\'–12\', $/ft)', step: '1', hint: 'Default $80/ft' },
  { key: 'ncInstallOver12Rate', label: 'NC Install Over 12\' ($/ft)', step: '1', hint: 'Default $120/ft' },
  { key: 'longDistanceDefaultRatePerSqft', label: 'Long-Distance Install Default ($/sq ft)', step: '1', hint: 'Default $16/sq ft' },
];

type VaultTab = 'rates' | 'capri' | 'amalfi' | 'transoms' | 'docs' | 'history';

const VAULT_TAB_LABELS: Record<VaultTab, string> = {
  rates: 'Rates & Formulas',
  capri: 'Capri Overrides',
  amalfi: 'Amalfi Overrides',
  transoms: 'Transoms',
  docs: 'Product Docs',
  history: 'Publish History',
};

const CAPRI_EXTRA_OVERRIDES = [
  { section: 'locksetOverrides' as const, key: 'keylock', label: 'Keylock', base: 60 },
  { section: 'locksetOverrides' as const, key: 'kicklock', label: 'Kicklock', base: 60 },
  { section: 'locksetOverrides' as const, key: 'topbolt', label: 'Top Bolt', base: 70 },
  { section: 'locksetOverrides' as const, key: 'petmesh', label: 'Pet Mesh', base: 110 },
  { section: 'jambOverrides' as const, key: '150', label: 'Jamb 4 5/8" Wood', base: 150 },
  { section: 'jambOverrides' as const, key: '200', label: 'Jamb 6 5/8" Wood', base: 200 },
  { section: 'jambOverrides' as const, key: '180', label: 'Jamb 4 5/8" Vinyl', base: 180 },
  { section: 'jambOverrides' as const, key: '250', label: 'Jamb 6 5/8" Vinyl', base: 250 },
] as const;

const AMALFI_EXTRA_OVERRIDES = [
  { section: 'locksetOverrides' as const, key: 'multipoint', label: 'Multipoint Lock', base: 150 },
  { section: 'locksetOverrides' as const, key: 'keylock', label: 'Keylock', base: 50 },
  { section: 'locksetOverrides' as const, key: 'kicklock', label: 'Kicklock', base: 25 },
  { section: 'locksetOverrides' as const, key: 'topbolt', label: 'Top Bolt', base: 25 },
  { section: 'grillOverrides' as const, key: 'muntin', label: 'Grills: Muntin (flat)', base: undefined },
  { section: 'grillOverrides' as const, key: 'georgian', label: 'Grills: Georgian (flat)', base: undefined },
  { section: 'grillOverrides' as const, key: 'slimline', label: 'Grills: Slimline (flat)', base: undefined },
  { section: 'grillOverrides' as const, key: 'sdl', label: 'Grills: SDL (flat)', base: undefined },
] as const;

const INSTALL_PANELS = ['2', '3', '4'] as const;
const INSTALL_TYPES = ['retrofit', 'brick', 'stud'] as const;
const DEPTH_OPTIONS = [5.875, 7.875] as const;

function cleanEmptyPatch(patch: CatalogPatch): CatalogPatch {
  const next: CatalogPatch = {};
  if (patch.rates && Object.keys(patch.rates).length > 0) next.rates = { ...patch.rates };

  if (patch.capri) {
    const c: NonNullable<CatalogPatch['capri']> = {};
    if (patch.capri.standardDoorPrices && Object.keys(patch.capri.standardDoorPrices).length > 0)
      c.standardDoorPrices = { ...patch.capri.standardDoorPrices };
    if (patch.capri.colourOverrides && Object.keys(patch.capri.colourOverrides).length > 0)
      c.colourOverrides = { ...patch.capri.colourOverrides };
    if (patch.capri.locksetOverrides && Object.keys(patch.capri.locksetOverrides).length > 0)
      c.locksetOverrides = { ...patch.capri.locksetOverrides };
    if (patch.capri.brickmoldOverrides && Object.keys(patch.capri.brickmoldOverrides).length > 0)
      c.brickmoldOverrides = { ...patch.capri.brickmoldOverrides };
    if (patch.capri.jambOverrides && Object.keys(patch.capri.jambOverrides).length > 0)
      c.jambOverrides = { ...patch.capri.jambOverrides };
    if (patch.capri.installOverrides && Object.keys(patch.capri.installOverrides).length > 0)
      c.installOverrides = { ...patch.capri.installOverrides };
    if (Object.keys(c).length > 0) next.capri = c;
  }

  if (patch.amalfi) {
    const a: NonNullable<CatalogPatch['amalfi']> = {};
    if (patch.amalfi.standardDoorPrices && Object.keys(patch.amalfi.standardDoorPrices).length > 0)
      a.standardDoorPrices = { ...patch.amalfi.standardDoorPrices };
    if (patch.amalfi.colourOverrides && Object.keys(patch.amalfi.colourOverrides).length > 0)
      a.colourOverrides = { ...patch.amalfi.colourOverrides };
    if (patch.amalfi.locksetOverrides && Object.keys(patch.amalfi.locksetOverrides).length > 0)
      a.locksetOverrides = { ...patch.amalfi.locksetOverrides };
    if (patch.amalfi.brickmoldOverrides && Object.keys(patch.amalfi.brickmoldOverrides).length > 0)
      a.brickmoldOverrides = { ...patch.amalfi.brickmoldOverrides };
    if (patch.amalfi.jambOverrides && Object.keys(patch.amalfi.jambOverrides).length > 0)
      a.jambOverrides = { ...patch.amalfi.jambOverrides };
    if (patch.amalfi.grillOverrides && Object.keys(patch.amalfi.grillOverrides).length > 0)
      a.grillOverrides = { ...patch.amalfi.grillOverrides };
    if (patch.amalfi.installOverrides && Object.keys(patch.amalfi.installOverrides).length > 0)
      a.installOverrides = { ...patch.amalfi.installOverrides };
    if (Object.keys(a).length > 0) next.amalfi = a;
  }

  if (patch.transomOverrides) {
    const t: NonNullable<CatalogPatch['transomOverrides']> = {};
    for (const [k, entry] of Object.entries(patch.transomOverrides)) {
      if (entry && Object.keys(entry).length > 0) t[k] = { ...entry };
    }
    if (Object.keys(t).length > 0) next.transomOverrides = t;
  }

  return next;
}

function stripBaselineEqualOverrides(patch: CatalogPatch): CatalogPatch {
  const next = cleanEmptyPatch(patch);
  if (next.rates) {
    for (const [k, v] of Object.entries(next.rates) as Array<[keyof EffectiveCatalogRates, number | undefined]>) {
      if (v === DEFAULT_CATALOG_RATES[k]) {
        delete next.rates[k];
      }
    }
  }

  const pruneSeries = (
    series: 'capri' | 'amalfi',
    obj: NonNullable<CatalogPatch['capri']> | NonNullable<CatalogPatch['amalfi']> | undefined
  ) => {
    if (!obj) return;
    if (obj.standardDoorPrices) {
      for (const depth of DEPTH_OPTIONS) {
        const table =
          series === 'capri'
            ? depth === 7.875
              ? BASE_CATALOG.capriStandardSizes7_875
              : BASE_CATALOG.capriStandardSizes5_875
            : depth === 7.875
              ? BASE_CATALOG.amalfiStandardSizes7_875
              : BASE_CATALOG.amalfiStandardSizes5_875;
        for (const panel of INSTALL_PANELS) {
          for (const sz of table[panel] || []) {
            const k = standardDoorPriceKey(sz.h, panel, sz.w, depth);
            if (obj.standardDoorPrices[k] === sz.price) {
              delete obj.standardDoorPrices[k];
            }
          }
        }
      }
    }
    if (obj.installOverrides) {
      const baseInstalls =
        series === 'capri' ? BASE_CATALOG.capriInstallPrices : BASE_CATALOG.amalfiInstallPrices;
      for (const p of INSTALL_PANELS) {
        for (const itype of INSTALL_TYPES) {
          const k = `${p}|${itype}`;
          if (obj.installOverrides[k] === baseInstalls[p][itype]) {
            delete obj.installOverrides[k];
          }
        }
      }
    }
    const extras = series === 'capri' ? CAPRI_EXTRA_OVERRIDES : AMALFI_EXTRA_OVERRIDES;
    for (const item of extras) {
      const map = (obj as Record<string, Record<string, number> | undefined>)[item.section];
      if (map && item.base !== undefined && map[item.key] === item.base) {
        delete map[item.key];
      }
    }
  };

  pruneSeries('capri', next.capri);
  pruneSeries('amalfi', next.amalfi);

  if (next.transomOverrides) {
    const fieldMap = {
      base: 'base',
      lowE366: 'loe366',
      i89: 'loei89',
      triple: 'triple',
      privacy: 'privacy',
      paintPerSide: 'paint',
    } as const;
    for (const [sqftKey, row] of Object.entries(next.transomOverrides)) {
      const baseRow = BASE_CATALOG.transomData[Number(sqftKey)];
      if (!baseRow || !row) continue;
      for (const [overrideField, baseField] of Object.entries(fieldMap) as Array<
        [keyof typeof fieldMap, (typeof fieldMap)[keyof typeof fieldMap]]
      >) {
        if (row[overrideField] === baseRow[baseField]) {
          delete row[overrideField];
        }
      }
    }
  }

  return cleanEmptyPatch(next);
}

export default function ProductVault() {
  const qc = useQueryClient();

  const [editedPatch, setEditedPatch] = useState<CatalogPatch | null>(null);
  const [editedSummary, setEditedSummary] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<VaultTab>('rates');
  const [vaultSearch, setVaultSearch] = useState('');
  const [debouncedVaultSearch] = useDebounce(vaultSearch, 180);

  // Series standard table filters
  const [capriDepthFilter, setCapriDepthFilter] = useState<5.875 | 7.875>(5.875);
  const [capriPanelFilter, setCapriPanelFilter] = useState<PanelsCount>('2');
  const [amalfiDepthFilter, setAmalfiDepthFilter] = useState<5.875 | 7.875>(5.875);
  const [amalfiPanelFilter, setAmalfiPanelFilter] = useState<PanelsCount>('2');

  // Docs editor state (local overlay on top of server doc; cleared on topic switch or save)
  const [docSeries, setDocSeries] = useState<ActiveDoorSeries>('Capri');
  const [docTopic, setDocTopic] = useState('overview');
  const [docDraft, setDocDraft] = useState<{ title: string; contentMd: string; specsText: string } | null>(null);

  // Confirmation dialogs
  const [rollbackTarget, setRollbackTarget] = useState<CatalogRevisionRecord | null>(null);
  const [confirmAction, setConfirmAction] = useState<'publish' | 'discard' | null>(null);

  const draftQuery = useQuery<{ published: CatalogRevisionRecord; draft: CatalogRevisionRecord | null }>({
    queryKey: ['vault', 'draft'],
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data } = await API.get('/admin/vault/draft');
      return data;
    },
  });

  const revisionsQuery = useQuery<{ revisions: CatalogRevisionRecord[] }>({
    queryKey: ['vault', 'revisions'],
    queryFn: async () => {
      const { data } = await API.get('/admin/vault/revisions');
      return data;
    },
  });

  const docsQuery = useQuery<{ docs: ProductVaultDocRecord[] }>({
    queryKey: ['vault', 'docs'],
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data } = await API.get('/admin/vault/docs');
      return data;
    },
  });

  const serverPatch = (draftQuery.data?.draft ?? draftQuery.data?.published)?.patch ?? {};
  const serverSummary = draftQuery.data?.draft?.changeSummary ?? '';
  const patch = editedPatch ?? serverPatch;
  const changeSummary = editedSummary ?? serverSummary;
  const localDirty = editedPatch !== null || editedSummary !== null;

  const matchedDoc = (docsQuery.data?.docs || []).find(
    (d) => d.series === docSeries && d.topic === docTopic
  );
  const docTitle = docDraft?.title ?? matchedDoc?.title ?? '';
  const docContentMd = docDraft?.contentMd ?? matchedDoc?.contentMd ?? '';
  const docSpecsText =
    docDraft?.specsText ?? (matchedDoc ? JSON.stringify(matchedDoc.specsJson ?? {}, null, 2) : '{}');

  const updateDocDraft = (
    updater: (cur: { title: string; contentMd: string; specsText: string }) => {
      title: string;
      contentMd: string;
      specsText: string;
    }
  ) => {
    setDocDraft((prev) =>
      updater(
        prev ?? {
          title: matchedDoc?.title ?? '',
          contentMd: matchedDoc?.contentMd ?? '',
          specsText: matchedDoc ? JSON.stringify(matchedDoc.specsJson ?? {}, null, 2) : '{}',
        }
      )
    );
  };

  const normalizedPatch = useMemo(() => stripBaselineEqualOverrides(patch), [patch]);
  const publishedVersion = draftQuery.data?.published.version ?? 0;

  // Live deterministic browser-side smoke check
  const smokePreview = useMemo(() => {
    try {
      const compiled = buildEffectiveCatalog(normalizedPatch, publishedVersion + 1);
      const res = validateEffectiveCatalogSmoke(compiled);
      return { ok: true as const, samples: res.samples, error: null };
    } catch (err) {
      return { ok: false as const, samples: [], error: (err as Error).message };
    }
  }, [normalizedPatch, publishedVersion]);

  const updatePatch = (updater: (prev: CatalogPatch) => CatalogPatch) => {
    setEditedPatch((prev) => cleanEmptyPatch(updater(prev ?? serverPatch)));
  };

  const setRateOverride = (key: keyof EffectiveCatalogRates, rawVal: string) => {
    updatePatch((prev) => {
      const nextRates = { ...(prev.rates ?? {}) };
      if (rawVal.trim() === '') {
        delete nextRates[key];
      } else {
        const num = Number(rawVal);
        if (Number.isFinite(num)) {
          nextRates[key] = num;
        }
      }
      return { ...prev, rates: nextRates };
    });
  };

  const setSeriesMapOverride = (
    series: 'capri' | 'amalfi',
    section:
      | 'standardDoorPrices'
      | 'installOverrides'
      | 'locksetOverrides'
      | 'jambOverrides'
      | 'colourOverrides'
      | 'brickmoldOverrides'
      | 'grillOverrides',
    key: string,
    rawVal: string
  ) => {
    updatePatch((prev) => {
      const seriesObj = { ...((prev[series] as Record<string, Record<string, number> | undefined>) ?? {}) };
      const mapObj = { ...(seriesObj[section] ?? {}) };
      if (rawVal.trim() === '') {
        delete mapObj[key];
      } else {
        const num = Number(rawVal);
        if (Number.isFinite(num) && num >= 0) {
          mapObj[key] = num;
        }
      }
      seriesObj[section] = mapObj;
      return { ...prev, [series]: seriesObj };
    });
  };

  const setTransomOverride = (
    sqftKey: string,
    field: 'base' | 'lowE366' | 'i89' | 'triple' | 'privacy' | 'paintPerSide',
    rawVal: string
  ) => {
    updatePatch((prev) => {
      const all = { ...(prev.transomOverrides ?? {}) };
      const row = { ...(all[sqftKey] ?? {}) };
      if (rawVal.trim() === '') {
        delete row[field];
      } else {
        const num = Number(rawVal);
        if (Number.isFinite(num) && num >= 0) {
          row[field] = num;
        }
      }
      if (Object.keys(row).length === 0) delete all[sqftKey];
      else all[sqftKey] = row;
      return { ...prev, transomOverrides: all };
    });
  };

  const normalizePatchOnBlur = () => {
    setEditedPatch((prev) => (prev ? stripBaselineEqualOverrides(prev) : null));
  };

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      const cleaned = stripBaselineEqualOverrides(patch);
      const { data } = await API.put('/admin/vault/draft', {
        patch: cleaned,
        changeSummary,
        expectedUpdatedAt: draftQuery.data?.draft?.updatedAt ?? null,
      });
      return data;
    },
    onSuccess: () => {
      setEditedPatch(null);
      setEditedSummary(null);
      toast.success('Vault draft validated and saved.');
      qc.invalidateQueries({ queryKey: ['vault', 'draft'] });
    },
    onError: (err: unknown) => {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr.response?.data?.error || 'Failed to save draft.');
    },
  });

  const discardDraftMutation = useMutation({
    mutationFn: async () => {
      await API.delete('/admin/vault/draft');
    },
    onSuccess: () => {
      setEditedPatch(null);
      setEditedSummary(null);
      setConfirmAction(null);
      toast.info('Draft discarded. Reverted to active published catalog.');
      qc.invalidateQueries({ queryKey: ['vault', 'draft'] });
    },
    onError: (err: unknown) => {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr.response?.data?.error || 'Failed to discard draft.');
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      const cleaned = stripBaselineEqualOverrides(patch);
      // If user has unsaved local edits or no draft saved yet, save draft first then publish
      let expectedAt = draftQuery.data?.draft?.updatedAt ?? null;
      if (localDirty || !draftQuery.data?.draft) {
        const saved = await API.put('/admin/vault/draft', {
          patch: cleaned,
          changeSummary,
          expectedUpdatedAt: expectedAt,
        });
        expectedAt = saved.data?.draft?.updatedAt ?? null;
      }
      const { data } = await API.post('/admin/vault/publish', {
        changeSummary,
        expectedUpdatedAt: expectedAt,
      });
      return data as { published: CatalogRevisionRecord };
    },
    onSuccess: (res) => {
      setEditedPatch(null);
      setEditedSummary(null);
      setConfirmAction(null);
      toast.success(`Published ${res.published.versionLabel} live to all users.`);
      qc.invalidateQueries({ queryKey: ['vault'] });
      qc.invalidateQueries({ queryKey: ['catalog', 'active'] });
    },
    onError: (err: unknown) => {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr.response?.data?.error || 'Publish failed.');
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: async (targetVersion: number) => {
      const { data } = await API.post('/admin/vault/rollback', { targetVersion });
      return data as { published: CatalogRevisionRecord; rolledBackFrom: number };
    },
    onSuccess: (res) => {
      setEditedPatch(null);
      setEditedSummary(null);
      setRollbackTarget(null);
      toast.success(`Rolled back to v${res.rolledBackFrom} (minted ${res.published.versionLabel}).`);
      qc.invalidateQueries({ queryKey: ['vault'] });
      qc.invalidateQueries({ queryKey: ['catalog', 'active'] });
    },
    onError: (err: unknown) => {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr.response?.data?.error || 'Rollback failed.');
    },
  });

  const saveDocMutation = useMutation({
    mutationFn: async () => {
      let specsJson: Record<string, unknown> = {};
      try {
        specsJson = JSON.parse(docSpecsText || '{}');
      } catch {
        throw new Error('Specs JSON is not valid JSON.');
      }
      const { data } = await API.put(
        `/admin/vault/docs/${encodeURIComponent(docSeries)}/${encodeURIComponent(docTopic.trim())}`,
        {
          title: docTitle,
          contentMd: docContentMd,
          specsJson,
        }
      );
      return data;
    },
    onSuccess: () => {
      setDocDraft(null);
      toast.success(`Saved ${docSeries} / ${docTopic} documentation.`);
      qc.invalidateQueries({ queryKey: ['vault', 'docs'] });
    },
    onError: (err: unknown) => {
      const axiosErr = err as { response?: { data?: { error?: string } }; message?: string };
      toast.error(axiosErr.response?.data?.error || axiosErr.message || 'Failed to save doc.');
    },
  });

  const published = draftQuery.data?.published;
  const savedDraft = draftQuery.data?.draft;
  const publishedJson = JSON.stringify(published?.patch ?? {}, null, 2);
  const currentJson = JSON.stringify(normalizedPatch, null, 2);
  const hasDiffVsPublished = publishedJson !== currentJson;

  const capriStdTable =
    capriDepthFilter === 7.875 ? BASE_CATALOG.capriStandardSizes7_875 : BASE_CATALOG.capriStandardSizes5_875;
  const amalfiStdTable =
    amalfiDepthFilter === 7.875 ? BASE_CATALOG.amalfiStandardSizes7_875 : BASE_CATALOG.amalfiStandardSizes5_875;

  const q = debouncedVaultSearch.trim().toLowerCase();

  const allCapriStdSizes = useMemo(
    () =>
      DEPTH_OPTIONS.flatMap((depth) => {
        const table = depth === 7.875 ? BASE_CATALOG.capriStandardSizes7_875 : BASE_CATALOG.capriStandardSizes5_875;
        return INSTALL_PANELS.flatMap((panel) =>
          (table[panel] || []).map((sz) => ({
            depth,
            panel,
            sz,
            key: standardDoorPriceKey(sz.h, panel, sz.w, depth),
            searchText: `${sz.label} ${sz.w} ${sz.h} ${sz.w}x${sz.h} ${panel}-panel ${depth === 5.875 ? '5 7/8' : '7 7/8'} capri`.toLowerCase(),
          }))
        );
      }),
    []
  );

  const allAmalfiStdSizes = useMemo(
    () =>
      DEPTH_OPTIONS.flatMap((depth) => {
        const table = depth === 7.875 ? BASE_CATALOG.amalfiStandardSizes7_875 : BASE_CATALOG.amalfiStandardSizes5_875;
        return INSTALL_PANELS.flatMap((panel) =>
          (table[panel] || []).map((sz) => ({
            depth,
            panel,
            sz,
            key: standardDoorPriceKey(sz.h, panel, sz.w, depth),
            searchText: `${sz.label} ${sz.w} ${sz.h} ${sz.w}x${sz.h} ${panel}-panel ${depth === 5.875 ? '5 7/8' : '7 7/8'} amalfi`.toLowerCase(),
          }))
        );
      }),
    []
  );

  const filteredRateFields = useMemo(
    () =>
      q
        ? RATE_FIELDS.filter((f) => `${f.label} ${f.hint} ${f.key}`.toLowerCase().includes(q))
        : RATE_FIELDS,
    [q]
  );

  const filteredCapriSizes = useMemo(() => {
    if (q) return allCapriStdSizes.filter((item) => item.searchText.includes(q));
    return (capriStdTable[capriPanelFilter] || []).map((sz) => ({
      depth: capriDepthFilter,
      panel: capriPanelFilter,
      sz,
      key: standardDoorPriceKey(sz.h, capriPanelFilter, sz.w, capriDepthFilter),
    }));
  }, [q, allCapriStdSizes, capriStdTable, capriPanelFilter, capriDepthFilter]);

  const filteredCapriInstalls = useMemo(
    () =>
      INSTALL_PANELS.flatMap((p) =>
        INSTALL_TYPES.map((itype) => ({
          p,
          itype,
          key: `${p}|${itype}`,
          base: BASE_CATALOG.capriInstallPrices[p][itype],
        }))
      ).filter((item) => !q || `${item.p}p ${item.itype} install renovation capri`.toLowerCase().includes(q)),
    [q]
  );

  const filteredCapriExtras = useMemo(
    () =>
      q
        ? CAPRI_EXTRA_OVERRIDES.filter((item) => `${item.label} ${item.key} ${item.section}`.toLowerCase().includes(q))
        : CAPRI_EXTRA_OVERRIDES,
    [q]
  );

  const filteredAmalfiSizes = useMemo(() => {
    if (q) return allAmalfiStdSizes.filter((item) => item.searchText.includes(q));
    return (amalfiStdTable[amalfiPanelFilter] || []).map((sz) => ({
      depth: amalfiDepthFilter,
      panel: amalfiPanelFilter,
      sz,
      key: standardDoorPriceKey(sz.h, amalfiPanelFilter, sz.w, amalfiDepthFilter),
    }));
  }, [q, allAmalfiStdSizes, amalfiStdTable, amalfiPanelFilter, amalfiDepthFilter]);

  const filteredAmalfiInstalls = useMemo(
    () =>
      INSTALL_PANELS.flatMap((p) =>
        INSTALL_TYPES.map((itype) => ({
          p,
          itype,
          key: `${p}|${itype}`,
          base: BASE_CATALOG.amalfiInstallPrices[p][itype],
        }))
      ).filter((item) => !q || `${item.p}p ${item.itype} install renovation amalfi`.toLowerCase().includes(q)),
    [q]
  );

  const filteredAmalfiExtras = useMemo(
    () =>
      q
        ? AMALFI_EXTRA_OVERRIDES.filter((item) => `${item.label} ${item.key} ${item.section}`.toLowerCase().includes(q))
        : AMALFI_EXTRA_OVERRIDES,
    [q]
  );

  const filteredTransomEntries = useMemo(() => {
    const entries = Object.entries(BASE_CATALOG.transomData);
    if (!q) return entries;
    return entries.filter(([sqftKey]) =>
      `${sqftKey} sq ft sqft transom rectangular low-e 366 i89 triple privacy paint`.toLowerCase().includes(q)
    );
  }, [q]);

  const allMatchingDocs = useMemo(() => {
    const allDocs = docsQuery.data?.docs || [];
    if (!q) return allDocs;
    return allDocs.filter((d) =>
      `${d.series} ${d.topic} ${d.title} ${d.contentMd} ${JSON.stringify(d.specsJson ?? {})}`
        .toLowerCase()
        .includes(q)
    );
  }, [docsQuery.data?.docs, q]);

  const docsForSeries = q ? allMatchingDocs : (docsQuery.data?.docs || []).filter((d) => d.series === docSeries);

  const filteredRevisions = useMemo(() => {
    const revs = revisionsQuery.data?.revisions || [];
    if (!q) return revs;
    return revs.filter((rev) =>
      `${rev.versionLabel} ${rev.status} ${rev.changeSummary || ''}`.toLowerCase().includes(q)
    );
  }, [revisionsQuery.data?.revisions, q]);

  const tabMatchCounts: Record<VaultTab, number> = useMemo(
    () => ({
      rates: filteredRateFields.length,
      capri: filteredCapriSizes.length + filteredCapriInstalls.length + filteredCapriExtras.length,
      amalfi: filteredAmalfiSizes.length + filteredAmalfiInstalls.length + filteredAmalfiExtras.length,
      transoms: filteredTransomEntries.length,
      docs: allMatchingDocs.length,
      history: filteredRevisions.length,
    }),
    [
      filteredRateFields.length,
      filteredCapriSizes.length,
      filteredCapriInstalls.length,
      filteredCapriExtras.length,
      filteredAmalfiSizes.length,
      filteredAmalfiInstalls.length,
      filteredAmalfiExtras.length,
      filteredTransomEntries.length,
      allMatchingDocs.length,
      filteredRevisions.length,
    ]
  );

  const totalVaultMatches = Object.values(tabMatchCounts).reduce((sum, n) => sum + n, 0);
  const otherTabsWithMatches = (Object.entries(tabMatchCounts) as Array<[VaultTab, number]>).filter(
    ([tab, count]) => tab !== activeTab && count > 0
  );

  if (draftQuery.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  }

  if (draftQuery.isError || !draftQuery.data) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-destructive/30 bg-card p-8 text-center shadow-xs space-y-3">
        <AlertTriangle className="h-8 w-8 text-destructive mx-auto" />
        <h2 className="text-lg font-bold text-foreground">Could not load Product Vault</h2>
        <p className="text-xs text-muted-foreground">
          Catalog editing is disabled until the active published revision can be loaded safely.
        </p>
        <Button type="button" onClick={() => void draftQuery.refetch()}>
          <RotateCcw className="h-4 w-4 mr-1.5" /> Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto min-w-0 space-y-5 sm:space-y-6 pb-10">
      {/* Header Bar */}
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-xs space-y-4 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4 min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 border border-primary/20">
              <Database className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">Product Vault</h1>
                <Badge className="bg-primary/15 text-primary border border-primary/30 font-mono text-[11px]">
                  Live: {published?.versionLabel || '2026.2-v0'}
                </Badge>
                {localDirty ? (
                  <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300">
                    Unsaved edits
                  </Badge>
                ) : savedDraft ? (
                  <Badge variant="outline" className="border-primary/40 text-primary">
                    Draft saved
                  </Badge>
                ) : (
                  <Badge variant="secondary">Synced with live</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                SysAdmin catalog editor — validated overrides publish globally with automatic Calculator &amp; PDF cache invalidation.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {(savedDraft || localDirty) && (
              <Button
                variant="outline"
                size="sm"
                className="flex-1 sm:flex-initial"
                onClick={() => setConfirmAction('discard')}
                disabled={discardDraftMutation.isPending}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Discard
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="flex-1 sm:flex-initial"
              onClick={() => saveDraftMutation.mutate()}
              disabled={!smokePreview.ok || saveDraftMutation.isPending}
            >
              {saveDraftMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5 mr-1.5" />
              )}
              Save Draft
            </Button>
            <Button
              size="sm"
              className="flex-1 sm:flex-initial"
              onClick={() => setConfirmAction('publish')}
              disabled={!smokePreview.ok || (!hasDiffVsPublished && !savedDraft) || publishMutation.isPending}
            >
              {publishMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <UploadCloud className="h-3.5 w-3.5 mr-1.5" />
              )}
              Publish Live
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-center pt-1">
          <Input
            value={changeSummary}
            onChange={(e) => {
              setEditedSummary(e.target.value);
            }}
            placeholder="Release notes / change summary (e.g., Q1 2027 paint & retractable screen update)..."
            className="bg-background border-input text-sm"
          />
          <div className="flex items-center gap-2 text-xs">
            {smokePreview.ok ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-emerald-700 dark:text-emerald-300 font-medium">
                <CheckCircle2 className="h-4 w-4" /> Smoke Check Passed (4/4)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-destructive/10 border border-destructive/30 px-3 py-2 text-destructive font-medium">
                <AlertTriangle className="h-4 w-4" /> {smokePreview.error}
              </span>
            )}
          </div>
        </div>

        {/* Live Smoke Totals Strip */}
        {smokePreview.ok && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {smokePreview.samples.map((s) => (
              <div key={s.name} className="rounded-xl border border-border bg-muted/30 px-3 py-2">
                <div className="text-[11px] font-medium text-muted-foreground truncate">{s.name}</div>
                <div className="mt-0.5 flex items-baseline justify-between font-mono text-xs">
                  <span className="font-bold text-foreground">
                    ${s.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    Cost: ${s.dealerCost.toFixed(0)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main Editor Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as VaultTab)} className="w-full min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="grid grid-cols-2 sm:flex sm:flex-wrap w-full lg:w-auto !h-auto gap-1.5 bg-muted/60 p-1.5 rounded-xl">
            <TabsTrigger value="rates" className="text-xs sm:text-sm py-1.5 gap-1.5">
              <span>Rates &amp; Formulas</span>
              {q && (
                <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                  {tabMatchCounts.rates}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="capri" className="text-xs sm:text-sm py-1.5 gap-1.5">
              <span>Capri Overrides</span>
              {q && (
                <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                  {tabMatchCounts.capri}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="amalfi" className="text-xs sm:text-sm py-1.5 gap-1.5">
              <span>Amalfi Overrides</span>
              {q && (
                <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                  {tabMatchCounts.amalfi}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="transoms" className="text-xs sm:text-sm py-1.5 gap-1.5">
              <span>Transoms</span>
              {q && (
                <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                  {tabMatchCounts.transoms}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="docs" className="text-xs sm:text-sm py-1.5 gap-1.5">
              <BookOpen className="h-3.5 w-3.5" />
              <span>Product Docs</span>
              {q && (
                <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                  {tabMatchCounts.docs}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="history" className="text-xs sm:text-sm py-1.5 gap-1.5">
              <History className="h-3.5 w-3.5" />
              <span>Publish History</span>
              {q && (
                <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                  {tabMatchCounts.history}
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          <SearchInput
            value={vaultSearch}
            onChange={setVaultSearch}
            placeholder="Search sizes, overrides, rates, or docs..."
            collapsedWidth={230}
            expandedWidth={330}
            resultBadge={q ? totalVaultMatches : null}
          />
        </div>

        {q && tabMatchCounts[activeTab] === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-card p-5 text-center space-y-2.5">
            <p className="text-sm font-semibold text-foreground">
              No matches in {VAULT_TAB_LABELS[activeTab]} for &ldquo;{debouncedVaultSearch.trim()}&rdquo;
            </p>
            {otherTabsWithMatches.length > 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-xs text-muted-foreground">Matches found in:</span>
                {otherTabsWithMatches.map(([tab, count]) => (
                  <Button
                    key={tab}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setActiveTab(tab)}
                    className="h-7 text-xs gap-1.5"
                  >
                    <span>{VAULT_TAB_LABELS[tab]}</span>
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-mono">
                      {count}
                    </Badge>
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Try searching by door dimensions (e.g. 71.5), hardware name, rate key, or documentation topic.
              </p>
            )}
          </div>
        )}

        {/* 1. RATES */}
        <TabsContent value="rates" className="min-w-0 w-full rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-foreground">Global Multipliers, Tax &amp; Install Tiers</h2>
              <p className="text-xs text-muted-foreground">Leave blank to use compiled baseline defaults.</p>
            </div>
            {patch.rates && Object.keys(patch.rates).length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => updatePatch((prev) => ({ ...prev, rates: undefined }))}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset All Rates
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredRateFields.map((field) => {
              const currentVal = patch.rates?.[field.key];
              const isOverridden = currentVal !== undefined;
              return (
                <div
                  key={field.key}
                  className={`rounded-xl border p-3.5 space-y-1.5 ${
                    isOverridden ? 'border-primary/50 bg-primary/5' : 'border-border bg-background'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`vault-rate-${field.key}`} className="text-xs font-semibold">
                      {field.label}
                    </Label>
                    {isOverridden && (
                      <button
                        type="button"
                        onClick={() => setRateOverride(field.key, '')}
                        className="text-[10px] font-semibold text-primary hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <Input
                    id={`vault-rate-${field.key}`}
                    type="number"
                    step={field.step}
                    value={currentVal ?? ''}
                    placeholder={String(DEFAULT_CATALOG_RATES[field.key])}
                    onChange={(e) => setRateOverride(field.key, e.target.value)}
                    onBlur={normalizePatchOnBlur}
                    className="h-9 bg-card border-input font-mono text-sm"
                  />
                  <p className="text-[11px] text-muted-foreground">{field.hint}</p>
                </div>
              );
            })}
          </div>
        </TabsContent>

        {/* 2. CAPRI OVERRIDES */}
        <TabsContent value="capri" className="min-w-0 w-full rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground">Capri 3.0 — Standard Door Base Prices</h2>
                <p className="text-xs text-muted-foreground">Raw manufacturer list price overrides per door size.</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {q && (
                  <Badge variant="secondary" className="text-[10px]">
                    Searching all depths &amp; panels
                  </Badge>
                )}
                {([5.875, 7.875] as const).map((d) => (
                  <Button
                    key={d}
                    size="sm"
                    disabled={Boolean(q)}
                    variant={capriDepthFilter === d ? 'default' : 'outline'}
                    onClick={() => setCapriDepthFilter(d)}
                  >
                    {d === 5.875 ? '5 7/8"' : '7 7/8"'}
                  </Button>
                ))}
                {(['2', '3', '4'] as const).map((p) => (
                  <Button
                    key={p}
                    size="sm"
                    disabled={Boolean(q)}
                    variant={capriPanelFilter === p ? 'default' : 'outline'}
                    onClick={() => setCapriPanelFilter(p)}
                  >
                    {p}-Panel
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredCapriSizes.map(({ depth, panel, sz, key }) => {
                const ov = patch.capri?.standardDoorPrices?.[key];
                return (
                  <div
                    key={key}
                    className={`rounded-xl border p-3 space-y-1.5 ${
                      ov !== undefined ? 'border-primary/50 bg-primary/5' : 'border-border bg-background'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-semibold text-foreground truncate">
                        {sz.label}
                        {q && (
                          <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                            ({depth === 5.875 ? '5 7/8"' : '7 7/8"'} · {panel}P)
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                        {sz.w}&quot;×{sz.h}&quot;
                      </span>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      step="1"
                      aria-label={`Capri ${sz.label} (${depth} inch, ${panel}-panel) price override`}
                      value={ov ?? ''}
                      placeholder={String(sz.price)}
                      onChange={(e) =>
                        setSeriesMapOverride('capri', 'standardDoorPrices', key, e.target.value)
                      }
                      onBlur={normalizePatchOnBlur}
                      className="h-8 bg-card font-mono text-sm"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-border pt-5">
            {/* Capri Renovation Install */}
            <div className="space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-foreground">Renovation Installation (Raw List $)</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {filteredCapriInstalls.map(({ p, itype, key, base }) => {
                  const ov = patch.capri?.installOverrides?.[key];
                  return (
                    <div key={key} className="space-y-1">
                      <Label htmlFor={`capri-install-${key}`} className="text-[11px] text-muted-foreground capitalize">
                        {p}P {itype}
                      </Label>
                      <Input
                        id={`capri-install-${key}`}
                        type="number"
                        min={0}
                        value={ov ?? ''}
                        placeholder={String(base)}
                        onChange={(e) => setSeriesMapOverride('capri', 'installOverrides', key, e.target.value)}
                        onBlur={normalizePatchOnBlur}
                        className="h-8 bg-background font-mono text-xs"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Capri Hardware & Jamb */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-foreground">Hardware &amp; Jamb Overrides ($)</h3>
              <div className="grid grid-cols-2 gap-2.5">
                {filteredCapriExtras.map((item) => {
                  const ov = patch.capri?.[item.section]?.[item.key];
                  return (
                    <div key={`${item.section}-${item.key}`} className="space-y-1">
                      <Label htmlFor={`capri-${item.section}-${item.key}`} className="text-[11px] text-muted-foreground">
                        {item.label}
                      </Label>
                      <Input
                        id={`capri-${item.section}-${item.key}`}
                        type="number"
                        min={0}
                        value={ov ?? ''}
                        placeholder={String(item.base)}
                        onChange={(e) =>
                          setSeriesMapOverride('capri', item.section, item.key, e.target.value)
                        }
                        onBlur={normalizePatchOnBlur}
                        className="h-8 bg-background font-mono text-xs"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </TabsContent>

        {/* 3. AMALFI OVERRIDES */}
        <TabsContent value="amalfi" className="min-w-0 w-full rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground">Amalfi 1.0 — Standard Door Base Prices</h2>
                <p className="text-xs text-muted-foreground">Raw manufacturer list price overrides per door size.</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {q && (
                  <Badge variant="secondary" className="text-[10px]">
                    Searching all depths &amp; panels
                  </Badge>
                )}
                {([5.875, 7.875] as const).map((d) => (
                  <Button
                    key={d}
                    size="sm"
                    disabled={Boolean(q)}
                    variant={amalfiDepthFilter === d ? 'default' : 'outline'}
                    onClick={() => setAmalfiDepthFilter(d)}
                  >
                    {d === 5.875 ? '5 7/8"' : '7 7/8"'}
                  </Button>
                ))}
                {(['2', '3', '4'] as const).map((p) => (
                  <Button
                    key={p}
                    size="sm"
                    disabled={Boolean(q)}
                    variant={amalfiPanelFilter === p ? 'default' : 'outline'}
                    onClick={() => setAmalfiPanelFilter(p)}
                  >
                    {p}-Panel
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredAmalfiSizes.map(({ depth, panel, sz, key }) => {
                const ov = patch.amalfi?.standardDoorPrices?.[key];
                return (
                  <div
                    key={key}
                    className={`rounded-xl border p-3 space-y-1.5 ${
                      ov !== undefined ? 'border-primary/50 bg-primary/5' : 'border-border bg-background'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-semibold text-foreground truncate">
                        {sz.label}
                        {q && (
                          <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                            ({depth === 5.875 ? '5 7/8"' : '7 7/8"'} · {panel}P)
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                        {sz.w}&quot;×{sz.h}&quot;
                      </span>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      step="1"
                      aria-label={`Amalfi ${sz.label} (${depth} inch, ${panel}-panel) price override`}
                      value={ov ?? ''}
                      placeholder={String(sz.price)}
                      onChange={(e) =>
                        setSeriesMapOverride('amalfi', 'standardDoorPrices', key, e.target.value)
                      }
                      onBlur={normalizePatchOnBlur}
                      className="h-8 bg-card font-mono text-sm"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-border pt-5">
            <div className="space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-foreground">Renovation Installation (Raw List $)</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {filteredAmalfiInstalls.map(({ p, itype, key, base }) => {
                  const ov = patch.amalfi?.installOverrides?.[key];
                  return (
                    <div key={key} className="space-y-1">
                      <Label htmlFor={`amalfi-install-${key}`} className="text-[11px] text-muted-foreground capitalize">
                        {p}P {itype}
                      </Label>
                      <Input
                        id={`amalfi-install-${key}`}
                        type="number"
                        min={0}
                        value={ov ?? ''}
                        placeholder={String(base)}
                        onChange={(e) => setSeriesMapOverride('amalfi', 'installOverrides', key, e.target.value)}
                        onBlur={normalizePatchOnBlur}
                        className="h-8 bg-background font-mono text-xs"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-bold text-foreground">Hardware &amp; Shared Grill Flat Overrides ($)</h3>
              <div className="grid grid-cols-2 gap-2.5">
                {filteredAmalfiExtras.map((item) => {
                  const ov = patch.amalfi?.[item.section]?.[item.key];
                  return (
                    <div key={`${item.section}-${item.key}`} className="space-y-1">
                      <Label htmlFor={`amalfi-${item.section}-${item.key}`} className="text-[11px] text-muted-foreground">
                        {item.label}
                      </Label>
                      <Input
                        id={`amalfi-${item.section}-${item.key}`}
                        type="number"
                        min={0}
                        value={ov ?? ''}
                        placeholder={item.base !== undefined ? String(item.base) : 'Table default'}
                        onChange={(e) =>
                          setSeriesMapOverride('amalfi', item.section, item.key, e.target.value)
                        }
                        onBlur={normalizePatchOnBlur}
                        className="h-8 bg-background font-mono text-xs"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </TabsContent>

        {/* 4. TRANSOMS */}
        <TabsContent value="transoms" className="min-w-0 w-full rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-foreground">Rectangular Transom Table (4 – 28 sq ft)</h2>
            <p className="text-xs text-muted-foreground">
              Override any sq ft tier; blank cells inherit baseline values. Swipe horizontally on mobile to view all columns.
            </p>
          </div>
          <div className="w-full max-w-full overflow-x-auto max-h-[500px] border border-border rounded-xl">
            <table className="w-full min-w-[580px] text-xs">
              <thead className="bg-muted/70 sticky top-0 z-10">
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="p-2.5 font-semibold">Sq Ft</th>
                  <th className="p-2.5 font-semibold">Base</th>
                  <th className="p-2.5 font-semibold">Low-E 366</th>
                  <th className="p-2.5 font-semibold">i89</th>
                  <th className="p-2.5 font-semibold">Triple</th>
                  <th className="p-2.5 font-semibold">Privacy</th>
                  <th className="p-2.5 font-semibold">Paint / Side</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredTransomEntries.map(([sqftKey, baseRow]) => {
                  const ov = patch.transomOverrides?.[sqftKey];
                  const cols: Array<{
                    field: 'base' | 'lowE366' | 'i89' | 'triple' | 'privacy' | 'paintPerSide';
                    baseVal: number;
                  }> = [
                    { field: 'base', baseVal: baseRow.base },
                    { field: 'lowE366', baseVal: baseRow.loe366 },
                    { field: 'i89', baseVal: baseRow.loei89 },
                    { field: 'triple', baseVal: baseRow.triple },
                    { field: 'privacy', baseVal: baseRow.privacy },
                    { field: 'paintPerSide', baseVal: baseRow.paint },
                  ];
                  return (
                    <tr key={sqftKey} className="hover:bg-muted/30">
                      <td className="p-2 font-mono font-semibold text-foreground">{sqftKey} sq ft</td>
                      {cols.map((col) => (
                        <td key={col.field} className="p-1.5">
                          <Input
                            type="number"
                            min={0}
                            aria-label={`Transom ${sqftKey} sq ft ${col.field} override`}
                            value={ov?.[col.field] ?? ''}
                            placeholder={String(col.baseVal)}
                            onChange={(e) => setTransomOverride(sqftKey, col.field, e.target.value)}
                            onBlur={normalizePatchOnBlur}
                            className="h-7 w-20 bg-background font-mono text-xs px-2"
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* 5. PRODUCT DOCS */}
        <TabsContent value="docs" className="min-w-0 w-full rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-foreground">Product Knowledge Base (AI Agent Vault)</h2>
              <p className="text-xs text-muted-foreground">
                The AI Quoting Agent reads these specs via <code className="font-mono">get_product_vault_spec</code> (scoped by each user&apos;s allowed series).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {q && (
                <Badge variant="secondary" className="text-[10px]">
                  Searching all series
                </Badge>
              )}
              {(['Capri', 'Amalfi'] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  disabled={Boolean(q)}
                  variant={docSeries === s ? 'default' : 'outline'}
                  onClick={() => {
                    setDocSeries(s);
                    setDocTopic('overview');
                    setDocDraft(null);
                  }}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-4 min-w-0">
            <div className="space-y-2 border border-border rounded-xl p-3 bg-muted/20 min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                {q ? `Matching Topics (${docsForSeries.length})` : `${docSeries} Topics`}
              </div>
              {docsForSeries.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setDocSeries(d.series);
                    setDocTopic(d.topic);
                    setDocDraft(null);
                  }}
                  className={`w-full rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                    docTopic === d.topic && docSeries === d.series
                      ? 'bg-primary text-primary-foreground'
                      : 'hover:bg-accent text-foreground'
                  }`}
                >
                  <div className="font-semibold flex items-center justify-between gap-1">
                    <span className="truncate">{d.topic}</span>
                    {q && <span className="text-[10px] opacity-75 shrink-0">{d.series}</span>}
                  </div>
                  <div className="truncate opacity-80 text-[11px]">{d.title}</div>
                </button>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full mt-2"
                onClick={() => {
                  const slug = `custom-${Date.now().toString().slice(-4)}`;
                  setDocTopic(slug);
                  setDocDraft({
                    title: `${docSeries} — New Topic`,
                    contentMd: '',
                    specsText: '{}',
                  });
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> New Topic
              </Button>
            </div>

            <div className="space-y-3 min-w-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="vault-doc-topic" className="text-xs">Topic Slug</Label>
                  <Input
                    id="vault-doc-topic"
                    value={docTopic}
                    onChange={(e) => {
                      updateDocDraft((cur) => cur);
                      setDocTopic(e.target.value);
                    }}
                    placeholder="e.g. warranty, installation"
                    className="bg-background font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="vault-doc-title" className="text-xs">Title</Label>
                  <Input
                    id="vault-doc-title"
                    value={docTitle}
                    onChange={(e) => updateDocDraft((cur) => ({ ...cur, title: e.target.value }))}
                    placeholder="Document title"
                    className="bg-background text-sm"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="vault-doc-markdown" className="text-xs">Technical Specification (Markdown)</Label>
                <Textarea
                  id="vault-doc-markdown"
                  value={docContentMd}
                  onChange={(e) => updateDocDraft((cur) => ({ ...cur, contentMd: e.target.value }))}
                  rows={6}
                  className="bg-background text-sm"
                  placeholder="Write product details, limits, warranty, and quoting rules..."
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="vault-doc-specs" className="text-xs">Structured Specs (JSON)</Label>
                <Textarea
                  id="vault-doc-specs"
                  value={docSpecsText}
                  onChange={(e) => updateDocDraft((cur) => ({ ...cur, specsText: e.target.value }))}
                  rows={5}
                  className="bg-background font-mono text-xs"
                />
              </div>
              <div className="flex justify-end">
                <Button onClick={() => saveDocMutation.mutate()} disabled={saveDocMutation.isPending || !docTitle.trim()}>
                  {saveDocMutation.isPending ? (
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4 mr-1.5" />
                  )}
                  Save Documentation
                </Button>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* 6. PUBLISH HISTORY & DIFF */}
        <TabsContent value="history" className="min-w-0 w-full rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
            <div className="space-y-1.5 min-w-0">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Active Published Patch ({published?.versionLabel})
              </Label>
              <pre className="w-full max-w-full rounded-xl border border-border bg-muted/40 p-3 text-xs font-mono overflow-auto max-h-56 text-foreground">
                {publishedJson}
              </pre>
            </div>
            <div className="space-y-1.5 min-w-0">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Current Editor Patch {hasDiffVsPublished ? '(Modified)' : '(Identical)'}
              </Label>
              <pre className="w-full max-w-full rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs font-mono overflow-auto max-h-56 text-foreground">
                {currentJson}
              </pre>
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-bold text-foreground">Monotonic Revision Log</h3>
            <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
              {filteredRevisions.map((rev) => (
                <div key={rev.version} className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-background">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-sm text-foreground">{rev.versionLabel}</span>
                      <Badge variant={rev.status === 'published' ? 'default' : 'secondary'} className="capitalize">
                        {rev.status}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(rev.updatedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {rev.changeSummary || 'No summary provided'}
                    </p>
                  </div>
                  {rev.status !== 'published' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setRollbackTarget(rev)}
                      disabled={rollbackMutation.isPending}
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Rollback to v{rev.version}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <AlertDialog
        open={Boolean(rollbackTarget)}
        onOpenChange={(o) => !rollbackMutation.isPending && !o && setRollbackTarget(null)}
      >
        <AlertDialogContent className="bg-card border-border text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Roll back catalog to {rollbackTarget?.versionLabel}?</AlertDialogTitle>
            <AlertDialogDescription>
              This copies the patch from <strong>{rollbackTarget?.versionLabel}</strong> into a brand-new monotonic
              version (<strong>v{(published?.version ?? 0) + 1}</strong>), immediately refreshing all open Calculators
              and invalidating PDF caches.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rollbackMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (rollbackTarget) rollbackMutation.mutate(rollbackTarget.version);
              }}
              disabled={rollbackMutation.isPending}
            >
              {rollbackMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Rolling back...
                </>
              ) : (
                'Confirm Rollback'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmAction === 'publish'}
        onOpenChange={(o) => !publishMutation.isPending && !o && setConfirmAction(null)}
      >
        <AlertDialogContent className="bg-card border-border text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Publish catalog changes live?</AlertDialogTitle>
            <AlertDialogDescription>
              This publishes version <strong>v{(published?.version ?? 0) + 1}</strong> to all active users, updates live
              Calculator pricing, and invalidates cached PDFs.
              {changeSummary.trim() ? ` Release note: "${changeSummary.trim()}".` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={publishMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                publishMutation.mutate();
              }}
              disabled={publishMutation.isPending}
            >
              {publishMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Publishing...
                </>
              ) : (
                'Publish Live'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmAction === 'discard'}
        onOpenChange={(o) => !discardDraftMutation.isPending && !o && setConfirmAction(null)}
      >
        <AlertDialogContent className="bg-card border-border text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">Discard unpublished draft edits?</AlertDialogTitle>
            <AlertDialogDescription>
              All unsaved changes and any saved draft will be reverted back to the currently published catalog (
              <strong>{published?.versionLabel || 'live'}</strong>). This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={discardDraftMutation.isPending}>Keep Editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (savedDraft) {
                  discardDraftMutation.mutate();
                } else {
                  setEditedPatch(null);
                  setEditedSummary(null);
                  setConfirmAction(null);
                  toast.info('Unsaved edits reverted to published catalog.');
                }
              }}
              disabled={discardDraftMutation.isPending}
            >
              {discardDraftMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Discarding...
                </>
              ) : (
                'Discard Changes'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
