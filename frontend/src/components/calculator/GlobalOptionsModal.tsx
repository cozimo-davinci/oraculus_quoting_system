import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ResponsiveSelect } from '@/components/ui/responsive-select';
import { Sliders, CheckCircle2, AlertTriangle } from 'lucide-react';
import { capriColors, capriGlazingOptions, amalfiGlazingOptions } from '@sliding-doors/shared';
import { useQuoteStore, type GlobalOptionsPatch, type GlobalOptionsResult } from '@/app/store/quoteStore';
import { toast } from 'sonner';

interface GlobalOptionsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ALL_GLAZING_NAMES = Array.from(
  new Set([...capriGlazingOptions.map((g) => g.name), ...amalfiGlazingOptions.map((g) => g.name)])
);

export function GlobalOptionsModal({ open, onOpenChange }: GlobalOptionsModalProps) {
  const { optionTabs, applyGlobalOptions } = useQuoteStore();

  const [selectedTabIdsOverride, setSelectedTabIdsOverride] = useState<string[] | null>(null);
  const [lastResult, setLastResult] = useState<GlobalOptionsResult | null>(null);

  // Explicit field enable toggles so untouched specs are never overwritten
  const [enabled, setEnabled] = useState({
    projectType: false,
    exteriorColor: false,
    interiorColor: false,
    selectedGlazing: false,
    tuttonero: false,
    davinci: false,
    grillStyle: false,
    miniBlinds: false,
    hasRetractableScreen: false,
    discountRetractableScreen: false,
    includeNewConstructionInstall: false,
  });

  const [projectType, setProjectType] = useState<'renovation' | 'new'>('renovation');
  const [installationType, setInstallationType] = useState<'retrofit' | 'brick' | 'stud'>('retrofit');
  const [exteriorColor, setExteriorColor] = useState('Black');
  const [interiorColor, setInteriorColor] = useState('Standard White');
  const [selectedGlazing, setSelectedGlazing] = useState<string>('');
  const [tuttonero, setTuttonero] = useState(true);
  const [davinci, setDavinci] = useState(true);
  const [grillStyle, setGrillStyle] = useState<'none' | 'muntin' | 'georgian' | 'slimline' | 'sdl'>('none');
  const [miniBlinds, setMiniBlinds] = useState<'none' | 'white' | 'color'>('none');
  const [hasRetractableScreen, setHasRetractableScreen] = useState(true);
  const [discountRetractableScreen, setDiscountRetractableScreen] = useState(true);
  const [includeNewConstructionInstall, setIncludeNewConstructionInstall] = useState(true);
  const [isLongDistanceInstall, setIsLongDistanceInstall] = useState(false);
  const [installMarginPct, setInstallMarginPct] = useState(30);
  const [longDistanceRate, setLongDistanceRate] = useState(16);

  const allTabIds = optionTabs.map((t) => t.id);
  const selectedTabIds = selectedTabIdsOverride ?? allTabIds;

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSelectedTabIdsOverride(null);
      setLastResult(null);
    }
    onOpenChange(nextOpen);
  };

  const toggleField = (key: keyof typeof enabled) =>
    setEnabled((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleTab = (id: string) =>
    setSelectedTabIdsOverride((prev) => {
      const base = prev ?? allTabIds;
      return base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    });

  const anyFieldEnabled = Object.values(enabled).some(Boolean);

  const handleApply = () => {
    if (selectedTabIds.length === 0 || !anyFieldEnabled) return;

    const patch: GlobalOptionsPatch = {};
    if (enabled.projectType) {
      patch.projectType = projectType;
      if (projectType === 'renovation') patch.installationType = installationType;
    }
    if (enabled.exteriorColor) patch.exteriorColor = exteriorColor;
    if (enabled.interiorColor) patch.interiorColor = interiorColor;
    if (enabled.selectedGlazing) patch.selectedGlazing = selectedGlazing || null;
    if (enabled.tuttonero) patch.tuttonero = tuttonero;
    if (enabled.davinci) patch.davinci = davinci;
    if (enabled.grillStyle) patch.grillStyle = grillStyle;
    if (enabled.miniBlinds) patch.miniBlinds = miniBlinds;
    if (enabled.hasRetractableScreen) patch.hasRetractableScreen = hasRetractableScreen;
    if (enabled.discountRetractableScreen) patch.discountRetractableScreen = discountRetractableScreen;
    if (enabled.includeNewConstructionInstall) {
      patch.includeNewConstructionInstall = includeNewConstructionInstall;
      patch.isLongDistanceInstall = isLongDistanceInstall;
      patch.installMargin = installMarginPct / 100;
      patch.longDistanceRatePerSqft = longDistanceRate;
    }

    const res = applyGlobalOptions(selectedTabIds, patch);
    setLastResult(res);

    if (res.skipped.length === 0) {
      toast.success(`Global options applied to ${res.appliedCount} line item${res.appliedCount === 1 ? '' : 's'}`);
      handleOpenChange(false);
    } else {
      toast.warning(`Applied to ${res.appliedCount} item(s) with ${res.skipped.length} incompatible option(s) skipped`);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="bg-card border-border text-foreground w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-2xl max-h-[86dvh] rounded-2xl flex flex-col p-0 overflow-hidden">
        <DialogHeader className="p-4 sm:p-5 pr-14 sm:pr-16 border-b border-border bg-muted/40 shrink-0 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <Sliders className="w-5 h-5 text-primary" /> Global Options — Bulk Edit
          </DialogTitle>
          <DialogDescription>
            Check the options you want to update across selected doors. Unchecked options stay unchanged. Recorded as 1 undoable step.
          </DialogDescription>
        </DialogHeader>

        <div className="p-4 sm:p-5 min-h-0 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar space-y-5 flex-1">
          {/* Target Line Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Target Line Items ({selectedTabIds.length} / {optionTabs.length})
              </Label>
              <button
                type="button"
                onClick={() =>
                  setSelectedTabIdsOverride(selectedTabIds.length === optionTabs.length ? [] : allTabIds)
                }
                className="text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                {selectedTabIds.length === optionTabs.length ? 'Deselect All' : 'Select All'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {optionTabs.map((tab) => {
                const checked = selectedTabIds.includes(tab.id);
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => toggleTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      checked
                        ? 'bg-primary/10 border-primary text-primary'
                        : 'bg-background border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {tab.name} <span className="opacity-70">({tab.config.activeSeries})</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bulk Fields */}
          <div className="space-y-3">
            <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Options to Apply
            </Label>

            {/* Project Type */}
            <div className="p-3 rounded-xl border border-border bg-background space-y-2.5">
              <div className="flex items-center gap-2.5">
                <Checkbox checked={enabled.projectType} onCheckedChange={() => toggleField('projectType')} id="g-proj" />
                <Label htmlFor="g-proj" className="font-semibold cursor-pointer">Project Type</Label>
              </div>
              {enabled.projectType && (
                <div className="grid grid-cols-2 gap-2 pl-6">
                  <ResponsiveSelect
                    ariaLabel="Project Type"
                    value={projectType}
                    onValueChange={(val) => setProjectType(val as 'renovation' | 'new')}
                    triggerClassName="w-full text-sm"
                    options={[
                      { value: 'renovation', label: 'Renovation' },
                      { value: 'new', label: 'New Construction' },
                    ]}
                  />
                  {projectType === 'renovation' && (
                    <ResponsiveSelect
                      ariaLabel="Installation Type"
                      value={installationType}
                      onValueChange={(val) => setInstallationType(val as 'retrofit' | 'brick' | 'stud')}
                      triggerClassName="w-full text-sm"
                      options={[
                        { value: 'retrofit', label: 'Retrofit' },
                        { value: 'brick', label: 'Brick-to-Brick' },
                        { value: 'stud', label: 'Stud-to-Stud' },
                      ]}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Colors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-border bg-background space-y-2">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.exteriorColor} onCheckedChange={() => toggleField('exteriorColor')} id="g-ext" />
                  <Label htmlFor="g-ext" className="font-semibold cursor-pointer">Exterior Color</Label>
                </div>
                {enabled.exteriorColor && (
                  <ResponsiveSelect
                    ariaLabel="Exterior Color"
                    value={exteriorColor}
                    onValueChange={setExteriorColor}
                    triggerClassName="w-full text-sm"
                    options={capriColors.map((c) => ({ value: c.name, label: c.name }))}
                  />
                )}
              </div>

              <div className="p-3 rounded-xl border border-border bg-background space-y-2">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.interiorColor} onCheckedChange={() => toggleField('interiorColor')} id="g-int" />
                  <Label htmlFor="g-int" className="font-semibold cursor-pointer">Interior Color</Label>
                </div>
                {enabled.interiorColor && (
                  <ResponsiveSelect
                    ariaLabel="Interior Color"
                    value={interiorColor}
                    onValueChange={setInteriorColor}
                    triggerClassName="w-full text-sm"
                    options={capriColors.map((c) => ({ value: c.name, label: c.name }))}
                  />
                )}
              </div>
            </div>

            {/* Glazing */}
            <div className="p-3 rounded-xl border border-border bg-background space-y-2">
              <div className="flex items-center gap-2.5">
                <Checkbox checked={enabled.selectedGlazing} onCheckedChange={() => toggleField('selectedGlazing')} id="g-glaze" />
                <Label htmlFor="g-glaze" className="font-semibold cursor-pointer">Glazing Package</Label>
              </div>
              {enabled.selectedGlazing && (
                <ResponsiveSelect
                  ariaLabel="Glazing Package"
                  value={selectedGlazing}
                  onValueChange={setSelectedGlazing}
                  triggerClassName="w-full text-sm"
                  options={[
                    { value: '', label: 'Standard Double Glazed (Clear / 272)' },
                    ...ALL_GLAZING_NAMES.map((name) => ({ value: name, label: name })),
                  ]}
                />
              )}
            </div>

            {/* Packages */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-border bg-background flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.tuttonero} onCheckedChange={() => toggleField('tuttonero')} id="g-tn" />
                  <Label htmlFor="g-tn" className="font-semibold cursor-pointer">Tutto Nero</Label>
                </div>
                {enabled.tuttonero && <Switch checked={tuttonero} onCheckedChange={setTuttonero} />}
              </div>

              <div className="p-3 rounded-xl border border-border bg-background flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.davinci} onCheckedChange={() => toggleField('davinci')} id="g-dv" />
                  <Label htmlFor="g-dv" className="font-semibold cursor-pointer">DaVinci (Capri)</Label>
                </div>
                {enabled.davinci && <Switch checked={davinci} onCheckedChange={setDavinci} />}
              </div>
            </div>

            {/* Grills & Mini Blinds */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-border bg-background space-y-2">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.grillStyle} onCheckedChange={() => toggleField('grillStyle')} id="g-grill" />
                  <Label htmlFor="g-grill" className="font-semibold cursor-pointer">Grills</Label>
                </div>
                {enabled.grillStyle && (
                  <ResponsiveSelect
                    ariaLabel="Grills"
                    value={grillStyle}
                    onValueChange={(val) => setGrillStyle(val as typeof grillStyle)}
                    triggerClassName="w-full text-sm"
                    options={[
                      { value: 'none', label: 'No Grills' },
                      { value: 'muntin', label: 'Muntin' },
                      { value: 'georgian', label: 'Georgian' },
                      { value: 'slimline', label: 'Slimline' },
                      { value: 'sdl', label: 'Simulated Divided Lites' },
                    ]}
                  />
                )}
              </div>

              <div className="p-3 rounded-xl border border-border bg-background space-y-2">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.miniBlinds} onCheckedChange={() => toggleField('miniBlinds')} id="g-blinds" />
                  <Label htmlFor="g-blinds" className="font-semibold cursor-pointer">Mini Blinds</Label>
                </div>
                {enabled.miniBlinds && (
                  <ResponsiveSelect
                    ariaLabel="Mini Blinds"
                    value={miniBlinds}
                    onValueChange={(val) => setMiniBlinds(val as typeof miniBlinds)}
                    triggerClassName="w-full text-sm"
                    options={[
                      { value: 'none', label: 'None' },
                      { value: 'white', label: 'White' },
                      { value: 'color', label: 'Color' },
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Retractable Screen */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-border bg-background flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.hasRetractableScreen} onCheckedChange={() => toggleField('hasRetractableScreen')} id="g-scr" />
                  <Label htmlFor="g-scr" className="font-semibold cursor-pointer">Retractable Screen</Label>
                </div>
                {enabled.hasRetractableScreen && <Switch checked={hasRetractableScreen} onCheckedChange={setHasRetractableScreen} />}
              </div>

              <div className="p-3 rounded-xl border border-border bg-background flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Checkbox checked={enabled.discountRetractableScreen} onCheckedChange={() => toggleField('discountRetractableScreen')} id="g-scrd" />
                  <Label htmlFor="g-scrd" className="font-semibold cursor-pointer">Discount Screen</Label>
                </div>
                {enabled.discountRetractableScreen && <Switch checked={discountRetractableScreen} onCheckedChange={setDiscountRetractableScreen} />}
              </div>
            </div>

            {/* New Construction Installation */}
            <div className="p-3 rounded-xl border border-border bg-background space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    checked={enabled.includeNewConstructionInstall}
                    onCheckedChange={() => toggleField('includeNewConstructionInstall')}
                    id="g-nci"
                  />
                  <Label htmlFor="g-nci" className="font-semibold cursor-pointer">New Construction Installation</Label>
                </div>
                {enabled.includeNewConstructionInstall && (
                  <Switch checked={includeNewConstructionInstall} onCheckedChange={setIncludeNewConstructionInstall} />
                )}
              </div>
              {enabled.includeNewConstructionInstall && includeNewConstructionInstall && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pl-6 pt-1">
                  <div className="flex items-center justify-between border border-border rounded-lg px-2.5 py-1.5">
                    <span className="text-xs font-medium">Long-Distance</span>
                    <Switch checked={isLongDistanceInstall} onCheckedChange={setIsLongDistanceInstall} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">Gross Margin (%)</Label>
                    <Input
                      type="number"
                      min={5}
                      max={85}
                      value={installMarginPct}
                      onChange={(e) => setInstallMarginPct(Number(e.target.value) || 30)}
                      className="h-8 text-xs"
                    />
                  </div>
                  {isLongDistanceInstall && (
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Rate ($/sq ft)</Label>
                      <Input
                        type="number"
                        min={1}
                        max={500}
                        value={longDistanceRate}
                        onChange={(e) => setLongDistanceRate(Number(e.target.value) || 16)}
                        className="h-8 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Skip Report */}
          {lastResult && lastResult.skipped.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4" /> Skipped Incompatible Cross-Series Options
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-foreground/80">
                {lastResult.skipped.map((s, idx) => (
                  <li key={idx}>
                    <strong>{s.tabName}</strong> ({s.field}): {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter className="p-4 border-t border-border bg-muted/40 shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={handleApply} disabled={selectedTabIds.length === 0 || !anyFieldEnabled}>
            <CheckCircle2 className="w-4 h-4 mr-1.5" /> Apply to {selectedTabIds.length} Item{selectedTabIds.length === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
