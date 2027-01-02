import { useEffect, useMemo, type FocusEvent, type ReactNode } from 'react';
import { DropdownMenu } from 'radix-ui';
import { AnimatePresence, motion } from 'motion/react';
import { calculateDoorPrice, summarizeQuoteTotals } from '@sliding-doors/shared';
import {
  Save,
  Sliders,
  Bot,
  User,
  UserCheck,
  ChevronDown,
  MoreVertical,
  FolderOpen,
  Layers,
  MonitorX,
  History,
  RotateCcw,
  ArrowLeft,
  FileText,
  FilePlus,
  Copy,
  Loader2,
  Check,
  DollarSign,
  Share2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WindowCloseButton } from '@/components/ui/window-action-button';
import { useQuoteStore } from '@/app/store/quoteStore';
import { useActiveCatalog } from '@/app/hooks/useActiveCatalog';
import { useBodyScrollLock } from '@/app/hooks/useBodyScrollLock';
import { useVisualViewport } from '@/app/hooks/useVisualViewport';
import { CustomerInfoFields } from './CustomerInfoFields';

interface CalculatorHeaderProps {
  isSaving: boolean;
  isDuplicating?: boolean;
  canEdit?: boolean;
  isEditLocked?: boolean;
  assignedToName?: string | null;
  presenceBadge?: ReactNode;
  isPriceOpen: boolean;
  isCustomerOpen: boolean;
  isAiDrawerOpen: boolean;
  onTogglePrice: () => void;
  onToggleCustomer: () => void;
  onToggleAiDrawer: () => void;
  onSave: () => Promise<boolean>;
  onOpenGlobalOptions: () => void;
  onOpenPdfSheet: () => void;
  onOpenNewQuote: () => void;
  onDuplicateQuote?: () => void;
  onOpenReassign?: () => void;
  onOpenManageShares?: () => void;
  onOpenPreviousQuotes: () => void;
  onOpenSeriesModal: () => void;
  onOpenRemovalModal: () => void;
  onOpenHistoryModal: () => void;
  onResetActiveDoor: () => void;
  onBackToDashboard: () => void;
}

