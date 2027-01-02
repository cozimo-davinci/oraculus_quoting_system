import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Check } from 'lucide-react';
import { WindowCloseButton } from '@/components/ui/window-action-button';
import {
    capriGlazingOptions,
    amalfiGlazingOptions,
    getGlazingCost,
    getGlazingDisplayTitle,
    getGlazingVariantGroup,
    isGlazingOptionSelected,
} from '@sliding-doors/shared';
import { useQuoteStore } from '../../app/store/quoteStore';
import { useActiveCatalog } from '@/app/hooks/useActiveCatalog';
import { GlazingVariantPills } from './GlazingVariantPills';

interface GlazingModalProps {
    isOpen: boolean;
    onClose: () => void;
    category: 1 | 2;
}

const ITEMS_PER_PAGE = 5;

export function GlazingModal({ isOpen, onClose, category }: GlazingModalProps) {
    const config = useQuoteStore();
    const { catalog } = useActiveCatalog();
    const [page, setPage] = useState(1);

    const seriesGlazing = config.activeSeries === 'Amalfi' ? amalfiGlazingOptions : capriGlazingOptions;
    const allOptionsKeys = config.activeSeries === 'Amalfi'
        ? (category === 1 ? seriesGlazing.slice(0, 5) : seriesGlazing.slice(5))
        : (category === 1
            ? seriesGlazing.slice(0, 9)
            : [...seriesGlazing.slice(9, 15), seriesGlazing[6]]);

    const totalPages = Math.ceil(allOptionsKeys.length / ITEMS_PER_PAGE);
    const startIndex = (page - 1) * ITEMS_PER_PAGE;
    const currentOptions = allOptionsKeys.slice(startIndex, startIndex + ITEMS_PER_PAGE);

    const activeW = config.isCustom ? config.customW : config.standardW;
    const activeH = config.isCustom ? config.customH : config.standardH;
    const priceScale = config.projectType === 'renovation' ? catalog.rates.renovationMarkup : 1;

    const handleOptionClick = (baseName: string) => {
        const isSelected = isGlazingOptionSelected(config.selectedGlazing, baseName);
        const variantGroup = getGlazingVariantGroup(baseName);

        if (variantGroup) {
            if (isSelected) {
                config.setSelectedGlazing(null);
            } else {
                config.setSelectedGlazing(variantGroup.variants[0].value);
            }
            return;
        }

        if (isSelected) config.setSelectedGlazing(null);
        else config.setSelectedGlazing(baseName);
        onClose();
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => {
            if (!open) onClose();
            else setPage(1);
        }}>
            <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-md md:max-w-2xl gap-0 [&>button]:hidden">
                <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
                    <div className="min-w-0">
                        <DialogTitle className="text-lg sm:text-xl text-foreground font-bold m-0 leading-none mb-1.5">
                            Select Glazing Options {category}
                        </DialogTitle>
                        <DialogDescription className="text-muted-foreground text-xs sm:text-sm m-0 leading-snug">
                            Choose an upgraded glazing package for your sliding door.
                        </DialogDescription>
                    </div>
                    <WindowCloseButton onClick={onClose} aria-label="Close glazing options" />
                </div>

                <div className="p-4 min-h-0 overflow-y-auto overscroll-contain touch-pan-y flex-1 bg-background space-y-2.5 custom-scrollbar">
                    {currentOptions.map((opt, idx) => {
                        const rawPrice = getGlazingCost(config.activeSeries, opt.name, config.panels, activeW, activeH);
                        const displayPrice = rawPrice * priceScale;
                        const isDisabled = rawPrice === 0;
                        const isSelected = isGlazingOptionSelected(config.selectedGlazing, opt.name);
                        const variantGroup = getGlazingVariantGroup(opt.name);
                        const displayTitle = getGlazingDisplayTitle(opt.name);

                        return (
                            <div
                                key={`${opt.name}-${idx}`}
                                className={`w-full rounded-xl border transition-all ${
                                    isDisabled
                                        ? 'opacity-45 bg-muted/40 border-border'
                                        : isSelected
                                            ? 'bg-primary/10 dark:bg-primary/15 border-primary shadow-xs'
                                            : 'bg-card border-border hover:bg-accent/50 hover:border-primary/50'
                                }`}
                            >
                                <button
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() => !isDisabled && handleOptionClick(opt.name)}
                                    className={`w-full p-4 flex justify-between items-center text-left ${
                                        isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
                                    }`}
                                >
                                    <span className="block text-sm sm:text-base font-bold text-foreground pr-3">{displayTitle}</span>
                                    <div className="text-right flex flex-col items-end shrink-0">
                                        <span className="block font-bold font-mono text-sm sm:text-base text-primary">
                                            {isDisabled ? 'N/A' : `+$${displayPrice.toFixed(2)}`}
                                        </span>
                                        {isSelected && (
                                            <div className="flex items-center text-xs font-bold mt-0.5 text-primary">
                                                <Check className="h-3.5 w-3.5 mr-1" /> Selected
                                            </div>
                                        )}
                                    </div>
                                </button>
                                {isSelected && variantGroup && !isDisabled && (
                                    <div className="px-4 pb-4 -mt-1.5">
                                        <GlazingVariantPills
                                            group={variantGroup}
                                            selectedValue={config.selectedGlazing}
                                            onSelect={(val) => config.setSelectedGlazing(val)}
                                        />
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>

                <div className="p-3.5 sm:p-4 border-t border-border bg-muted/40 flex justify-between items-center gap-2 shrink-0">
                    <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => page > 1 && setPage(p => p - 1)} disabled={page === 1}>
                            Previous
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => page < totalPages && setPage(p => p + 1)} disabled={page === totalPages || totalPages === 0}>
                            Next
                        </Button>
                    </div>
                    <span className="text-xs sm:text-sm text-muted-foreground font-medium">
                        Page {page} of {Math.max(1, totalPages)}
                    </span>
                    <Button size="sm" onClick={onClose}>
                        Done
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
