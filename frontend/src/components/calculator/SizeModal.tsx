import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQuoteStore } from '../../app/store/quoteStore';
import { useState } from "react";
import { WindowCloseButton } from "@/components/ui/window-action-button";
import {
    capriStandardSizes5_875,
    capriStandardSizes7_875,
    amalfiStandardSizes5_875,
    amalfiStandardSizes7_875,
    type PanelsCount,
    type StandardSize,
} from '@sliding-doors/shared';

export function SizeModal() {
    const config = useQuoteStore();
    const [open, setOpen] = useState(false);
    const [activeTab, setActiveTab] = useState('2');

    const handleSelectSize = (w: number, h: number, price: number, p: PanelsCount, depth?: number) => {
        config.setPanels(p);
        if (depth !== undefined) {
            config.setFrameDepth(depth);
        }
        config.setStandardSize(w, h, price);
        setOpen(false);
    };

    const renderSizeItem = (s: StandardSize, idx: number, p: PanelsCount, depth: number) => {
        const isSelected =
            config.standardW === s.w &&
            config.standardH === s.h &&
            config.panels === p &&
            (config.activeSeries !== 'Amalfi' || config.frameDepth === depth);
        return (
            <button
                type="button"
                key={idx}
                onClick={() => handleSelectSize(s.w, s.h, s.price, p, depth)}
                className={`cursor-pointer border rounded-xl p-3.5 sm:p-4 transition-all text-center w-full ${
                    isSelected
                        ? 'border-primary bg-primary/10 dark:bg-primary/15 shadow-xs'
                        : 'border-border bg-card hover:border-primary/50 hover:bg-accent/50'
                }`}
            >
                <span className="font-bold text-base sm:text-lg text-primary block">{s.label}</span>
                <div className="flex flex-col items-center text-xs sm:text-sm text-muted-foreground mt-0.5">
                    <span>Dim: {s.w}&quot; × {s.h}&quot;</span>
                    {s.price > 0 && (
                        <span className="text-foreground font-mono font-semibold mt-0.5">${s.price.toFixed(2)}</span>
                    )}
                </div>
            </button>
        );
    };

    const renderSizes = (p: string) => {
        const sizes5 = config.activeSeries === 'Amalfi' ? amalfiStandardSizes5_875[p as PanelsCount] : capriStandardSizes5_875[p as PanelsCount];
        const sizes7 = config.activeSeries === 'Amalfi' ? amalfiStandardSizes7_875[p as PanelsCount] : capriStandardSizes7_875[p as PanelsCount];

        if ((!sizes5 || sizes5.length === 0) && (!sizes7 || sizes7.length === 0)) {
            return <div className="p-6 text-center text-muted-foreground text-sm">No standard sizes available.</div>;
        }

        return (
            <div className="space-y-6 py-4">
                <div>
                    <h3 className="text-sm sm:text-base font-bold text-primary mb-3 border-b border-border pb-2">
                        5 7/8&quot; Frame Depth
                    </h3>
                    {sizes5 && sizes5.length > 0 ? (
                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                            {sizes5.map((s: StandardSize, idx: number) => renderSizeItem(s, idx, p as PanelsCount, 5.875))}
                        </div>
                    ) : (
                        <div className="text-muted-foreground text-sm">No sizes available.</div>
                    )}
                </div>
                <div>
                    <h3 className="text-sm sm:text-base font-bold text-primary mb-3 border-b border-border pb-2">
                        7 7/8&quot; Frame Depth
                    </h3>
                    {sizes7 && sizes7.length > 0 ? (
                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                            {sizes7.map((s: StandardSize, idx: number) => renderSizeItem(s, idx, p as PanelsCount, 7.875))}
                        </div>
                    ) : (
                        <div className="text-muted-foreground text-sm">No sizes available.</div>
                    )}
                </div>
            </div>
        );
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <div className="cursor-pointer group">
                    <label className="block text-sm font-bold mb-2 text-muted-foreground group-hover:text-foreground transition-colors cursor-pointer">
                        Standard Size
                    </label>
                    <div className="p-3 bg-card border border-border rounded-xl group-hover:border-primary/50 transition-all group-hover:bg-accent/50 shadow-2xs">
                        {config.isCustom ? (
                            <span className="text-muted-foreground text-sm">Custom Size Entered</span>
                        ) : (
                            <div className="text-foreground font-semibold text-sm sm:text-base">
                                {config.standardW}&quot; W × {config.standardH}&quot; H{' '}
                                <span className="text-xs sm:text-sm text-muted-foreground font-normal ml-1.5">
                                    ({config.panels}-Panel)
                                </span>
                            </div>
                        )}
                    </div>
                </div>
            </DialogTrigger>
            <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-5xl gap-0 [&>button]:hidden">
                <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
                    <DialogTitle className="text-lg sm:text-xl text-foreground font-bold m-0 leading-none">
                        Select Standard Size
                    </DialogTitle>
                    <WindowCloseButton onClick={() => setOpen(false)} aria-label="Close standard size selector" />
                </div>

                <div className="p-4 sm:p-6 min-h-0 overflow-y-auto overscroll-contain touch-pan-y flex-1 bg-background">
                    <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                        <TabsList className="grid w-full grid-cols-3 bg-muted/60 border border-border !h-auto p-1 gap-1 rounded-xl">
                            {(['2', '3', '4'] as const).map((p) => (
                                <TabsTrigger
                                    key={p}
                                    value={p}
                                    className="rounded-lg py-2.5 text-center font-bold text-xs sm:text-sm data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                                >
                                    {p}-Panel
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        <TabsContent value="2">{renderSizes('2')}</TabsContent>
                        <TabsContent value="3">{renderSizes('3')}</TabsContent>
                        <TabsContent value="4">{renderSizes('4')}</TabsContent>
                    </Tabs>
                </div>
            </DialogContent>
        </Dialog>
    );
}
