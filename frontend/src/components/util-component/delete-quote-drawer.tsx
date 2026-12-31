import { useId, useState } from "react"
import {
    AlertTriangle,
    ArrowLeft,
    ArrowRight,
    CheckCircle,
    Trash,
    Trash2,
    Loader2
} from "lucide-react"

import {
    FamilyDrawerAnimatedContent,
    FamilyDrawerAnimatedWrapper,
    FamilyDrawerClose,
    FamilyDrawerContent,
    FamilyDrawerHeader,
    FamilyDrawerOverlay,
    FamilyDrawerPortal,
    FamilyDrawerRoot,
    FamilyDrawerSecondaryButton,
    FamilyDrawerTrigger,
    useFamilyDrawer,
} from "@/components/ui/family-drawer"

import type { Quote } from "@/app/routes/Dashboard"
import { Button } from "@/components/ui/button"
import { windowActionButtonClass } from "@/components/ui/window-action-button"

function DeleteQuoteDrawerInner({ quote, onDelete, onClose }: { quote: Quote, onDelete: (quote: Quote) => Promise<void>, onClose: () => void }) {
    const { view, setView } = useFamilyDrawer()
    const [confirmationText, setConfirmationText] = useState("")
    const confirmationId = useId()
    const CONFIRMATION_WORD = "DELETE"

    const isConfirmed = confirmationText === CONFIRMATION_WORD

    if (view === "warning" || view === "default") {
        return (
            <div>
                <div className="px-2">
                    <FamilyDrawerHeader
                        className="[&_h2]:!text-foreground [&_p]:!text-muted-foreground"
                        icon={<AlertTriangle className="size-12 text-destructive" />}
                        title="Delete Quote"
                        description="This action cannot be undone"
                    />
                    <div className="mt-6 space-y-4 border-t border-border pt-6">
                        <div className="rounded-xl bg-destructive/10 p-4 border border-destructive/25">
                            <p className="text-sm font-medium text-destructive">
                                Warning: This is a destructive action
                            </p>
                            <p className="mt-2 text-xs text-muted-foreground">
                                Deleting Quote <strong className="text-foreground">#{quote.id.substring(0, 8).toUpperCase()}</strong> will permanently remove all quote data and its associated PDF. This action cannot be reversed.
                            </p>
                        </div>
                    </div>
                </div>
                <div className="mt-7 flex gap-3">
                    <FamilyDrawerSecondaryButton
                        onClick={onClose}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all focus:scale-95 active:scale-95 bg-muted border border-border text-foreground hover:bg-accent"
                    >
                        Cancel
                    </FamilyDrawerSecondaryButton>
                    <FamilyDrawerSecondaryButton
                        onClick={() => setView("confirm")}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all focus:scale-95 active:scale-95 bg-destructive text-white hover:bg-destructive/90 border border-destructive/50"
                    >
                        Continue <ArrowRight size={18} />
                    </FamilyDrawerSecondaryButton>
                </div>
            </div>
        )
    }

    if (view === "confirm") {
        return (
            <div>
                <div className="px-2">
                    <FamilyDrawerHeader
                        className="[&_h2]:!text-foreground [&_p]:!text-muted-foreground"
                        icon={<AlertTriangle className="size-12 text-destructive" />}
                        title="Confirm Deletion"
                        description={`Type ${CONFIRMATION_WORD} to confirm this action`}
                    />
                    <div className="mt-6 space-y-4 border-t border-border pt-6">
                        <div className="rounded-xl bg-destructive/10 p-4 border border-destructive/25">
                            <p className="text-sm font-medium text-destructive">
                                This action is permanent
                            </p>
                            <p className="mt-2 text-xs text-muted-foreground">
                                To confirm, please type <strong className="text-destructive font-mono">{CONFIRMATION_WORD}</strong> in
                                the field below.
                            </p>
                        </div>
                        <div>
                            <label
                                htmlFor={confirmationId}
                                className="text-sm font-semibold text-foreground"
                            >
                                Type {CONFIRMATION_WORD} to confirm
                            </label>
                            <input
                                id={confirmationId}
                                type="text"
                                value={confirmationText}
                                onChange={(e) => setConfirmationText(e.target.value)}
                                placeholder={CONFIRMATION_WORD}
                                className="mt-2 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 focus:border-primary"
                            />
                            {confirmationText && !isConfirmed && (
                                <p className="mt-1 text-xs text-destructive font-semibold">
                                    The text doesn&apos;t match. Please type {CONFIRMATION_WORD} exactly.
                                </p>
                            )}
                        </div>
                    </div>
                </div>
                <div className="mt-7 flex gap-3">
                    <FamilyDrawerSecondaryButton
                        onClick={() => setView("warning")}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all focus:scale-95 active:scale-95 bg-muted border border-border text-foreground hover:bg-accent"
                    >
                        <ArrowLeft size={18} /> Back
                    </FamilyDrawerSecondaryButton>
                    <FamilyDrawerSecondaryButton
                        onClick={() => {
                            if (isConfirmed) {
                                setView("final-warning")
                            }
                        }}
                        className={isConfirmed ? "flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all focus:scale-95 active:scale-95 bg-destructive text-white hover:bg-destructive/90 border border-destructive/50" : "flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all bg-destructive/15 text-destructive/50 border border-destructive/20 cursor-not-allowed"}
                    >
                        Continue <ArrowRight size={18} />
                    </FamilyDrawerSecondaryButton>
                </div>
            </div>
        )
    }

    if (view === "final-warning") {
        return (
            <div>
                <div className="px-2">
                    <FamilyDrawerHeader
                        className="[&_h2]:!text-foreground [&_p]:!text-muted-foreground"
                        icon={<Trash className="size-12 text-destructive" />}
                        title="Last Chance"
                        description="Are you absolutely sure?"
                    />
                    <div className="mt-6 space-y-4 border-t border-border pt-6">
                        <div className="rounded-xl border-2 border-destructive bg-destructive/10 p-4">
                            <p className="text-sm font-bold text-destructive">Final Warning</p>
                            <p className="mt-2 text-xs text-muted-foreground">
                                This is your last opportunity to cancel. Once you proceed, your quote will be permanently deleted immediately.
                            </p>
                        </div>
                    </div>
                </div>
                <div className="mt-7 flex gap-3">
                    <FamilyDrawerSecondaryButton
                        onClick={() => setView("confirm")}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all focus:scale-95 active:scale-95 bg-muted border border-border text-foreground hover:bg-accent"
                    >
                        <ArrowLeft size={18} /> Back
                    </FamilyDrawerSecondaryButton>
                    <FamilyDrawerSecondaryButton
                        onClick={async () => {
                            setView("processing");
                            try {
                                await onDelete(quote);
                                setConfirmationText("");
                                setView("complete");
                            } catch {
                                setView("warning");
                            }
                        }}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-center text-base font-semibold transition-all focus:scale-95 active:scale-95 bg-destructive text-white hover:bg-destructive/90 border border-destructive/50"
                    >
                        <Trash className="size-4" /> Delete
                    </FamilyDrawerSecondaryButton>
                </div>
            </div>
        )
    }

    if (view === "processing") {
        return (
            <div>
                <div className="px-2">
                    <FamilyDrawerHeader
                        className="[&_h2]:!text-foreground [&_p]:!text-muted-foreground"
                        icon={<AlertTriangle className="size-12 text-destructive" />}
                        title="Processing..."
                        description="Your quote is being deleted"
                    />
                    <div className="mt-6 space-y-4 border-t border-border pt-6 pb-2">
                        <div className="flex items-center gap-3 text-sm font-semibold text-muted-foreground">
                            <div className="size-5 animate-spin rounded-full border-2 border-destructive border-t-transparent" />
                            <span>Removing quote data...</span>
                        </div>
                    </div>
                </div>
            </div>
        )
    }

    if (view === "complete") {
        return (
            <div>
                <div className="px-2">
                    <FamilyDrawerHeader
                        className="[&_h2]:!text-foreground [&_p]:!text-muted-foreground"
                        icon={<CheckCircle className="size-12 text-destructive" />}
                        title="Quote Deleted"
                        description="Your quote has been permanently deleted"
                    />
                    <div className="mt-6 space-y-4 border-t border-border pt-6">
                        <div className="rounded-xl bg-destructive/10 p-4 border border-destructive/25">
                            <p className="text-sm font-medium text-destructive">
                                Deletion complete
                            </p>
                            <p className="mt-2 text-xs text-muted-foreground">
                                This pop-up will close momentarily.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        )
    }

    return null;
}

