import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { PanelLeft, Plus, Trash2, MessageSquare, LayoutDashboard, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import { Button } from '@/components/ui/button';
import { WindowCloseButton } from '@/components/ui/window-action-button';
import { hasRoleAtLeast } from '@sliding-doors/shared';
import { useAuth } from '@/context/AuthContext';
import { AiChatPanel, type ConversationMeta } from '@/components/ai/AiChatPanel';
import { FluidOrb } from '@/components/ui/viora/fluid-orb';
import { useVisualViewport } from '@/app/hooks/useVisualViewport';
import { useBodyScrollLock } from '@/app/hooks/useBodyScrollLock';

export default function AiAssistant() {
  const { conversationId: routeConvId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const vv = useVisualViewport();

  const [conversations, setConversations] = useState<ConversationMeta[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(routeConvId || null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isLoadingList, setIsLoadingList] = useState(true);
  useBodyScrollLock(isHistoryOpen && vv.isMobileViewport);

  const loadConversations = useCallback(async () => {
    try {
      const { data } = await API.get('/ai/conversations');
      setConversations(Array.isArray(data?.conversations) ? data.conversations : []);
    } catch {
      toast.error('Failed to load chat history');
    } finally {
      setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (routeConvId) {
      setActiveConvId(routeConvId);
    }
  }, [routeConvId]);

  const closeMobileHistory = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setIsHistoryOpen(false);
    }
  };

  const handleSelectConversation = (id: string) => {
    setActiveConvId(id);
    navigate(`/assistant/${encodeURIComponent(id)}`, { replace: true });
    closeMobileHistory();
  };

  const handleNewChat = () => {
    setActiveConvId(null);
    navigate('/assistant', { replace: true });
    closeMobileHistory();
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await API.delete(`/ai/conversations/${encodeURIComponent(id)}`);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) {
        handleNewChat();
      }
      toast.success('Conversation deleted');
    } catch {
      toast.error('Failed to delete conversation');
    }
  };

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;

  const renderConversationList = () => (
    <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1">
      {isLoadingList ? (
        <div className="flex items-center justify-center py-8 text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" />
        </div>
      ) : conversations.length === 0 ? (
        <div className="text-center py-8 px-3 text-xs text-muted-foreground">
          No past conversations yet.
        </div>
      ) : (
        conversations.map((conv) => {
          const isActive = conv.id === activeConvId;
          return (
            <div
              key={conv.id}
              onClick={() => handleSelectConversation(conv.id)}
              className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition-colors ${
                isActive
                  ? 'bg-primary/12 text-primary font-semibold'
                  : 'text-foreground/80 hover:bg-muted/70'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                <span className="text-xs truncate">{conv.title}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {conv.status === 'running' && (
                  <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteConversation(conv.id);
                  }}
                  className="opacity-70 md:opacity-0 md:group-hover:opacity-100 p-1 rounded hover:bg-destructive/15 text-muted-foreground hover:text-destructive transition-all cursor-pointer"
                  title="Delete conversation"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div
      style={
        vv.isKeyboardOpen
          ? {
              position: 'fixed',
              top: `${vv.offsetTop}px`,
              left: 0,
              right: 0,
              height: `${vv.height}px`,
              zIndex: 45,
            }
          : undefined
      }
      className={
        vv.isKeyboardOpen
          ? 'flex overflow-hidden bg-background p-1.5'
          : 'relative flex h-[calc(100dvh-5rem)] sm:h-[calc(100dvh-5.5rem)] gap-4 overflow-hidden'
      }
    >
      {/* Desktop Collapsible Conversation History Rail */}
      <AnimatePresence initial={false}>
        {isHistoryOpen && (
          <motion.aside
            initial={{ opacity: 0, width: 0 }}
            animate={{ opacity: 1, width: 272 }}
            exit={{ opacity: 0, width: 0 }}
            transition={{ duration: 0.2 }}
            className="hidden md:flex flex-col shrink-0 rounded-2xl bg-card border border-border overflow-hidden shadow-xs"
          >
            <div className="p-3.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Conversations
              </span>
              <Button size="xs" onClick={handleNewChat}>
                <Plus className="w-3.5 h-3.5 mr-1" /> New Chat
              </Button>
            </div>
            {renderConversationList()}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Mobile Slide-Over Conversation History Drawer */}
      <AnimatePresence>
        {isHistoryOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsHistoryOpen(false)}
              className="fixed inset-0 z-40 bg-black/45 md:hidden"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              className="fixed inset-y-0 left-0 z-50 w-[290px] max-w-[85vw] bg-card border-r border-border shadow-2xl flex flex-col md:hidden"
            >
              <div className="p-3.5 border-b border-border flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Conversations
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <Button size="xs" onClick={handleNewChat} className="h-9 rounded-full px-3.5">
                    <Plus className="w-3.5 h-3.5 mr-1" /> New
                  </Button>
                  <WindowCloseButton
                    onClick={() => setIsHistoryOpen(false)}
                    aria-label="Close chat history"
                  />
                </div>
              </div>
              {renderConversationList()}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Claude Duet Chat Surface */}
      <div className="flex-1 flex flex-col min-w-0 rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
        <div className="flex items-center justify-between px-3 sm:px-4 py-2.5 sm:py-3 border-b border-border bg-card shrink-0 gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => setIsHistoryOpen((o) => !o)}
              title="Toggle chat history"
              aria-label="Toggle chat history"
            >
              <PanelLeft className="w-4 h-4" />
            </Button>
            <FluidOrb state={activeConv?.status === 'running' ? 'thinking' : 'idle'} size="sm" />
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-foreground truncate">
                {activeConv?.title || 'Dalibor'}
              </h1>
              <p className="text-[11px] text-muted-foreground truncate">
                <span className="hidden sm:inline">Dalibor Quoting Assistant &bull; </span>
                {user?.role === 'sysadmin'
                  ? 'SysAdmin scope'
                  : hasRoleAtLeast(user?.role, 'admin')
                    ? 'Admin scope'
                    : 'Sales scope'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={handleNewChat} className="md:hidden h-8 px-2.5 text-xs">
              <Plus className="w-3.5 h-3.5 sm:mr-1" />
              <span className="hidden xs:inline">New</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate('/dashboard')}
              className="h-8 px-2.5 sm:px-3"
              aria-label="Dashboard"
            >
              <LayoutDashboard className="w-3.5 h-3.5 sm:mr-1.5" />
              <span className="hidden sm:inline">Dashboard</span>
            </Button>
          </div>
        </div>

        <div className="flex-1 min-h-0">
          <AiChatPanel
            mode="standalone"
            conversationId={activeConvId}
            onConversationCreated={(conv) => {
              setActiveConvId(conv.id);
              setConversations((prev) => [conv, ...prev]);
              navigate(`/assistant/${encodeURIComponent(conv.id)}`, { replace: true });
            }}
            onConversationUpdated={() => void loadConversations()}
          />
        </div>
      </div>
    </div>
  );
}
