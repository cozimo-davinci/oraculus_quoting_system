import { useMemo } from 'react';
import { computeQuoteCompanyCost } from '@sliding-doors/shared';
import { ShieldCheck } from 'lucide-react';
import type { OptionTab } from '@/app/store/quoteStore';
import { useActiveCatalog } from '@/app/hooks/useActiveCatalog';

interface DealerCostFooterProps {
  mode: 'item' | 'quote';
  activeTab: OptionTab;
  allTabs: OptionTab[];
}

export default function DealerCostFooter({ mode, activeTab, allTabs }: DealerCostFooterProps) {
  const { catalog } = useActiveCatalog();
  const cost = useMemo(() => {
    const targets = mode === 'item' ? [activeTab] : allTabs;
    return computeQuoteCompanyCost(
      targets.map((t) => ({
        tabId: t.id,
        tabName: t.name,
        config: t.config,
      })),
      catalog
    );
  }, [mode, activeTab, allTabs, catalog]);

  const t = cost.totals;

  return (
    <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5 text-xs">
      <div className="flex items-center justify-between text-amber-700 dark:text-amber-300 font-bold uppercase tracking-wider">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" /> Admin — Dealer Cost
        </span>
        <span>{t.grossMarginPct.toFixed(1)}% Gross Margin</span>
      </div>
      <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] text-foreground/80">
        <div>
          <span className="text-muted-foreground block">Product Cost</span>
          <span className="font-mono font-semibold">${t.doorAndOptionsCost.toFixed(2)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">Install Payout</span>
          <span className="font-mono font-semibold">${t.installationCost.toFixed(2)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">Screen Cost</span>
          <span className="font-mono font-semibold">${t.retractableScreenCost.toFixed(2)}</span>
        </div>
      </div>
      <div className="flex justify-between border-t border-amber-500/20 pt-1.5 text-amber-800 dark:text-amber-200 font-semibold">
        <span>Total Dealer Cost (Pre-Tax)</span>
        <span className="font-mono">${t.totalCompanyCost.toFixed(2)}</span>
      </div>
      <div className="flex justify-between text-emerald-700 dark:text-emerald-300 font-semibold">
        <span>Est. Pre-Tax Profit</span>
        <span className="font-mono">${t.grossProfit.toFixed(2)}</span>
      </div>
    </div>
  );
}
