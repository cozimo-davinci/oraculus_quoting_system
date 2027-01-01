import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, RefreshCw, ShieldAlert, Trash2, Users, User } from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface QuoteShareRecord {
  id: string;
  scopeType: 'user' | 'room';
  granteeUserId: string | null;
  granteeLabel: string;
  roomId: string | null;
  grantedByName: string;
  grantedByRole?: 'user' | 'admin' | 'sysadmin' | null;
  canRevoke?: boolean;
  revokeBlockedReason?: string | null;
  createdAt: string;
}

interface ManageQuoteSharesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quoteId: string | null;
  quoteName?: string | null;
}

export function ManageQuoteSharesDialog({
  open,
  onOpenChange,
  quoteId,
  quoteName,
}: ManageQuoteSharesDialogProps) {
  const queryClient = useQueryClient();
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery<{ shares: QuoteShareRecord[] }>({
    queryKey: ['quote', 'shares', quoteId],
    queryFn: async () => {
      const { data: res } = await API.get(`/quotes/${quoteId}/shares`);
      return res;
    },
    enabled: open && Boolean(quoteId),
  });

  const revokeMutation = useMutation({
    mutationFn: async (shareId: string) => {
      setRevokingId(shareId);
      await API.delete(`/quotes/${quoteId}/shares/${shareId}`);
    },
    onSuccess: () => {
      setConfirmRevokeId(null);
      toast.success('Read-only access revoked immediately.');
      void queryClient.invalidateQueries({ queryKey: ['quote', 'shares', quoteId] });
      void queryClient.invalidateQueries({ queryKey: ['chat'] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to revoke access');
    },
    onSettled: () => setRevokingId(null),
  });

  const shares = data?.shares ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setConfirmRevokeId(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="h-4 w-4 text-primary" />
            Manage Shared Read-Only Access
          </DialogTitle>
          <DialogDescription>
            {quoteName ? `Active chat shares for "${quoteName}".` : 'Active chat shares for this quote.'}{' '}
            Revoking access immediately locks the quote card and closes open read-only tabs.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Loading shares...
          </div>
        ) : isError ? (
          <div className="py-8 text-center space-y-2.5">
            <p className="text-xs text-destructive">Failed to load active shares.</p>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
            </Button>
          </div>
        ) : shares.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/30 p-6 text-center text-sm text-muted-foreground">
            No active read-only chat shares for this quote.
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {shares.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    {s.scopeType === 'room' ? <Users className="h-4 w-4" /> : <User className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground truncate">
                      {s.granteeLabel}
                      {s.scopeType === 'room' && (
                        <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Group (live members)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      Granted by {s.grantedByName}
                      {s.grantedByRole === 'sysadmin' ? ' (SysAdmin)' : ''} ·{' '}
                      {new Date(s.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                {s.canRevoke === false ? (
                  <span
                    title={s.revokeBlockedReason || 'You cannot revoke this share'}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-muted/60 px-2 py-1 text-[11px] font-medium text-muted-foreground"
                  >
                    <Lock className="h-3 w-3" />
                    {s.grantedByRole === 'sysadmin' ? 'SysAdmin only' : 'Protected'}
                  </span>
                ) : confirmRevokeId === s.id ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={revokingId === s.id}
                      onClick={() => setConfirmRevokeId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={revokingId === s.id}
                      onClick={() => revokeMutation.mutate(s.id)}
                    >
                      {revokingId === s.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        'Confirm'
                      )}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={revokingId === s.id}
                    onClick={() => setConfirmRevokeId(s.id)}
                    className="shrink-0 h-8 px-2.5 text-xs"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" />
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
