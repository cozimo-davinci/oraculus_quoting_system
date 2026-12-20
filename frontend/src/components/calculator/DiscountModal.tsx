import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuoteStore } from '../../app/store/quoteStore';
import { useState } from "react";
import { CirclePoundSterling } from "lucide-react";
import { WindowCloseButton } from "@/components/ui/window-action-button";

export function DiscountModal() {
    const config = useQuoteStore();
    const [open, setOpen] = useState(false);

    // Local state for the modal text inputs
    const [discountVal, setDiscountVal] = useState(config.discountValue.toString());
    const [discountType, setDiscountType] = useState<'percent' | 'dollar'>(config.discountType);

    const [surchargeVal, setSurchargeVal] = useState(config.surchargeValue.toString());
    const [surchargeType, setSurchargeType] = useState<'percent' | 'dollar'>(config.surchargeType);

    const handleApplyDiscount = () => {
        config.setDiscount(parseFloat(discountVal) || 0, discountType);
        setOpen(false);
    };

    const handleApplySurcharge = () => {
        config.setSurcharge(parseFloat(surchargeVal) || 0, surchargeType);
        setOpen(false);
    };

    const handleClear = () => {
        config.setDiscount(0, 'percent');
        config.setSurcharge(0, 'percent');
        setDiscountVal('0');
        setSurchargeVal('0');
        setOpen(false);
    };

    return (
        <Dialog open={open} onOpenChange={(isOpen) => {
            setOpen(isOpen);
            if (isOpen) {
                setDiscountVal(config.discountValue.toString());
                setDiscountType(config.discountType);
                setSurchargeVal(config.surchargeValue.toString());
                setSurchargeType(config.surchargeType);
            }
        }}>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="gap-1.5">
                    <CirclePoundSterling className="w-4 h-4 text-primary" />
                    Adjustments
                </Button>
            </DialogTrigger>
            <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-md gap-0 [&>button]:hidden">
                <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
                    <DialogTitle className="text-lg text-foreground font-bold m-0 leading-none">
                        Apply Adjustments
                    </DialogTitle>
                    <WindowCloseButton onClick={() => setOpen(false)} aria-label="Close adjustments" />
                </div>

                <div className="p-6 bg-card">
                    <Tabs defaultValue="discount" className="w-full">
                        <TabsList className="grid w-full grid-cols-2 bg-muted p-1 rounded-lg mb-6">
                            <TabsTrigger value="discount" className="rounded-md">
                                Discount
                            </TabsTrigger>
                            <TabsTrigger value="surcharge" className="rounded-md">
                                Surcharge
                            </TabsTrigger>
                        </TabsList>

                        <TabsContent value="discount" className="space-y-4">
                            <div className="flex gap-2 mb-4">
                                <Button
                                    variant={discountType === 'percent' ? 'default' : 'outline'}
                                    onClick={() => setDiscountType('percent')}
                                    className="flex-1"
                                >
                                    Percentage (%)
                                </Button>
                                <Button
                                    variant={discountType === 'dollar' ? 'default' : 'outline'}
                                    onClick={() => setDiscountType('dollar')}
                                    className="flex-1"
                                >
                                    Fixed Amount ($)
                                </Button>
                            </div>
                            <div>
                                <label className="text-sm text-muted-foreground mb-1 block">Value</label>
                                <Input
                                    type="number"
                                    value={discountVal}
                                    onChange={(e) => setDiscountVal(e.target.value)}
                                    placeholder="0"
                                    className="bg-background border-input text-foreground text-lg h-11"
                                />
                            </div>
                            <div className="flex justify-end pt-1">
                                <Button onClick={handleApplyDiscount} className="w-fit h-10 px-6 font-semibold">
                                    Apply Discount
                                </Button>
                            </div>
                        </TabsContent>

                        <TabsContent value="surcharge" className="space-y-4">
                            <div className="flex gap-2 mb-4">
                                <Button
                                    variant={surchargeType === 'percent' ? 'destructive' : 'outline'}
                                    onClick={() => setSurchargeType('percent')}
                                    className="flex-1"
                                >
                                    Percentage (%)
                                </Button>
                                <Button
                                    variant={surchargeType === 'dollar' ? 'destructive' : 'outline'}
                                    onClick={() => setSurchargeType('dollar')}
                                    className="flex-1"
                                >
                                    Fixed Amount ($)
                                </Button>
                            </div>
                            <div>
                                <label className="text-sm text-muted-foreground mb-1 block">Value</label>
                                <Input
                                    type="number"
                                    value={surchargeVal}
                                    onChange={(e) => setSurchargeVal(e.target.value)}
                                    placeholder="0"
                                    className="bg-background border-input text-foreground text-lg h-11"
                                />
                            </div>
                            <div className="flex justify-end pt-1">
                                <Button variant="destructive" onClick={handleApplySurcharge} className="w-fit h-10 px-6 font-semibold">
                                    Apply Surcharge
                                </Button>
                            </div>
                        </TabsContent>
                    </Tabs>

                    {(config.discountValue > 0 || config.surchargeValue > 0) && (
                        <div className="flex justify-center mt-4">
                            <Button variant="ghost" onClick={handleClear} className="w-fit px-4">
                                Clear Adjustments
                            </Button>
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}

