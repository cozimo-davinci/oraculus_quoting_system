import { useEffect, useRef } from 'react';
import { useQuoteStore } from '../../app/store/quoteStore';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Check, Lock, Palette, Shield, Blinds, Grid3X3, Maximize2 } from 'lucide-react';
import {
    capriCatalog,
    amalfiCatalog,
    getDaVinciCost,
    getTuttoNeroCost,
    getAmalfiTuttoNeroCost,
    getMiniBlindsCost,
    getGrillCost,
    getRetractableScreenDimensions,
    formatArchitecturalInches,
} from '@sliding-doors/shared';
import { Badge } from '../ui/badge';
import { Field, FieldLabel } from '../ui/field';

const { locksets, miniBlindsWidths2, miniBlindsWidths3, miniBlindsWidths4, miniBlindsWhiteCustom } = capriCatalog;
const amalfiPrices = amalfiCatalog;

const SECTION_CARD = 'p-4 sm:p-5 bg-muted/35 dark:bg-background/60 border border-border rounded-xl shadow-2xs';
const TILE_SELECTED = 'bg-primary/10 dark:bg-primary/15 border-primary text-foreground shadow-xs';
const TILE_IDLE = 'bg-card border-border text-foreground hover:bg-accent/60 hover:border-primary/40';

