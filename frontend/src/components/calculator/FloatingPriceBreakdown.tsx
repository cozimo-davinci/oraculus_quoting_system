import { Suspense, useMemo, useState } from 'react';
import { motion, useDragControls } from 'motion/react';
import { calculateDoorPrice, summarizeQuoteTotals, hasRoleAtLeast } from '@sliding-doors/shared';
import { GripHorizontal, FileText, DollarSign } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  WindowCloseButton,
  WindowMinimizeButton,
  WindowExpandButton,
} from '@/components/ui/window-action-button';
import { useQuoteStore } from '@/app/store/quoteStore';
import { usePricingCalculator } from '@/app/hooks/usePricingCalculator';
import { useActiveCatalog } from '@/app/hooks/useActiveCatalog';
import { useAuth } from '@/context/AuthContext';
import { lazyWithRetry } from '@/lib/lazyWithRetry';
import { DiscountModal } from './DiscountModal';

const DealerCostFooter = lazyWithRetry(() => import('./DealerCostFooter'));

interface FloatingPriceBreakdownProps {
  open: boolean;
  canEdit?: boolean;
  onClose: () => void;
  onOpenPdfSheet: () => void;
}

export function FloatingPriceBreakdown({
  open,
  canEdit = true,
  onClose,
  onOpenPdfSheet,
}: FloatingPriceBreakdownProps) {
  if (!open) return null;
  return (
    <FloatingPriceBreakdownInner
      canEdit={canEdit}
      onClose={onClose}
      onOpenPdfSheet={onOpenPdfSheet}
    />
  );
}

