import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useQuoteStore } from '../../app/store/quoteStore';
import { WindowCloseButton } from '@/components/ui/window-action-button';
import { Palette, Maximize, GripHorizontal, Settings, Box, Wrench, Shield, Check } from 'lucide-react';

interface CustomRemovalModalProps {
    open: boolean;
    setOpen: (open: boolean) => void;
}

export function CustomRemovalModal({ open, setOpen }: CustomRemovalModalProps) {
    const config = useQuoteStore();

    // Local state to track which toggles are selected for removal
    const [selections, setSelections] = useState({
        colors: false,
        transom: false,
        sidelites: false,
        glazing: false,
        brickmold: false,
        jambExtension: false,
        locks: false,
        packages: false,
        blinds: false
    });

    const toggleSelection = (key: keyof typeof selections) => {
        setSelections(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const handleApply = () => {
        if (selections.colors) config.resetColors();
        if (selections.transom) config.resetTransom();
        if (selections.sidelites) config.resetSidelites();
        if (selections.glazing) config.resetGlazing();
        if (selections.brickmold) config.resetBrickmold();
        if (selections.jambExtension) config.resetJambExtension();
        if (selections.locks) config.resetLocks();
        if (selections.packages) config.resetPackages();
        if (selections.blinds) config.resetBlinds();

        // Reset local state and close modal
        setSelections({
            colors: false,
            transom: false,
            sidelites: false,
            glazing: false,
            brickmold: false,
            jambExtension: false,
            locks: false,
            packages: false,
            blinds: false
        });
        setOpen(false);
    };

    const removalItems = [
        { key: 'colors' as const, label: 'Colors', icon: <Palette className="w-5 h-5 text-pink-400" /> },
        { key: 'transom' as const, label: 'Transom', icon: <Maximize className="w-5 h-5 text-emerald-400" /> },
        { key: 'sidelites' as const, label: 'Sidelites', icon: <GripHorizontal className="w-5 h-5 text-blue-400" /> },
        { key: 'glazing' as const, label: 'Glazing Upgrades', icon: <Box className="w-5 h-5 text-indigo-400" /> },
        { key: 'brickmold' as const, label: 'Brickmold', icon: <Settings className="w-5 h-5 text-orange-400" /> },
        { key: 'jambExtension' as const, label: 'Jamb Extension', icon: <Wrench className="w-5 h-5 text-stone-400" /> },
        { key: 'locks' as const, label: 'Locks & Hardware', icon: <Shield className="w-5 h-5 text-rose-400" /> },
        { key: 'packages' as const, label: 'Packages', icon: <Palette className="w-5 h-5 text-purple-400" /> },
        { key: 'blinds' as const, label: 'Custom Mini Blinds', icon: <Box className="w-5 h-5 text-sky-400" /> }
    ];

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-4xl gap-0 [&>button]:hidden">
                <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
                    <DialogTitle className="text-lg sm:text-xl text-foreground font-bold m-0 leading-none">
                        Custom Removal
                    </DialogTitle>
                    <WindowCloseButton onClick={() => setOpen(false)} aria-label="Close custom removal" />
                </div>

                <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain touch-pan-y flex-grow bg-background">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {removalItems.map((item) => (
                            <div
                                key={item.key}
                                onClick={() => toggleSelection(item.key)}
                                className={`flex flex-col items-center justify-center p-5 border rounded-xl cursor-pointer transition-all gap-3 text-center
                                    ${selections[item.key]
                                        ? 'bg-destructive/10 border-destructive text-destructive'
                                        : 'bg-card border-border hover:bg-accent text-foreground'}`}
                            >
                                <div className={`p-3 rounded-full ${selections[item.key] ? 'bg-destructive/15' : 'bg-muted'}`}>
                                    {item.icon}
                                </div>
                                <span className="font-semibold text-sm">{item.label}</span>
                                <Switch
                                    checked={selections[item.key]}
                                    onCheckedChange={() => toggleSelection(item.key)}
                                />
                            </div>
                        ))}
                    </div>
                </div>

                <DialogFooter className="p-4 border-t border-border bg-muted/40 sm:justify-end">
                    <Button variant="ghost" onClick={() => setOpen(false)} className="mr-2">
                        Cancel
                    </Button>
                    <Button
                        variant="destructive"
                        onClick={handleApply}
                    >
                        <Check className="w-4 h-4 mr-2" /> Apply Removals
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
