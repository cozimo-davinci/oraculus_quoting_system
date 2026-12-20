import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuoteStore } from '../../app/store/quoteStore';
import { useState, useMemo } from "react";
import { capriColors as colors } from '@sliding-doors/shared';
import { Search } from "lucide-react";
import { WindowCloseButton } from "@/components/ui/window-action-button";

export function ColorPicker({ type, variant = 'default', disabled = false }: { type: 'exterior' | 'interior', variant?: 'default' | 'swatch', disabled?: boolean }) {
    const config = useQuoteStore();
    const [open, setOpen] = useState(false);
    const [page, setPage] = useState(1);
    const [searchQuery, setSearchQuery] = useState("");

    const currentColor = type === 'exterior' ? config.exteriorColor : config.interiorColor;
    const currentHex = colors.find(c => c.name === currentColor)?.hsl || '#ccc';

    const filteredColors = useMemo(() => {
        if (!searchQuery.trim()) return colors;
        const lowerQuery = searchQuery.toLowerCase();
        return colors.filter(c => c.name.toLowerCase().includes(lowerQuery));
    }, [searchQuery]);

    const perPage = 12;
    const totalPages = Math.ceil(filteredColors.length / perPage) || 1;
    const start = (page - 1) * perPage;
    const pageColors = filteredColors.slice(start, start + perPage);

    return (
        <Dialog open={!disabled && open} onOpenChange={(isOpen) => {
            if (disabled) return;
            setOpen(isOpen);
            if (isOpen) {
                setPage(1);
                setSearchQuery("");
            }
        }}>
            <DialogTrigger asChild disabled={disabled}>
                {variant === 'default' ? (
                    <div className={disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer group'}>
                        <label className={`block text-sm font-bold mb-2 text-muted-foreground transition-colors capitalize ${disabled ? 'cursor-not-allowed' : 'group-hover:text-foreground cursor-pointer'}`}>
                            {type} Color
                        </label>
                        <div className={`flex items-center gap-3 p-3 bg-card border border-border rounded-xl transition-all shadow-2xs ${disabled ? '' : 'hover:bg-accent/60 group-hover:border-primary/50'}`}>
                            <div
                                className="w-8 h-8 rounded-full border border-border shadow-sm shrink-0"
                                style={{ backgroundColor: currentHex }}
                            />
                            <span className="font-semibold text-sm text-foreground truncate">{currentColor}</span>
                        </div>
                    </div>
                ) : (
                    /* Rendered on the always-light Platinum DoorVisualizer card */
                    <div className={`flex flex-col items-center gap-3 ${disabled ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer group'}`}>
                        <div className="flex items-center gap-3">
                            <span className={`text-gray-600 uppercase text-xs font-bold tracking-wider transition-colors ${disabled ? '' : 'group-hover:text-[#1F4E5A]'}`}>
                                {type}
                            </span>
                            <div
                                className={`w-8 h-8 rounded-full border-[3px] border-black transition-all duration-300 relative ${disabled ? '' : 'group-hover:scale-110'}`}
                                style={{ backgroundColor: currentHex, boxShadow: '0 1px 3px rgba(0,0,0,0.15), inset 0 1px 0 rgba(255,255,255,0.6)' }}
                            />
                        </div>
                        <span className={`text-xs text-gray-900 font-bold bg-gray-100 px-3 py-1 rounded-full border border-gray-900 transition-colors ${disabled ? '' : 'group-hover:bg-white'}`}>
                            {currentColor}
                        </span>
                    </div>
                )}
            </DialogTrigger>
            <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-[90vw] md:max-w-[80vw] lg:max-w-5xl gap-0 [&>button]:hidden">
                <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
                    <DialogTitle className="text-lg sm:text-xl text-foreground font-bold m-0 leading-none">
                        Select {type === 'exterior' ? 'Exterior' : 'Interior'} Color
                    </DialogTitle>
                    <WindowCloseButton onClick={() => setOpen(false)} aria-label="Close color picker" />
                </div>

                {/* Search Bar */}
                <div className="p-3.5 sm:p-4 border-b border-border bg-muted/25 shrink-0">
                    <div className="relative max-w-md mx-auto">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <Input
                            type="text"
                            placeholder="Search color name..."
                            value={searchQuery}
                            onChange={(e) => {
                                setSearchQuery(e.target.value);
                                setPage(1);
                            }}
                            className="w-full pl-10 bg-background border-input text-foreground placeholder:text-muted-foreground text-base sm:text-sm"
                        />
                    </div>
                </div>

                <div className="p-4 sm:p-6 min-h-0 overflow-y-auto overscroll-contain touch-pan-y flex-1 bg-background">
                    {pageColors.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4">
                            {pageColors.map((c) => {
                                const isSelected = currentColor === c.name;
                                return (
                                    <button
                                        type="button"
                                        key={c.name}
                                        onClick={() => {
                                            if (type === 'exterior') config.setExteriorColor(c.name);
                                            else config.setInteriorColor(c.name);
                                            setOpen(false);
                                        }}
                                        className={`bg-card border rounded-xl p-2.5 cursor-pointer hover:border-primary/60 hover:bg-accent/50 transition-all flex flex-col gap-2 text-center ${
                                            isSelected ? 'border-primary ring-2 ring-primary/25 bg-primary/10' : 'border-border'
                                        }`}
                                    >
                                        <div
                                            className="h-16 w-full rounded-lg border border-border/60 shadow-inner"
                                            style={{ backgroundColor: c.hsl }}
                                        />
                                        <div className="text-center text-xs text-foreground font-semibold leading-tight min-h-[28px] flex items-center justify-center break-words" title={c.name}>
                                            {c.name}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="flex flex-col items-center justify-center h-full text-muted-foreground py-12">
                            <Search className="w-10 h-10 mb-3 opacity-40" />
                            <p className="text-sm">No colors found matching &ldquo;{searchQuery}&rdquo;</p>
                        </div>
                    )}
                </div>

                <div className="p-3.5 sm:p-4 border-t border-border bg-muted/40 flex justify-between items-center shrink-0">
                    <Button
                        onClick={() => page > 1 && setPage(page - 1)}
                        variant="outline"
                        size="sm"
                        disabled={page === 1}
                    >
                        Previous
                    </Button>
                    <span className="text-xs sm:text-sm text-muted-foreground font-medium">
                        Page {page} of {totalPages}
                    </span>
                    <Button
                        onClick={() => page < totalPages && setPage(page + 1)}
                        variant="outline"
                        size="sm"
                        disabled={page === totalPages}
                    >
                        Next
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