export function CalculatorHeader({
  isSaving,
  isDuplicating = false,
  canEdit = true,
  isEditLocked = false,
  assignedToName,
  presenceBadge,
  isPriceOpen,
  isCustomerOpen,
  isAiDrawerOpen,
  onTogglePrice,
  onToggleCustomer,
  onToggleAiDrawer,
  onSave,
  onOpenGlobalOptions,
  onOpenPdfSheet,
  onOpenNewQuote,
  onDuplicateQuote,
  onOpenReassign,
  onOpenManageShares,
  onOpenPreviousQuotes,
  onOpenSeriesModal,
  onOpenRemovalModal,
  onOpenHistoryModal,
  onResetActiveDoor,
  onBackToDashboard,
}: CalculatorHeaderProps) {
  const config = useQuoteStore();
  const { catalog } = useActiveCatalog();
  const vv = useVisualViewport();
  useBodyScrollLock(isCustomerOpen);

  useEffect(() => {
    if (!isCustomerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onToggleCustomer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCustomerOpen, onToggleCustomer]);
  const allTabs = useMemo(
    () => config.getAllOptionTabs(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.optionTabs, config.activeOptionTabId, config.editVersion]
  );
  const activeOptionTab = allTabs.find((t) => t.id === config.activeOptionTabId) || allTabs[0];

  const grandTotalInclTax = useMemo(() => {
    const priced = allTabs.map((tab) => ({ priceBreakdown: calculateDoorPrice(tab.config, catalog) }));
    return summarizeQuoteTotals(priced, catalog.rates.hstRate).grandTotal;
  }, [allTabs, catalog]);

  const effectiveCanEdit = canEdit && !isEditLocked;

  const title = config.quoteName?.trim() || `${config.activeSeries === 'Capri' ? 'Capri 3.0' : config.activeSeries} Quote`;

  const handleFieldFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (!vv.isMobileViewport) return;
    const target = e.target as HTMLElement | null;
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA')) return;
    window.setTimeout(() => {
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 200);
  };

  const customerFieldsNode = (
    <CustomerInfoFields
      compact
      showQuoteName
      disabled={!effectiveCanEdit}
      values={{
        quoteName: config.quoteName || '',
        customerName: config.customerName || '',
        email: config.customerEmail || '',
        phone: config.customerPhone || '',
        address: config.customerAddress || '',
        city: config.customerCity || '',
        province: config.customerProvince || '',
        postalCode: config.customerPostalCode || '',
        notes: config.notes || '',
      }}
      onChange={(patch) => {
        config.setCustomerDetails({
          ...(patch.quoteName !== undefined ? { quoteName: patch.quoteName } : {}),
          ...(patch.customerName !== undefined ? { customerName: patch.customerName } : {}),
          ...(patch.email !== undefined ? { customerEmail: patch.email } : {}),
          ...(patch.phone !== undefined ? { customerPhone: patch.phone } : {}),
          ...(patch.address !== undefined ? { customerAddress: patch.address } : {}),
          ...(patch.city !== undefined ? { customerCity: patch.city } : {}),
          ...(patch.province !== undefined ? { customerProvince: patch.province } : {}),
          ...(patch.postalCode !== undefined ? { customerPostalCode: patch.postalCode } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        });
      }}
    />
  );

  return (
    <>
      <AnimatePresence>
        {isCustomerOpen && vv.isMobileViewport && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onToggleCustomer}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] touch-none"
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      {/* Mobile Fixed Floating Customer Info Panel (immune to iOS sticky+keyboard viewport shift) */}
      <AnimatePresence>
        {isCustomerOpen && vv.isMobileViewport && (
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            style={
              vv.isKeyboardOpen
                ? {
                    top: `${vv.offsetTop + 8}px`,
                    height: `${Math.max(220, vv.height - 16)}px`,
                    bottom: 'auto',
                    maxHeight: 'none',
                    marginTop: 0,
                    marginBottom: 0,
                  }
                : undefined
            }
            className="fixed left-3 right-3 top-3 bottom-3 my-auto h-fit max-h-[calc(100dvh-1.5rem)] z-50 rounded-2xl bg-card border border-border shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-muted/40 shrink-0">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 min-w-0 truncate">
                <User className="w-3.5 h-3.5 text-primary shrink-0" /> Customer &amp; Quote Details
              </span>
              <WindowCloseButton onClick={onToggleCustomer} aria-label="Close customer info" />
            </div>
            <div
              onFocusCapture={handleFieldFocusCapture}
              className="flex-1 min-h-0 p-4 pb-6 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar"
            >
              {customerFieldsNode}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="sticky top-14 group-has-[[data-collapsible=icon]]/sidebar-wrapper:top-12 transition-[top] ease-linear z-30 -mt-3 sm:-mt-4 md:-mt-6 -mx-3 sm:-mx-4 md:-mx-6 px-3 sm:px-4 md:px-6 py-2.5 sm:py-3 bg-background/95 backdrop-blur-md border-b border-border shadow-xs">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
        {/* Left: Quote Name + Active Line Item + Dirty Indicator */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
              <h1 className="text-base sm:text-lg md:text-xl font-bold tracking-tight text-foreground truncate">
                {title}
              </h1>
              {!canEdit ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border shrink-0">
                  Read-only
                </span>
              ) : isEditLocked ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border shrink-0">
                  View-only
                </span>
              ) : config.isDirty ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                  Unsaved
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
                  <Check className="w-3 h-3" /> Saved
                </span>
              )}
              {presenceBadge}
            </div>
            <p className="text-xs text-muted-foreground truncate">
              {activeOptionTab?.name || 'Line Item 1'} &bull; {config.activeSeries === 'Capri' ? 'Capri 3.0' : config.activeSeries}
              {allTabs.length > 1 ? ` • ${allTabs.length} Line Items` : ''}
              {assignedToName ? ` • ${assignedToName}` : ''}
            </p>
          </div>
        </div>

        {/* Right: Price Pill + Primary Actions + 3-Dot Overflow Menu */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Clickable Final Price (incl. HST) Badge */}
          <button
            type="button"
            onClick={onTogglePrice}
            className={`inline-flex items-center gap-1 sm:gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-full border text-xs sm:text-sm font-bold transition-all cursor-pointer ${
              isPriceOpen
                ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                : 'bg-card text-foreground border-border hover:border-primary/50 hover:bg-accent'
            }`}
            title="Toggle floating price breakdown window"
          >
            <DollarSign className="w-3.5 h-3.5 shrink-0" />
            <span className="font-mono">
              {grandTotalInclTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] font-semibold opacity-75 hidden sm:inline">incl. HST</span>
          </button>

          {/* Save Button */}
          <Button
            size="sm"
            variant={config.isDirty && effectiveCanEdit ? 'default' : 'outline'}
            onClick={() => void onSave()}
            disabled={isSaving || !effectiveCanEdit}
            title={
              !canEdit
                ? 'You have read-only access to this quote'
                : isEditLocked
                  ? 'Another editor currently holds the edit lock'
                  : 'Save quote (Ctrl+S)'
            }
            className="h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm font-semibold"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 sm:mr-1.5 animate-spin" /> : <Save className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 sm:mr-1.5" />}
            Save
          </Button>

          {/* Expandable Customer Info Trigger */}
          <Button
            size="sm"
            variant={isCustomerOpen ? 'secondary' : 'outline'}
            onClick={onToggleCustomer}
            className="h-8 sm:h-9 px-2 sm:px-3"
            aria-label="Customer info"
          >
            <User className="w-3.5 h-3.5 sm:w-4 sm:h-4 md:mr-1.5" />
            <span className="hidden md:inline">Customer</span>
            <ChevronDown className={`w-3.5 h-3.5 ml-0.5 sm:ml-1 transition-transform ${isCustomerOpen ? 'rotate-180' : ''}`} />
          </Button>

          {/* Global Options Trigger */}
          <Button
            size="sm"
            variant="outline"
            disabled={!effectiveCanEdit}
            onClick={onOpenGlobalOptions}
            className="h-8 sm:h-9 px-2 sm:px-3"
            aria-label="Global options"
          >
            <Sliders className="w-3.5 h-3.5 sm:w-4 sm:h-4 md:mr-1.5" />
            <span className="hidden md:inline">Global</span>
          </Button>

          {/* Embedded AI Assistant Drawer Toggle */}
          <Button
            size="sm"
            variant={isAiDrawerOpen ? 'default' : 'outline'}
            disabled={!canEdit}
            title={!canEdit ? 'Dalibor editing is disabled in read-only mode' : 'Toggle Dalibor'}
            onClick={onToggleAiDrawer}
            className="h-8 sm:h-9 px-2 sm:px-3"
            aria-label="Toggle Dalibor"
          >
            <Bot className="w-3.5 h-3.5 sm:w-4 sm:h-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Dalibor</span>
          </Button>

          {/* Generate PDF Sheet Trigger */}
          <Button size="sm" variant="outline" onClick={onOpenPdfSheet} className="h-8 sm:h-9 px-2 sm:px-3" aria-label="Generate PDF">
            <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 xl:mr-1.5" />
            <span className="hidden xl:inline">PDF</span>
          </Button>

          {/* 3-Dot Overflow Menu (Radix DropdownMenu) */}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button size="icon-sm" variant="outline" className="h-8 w-8 sm:h-9 sm:w-9" aria-label="More quote actions">
                <MoreVertical className="w-4 h-4" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="z-50 min-w-[220px] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95"
              >
                <DropdownMenu.Item
                  onSelect={onOpenNewQuote}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                >
                  <FilePlus className="w-4 h-4 text-primary" /> New Quote
                </DropdownMenu.Item>
                {onDuplicateQuote && canEdit && (
                  <DropdownMenu.Item
                    disabled={isDuplicating || isSaving}
                    onSelect={onDuplicateQuote}
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                  >
                    {isDuplicating ? (
                      <Loader2 className="w-4 h-4 text-primary animate-spin" />
                    ) : (
                      <Copy className="w-4 h-4 text-primary" />
                    )}
                    Duplicate Quote
                  </DropdownMenu.Item>
                )}
                {onOpenManageShares && canEdit && (
                  <DropdownMenu.Item
                    onSelect={onOpenManageShares}
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                  >
                    <Share2 className="w-4 h-4 text-primary" /> Manage Shared Access
                  </DropdownMenu.Item>
                )}
                {onOpenReassign && effectiveCanEdit && (
                  <DropdownMenu.Item
                    onSelect={onOpenReassign}
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                  >
                    <UserCheck className="w-4 h-4 text-primary" /> Reassign Quote
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  disabled={!effectiveCanEdit}
                  onSelect={onOpenSeriesModal}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                >
                  <Layers className="w-4 h-4 text-primary" /> Switch Series
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={onOpenPreviousQuotes}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                >
                  <FolderOpen className="w-4 h-4 text-primary" /> Previous Quotes
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={onOpenHistoryModal}
                  className="flex items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                >
                  <span className="flex items-center gap-2.5">
                    <History className="w-4 h-4 text-primary" /> Change History
                  </span>
                  {config.changeHistory.length > 0 && (
                    <span className="text-[10px] font-bold bg-primary/15 text-primary px-1.5 py-0.5 rounded-full">
                      {config.changeHistory.length}
                    </span>
                  )}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={!effectiveCanEdit}
                  onSelect={onOpenRemovalModal}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                >
                  <MonitorX className="w-4 h-4 text-destructive" /> Custom Removal
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={!effectiveCanEdit}
                  onSelect={onResetActiveDoor}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                >
                  <RotateCcw className="w-4 h-4 text-muted-foreground" /> Reset Active Door
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  onSelect={onBackToDashboard}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                >
                  <ArrowLeft className="w-4 h-4 text-muted-foreground" /> Back to Dashboard
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      {/* Scoped Desktop Backdrop + Floating Customer Info Sheet (>= 768px) */}
      <AnimatePresence>
        {isCustomerOpen && !vv.isMobileViewport && (
          <motion.div
            key="desktop-customer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onToggleCustomer}
            className="absolute inset-x-0 top-full h-dvh bg-black/35 backdrop-blur-[1.5px] z-20"
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isCustomerOpen && !vv.isMobileViewport && (
          <motion.div
            key="desktop-customer-sheet"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="absolute inset-x-0 top-full z-30 px-3 sm:px-4 md:px-6 pt-3 pb-4 pointer-events-none"
          >
            <div className="pointer-events-auto mx-auto w-full max-w-5xl max-h-[calc(100dvh-9rem)] rounded-2xl bg-card border border-border shadow-2xl flex flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-border bg-muted/40 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-primary shrink-0" /> Customer &amp; Quote Details
                  </span>
                  {!effectiveCanEdit && (
                    <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground border border-border">
                      {!canEdit ? 'Read-only' : 'View-only'}
                    </span>
                  )}
                </div>
                <WindowCloseButton onClick={onToggleCustomer} aria-label="Close customer info" />
              </div>
              <div className="flex-1 min-h-0 px-5 py-4 overflow-y-auto overscroll-contain custom-scrollbar">
                {customerFieldsNode}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </>
  );
}