export default function AccessoriesPanel({ isReadOnly = false }: { isReadOnly?: boolean }) {
    const config = useQuoteStore();
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const el = contentRef.current as (HTMLDivElement & { inert?: boolean }) | null;
        if (el) el.inert = isReadOnly;
    }, [isReadOnly]);

    const activeW = config.isCustom ? config.customW : config.standardW;
    const activeH = config.isCustom ? config.customH : config.standardH;
    const hasExtPaint = Boolean(config.exteriorColor && config.exteriorColor !== 'Standard White');
    const hasIntPaint = Boolean(config.interiorColor && config.interiorColor !== 'Standard White');
    const davinciPrice = getDaVinciCost(config.panels, activeW, activeH);
    const tuttoneroPrice =
        config.activeSeries === 'Amalfi'
            ? getAmalfiTuttoNeroCost(config.panels, activeW, activeH, config.isCustom)
            : getTuttoNeroCost(config.panels, activeW, activeH);

    const whiteBlindsPrice = getMiniBlindsCost(config.activeSeries, config.panels, activeW, activeH, true);
    const colorBlindsPrice = getMiniBlindsCost(config.activeSeries, config.panels, activeW, activeH, false);

    const petMeshPrice = (() => {
        if (config.activeSeries !== 'Amalfi') return 110;
        const heightGroup = activeH <= 82 ? '79.25' : '95.25';
        const meshTable = amalfiPrices.amalfiScreens.robusto.petResistantMeshAdd as Record<
            string,
            Record<string, Record<string, number>>
        >;
        const bucket = meshTable[heightGroup]?.[config.panels];
        if (!bucket) return 0;
        const widthKeys = Object.keys(bucket).map(Number).sort((a, b) => a - b);
        const wKey = widthKeys.find((ww) => activeW <= ww) || widthKeys[widthKeys.length - 1];
        return bucket[wKey.toString()] || 0;
    })();

    const screenDims = getRetractableScreenDimensions(config);
    const screenRetailPrice = screenDims.sqft > 0 ? 150 + screenDims.sqft * 30 + (hasExtPaint ? 220 : 0) : 0;

    return (
        <div className="space-y-6 animate-in slide-in-from-right duration-300 text-foreground">
            {/* Sub-Tabs */}
            <div className="flex border-b border-border overflow-x-auto custom-scrollbar">
                {(
                    [
                        { id: 'general', label: 'General' },
                        { id: 'blinds', label: 'Mini Blinds' },
                        { id: 'grills', label: 'Grills' },
                        { id: 'screens', label: 'Screens' },
                    ] as const
                ).map((t) => (
                    <button
                        type="button"
                        key={t.id}
                        onClick={() => config.setTab(undefined, undefined, undefined, t.id)}
                        className={`flex-1 whitespace-nowrap px-2.5 py-2 text-center uppercase text-[11px] sm:text-xs font-bold tracking-wider hover:bg-accent/50 transition-colors cursor-pointer ${
                            config.accessoriesSubTab === t.id
                                ? 'text-primary border-b-2 border-primary bg-primary/5'
                                : 'text-muted-foreground border-b-2 border-transparent hover:text-foreground'
                        }`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            <div ref={contentRef} aria-disabled={isReadOnly} className={isReadOnly ? 'opacity-75 select-none' : undefined}>
            {config.accessoriesSubTab === 'general' && (
                <div className="space-y-7 animate-in slide-in-from-right duration-300">
                    {/* LOCKS */}
                    {config.activeSeries !== 'Amalfi' && (
                        <section>
                            <div className="flex items-center gap-2 mb-4 text-primary border-b border-border pb-2">
                                <Lock className="h-5 w-5" />
                                <h3 className="font-bold text-base sm:text-lg">Handle &amp; Lock</h3>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <button
                                    type="button"
                                    onClick={() => config.setSelectedLock(null)}
                                    className={`cursor-pointer rounded-xl p-4 border transition-all text-left ${
                                        !config.selectedLock ? TILE_SELECTED : TILE_IDLE
                                    }`}
                                >
                                    <div className="flex justify-between items-start gap-2">
                                        <div>
                                            <span className="block font-bold text-foreground">Standard Handle</span>
                                            <span className="text-xs text-muted-foreground">Included</span>
                                        </div>
                                        {!config.selectedLock && <Check className="h-4 w-4 text-primary shrink-0" />}
                                    </div>
                                </button>

                                {locksets.series
                                    .filter((l: { price: number }) => l.price > 0)
                                    .map((lock: { name: string; description: string; price: number }) => {
                                        const isSelected = config.selectedLock === lock.name;
                                        return (
                                            <button
                                                type="button"
                                                key={lock.name}
                                                onClick={() => config.setSelectedLock(lock.name)}
                                                className={`cursor-pointer rounded-xl p-4 border transition-all text-left ${
                                                    isSelected ? TILE_SELECTED : TILE_IDLE
                                                }`}
                                            >
                                                <div className="flex justify-between items-start gap-2">
                                                    <div>
                                                        <span className="block font-bold text-foreground">{lock.name}</span>
                                                        <span className="text-xs text-muted-foreground">{lock.description}</span>
                                                    </div>
                                                    {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                                                </div>
                                                {lock.price > 0 && (
                                                    <div className="mt-2 text-sm font-bold font-mono text-primary">+${lock.price}</div>
                                                )}
                                            </button>
                                        );
                                    })}
                            </div>
                        </section>
                    )}

                    {/* PACKAGES */}
                    <section>
                        <div className="flex items-center gap-2 mb-4 text-primary border-b border-border pb-2">
                            <Palette className="h-5 w-5" />
                            <h3 className="font-bold text-base sm:text-lg">Packages</h3>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {config.activeSeries !== 'Amalfi' && (
                                <Card
                                    onClick={() => config.toggleOption('davinci')}
                                    className={`cursor-pointer p-4 border rounded-xl transition-all ${
                                        config.davinci ? TILE_SELECTED : TILE_IDLE
                                    }`}
                                >
                                    <div className="flex justify-between items-center gap-2 mb-1.5">
                                        <h4 className="font-bold text-foreground">DaVinci Package</h4>
                                        <div className="flex items-center gap-2.5 shrink-0">
                                            <span className="text-xs sm:text-sm font-bold font-mono text-primary">
                                                {davinciPrice > 0 ? `+$${davinciPrice}` : 'Included'}
                                            </span>
                                            <Switch checked={config.davinci} onCheckedChange={() => {}} />
                                        </div>
                                    </div>
                                    <p className="text-xs text-muted-foreground">
                                        Black trim, contempo handle, premium finish upgrades.
                                    </p>
                                </Card>
                            )}

                            <Card
                                onClick={() => config.toggleOption('tuttonero')}
                                className={`cursor-pointer p-4 border rounded-xl transition-all ${
                                    config.tuttonero ? TILE_SELECTED : TILE_IDLE
                                }`}
                            >
                                <div className="flex justify-between items-center gap-2 mb-1.5">
                                    <h4 className="font-bold text-foreground">Tutto Nero</h4>
                                    <div className="flex items-center gap-2.5 shrink-0">
                                        <span className="text-xs sm:text-sm font-bold font-mono text-primary">
                                            {tuttoneroPrice > 0 ? `+$${tuttoneroPrice}` : 'Included'}
                                        </span>
                                        <Switch checked={config.tuttonero} onCheckedChange={() => {}} />
                                    </div>
                                </div>
                                <p className="text-xs text-muted-foreground">All black hardware and accessories.</p>
                            </Card>
                        </div>
                    </section>

                    {/* EXTRAS */}
                    <section>
                        <div className="flex items-center gap-2 mb-4 text-primary border-b border-border pb-2">
                            <Shield className="h-5 w-5" />
                            <h3 className="font-bold text-base sm:text-lg">Security &amp; Add-ons</h3>
                        </div>

                        <div className="space-y-2.5">
                            {(
                                [
                                    { key: 'keylock', label: 'Keylock', price: config.activeSeries === 'Amalfi' ? 50 : 60 },
                                    { key: 'kicklock', label: 'Kicklock', price: config.activeSeries === 'Amalfi' ? 25 : 60 },
                                    { key: 'topbolt', label: 'Top Bolt', price: config.activeSeries === 'Amalfi' ? 25 : 70 },
                                    { key: 'petmesh', label: 'Pet Mesh', price: petMeshPrice },
                                ] as const
                            ).map((item) => (
                                <div
                                    key={item.key}
                                    className="flex items-center justify-between p-3 bg-muted/35 dark:bg-background/60 rounded-xl border border-border hover:border-primary/40 transition-colors"
                                >
                                    <div className="flex items-center gap-3">
                                        <Switch
                                            checked={config[item.key] as boolean}
                                            onCheckedChange={() => config.toggleOption(item.key)}
                                        />
                                        <span className="font-medium text-foreground">{item.label}</span>
                                    </div>
                                    <span className="text-sm font-bold font-mono text-primary">+${item.price}</span>
                                </div>
                            ))}
                        </div>
                    </section>
                </div>
            )}

            {config.accessoriesSubTab === 'blinds' && (
                <div className="space-y-7 animate-in slide-in-from-right duration-300">
                    <section>
                        <div className="flex items-center gap-2 mb-3 text-primary border-b border-border pb-2">
                            <Blinds className="h-5 w-5" />
                            <h3 className="font-bold text-base sm:text-lg">Custom Mini Blinds</h3>
                        </div>
                        <p className="text-sm text-muted-foreground mb-5">
                            Built directly into the insulated glass unit. Dust-free and maintenance-free.
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <button
                                type="button"
                                onClick={() => config.setMiniBlinds('none')}
                                className={`cursor-pointer rounded-xl p-4 border transition-all text-left ${
                                    config.miniBlinds === 'none' ? TILE_SELECTED : TILE_IDLE
                                }`}
                            >
                                <div className="flex justify-between items-start">
                                    <span className="block font-bold text-foreground">No Blinds</span>
                                    {config.miniBlinds === 'none' && <Check className="h-4 w-4 text-primary" />}
                                </div>
                                <span className="text-xs text-muted-foreground mt-1 block">Standard clear glass</span>
                            </button>

                            <button
                                type="button"
                                disabled={whiteBlindsPrice === 0}
                                onClick={() => whiteBlindsPrice > 0 && config.setMiniBlinds('white')}
                                className={`rounded-xl p-4 border transition-all text-left ${
                                    whiteBlindsPrice === 0
                                        ? 'opacity-45 cursor-not-allowed bg-muted/40 border-border'
                                        : config.miniBlinds === 'white'
                                            ? `cursor-pointer ${TILE_SELECTED}`
                                            : `cursor-pointer ${TILE_IDLE}`
                                }`}
                            >
                                <div className="flex justify-between items-start">
                                    <span className="block font-bold text-foreground">White Finish</span>
                                    {config.miniBlinds === 'white' && <Check className="h-4 w-4 text-primary" />}
                                </div>
                                <span className="text-xs text-muted-foreground mt-1 block">Classic white slats</span>
                                {whiteBlindsPrice > 0 ? (
                                    <div className="mt-2 text-sm font-bold font-mono text-primary">
                                        +${whiteBlindsPrice}
                                        {config.projectType === 'renovation' && (
                                            <span className="text-[10px] text-muted-foreground font-normal ml-1">×2.2</span>
                                        )}
                                    </div>
                                ) : (
                                    <div className="mt-2 text-xs font-bold text-destructive">Not Available</div>
                                )}
                            </button>

                            <button
                                type="button"
                                disabled={colorBlindsPrice === 0}
                                onClick={() => colorBlindsPrice > 0 && config.setMiniBlinds('color')}
                                className={`rounded-xl p-4 border transition-all text-left ${
                                    colorBlindsPrice === 0
                                        ? 'opacity-45 cursor-not-allowed bg-muted/40 border-border'
                                        : config.miniBlinds === 'color'
                                            ? `cursor-pointer ${TILE_SELECTED}`
                                            : `cursor-pointer ${TILE_IDLE}`
                                }`}
                            >
                                <div className="flex justify-between items-start">
                                    <span className="block font-bold text-foreground">Colour Finish</span>
                                    {config.miniBlinds === 'color' && <Check className="h-4 w-4 text-primary" />}
                                </div>
                                <span className="text-xs text-muted-foreground mt-1 block">Matched to exterior</span>
                                {colorBlindsPrice > 0 ? (
                                    <div className="mt-2 text-sm font-bold font-mono text-primary">
                                        +${colorBlindsPrice}
                                        {config.projectType === 'renovation' && (
                                            <span className="text-[10px] text-muted-foreground font-normal ml-1">×2.2</span>
                                        )}
                                    </div>
                                ) : (
                                    <div className="mt-2 text-xs font-bold text-destructive">Not Available</div>
                                )}
                            </button>
                        </div>

                        {/* AVAILABILITY MATRIX TABLE */}
                        <div className="mt-6 bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
                            <div className="bg-muted/60 py-3 px-4 border-b border-border flex justify-between items-center">
                                <h4 className="font-bold text-foreground text-sm">
                                    Custom Size Availability ({config.panels} Panels)
                                </h4>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs text-left text-foreground">
                                    <thead className="bg-muted/40 uppercase font-semibold text-muted-foreground">
                                        <tr>
                                            <th className="px-4 py-3 border-r border-border border-b sticky left-0 bg-muted">
                                                Height ↓
                                            </th>
                                            {(config.panels === '2'
                                                ? miniBlindsWidths2
                                                : config.panels === '3'
                                                    ? miniBlindsWidths3
                                                    : miniBlindsWidths4
                                            ).map((w, i) => (
                                                <th key={i} className="px-4 py-3 border-b border-border text-center whitespace-nowrap">
                                                    {w}&quot; W
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {config.activeSeries === 'Amalfi' ? (
                                            (() => {
                                                const amalfiHeights =
                                                    config.panels === '2'
                                                        ? [48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 85]
                                                        : config.panels === '3'
                                                            ? [72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 124]
                                                            : [96, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 148, 152, 156, 160];
                                                const activeWidths =
                                                    config.panels === '2'
                                                        ? miniBlindsWidths2
                                                        : config.panels === '3'
                                                            ? miniBlindsWidths3
                                                            : miniBlindsWidths4;

                                                return amalfiHeights.map((h, hIdx) => (
                                                    <tr key={`row-${hIdx}`} className="border-b border-border/60 hover:bg-muted/30">
                                                        <td className="px-4 py-2 border-r border-border font-semibold sticky left-0 bg-card">
                                                            {h}&quot; H
                                                        </td>
                                                        {activeWidths.map((_, wIdx) => {
                                                            const priceVal =
                                                                amalfiPrices.miniBlindsWhiteCustomAmalfi[config.panels as '2' | '3' | '4']?.[hIdx]?.[wIdx] ?? 0;
                                                            return (
                                                                <td key={`cell-${wIdx}-${hIdx}`} className="px-4 py-2 text-center border-l border-border/50">
                                                                    {priceVal > 0 ? (
                                                                        <Check className="h-4 w-4 text-primary mx-auto" />
                                                                    ) : (
                                                                        <span className="text-muted-foreground/40 mx-auto">×</span>
                                                                    )}
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                ));
                                            })()
                                        ) : (
                                            ((config.panels === '2'
                                                ? miniBlindsWidths2
                                                : config.panels === '3'
                                                    ? miniBlindsWidths3
                                                    : miniBlindsWidths4) as readonly number[]
                                            )
                                                .map((_, wIdx) => (
                                                    <tr key={`row-${wIdx}`} className="border-b border-border/60 hover:bg-muted/30">
                                                        <td className="px-4 py-2 border-r border-border font-semibold sticky left-0 bg-card">
                                                            {[72, 76, 80, 84, 88, 89.25][wIdx] || '-'}&quot; H
                                                        </td>
                                                        {(config.panels === '2'
                                                            ? miniBlindsWidths2
                                                            : config.panels === '3'
                                                                ? miniBlindsWidths3
                                                                : miniBlindsWidths4
                                                        ).map((_, i) => {
                                                            const priceVal =
                                                                miniBlindsWhiteCustom[config.panels as '2' | '3' | '4']?.[i]?.[wIdx] ?? 0;
                                                            return (
                                                                <td key={`cell-${i}-${wIdx}`} className="px-4 py-2 text-center border-l border-border/50">
                                                                    {priceVal > 0 ? (
                                                                        <Check className="h-4 w-4 text-primary mx-auto" />
                                                                    ) : (
                                                                        <span className="text-muted-foreground/40 mx-auto">×</span>
                                                                    )}
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                ))
                                                .slice(0, 6)
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </section>
                </div>
            )}

            {config.accessoriesSubTab === 'grills' && (
                <div className="space-y-7 animate-in slide-in-from-right duration-300">
                    <section>
                        <div className="flex items-center gap-2 mb-3 text-primary border-b border-border pb-2">
                            <Grid3X3 className="h-5 w-5" />
                            <h3 className="font-bold text-base sm:text-lg">Grill Configuration ({config.activeSeries})</h3>
                        </div>
                        <p className="text-sm text-muted-foreground mb-5">
                            Shared grill pricing across Capri and Amalfi series based on door width and height.
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-6">
                            {(['none', 'muntin', 'georgian', 'slimline', 'sdl'] as const).map((style) => {
                                const labels: Record<string, { label: string; desc: string }> = {
                                    none: { label: 'No Grills', desc: 'Clear unobstructed view' },
                                    muntin: { label: 'Muntin (Interior)', desc: 'Flat aluminum interior grill' },
                                    georgian: { label: 'Georgian (Interior)', desc: 'Contoured interior grill' },
                                    slimline: { label: 'Slimline (Interior)', desc: 'Thin modern interior grill' },
                                    sdl: { label: 'Simulated Divided Lites', desc: 'Exterior and interior applied bars' },
                                };
                                const isSelected = config.grillStyle === style;
                                const rawGrill =
                                    style === 'none'
                                        ? 0
                                        : getGrillCost(config.activeSeries, style, hasExtPaint, hasIntPaint, config.panels, activeW, activeH);
                                const displayGrill = config.projectType === 'renovation' ? rawGrill * 2.2 : rawGrill;
                                return (
                                    <button
                                        type="button"
                                        key={style}
                                        onClick={() => config.setGrillStyle(style)}
                                        className={`cursor-pointer rounded-xl p-4 border transition-all text-left ${
                                            isSelected ? TILE_SELECTED : TILE_IDLE
                                        }`}
                                    >
                                        <div className="flex justify-between items-start mb-1 gap-2">
                                            <span className="font-bold text-foreground">{labels[style].label}</span>
                                            {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                                        </div>
                                        <p className="text-xs text-muted-foreground">{labels[style].desc}</p>
                                        {displayGrill > 0 && (
                                            <p className="text-xs font-bold font-mono text-primary mt-2">
                                                +${displayGrill.toFixed(2)}
                                            </p>
                                        )}
                                    </button>
                                );
                            })}
                        </div>

                        {config.grillStyle !== 'none' && (
                            <Card className={SECTION_CARD}>
                                <Field className="flex-row items-center justify-between mb-4">
                                    <FieldLabel className="font-bold text-primary text-base">Grill Pattern (Per Panel)</FieldLabel>
                                    <Badge variant="outline" className="px-3 py-1 font-bold uppercase bg-primary/10 text-primary border-primary/30">
                                        {config.grillStyle}
                                    </Badge>
                                </Field>

                                <div className="flex gap-5 items-center">
                                    <div className="space-y-1.5">
                                        <Label className="text-foreground font-medium">Columns (W)</Label>
                                        <Input
                                            type="text"
                                            min={1}
                                            max={8}
                                            value={config.grillCols}
                                            onChange={(e) => config.setGrillPattern(parseInt(e.target.value) || 0, config.grillRows)}
                                            className="bg-background border-input text-foreground w-24 text-base sm:text-sm"
                                        />
                                    </div>
                                    <div className="text-2xl text-muted-foreground font-light mt-6">×</div>
                                    <div className="space-y-1.5">
                                        <Label className="text-foreground font-medium">Rows (H)</Label>
                                        <Input
                                            type="text"
                                            min={1}
                                            max={8}
                                            value={config.grillRows}
                                            onChange={(e) => config.setGrillPattern(config.grillCols, parseInt(e.target.value) || 0)}
                                            className="bg-background border-input text-foreground w-24 text-base sm:text-sm"
                                        />
                                    </div>
                                </div>
                            </Card>
                        )}
                    </section>
                </div>
            )}

            {config.accessoriesSubTab === 'screens' && (
                <div className="space-y-6 animate-in slide-in-from-right duration-300">
                    <section>
                        <div className="flex items-center gap-2 mb-3 text-primary border-b border-border pb-2">
                            <Maximize2 className="h-5 w-5" />
                            <h3 className="font-bold text-base sm:text-lg">Retractable Screen</h3>
                        </div>
                        <p className="text-sm text-muted-foreground mb-5">
                            Enjoy fresh air while keeping insects out with a sleek, custom-sized retractable screen.
                        </p>

                        <Card
                            onClick={() => config.setRetractableScreen(!config.hasRetractableScreen)}
                            className={`cursor-pointer p-4 border rounded-xl transition-all mb-5 ${
                                config.hasRetractableScreen ? TILE_SELECTED : TILE_IDLE
                            }`}
                        >
                            <div className="flex justify-between items-center gap-3">
                                <div className="min-w-0">
                                    <h4 className="font-bold text-foreground">Include Retractable Screen</h4>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        Flat pre-tax retail (${screenRetailPrice.toFixed(2)} / door) — no 2.2× renovation markup.
                                    </p>
                                </div>
                                <Switch checked={config.hasRetractableScreen} onCheckedChange={() => {}} />
                            </div>
                        </Card>

                        {config.hasRetractableScreen && (
                            <Card className={`${SECTION_CARD} space-y-4`}>
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <h4 className="font-bold text-primary text-base">Auto-Calculated Operable Screen Area</h4>
                                        <p className="text-xs text-muted-foreground mt-0.5">
                                            {config.panels === '4'
                                                ? '4-Panel door: covers the 2 operable center panels only (door width ÷ 2). Excludes transoms & sidelites.'
                                                : `${config.panels}-Panel door: covers full door frame opening. Excludes transoms & sidelites.`}
                                        </p>
                                    </div>
                                    <span className="text-lg sm:text-xl font-bold font-mono text-foreground shrink-0">
                                        {screenDims.sqft} sq ft
                                    </span>
                                </div>

                                <div className="grid grid-cols-3 gap-2.5 sm:gap-3 p-3.5 rounded-xl bg-background border border-border text-xs">
                                    <div>
                                        <span className="text-muted-foreground block">Operable Width</span>
                                        <span className="font-bold font-mono text-foreground">
                                            {formatArchitecturalInches(screenDims.operableW)}
                                        </span>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground block">Door Height</span>
                                        <span className="font-bold font-mono text-foreground">
                                            {formatArchitecturalInches(screenDims.heightH)}
                                        </span>
                                    </div>
                                    <div className="text-right">
                                        <span className="text-muted-foreground block">Retail Formula</span>
                                        <span className="font-bold font-mono text-primary">
                                            $150 + {screenDims.sqft}×$30{hasExtPaint ? ' + $220' : ''} = ${screenRetailPrice.toFixed(2)}
                                        </span>
                                    </div>
                                </div>

                                {config.projectType === 'renovation' && (
                                    <div className="flex items-center justify-between gap-3 p-3.5 bg-card rounded-xl border border-border">
                                        <div className="min-w-0">
                                            <Label className="text-foreground font-semibold">Include Screen in Quote Discounts</Label>
                                            <p className="text-xs text-muted-foreground mt-0.5">
                                                Turn off to exclude retractable screen from % or $ discounts.
                                            </p>
                                        </div>
                                        <Switch
                                            checked={config.discountRetractableScreen !== false}
                                            onCheckedChange={(checked) => config.setDiscountRetractableScreen(checked)}
                                        />
                                    </div>
                                )}
                            </Card>
                        )}
                    </section>
                </div>
            )}
            </div>
        </div>
    );
}
