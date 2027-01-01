import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Layers, Loader2, RefreshCw, Search, Share2, ShieldCheck } from 'lucide-react';
import { hasRoleAtLeast, type UserRole } from '@sliding-doors/shared';
import API from '@/services/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ShareableQuoteItem {
  id: string;
  short_id?: string | null;
  quote_name?: string | null;
  customer_name?: string | null;
  created_by?: string | null;
  assigned_to?: string | null;
  user_id?: string | null;
  total?: number | null;
  can_edit?: boolean;
  series_list?: string[];
  option_count?: number;
}

export interface SelectedQuoteSharePayload {
  quoteId: string;
  quoteName: string;
  mode: 'live_card' | 'pdf_snapshot';
  grantReadAccess: boolean;
  includePricing: boolean;
}

interface ShareQuoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roomType: 'dm' | 'group';
  dmPeer?: {
    id: string;
    firstName: string;
    role: UserRole;
  } | null;
  onSelectQuote: (payload: SelectedQuoteSharePayload) => void;
}

export function ShareQuoteDialog({
  open,
  onOpenChange,
  roomType,
  dmPeer,
  onSelectQuote,
}: ShareQuoteDialogProps) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ShareableQuoteItem | null>(null);
  const [mode, setMode] = useState<'live_card' | 'pdf_snapshot'>('live_card');
  const [grantReadAccess, setGrantReadAccess] = useState(true);
  const [includePricing, setIncludePricing] = useState(true);

  const resetState = () => {
    setSearch('');
    setSelected(null);
    setMode('live_card');
    setGrantReadAccess(true);
    setIncludePricing(true);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) resetState();
    onOpenChange(next);
  };

  const { data, isLoading, isError, refetch } = useQuery<{ quotes: ShareableQuoteItem[] }>({
    queryKey: ['quotes', 'share-picker', search.trim()],
    queryFn: async () => {
      const { data: res } = await API.get('/quotes', {
        params: { page: 1, limit: 20, status: 'all', search: search.trim() || undefined },
      });
      return res;
    },
    enabled: open,
    staleTime: 15_000,
  });

  const quotes = data?.quotes ?? [];

  const dmPeerNativeReason: string | null = (() => {
    if (roomType !== 'dm' || !dmPeer || !selected) return null;
    if (hasRoleAtLeast(dmPeer.role, 'admin')) {
      return dmPeer.role === 'sysadmin' ? 'a SysAdmin' : 'an Admin';
    }
    const createdBy = selected.created_by || selected.user_id || null;
    const assignedTo = selected.assigned_to || selected.user_id || null;
    if (dmPeer.id === createdBy) return 'the quote creator';
    if (dmPeer.id === assignedTo) return 'the quote assignee';
    return null;
  })();

  const handleConfirm = () => {
    if (!selected) return;
    onSelectQuote({
      quoteId: selected.id,
      quoteName: selected.quote_name || selected.customer_name || `#${selected.id.slice(0, 8)}`,
      mode,
      grantReadAccess:
        mode === 'live_card' && Boolean(selected.can_edit) && !dmPeerNativeReason && grantReadAccess,
      includePricing,
    });
    handleOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Share2 className="h-4 w-4 text-primary" />
            Share Quote in Chat
          </DialogTitle>
          <DialogDescription>
            Choose a quote to share as an interactive Live Quote Card or a static PDF copy.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Search quotes */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quote name, customer, or #ID..."
              className="w-full h-9 rounded-xl border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          {/* Quote list */}
          <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
            {isLoading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Loading quotes...
              </div>
            ) : isError ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-xs text-destructive">Could not load quotes.</p>
                <Button size="xs" variant="outline" onClick={() => void refetch()}>
                  <RefreshCw className="h-3 w-3 mr-1" /> Retry
                </Button>
              </div>
            ) : quotes.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No matching quotes found.
              </div>
            ) : (
              quotes.map((q) => {
                const isSelected = selected?.id === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setSelected(q)}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'border-primary bg-primary/10'
                        : 'border-border bg-card hover:bg-accent/50'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">
                        {q.quote_name || 'Untitled Quote'}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {q.short_id ? `#${q.short_id.toUpperCase()} · ` : ''}
                        {q.customer_name || 'No customer'}
                        {q.series_list && q.series_list.length > 0 ? ` · ${q.series_list.join(', ')}` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-bold font-mono text-primary tabular-nums">
                      ${Number(q.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Share Mode Toggle */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setMode('live_card')}
              className={cn(
                'flex flex-col items-start gap-0.5 rounded-xl border p-2.5 text-left transition-colors cursor-pointer',
                mode === 'live_card'
                  ? 'border-primary bg-primary/10'
                  : 'border-border bg-card hover:bg-accent/40'
              )}
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Layers className="h-3.5 w-3.5 text-primary" /> Live Quote Card
              </span>
              <span className="text-[11px] text-muted-foreground">
                Interactive card, revocable read-only access
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMode('pdf_snapshot')}
              className={cn(
                'flex flex-col items-start gap-0.5 rounded-xl border p-2.5 text-left transition-colors cursor-pointer',
                mode === 'pdf_snapshot'
                  ? 'border-primary bg-primary/10'
                  : 'border-border bg-card hover:bg-accent/40'
              )}
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <FileText className="h-3.5 w-3.5 text-primary" /> Static PDF Copy
              </span>
              <span className="text-[11px] text-muted-foreground">
                Frozen PDF attachment (no live access granted)
              </span>
            </button>
          </div>

          {mode === 'live_card' && selected && (
            dmPeerNativeReason ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs">
                <ShieldCheck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-foreground">
                    Native access already applies
                  </div>
                  <div className="text-muted-foreground mt-0.5">
                    {dmPeer?.firstName || 'This teammate'} already has access to this quote as{' '}
                    {dmPeerNativeReason}. Sending this Live Quote Card will not create a separate
                    read-only share.
                  </div>
                </div>
              </div>
            ) : (
              <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selected.can_edit) && grantReadAccess}
                  disabled={!selected.can_edit}
                  onChange={(e) => setGrantReadAccess(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                />
                <div className="text-xs">
                  <div className="font-semibold text-foreground">
                    Grant revocable read-only access
                  </div>
                  <div className="text-muted-foreground mt-0.5">
                    {!selected.can_edit
                      ? 'Only the quote owner, assignee, or an Admin can grant access.'
                      : roomType === 'group'
                        ? 'Applies to active group members without native access (auto-revoked if removed from the group). Cross-series grants require Admin/SysAdmin.'
                        : 'Applies to this teammate and can be revoked anytime from Manage Shared Access. Cross-series grants require Admin/SysAdmin.'}
                  </div>
                </div>
              </label>
            )
          )}

          {mode === 'pdf_snapshot' && (
            <label className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/40 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includePricing}
                onChange={(e) => setIncludePricing(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-primary"
              />
              <span className="text-xs font-medium text-foreground">
                Include pricing in generated PDF snapshot
              </span>
            </label>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={!selected} onClick={handleConfirm}>
              Attach to Message
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
