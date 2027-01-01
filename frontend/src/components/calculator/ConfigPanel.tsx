import { useQuoteStore } from '../../app/store/quoteStore';
import { useActiveCatalog } from '../../app/hooks/useActiveCatalog';
import {
    calculateNewConstructionInstallPayout,
    type PanelsCount,
} from '@sliding-doors/shared';
import { ColorPicker } from './ColorModal';
import { SizeModal } from './SizeModal';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Hammer, PaintRoller, ArrowLeft, ArrowRight, TriangleAlert, Lightbulb, Minus, Plus, FileText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { WindowCloseButton } from '@/components/ui/window-action-button';

const TILE_SELECTED = 'bg-primary/10 dark:bg-primary/15 border-primary text-foreground shadow-xs';
const TILE_IDLE = 'bg-card border-border text-foreground hover:bg-accent/60 hover:border-primary/40';

export default function ConfigPanel({ isReadOnly = false }: { isReadOnly?: boolean }) {
    const config = useQuoteStore();
    const { catalog } = useActiveCatalog();
    const [limitModalOpen, setLimitModalOpen] = useState(false);
    const [limitDetails, setLimitDetails] = useState({ type: '', range: '', val: 0 });
    const projectTypeRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const ptEl = projectTypeRef.current as (HTMLDivElement & { inert?: boolean }) | null;
        if (ptEl) ptEl.inert = isReadOnly;
        const bodyEl = contentRef.current as (HTMLDivElement & { inert?: boolean }) | null;
        if (bodyEl) bodyEl.inert = isReadOnly;
    }, [isReadOnly]);

    const handleWidthBlur = () => {
        let minW = 48; let maxW = 98;
        if (config.panels === '3') { minW = 90; maxW = 142; }
        else if (config.panels === '4') { minW = 96; maxW = 192; }

        if (config.activeSeries === 'Amalfi') {
            if (config.panels === '2') { minW = 48; maxW = 144; }
            else if (config.panels === '3') { minW = 72; maxW = 216; }
            else if (config.panels === '4') { minW = 96; maxW = 288; }
        }

        if (config.customW < minW || config.customW > maxW) {
            setLimitDetails({ type: 'Width', range: `${minW} " to ${maxW}"`, val: config.customW });
            setLimitModalOpen(true);
            config.setCustomSize(Math.max(minW, Math.min(maxW, config.customW)), config.customH);
        }
    };

    const handleHeightBlur = () => {
        const minH = 75;
        const maxH = config.activeSeries === 'Amalfi' ? 120 : 98;

        if (config.customH < minH || config.customH > maxH) {
            setLimitDetails({ type: 'Height', range: `${minH} " to ${maxH}"`, val: config.customH });
            setLimitModalOpen(true);
            config.setCustomSize(config.customW, Math.max(minH, Math.min(maxH, config.customH)));
        }
    };

    return (
        <div className="space-y-6 animate-in slide-in-from-left duration-300 text-foreground">
            {/* Project Type */}
            <div ref={projectTypeRef} aria-disabled={isReadOnly} className={isReadOnly ? 'opacity-75 select-none' : undefined}>
            <Card className="p-4 sm:p-5 bg-muted/35 dark:bg-background/60 border border-border rounded-xl shadow-2xs">
                <h2 className="text-base sm:text-lg font-bold mb-4 border-b border-border pb-2 text-primary flex items-center">
                    <Hammer className="mr-2 h-5 w-5" /> Project Type
                </h2>
                <div className="grid grid-cols-2 gap-3">
                    <button
                        type="button"
                        onClick={() => config.setProjectType('new')}
                        className={`cursor-pointer rounded-xl p-4 text-center border transition-all ${config.projectType === 'new' ? TILE_SELECTED : TILE_IDLE}`}
                    >
                        <Hammer className="mx-auto h-6 w-6 mb-2 text-primary" />
                        <span className="block font-bold text-sm text-foreground">New Construction</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => config.setProjectType('renovation')}
                        className={`cursor-pointer rounded-xl p-4 text-center border transition-all ${config.projectType === 'renovation' ? TILE_SELECTED : TILE_IDLE}`}
                    >
                        <PaintRoller className="mx-auto h-6 w-6 mb-2 text-primary" />
                        <span className="block font-bold text-sm text-foreground">Renovation</span>
                    </button>
                </div>
            </Card>
            </div>

            {/* Config Tabs (Available for both Renovation & New Construction — interactive even in read-only mode) */}
            <div className="flex border-b border-border">
                <button
                    type="button"
                    onClick={() => config.setTab(undefined, 'door', undefined)}
                    className={`flex-1 py-2 text-sm font-bold border-b-2 transition-colors cursor-pointer ${config.configSubTab === 'door' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                    Door
                </button>
                <button
                    type="button"
                    onClick={() => config.setTab(undefined, 'install', undefined)}
                    className={`flex-1 py-2 text-sm font-bold border-b-2 transition-colors cursor-pointer ${config.configSubTab === 'install' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                    Installation
                </button>
            </div>

            <div ref={contentRef} aria-disabled={isReadOnly} className={isReadOnly ? 'opacity-75 select-none' : undefined}>
            {/* Door Content */}
            {config.configSubTab === 'door' && (
                <div className="space-y-6">
                    {/* Door Style */}
                    <div>
                        <label className="block text-sm font-bold mb-3 text-muted-foreground">Door Style</label>
                        <div className="grid grid-cols-3 gap-3">
                            {['2', '3', '4'].map((p) => (
                                <button
                                    type="button"
                                    key={p}
                                    onClick={() => config.setPanels(p as PanelsCount)}
                                    className={`cursor-pointer rounded-xl p-3 text-center border transition-all ${config.panels === p ? TILE_SELECTED : TILE_IDLE}`}
                                >
                                    <span className="block text-2xl mb-0.5 text-primary font-bold">{p}</span>
                                    <span className="text-xs uppercase font-semibold text-muted-foreground">Panel</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Operation (Hidden for 4 panel) */}
                    {config.panels !== '4' && (
                        <div>
                            <label className="block text-sm font-bold mb-3 text-muted-foreground">Operation Side</label>
                            <div className="grid grid-cols-2 gap-3">
                                <button
                                    type="button"
                                    onClick={() => config.setOperation('left')}
                                    className={`cursor-pointer rounded-xl p-3 flex items-center justify-center gap-2 border transition-all ${config.operation === 'left' ? TILE_SELECTED : TILE_IDLE}`}
                                >
                                    <ArrowLeft className="h-4 w-4 text-primary" /> <span className="text-sm font-semibold text-foreground">Left</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => config.setOperation('right')}
                                    className={`cursor-pointer rounded-xl p-3 flex items-center justify-center gap-2 border transition-all ${config.operation === 'right' ? TILE_SELECTED : TILE_IDLE}`}
                                >
                                    <span className="text-sm font-semibold text-foreground">Right</span> <ArrowRight className="h-4 w-4 text-primary" />
                                </button>
                            </div>
                        </div>
                    )}
                    {config.panels === '4' && (
                        <div className="text-center text-sm text-muted-foreground italic bg-muted/50 border border-border p-2.5 rounded-lg">
                            4-Panel doors open from the center (Bi-Part).
                        </div>
                    )}

                    {/* Dimensions Mode */}
                    <div className="flex items-center justify-between pt-4 border-t border-border">
                        <span className="text-sm font-bold text-muted-foreground">Dimensions Mode</span>
                        <div className="flex items-center gap-2.5">
                            <span className={`text-xs font-semibold uppercase tracking-wider ${!config.isCustom ? 'text-primary' : 'text-muted-foreground'}`}>Standard</span>
                            <Switch
                                checked={config.isCustom}
                                onCheckedChange={(checked) => config.setIsCustom(checked)}
                                aria-label="Toggle custom dimensions"
                            />
                            <span className={`text-xs font-semibold uppercase tracking-wider ${config.isCustom ? 'text-primary' : 'text-muted-foreground'}`}>Custom</span>
                        </div>
                    </div>

                    {/* Size Inputs */}
                    {config.isCustom ? (
                        <div className="grid grid-cols-2 gap-4 animate-in fade-in">
                            <div>
                                <label className="block text-sm font-bold mb-2 text-primary">Width (in)</label>
                                <input
                                    type="number"
                                    value={config.customW}
                                    onChange={(e) => config.setCustomSize(parseFloat(e.target.value) || 0, config.customH)}
                                    onBlur={handleWidthBlur}
                                    className="w-full bg-background border border-input rounded-lg p-3 text-base sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 focus:border-primary transition-colors"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-bold mb-2 text-primary">Height (in)</label>
                                <input
                                    type="number"
                                    value={config.customH}
                                    onChange={(e) => config.setCustomSize(config.customW, parseFloat(e.target.value) || 0)}
                                    onBlur={handleHeightBlur}
                                    className="w-full bg-background border border-input rounded-lg p-3 text-base sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 focus:border-primary transition-colors"
                                />
                            </div>
                        </div>
                    ) : (
                        <div className="animate-in fade-in">
                            <label className="block text-sm font-bold mb-3 text-muted-foreground">Select Standard Size</label>
                            <SizeModal />
                        </div>
                    )}

                    {/* Colors */}
                    <div className="grid grid-cols-2 gap-4 pt-4 border-t border-border">
                        <ColorPicker type="exterior" />
                        <ColorPicker type="interior" />
                    </div>

                    {/* Quantity & Frame Depth */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-border">
                        <div>
                            <label className="block text-sm font-bold mb-3 text-muted-foreground">Door Quantity</label>
                            <div className="flex items-center gap-3 bg-muted/40 border border-border rounded-xl p-1.5 w-fit">
                                <button
                                    type="button"
                                    onClick={() => config.setDoorQuantity(config.doorQuantity - 1)}
                                    disabled={config.doorQuantity <= 1}
                                    className="p-2 rounded-lg bg-card border border-border hover:bg-accent disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-foreground cursor-pointer"
                                    aria-label="Decrease quantity"
                                >
                                    <Minus className="w-4 h-4" />
                                </button>
                                <span className="font-bold text-xl text-primary w-8 text-center font-mono">{config.doorQuantity}</span>
                                <button
                                    type="button"
                                    onClick={() => config.setDoorQuantity(config.doorQuantity + 1)}
                                    className="p-2 rounded-lg bg-card border border-border hover:bg-accent transition-colors text-primary cursor-pointer"
                                    aria-label="Increase quantity"
                                >
                                    <Plus className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        {config.activeSeries === 'Amalfi' && (
                            <div>
                                <label className="block text-sm font-bold mb-3 text-muted-foreground">Frame Depth</label>
                                <div className="grid grid-cols-2 gap-2 h-[48px]">
                                    <button
                                        type="button"
                                        onClick={() => config.setFrameDepth(5.875)}
                                        className={`cursor-pointer rounded-xl font-bold text-sm border transition-all ${config.frameDepth === 5.875 ? TILE_SELECTED : TILE_IDLE}`}
                                    >
                                        5 7/8&quot;
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => config.setFrameDepth(7.875)}
                                        className={`cursor-pointer rounded-xl font-bold text-sm border transition-all ${config.frameDepth === 7.875 ? TILE_SELECTED : TILE_IDLE}`}
                                    >
                                        7 7/8&quot;
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Order Notes (Read-view - Editable via Header Customer button) */}
                    {config.notes && (
                        <div className="pt-4 border-t border-border animate-in fade-in">
                            <label className="flex items-center text-sm font-bold mb-2 text-primary">
                                <FileText className="h-4 w-4 mr-2" /> Order Notes
                            </label>
                            <div className="p-4 rounded-xl bg-muted/40 border border-border">
                                <p className="text-foreground text-sm whitespace-pre-wrap leading-relaxed">{config.notes}</p>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Installation (Renovation) */}
            {config.configSubTab === 'install' && config.projectType === 'renovation' && (
                <div className="space-y-4 animate-in fade-in">
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                        {(['retrofit', 'brick', 'stud'] as const).map((type) => {
                            const seriesInstallTable =
                                config.activeSeries === 'Amalfi'
                                    ? catalog.amalfiInstallPrices
                                    : catalog.capriInstallPrices;
                            const rawPrice = seriesInstallTable[config.panels][type] || 0;
                            const displayPrice = rawPrice * catalog.rates.renovationMarkup;

                            return (
                                <button
                                    type="button"
                                    key={type}
                                    onClick={() => config.setInstallationType(type)}
                                    className={`cursor-pointer rounded-xl p-3 border transition-all flex flex-col items-center justify-center gap-1.5 text-center ${config.installationType === type ? TILE_SELECTED : TILE_IDLE}`}
                                >
                                    <span className="text-xs sm:text-sm font-semibold text-foreground leading-tight">
                                        {type === 'stud' ? 'Stud to Stud' : type === 'brick' ? 'Brick to Brick' : 'Retrofit'}
                                    </span>
                                    <span className="text-xs font-bold font-mono text-primary">+${displayPrice.toFixed(2)}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="text-xs sm:text-sm p-3.5 bg-amber-500/10 border border-amber-500/35 rounded-xl text-amber-900 dark:text-amber-200">
                        <span className="font-bold">Note:</span> Retrofit installation disables Extension options.
                    </div>
                </div>
            )}

            {/* Installation (New Construction — Optional Tiered or Long-Distance) */}
            {config.configSubTab === 'install' && config.projectType === 'new' && (() => {
                const margin = Math.min(0.85, Math.max(0.05, Number(config.installMargin ?? catalog.rates.newConstructionDefaultMargin)));
                const rawPayout = calculateNewConstructionInstallPayout(config, catalog);
                const retailInstall = rawPayout / (1 - margin);

                return (
                    <div className="space-y-4 animate-in fade-in">
                        <Card className="p-4 sm:p-5 bg-muted/35 dark:bg-background/60 border border-border rounded-xl space-y-4 shadow-2xs">
                            <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                    <h3 className="font-bold text-foreground">Include New Construction Installation</h3>
                                    <p className="text-xs text-muted-foreground">Optional installation pricing for New Construction orders.</p>
                                </div>
                                <Switch
                                    checked={Boolean(config.includeNewConstructionInstall)}
                                    onCheckedChange={(checked) => config.setIncludeNewConstructionInstall(checked)}
                                />
                            </div>

                            {config.includeNewConstructionInstall && (
                                <div className="space-y-4 pt-3 border-t border-border">
                                    <div className="grid grid-cols-2 gap-3">
                                        <button
                                            type="button"
                                            onClick={() => config.setLongDistanceInstall(false)}
                                            className={`cursor-pointer rounded-xl p-3 text-left border transition-all ${!config.isLongDistanceInstall ? TILE_SELECTED : TILE_IDLE}`}
                                        >
                                            <span className="block text-sm font-bold text-foreground">Standard Tiered</span>
                                            <span className="text-xs text-muted-foreground">5&apos; $280 / 6&apos; $296 / 8&apos; $352 + overage</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => config.setLongDistanceInstall(true)}
                                            className={`cursor-pointer rounded-xl p-3 text-left border transition-all ${config.isLongDistanceInstall ? TILE_SELECTED : TILE_IDLE}`}
                                        >
                                            <span className="block text-sm font-bold text-foreground">Long-Distance</span>
                                            <span className="text-xs text-muted-foreground">Custom $/sq ft (incl. transom &amp; sidelites)</span>
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-2 gap-4">
                                        <div>
                                            <label className="block text-xs font-bold mb-1.5 text-muted-foreground">Gross Margin (%)</label>
                                            <input
                                                type="number"
                                                min={5}
                                                max={85}
                                                step={1}
                                                value={Math.round(margin * 100)}
                                                onChange={(e) => {
                                                    const pct = parseFloat(e.target.value);
                                                    if (Number.isFinite(pct)) config.setInstallMargin(pct / 100);
                                                }}
                                                className="w-full bg-background border border-input rounded-lg p-2.5 text-base sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 focus:border-primary"
                                            />
                                        </div>

                                        {config.isLongDistanceInstall && (
                                            <div>
                                                <label className="block text-xs font-bold mb-1.5 text-muted-foreground">Rate ($ / sq ft)</label>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={500}
                                                    step={1}
                                                    value={config.longDistanceRatePerSqft ?? 16}
                                                    onChange={(e) => {
                                                        const rate = parseFloat(e.target.value);
                                                        if (Number.isFinite(rate)) config.setLongDistanceRatePerSqft(rate);
                                                    }}
                                                    className="w-full bg-background border border-input rounded-lg p-2.5 text-base sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 focus:border-primary"
                                                />
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-background border border-border text-xs">
                                        <div>
                                            <span className="text-muted-foreground block">Installer Payout / Door</span>
                                            <span className="font-bold font-mono text-foreground">${rawPayout.toFixed(2)}</span>
                                        </div>
                                        <div className="text-right">
                                            <span className="text-muted-foreground block">Retail Install / Door (÷ {(1 - margin).toFixed(2)})</span>
                                            <span className="font-bold font-mono text-primary text-sm">+${retailInstall.toFixed(2)}</span>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </Card>
                    </div>
                );
            })()}
            </div>

            <Dialog open={limitModalOpen} onOpenChange={setLimitModalOpen}>
                <DialogContent className="p-0 bg-card border border-destructive/40 rounded-2xl shadow-2xl overflow-hidden flex flex-col w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-md gap-0 [&>button]:hidden text-foreground">
                    <div className="p-4 sm:p-5 border-b border-destructive/25 flex justify-between items-center gap-3 bg-destructive/10 shrink-0">
                        <DialogTitle className="text-lg sm:text-xl text-destructive font-bold m-0 leading-none flex items-center gap-2 min-w-0">
                            <TriangleAlert className="w-5 h-5 text-destructive shrink-0" /> Size Limit Reached
                        </DialogTitle>
                        <WindowCloseButton onClick={() => setLimitModalOpen(false)} aria-label="Close limit warning" />
                    </div>

                    <div className="p-5 sm:p-6 text-center space-y-4 bg-card">
                        <p className="text-muted-foreground text-sm sm:text-base">
                            Please use proper sizing in range <strong className="text-foreground">{limitDetails.range}</strong> for {limitDetails.type}.
                        </p>

                        <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 text-left flex gap-3 items-start">
                            <Lightbulb className="text-amber-600 dark:text-amber-400 w-5 h-5 shrink-0 mt-0.5" />
                            <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
                                Sizes outside the specified range for {config.panels}-panel {config.activeSeries} doors cannot be calculated and do not include a warranty.
                            </p>
                        </div>

                        <Button variant="destructive" onClick={() => setLimitModalOpen(false)} className="w-fit h-10 px-8 mx-auto font-semibold">
                            Understood
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
