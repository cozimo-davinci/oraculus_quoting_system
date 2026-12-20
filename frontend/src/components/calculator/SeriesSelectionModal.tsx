import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useQuoteStore } from "../../app/store/quoteStore";
import { useAuth } from "@/context/AuthContext";
import type { DoorSeries } from "../../services/calculatorTypes";
import { Lock } from "lucide-react";
import { WindowCloseButton } from "@/components/ui/window-action-button";

interface SeriesSelectionModalProps {
    open: boolean;
    setOpen: (open: boolean) => void;
}

const seriesData: { id: DoorSeries; name: string; description: string; features: string[] }[] = [
    {
        id: 'Capri',
        name: 'Capri 3.0',
        description: 'Architectural Sliding Door System',
        features: ['5 7/8" & 7 7/8" Frame Depths', 'Standard & Custom Sizes', 'Double & Triple Glazing Options']
    },
    {
        id: 'Amalfi',
        name: 'Amalfi 1.0',
        description: 'Premium Thermal Performance',
        features: ['5 7/8" & 7 7/8" Frame Depths', 'Enhanced SDL Options', 'Robust Profile Design']
    },
    {
        id: 'Rimini',
        name: 'Rimini',
        description: 'Coming Soon',
        features: ['Contemporary Slim Lines', 'Maximized Glass Area', 'Minimalist Hardware']
    },
    {
        id: 'Aria',
        name: 'Aria',
        description: 'Coming Soon',
        features: ['Folding Door System', 'Seamless Indoor/Outdoor', 'Top-Hung Design']
    }
];

export function SeriesSelectionModal({ open, setOpen }: SeriesSelectionModalProps) {
    const activeSeries = useQuoteStore(state => state.activeSeries);
    const setSeries = useQuoteStore(state => state.setSeries);
    const { user } = useAuth();

    const isSeriesPermitted = (id: DoorSeries): boolean => {
        if (id !== 'Capri' && id !== 'Amalfi') return false;
        if (!user || user.role === 'sysadmin') return true;
        return user.allowedSeries.includes(id);
    };

    const handleSelect = (id: DoorSeries) => {
        if (isSeriesPermitted(id)) {
            setSeries(id);
            setOpen(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="p-0 bg-card border border-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-3xl lg:max-w-4xl gap-0 [&>button]:hidden text-foreground">
                <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
                    <div className="min-w-0">
                        <DialogTitle className="text-lg sm:text-xl font-bold text-foreground">Select Door Series</DialogTitle>
                        <DialogDescription className="text-muted-foreground">
                            Choose an enabled architectural door system for this line item.
                        </DialogDescription>
                    </div>
                    <WindowCloseButton onClick={() => setOpen(false)} aria-label="Close door series selector" />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 sm:p-6 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar bg-background">
                    {seriesData.map(series => {
                        const isActive = activeSeries === series.id;
                        const isReleased = series.id === 'Capri' || series.id === 'Amalfi';
                        const isPermitted = isSeriesPermitted(series.id);

                        return (
                            <div
                                key={series.id}
                                onClick={() => handleSelect(series.id)}
                                aria-disabled={!isPermitted}
                                className={`
                                    relative p-5 rounded-xl border transition-all duration-200
                                    ${isActive
                                        ? 'bg-primary/10 border-primary shadow-sm'
                                        : isPermitted
                                            ? 'bg-card border-border hover:bg-accent cursor-pointer'
                                            : 'bg-muted/40 border-border opacity-55 cursor-not-allowed'
                                    }
                                `}
                            >
                                <div className="flex justify-between items-start mb-3 gap-2">
                                    <h3 className={`text-xl font-bold ${isActive ? 'text-primary' : 'text-foreground'}`}>
                                        {series.name}
                                    </h3>
                                    {isActive && (
                                        <span className="bg-primary text-primary-foreground text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                                            Active
                                        </span>
                                    )}
                                    {!isReleased && (
                                        <span className="bg-muted text-muted-foreground text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                                            Coming Soon
                                        </span>
                                    )}
                                    {isReleased && !isPermitted && (
                                        <span className="inline-flex items-center gap-1 bg-muted text-muted-foreground text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                                            <Lock className="w-3 h-3" /> Restricted
                                        </span>
                                    )}
                                </div>
                                <p className="text-sm text-muted-foreground mb-4">
                                    {isReleased && !isPermitted
                                        ? 'Contact SysAdmin from your Profile page to request access to this series.'
                                        : series.description}
                                </p>

                                <ul className="space-y-1.5">
                                    {series.features.map((feature, idx) => (
                                        <li key={idx} className="flex items-center text-sm text-foreground/80 border-t border-border/60 pt-1.5">
                                            <span className="w-1.5 h-1.5 rounded-full bg-primary mr-2"></span>
                                            {feature}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        );
                    })}
                </div>
            </DialogContent>
        </Dialog>
    );
}
