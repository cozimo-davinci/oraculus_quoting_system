import { useNavigate, useSearchParams, useBlocker } from 'react-router-dom';
import { useState, useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { AlertTriangle } from 'lucide-react';
import { stripDuplicatedQuoteMeta } from '@sliding-doors/shared';
import { useQuoteStore, type OptionTab } from './../store/quoteStore';
import { useAuth } from '@/context/AuthContext';
import OptionTabsWidget from '@/components/calculator/OptionTabsWidget';
import PreviousQuotesModal from '@/components/calculator/PreviousQuotesModal';
import API, { isAuthRedirectInProgress } from '@/services/api';
import ConfigPanel from '@/components/calculator/ConfigPanel';
import FramePanel from '@/components/calculator/FramePanel';
import AccessoriesPanel from '@/components/calculator/AccessoriesPanel';
import DoorVisualizer from '@/components/calculator/DoorVisualizer';
import { CustomRemovalModal } from '@/components/calculator/CustomRemovalModal';
import { SeriesSelectionModal } from '@/components/calculator/SeriesSelectionModal';
import { CalculatorHeader } from '@/components/calculator/CalculatorHeader';
import { FloatingPriceBreakdown } from '@/components/calculator/FloatingPriceBreakdown';
import { GlobalOptionsModal } from '@/components/calculator/GlobalOptionsModal';
import { ChangeHistoryModal } from '@/components/calculator/ChangeHistoryModal';
import QuoteGeneratorSheet from '@/components/calculator/QuoteGeneratorSheet';
import { EmbeddedAiDrawer } from '@/components/calculator/EmbeddedAiDrawer';
import { NewQuoteScreen } from '@/components/calculator/NewQuoteScreen';
import { ReassignQuoteModal } from '@/components/calculator/ReassignQuoteModal';
import { ManageQuoteSharesDialog } from '@/components/messaging/ManageQuoteSharesDialog';
import { QUOTE_REVOKED_EVENT } from '@/hooks/useRealtimeHub';
import {
    DisplacedEditorDialog,
    PresenceHeaderBadge,
    QuoteLockBanner,
} from '@/components/calculator/QuotePresenceBar';
import { useQuotePresence } from '@/app/hooks/useQuotePresence';
import {
    clearDraftBuffer,
    readDraftBuffer,
    writeDraftBuffer,
    type DraftCrashSnapshot,
} from '@/lib/draftCrashBuffer';

export default function Calculator() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const loadedQuoteId = searchParams.get('quoteId');
    const config = useQuoteStore();
    const { user, isAuthRedirecting } = useAuth();

    const [isSaving, setIsSaving] = useState(false);
    const [isDuplicating, setIsDuplicating] = useState(false);
    const dupIdemKeyRef = useRef<string | null>(null);
    const activeQuoteIdRef = useRef<string | null>(loadedQuoteId);
    activeQuoteIdRef.current = loadedQuoteId;
    const quoteStatusRef = useRef<'draft' | 'saved'>('saved');
    const isHydratingRef = useRef<boolean>(false);
    const conflictToastIdRef = useRef<string | number | null>(null);
    const saveStateRef = useRef<{ quoteId: string; version: number; promise: Promise<boolean> } | null>(null);
    const pendingSaveRef = useRef<{
        quoteId: string;
        force: boolean;
        overrideExpectedUpdatedAt?: string | null;
        overrideExpectedVersion?: number | null;
    } | null>(null);
    const idempotencyKeyRef = useRef<{ signature: string; key: string } | null>(null);
    const [isRemovalOpen, setIsRemovalOpen] = useState(false);
    const [isSeriesModalOpen, setIsSeriesModalOpen] = useState(false);
    const [isPreviousQuotesOpen, setIsPreviousQuotesOpen] = useState(false);
    const [isGlobalOptionsOpen, setIsGlobalOptionsOpen] = useState(false);
    const [isHistoryOpen, setIsHistoryOpen] = useState(false);
    const [isPriceOpen, setIsPriceOpen] = useState(false);
    const [isCustomerOpen, setIsCustomerOpen] = useState(false);
    const [isPdfSheetOpen, setIsPdfSheetOpen] = useState(false);
    const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
    const [isNewQuoteOpen, setIsNewQuoteOpen] = useState(false);
    const [isReassignOpen, setIsReassignOpen] = useState(false);
    const [recoveryModal, setRecoveryModal] = useState<{
        reason: 'displaced' | 'locked_423' | 'crash_recovery';
        holderName: string | null;
        bufferSnapshot?: DraftCrashSnapshot;
        canRestoreHere?: boolean;
    } | null>(null);
    const [isRecoveryBusy, setIsRecoveryBusy] = useState(false);
    const [ownershipLoaded, setOwnershipLoaded] = useState(false);
    const [isManageSharesOpen, setIsManageSharesOpen] = useState(false);
    const [ownership, setOwnership] = useState<{
        createdBy: string | null;
        assignedTo: string | null;
        createdByName: string | null;
        assignedToName: string | null;
        canEdit: boolean;
        accessMode: string | null;
        sharedByName: string | null;
    }>({
        createdBy: null,
        assignedTo: null,
        createdByName: null,
        assignedToName: null,
        canEdit: false,
        accessMode: null,
        sharedByName: null,
    });

    const refreshPresenceRef = useRef<() => Promise<unknown>>(async () => null);
    const presenceSessionIdRef = useRef<string | null>(null);
    const presenceLockEpochRef = useRef<number | null>(null);
    const isEditLockedRef = useRef<boolean>(false);
    const handleSaveQuoteRef = useRef<
        (opts?: {
            force?: boolean;
            overrideExpectedUpdatedAt?: string | null;
            overrideExpectedVersion?: number | null;
            silent?: boolean;
        }) => Promise<boolean>
    >(async () => false);

    const [priceDeltaBanner, setPriceDeltaBanner] = useState<{
        savedTotal: number;
        liveTotal: number;
        priceDelta: number;
        catalogVersion: string;
    } | null>(null);

    // Block in-app navigation when unsaved changes exist (bypassed automatically on logout / 401 redirect)
    const blocker = useBlocker(
        ({ currentLocation, nextLocation }) =>
            config.isDirty &&
            !isAuthRedirecting &&
            (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search)
    );

    // Block browser tab close / reload when dirty
    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (!useQuoteStore.getState().isDirty || isAuthRedirectInProgress()) return;
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);

    const hydrateFromServer = useCallback(
        async (targetId: string, opts?: { signal?: AbortSignal; checkCrashBuffer?: boolean; silent?: boolean }) => {
            isHydratingRef.current = true;
            try {
                const { data } = await API.get(`/quotes/${encodeURIComponent(targetId)}`, {
                    signal: opts?.signal,
                });
                if (activeQuoteIdRef.current !== targetId) return false;

                quoteStatusRef.current = data?.quote?.status === 'draft' ? 'draft' : 'saved';
                const serverCanEdit = data?.canEdit !== false;
                const serverVersion =
                    data?.quote?.version !== undefined && data?.quote?.version !== null
                        ? Number(data.quote.version)
                        : null;
                setOwnership({
                    createdBy: data?.quote?.createdBy || data?.quote?.userId || null,
                    assignedTo: data?.quote?.assignedTo || data?.quote?.userId || null,
                    createdByName: typeof data?.createdByName === 'string' ? data.createdByName : null,
                    assignedToName: typeof data?.assignedToName === 'string' ? data.assignedToName : null,
                    canEdit: serverCanEdit,
                    accessMode: typeof data?.accessMode === 'string' ? data.accessMode : null,
                    sharedByName: typeof data?.sharedByName === 'string' ? data.sharedByName : null,
                });
                setOwnershipLoaded(true);

                if (data?.options && Array.isArray(data.options) && data.options.length > 0) {
                    const restoredTabs: OptionTab[] = data.options.map((opt: Record<string, unknown>, idx: number) => ({
                        id: String(opt.tabId || `opt-${idx + 1}`),
                        name: String(opt.tabName || `Option ${idx + 1}`),
                        notes: typeof opt.optionNotes === 'string' ? opt.optionNotes : '',
                        config: opt.config as OptionTab['config'],
                        priceBreakdown: opt.priceBreakdown as OptionTab['priceBreakdown'],
                    }));

                    useQuoteStore.getState().hydrateSavedQuote(
                        restoredTabs,
                        {
                            quoteName: data.quote?.quoteName || '',
                            customerName: data.quote?.customerName || '',
                            customerEmail: data.quote?.email || '',
                            customerPhone: data.quote?.phone || '',
                            customerAddress: data.quote?.address || '',
                            customerCity: data.quote?.city || '',
                            customerProvince: data.quote?.province || '',
                            customerPostalCode: data.quote?.postalCode || '',
                            notes: data.quote?.notes || '',
                        },
                        data.quote?.updatedAt ?? data.quote?.updated_at ?? null,
                        serverVersion
                    );

                    if (data.catalogChanged && Math.abs(Number(data.priceDelta || 0)) >= 0.01) {
                        setPriceDeltaBanner({
                            savedTotal: Number(data.savedTotal || 0),
                            liveTotal: Number(data.liveTotal || 0),
                            priceDelta: Number(data.priceDelta || 0),
                            catalogVersion: String(data.catalogVersion || ''),
                        });
                    } else {
                        setPriceDeltaBanner(null);
                    }
                }

                if (opts?.checkCrashBuffer && user?.id) {
                    const buffered = readDraftBuffer(user.id, targetId);
                    if (buffered) {
                        const versionMatches =
                            buffered.quoteVersion !== null &&
                            serverVersion !== null &&
                            buffered.quoteVersion === serverVersion;
                        setRecoveryModal({
                            reason: 'crash_recovery',
                            holderName: null,
                            bufferSnapshot: buffered,
                            canRestoreHere: serverCanEdit && versionMatches,
                        });
                    }
                }
                return true;
            } catch (err: unknown) {
                const axiosErr = err as { code?: string; name?: string };
                if (axiosErr?.code === 'ERR_CANCELED' || axiosErr?.name === 'CanceledError') {
                    return false;
                }
                console.error('Failed to hydrate quote from quoteId:', err);
                if (!opts?.silent) {
                    toast.error('Unable to load quote. Returning to Dashboard.');
                    navigate('/dashboard', { replace: true });
                }
                return false;
            } finally {
                if (activeQuoteIdRef.current === targetId) {
                    isHydratingRef.current = false;
                }
            }
        },
        [navigate, user?.id]
    );

    const presence = useQuotePresence({
        quoteId: loadedQuoteId,
        userId: user?.id,
        userRole: user?.role,
        canEditPermission: ownership.canEdit,
        enabled: ownershipLoaded,
        onIncomingTakeover: () => {
            // Flush dirty edits automatically on pending takeover signal while online (never on a background timer)
            if (useQuoteStore.getState().isDirty && (typeof navigator === 'undefined' || navigator.onLine)) {
                void handleSaveQuoteRef.current({ silent: true });
            }
        },
        onDisplaced: (nextSnap) => {
            const holderLabel =
                nextSnap.lock?.holderType === 'ai'
                    ? 'Dalibor'
                    : nextSnap.isSameUserOtherTab
                        ? 'Your other browser tab'
                        : nextSnap.lock?.holderName || 'Another editor';
            if (useQuoteStore.getState().isDirty) {
                setRecoveryModal({
                    reason: 'displaced',
                    holderName: holderLabel,
                });
            } else if (activeQuoteIdRef.current) {
                toast.info(`Edit control moved to ${holderLabel}. Reloading latest quote...`);
                void hydrateFromServer(activeQuoteIdRef.current, { silent: true });
            }
        },
        onLockAcquired: () => {
            if (!useQuoteStore.getState().isDirty && activeQuoteIdRef.current) {
                void hydrateFromServer(activeQuoteIdRef.current, { silent: true });
            }
        },
    });

    presenceSessionIdRef.current = presence.sessionId;
    presenceLockEpochRef.current = presence.lockEpoch;
    refreshPresenceRef.current = presence.refreshPresence;

    const isEditLocked =
        !ownershipLoaded ||
        (presence.hasLoaded &&
            (presence.isLockedByOtherHuman || presence.isLockedByOtherTab || presence.isLockedByAi));
    isEditLockedRef.current = isEditLocked;
    const effectiveCanEdit = ownershipLoaded && ownership.canEdit && !isEditLocked;
    const ownershipRef = useRef(ownership);
    ownershipRef.current = ownership;

    useEffect(() => {
        const onRevoked = (ev: Event) => {
            const detail = (ev as CustomEvent<{ quoteId?: string }>).detail;
            if (detail?.quoteId && detail.quoteId === loadedQuoteId) {
                // Only evict viewers whose access came from a revocable chat read-share (never wipe an editor's session)
                if (ownershipRef.current.accessMode && ownershipRef.current.accessMode !== 'chat_readonly') {
                    return;
                }
                clearDraftBuffer(user?.id, loadedQuoteId);
                useQuoteStore.getState().discardUnsavedChanges();
                toast.error('Your read-only access to this quote was revoked.');
                navigate('/chat', { replace: true });
            }
        };
        window.addEventListener(QUOTE_REVOKED_EVENT, onRevoked);
        return () => window.removeEventListener(QUOTE_REVOKED_EVENT, onRevoked);
    }, [loadedQuoteId, navigate, user?.id]);

    // Close any edit-only modals if the user loses edit permission or becomes locked
    useEffect(() => {
        if (!effectiveCanEdit) {
            setIsGlobalOptionsOpen(false);
            setIsSeriesModalOpen(false);
            setIsRemovalOpen(false);
            setIsAiDrawerOpen(false);
        }
    }, [effectiveCanEdit]);

    // Quote-first Calculator: bare /calculator redirects to /dashboard; otherwise hydrate from ?quoteId=...
    useEffect(() => {
        if (conflictToastIdRef.current !== null) {
            toast.dismiss(conflictToastIdRef.current);
            conflictToastIdRef.current = null;
        }
        pendingSaveRef.current = null;
        idempotencyKeyRef.current = null;
        setRecoveryModal(null);
        setPriceDeltaBanner(null);
        setIsGlobalOptionsOpen(false);
        setIsSeriesModalOpen(false);
        setIsRemovalOpen(false);
        setIsAiDrawerOpen(false);
        setIsCustomerOpen(false);
        setIsReassignOpen(false);
        setIsManageSharesOpen(false);
        setOwnershipLoaded(false);

        if (!loadedQuoteId) {
            toast.info('Select a quote or click New Quote to open the Calculator.');
            navigate('/dashboard', { replace: true });
            return;
        }

        const controller = new AbortController();
        void hydrateFromServer(loadedQuoteId, { signal: controller.signal, checkCrashBuffer: true });

        return () => {
            controller.abort();
            if (conflictToastIdRef.current !== null) {
                toast.dismiss(conflictToastIdRef.current);
                conflictToastIdRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loadedQuoteId]);

    // Debounced local crash recovery buffer (B14: never auto-wiped on clean mount; only cleared on explicit Save/Discard/Copy)
    const flushCrashBufferNow = useCallback(() => {
        if (!loadedQuoteId || !user?.id || isHydratingRef.current) return;
        const st = useQuoteStore.getState();
        if (!st.isDirty || activeQuoteIdRef.current !== loadedQuoteId) return;
        writeDraftBuffer({
            userId: user.id,
            quoteId: loadedQuoteId,
            editVersion: st.editVersion,
            quoteVersion: st.quoteVersion,
            quoteUpdatedAt: st.quoteUpdatedAt,
            tabs: st.getAllOptionTabs(),
            meta: {
                quoteName: st.quoteName || '',
                customerName: st.customerName || '',
                customerEmail: st.customerEmail || '',
                customerPhone: st.customerPhone || '',
                customerAddress: st.customerAddress || '',
                customerCity: st.customerCity || '',
                customerProvince: st.customerProvince || '',
                customerPostalCode: st.customerPostalCode || '',
                notes: st.notes || '',
            },
        });
    }, [loadedQuoteId, user?.id]);

    useEffect(() => {
        if (!loadedQuoteId || !user?.id || isHydratingRef.current || !config.isDirty) return;
        const timer = window.setTimeout(flushCrashBufferNow, 500);
        return () => window.clearTimeout(timer);
    }, [config.isDirty, config.editVersion, loadedQuoteId, user?.id, flushCrashBufferNow]);

    useEffect(() => {
        const onPageHide = () => flushCrashBufferNow();
        window.addEventListener('pagehide', onPageHide);
        return () => window.removeEventListener('pagehide', onPageHide);
    }, [flushCrashBufferNow]);

    const handleSaveQuote = useCallback(async (opts?: {
        force?: boolean;
        overrideExpectedUpdatedAt?: string | null;
        overrideExpectedVersion?: number | null;
        silent?: boolean;
    }): Promise<boolean> => {
        const targetQuoteId = loadedQuoteId;
        if (!targetQuoteId || isHydratingRef.current) return false;
        if (!ownership.canEdit) {
            if (!opts?.silent) toast.info('You have read-only access to this quote.');
            return false;
        }
        if (isEditLockedRef.current) {
            if (!opts?.silent) toast.info('This quote is locked by another editor. Request takeover first.');
            return false;
        }

        useQuoteStore.getState().saveCurrentTabConfig();
        const currentState = useQuoteStore.getState();

        // Coalesce concurrent triggers (at most 1 in-flight + 1 trailing pending save per quote)
        const inFlight = saveStateRef.current;
        if (inFlight && inFlight.quoteId === targetQuoteId) {
            const wantsTrailing =
                currentState.editVersion !== inFlight.version ||
                Boolean(opts?.force) ||
                opts?.overrideExpectedUpdatedAt !== undefined ||
                opts?.overrideExpectedVersion !== undefined;
            if (!wantsTrailing) {
                return inFlight.promise;
            }
            const prevPending = pendingSaveRef.current;
            pendingSaveRef.current = {
                quoteId: targetQuoteId,
                force: Boolean(opts?.force || (prevPending?.quoteId === targetQuoteId && prevPending.force)),
                overrideExpectedUpdatedAt:
                    opts?.overrideExpectedUpdatedAt !== undefined
                        ? opts.overrideExpectedUpdatedAt
                        : prevPending?.quoteId === targetQuoteId
                            ? prevPending.overrideExpectedUpdatedAt
                            : undefined,
                overrideExpectedVersion:
                    opts?.overrideExpectedVersion !== undefined
                        ? opts.overrideExpectedVersion
                        : prevPending?.quoteId === targetQuoteId
                            ? prevPending.overrideExpectedVersion
                            : undefined,
            };
            await inFlight.promise;
            const nextPending = pendingSaveRef.current;
            if (nextPending && nextPending.quoteId === targetQuoteId && activeQuoteIdRef.current === targetQuoteId) {
                pendingSaveRef.current = null;
                return handleSaveQuote({
                    force: nextPending.force,
                    overrideExpectedUpdatedAt: nextPending.overrideExpectedUpdatedAt,
                    overrideExpectedVersion: nextPending.overrideExpectedVersion,
                });
            }
            return true;
        }

        // Skip redundant no-op PUTs when quote is already saved, clean, and has no catalog reprice delta
        const hasPendingDelta = priceDeltaBanner !== null;
        if (
            !opts?.force &&
            opts?.overrideExpectedUpdatedAt === undefined &&
            opts?.overrideExpectedVersion === undefined &&
            !currentState.isDirty &&
            !hasPendingDelta &&
            quoteStatusRef.current === 'saved'
        ) {
            return true;
        }

        const versionAtStart = currentState.editVersion;
        const snapshotAtStart = currentState.getHistorySnapshot();
        const expectedUpdatedAt =
            opts?.overrideExpectedUpdatedAt !== undefined
                ? opts.overrideExpectedUpdatedAt || undefined
                : opts?.force
                    ? undefined
                    : currentState.quoteUpdatedAt || undefined;
        const expectedVersion =
            opts?.overrideExpectedVersion !== undefined
                ? opts.overrideExpectedVersion ?? undefined
                : opts?.force
                    ? undefined
                    : currentState.quoteVersion ?? undefined;

        const allTabs = currentState.getAllOptionTabs();
        const payload = {
            quoteName: currentState.quoteName ?? '',
            customerName: currentState.customerName ?? '',
            email: currentState.customerEmail ?? '',
            phone: currentState.customerPhone ?? '',
            address: currentState.customerAddress ?? '',
            city: currentState.customerCity ?? '',
            province: currentState.customerProvince ?? '',
            postalCode: currentState.customerPostalCode ?? '',
            notes: currentState.notes ?? '',
            status: 'saved' as const,
            expectedUpdatedAt,
            expectedVersion,
            sessionId: presenceSessionIdRef.current || undefined,
            lockEpoch: presenceLockEpochRef.current ?? undefined,
            options: allTabs.map((tab) => ({
                tabId: tab.id,
                tabName: tab.name,
                optionNotes: tab.notes,
                // Strip duplicated quote-level metadata from each tab on the wire
                config: stripDuplicatedQuoteMeta(tab.config as unknown as Record<string, unknown>),
            })),
        };

        // Reuse the same Idempotency-Key across retries of the identical logical save attempt
        const attemptSignature = `${targetQuoteId}:${versionAtStart}:${expectedUpdatedAt ?? ''}:${expectedVersion ?? ''}:${Boolean(opts?.force)}`;
        let idempotencyKey: string;
        if (idempotencyKeyRef.current && idempotencyKeyRef.current.signature === attemptSignature) {
            idempotencyKey = idempotencyKeyRef.current.key;
        } else {
            idempotencyKey = crypto.randomUUID();
            idempotencyKeyRef.current = { signature: attemptSignature, key: idempotencyKey };
        }

        let resolveEntry!: (val: boolean) => void;
        const entryPromise = new Promise<boolean>((res) => {
            resolveEntry = res;
        });
        saveStateRef.current = { quoteId: targetQuoteId, version: versionAtStart, promise: entryPromise };
        setIsSaving(true);

        let succeeded = false;
        try {
            const { data } = await API.put(`/quotes/${encodeURIComponent(targetQuoteId)}`, payload, {
                headers: { 'Idempotency-Key': idempotencyKey },
            });
            succeeded = true;
            if (idempotencyKeyRef.current?.key === idempotencyKey) {
                idempotencyKeyRef.current = null;
            }

            // Ignore stale save completion if user navigated to another quote while PUT was in flight
            if (activeQuoteIdRef.current !== targetQuoteId) {
                return true;
            }

            const nextUpdatedAt: string | null =
                data?.quote?.updatedAt ?? data?.quote?.updated_at ?? currentState.quoteUpdatedAt;
            const nextVersion: number | null =
                data?.quote?.version !== undefined && data?.quote?.version !== null
                    ? Number(data.quote.version)
                    : currentState.quoteVersion;
            quoteStatusRef.current = 'saved';
            useQuoteStore.getState().markSaved(nextUpdatedAt, versionAtStart, {
                savedSnapshot: snapshotAtStart,
                serverOptions: Array.isArray(data?.options) ? data.options : undefined,
                quoteVersion: nextVersion,
            });
            setPriceDeltaBanner(null);
            clearDraftBuffer(user?.id, targetQuoteId);

            if (conflictToastIdRef.current !== null) {
                toast.dismiss(conflictToastIdRef.current);
                conflictToastIdRef.current = null;
            }

            // Only toast "Quote saved" when no newer edits arrived mid-flight (otherwise prompt trailing save)
            if (!opts?.silent) {
                if (!useQuoteStore.getState().isDirty) {
                    toast.success('Quote saved');
                } else {
                    toast.info('Previous save finished — saving your latest edits...');
                }
            }
            return true;
        } catch (err: unknown) {
            if (activeQuoteIdRef.current !== targetQuoteId) {
                return false;
            }
            const axiosErr = err as {
                code?: string;
                response?: {
                    status?: number;
                    data?: {
                        currentUpdatedAt?: string | null;
                        currentVersion?: number | null;
                        error?: string;
                        holderName?: string | null;
                        holderType?: 'human' | 'ai';
                        isSameUserOtherTab?: boolean;
                    };
                };
            };
            const status = axiosErr?.response?.status;
            if (status === 423) {
                const holderLabel =
                    axiosErr?.response?.data?.holderType === 'ai'
                        ? 'Dalibor'
                        : axiosErr?.response?.data?.isSameUserOtherTab
                            ? 'Your other browser tab'
                            : axiosErr?.response?.data?.holderName || 'Another editor';
                void refreshPresenceRef.current();
                setRecoveryModal({
                    reason: 'locked_423',
                    holderName: holderLabel,
                });
            } else if (status === 409) {
                const serverUpdatedAt = axiosErr?.response?.data?.currentUpdatedAt ?? null;
                const serverVersion = axiosErr?.response?.data?.currentVersion ?? null;
                if (conflictToastIdRef.current !== null) {
                    toast.dismiss(conflictToastIdRef.current);
                }
                conflictToastIdRef.current = toast.error('Quote was updated elsewhere', {
                    description: 'Another session saved a newer version. Reload the latest version or overwrite it.',
                    duration: 15000,
                    cancel: {
                        label: 'Reload Latest',
                        onClick: () => {
                            if (activeQuoteIdRef.current !== targetQuoteId) return;
                            clearDraftBuffer(user?.id, targetQuoteId);
                            void hydrateFromServer(targetQuoteId, { silent: true }).then((ok) => {
                                if (ok) toast.info('Reloaded latest quote version.');
                            });
                        },
                    },
                    action: {
                        label: 'Overwrite & Save',
                        onClick: () => {
                            if (activeQuoteIdRef.current !== targetQuoteId) return;
                            void handleSaveQuote({
                                force: true,
                                overrideExpectedUpdatedAt: serverUpdatedAt,
                                overrideExpectedVersion: serverVersion,
                            });
                        },
                    },
                });
            } else if (status === 429) {
                toast.error('Too many save requests', {
                    description: 'Please wait a moment and try saving again.',
                });
            } else if (status === 503) {
                toast.error('Pricing catalog temporarily unavailable', {
                    description: 'Your edits are still here. Please retry saving in a moment.',
                });
            } else if (axiosErr?.code === 'ECONNABORTED' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
                toast.error('Save timed out or offline', {
                    description: 'Check your connection and retry. Your edits are still here.',
                });
            } else {
                toast.error(axiosErr?.response?.data?.error || 'Failed to save quote updates');
            }
            console.error('Failed to save quote updates:', err);
            return false;
        } finally {
            if (saveStateRef.current?.promise === entryPromise) {
                saveStateRef.current = null;
            }
            if (activeQuoteIdRef.current === targetQuoteId) {
                setIsSaving(false);
            }
            resolveEntry(succeeded);

            // Auto-flush a single trailing save if the user kept editing while PUT #1 was running (and state is still dirty)
            if (
                succeeded &&
                activeQuoteIdRef.current === targetQuoteId &&
                !pendingSaveRef.current &&
                useQuoteStore.getState().editVersion !== versionAtStart &&
                useQuoteStore.getState().isDirty
            ) {
                void handleSaveQuote();
            }
        }
    }, [loadedQuoteId, priceDeltaBanner, ownership.canEdit, user?.id, hydrateFromServer]);

    handleSaveQuoteRef.current = handleSaveQuote;

    const approveTakeoverFn = presence.approveTakeover;
    const handleApproveTakeover = useCallback(async () => {
        if (useQuoteStore.getState().isDirty && (typeof navigator === 'undefined' || navigator.onLine)) {
            const savedOk = await handleSaveQuote({ silent: true });
            if (!savedOk) {
                toast.error('Could not save your edits before handoff. Please save or discard first.');
                return;
            }
        }
        const res = await approveTakeoverFn();
        if (res) {
            toast.info('Edit control transferred.');
        }
    }, [handleSaveQuote, approveTakeoverFn]);

    const handleSaveChangesAsCopy = useCallback(async () => {
        if (!loadedQuoteId || isRecoveryBusy) return;
        setIsRecoveryBusy(true);
        try {
            const buf = recoveryModal?.bufferSnapshot;
            const st = useQuoteStore.getState();
            const sourceTabs = buf ? buf.tabs : st.getAllOptionTabs();
            const sourceMeta = buf
                ? buf.meta
                : {
                      quoteName: st.quoteName || '',
                      customerName: st.customerName || '',
                      customerEmail: st.customerEmail || '',
                      customerPhone: st.customerPhone || '',
                      customerAddress: st.customerAddress || '',
                      customerCity: st.customerCity || '',
                      customerProvince: st.customerProvince || '',
                      customerPostalCode: st.customerPostalCode || '',
                      notes: st.notes || '',
                  };
            const baseName = sourceMeta.quoteName.trim() || 'Untitled Quote';
            const copyName = `${baseName.slice(0, 185)} (Recovered Copy)`;

            const { data } = await API.post('/quotes', {
                quoteName: copyName,
                customerName: sourceMeta.customerName || undefined,
                email: sourceMeta.customerEmail || undefined,
                phone: sourceMeta.customerPhone || undefined,
                address: sourceMeta.customerAddress || undefined,
                city: sourceMeta.customerCity || undefined,
                province: sourceMeta.customerProvince || undefined,
                postalCode: sourceMeta.customerPostalCode || undefined,
                notes: sourceMeta.notes || undefined,
                status: 'draft',
                options: sourceTabs.map((tab) => ({
                    tabId: crypto.randomUUID(),
                    tabName: tab.name,
                    optionNotes: tab.notes || undefined,
                    config: stripDuplicatedQuoteMeta(tab.config as unknown as Record<string, unknown>),
                })),
            });

            clearDraftBuffer(user?.id, loadedQuoteId);
            useQuoteStore.getState().discardUnsavedChanges();
            setRecoveryModal(null);

            const newId: string | undefined = data?.quoteId || data?.quote?.id;
            toast.success('Saved your edits as a new draft copy.');
            if (newId) {
                navigate(`/calculator?quoteId=${encodeURIComponent(newId)}`);
            }
        } catch (err: unknown) {
            const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(msg || 'Failed to save changes as a copy.');
        } finally {
            setIsRecoveryBusy(false);
        }
    }, [loadedQuoteId, isRecoveryBusy, recoveryModal, user?.id, navigate]);

    const handleDiscardAndReloadRecovery = useCallback(async () => {
        if (!loadedQuoteId || isRecoveryBusy) return;
        setIsRecoveryBusy(true);
        try {
            clearDraftBuffer(user?.id, loadedQuoteId);
            useQuoteStore.getState().discardUnsavedChanges();
            setRecoveryModal(null);
            await hydrateFromServer(loadedQuoteId, { silent: true });
            toast.info('Loaded latest saved version.');
        } finally {
            setIsRecoveryBusy(false);
        }
    }, [loadedQuoteId, isRecoveryBusy, user?.id, hydrateFromServer]);

    const handleRestoreCrashBuffer = useCallback(() => {
        const buf = recoveryModal?.bufferSnapshot;
        if (!buf) {
            setRecoveryModal(null);
            return;
        }
        useQuoteStore.getState().restoreCrashBuffer(buf.tabs, buf.meta);
        setRecoveryModal(null);
        toast.info('Restored your unsaved local edits.');
    }, [recoveryModal]);

    // Ctrl+S / Cmd+S keyboard shortcut to Save (ignores OS key auto-repeat)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (e.repeat) return;
                void handleSaveQuote();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [handleSaveQuote]);

    const captureAndSwitchTab = useCallback(
        async (targetTabId: string) => {
            config.switchOptionTab(targetTabId);
        },
        [config]
    );

    const captureAndAddTab = async () => {
        if (!effectiveCanEdit) return;
        const allowed = user?.role === 'sysadmin' ? null : user?.allowedSeries;
        const currentSeries: 'Capri' | 'Amalfi' = config.activeSeries === 'Amalfi' ? 'Amalfi' : 'Capri';
        const defaultSeries: 'Capri' | 'Amalfi' =
            allowed && allowed.length > 0 && !allowed.includes(currentSeries)
                ? allowed[0]
                : currentSeries;
        config.addOptionTab(defaultSeries);
    };

    const handleDuplicateQuote = useCallback(async () => {
        if (!loadedQuoteId || isDuplicating || isHydratingRef.current) return;
        setIsDuplicating(true);
        try {
            if (useQuoteStore.getState().isDirty) {
                const savedOk = await handleSaveQuote();
                if (!savedOk) return;
            }
            if (!dupIdemKeyRef.current) {
                dupIdemKeyRef.current = crypto.randomUUID();
            }
            const { data } = await API.post(
                `/quotes/${encodeURIComponent(loadedQuoteId)}/duplicate`,
                {},
                { headers: { 'Idempotency-Key': dupIdemKeyRef.current } }
            );
            dupIdemKeyRef.current = null;
            const newId: string | undefined = data?.quoteId || data?.quote?.id;
            if (!newId) throw new Error('Missing duplicated quote ID');
            toast.success('Quote duplicated', {
                description: `Opened "${data?.quote?.quote_name || 'Copy'}" as a draft.`,
            });
            navigate(`/calculator?quoteId=${encodeURIComponent(newId)}`);
        } catch (err: unknown) {
            const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(msg || 'Failed to duplicate quote.');
        } finally {
            setIsDuplicating(false);
        }
    }, [loadedQuoteId, isDuplicating, handleSaveQuote, navigate]);

    return (
        <div className="space-y-5 pb-20">
            <CalculatorHeader
                isSaving={isSaving}
                isDuplicating={isDuplicating}
                canEdit={ownership.canEdit}
                isEditLocked={isEditLocked}
                assignedToName={ownership.assignedToName}
                presenceBadge={
                    <PresenceHeaderBadge
                        hasLoaded={presence.hasLoaded}
                        allViewers={presence.allViewers}
                        otherViewers={presence.otherViewers}
                        recentVisitors={presence.recentVisitors}
                        isHolder={presence.isHolder}
                        isLockedByAi={presence.isLockedByAi}
                        isLockedByOtherHuman={presence.isLockedByOtherHuman}
                        isLockedByOtherTab={presence.isLockedByOtherTab}
                        lock={presence.snapshot?.lock ?? null}
                    />
                }
                isPriceOpen={isPriceOpen}
                isCustomerOpen={isCustomerOpen}
                isAiDrawerOpen={isAiDrawerOpen}
                onTogglePrice={() => setIsPriceOpen((o) => !o)}
                onToggleCustomer={() => setIsCustomerOpen((o) => !o)}
                onToggleAiDrawer={() => {
                    if (effectiveCanEdit) setIsAiDrawerOpen((o) => !o);
                }}
                onSave={handleSaveQuote}
                onOpenGlobalOptions={() => {
                    if (effectiveCanEdit) setIsGlobalOptionsOpen(true);
                }}
                onOpenPdfSheet={() => setIsPdfSheetOpen(true)}
                onOpenNewQuote={() => setIsNewQuoteOpen(true)}
                onDuplicateQuote={() => {
                    if (ownership.canEdit) void handleDuplicateQuote();
                }}
                onOpenReassign={() => {
                    if (ownership.canEdit) setIsReassignOpen(true);
                }}
                onOpenManageShares={() => {
                    if (ownership.canEdit) setIsManageSharesOpen(true);
                }}
                onOpenPreviousQuotes={() => setIsPreviousQuotesOpen(true)}
                onOpenSeriesModal={() => {
                    if (effectiveCanEdit) setIsSeriesModalOpen(true);
                }}
                onOpenRemovalModal={() => {
                    if (effectiveCanEdit) setIsRemovalOpen(true);
                }}
                onOpenHistoryModal={() => setIsHistoryOpen(true)}
                onResetActiveDoor={() => {
                    if (effectiveCanEdit) config.resetConfig();
                }}
                onBackToDashboard={() => navigate('/dashboard')}
            />

            <QuoteLockBanner
                canEditPermission={ownership.canEdit}
                isAdmin={user?.role === 'admin' || user?.role === 'sysadmin'}
                isLockedByAi={presence.isLockedByAi}
                isLockedByOtherTab={presence.isLockedByOtherTab}
                isLockedByOtherHuman={presence.isLockedByOtherHuman}
                isPendingIncomingTakeover={presence.isPendingIncomingTakeover}
                isPendingOutgoingTakeover={presence.isPendingOutgoingTakeover}
                takeoverSecondsLeft={presence.takeoverSecondsLeft}
                lock={presence.snapshot?.lock ?? null}
                isActionLoading={presence.isActionLoading}
                isSaving={isSaving}
                onRequestTakeover={() => void presence.requestTakeover()}
                onApproveTakeover={() => void handleApproveTakeover()}
                onDenyTakeover={() => void presence.denyTakeover()}
                onForceTakeover={() => void presence.forceTakeover()}
            />

            {ownershipLoaded && !ownership.canEdit && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm text-foreground">
                    <span>
                        <strong>Read-only view</strong>
                        {ownership.accessMode === 'chat_readonly'
                            ? ` — Shared with you${ownership.sharedByName ? ` by ${ownership.sharedByName}` : ''} via Team Chat. Editing, duplicating, and Dalibor are disabled.`
                            : ownership.accessMode === 'series_readonly'
                              ? ' — Your account does not have edit permission for one or more product series in this quote.'
                              : ' — You have view-only access to this quote.'}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => navigate(`/quote/preview/${encodeURIComponent(loadedQuoteId || '')}`)}
                            className="h-8 text-xs"
                        >
                            View PDF
                        </Button>
                        {ownership.accessMode === 'chat_readonly' && (
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => navigate('/chat')}
                                className="h-8 text-xs"
                            >
                                Back to Chat
                            </Button>
                        )}
                    </div>
                </div>
            )}

            {priceDeltaBanner && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 sm:px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-100">
                    <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>
                            This quote was repriced to Catalog <strong>v{priceDeltaBanner.catalogVersion}</strong>: previously saved at{' '}
                            <strong>${priceDeltaBanner.savedTotal.toFixed(2)}</strong> &rarr; current total{' '}
                            <strong>${priceDeltaBanner.liveTotal.toFixed(2)}</strong> (
                            {priceDeltaBanner.priceDelta > 0
                                ? `+$${priceDeltaBanner.priceDelta.toFixed(2)}`
                                : `-$${Math.abs(priceDeltaBanner.priceDelta).toFixed(2)}`}
                            ).
                        </span>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => setPriceDeltaBanner(null)} className="h-7 w-fit self-start sm:self-auto shrink-0">
                        Dismiss
                    </Button>
                </div>
            )}

            <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 w-full flex-grow">
                {/* Left Column: Controls (Span 5) — tab switcher stays interactive in read-only/locked mode so users can inspect all tabs */}
                <section className="lg:col-span-5 space-y-6">
                    <div className="rounded-2xl overflow-hidden bg-card border border-border shadow-xs">
                        <div className="flex border-b border-border bg-muted/40">
                            <button
                                onClick={() => config.setTab('config')}
                                className={`flex-1 py-3 text-center uppercase text-xs font-bold tracking-wider hover:bg-accent/50 transition-colors cursor-pointer ${
                                    config.activeTab === 'config'
                                        ? 'text-primary border-b-2 border-primary bg-card'
                                        : 'text-muted-foreground border-b-2 border-transparent'
                                }`}
                            >
                                Configuration
                            </button>
                            <button
                                onClick={() => config.setTab('frame')}
                                className={`flex-1 py-3 text-center uppercase text-xs font-bold tracking-wider hover:bg-accent/50 transition-colors cursor-pointer ${
                                    config.activeTab === 'frame'
                                        ? 'text-primary border-b-2 border-primary bg-card'
                                        : 'text-muted-foreground border-b-2 border-transparent'
                                }`}
                            >
                                Frame
                            </button>
                            <button
                                onClick={() => config.setTab('accessories')}
                                className={`flex-1 py-3 text-center uppercase text-xs font-bold tracking-wider hover:bg-accent/50 transition-colors cursor-pointer ${
                                    config.activeTab === 'accessories'
                                        ? 'text-primary border-b-2 border-primary bg-card'
                                        : 'text-muted-foreground border-b-2 border-transparent'
                                }`}
                            >
                                Accessories
                            </button>
                        </div>

                        <div className="p-3.5 sm:p-5 bg-card text-foreground">
                            {config.activeTab === 'config' && <ConfigPanel isReadOnly={!effectiveCanEdit} />}
                            {config.activeTab === 'frame' && <FramePanel isReadOnly={!effectiveCanEdit} />}
                            {config.activeTab === 'accessories' && <AccessoriesPanel isReadOnly={!effectiveCanEdit} />}
                        </div>
                    </div>
                </section>

                {/* Right Column: Visualizer (Span 7) */}
                <section className="lg:col-span-7 flex flex-col gap-6 min-w-0">
                    <DoorVisualizer canEdit={effectiveCanEdit} />
                </section>
            </main>

            {/* Floating Non-Blocking Draggable Price Breakdown Window */}
            <FloatingPriceBreakdown
                open={isPriceOpen}
                canEdit={effectiveCanEdit}
                onClose={() => setIsPriceOpen(false)}
                onOpenPdfSheet={() => setIsPdfSheetOpen(true)}
            />

            {/* Floating Line Items Widget */}
            <OptionTabsWidget
                currentQuoteId={loadedQuoteId}
                canEdit={effectiveCanEdit}
                onTabSwitch={captureAndSwitchTab}
                onSave={handleSaveQuote}
                isSavingExternal={isSaving}
                onAddTab={captureAndAddTab}
                onOpenGlobalOptions={() => {
                    if (effectiveCanEdit) setIsGlobalOptionsOpen(true);
                }}
            />

            {/* Embedded Quote-Scoped AI Assistant Drawer */}
            <EmbeddedAiDrawer
                open={isAiDrawerOpen}
                onClose={() => setIsAiDrawerOpen(false)}
                quoteId={loadedQuoteId}
                canEdit={effectiveCanEdit}
                isDirty={config.isDirty}
                isSaving={isSaving}
                onSaveDraft={handleSaveQuote}
                onAiActivity={() => void presence.refreshPresence()}
            />

            {/* Modals & Sheets */}
            <QuoteGeneratorSheet
                open={isPdfSheetOpen}
                onOpenChange={setIsPdfSheetOpen}
                existingQuoteId={loadedQuoteId}
                canEdit={effectiveCanEdit}
                assignedToName={ownership.assignedTo === user?.id ? user?.fullName ?? ownership.assignedToName : ownership.assignedToName}
                isAssignedToCurrentUser={!ownership.assignedTo || ownership.assignedTo === user?.id}
                onSaveQuote={handleSaveQuote}
                onEditCustomerInfo={() => setIsCustomerOpen(true)}
            />
            <GlobalOptionsModal open={isGlobalOptionsOpen} onOpenChange={setIsGlobalOptionsOpen} />
            <ChangeHistoryModal
                open={isHistoryOpen}
                canEdit={effectiveCanEdit}
                onDiscardAll={() => clearDraftBuffer(user?.id, loadedQuoteId)}
                onOpenChange={setIsHistoryOpen}
            />
            <CustomRemovalModal open={isRemovalOpen} setOpen={setIsRemovalOpen} />
            <SeriesSelectionModal open={isSeriesModalOpen} setOpen={setIsSeriesModalOpen} />
            <PreviousQuotesModal
                open={isPreviousQuotesOpen}
                setOpen={setIsPreviousQuotesOpen}
                currentQuoteId={loadedQuoteId}
            />
            <NewQuoteScreen
                open={isNewQuoteOpen}
                onOpenChange={setIsNewQuoteOpen}
                hideTrigger
                layoutId="calculator-new-quote"
            />
            <ReassignQuoteModal
                open={isReassignOpen}
                onOpenChange={setIsReassignOpen}
                quoteId={loadedQuoteId}
                quoteName={config.quoteName}
                onReassigned={(res) => {
                    const stillCanEdit =
                        user?.role === 'admin' ||
                        user?.role === 'sysadmin' ||
                        res.createdBy === user?.id ||
                        res.assignedTo === user?.id;
                    setOwnership((prev) => ({
                        ...prev,
                        assignedTo: res.assignedTo,
                        assignedToName: res.assignedToName,
                        createdBy: res.createdBy,
                        canEdit: stillCanEdit,
                    }));
                    // Advance quoteVersion so next save by creator/admin does not trip a false 409
                    const st = useQuoteStore.getState();
                    if (!st.isDirty) {
                        st.markSaved(res.updatedAt, st.editVersion, { quoteVersion: res.version });
                    } else {
                        useQuoteStore.setState({ quoteVersion: res.version, quoteUpdatedAt: res.updatedAt });
                    }
                }}
            />

            <ManageQuoteSharesDialog
                open={isManageSharesOpen}
                onOpenChange={setIsManageSharesOpen}
                quoteId={loadedQuoteId}
                quoteName={config.quoteName}
            />

            {/* Unsaved Changes Navigation Guard Dialog */}
            <AlertDialog open={blocker.state === 'blocked'}>
                <AlertDialogContent className="bg-card border-border text-foreground">
                    <AlertDialogHeader>
                        <AlertDialogTitle>Unsaved changes</AlertDialogTitle>
                        <AlertDialogDescription>
                            You have unsaved edits in this quote. Save your changes before leaving, or discard them to continue.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2">
                        <AlertDialogCancel onClick={() => blocker.reset?.()}>Stay</AlertDialogCancel>
                        <Button
                            variant="destructive"
                            onClick={() => {
                                clearDraftBuffer(user?.id, loadedQuoteId);
                                config.discardUnsavedChanges();
                                blocker.proceed?.();
                            }}
                        >
                            Discard &amp; Leave
                        </Button>
                        <AlertDialogAction
                            disabled={isSaving}
                            onClick={async (e) => {
                                e.preventDefault();
                                const ok = await handleSaveQuote();
                                if (ok) blocker.proceed?.();
                                else blocker.reset?.();
                            }}
                        >
                            {isSaving ? 'Saving...' : 'Save & Leave'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Displaced Editor / 423 Locked / Crash Buffer Recovery Dialog */}
            <DisplacedEditorDialog
                open={recoveryModal !== null}
                reason={recoveryModal?.reason ?? 'displaced'}
                holderName={recoveryModal?.holderName ?? null}
                isBusy={isRecoveryBusy}
                onSaveAsCopy={() => void handleSaveChangesAsCopy()}
                onDiscardAndReload={() => void handleDiscardAndReloadRecovery()}
                onRestoreBuffer={
                    recoveryModal?.reason === 'crash_recovery' &&
                    recoveryModal.canRestoreHere &&
                    effectiveCanEdit
                        ? handleRestoreCrashBuffer
                        : undefined
                }
            />
        </div>
    );
}
