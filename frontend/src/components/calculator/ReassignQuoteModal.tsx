import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { WindowCloseButton } from '@/components/ui/window-action-button';
import API from '@/services/api';
import { UserCheck, Loader2, Check, Info } from 'lucide-react';
import { toast } from 'sonner';

interface AssignableUser {
  id: string;
  full_name: string | null;
}

interface ReassignQuoteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quoteId: string | null;
  quoteName?: string | null;
  onReassigned?: (result: {
    quoteId: string;
    assignedTo: string;
    assignedToName: string | null;
    createdBy: string;
    version: number;
    updatedAt: string;
  }) => void;
}

export function formatUserLabel(user: { id: string; full_name?: string | null }): string {
  return user.full_name?.trim() || `Unnamed user (#${user.id.slice(0, 6)})`;
}

export function ReassignQuoteModal({
  open,
  onOpenChange,
  quoteId,
  quoteName,
  onReassigned,
}: ReassignQuoteModalProps) {
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [requiredSeries, setRequiredSeries] = useState<string[]>([]);
  const [currentAssignedTo, setCurrentAssignedTo] = useState<string | null>(null);
  const [currentCreatedBy, setCurrentCreatedBy] = useState<string | null>(null);
  const [currentCreatedByName, setCurrentCreatedByName] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open || !quoteId) return;
    let cancelled = false;
    setIsLoading(true);
    API.get(`/quotes/${encodeURIComponent(quoteId)}/assignable-users`)
      .then(({ data }) => {
        if (cancelled) return;
        setUsers(Array.isArray(data?.users) ? (data.users as AssignableUser[]) : []);
        setRequiredSeries(Array.isArray(data?.requiredSeries) ? (data.requiredSeries as string[]) : []);
        setCurrentAssignedTo(data?.currentAssignedTo || null);
        setCurrentCreatedBy(data?.currentCreatedBy || null);
        setCurrentCreatedByName(data?.currentCreatedByName || null);
        setSelectedUserId(data?.currentAssignedTo || '');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
        toast.error(msg || 'Failed to load assignable users.');
        onOpenChange(false);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, quoteId, onOpenChange]);

  const handleConfirm = async () => {
    if (!quoteId || !selectedUserId || isSaving) return;
    if (selectedUserId === currentAssignedTo) {
      onOpenChange(false);
      return;
    }
    setIsSaving(true);
    try {
      const { data } = await API.post(`/quotes/${encodeURIComponent(quoteId)}/reassign`, {
        targetUserId: selectedUserId,
      });
      toast.success('Quote reassigned', {
        description: `Assigned to ${data?.assignedToName || `user #${selectedUserId.slice(0, 6)}`}.`,
      });
      onReassigned?.({
        quoteId: data.quoteId,
        assignedTo: data.assignedTo,
        assignedToName: data.assignedToName ?? null,
        createdBy: data.createdBy,
        version: Number(data.version),
        updatedAt: String(data.updatedAt),
      });
      onOpenChange(false);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to reassign quote.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 bg-card border border-border text-foreground rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[84dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-md gap-0 [&>button]:hidden">
        <div className="p-4 sm:p-5 border-b border-border flex justify-between items-center gap-3 bg-muted/50 shrink-0">
          <div className="min-w-0">
            <DialogTitle className="text-base sm:text-lg font-bold text-foreground m-0 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-primary shrink-0" />
              Reassign Quote
            </DialogTitle>
            {quoteName && (
              <p className="text-xs text-muted-foreground mt-0.5 truncate">{quoteName}</p>
            )}
          </div>
          <WindowCloseButton onClick={() => onOpenChange(false)} aria-label="Close reassign modal" />
        </div>

        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 custom-scrollbar">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-primary" /> Loading eligible teammates...
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-border bg-muted/35 p-3 text-xs space-y-1">
                <div className="text-muted-foreground">
                  Created by:{' '}
                  <strong className="text-foreground">
                    {currentCreatedBy
                      ? formatUserLabel({ id: currentCreatedBy, full_name: currentCreatedByName })
                      : 'Unknown'}
                  </strong>
                </div>
                {requiredSeries.length > 0 && (
                  <div className="text-muted-foreground">
                    Required series access:{' '}
                    <strong className="text-foreground">{requiredSeries.join(', ')}</strong>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                {users.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-4">
                    No eligible users have access to all series in this quote.
                  </p>
                ) : (
                  users.map((u) => {
                    const isSelected = u.id === selectedUserId;
                    const isCurrent = u.id === currentAssignedTo;
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setSelectedUserId(u.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-primary bg-primary/10 text-foreground'
                            : 'border-border bg-background hover:bg-accent text-foreground'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{formatUserLabel(u)}</div>
                          {!u.full_name && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-300">
                              Full name not set in profile
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isCurrent && (
                            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border">
                              Current
                            </span>
                          )}
                          {isSelected && <Check className="w-4 h-4 text-primary" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/25 p-3 text-[11px] text-muted-foreground">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
                <span>
                  The creator and newly assigned user can edit this quote. Prior assignees keep read-only access.
                </span>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="p-4 border-t border-border bg-muted/40 shrink-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isLoading || isSaving || !selectedUserId || selectedUserId === currentAssignedTo}
            onClick={() => void handleConfirm()}
            className="font-semibold"
          >
            {isSaving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
            Reassign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
