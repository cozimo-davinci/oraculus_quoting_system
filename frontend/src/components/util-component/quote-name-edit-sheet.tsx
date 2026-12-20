import { useState, useEffect } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, Edit3, Save } from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import type { Quote } from '@/app/routes/Dashboard';

interface QuoteNameEditSheetProps {
    quote: Quote | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSuccess: () => void;
}

export function QuoteNameEditSheet({ quote, open, onOpenChange, onSuccess }: QuoteNameEditSheetProps) {
    const [name, setName] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (open && quote) {
            setName(quote.quote_name || quote.customer_name || '');
        }
    }, [open, quote]);

    const handleSave = async () => {
        if (!quote) return;
        setIsSaving(true);
        try {
            await API.patch(`/quotes/${quote.id}`, { quote_name: name });
            toast.success('Quote name updated');
            onSuccess();
            onOpenChange(false);
        } catch (error: unknown) {
            const err = error as { response?: { data?: { error?: string } } };
            const errorMsg = err.response?.data?.error || 'Could not update quote name. Please try again.';
            console.error('Failed to update quote name:', err.response?.data || err);
            toast.error('Update Failed', { description: errorMsg });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent className="top-4 bottom-4 left-3 right-3 my-auto h-fit max-h-[86dvh] w-auto rounded-2xl border border-border sm:top-4 sm:bottom-4 sm:right-4 sm:left-auto sm:my-0 sm:h-auto sm:max-h-none sm:w-[460px] sm:max-w-[460px] sm:rounded-2xl bg-card text-foreground p-6 shadow-2xl">
                <SheetHeader className="mb-6 p-0 pr-12 text-left">
                    <SheetTitle className="text-xl font-bold flex items-center gap-2 text-foreground">
                        <Edit3 className="w-5 h-5 text-primary" /> Rename Quote
                    </SheetTitle>
                    <SheetDescription className="text-muted-foreground">
                        Update the display name for this quote. Customer details remain untouched.
                    </SheetDescription>
                </SheetHeader>

                <div className="grid gap-6 py-4">
                    <div className="space-y-3">
                        <Label htmlFor="quoteName" className="font-semibold">
                            Quote Name
                        </Label>
                        <Input
                            id="quoteName"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="e.g. Smith Residence - Master Bedroom"
                            className="bg-background border-input h-11"
                            autoFocus
                        />
                    </div>
                </div>

                <SheetFooter className="mt-6 flex sm:justify-start">
                    <Button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving || !name.trim()}
                        className="w-fit px-6 font-semibold"
                    >
                        {isSaving ? (
                            <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Saving...</>
                        ) : (
                            <><Save className="w-4 h-4 mr-2" /> Save Changes</>
                        )}
                    </Button>
                </SheetFooter>
            </SheetContent>
        </Sheet>
    );
}
