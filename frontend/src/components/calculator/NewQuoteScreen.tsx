import React, { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
    ExpandableScreen,
    ExpandableScreenContent,
    ExpandableScreenTrigger,
    useExpandableScreen
} from "@/components/ui/expandable-screen";
import { useNavigate } from 'react-router-dom';
import API from '@/services/api';
import { Loader2, FilePlus, UserCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { CustomerInfoFields, type CustomerFormValues } from "./CustomerInfoFields";

function NewQuoteForm({ onComplete }: { onComplete?: (quoteId?: string) => void }) {
    const navigate = useNavigate();
    const { collapse } = useExpandableScreen();
    const [isGenerating, setIsGenerating] = useState(false);
    const submittingRef = useRef(false);
    const cancelledRef = useRef(false);
    const navTimerRef = useRef<number | null>(null);
    const clientIdRef = useRef<string>(crypto.randomUUID());

    useEffect(() => {
        return () => {
            if (navTimerRef.current !== null) {
                window.clearTimeout(navTimerRef.current);
                navTimerRef.current = null;
            }
        };
    }, []);

    const [formData, setFormData] = useState<CustomerFormValues>({
        quoteName: '',
        customerName: '',
        email: '',
        phone: '',
        address: '',
        city: '',
        province: '',
        postalCode: '',
        notes: '',
    });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submittingRef.current) return;
        const trimmedName = (formData.quoteName || '').trim();
        if (!trimmedName) return;

        submittingRef.current = true;
        cancelledRef.current = false;
        setIsGenerating(true);
        try {
            const { data } = await API.post('/quotes', {
                clientId: clientIdRef.current,
                quoteName: trimmedName,
                customerName: formData.customerName.trim() || undefined,
                email: formData.email.trim() || undefined,
                phone: formData.phone.trim() || undefined,
                address: formData.address.trim() || undefined,
                city: formData.city.trim() || undefined,
                province: formData.province.trim() || undefined,
                postalCode: formData.postalCode.trim() || undefined,
                notes: formData.notes.trim() || undefined,
                status: 'draft',
            });

            const createdQuoteId: string | undefined = data?.quoteId || data?.quote?.id;
            if (!createdQuoteId) {
                throw new Error('Missing quoteId in response');
            }

            // Rotate idempotency UUID only after confirmed creation
            clientIdRef.current = crypto.randomUUID();
            toast.success("Quote initialized", {
                description: `Draft "${trimmedName}" is ready in the Calculator.`,
                duration: 4000,
            });
            collapse();
            if (!cancelledRef.current) {
                if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
                navTimerRef.current = window.setTimeout(() => {
                    navTimerRef.current = null;
                    onComplete?.(createdQuoteId);
                    navigate(`/calculator?quoteId=${encodeURIComponent(createdQuoteId)}`);
                }, 220);
            }
        } catch (err) {
            console.error('Failed to initialize quote:', err);
            toast.error("Failed to initialize quote", {
                description: "Please verify your connection and try again.",
                duration: 4000,
            });
            submittingRef.current = false;
            setIsGenerating(false);
        }
    };

    return (
        <div className="flex flex-col lg:flex-row h-full w-full max-w-6xl mx-auto p-6 sm:p-10 lg:p-14 gap-10 lg:gap-16 text-foreground">
            <div className="w-full lg:w-5/12 flex flex-col justify-center">
                <h2 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-foreground tracking-tight mb-6 pr-12 sm:pr-14">
                    Start a New Quote
                </h2>
                <div className="space-y-4">
                    <div className="flex items-start gap-4 p-5 rounded-2xl bg-muted/60 border border-border">
                        <div className="shrink-0 mt-0.5 w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center border border-primary/20">
                            <FilePlus className="w-4 h-4 text-primary" />
                        </div>
                        <div>
                            <h4 className="font-semibold text-foreground mb-1">Quote-First Workspace</h4>
                            <p className="text-muted-foreground text-sm leading-relaxed">
                                Creates a secure Postgres draft immediately so every line item, revision, and PDF export stays synced.
                            </p>
                        </div>
                    </div>
                    <div className="flex items-start gap-4 p-5 rounded-2xl bg-muted/60 border border-border">
                        <div className="shrink-0 mt-0.5 w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center border border-primary/20">
                            <UserCheck className="w-4 h-4 text-primary" />
                        </div>
                        <div>
                            <h4 className="font-semibold text-foreground mb-1">Optional Customer Info</h4>
                            <p className="text-muted-foreground text-sm leading-relaxed">
                                Enter customer details now or edit them anytime from the Calculator header before generating PDFs.
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="w-full lg:w-7/12 flex flex-col justify-center">
                <form onSubmit={handleSubmit} className="space-y-6 w-full">
                    <div className="bg-card p-6 rounded-2xl border border-border shadow-sm">
                        <CustomerInfoFields
                            values={formData}
                            onChange={(patch) => setFormData((prev) => ({ ...prev, ...patch }))}
                            showQuoteName
                            quoteNameRequired
                        />
                    </div>

                    <div className="flex flex-wrap gap-3 justify-end">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                                cancelledRef.current = true;
                                if (navTimerRef.current !== null) {
                                    window.clearTimeout(navTimerRef.current);
                                    navTimerRef.current = null;
                                }
                                collapse();
                            }}
                            disabled={isGenerating}
                            className="h-11 px-6"
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            disabled={isGenerating || !(formData.quoteName || '').trim()}
                            className="h-11 px-8 font-semibold rounded-xl"
                        >
                            {isGenerating ? (
                                <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    Starting...
                                </>
                            ) : (
                                'Start Project'
                            )}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
}

interface NewQuoteScreenProps {
    className?: string;
    layoutId?: string;
    trigger?: React.ReactNode;
    hideTrigger?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onComplete?: (quoteId?: string) => void;
}

export function NewQuoteScreen({
    className,
    layoutId = "new-quote-card",
    trigger,
    hideTrigger = false,
    open,
    onOpenChange,
    onComplete,
}: NewQuoteScreenProps) {
    return (
        <ExpandableScreen
            layoutId={layoutId}
            open={open}
            onExpandChange={onOpenChange}
            triggerRadius="14px"
            contentRadius="24px"
        >
            {!hideTrigger && (
                <ExpandableScreenTrigger className={cn(trigger ? "inline-block" : "w-full h-full block", className)}>
                    {trigger ?? (
                        <div className="flex flex-col items-center justify-center gap-2 h-full w-full py-4 bg-muted/70 hover:bg-accent rounded-xl transition-all text-foreground border border-border group cursor-pointer">
                            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center group-hover:scale-105 transition-transform">
                                <FilePlus className="w-5 h-5 text-primary" />
                            </div>
                            <span className="text-sm font-medium tracking-wide">New Quote</span>
                        </div>
                    )}
                </ExpandableScreenTrigger>
            )}

            <ExpandableScreenContent
                useSharedLayout={!hideTrigger}
                className="bg-background shadow-2xl overflow-y-auto w-[96vw] h-[94vh] max-w-none border border-border rounded-[28px] z-[70] m-auto"
            >
                <NewQuoteForm onComplete={onComplete} />
            </ExpandableScreenContent>
        </ExpandableScreen>
    );
}
