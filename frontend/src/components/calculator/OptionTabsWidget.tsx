import { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion, Reorder, useDragControls } from 'motion/react';
import { DropdownMenu, Popover } from 'radix-ui';
import {
    Layers,
    Plus,
    Check,
    Save,
    Sliders,
    GripVertical,
    MoreHorizontal,
    ArrowUpDown,
    ArrowUpToLine,
    ArrowDownToLine,
    Copy,
    Clipboard,
    ClipboardPaste,
    CopyPlus,
    Pencil,
    Trash2,
    X,
} from 'lucide-react';
import { MAX_QUOTE_OPTIONS } from '@sliding-doors/shared';
import { useQuoteStore, type OptionTab } from '../../app/store/quoteStore';
import { cn } from '@/lib/utils';
import { WindowCloseButton, windowActionButtonClass } from '@/components/ui/window-action-button';
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@/components/ui/tooltip';
import { useSidebar } from '@/components/ui/sidebar';
import { useAuth } from '@/context/AuthContext';
import { readCopiedLineItem, saveCopiedLineItem, type CopiedLineItem } from '@/lib/lineItemClipboard';
import { CopyToQuotesModal } from './CopyToQuotesModal';
import { LetterLimit } from '@/components/ui/viora/letter-limit';
import { toast } from 'sonner';

interface OptionTabsWidgetProps {
    currentQuoteId?: string | null;
    canEdit?: boolean;
    onSave?: () => Promise<boolean>;
    isSavingExternal?: boolean;
    onTabSwitch?: (tabId: string) => void;
    onAddTab?: () => void;
    onOpenGlobalOptions?: () => void;
}

interface LineItemRowProps {
    tab: OptionTab;
    index: number;
    allTabs: OptionTab[];
    isActive: boolean;
    isExpanded: boolean;
    canEdit: boolean;
    canDelete: boolean;
    canDuplicate: boolean;
    reorderPopoverOpen: boolean;
    onReorderPopoverChange: (open: boolean) => void;
    onSelect: () => void;
    onToggleExpand: () => void;
    onRename: (name: string) => void;
    onNotesChange: (notes: string) => void;
    onDuplicate: () => void;
    onCopy: () => void;
    onCopyToQuotes: () => void;
    onMoveTo: (toIndex: number) => void;
    onDelete: () => void;
}