export function DeleteQuoteDrawer({
    quote,
    onDelete,
    isDeleting,
    open: controlledOpen,
    onOpenChange,
    hideTrigger = false,
}: {
    quote: Quote | null;
    onDelete: (quote: Quote) => Promise<void>;
    isDeleting: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    hideTrigger?: boolean;
}) {
    const [internalOpen, setInternalOpen] = useState(false);
    const isControlled = controlledOpen !== undefined;
    const open = isControlled ? controlledOpen && Boolean(quote) : internalOpen;
    const setOpen = (next: boolean) => {
        if (!isControlled) setInternalOpen(next);
        onOpenChange?.(next);
    };

    return (
        <FamilyDrawerRoot defaultView="warning" open={open} onOpenChange={setOpen}>
            {!hideTrigger && (
                <FamilyDrawerTrigger asChild>
                    <Button
                        variant="destructive"
                        className="shrink-0 bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/25 shadow-none transition-colors"
                        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
                        disabled={isDeleting || !quote}
                    >
                        {isDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                    </Button>
                </FamilyDrawerTrigger>
            )}

            <FamilyDrawerPortal>
                <FamilyDrawerOverlay onClick={() => setOpen(false)} />
                <FamilyDrawerContent className="bg-card border border-border text-foreground shadow-2xl pb-[36px]">
                    <FamilyDrawerClose className={windowActionButtonClass("default")} />
                    <FamilyDrawerAnimatedWrapper>
                        <FamilyDrawerAnimatedContent>
                            {quote ? (
                                <DeleteQuoteDrawerInner quote={quote} onDelete={onDelete} onClose={() => setOpen(false)} />
                            ) : null}
                        </FamilyDrawerAnimatedContent>
                    </FamilyDrawerAnimatedWrapper>
                </FamilyDrawerContent>
            </FamilyDrawerPortal>
        </FamilyDrawerRoot>
    )
}
