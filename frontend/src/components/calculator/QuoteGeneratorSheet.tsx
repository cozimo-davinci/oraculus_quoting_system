import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle,
    SheetDescription,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ResponsiveSelect } from '@/components/ui/responsive-select';
import {
    Loader2,
    CheckSquare,
    Square,
    Layers,
    FileText,
    User,
    Mail,
    Phone,
    MapPin,
    AlertTriangle,
    Edit3,
} from 'lucide-react';
import { calculateDoorPrice, PDF_GET_OPTIONS_THRESHOLD } from '@sliding-doors/shared';
import { storePdfOptionSelection } from '@/lib/lineItemClipboard';
import { useQuoteStore } from '../../app/store/quoteStore';
import { useActiveCatalog } from '../../app/hooks/useActiveCatalog';
import { toast } from 'sonner';

interface QuoteGeneratorSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    existingQuoteId?: string | null;
    canEdit?: boolean;
    assignedToName?: string | null;
    isAssignedToCurrentUser?: boolean;
    onSaveQuote: () => Promise<boolean>;
    onEditCustomerInfo?: () => void;
}

export default function QuoteGeneratorSheet(props: QuoteGeneratorSheetProps) {
    if (!props.open) return null;
    return <QuoteGeneratorSheetInner {...props} />;
}

