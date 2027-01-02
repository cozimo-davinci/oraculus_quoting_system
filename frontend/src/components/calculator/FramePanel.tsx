import { useEffect, useRef, useState } from 'react';
import { useQuoteStore } from '../../app/store/quoteStore';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Check, Maximize, Grid } from 'lucide-react';
import {
    capriCatalog,
    amalfiCatalog,
    capriGlazingOptions as glazingOptions,
    amalfiGlazingOptions,
    getBrickmoldCost,
    getGlazingCost,
    getJambExtensionOptions,
    getAmalfiExtensionCost,
    getTransomCost,
    computeRso,
    resolveSideliteDimensions,
    promoteLegacySideliteSqftToInches,
    formatArchitecturalInches,
    parseGlazingSpec,
    getGlazingDisplayTitle,
    getGlazingVariantGroup,
    isGlazingOptionSelected,
    type PanelsCount,
} from '@sliding-doors/shared';
import { GlazingModal } from './GlazingModal';
import { GlazingVariantPills } from './GlazingVariantPills';
import { useActiveCatalog } from '@/app/hooks/useActiveCatalog';

const { standardSizes, capriShapedTransoms } = capriCatalog;
const amalfiPrices = amalfiCatalog;

const SECTION_CARD = 'p-4 sm:p-5 bg-muted/35 dark:bg-background/60 border border-border rounded-xl shadow-2xs';
const TILE_SELECTED = 'bg-primary/10 dark:bg-primary/15 border-primary text-foreground shadow-xs';
const TILE_IDLE = 'bg-card border-border text-foreground hover:bg-accent/60 hover:border-primary/40';
const SEG_ACTIVE = 'bg-primary text-primary-foreground shadow-xs';
const SEG_IDLE = 'text-muted-foreground hover:text-foreground hover:bg-accent/60';

const brickmoldNames: Record<string, string> = {
    '0': 'None',
    'flush': 'Flush Brickmold',
    '5_8': '5/8" Brickmold',
    '1': '1" Brickmold',
    '1_3_16': '1 3/16" Brickmold',
    '1_half': '1 1/2" Brickmold',
    '2': '2" Brickmold',
    '3': '3" Brickmold',
};

