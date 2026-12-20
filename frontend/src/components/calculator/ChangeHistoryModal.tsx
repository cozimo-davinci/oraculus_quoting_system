import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { History, RotateCcw, Trash2 } from 'lucide-react';
import { useQuoteStore } from '@/app/store/quoteStore';
import { toast } from 'sonner';

interface ChangeHistoryModalProps {
  open: boolean;
  canEdit?: boolean;
  onDiscardAll?: () => void;
  onOpenChange: (open: boolean) => void;
}

export function ChangeHistoryModal({ open, canEdit = true, onDiscardAll, onOpenChange }: ChangeHistoryModalProps) {
  const { changeHistory, isDirty, revertToHistoryStep, discardUnsavedChanges } = useQuoteStore();

  const reversed = [...changeHistory].reverse();

  const handleRevert = (id: string, label: string) => {
    revertToHistoryStep(id);
    toast.info(`Reverted: ${label}`);
  };

  const handleDiscardAll = () => {
    onDiscardAll?.();
    discardUnsavedChanges();
    toast.info('All unsaved edits discarded');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border text-foreground w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-lg max-h-[82dvh] rounded-2xl flex flex-col p-0 overflow-hidden">
        <DialogHeader className="p-4 sm:p-5 pr-14 sm:pr-16 border-b border-border bg-muted/40 shrink-0 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <History className="w-5 h-5 text-primary" /> Unsaved Change History
          </DialogTitle>
          <DialogDescription>
            Step-by-step edits made since your last Save. Reverting a step restores the exact state before that edit.
          </DialogDescription>
        </DialogHeader>

        <div className="p-4 min-h-0 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar flex-1 space-y-2">
          {reversed.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground text-sm">
              <History className="w-8 h-8 mx-auto mb-2 opacity-40" />
              No unsaved edits yet.
            </div>
          ) : (
            reversed.map((entry, idx) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-background hover:bg-accent/40 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground truncate">{entry.label}</div>
                  <div className="text-[11px] text-muted-foreground font-mono">
                    {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    {idx === 0 ? ' • Latest' : ''}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canEdit}
                  onClick={() => {
                    if (canEdit) handleRevert(entry.id, entry.label);
                  }}
                  className="shrink-0 h-8 text-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1" /> Revert
                </Button>
              </div>
            ))
          )}
        </div>

        <DialogFooter className="p-4 border-t border-border bg-muted/40 flex items-center justify-between sm:justify-between shrink-0">
          <Button
            variant="destructive"
            size="sm"
            disabled={!canEdit || !isDirty}
            onClick={() => {
              if (canEdit) handleDiscardAll();
            }}
          >
            <Trash2 className="w-4 h-4 mr-1.5" /> Discard All Unsaved
          </Button>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