function LineItemRow({
    tab,
    index,
    allTabs,
    isActive,
    isExpanded,
    canEdit,
    canDelete,
    canDuplicate,
    reorderPopoverOpen,
    onReorderPopoverChange,
    onSelect,
    onToggleExpand,
    onRename,
    onNotesChange,
    onDuplicate,
    onCopy,
    onCopyToQuotes,
    onMoveTo,
    onDelete,
}: LineItemRowProps) {
    const dragControls = useDragControls();
    const summary = tab.config
        ? `${tab.config.activeSeries} • ${tab.config.panels}-Panel • Qty ${tab.config.doorQuantity}`
        : '';

    return (
        <Reorder.Item
            value={tab}
            dragListener={false}
            dragControls={dragControls}
            layout="position"
            whileDrag={{ scale: 1.02, zIndex: 50, boxShadow: '0 12px 28px -8px rgba(0,0,0,0.3)' }}
            className={cn(
                'rounded-xl border transition-colors bg-background',
                isActive
                    ? 'border-primary bg-primary/8 shadow-2xs'
                    : 'border-border hover:border-primary/40 hover:bg-muted/40'
            )}
        >
            <div
                className="flex items-center gap-2 px-2.5 py-2.5 cursor-pointer select-none"
                onClick={(e) => {
                    if ((e.target as HTMLElement).closest('button, input, textarea, [data-no-select]')) return;
                    onSelect();
                }}
            >
                {/* Visible drag grip */}
                <button
                    type="button"
                    data-no-select
                    disabled={!canEdit}
                    onPointerDown={(e) => {
                        if (!canEdit) return;
                        e.stopPropagation();
                        dragControls.start(e);
                    }}
                    style={{ touchAction: 'none' }}
                    className="p-1 text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing shrink-0 rounded-md hover:bg-accent disabled:opacity-35 disabled:cursor-not-allowed"
                    aria-label={`Drag to reorder ${tab.name}`}
                    title={canEdit ? 'Drag to reorder' : 'Read-only'}
                >
                    <GripVertical className="w-3.5 h-3.5" />
                </button>

                {/* 1-based position index */}
                <span
                    className={cn(
                        'inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-md font-mono text-[11px] font-bold shrink-0',
                        isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground border border-border'
                    )}
                >
                    {index + 1}
                </span>

                {/* Name + compact config summary */}
                <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-foreground truncate leading-tight">
                        {tab.name || `Line Item ${index + 1}`}
                    </div>
                    {summary && (
                        <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {summary}
                        </div>
                    )}
                </div>

                {/* Inline Move-to-Position Popover (rendered on active item or when opened via menu) */}
                {canEdit && allTabs.length > 1 && (
                    <Popover.Root open={reorderPopoverOpen} onOpenChange={onReorderPopoverChange}>
                        <Popover.Trigger asChild>
                            <button
                                type="button"
                                data-no-select
                                onClick={(e) => e.stopPropagation()}
                                className={cn(
                                    'p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-opacity shrink-0 cursor-pointer',
                                    isActive || reorderPopoverOpen ? 'opacity-100' : 'opacity-0 pointer-events-none w-0 p-0 overflow-hidden'
                                )}
                                aria-label="Move to position"
                                title="Move to position"
                            >
                                <ArrowUpDown className="w-3.5 h-3.5" />
                            </button>
                        </Popover.Trigger>
                        <Popover.Portal>
                            <Popover.Content
                                side="right"
                                align="start"
                                sideOffset={8}
                                collisionPadding={12}
                                className="z-[60] w-64 rounded-xl border border-border bg-popover text-popover-foreground shadow-xl p-2 space-y-2 animate-in fade-in-0 zoom-in-95"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="px-1.5 pt-0.5">
                                    <div className="text-xs font-bold text-foreground">
                                        Move &ldquo;{tab.name}&rdquo;
                                    </div>
                                    <p className="text-[11px] text-muted-foreground">
                                        Moves here and shifts others down. Order controls PDF order.
                                    </p>
                                </div>

                                <div className="flex gap-1.5 px-1">
                                    <button
                                        type="button"
                                        disabled={index === 0}
                                        onClick={() => {
                                            onMoveTo(0);
                                            onReorderPopoverChange(false);
                                        }}
                                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] font-semibold hover:bg-accent disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                        <ArrowUpToLine className="w-3 h-3" /> Top
                                    </button>
                                    <button
                                        type="button"
                                        disabled={index === allTabs.length - 1}
                                        onClick={() => {
                                            onMoveTo(allTabs.length - 1);
                                            onReorderPopoverChange(false);
                                        }}
                                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] font-semibold hover:bg-accent disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                        <ArrowDownToLine className="w-3 h-3" /> Bottom
                                    </button>
                                </div>

                                <div className="max-h-52 overflow-y-auto overscroll-contain space-y-0.5 pr-0.5 custom-scrollbar">
                                    {allTabs.map((target, targetIdx) => {
                                        const isCurrent = targetIdx === index;
                                        return (
                                            <button
                                                key={target.id}
                                                type="button"
                                                disabled={isCurrent}
                                                onClick={() => {
                                                    onMoveTo(targetIdx);
                                                    onReorderPopoverChange(false);
                                                }}
                                                className={cn(
                                                    'w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                                                    isCurrent
                                                        ? 'bg-muted text-muted-foreground cursor-not-allowed font-semibold'
                                                        : 'hover:bg-accent text-foreground cursor-pointer'
                                                )}
                                            >
                                                <span className="font-mono text-[11px] font-bold w-5 text-center shrink-0 text-muted-foreground">
                                                    {targetIdx + 1}
                                                </span>
                                                <span className="truncate flex-1">
                                                    {target.name || `Line Item ${targetIdx + 1}`}
                                                </span>
                                                {isCurrent && (
                                                    <span className="text-[10px] uppercase tracking-wider shrink-0">
                                                        Current
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </Popover.Content>
                        </Popover.Portal>
                    </Popover.Root>
                )}

                {/* Per-row ••• overflow menu (replaces destructive checkbox) */}
                <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                        <button
                            type="button"
                            data-no-select
                            onClick={(e) => e.stopPropagation()}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent shrink-0 cursor-pointer"
                            aria-label={`Actions for ${tab.name}`}
                        >
                            {isExpanded ? <X className="w-3.5 h-3.5" /> : <MoreHorizontal className="w-3.5 h-3.5" />}
                        </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                        <DropdownMenu.Content
                            align="end"
                            sideOffset={6}
                            collisionPadding={12}
                            className="z-[60] min-w-[190px] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95"
                        >
                            <DropdownMenu.Item
                                disabled={!canEdit}
                                onSelect={onToggleExpand}
                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                            >
                                <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
                                {isExpanded ? 'Close Editor' : 'Rename & Notes'}
                            </DropdownMenu.Item>
                            <DropdownMenu.Item
                                disabled={!canEdit || !canDuplicate}
                                onSelect={onDuplicate}
                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                            >
                                <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                                Duplicate
                            </DropdownMenu.Item>
                            <DropdownMenu.Item
                                disabled={!canEdit}
                                onSelect={onCopy}
                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                            >
                                <Clipboard className="w-3.5 h-3.5 text-muted-foreground" />
                                Copy
                            </DropdownMenu.Item>
                            <DropdownMenu.Item
                                disabled={!canEdit}
                                onSelect={onCopyToQuotes}
                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                            >
                                <CopyPlus className="w-3.5 h-3.5 text-primary" />
                                Copy to Quote(s)...
                            </DropdownMenu.Item>
                            {allTabs.length > 1 && (
                                <DropdownMenu.Item
                                    disabled={!canEdit}
                                    onSelect={() => window.setTimeout(() => onReorderPopoverChange(true), 20)}
                                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                                >
                                    <ArrowUpDown className="w-3.5 h-3.5 text-muted-foreground" />
                                    Move to Position...
                                </DropdownMenu.Item>
                            )}
                            <DropdownMenu.Separator className="my-1 h-px bg-border" />
                            <DropdownMenu.Item
                                disabled={!canEdit || !canDelete}
                                onSelect={onDelete}
                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive cursor-pointer outline-none hover:bg-destructive/10 focus:bg-destructive/10 data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                            </DropdownMenu.Item>
                        </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                </DropdownMenu.Root>
            </div>

            {/* Inline Rename & Notes Editor */}
            <AnimatePresence initial={false}>
                {isExpanded && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden border-t border-border/70"
                    >
                        <div className="p-3 space-y-2.5 bg-muted/25 rounded-b-xl">
                            <div className="flex flex-col gap-1">
                                <label className="text-[11px] font-semibold text-muted-foreground">
                                    Line Item Name
                                </label>
                                <input
                                    type="text"
                                    value={tab.name}
                                    autoFocus
                                    className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:border-primary"
                                    onChange={(e) => onRename(e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                />
                            </div>
                            <div className="flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-2">
                                    <label className="text-[11px] font-semibold text-muted-foreground">
                                        Line Item Notes
                                    </label>
                                    <LetterLimit current={(tab.notes || '').length} max={1000} showFrom={1} />
                                </div>
                                <textarea
                                    value={tab.notes || ''}
                                    rows={2}
                                    maxLength={1000}
                                    className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm text-foreground resize-none focus:outline-none focus:border-primary"
                                    placeholder="E.g. Add pet mesh..."
                                    onChange={(e) => onNotesChange(e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                />
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </Reorder.Item>
    );
}

export default function OptionTabsWidget({
    currentQuoteId,
    canEdit = true,
    onSave,
    isSavingExternal = false,
    onTabSwitch,
    onAddTab,
    onOpenGlobalOptions,
}: OptionTabsWidgetProps) {
    const {
        optionTabs,
        activeOptionTabId,
        addOptionTab,
        duplicateOptionTab,
        insertOptionTab,
        moveOptionTab,
        removeOptionTab,
        switchOptionTab,
        renameOptionTab,
        setOptionTabNotes,
        reorderOptionTabs,
        saveCurrentTabConfig,
    } = useQuoteStore();

    const { state, isMobile } = useSidebar();
    const { user } = useAuth();

    const [isOpen, setIsOpen] = useState(false);
    const [openItemId, setOpenItemId] = useState<string | null>(null);
    const [reorderPopoverTabId, setReorderPopoverTabId] = useState<string | null>(null);
    const [copyTargetTab, setCopyTargetTab] = useState<OptionTab | null>(null);
    const [clipboardItem, setClipboardItem] = useState<CopiedLineItem | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [showSaved, setShowSaved] = useState(false);
    const savedTimerRef = useRef<number | null>(null);
    const effectiveSaving = isSaving || isSavingExternal;

    useEffect(() => {
        return () => {
            if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
        };
    }, []);

    useEffect(() => {
        if (isOpen) {
            setClipboardItem(readCopiedLineItem(user?.id));
        }
    }, [isOpen, user?.id]);

    useEffect(() => {
        if (!canEdit) {
            setOpenItemId(null);
            setReorderPopoverTabId(null);
        }
    }, [canEdit]);

    const handleClose = () => {
        setIsOpen(false);
        setReorderPopoverTabId(null);
    };

    const getLatestTab = (tabId: string): OptionTab | undefined => {
        saveCurrentTabConfig();
        return useQuoteStore.getState().optionTabs.find((t) => t.id === tabId);
    };

    const handleCopyLineItem = (tabId: string) => {
        if (!user?.id) return;
        const latest = getLatestTab(tabId);
        if (!latest) return;
        saveCopiedLineItem(user.id, {
            name: latest.name,
            notes: latest.notes,
            config: latest.config,
        });
        setClipboardItem(readCopiedLineItem(user.id));
        toast.success(`Copied "${latest.name}" to clipboard.`);
    };

    const handlePasteLineItem = () => {
        const stored = readCopiedLineItem(user?.id);
        if (!stored) {
            setClipboardItem(null);
            toast.info('Nothing in your line-item clipboard.');
            return;
        }
        const series = stored.config.activeSeries;
        if (
            series &&
            user?.role !== 'sysadmin' &&
            user?.allowedSeries &&
            !user.allowedSeries.includes(series as 'Capri' | 'Amalfi')
        ) {
            toast.error(`Your account cannot quote the ${series} series.`);
            return;
        }
        const ok = insertOptionTab({
            name: stored.name,
            notes: stored.notes,
            config: stored.config,
        });
        if (ok) {
            toast.success(`Pasted "${stored.name}".`);
        }
    };

    const handleOpenCopyToQuotes = (tabId: string) => {
        const latest = getLatestTab(tabId);
        if (!latest) return;
        setCopyTargetTab(latest);
    };

    const leftOffsetClass = isMobile
        ? 'left-4'
        : state === 'collapsed'
            ? 'left-[88px]'
            : 'left-[288px]';

    const atCap = optionTabs.length >= MAX_QUOTE_OPTIONS;

    return (
        <>
            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-40 bg-black/40 md:hidden"
                        onClick={handleClose}
                    />
                )}
            </AnimatePresence>

            <div className={`fixed bottom-4 sm:bottom-6 ${isOpen ? 'z-[45]' : 'z-[24]'} flex items-end transition-all duration-300 ease-linear ${leftOffsetClass}`}>
                <AnimatePresence mode="wait">
                    {isOpen ? (
                        <motion.div
                            initial={{ opacity: 0, scale: 0.92, y: 16 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.92, y: 16 }}
                            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                            className="bg-card border border-border shadow-2xl rounded-2xl w-[calc(100vw-2rem)] sm:w-[380px] overflow-hidden flex flex-col max-h-[72dvh] text-foreground"
                        >
                            <div className="flex flex-col h-full max-h-[72dvh] w-full">
                                <div className="flex items-center justify-between p-3.5 sm:p-4 border-b border-border bg-muted/40 shrink-0 gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <Layers className="h-4 w-4 text-primary shrink-0" />
                                        <h3 className="font-semibold text-foreground truncate">Line Items</h3>
                                        <span className="inline-flex items-center justify-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-mono font-semibold text-muted-foreground border border-border shrink-0">
                                            {optionTabs.length}/{MAX_QUOTE_OPTIONS}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <TooltipProvider>
                                            <Tooltip delayDuration={300}>
                                                <TooltipTrigger asChild>
                                                    <button
                                                        type="button"
                                                        className={windowActionButtonClass('default')}
                                                        onClick={() => {
                                                            if (!canEdit) return;
                                                            if (onAddTab) onAddTab();
                                                            else addOptionTab(user?.allowedSeries?.[0] || 'Capri');
                                                        }}
                                                        disabled={!canEdit || atCap}
                                                        aria-label="Add line item"
                                                    >
                                                        <Plus strokeWidth={2} />
                                                    </button>
                                                </TooltipTrigger>
                                                <TooltipContent side="top">
                                                    {!canEdit ? 'Read-only' : atCap ? `Maximum ${MAX_QUOTE_OPTIONS} reached` : 'Add line item'}
                                                </TooltipContent>
                                            </Tooltip>

                                            {clipboardItem && (
                                                <Tooltip delayDuration={300}>
                                                    <TooltipTrigger asChild>
                                                        <button
                                                            type="button"
                                                            className={windowActionButtonClass('default', 'text-primary')}
                                                            onClick={() => {
                                                                if (canEdit) handlePasteLineItem();
                                                            }}
                                                            disabled={!canEdit || atCap}
                                                            aria-label="Paste copied line item"
                                                        >
                                                            <ClipboardPaste strokeWidth={2} />
                                                        </button>
                                                    </TooltipTrigger>
                                                    <TooltipContent side="top">
                                                        {!canEdit ? 'Read-only' : `Paste "${clipboardItem.name}"`}
                                                    </TooltipContent>
                                                </Tooltip>
                                            )}

                                            {onOpenGlobalOptions && (
                                                <Tooltip delayDuration={300}>
                                                    <TooltipTrigger asChild>
                                                        <button
                                                            type="button"
                                                            disabled={!canEdit}
                                                            className={windowActionButtonClass('default')}
                                                            onClick={() => {
                                                                if (!canEdit) return;
                                                                handleClose();
                                                                onOpenGlobalOptions();
                                                            }}
                                                            aria-label="Global options"
                                                        >
                                                            <Sliders strokeWidth={2} />
                                                        </button>
                                                    </TooltipTrigger>
                                                    <TooltipContent side="top">{!canEdit ? 'Read-only' : 'Global Options (Bulk Edit)'}</TooltipContent>
                                                </Tooltip>
                                            )}

                                            {onSave && (
                                                <Tooltip delayDuration={300}>
                                                    <TooltipTrigger asChild>
                                                        <button
                                                            type="button"
                                                            className={windowActionButtonClass(
                                                                'default',
                                                                showSaved ? 'text-emerald-600 dark:text-emerald-400' : 'text-primary'
                                                            )}
                                                            onClick={async () => {
                                                                if (!canEdit || effectiveSaving) return;
                                                                setIsSaving(true);
                                                                try {
                                                                    const success = await onSave();
                                                                    if (success) {
                                                                        setShowSaved(true);
                                                                        if (savedTimerRef.current !== null) {
                                                                            window.clearTimeout(savedTimerRef.current);
                                                                        }
                                                                        savedTimerRef.current = window.setTimeout(() => setShowSaved(false), 2000);
                                                                    }
                                                                } finally {
                                                                    setIsSaving(false);
                                                                }
                                                            }}
                                                            disabled={!canEdit || effectiveSaving}
                                                            aria-label="Save quote"
                                                        >
                                                            {showSaved ? <Check strokeWidth={2} /> : <Save strokeWidth={2} />}
                                                        </button>
                                                    </TooltipTrigger>
                                                    <TooltipContent side="top">{!canEdit ? 'Read-only' : 'Save Quote'}</TooltipContent>
                                                </Tooltip>
                                            )}

                                            <Tooltip delayDuration={300}>
                                                <TooltipTrigger asChild>
                                                    <WindowCloseButton onClick={handleClose} aria-label="Close line items" />
                                                </TooltipTrigger>
                                                <TooltipContent side="top">Close</TooltipContent>
                                            </Tooltip>
                                        </TooltipProvider>
                                    </div>
                                </div>

                                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-2 custom-scrollbar">
                                    <Reorder.Group
                                        axis="y"
                                        values={optionTabs}
                                        onReorder={(next) => {
                                            if (canEdit) reorderOptionTabs(next);
                                        }}
                                        className="flex flex-col gap-2"
                                    >
                                        {optionTabs.map((tab, idx) => (
                                            <LineItemRow
                                                key={tab.id}
                                                tab={tab}
                                                index={idx}
                                                allTabs={optionTabs}
                                                isActive={tab.id === activeOptionTabId}
                                                isExpanded={canEdit && tab.id === openItemId}
                                                canEdit={canEdit}
                                                canDelete={optionTabs.length > 1}
                                                canDuplicate={!atCap}
                                                reorderPopoverOpen={reorderPopoverTabId === tab.id}
                                                onReorderPopoverChange={(open) => setReorderPopoverTabId(open ? tab.id : null)}
                                                onSelect={() => {
                                                    if (onTabSwitch) onTabSwitch(tab.id);
                                                    else switchOptionTab(tab.id);
                                                }}
                                                onToggleExpand={() => setOpenItemId((prev) => (prev === tab.id ? null : tab.id))}
                                                onRename={(name) => renameOptionTab(tab.id, name)}
                                                onNotesChange={(notes) => setOptionTabNotes(tab.id, notes)}
                                                onDuplicate={() => {
                                                    const ok = duplicateOptionTab(tab.id);
                                                    if (ok) toast.success(`Duplicated "${tab.name}".`);
                                                }}
                                                onCopy={() => handleCopyLineItem(tab.id)}
                                                onCopyToQuotes={() => handleOpenCopyToQuotes(tab.id)}
                                                onMoveTo={(toIdx) => moveOptionTab(tab.id, toIdx)}
                                                onDelete={() => removeOptionTab(tab.id)}
                                            />
                                        ))}
                                    </Reorder.Group>
                                    {optionTabs.length === 0 && (
                                        <div className="text-center py-8 text-muted-foreground text-sm">
                                            No line items created yet.
                                        </div>
                                    )}
                                </div>
                            </div>
                        </motion.div>
                    ) : (
                        <motion.div
                            initial={{ opacity: 0, scale: 0.85 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.85 }}
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.95 }}
                        >
                            <TooltipProvider>
                                <Tooltip delayDuration={200}>
                                    <TooltipTrigger asChild>
                                        <button
                                            type="button"
                                            onClick={() => setIsOpen(true)}
                                            className="relative flex h-13 w-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 transition-all border border-border cursor-pointer"
                                            aria-label="Open Line Items"
                                        >
                                            <Layers className="h-5 w-5" />
                                            {optionTabs.length > 0 && (
                                                <div className="absolute -top-1 -right-1 flex min-w-5 h-5 px-1 items-center justify-center rounded-full bg-card text-[10px] font-bold text-foreground shadow-md border border-border">
                                                    {optionTabs.length}
                                                </div>
                                            )}
                                        </button>
                                    </TooltipTrigger>
                                    <TooltipContent side="right">Line Items ({optionTabs.length})</TooltipContent>
                                </Tooltip>
                            </TooltipProvider>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            <CopyToQuotesModal
                open={copyTargetTab !== null}
                onOpenChange={(open) => {
                    if (!open) setCopyTargetTab(null);
                }}
                sourceTab={copyTargetTab}
                currentQuoteId={currentQuoteId}
            />
        </>
    );
}
