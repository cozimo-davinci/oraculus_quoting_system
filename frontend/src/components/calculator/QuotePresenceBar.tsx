import { Popover } from 'radix-ui';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { QuoteLockInfo, QuotePresenceViewer, QuoteRecentVisitor } from '@sliding-doors/shared';
import {
  Bot,
  Check,
  Clock,
  CopyPlus,
  Hand,
  Loader2,
  Lock,
  MonitorSmartphone,
  RefreshCw,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';

function formatRelativeAgo(iso: string | null | undefined): string {
  if (!iso) return 'recently';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 45_000) return 'just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function getInitials(name: string | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function PresenceHeaderBadge({
  hasLoaded = false,
  allViewers = [],
  otherViewers,
  recentVisitors = [],
  isHolder = false,
  isLockedByAi,
  isLockedByOtherHuman,
  isLockedByOtherTab,
  lock,
}: {
  hasLoaded?: boolean;
  allViewers?: QuotePresenceViewer[];
  otherViewers: QuotePresenceViewer[];
  recentVisitors?: QuoteRecentVisitor[];
  isHolder?: boolean;
  isLockedByAi: boolean;
  isLockedByOtherHuman: boolean;
  isLockedByOtherTab: boolean;
  lock: QuoteLockInfo | null;
}) {
  if (!hasLoaded && !isLockedByAi && otherViewers.length === 0 && !isLockedByOtherHuman && !isLockedByOtherTab) {
    return null;
  }

  const activeList = allViewers.length > 0 ? allViewers : otherViewers;
  const displayAvatars = otherViewers.length > 0 ? otherViewers : activeList;
  const totalActive = activeList.length;
  const totalRecent = recentVisitors.length;

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      {isLockedByAi && (
        <span
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30"
          title="Dalibor AI is actively working on this quote"
        >
          <Bot className="w-3 h-3 animate-pulse" />
          Dalibor editing
        </span>
      )}

      {!isLockedByAi && isLockedByOtherHuman && (
        <span
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30"
          title={`Exclusive editor: ${lock?.holderName || 'Another teammate'}`}
        >
          <Lock className="w-3 h-3" />
          <span className="max-w-[110px] truncate">{lock?.holderName || 'Locked'}</span>
        </span>
      )}

      {!isLockedByAi && isLockedByOtherTab && (
        <span
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-500/30"
          title="You have this quote open for editing in another tab"
        >
          <MonitorSmartphone className="w-3 h-3" />
          Other tab
        </span>
      )}

      {(totalActive > 0 || totalRecent > 0) && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-muted hover:bg-accent text-foreground border border-border transition-colors cursor-pointer"
              title="View active and recent visitors"
              aria-label="View active and recent quote visitors"
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              {displayAvatars.length > 0 && (
                <span className="flex -space-x-1">
                  {displayAvatars.slice(0, 3).map((v) => (
                    <span
                      key={v.userId}
                      className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-primary/15 text-primary text-[9px] font-bold border border-background"
                    >
                      {getInitials(v.fullName)}
                    </span>
                  ))}
                </span>
              )}
              <span>
                {otherViewers.length > 0
                  ? `${totalActive} active`
                  : totalRecent > 0
                    ? `You • ${totalRecent} recent`
                    : 'You'}
              </span>
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={6}
              collisionPadding={12}
              className="z-50 w-72 rounded-xl border border-border bg-popover text-popover-foreground shadow-xl p-3 space-y-3 animate-in fade-in-0 zoom-in-95"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-primary" />
                    Currently Viewing ({totalActive})
                  </span>
                </div>
                <div className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
                  {isLockedByAi && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-orange-500/10 border border-orange-500/25 px-2.5 py-1.5 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-orange-500/20 text-orange-600 dark:text-orange-300 flex items-center justify-center shrink-0">
                          <Bot className="w-3.5 h-3.5" />
                        </span>
                        <span className="font-semibold truncate">Dalibor AI</span>
                      </div>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-700 dark:text-orange-300 shrink-0">
                        Editing
                      </span>
                    </div>
                  )}
                  {activeList.map((v) => {
                    const isEditor =
                      lock?.holderType === 'human' && lock.holderUserId === v.userId;
                    return (
                      <div
                        key={v.userId}
                        className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-muted/60"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="relative inline-flex items-center justify-center w-6 h-6 rounded-full bg-primary/15 text-primary text-[10px] font-bold shrink-0">
                            {getInitials(v.fullName)}
                            <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-1 ring-popover" />
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground truncate">
                              {v.fullName || 'Teammate'}
                              {v.isSelf ? ' (You)' : ''}
                            </div>
                            {v.sessionCount > 1 && (
                              <div className="text-[10px] text-muted-foreground">
                                {v.sessionCount} open tabs
                              </div>
                            )}
                          </div>
                        </div>
                        {isEditor ? (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-primary/15 text-primary shrink-0">
                            {v.isSelf && !isHolder ? 'Other Tab' : 'Editor'}
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-muted-foreground shrink-0">
                            Viewing
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-border pt-2.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  <Clock className="w-3.5 h-3.5" />
                  Recently Visited ({totalRecent})
                </div>
                {recentVisitors.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground px-1 py-1">
                    No other teammates have visited in the last 7 days.
                  </p>
                ) : (
                  <div className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
                    {recentVisitors.map((rv) => (
                      <div
                        key={rv.userId}
                        className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-muted text-muted-foreground text-[10px] font-bold shrink-0">
                            {getInitials(rv.fullName)}
                          </span>
                          <span className="font-medium text-foreground truncate">
                            {rv.fullName || 'Teammate'}
                          </span>
                        </div>
                        <span className="text-[10px] text-muted-foreground shrink-0 whitespace-nowrap">
                          {rv.leftAt
                            ? `Left ${formatRelativeAgo(rv.leftAt)}`
                            : `Seen ${formatRelativeAgo(rv.lastVisitedAt)}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

interface QuoteLockBannerProps {
  canEditPermission: boolean;
  isAdmin: boolean;
  isLockedByAi: boolean;
  isLockedByOtherTab: boolean;
  isLockedByOtherHuman: boolean;
  isPendingIncomingTakeover: boolean;
  isPendingOutgoingTakeover: boolean;
  takeoverSecondsLeft: number | null;
  lock: QuoteLockInfo | null;
  isActionLoading: boolean;
  isSaving: boolean;
  onRequestTakeover: () => void;
  onApproveTakeover: () => void;
  onDenyTakeover: () => void;
  onForceTakeover: () => void;
}

export function QuoteLockBanner({
  canEditPermission,
  isAdmin,
  isLockedByAi,
  isLockedByOtherTab,
  isLockedByOtherHuman,
  isPendingIncomingTakeover,
  isPendingOutgoingTakeover,
  takeoverSecondsLeft,
  lock,
  isActionLoading,
  isSaving,
  onRequestTakeover,
  onApproveTakeover,
  onDenyTakeover,
  onForceTakeover,
}: QuoteLockBannerProps) {
  // 1. Incoming takeover request (I currently hold the edit lock)
  if (isPendingIncomingTakeover && lock) {
    const requester = lock.takeoverRequestedName || 'A teammate';
    return (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-500/45 bg-amber-500/10 px-4 py-3 text-xs sm:text-sm text-amber-950 dark:text-amber-100">
        <div className="flex items-start sm:items-center gap-2.5">
          <Hand className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
          <span>
            <strong>{requester}</strong> is requesting edit control.
            {takeoverSecondsLeft !== null ? (
              <>
                {' '}
                Auto-approving in <strong className="font-mono">{takeoverSecondsLeft}s</strong>. Any unsaved changes
                are saved automatically before handoff.
              </>
            ) : (
              ' Any unsaved changes will be saved before handoff.'
            )}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="outline"
            disabled={isActionLoading || isSaving}
            onClick={onDenyTakeover}
            className="h-8"
          >
            <X className="w-3.5 h-3.5 mr-1" />
            Deny
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={isActionLoading || isSaving}
            onClick={onApproveTakeover}
            className="h-8"
          >
            {isActionLoading || isSaving ? (
              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5 mr-1" />
            )}
            Approve Takeover
          </Button>
        </div>
      </div>
    );
  }

  // 2. Dalibor AI holds the lock
  if (isLockedByAi) {
    return (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-3 text-xs sm:text-sm text-orange-950 dark:text-orange-100">
        <div className="flex items-start sm:items-center gap-2.5">
          <Bot className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0 mt-0.5 sm:mt-0 animate-pulse" />
          <span>
            <strong>Dalibor</strong> is currently working on this quote. Manual editing is paused until it finishes so
            changes don&apos;t collide.
          </span>
        </div>
        {canEditPermission && (
          <Button
            size="sm"
            variant="outline"
            disabled={isActionLoading}
            onClick={onForceTakeover}
            className="h-8 w-fit shrink-0 border-orange-500/40 hover:bg-orange-500/15"
          >
            {isActionLoading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <X className="w-3.5 h-3.5 mr-1" />}
            Cancel Run &amp; Take Over
          </Button>
        )}
      </div>
    );
  }

  // 3. Same user editing in another browser tab
  if (isLockedByOtherTab) {
    return (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-xs sm:text-sm text-sky-950 dark:text-sky-100">
        <div className="flex items-start sm:items-center gap-2.5">
          <MonitorSmartphone className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5 sm:mt-0" />
          <span>
            You are currently editing this quote in <strong>another browser tab</strong>. This tab is read-only to
            prevent overwriting your own edits.
          </span>
        </div>
        {canEditPermission && (
          <Button
            size="sm"
            variant="default"
            disabled={isActionLoading}
            onClick={onRequestTakeover}
            className="h-8 w-fit shrink-0"
          >
            {isActionLoading && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
            Take Over Here
          </Button>
        )}
      </div>
    );
  }

  // 4. Another teammate holds the lock
  if (isLockedByOtherHuman && lock) {
    const holder = lock.holderName || 'Another teammate';
    return (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-muted/60 px-4 py-3 text-xs sm:text-sm text-foreground">
        <div className="flex items-start sm:items-center gap-2.5">
          <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
          <span>
            <strong>{holder}</strong> is currently editing this quote. You are viewing in read-only mode.
            {isPendingOutgoingTakeover && takeoverSecondsLeft !== null && (
              <>
                {' '}
                Takeover requested &mdash; auto-succeeds in{' '}
                <strong className="font-mono">{takeoverSecondsLeft}s</strong>.
              </>
            )}
          </span>
        </div>
        {canEditPermission && (
          <div className="flex items-center gap-2 shrink-0">
            {!isPendingOutgoingTakeover && (
              <Button
                size="sm"
                variant="outline"
                disabled={isActionLoading}
                onClick={onRequestTakeover}
                className="h-8"
              >
                {isActionLoading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Hand className="w-3.5 h-3.5 mr-1.5" />}
                Request Takeover
              </Button>
            )}
            {isAdmin && (
              <Button
                size="sm"
                variant="default"
                disabled={isActionLoading}
                onClick={onForceTakeover}
                className="h-8"
              >
                {isActionLoading ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 mr-1.5" />
                )}
                Force Takeover
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  return null;
}

interface DisplacedEditorDialogProps {
  open: boolean;
  reason: 'displaced' | 'locked_423' | 'crash_recovery';
  holderName: string | null;
  isBusy: boolean;
  onSaveAsCopy: () => void;
  onDiscardAndReload: () => void;
  onRestoreBuffer?: () => void;
}

export function DisplacedEditorDialog({
  open,
  reason,
  holderName,
  isBusy,
  onSaveAsCopy,
  onDiscardAndReload,
  onRestoreBuffer,
}: DisplacedEditorDialogProps) {
  const title =
    reason === 'crash_recovery'
      ? 'Unsaved local edits found'
      : reason === 'locked_423'
        ? 'Quote is locked by another editor'
        : 'Edit control was transferred';

  const description =
    reason === 'crash_recovery'
      ? onRestoreBuffer
        ? 'We found unsaved local edits from an earlier session on this browser. You can restore them into the editor, save them as a separate copy, or discard them and keep the latest saved version.'
        : 'We found unsaved local edits from an earlier session, but this quote was updated since then or is currently read-only. Save your recovered edits as a separate draft copy or discard them.'
      : `${holderName || 'Another editor'} now holds exclusive edit control of this quote. Your unsaved edits are still safe locally—save them as a new draft copy or discard them and reload the latest version.`;

  return (
    <AlertDialog open={open}>
      <AlertDialogContent className="bg-card border-border text-foreground max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-wrap">
          <Button variant="outline" disabled={isBusy} onClick={onDiscardAndReload}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
            {reason === 'crash_recovery' ? 'Discard' : 'Discard & Reload'}
          </Button>
          {reason === 'crash_recovery' && onRestoreBuffer && (
            <Button variant="secondary" disabled={isBusy} onClick={onRestoreBuffer}>
              Restore Here
            </Button>
          )}
          <Button variant="default" disabled={isBusy} onClick={onSaveAsCopy}>
            {isBusy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <CopyPlus className="w-3.5 h-3.5 mr-1.5" />}
            Save My Changes as a Copy
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
