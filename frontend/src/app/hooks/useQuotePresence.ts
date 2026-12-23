import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { QuotePresenceSnapshot, QuotePresenceViewer, QuoteRecentVisitor } from '@sliding-doors/shared';
import API, { isAuthRedirectInProgress } from '@/services/api';

const TAB_SESSION_STORAGE_KEY = 'sd_tab_session_id';
const SOLO_POLL_MS = 15_000;
const CONTESTED_POLL_MS = 2_500;

function getOrCreateTabSessionId(): string {
  try {
    const existing = sessionStorage.getItem(TAB_SESSION_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const next = crypto.randomUUID();
    sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, next);
    return next;
  } catch {
    return crypto.randomUUID();
  }
}

function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_BACKEND_URL;
  return raw ? `${raw.replace(/\/+$/, '')}/api` : '/api';
}

export interface UseQuotePresenceOptions {
  quoteId: string | null;
  userId: string | null | undefined;
  userRole: string | null | undefined;
  canEditPermission: boolean;
  /** Wait until initial quote ownership metadata has loaded before acquiring lock (B13). */
  enabled?: boolean;
  onIncomingTakeover?: () => void;
  onDisplaced?: (snapshot: QuotePresenceSnapshot) => void;
  onLockAcquired?: (snapshot: QuotePresenceSnapshot) => void;
}

export interface UseQuotePresenceReturn {
  sessionId: string;
  snapshot: QuotePresenceSnapshot | null;
  hasLoaded: boolean;
  isHolder: boolean;
  isLockedByOtherHuman: boolean;
  isLockedByOtherTab: boolean;
  isLockedByAi: boolean;
  isPendingIncomingTakeover: boolean;
  isPendingOutgoingTakeover: boolean;
  takeoverSecondsLeft: number | null;
  lockEpoch: number | null;
  allViewers: QuotePresenceViewer[];
  otherViewers: QuotePresenceViewer[];
  recentVisitors: QuoteRecentVisitor[];
  isActionLoading: boolean;
  requestTakeover: () => Promise<QuotePresenceSnapshot | null>;
  approveTakeover: () => Promise<QuotePresenceSnapshot | null>;
  denyTakeover: () => Promise<QuotePresenceSnapshot | null>;
  forceTakeover: () => Promise<QuotePresenceSnapshot | null>;
  releaseLock: () => Promise<void>;
  refreshPresence: () => Promise<QuotePresenceSnapshot | null>;
}