function QuoteGeneratorSheetInner({
    open,
    onOpenChange,
    existingQuoteId,
    canEdit = true,
    assignedToName,
    isAssignedToCurrentUser = true,
    onSaveQuote,
    onEditCustomerInfo,
}: QuoteGeneratorSheetProps) {
    const navigate = useNavigate();
    const config = useQuoteStore();
    const { activeOptionTabId } = useQuoteStore();
    const { catalog } = useActiveCatalog();

    const [isGenerating, setIsGenerating] = useState(false);
    const generatingRef = useRef(false);
    const [selectedOptionIds, setSelectedOptionIds] = useState<string[]>([]);
    const [pdfMode, setPdfMode] = useState<'pricing' | 'no-pricing'>('pricing');
    const hasRepName = Boolean(assignedToName && assignedToName.trim().length > 0);
    const [includeRepName, setIncludeRepName] = useState(hasRepName);

    useEffect(() => {
        if (open) {
            setSelectedOptionIds(useQuoteStore.getState().optionTabs.map((t) => t.id));
            setIncludeRepName(hasRepName);
        }
    }, [open, hasRepName]);

    const handleGenerate = async () => {
        if (generatingRef.current) return;
        if (!existingQuoteId) {
            toast.error('No active quote ID found.');
            return;
        }
        if (selectedOptionIds.length === 0) {
            toast.error('Select at least one line item to include.');
            return;
        }

        generatingRef.current = true;
        setIsGenerating(true);
        const allTabIds = useQuoteStore.getState().optionTabs.map((t) => t.id);
        const isSubset = selectedOptionIds.length < allTabIds.length;
        const params = new URLSearchParams();
        if (pdfMode !== 'pricing') params.set('pricing', 'false');
        if (hasRepName && includeRepName) params.set('rep', 'true');
        if (isSubset) {
            if (selectedOptionIds.length > PDF_GET_OPTIONS_THRESHOLD) {
                params.set('sel', storePdfOptionSelection(selectedOptionIds));
            } else {
                params.set('options', selectedOptionIds.join(','));
            }
        }
        const qs = params.toString();
        const targetUrl = `/quote/preview/${encodeURIComponent(existingQuoteId)}${qs ? `?${qs}` : ''}`;
        const needsSave = canEdit && useQuoteStore.getState().isDirty;

        // Open blank tab synchronously under user gesture so Safari/Firefox do not block popup after await
        const previewWin = needsSave ? window.open('', '_blank') : null;

        try {
            if (needsSave) {
                const ok = await onSaveQuote();
                if (!ok) {
                    previewWin?.close();
                    return;
                }
            }

            if (previewWin) {
                previewWin.location.href = targetUrl;
            } else {
                window.open(targetUrl, '_blank');
            }
            onOpenChange(false);
        } catch {
            previewWin?.close();
        } finally {
            generatingRef.current = false;
            setIsGenerating(false);
        }
    };

    const fullAddress = [
        config.customerAddress,
        config.customerCity,
        config.customerProvince,
        config.customerPostalCode,
    ]
        .filter(Boolean)
        .join(', ');

    const allTabs = config.getAllOptionTabs();

    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent className="top-4 bottom-4 left-3 right-3 my-auto h-fit max-h-[86dvh] w-auto rounded-2xl border border-border sm:top-4 sm:bottom-4 sm:right-4 sm:left-auto sm:my-0 sm:h-auto sm:max-h-none sm:w-[560px] sm:max-w-[560px] sm:rounded-2xl flex flex-col p-0 bg-card text-foreground overflow-hidden shadow-2xl">
                {/* Sticky Sheet Header with Template Dropdown + Generate Action */}
                <div className="p-4 sm:p-5 border-b border-border bg-muted/40 space-y-3.5 shrink-0">
                    <SheetHeader className="p-0 text-left space-y-1 pr-12">
                        <SheetTitle className="text-lg sm:text-xl font-bold text-foreground flex items-center gap-2">
                            <FileText className="w-5 h-5 text-primary shrink-0" /> Export Quote PDF
                        </SheetTitle>
                        <SheetDescription className="text-muted-foreground text-xs">
                            Choose a PDF template and review the customer &amp; line items before generating.
                        </SheetDescription>
                    </SheetHeader>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <ResponsiveSelect
                            ariaLabel="PDF Template Mode"
                            value={pdfMode}
                            onValueChange={(next) => setPdfMode(next as 'pricing' | 'no-pricing')}
                            triggerClassName="h-10 w-full sm:flex-1 sm:min-w-[200px] rounded-xl bg-background text-sm font-semibold"
                            options={[
                                { value: 'pricing', label: 'Pricing Quote (Prices & Totals)' },
                                { value: 'no-pricing', label: 'No Pricing (Tech Specs Only)' },
                            ]}
                        />

                        <Button
                            onClick={() => void handleGenerate()}
                            disabled={isGenerating || selectedOptionIds.length === 0}
                            className="h-10 w-fit self-start sm:self-auto px-5 font-semibold shrink-0"
                        >
                            {isGenerating ? (
                                <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    {canEdit && config.isDirty ? 'Saving...' : 'Opening...'}
                                </>
                            ) : canEdit && config.isDirty ? (
                                'Save & Generate PDF'
                            ) : (
                                'Generate PDF'
                            )}
                        </Button>
                    </div>

                    {canEdit && config.isDirty && (
                        <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="w-4 h-4 shrink-0" />
                            <span>You have unsaved changes. Clicking <strong>Save &amp; Generate PDF</strong> will save your quote first.</span>
                        </div>
                    )}

                    {/* Sales Rep Name Toggle (disabled with persistent inline helper text when blank) */}
                    <div className="rounded-lg border border-border bg-background/80 px-3 py-2 space-y-1">
                        <div className="flex items-center justify-between gap-3">
                            <label
                                htmlFor="pdf-include-rep-toggle"
                                className={`text-xs font-semibold ${hasRepName ? 'text-foreground cursor-pointer' : 'text-muted-foreground cursor-not-allowed'}`}
                            >
                                Include sales rep name{hasRepName ? ` (${assignedToName?.trim()})` : ''}
                            </label>
                            <Switch
                                id="pdf-include-rep-toggle"
                                checked={hasRepName && includeRepName}
                                onCheckedChange={setIncludeRepName}
                                disabled={!hasRepName}
                            />
                        </div>
                        {!hasRepName && (
                            <p className="text-[11px] text-muted-foreground leading-snug">
                                {isAssignedToCurrentUser
                                    ? 'Your profile is missing a full name. '
                                    : 'The assigned rep’s profile is missing a full name. '}
                                {isAssignedToCurrentUser && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onOpenChange(false);
                                            navigate('/profile');
                                        }}
                                        className="font-semibold text-primary hover:underline cursor-pointer"
                                    >
                                        Open Profile Settings
                                    </button>
                                )}
                                {!isAssignedToCurrentUser && 'They can add it in Profile Settings. '}
                                You can still export the PDF without it.
                            </p>
                        )}
                    </div>
                </div>

                {/* Body: Read-Only Customer Card + Line Item Checkboxes */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar p-4 sm:p-5 space-y-4">
                    {/* Customer Summary Card */}
                    <div className="rounded-xl border border-border bg-background p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 min-w-0">
                                <User className="w-3.5 h-3.5 text-primary shrink-0" /> Customer Information
                            </span>
                            {canEdit && onEditCustomerInfo && (
                                <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    onClick={() => {
                                        onOpenChange(false);
                                        onEditCustomerInfo();
                                    }}
                                    className="shrink-0 whitespace-nowrap gap-1.5 font-semibold"
                                >
                                    <Edit3 className="w-3 h-3" /> Edit
                                </Button>
                            )}
                        </div>
                        <div className="text-base font-bold text-foreground">
                            {config.customerName?.trim() || 'Valued Customer'}
                        </div>
                        {!config.customerName?.trim() && (
                            <p className="text-xs text-muted-foreground">
                                Customer name is blank — PDF will default to &ldquo;Valued Customer&rdquo; unless edited in the Calculator header.
                            </p>
                        )}
                        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground pt-1">
                            {config.customerEmail && (
                                <span className="inline-flex items-center gap-1.5">
                                    <Mail className="w-3.5 h-3.5" /> {config.customerEmail}
                                </span>
                            )}
                            {config.customerPhone && (
                                <span className="inline-flex items-center gap-1.5">
                                    <Phone className="w-3.5 h-3.5" /> {config.customerPhone}
                                </span>
                            )}
                            {fullAddress && (
                                <span className="inline-flex items-center gap-1.5">
                                    <MapPin className="w-3.5 h-3.5" /> {fullAddress}
                                </span>
                            )}
                        </div>
                        {config.notes?.trim() && (
                            <div className="mt-2 pt-2 border-t border-border text-xs text-muted-foreground">
                                <span className="font-semibold text-foreground block mb-0.5">General Project Notes (Page 1):</span>
                                <p className="whitespace-pre-wrap break-words">{config.notes}</p>
                            </div>
                        )}
                    </div>

                    {/* Line Items Selection */}
                    <div className="rounded-xl border border-border bg-background p-4 space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                <Layers className="w-3.5 h-3.5 text-primary" /> Line Items ({selectedOptionIds.length} / {allTabs.length})
                            </span>
                            {allTabs.length > 1 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedOptionIds.length === allTabs.length) {
                                            setSelectedOptionIds([activeOptionTabId]);
                                        } else {
                                            setSelectedOptionIds(allTabs.map((t) => t.id));
                                        }
                                    }}
                                    className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                                >
                                    {selectedOptionIds.length === allTabs.length ? 'Only Active' : 'Select All'}
                                </button>
                            )}
                        </div>
                        <div className="space-y-2">
                            {allTabs.map((tab) => {
                                const isSelected = selectedOptionIds.includes(tab.id);
                                const pb = calculateDoorPrice(tab.config, catalog);
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() =>
                                            setSelectedOptionIds((prev) =>
                                                isSelected ? prev.filter((id) => id !== tab.id) : [...prev, tab.id]
                                            )
                                        }
                                        className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                                            isSelected
                                                ? 'bg-primary/10 border-primary/40'
                                                : 'bg-card border-border hover:bg-accent/50'
                                        }`}
                                    >
                                        {isSelected ? (
                                            <CheckSquare className="w-4 h-4 text-primary shrink-0" />
                                        ) : (
                                            <Square className="w-4 h-4 text-muted-foreground shrink-0" />
                                        )}
                                        <div className="flex-1 min-w-0">
                                            <div className="text-sm font-semibold text-foreground truncate">{tab.name}</div>
                                            <div className="text-xs text-muted-foreground">
                                                {tab.config.panels}-Panel {tab.config.activeSeries} &bull; {tab.config.exteriorColor} &bull; Qty {tab.config.doorQuantity}
                                            </div>
                                        </div>
                                        {pdfMode === 'pricing' && (
                                            <span className="text-xs font-mono font-bold text-primary shrink-0">
                                                ${pb.total.toFixed(2)}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            </SheetContent>
        </Sheet>
    );
}