export default function FramePanel({ isReadOnly = false }: { isReadOnly?: boolean }) {
    const config = useQuoteStore();
    const { catalog } = useActiveCatalog();
    const [glazingModal, setGlazingModal] = useState<{ isOpen: boolean; category: 1 | 2 }>({ isOpen: false, category: 1 });
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const el = contentRef.current as (HTMLDivElement & { inert?: boolean }) | null;
        if (el) el.inert = isReadOnly;
    }, [isReadOnly]);
    const [transomTypeTab, setTransomTypeTab] = useState<'rectangular' | 'shaped'>(
        config.transomShape && config.transomShape !== 'rectangular' ? 'shaped' : 'rectangular'
    );
    const activeDoorH = config.isCustom ? config.customH : config.standardH;
    const sideliteResolved = resolveSideliteDimensions(config, activeDoorH);
    const sideliteDisplayW =
        config.sideliteWidthInches !== undefined
            ? config.sideliteWidthInches
            : promoteLegacySideliteSqftToInches(config.sideliteSize, config.activeSeries, activeDoorH);
    const [sideliteWidthDraft, setSideliteWidthDraft] = useState<string>(String(sideliteDisplayW));

    useEffect(() => {
        setSideliteWidthDraft(String(sideliteDisplayW));
    }, [sideliteDisplayW, config.activeOptionTabId]);

    useEffect(() => {
        setTransomTypeTab(
            config.transomShape && config.transomShape !== 'rectangular' ? 'shaped' : 'rectangular'
        );
    }, [config.transomShape, config.activeOptionTabId]);

    return (
        <div className="space-y-6 animate-in slide-in-from-right duration-300 text-foreground">
            {/* Sub Tabs */}
            <div className="flex border-b border-border mb-6 overflow-x-auto custom-scrollbar">
                {(
                    [
                        { id: 'ext', label: 'Extensions' },
                        { id: 'transom', label: 'Transom' },
                        { id: 'glazing', label: 'Glazing' },
                        { id: 'sidelites', label: 'Sidelites' },
                    ] as const
                ).map((t) => (
                    <button
                        type="button"
                        key={t.id}
                        onClick={() => config.setTab(undefined, undefined, t.id)}
                        className={`flex-1 whitespace-nowrap px-2.5 py-2 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
                            config.frameSubTab === t.id
                                ? 'border-primary text-primary'
                                : 'border-transparent text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            <div ref={contentRef} aria-disabled={isReadOnly} className={isReadOnly ? 'opacity-75 select-none' : undefined}>
            {/* EXTENSIONS */}
            {config.frameSubTab === 'ext' && (
                <div className="space-y-6 animate-in fade-in">
                    <Card className={`${SECTION_CARD} space-y-4`}>
                        <div className="flex items-center gap-2 mb-1 text-primary">
                            <Maximize className="h-5 w-5" />
                            <h3 className="font-bold">Brickmold</h3>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {Object.entries(brickmoldNames).map(([key, name]) => {
                                const isPainted = config.exteriorColor !== 'Standard White';
                                const activeW = config.isCustom ? config.customW : config.standardW;
                                const activeH = config.isCustom ? config.customH : config.standardH;
                                const isRenovation = config.projectType === 'renovation';
                                const isRetrofit = isRenovation && config.installationType === 'retrofit';
                                const rawPrice = getBrickmoldCost(config.activeSeries, key, isPainted, activeW, activeH, config.panels, catalog);
                                const markup = isRenovation ? catalog.rates.renovationMarkup : 1;
                                const displayPrice = isRetrofit ? 0 : rawPrice * markup;
                                const isSelected = config.brickmold === key;

                                return (
                                    <button
                                        type="button"
                                        key={key}
                                        onClick={() => config.setBrickmold(key)}
                                        className={`cursor-pointer rounded-xl p-3 border transition-all flex items-center justify-between text-left ${isSelected ? TILE_SELECTED : TILE_IDLE}`}
                                    >
                                        <div className="flex flex-col">
                                            <span className="text-sm font-semibold text-foreground">{name}</span>
                                            {displayPrice > 0 && (
                                                <span className="text-xs font-bold font-mono text-primary">+${displayPrice.toFixed(2)}</span>
                                            )}
                                        </div>
                                        {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                                    </button>
                                );
                            })}
                        </div>
                    </Card>

                    <Card className={`${SECTION_CARD} space-y-4`}>
                        <div className="flex items-center gap-2 mb-1 text-primary">
                            <Maximize className="h-5 w-5 rotate-90" />
                            <h3 className="font-bold">
                                {config.activeSeries === 'Amalfi' ? 'Wood, Sill & Drywall Extensions' : 'Jamb Extensions'}
                            </h3>
                        </div>
                        <Select value={String(config.jambExtension)} onValueChange={(val) => config.setJambExtension(val)}>
                            <SelectTrigger className="w-full bg-background border-input text-foreground">
                                <SelectValue placeholder="Select Jamb Extension" />
                            </SelectTrigger>
                            <SelectContent className="bg-popover border-border text-popover-foreground">
                                {getJambExtensionOptions(config.activeSeries).map((opt) => {
                                    let displayLabel = opt.label;
                                    if (config.activeSeries === 'Amalfi' && opt.value !== '0') {
                                        const activeW = config.isCustom ? config.customW : config.standardW;
                                        const activeH = config.isCustom ? config.customH : config.standardH;
                                        const cost = getAmalfiExtensionCost(opt.value, activeW, activeH, config.panels);
                                        const isRenovation = config.projectType === 'renovation';
                                        const isRetrofit = isRenovation && config.installationType === 'retrofit';
                                        const markup = isRenovation ? catalog.rates.renovationMarkup : 1;
                                        const displayPrice = isRetrofit ? 0 : cost * markup;

                                        if (displayPrice > 0) {
                                            displayLabel += ` (+$${displayPrice.toFixed(2)})`;
                                        }
                                    }
                                    return (
                                        <SelectItem key={opt.value} value={opt.value}>
                                            {displayLabel}
                                        </SelectItem>
                                    );
                                })}
                            </SelectContent>
                        </Select>
                    </Card>
                </div>
            )}

            {/* TRANSOM */}
            {config.frameSubTab === 'transom' && (
                <div className="space-y-6 animate-in fade-in">
                    {/* Transom Type Toggle */}
                    <div className="flex p-1 bg-muted/60 rounded-xl border border-border mb-4 relative z-10 gap-1">
                        <button
                            type="button"
                            onClick={() => {
                                setTransomTypeTab('rectangular');
                                config.setTransomShape('rectangular');
                            }}
                            className={`flex-1 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-lg transition-all cursor-pointer ${
                                transomTypeTab === 'rectangular' ? SEG_ACTIVE : SEG_IDLE
                            }`}
                        >
                            Rectangular Transom
                        </button>
                        <button
                            type="button"
                            onClick={() => setTransomTypeTab('shaped')}
                            className={`flex-1 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-lg transition-all cursor-pointer ${
                                transomTypeTab === 'shaped' ? SEG_ACTIVE : SEG_IDLE
                            }`}
                        >
                            Shaped Transoms
                        </button>
                    </div>

                    {transomTypeTab === 'rectangular' ? (() => {
                        const rectHeight = Number(config.transomHeightInches || 0);
                        const rso = computeRso(config);
                        const rectSqft = rectHeight > 0 ? Math.ceil((rso.transomW * rectHeight) / 144) : 0;
                        const transomScale = config.projectType === 'renovation' ? catalog.rates.renovationMarkup : 1;
                        const baseCost = rectSqft > 0 ? getTransomCost(rectSqft, 'base', false, false, false, catalog) : 0;
                        const loe366Diff = rectSqft > 0 ? Math.round((getTransomCost(rectSqft, 'loe366', false, false, false, catalog) - baseCost) * transomScale) : 0;
                        const loei89Diff = rectSqft > 0 ? Math.round((getTransomCost(rectSqft, 'loei89', false, false, false, catalog) - baseCost) * transomScale) : 0;
                        const tripleDiff = rectSqft > 0 ? Math.round((getTransomCost(rectSqft, 'triple', false, false, false, catalog) - baseCost) * transomScale) : 0;

                        return (
                            <>
                                <Card className={`${SECTION_CARD} space-y-5`}>
                                    <div className="flex justify-between items-start gap-3">
                                        <div className="min-w-0">
                                            <h3 className="font-bold text-primary">Transom Height (Inches)</h3>
                                            <p className="text-xs text-muted-foreground mt-0.5">
                                                {rectHeight > 0
                                                    ? `${formatArchitecturalInches(rso.transomW)} W × ${formatArchitecturalInches(rectHeight)} H = ${rectSqft} sq ft`
                                                    : 'Set height between 10" and 48" to include a rectangular transom.'}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            {rectHeight > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        config.setTransomHeightInches(0);
                                                        config.setTransomSize(0);
                                                    }}
                                                    className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-card border border-border hover:bg-accent text-foreground cursor-pointer transition-colors"
                                                >
                                                    None
                                                </button>
                                            )}
                                            <span className="text-xl sm:text-2xl font-bold font-mono text-foreground">
                                                {rectHeight > 0 ? `${rectHeight}"` : 'Off'}
                                            </span>
                                        </div>
                                    </div>

                                    <Slider
                                        value={[rectHeight]}
                                        min={0}
                                        max={48}
                                        step={0.5}
                                        onValueChange={(val) => {
                                            const h = val[0];
                                            config.setTransomHeightInches(h > 0 && h < 10 ? 10 : h);
                                            config.setTransomSize(0);
                                        }}
                                        className="mb-2"
                                    />
                                    <div className="flex justify-between text-xs text-muted-foreground">
                                        <span>None (0&quot;)</span>
                                        <span>10&quot; – 48&quot; (0.5&quot; steps)</span>
                                    </div>

                                    {rectSqft > 28 && (
                                        <div className="text-xs p-3 rounded-xl bg-primary/10 border border-primary/30 text-foreground">
                                            Exceeds standard 28 sq ft table ({rectSqft} sq ft): priced using linear extrapolation (+$70/sq ft base).
                                        </div>
                                    )}

                                    {config.sideliteQuantity > 0 && rectHeight > 0 && (
                                        <div className="pt-4 border-t border-border space-y-2.5">
                                            <Label className="text-muted-foreground text-xs font-bold uppercase tracking-wider">
                                                Transom Width Span
                                            </Label>
                                            <div className="grid grid-cols-2 gap-3">
                                                <button
                                                    type="button"
                                                    onClick={() => config.setTransomSpan('door-only')}
                                                    className={`cursor-pointer py-2.5 px-3 text-xs font-bold rounded-xl border transition-all ${
                                                        (config.transomSpan || 'door-only') === 'door-only' ? TILE_SELECTED : TILE_IDLE
                                                    }`}
                                                >
                                                    Door Only ({formatArchitecturalInches(rso.activeW)})
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => config.setTransomSpan('full-unit')}
                                                    className={`cursor-pointer py-2.5 px-3 text-xs font-bold rounded-xl border transition-all ${
                                                        config.transomSpan === 'full-unit' ? TILE_SELECTED : TILE_IDLE
                                                    }`}
                                                >
                                                    Full Unit + Sidelites ({formatArchitecturalInches(rso.totalUnitW)})
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </Card>

                                {rectHeight > 0 && (
                                    <Card className={`${SECTION_CARD} space-y-5`}>
                                        <h3 className="font-bold text-primary">Transom Options</h3>

                                        <div className="space-y-3.5">
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                <Label className="text-foreground font-semibold">Glass Type</Label>
                                                <Select
                                                    value={config.transomGlass}
                                                    onValueChange={(val) =>
                                                        config.setTransomGlass(val as 'base' | 'loe366' | 'loei89' | 'triple')
                                                    }
                                                >
                                                    <SelectTrigger className="w-full sm:w-[220px] bg-background border-input text-foreground">
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent className="bg-popover border-border text-popover-foreground">
                                                        <SelectItem value="base">Standard Low-E</SelectItem>
                                                        <SelectItem value="loe366">Low-E 366 (+${loe366Diff})</SelectItem>
                                                        <SelectItem value="loei89">Low-E i89 (+${loei89Diff})</SelectItem>
                                                        <SelectItem value="triple">Triple Glazed (+${tripleDiff})</SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            </div>

                                            <div className="flex items-center justify-between p-3 bg-card border border-border rounded-xl">
                                                <Label className="text-foreground font-medium">Privacy Glass</Label>
                                                <Switch
                                                    checked={config.transomPrivacy}
                                                    onCheckedChange={() => config.toggleTransomPrivacy()}
                                                />
                                            </div>

                                            <div className="flex items-center justify-between p-3 bg-card border border-border rounded-xl gap-3">
                                                <div className="flex flex-col">
                                                    <Label className="text-foreground font-medium">Split Transom</Label>
                                                    <span className="text-[11px] text-muted-foreground">Evenly split to match door panels</span>
                                                </div>
                                                <Switch
                                                    checked={config.transomSplit}
                                                    onCheckedChange={() => config.toggleTransomSplit()}
                                                />
                                            </div>
                                        </div>
                                    </Card>
                                )}
                            </>
                        );
                    })() : (
                        <div className="space-y-6 animate-in fade-in-up">
                            <Card className={`${SECTION_CARD} overflow-hidden`}>
                                <div className="flex justify-between items-center mb-4">
                                    <div>
                                        <h3 className="font-bold text-primary text-base sm:text-lg">Select Shape</h3>
                                        <p className="text-xs text-muted-foreground mt-0.5">
                                            Pricing dynamically adapts to your configuration.
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
                                    {Object.keys(
                                        config.activeSeries === 'Amalfi'
                                            ? amalfiPrices.amalfiShapedTransoms.shapes
                                            : capriShapedTransoms.shapes
                                    ).map((shapeKey) => {
                                        const shapeName = shapeKey
                                            .replace(/([A-Z])/g, ' $1')
                                            .replace(/^./, (str) => str.toUpperCase());
                                        const isSelected = config.transomShape === shapeKey;

                                        return (
                                            <div
                                                key={shapeKey}
                                                onClick={() => {
                                                    if (config.transomSize === 0) config.setTransomSize(4);
                                                    config.setTransomShape(shapeKey);
                                                }}
                                                className={`relative cursor-pointer group rounded-2xl border-2 transition-all duration-200 overflow-hidden flex flex-col ${
                                                    isSelected
                                                        ? 'border-primary bg-primary/10 shadow-xs'
                                                        : 'border-border bg-card hover:border-primary/40 hover:bg-accent/50'
                                                }`}
                                            >
                                                <div className="h-24 sm:h-28 w-full bg-muted/40 relative flex items-center justify-center p-3">
                                                    <img
                                                        src={`/images/${shapeKey.replace(/([A-Z])/g, '_$1').toLowerCase()}.png`}
                                                        alt={shapeName}
                                                        className={`max-h-full max-w-full w-full h-full object-contain rounded-lg transition-transform duration-300 ${
                                                            isSelected ? 'scale-105' : 'opacity-80 group-hover:opacity-100 group-hover:scale-105'
                                                        }`}
                                                        onError={(e) => {
                                                            (e.target as HTMLImageElement).src =
                                                                'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9InJnYigxMjAsMTIwLDEyMCkiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJNMyAyMXYtMmgtMnYyaDE4di0yaC0ydiAyTTEyIDN2MThtLTktOWgxOG0tOS05YTEwIDEwIDAgMCAwLTEwIDEwbTEwLTEwaDEwIi8+PC9zdmc+';
                                                        }}
                                                    />
                                                </div>
                                                <div
                                                    className={`p-3 text-center border-t transition-colors ${
                                                        isSelected ? 'border-primary/30 bg-primary/10' : 'border-border'
                                                    }`}
                                                >
                                                    <h4 className={`font-bold text-xs sm:text-sm ${isSelected ? 'text-primary' : 'text-foreground'}`}>
                                                        {shapeName}
                                                    </h4>
                                                </div>

                                                {isSelected && (
                                                    <div className="absolute top-2.5 right-2.5 bg-primary text-primary-foreground rounded-full p-1 shadow-xs">
                                                        <Check className="w-3 h-3" />
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </Card>

                            {/* Leg Height Controls */}
                            {['extendedArch', 'extendedCord', 'cord', 'trapezoid'].includes(config.transomShape) && (
                                <Card className={`${SECTION_CARD} space-y-4`}>
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <h4 className="font-bold text-primary text-sm">Vertical Leg Height</h4>
                                        <div className="flex bg-muted/60 rounded-lg border border-border p-0.5 gap-0.5">
                                            <button
                                                type="button"
                                                onClick={() => config.setTransomLegMode('percent')}
                                                className={`px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                                                    config.transomLegMode === 'percent' ? SEG_ACTIVE : SEG_IDLE
                                                }`}
                                            >
                                                Percentage
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => config.setTransomLegMode('inches')}
                                                className={`px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                                                    config.transomLegMode === 'inches' ? SEG_ACTIVE : SEG_IDLE
                                                }`}
                                            >
                                                Inches
                                            </button>
                                        </div>
                                    </div>

                                    {config.transomLegMode === 'percent' ? (
                                        <div className="flex flex-col gap-2">
                                            <div className="flex justify-between items-center">
                                                <Label className="text-muted-foreground text-xs">Proportion</Label>
                                                <span className="text-lg font-bold font-mono text-primary">
                                                    {config.transomLegHeight || 50}%
                                                </span>
                                            </div>
                                            <Slider
                                                value={[config.transomLegHeight ?? 50]}
                                                min={0}
                                                max={90}
                                                step={5}
                                                onValueChange={(val) => config.setTransomLegHeight(val[0])}
                                            />
                                            <div className="flex justify-between text-[11px] text-muted-foreground">
                                                <span>0% (No Leg)</span>
                                                <span>90% (Max Leg)</span>
                                            </div>
                                        </div>
                                    ) : (() => {
                                        const shapedMaxLeg = Math.max(1, Math.floor(computeRso(config).transomH * 0.9));
                                        const clampedLeg = Math.min(shapedMaxLeg, config.transomLegInches ?? 5);
                                        return (
                                        <div className="flex flex-col gap-2">
                                            <div className="flex justify-between items-center">
                                                <Label className="text-muted-foreground text-xs">Leg Height</Label>
                                                <span className="text-lg font-bold font-mono text-primary">
                                                    {clampedLeg}&quot;
                                                </span>
                                            </div>
                                            <Slider
                                                value={[clampedLeg]}
                                                min={0}
                                                max={shapedMaxLeg}
                                                step={1}
                                                onValueChange={(val) => config.setTransomLegInches(val[0])}
                                            />
                                            <div className="flex justify-between text-[11px] text-muted-foreground">
                                                <span>0&quot; (No Leg)</span>
                                                <span>{shapedMaxLeg}&quot; (Max)</span>
                                            </div>
                                        </div>
                                        );
                                    })()}
                                </Card>
                            )}

                            {config.transomShape !== 'rectangular' && (
                                <Card className={`${SECTION_CARD} space-y-5`}>
                                    <h3 className="font-bold text-primary">Shaped Transom Options</h3>

                                    <div className="space-y-5">
                                        <div className="flex flex-col gap-3">
                                            <div className="flex justify-between items-center gap-2">
                                                <Label className="text-foreground font-medium">
                                                    Equivalent Transom Size (Height via Sq Ft)
                                                </Label>
                                                <span className="text-lg sm:text-xl font-bold font-mono text-foreground shrink-0">
                                                    {config.transomSize} sq ft
                                                </span>
                                            </div>
                                            <Slider
                                                value={[config.transomSize]}
                                                min={4}
                                                max={28}
                                                step={1}
                                                onValueChange={(val) => config.setTransomSize(val[0])}
                                                className="mb-1"
                                            />
                                            <div className="flex justify-between text-xs text-muted-foreground">
                                                <span>4 sq ft (Min)</span>
                                                <span>28 sq ft (Max)</span>
                                            </div>
                                        </div>

                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-4 border-t border-border">
                                            <Label className="text-foreground font-medium">Exterior Finish</Label>
                                            <Select
                                                value={config.transomFinish || 'frameAndStop'}
                                                onValueChange={(val) =>
                                                    config.setTransomFinish(
                                                        val as 'frameAndStop' | 'nailingFin' | 'drywallReturn' | 'brickmoldExt' | 'vinylCasing'
                                                    )
                                                }
                                            >
                                                <SelectTrigger className="w-full sm:w-[200px] bg-background border-input text-foreground">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent className="bg-popover border-border text-popover-foreground">
                                                    <SelectItem value="frameAndStop">Frame &amp; Stop</SelectItem>
                                                    <SelectItem value="nailingFin">Nailing Fin</SelectItem>
                                                    <SelectItem value="drywallReturn">Drywall Return</SelectItem>
                                                    <SelectItem value="brickmoldExt">Brickmold Extension</SelectItem>
                                                    <SelectItem value="vinylCasing">Vinyl Casing</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>

                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-4 border-t border-border">
                                            <Label className="text-foreground font-medium">Glass Type</Label>
                                            <Select
                                                value={config.transomGlass}
                                                onValueChange={(val) =>
                                                    config.setTransomGlass(val as 'base' | 'loe366' | 'loei89' | 'triple')
                                                }
                                            >
                                                <SelectTrigger className="w-full sm:w-[200px] bg-background border-input text-foreground">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent className="bg-popover border-border text-popover-foreground">
                                                    <SelectItem value="base">Standard Low-E</SelectItem>
                                                    <SelectItem value="loe366">Low-E 366</SelectItem>
                                                    <SelectItem value="loei89">Low-E i89</SelectItem>
                                                    <SelectItem value="triple">Triple Glazed</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>

                                        <div className="flex flex-col gap-1 pt-4 border-t border-border">
                                            <Label className="text-foreground font-medium">Grills are inherited from main door</Label>
                                            <p className="text-xs text-muted-foreground">
                                                To add grills, apply them in the Accessories &rarr; Grills tab. The shaped transom will automatically adapt to the specific shape grill upcharges.
                                            </p>
                                        </div>
                                    </div>
                                </Card>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* SIDELITES */}
            {config.frameSubTab === 'sidelites' && (
                <div className="space-y-6 animate-in fade-in">
                    <Card className={SECTION_CARD}>
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="font-bold text-primary">Sidelites Quantity</h3>
                            <span className="text-xl font-bold font-mono text-foreground">{config.sideliteQuantity}</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                            {[0, 1, 2].map((qty) => (
                                <button
                                    type="button"
                                    key={`sidelite-qty-${qty}`}
                                    onClick={() => config.setSideliteQuantity(qty as 0 | 1 | 2)}
                                    className={`cursor-pointer py-3 px-2 text-xs sm:text-sm font-bold rounded-xl border transition-all ${
                                        config.sideliteQuantity === qty ? TILE_SELECTED : TILE_IDLE
                                    }`}
                                >
                                    {qty} {qty === 1 ? 'Sidelite' : 'Sidelites'}
                                </button>
                            ))}
                        </div>
                    </Card>

                    {config.sideliteQuantity === 1 && (
                        <Card className={SECTION_CARD}>
                            <div className="flex justify-between items-center mb-4">
                                <h3 className="font-bold text-primary">Sidelite Position</h3>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                {(['left', 'right'] as const).map((pos) => (
                                    <button
                                        type="button"
                                        key={`sidelite-pos-${pos}`}
                                        onClick={() => config.setSidelitePosition(pos)}
                                        className={`cursor-pointer py-3 text-sm font-bold rounded-xl border transition-all capitalize ${
                                            config.sidelitePosition === pos ? TILE_SELECTED : TILE_IDLE
                                        }`}
                                    >
                                        {pos} Side
                                    </button>
                                ))}
                            </div>
                        </Card>
                    )}

                    {config.sideliteQuantity > 0 && (
                        <Card className={`${SECTION_CARD} space-y-5`}>
                            <h3 className="font-bold text-primary">Sidelite Options</h3>

                            <div className="space-y-5">
                                <div>
                                    <div className="flex justify-between items-start gap-3 mb-3">
                                        <div className="min-w-0">
                                            <Label htmlFor="sidelite-width-input" className="text-foreground font-medium">
                                                Width per Sidelite (Inches)
                                            </Label>
                                            <p className="text-xs text-muted-foreground mt-0.5">
                                                {formatArchitecturalInches(sideliteResolved.widthInches)} W ×{' '}
                                                {formatArchitecturalInches(activeDoorH)} H ={' '}
                                                <span className="font-semibold text-foreground">{sideliteResolved.billedSqft} sq ft</span>
                                                {config.sideliteQuantity === 2 ? ' each (both sides identical)' : ''}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <Input
                                                id="sidelite-width-input"
                                                type="number"
                                                inputMode="numeric"
                                                min={sideliteResolved.bounds.minW}
                                                max={sideliteResolved.bounds.maxW}
                                                step={1}
                                                value={sideliteWidthDraft}
                                                onChange={(e) => {
                                                    const raw = e.target.value;
                                                    setSideliteWidthDraft(raw);
                                                    const parsed = Number(raw);
                                                    if (
                                                        raw.trim() !== '' &&
                                                        Number.isFinite(parsed) &&
                                                        Number.isInteger(parsed) &&
                                                        parsed >= sideliteResolved.bounds.minW &&
                                                        parsed <= sideliteResolved.bounds.maxW
                                                    ) {
                                                        config.setSideliteWidthInches(parsed);
                                                    }
                                                }}
                                                onBlur={() => {
                                                    const parsed = Number(sideliteWidthDraft);
                                                    if (!Number.isFinite(parsed) || sideliteWidthDraft.trim() === '') {
                                                        setSideliteWidthDraft(String(sideliteDisplayW));
                                                        return;
                                                    }
                                                    const clamped = Math.min(
                                                        sideliteResolved.bounds.maxW,
                                                        Math.max(sideliteResolved.bounds.minW, Math.round(parsed))
                                                    );
                                                    setSideliteWidthDraft(String(clamped));
                                                    const shouldCommit =
                                                        config.sideliteWidthInches !== undefined
                                                            ? clamped !== config.sideliteWidthInches
                                                            : clamped !== sideliteDisplayW;
                                                    if (shouldCommit) {
                                                        config.setSideliteWidthInches(clamped);
                                                    }
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        (e.currentTarget as HTMLInputElement).blur();
                                                    }
                                                }}
                                                className="w-20 h-9 text-right font-mono font-bold bg-background border-input text-foreground"
                                            />
                                            <span className="text-sm font-semibold text-muted-foreground">in</span>
                                        </div>
                                    </div>
                                    <Slider
                                        value={[sideliteDisplayW]}
                                        min={sideliteResolved.bounds.minW}
                                        max={sideliteResolved.bounds.maxW}
                                        step={1}
                                        onValueChange={(val) => {
                                            const nextW = val[0];
                                            setSideliteWidthDraft(String(nextW));
                                            config.setSideliteWidthInches(nextW);
                                        }}
                                        className="mb-2"
                                    />
                                    <div className="flex justify-between text-xs text-muted-foreground">
                                        <span>
                                            {sideliteResolved.bounds.minW}&quot; ({sideliteResolved.bounds.minSqft} sq ft)
                                        </span>
                                        <span>1&quot; steps</span>
                                        <span>
                                            {sideliteResolved.bounds.maxW}&quot; ({sideliteResolved.bounds.maxSqft} sq ft)
                                        </span>
                                    </div>
                                    {sideliteResolved.isLegacy && (
                                        <p className="text-[11px] text-muted-foreground mt-2 px-2.5 py-1.5 rounded-lg bg-background/70 border border-border">
                                            Saved as legacy {config.sideliteSize} sq ft. Adjusting the width converts it to exact inches without changing the tier until you move past it.
                                        </p>
                                    )}
                                </div>

                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <Label className="text-foreground font-medium">Glass Upgrade</Label>
                                    <Select
                                        value={config.sideliteGlass}
                                        onValueChange={(val) =>
                                            config.setSideliteGlass(val as 'baseLowE' | 'loe366' | 'loei89' | 'triple' | 'tinted')
                                        }
                                    >
                                        <SelectTrigger className="w-full sm:w-[200px] bg-background border-input text-foreground">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent className="bg-popover border-border text-popover-foreground">
                                            <SelectItem value="baseLowE">Standard Low-E</SelectItem>
                                            <SelectItem value="loe366">Low-E 366</SelectItem>
                                            <SelectItem value="loei89">Low-E i89</SelectItem>
                                            <SelectItem value="triple">Triple Glazed</SelectItem>
                                            <SelectItem value="tinted">Tinted</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="text-xs text-muted-foreground italic">
                                    Note: Sidelite color matching (exterior/interior) is applied automatically from door colors.
                                </div>
                            </div>
                        </Card>
                    )}
                </div>
            )}

            {/* GLAZING */}
            {config.frameSubTab === 'glazing' && (() => {
                const currentGlazingOptions = config.activeSeries === 'Amalfi' ? amalfiGlazingOptions : glazingOptions;
                const col1 = config.activeSeries === 'Amalfi' ? currentGlazingOptions.slice(0, 5) : currentGlazingOptions.slice(0, 3);
                const col2 = config.activeSeries === 'Amalfi' ? currentGlazingOptions.slice(5, 9) : currentGlazingOptions.slice(9, 12);
                const parsedGlazing = parseGlazingSpec(config.selectedGlazing);
                const activeVariantGroup = getGlazingVariantGroup(config.selectedGlazing);
                const visibleBaseNames = new Set([...col1, ...col2].map((o) => o.name));
                const showSummaryVariantPicker = Boolean(
                    activeVariantGroup && !visibleBaseNames.has(activeVariantGroup.baseName)
                );
                const priceScale = config.projectType === 'renovation' ? catalog.rates.renovationMarkup : 1;

                const activeSizes =
                    config.activeSeries === 'Amalfi'
                        ? config.frameDepth === 7.875
                            ? amalfiPrices.amalfiStandardSizes7_875
                            : amalfiPrices.amalfiStandardSizes5_875
                        : standardSizes;

                const renderGlazingColumn = (title: string, items: typeof col1, category: 1 | 2) => (
                    <div className={`${SECTION_CARD} flex flex-col`}>
                        <h3 className="text-base sm:text-lg font-bold text-primary mb-4 pb-2 border-b border-border flex items-center gap-2">
                            <Grid className="h-4 w-4" /> {title}
                        </h3>
                        <div className="space-y-2.5 flex-1">
                            {items.map((opt) => {
                                const activeW = config.isCustom ? config.customW : config.standardW;
                                const activeH = config.isCustom ? config.customH : config.standardH;
                                const rawPrice = getGlazingCost(config.activeSeries, opt.name, config.panels, activeW, activeH);
                                const displayPrice = rawPrice * priceScale;
                                const isDisabled = rawPrice === 0;
                                const isSelected = isGlazingOptionSelected(config.selectedGlazing, opt.name);
                                const variantGroup = getGlazingVariantGroup(opt.name);
                                const displayTitle = getGlazingDisplayTitle(opt.name);

                                return (
                                    <div
                                        key={opt.name}
                                        className={`w-full rounded-xl border transition-all ${
                                            isDisabled
                                                ? 'opacity-45 bg-muted/40 border-border'
                                                : isSelected
                                                    ? TILE_SELECTED
                                                    : TILE_IDLE
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            disabled={isDisabled}
                                            onClick={() => {
                                                if (isDisabled) return;
                                                if (isSelected) {
                                                    config.setSelectedGlazing(null);
                                                } else if (variantGroup) {
                                                    config.setSelectedGlazing(variantGroup.variants[0].value);
                                                } else {
                                                    config.setSelectedGlazing(opt.name);
                                                }
                                            }}
                                            className={`w-full p-3 flex justify-between items-center text-left ${
                                                isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
                                            }`}
                                        >
                                            <span className="text-sm font-semibold flex-1 text-foreground pr-2">{displayTitle}</span>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <span className="text-xs font-bold font-mono whitespace-nowrap text-primary">
                                                    {isDisabled ? 'N/A' : `+$${displayPrice.toFixed(0)}`}
                                                </span>
                                                {isSelected && <Check className="h-4 w-4 text-primary" />}
                                            </div>
                                        </button>
                                        {isSelected && variantGroup && !isDisabled && (
                                            <div className="px-3 pb-3 -mt-1">
                                                <GlazingVariantPills
                                                    group={variantGroup}
                                                    selectedValue={config.selectedGlazing}
                                                    disabled={isReadOnly}
                                                    onSelect={(val) => config.setSelectedGlazing(val)}
                                                />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        {config.activeSeries !== 'Amalfi' && (
                            <button
                                type="button"
                                onClick={() => setGlazingModal({ isOpen: true, category })}
                                className="mt-3 inline-flex w-fit items-center justify-center px-4 py-2 bg-card hover:bg-accent border border-border rounded-xl text-sm font-semibold text-foreground transition-colors cursor-pointer"
                            >
                                See more options...
                            </button>
                        )}
                    </div>
                );

                return (
                    <div className="space-y-6 animate-in fade-in">
                        <div className="p-4 rounded-xl bg-muted/40 border border-border">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div>
                                    <span className="block text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                                        Glazing Package
                                    </span>
                                    <span className="text-sm font-bold text-foreground">{parsedGlazing.glazingPackage}</span>
                                </div>
                                <div>
                                    <span className="block text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                                        Low-E Schema
                                    </span>
                                    <span className="text-sm font-bold text-primary">{parsedGlazing.glazingLowE}</span>
                                </div>
                                <div>
                                    <span className="block text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                                        Glass Strength
                                    </span>
                                    <span className="text-sm font-bold text-foreground">{parsedGlazing.glassStrength}</span>
                                </div>
                            </div>
                            {showSummaryVariantPicker && activeVariantGroup && (
                                <GlazingVariantPills
                                    group={activeVariantGroup}
                                    selectedValue={config.selectedGlazing}
                                    disabled={isReadOnly}
                                    onSelect={(val) => config.setSelectedGlazing(val)}
                                />
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 relative">
                            {renderGlazingColumn('Glazing Options 1', col1, 1)}
                            {renderGlazingColumn('Glazing Options 2', col2, 2)}
                        </div>

                        {/* Standard Mini-Blinds Availability Table */}
                        {config.activeSeries !== 'Amalfi' && (
                            <div className="mt-4 bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
                                <div className="bg-muted/60 py-3 px-4 border-b border-border flex justify-between items-center">
                                    <h4 className="font-bold text-foreground text-sm">
                                        Mini-Blinds Standard Sizing ({config.panels} Panels)
                                    </h4>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-xs text-left text-foreground">
                                        <thead className="bg-muted/40 uppercase font-semibold text-muted-foreground">
                                            <tr>
                                                <th className="px-4 py-3 border-r border-border border-b sticky left-0 bg-muted">
                                                    Height ↓
                                                </th>
                                                {Array.from(new Set(activeSizes[config.panels as PanelsCount].map((s) => s.w))).map((w, i) => (
                                                    <th key={i} className="px-4 py-3 border-b border-border text-center whitespace-nowrap">
                                                        {w}&quot; W
                                                    </th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {Array.from(new Set(activeSizes[config.panels as PanelsCount].map((s) => s.h))).map((h, hIdx) => (
                                                <tr key={`row-${hIdx}`} className="border-b border-border/60 hover:bg-muted/30">
                                                    <td className="px-4 py-2 border-r border-border font-semibold sticky left-0 bg-card">
                                                        {h}&quot; H
                                                    </td>
                                                    {Array.from(new Set(activeSizes[config.panels as PanelsCount].map((s) => s.w))).map((_, i) => {
                                                        const priceVal =
                                                            currentGlazingOptions[0].prices[config.panels as PanelsCount]?.[hIdx]?.[i] ?? 0;
                                                        return (
                                                            <td key={`cell-${i}-${hIdx}`} className="px-4 py-2 text-center border-l border-border/50">
                                                                {priceVal > 0 ? (
                                                                    <Check className="h-4 w-4 text-primary mx-auto" />
                                                                ) : (
                                                                    <span className="text-muted-foreground/40 mx-auto">×</span>
                                                                )}
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                        <GlazingModal
                            isOpen={glazingModal.isOpen}
                            onClose={() => setGlazingModal((prev) => ({ ...prev, isOpen: false }))}
                            category={glazingModal.category}
                        />
                    </div>
                );
            })()}
            </div>
        </div>
    );
}