export function useQuotePresence({
  quoteId,
  userId,
  canEditPermission,
  enabled = true,
  onIncomingTakeover,
  onDisplaced,
  onLockAcquired,
}: UseQuotePresenceOptions): UseQuotePresenceReturn {
  const sessionIdRef = useRef<string>(getOrCreateTabSessionId());
  const sessionId = sessionIdRef.current;

  const [snapshot, setSnapshot] = useState<QuotePresenceSnapshot | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Refs avoid stale closures inside BroadcastChannel / mount effects (B13, M13)
  const hasLoadedRef = useRef<boolean>(false);
  const serverClockOffsetRef = useRef<number>(0);
  const lastAppliedEpochRef = useRef<number>(0);
  const lastAppliedServerMsRef = useRef<number>(0);
  const prevOtherViewersRef = useRef<Map<string, string> | null>(null);
  const wasHolderRef = useRef<boolean>(false);
  const lastIncomingTakeoverAtRef = useRef<string | null>(null);
  const lastBroadcastSyncRef = useRef<number>(0);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const canEditRef = useRef<boolean>(canEditPermission);
  canEditRef.current = canEditPermission;

  const onIncomingTakeoverRef = useRef(onIncomingTakeover);
  onIncomingTakeoverRef.current = onIncomingTakeover;
  const onDisplacedRef = useRef(onDisplaced);
  onDisplacedRef.current = onDisplaced;
  const onLockAcquiredRef = useRef(onLockAcquired);
  onLockAcquiredRef.current = onLockAcquired;

  const applySnapshot = useCallback(
    (next: QuotePresenceSnapshot, opts?: { fromBroadcast?: boolean; senderSessionId?: string }) => {
      const nextServerMs = next.serverNow ? new Date(next.serverNow).getTime() : 0;
      const nextEpoch = next.lock?.lockEpoch ?? 0;

      // B13: Monotonic ordering guard — drop stale/out-of-order snapshots (prevents BroadcastChannel false displacement)
      if (nextEpoch > 0 && lastAppliedEpochRef.current > 0) {
        if (nextEpoch < lastAppliedEpochRef.current) {
          return;
        }
        if (
          nextEpoch === lastAppliedEpochRef.current &&
          Number.isFinite(nextServerMs) &&
          nextServerMs > 0 &&
          nextServerMs < lastAppliedServerMsRef.current
        ) {
          return;
        }
      } else if (
        opts?.fromBroadcast &&
        Number.isFinite(nextServerMs) &&
        nextServerMs > 0 &&
        nextServerMs < lastAppliedServerMsRef.current
      ) {
        return;
      }

      if (nextEpoch > lastAppliedEpochRef.current) {
        lastAppliedEpochRef.current = nextEpoch;
      }
      if (Number.isFinite(nextServerMs) && nextServerMs > 0) {
        lastAppliedServerMsRef.current = Math.max(lastAppliedServerMsRef.current, nextServerMs);
        serverClockOffsetRef.current = nextServerMs - Date.now();
      }

      // When receiving a broadcast from another local tab, translate perspective to THIS tab:
      // If the sender tab holds the lock (`next.isHolder === true`), THIS tab is `isSameUserOtherTab`!
      let normalized: QuotePresenceSnapshot = next;
      if (opts?.fromBroadcast) {
        const senderWasHolder = Boolean(next.isHolder);
        const lock = next.lock;
        const thisTabIsSameUserOtherTab = Boolean(
          lock && lock.holderType === 'human' && userId && lock.holderUserId === userId && senderWasHolder
        );
        normalized = {
          ...next,
          isHolder: senderWasHolder ? false : Boolean(wasHolderRef.current && lock && lock.lockEpoch === lastAppliedEpochRef.current),
          isSameUserOtherTab: thisTabIsSameUserOtherTab,
          lock: lock
            ? {
                ...lock,
                isTakeoverRequester: false,
              }
            : null,
        };
      }

      const lock = normalized.lock;
      const effectiveIsHolder = Boolean(normalized.isHolder);

      // Teammate join / leave notifications (skip initial load)
      const nextOtherMap = new Map<string, string>();
      for (const v of normalized.viewers || []) {
        if (!v.isSelf && v.userId !== userId) {
          nextOtherMap.set(v.userId, v.fullName || 'A teammate');
        }
      }
      if (prevOtherViewersRef.current !== null) {
        for (const [uid, name] of nextOtherMap.entries()) {
          if (!prevOtherViewersRef.current.has(uid)) {
            toast.info(`${name} joined this quote`);
          }
        }
        for (const [uid, name] of prevOtherViewersRef.current.entries()) {
          if (!nextOtherMap.has(uid)) {
            toast.info(`${name} left this quote`);
          }
        }
      }
      prevOtherViewersRef.current = nextOtherMap;

      const prevHolder = wasHolderRef.current;
      const wasLoaded = hasLoadedRef.current;
      wasHolderRef.current = effectiveIsHolder;
      hasLoadedRef.current = true;

      if (prevHolder && !effectiveIsHolder) {
        onDisplacedRef.current?.(normalized);
      } else if (!prevHolder && effectiveIsHolder && wasLoaded) {
        onLockAcquiredRef.current?.(normalized);
      }

      const incomingReqAt =
        effectiveIsHolder && lock?.takeoverRequestedBy && lock.takeoverRequestedAt ? lock.takeoverRequestedAt : null;
      if (incomingReqAt && incomingReqAt !== lastIncomingTakeoverAtRef.current) {
        lastIncomingTakeoverAtRef.current = incomingReqAt;
        onIncomingTakeoverRef.current?.();
      } else if (!incomingReqAt) {
        lastIncomingTakeoverAtRef.current = null;
      }

      setSnapshot(normalized);
      setHasLoaded(true);

      if (!opts?.fromBroadcast && channelRef.current) {
        try {
          channelRef.current.postMessage({
            type: 'presence_update',
            senderSessionId: sessionId,
            snapshot: normalized,
            ts: Date.now(),
          });
        } catch {
          // Ignore BroadcastChannel closed errors
        }
      }
    },
    [sessionId, userId]
  );

  const applySnapshotRef = useRef(applySnapshot);
  applySnapshotRef.current = applySnapshot;

  const sendHeartbeat = useCallback(
    async (wantsLock = canEditRef.current): Promise<QuotePresenceSnapshot | null> => {
      if (!quoteId || !userId || isAuthRedirectInProgress()) return null;
      try {
        const { data } = await API.post<QuotePresenceSnapshot>(
          `/quotes/${encodeURIComponent(quoteId)}/presence`,
          { sessionId, wantsLock }
        );
        if (data) {
          applySnapshotRef.current(data);
          return data;
        }
        return null;
      } catch {
        return null;
      }
    },
    [quoteId, userId, sessionId]
  );

  const sendHeartbeatRef = useRef(sendHeartbeat);
  sendHeartbeatRef.current = sendHeartbeat;

  const performAction = useCallback(
    async (
      action: 'release' | 'leave' | 'request_takeover' | 'approve_takeover' | 'deny_takeover' | 'force_takeover'
    ): Promise<QuotePresenceSnapshot | null> => {
      if (!quoteId || !userId || isAuthRedirectInProgress()) return null;
      setIsActionLoading(true);
      try {
        const { data } = await API.post<QuotePresenceSnapshot>(
          `/quotes/${encodeURIComponent(quoteId)}/lock`,
          { sessionId, action }
        );
        if (data) {
          applySnapshotRef.current(data);
          return data;
        }
        return null;
      } catch (err: unknown) {
        const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
        toast.error(msg || 'Failed to update edit lock.');
        return null;
      } finally {
        setIsActionLoading(false);
      }
    },
    [quoteId, userId, sessionId]
  );

  // Mount lifecycle: BroadcastChannel, pagehide/pageshow (bfcache), deduplicated unload release
  useEffect(() => {
    setSnapshot(null);
    setHasLoaded(false);
    hasLoadedRef.current = false;
    lastAppliedEpochRef.current = 0;
    lastAppliedServerMsRef.current = 0;
    prevOtherViewersRef.current = null;
    wasHolderRef.current = false;
    lastIncomingTakeoverAtRef.current = null;
    lastBroadcastSyncRef.current = 0;

    if (!quoteId || !userId || !enabled) return;

    let hasLeft = false;
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(`sd-quote-presence:${quoteId}`);
        bc.onmessage = (ev: MessageEvent) => {
          const msg = ev.data as {
            type?: string;
            senderSessionId?: string;
            snapshot?: QuotePresenceSnapshot;
            ts?: number;
          } | null;
          if (!msg || msg.senderSessionId === sessionId) return;
          if (msg.type === 'presence_update' && msg.snapshot) {
            lastBroadcastSyncRef.current = msg.ts || Date.now();
            applySnapshotRef.current(msg.snapshot, {
              fromBroadcast: true,
              senderSessionId: msg.senderSessionId,
            });
          } else if (msg.type === 'tab_left') {
            // Another local tab closed -> immediately re-sync so this tab can claim the lock without waiting 15s (B13)
            void sendHeartbeatRef.current(canEditRef.current);
          }
        };
        channelRef.current = bc;
      } catch {
        bc = null;
      }
    }

    const sendLeaveKeepalive = (isUnmountCleanup = false) => {
      if (hasLeft || isAuthRedirectInProgress()) return;
      // M13: Avoid StrictMode mount-1 cleanup racing mount-2 heartbeat before initial heartbeat finished
      if (isUnmountCleanup && !hasLoadedRef.current) return;
      hasLeft = true;
      try {
        bc?.postMessage({ type: 'tab_left', senderSessionId: sessionId, ts: Date.now() });
      } catch {
        // ignore
      }
      try {
        void fetch(`${getApiBaseUrl()}/quotes/${encodeURIComponent(quoteId)}/leave`, {
          method: 'POST',
          keepalive: true,
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        });
      } catch {
        // Ignore unload network errors
      }
    };

    const onPageHide = () => {
      sendLeaveKeepalive(false);
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      // M13: Restore server lock & presence when returning via Safari/mobile bfcache
      if (ev.persisted) {
        hasLeft = false;
        void sendHeartbeatRef.current(canEditRef.current);
      }
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    void sendHeartbeatRef.current(canEditRef.current);

    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      sendLeaveKeepalive(true);
      if (bc) {
        try {
          bc.close();
        } catch {
          // ignore
        }
      }
      if (channelRef.current === bc) {
        channelRef.current = null;
      }
    };
  }, [quoteId, userId, sessionId, enabled]);

  // B13: Immediately re-heartbeat if edit permission flips false -> true (e.g., quote reassigned to user)
  const prevCanEditRef = useRef<boolean>(canEditPermission);
  useEffect(() => {
    const prev = prevCanEditRef.current;
    prevCanEditRef.current = canEditPermission;
    if (!prev && canEditPermission && enabled && quoteId && userId) {
      void sendHeartbeatRef.current(true);
    }
  }, [canEditPermission, enabled, quoteId, userId]);

  const lock = snapshot?.lock ?? null;
  const isHolder = Boolean(snapshot?.isHolder);
  const isLockedByOtherTab = Boolean(snapshot?.isSameUserOtherTab);
  const isLockedByAi = Boolean(lock && lock.holderType === 'ai');
  const isLockedByOtherHuman = Boolean(
    lock && lock.holderType === 'human' && !isHolder && !isLockedByOtherTab
  );
  const isPendingIncomingTakeover = Boolean(isHolder && lock?.takeoverRequestedBy);
  const isPendingOutgoingTakeover = Boolean(lock?.isTakeoverRequester);

  const otherViewers = useMemo(
    () => (snapshot?.viewers || []).filter((v) => !v.isSelf && v.userId !== userId),
    [snapshot?.viewers, userId]
  );

  const isContested =
    otherViewers.length > 0 ||
    isLockedByOtherHuman ||
    isLockedByAi ||
    isPendingIncomingTakeover ||
    isPendingOutgoingTakeover;

  // Adaptive polling loop (15s solo, 2.5s contested, paused when hidden)
  useEffect(() => {
    if (!quoteId || !userId || !enabled) return;

    const intervalMs = isContested ? CONTESTED_POLL_MS : SOLO_POLL_MS;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (isLockedByOtherTab && Date.now() - lastBroadcastSyncRef.current < 10_000) {
        return;
      }
      void sendHeartbeatRef.current(canEditRef.current);
    };

    const timerId = window.setInterval(tick, intervalMs);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        void sendHeartbeatRef.current(canEditRef.current);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [quoteId, userId, enabled, isContested, isLockedByOtherTab]);

  // Live 1-second countdown ticker whenever a takeover request is pending
  useEffect(() => {
    if (!lock?.takeoverAutoApproveAt) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [lock?.takeoverAutoApproveAt]);

  const takeoverSecondsLeft = useMemo(() => {
    if (!lock?.takeoverAutoApproveAt) return null;
    const targetMs = new Date(lock.takeoverAutoApproveAt).getTime();
    if (!Number.isFinite(targetMs)) return null;
    const approxServerNow = nowTick + serverClockOffsetRef.current;
    return Math.max(0, Math.ceil((targetMs - approxServerNow) / 1000));
  }, [lock?.takeoverAutoApproveAt, nowTick]);

  const requestTakeover = useCallback(() => performAction('request_takeover'), [performAction]);
  const approveTakeover = useCallback(() => performAction('approve_takeover'), [performAction]);
  const denyTakeover = useCallback(() => performAction('deny_takeover'), [performAction]);
  const forceTakeover = useCallback(() => performAction('force_takeover'), [performAction]);
  const releaseLock = useCallback(async () => {
    await performAction('release');
  }, [performAction]);
  const refreshPresence = useCallback(() => sendHeartbeat(canEditRef.current), [sendHeartbeat]);

  const allViewers = useMemo(() => snapshot?.viewers ?? [], [snapshot?.viewers]);
  const recentVisitors = useMemo(() => snapshot?.recentVisitors ?? [], [snapshot?.recentVisitors]);

  return {
    sessionId,
    snapshot,
    hasLoaded,
    isHolder,
    isLockedByOtherHuman,
    isLockedByOtherTab,
    isLockedByAi,
    isPendingIncomingTakeover,
    isPendingOutgoingTakeover,
    takeoverSecondsLeft,
    lockEpoch: lock?.lockEpoch ?? null,
    allViewers,
    otherViewers,
    recentVisitors,
    isActionLoading,
    requestTakeover,
    approveTakeover,
    denyTakeover,
    forceTakeover,
    releaseLock,
    refreshPresence,
  };
}
