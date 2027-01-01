import { useEffect, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Plus, Bot } from 'lucide-react';
import { WindowCloseButton, windowActionButtonClass } from '@/components/ui/window-action-button';
import { ResponsiveSelect } from '@/components/ui/responsive-select';
import API from '@/services/api';
import { AiChatPanel, type ConversationMeta } from '@/components/ai/AiChatPanel';
import { useVisualViewport } from '@/app/hooks/useVisualViewport';
import { useBodyScrollLock } from '@/app/hooks/useBodyScrollLock';

interface EmbeddedAiDrawerProps {
  open: boolean;
  onClose: () => void;
  quoteId: string | null;
  canEdit?: boolean;
  isDirty: boolean;
  isSaving?: boolean;
  onSaveDraft: () => Promise<boolean>;
  onAiActivity?: () => void;
}

export function EmbeddedAiDrawer({
  open,
  onClose,
  quoteId,
  canEdit = true,
  isDirty,
  isSaving = false,
  onSaveDraft,
  onAiActivity,
}: EmbeddedAiDrawerProps) {
  const [scopedState, setScopedState] = useState<{
    quoteId: string | null;
    conversations: ConversationMeta[];
    activeConvId: string | null;
  }>({ quoteId, conversations: [], activeConvId: null });

  const conversations = scopedState.quoteId === quoteId ? scopedState.conversations : [];
  const activeConvId = scopedState.quoteId === quoteId ? scopedState.activeConvId : null;

  const setActiveConvId = useCallback(
    (nextId: string | null) => {
      setScopedState((prev) => ({
        quoteId,
        conversations: prev.quoteId === quoteId ? prev.conversations : [],
        activeConvId: nextId,
      }));
    },
    [quoteId]
  );

  const vv = useVisualViewport();
  useBodyScrollLock(open);

  const refreshScopedConversations = useCallback(async () => {
    if (!quoteId) return;
    try {
      const { data } = await API.get('/ai/conversations', { params: { quoteId } });
      const list = Array.isArray(data?.conversations) ? (data.conversations as ConversationMeta[]) : [];
      setScopedState((prev) => ({
        quoteId,
        conversations: list,
        activeConvId:
          prev.quoteId === quoteId && prev.activeConvId
            ? prev.activeConvId
            : list[0]?.id ?? null,
      }));
    } catch {
      // ignore initial drawer fetch failure
    }
  }, [quoteId]);

  useEffect(() => {
    if (!open || !quoteId) return;
    let cancelled = false;
    void API.get('/ai/conversations', { params: { quoteId } })
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data?.conversations) ? (data.conversations as ConversationMeta[]) : [];
        setScopedState((prev) => ({
          quoteId,
          conversations: list,
          activeConvId:
            prev.quoteId === quoteId && prev.activeConvId
              ? prev.activeConvId
              : list[0]?.id ?? null,
        }));
      })
      .catch(() => {
        // ignore initial drawer fetch failure
      });
    return () => {
      cancelled = true;
    };
  }, [open, quoteId]);

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Dimmed Backdrop (locks background scroll & touch-chaining on mobile) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] touch-none"
            aria-hidden="true"
          />

          <motion.aside
            initial={{ opacity: 0, scale: 0.96, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 16 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            style={
              vv.isKeyboardOpen
                ? {
                    top: `${vv.offsetTop + 8}px`,
                    height: `${Math.max(260, vv.height - 16)}px`,
                    bottom: 'auto',
                    maxHeight: 'none',
                  }
                : undefined
            }
            className="fixed inset-x-3 top-3 bottom-3 sm:inset-y-4 sm:right-4 sm:left-auto z-50 sm:w-[460px] max-w-[calc(100vw-1.5rem)] bg-card border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/50 shrink-0 gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bot className="w-4 h-4 text-primary shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-foreground truncate">Dalibor</h3>
                  {quoteId && (
                    <p className="text-[11px] text-muted-foreground font-mono">
                      Scoped to #{quoteId.slice(0, 8).toUpperCase()}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {conversations.length > 1 && (
                  <ResponsiveSelect
                    ariaLabel="Select quote chat"
                    value={activeConvId || ''}
                    onValueChange={(next) => setActiveConvId(next || null)}
                    align="end"
                    triggerClassName="h-9 max-w-[140px] rounded-full bg-background px-3 text-xs"
                    options={conversations.map((c) => ({
                      value: c.id,
                      label: c.title,
                    }))}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setActiveConvId(null)}
                  className={windowActionButtonClass('default')}
                  aria-label="New chat for this quote"
                  title="New chat for this quote"
                >
                  <Plus strokeWidth={2} />
                </button>
                <WindowCloseButton onClick={onClose} aria-label="Close Dalibor" title="Close Dalibor" />
              </div>
            </div>

            <div className="flex-1 min-h-0">
              <AiChatPanel
                mode="calculator-draft"
                conversationId={activeConvId}
                quoteId={quoteId}
                canEditQuote={canEdit}
                isCalculatorDirty={isDirty}
                isSavingCalculator={isSaving}
                onSaveCalculatorFirst={onSaveDraft}
                onConversationCreated={(conv) => {
                  setScopedState((prev) => ({
                    quoteId,
                    conversations: [conv, ...(prev.quoteId === quoteId ? prev.conversations : [])],
                    activeConvId: conv.id,
                  }));
                  onAiActivity?.();
                }}
                onConversationUpdated={() => {
                  void refreshScopedConversations();
                  onAiActivity?.();
                }}
              />
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