function FloatingPriceBreakdownInner({
  canEdit,
  onClose,
  onOpenPdfSheet,
}: {
  canEdit: boolean;
  onClose: () => void;
  onOpenPdfSheet: () => void;
}) {
  const dragControls = useDragControls();
  const { user } = useAuth();
  const config = useQuoteStore();
  const { catalog } = useActiveCatalog();
  const priceBreakdown = usePricingCalculator();

  const [isMinimized, setIsMinimized] = useState(false);
  const [activeTab, setActiveTab] = useState<'item' | 'quote'>('item');

  const allTabs = useMemo(
    () => config.getAllOptionTabs(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.optionTabs, config.activeOptionTabId, config.editVersion]
  );
  const activeOptionTab = allTabs.find((t) => t.id === config.activeOptionTabId) || allTabs[0];

  const quoteRollup = useMemo(() => {
    const items = allTabs.map((tab) => {
      const pb = calculateDoorPrice(tab.config, catalog);
      return { tab, pb };
    });
    const { preTaxTotal: preTax, taxTotal: tax, grandTotal } = summarizeQuoteTotals(
      items.map((item) => ({ priceBreakdown: item.pb })),
      catalog.rates.hstRate
    );
    return { items, preTax, tax, grandTotal };
  }, [allTabs, catalog]);

  if (!priceBreakdown) return null;

  const isAdmin = hasRoleAtLeast(user?.role, 'admin');
  const hstPctLabel = `${Number((catalog.rates.hstRate * 100).toFixed(2))}%`;
  const hasDiscount = config.projectType === 'renovation' && priceBreakdown.discountAmount > 0;
  const hasSurcharge = config.projectType === 'renovation' && priceBreakdown.surchargeAmount > 0;
  const priceBeforeDiscount = Math.round((priceBreakdown.subtotal + priceBreakdown.surchargeAmount) * 100) / 100;
  const discountPctLabel = (() => {
    if (!hasDiscount) return null;
    if (config.discountType === 'percent' && config.discountValue > 0) {
      return `${Number((Math.round(config.discountValue * 100) / 100).toFixed(2))}%`;
    }
    if (priceBeforeDiscount > 0) {
      const eff = Math.round((priceBreakdown.discountAmount / priceBeforeDiscount) * 10000) / 100;
      return `${Number(eff.toFixed(2))}%`;
    }
    return null;
  })();
  const surchargePctLabel =
    hasSurcharge && config.surchargeType === 'percent' && config.surchargeValue > 0
      ? `${Number((Math.round(config.surchargeValue * 100) / 100).toFixed(2))}%`
      : null;

  if (isMinimized) {
    return (
      <motion.div
        drag
        dragMomentum={false}
        dragControls={dragControls}
        className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 flex items-center gap-2 rounded-full bg-card border border-border shadow-xl pl-3.5 pr-2 py-1.5 sm:pl-4 sm:pr-2 sm:py-2 text-foreground select-none max-w-[calc(100vw-5.5rem)]"
      >
        <div
          onPointerDown={(e) => dragControls.start(e)}
          className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground"
          title="Drag price chip"
        >
          <GripHorizontal className="w-4 h-4" />
        </div>
        <DollarSign className="w-4 h-4 text-primary" />
        <div className="flex flex-col leading-tight mr-2">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
            {allTabs.length > 1 ? `Total (${allTabs.length} Doors)` : 'Total (incl. HST)'}
          </span>
          <span className="text-sm font-bold font-mono text-foreground">
            ${quoteRollup.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <WindowExpandButton
            onClick={() => setIsMinimized(false)}
            aria-label="Expand price breakdown"
            title="Expand price breakdown"
          />
          <WindowCloseButton
            onClick={onClose}
            aria-label="Close price breakdown"
            title="Close price breakdown"
          />
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      drag
      dragMomentum={false}
      dragListener={false}
      dragControls={dragControls}
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      className="fixed inset-x-3 bottom-4 sm:inset-x-auto sm:bottom-6 sm:right-6 z-50 sm:w-[380px] max-h-[76dvh] sm:max-h-[82vh] flex flex-col rounded-2xl bg-card border border-border shadow-2xl text-foreground overflow-hidden"
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={(e) => dragControls.start(e)}
        className="flex items-center justify-between px-4 py-3 bg-muted/70 border-b border-border cursor-grab active:cursor-grabbing select-none shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-4 h-4 text-muted-foreground shrink-0" />
          <span className="font-bold text-sm text-foreground truncate">Price Breakdown</span>
        </div>
        <div className="flex items-center gap-2 shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <WindowMinimizeButton
            onClick={() => setIsMinimized(true)}
            aria-label="Minimize price breakdown"
            title="Minimize to floating chip"
          />
          <WindowCloseButton
            onClick={onClose}
            aria-label="Close price breakdown"
            title="Close price breakdown"
          />
        </div>
      </div>

      {/* Mode Tabs: Current Line Item vs Full Quote Total */}
      <div className="grid grid-cols-2 p-1.5 bg-muted/40 border-b border-border shrink-0 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('item')}
          className={`py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeTab === 'item'
              ? 'bg-card text-foreground shadow-xs border border-border/60'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          Current Line Item
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('quote')}
          className={`py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeTab === 'quote'
              ? 'bg-card text-foreground shadow-xs border border-border/60'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          Full Quote ({allTabs.length})
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="p-4 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar flex-1 space-y-2 text-sm">
        {activeTab === 'item' ? (
          <>
            <div className="flex items-center justify-between pb-1.5 mb-1 border-b border-border">
              <span className="text-xs font-bold uppercase tracking-wider text-primary truncate">
                {activeOptionTab?.name || 'Option 1'}
              </span>
              {config.doorQuantity > 1 && (
                <span className="text-[11px] font-bold bg-primary/15 text-primary px-2 py-0.5 rounded-full">
                  Qty: {config.doorQuantity}
                </span>
              )}
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between py-1 border-b border-border/60">
                <span className="text-muted-foreground">Base Unit</span>
                <span className="font-mono font-medium">${priceBreakdown.baseUnit.toFixed(2)}</span>
              </div>
              {priceBreakdown.colors > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Colors</span>
                  <span className="font-mono font-medium">${priceBreakdown.colors.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.frameOptions > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Frame Options</span>
                  <span className="font-mono font-medium">${priceBreakdown.frameOptions.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.transom > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Transom</span>
                  <span className="font-mono font-medium">${priceBreakdown.transom.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.sidelites > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Sidelites</span>
                  <span className="font-mono font-medium">${priceBreakdown.sidelites.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.options > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Options &amp; Locks</span>
                  <span className="font-mono font-medium">${priceBreakdown.options.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.glazingUpgrades > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Glazing Upgrades</span>
                  <span className="font-mono font-medium">${priceBreakdown.glazingUpgrades.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.miniBlinds > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Mini-Blinds</span>
                  <span className="font-mono font-medium">${priceBreakdown.miniBlinds.toFixed(2)}</span>
                </div>
              )}
              {priceBreakdown.retractableScreen > 0 && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">Retractable Screen</span>
                  <span className="font-mono font-medium">${priceBreakdown.retractableScreen.toFixed(2)}</span>
                </div>
              )}
              {(config.projectType === 'renovation' || (config.projectType === 'new' && priceBreakdown.installation > 0)) && (
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-muted-foreground">
                    {config.projectType === 'new' && config.isLongDistanceInstall
                      ? 'Long-Distance Installation'
                      : 'Installation'}
                  </span>
                  <span className="font-mono font-medium">${priceBreakdown.installation.toFixed(2)}</span>
                </div>
              )}

              {hasDiscount ? (
                <>
                  {hasSurcharge ? (
                    <>
                      <div className="flex justify-between pt-2 font-semibold text-foreground text-sm">
                        <span>Subtotal</span>
                        <span className="font-mono">${priceBreakdown.subtotal.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-destructive">
                        <span>Surcharge{surchargePctLabel ? ` (${surchargePctLabel})` : ''}</span>
                        <span className="font-mono">+${priceBreakdown.surchargeAmount.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between pt-1 font-semibold text-foreground text-sm">
                        <span>Price Before Discount</span>
                        <span className="font-mono">${priceBeforeDiscount.toFixed(2)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between pt-2 font-semibold text-foreground text-sm">
                      <span>Price Before Discount</span>
                      <span className="font-mono">${priceBreakdown.subtotal.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-medium">
                    <span>Discount{discountPctLabel ? ` (${discountPctLabel})` : ''}</span>
                    <span className="font-mono">-${priceBreakdown.discountAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-border/60 font-bold text-primary text-sm">
                    <span>Discounted Total (Pre-Tax)</span>
                    <span className="font-mono">${priceBreakdown.priceAdjusted.toFixed(2)}</span>
                  </div>
                </>
              ) : hasSurcharge ? (
                <>
                  <div className="flex justify-between pt-2 font-semibold text-foreground text-sm">
                    <span>Subtotal</span>
                    <span className="font-mono">${priceBreakdown.subtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-destructive">
                    <span>Surcharge{surchargePctLabel ? ` (${surchargePctLabel})` : ''}</span>
                    <span className="font-mono">+${priceBreakdown.surchargeAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-border/60 font-bold text-primary text-sm">
                    <span>Adjusted Subtotal (Pre-Tax)</span>
                    <span className="font-mono">${priceBreakdown.priceAdjusted.toFixed(2)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between pt-2 font-bold text-primary text-sm">
                  <span>Subtotal</span>
                  <span className="font-mono">${priceBreakdown.subtotal.toFixed(2)}</span>
                </div>
              )}

              <div className="flex justify-between text-muted-foreground pt-1">
                <span>HST ({hstPctLabel})</span>
                <span className="font-mono">${priceBreakdown.tax.toFixed(2)}</span>
              </div>

              <div className="flex justify-between items-baseline pt-2 mt-1 border-t border-border text-base font-bold text-foreground">
                <span>Line Item Total</span>
                <span className="font-mono text-lg text-primary">${priceBreakdown.total.toFixed(2)}</span>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-2 text-xs">
            {quoteRollup.items.map(({ tab, pb }) => (
              <div
                key={tab.id}
                className={`flex items-center justify-between p-2.5 rounded-xl border ${
                  tab.id === config.activeOptionTabId
                    ? 'border-primary/40 bg-primary/5'
                    : 'border-border bg-muted/30'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="font-semibold text-foreground truncate">{tab.name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {tab.config.activeSeries} &bull; {tab.config.panels}-Panel &bull; Qty {tab.config.doorQuantity}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono font-bold text-foreground">
                    ${pb.priceAdjusted.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">pre-tax</div>
                </div>
              </div>
            ))}
            <div className="pt-2 border-t border-border space-y-1">
              <div className="flex justify-between text-muted-foreground">
                <span>Combined Pre-Tax</span>
                <span className="font-mono">${quoteRollup.preTax.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Combined HST ({hstPctLabel})</span>
                <span className="font-mono">${quoteRollup.tax.toFixed(2)}</span>
              </div>
              <div className="flex justify-between items-baseline pt-1.5 text-base font-bold text-foreground">
                <span>Grand Total (CAD)</span>
                <span className="font-mono text-lg text-primary">
                  ${quoteRollup.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>
        )}

        {isAdmin && activeOptionTab && (
          <Suspense fallback={null}>
            <DealerCostFooter mode={activeTab} activeTab={activeOptionTab} allTabs={allTabs} />
          </Suspense>
        )}
      </div>

      {/* Footer Actions */}
      <div className="p-3 bg-muted/40 border-t border-border flex items-center justify-between gap-2 shrink-0">
        <div>{canEdit && config.projectType === 'renovation' && <DiscountModal />}</div>
        <Button size="sm" onClick={onOpenPdfSheet} className="font-semibold">
          <FileText className="w-4 h-4 mr-1.5" /> Generate PDF
        </Button>
      </div>
    </motion.div>
  );
}
