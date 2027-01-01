import { useEffect, useState, useCallback, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { DropdownMenu } from 'radix-ui';
import { useDebounce } from 'use-debounce';
import { Empty, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { DateFilterInput } from '@/components/ui/date-filter-input';
import { ResponsiveSelect } from '@/components/ui/responsive-select';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import {
    Plus,
    FileText,
    Calendar,
    DollarSign,
    Mail,
    Phone,
    MapPin,
    MapPinned,
    Eye,
    Loader2,
    RefreshCw,
    Edit3,
    Calculator as CalcIcon,
    LayoutGrid,
    List,
    X,
    Copy,
    MoreVertical,
    UserCheck,
    Trash2,
    User,
    ArrowUpDown,
    ArrowUp,
    ArrowDown,
    ExternalLink,
    Info,
    Share2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Expandable, ExpandableContent, ExpandableTrigger } from '@/components/ui/expandable';
import API from '@/services/api';
import { hasRoleAtLeast, type QuoteProductPreviewItem } from '@sliding-doors/shared';
import { useAuth } from '@/context/AuthContext';
import { DeleteQuoteDrawer } from '@/components/util-component/delete-quote-drawer';
import { QuoteNameEditSheet } from '@/components/util-component/quote-name-edit-sheet';
import { NewQuoteScreen } from '@/components/calculator/NewQuoteScreen';
import { ReassignQuoteModal, formatUserLabel } from '@/components/calculator/ReassignQuoteModal';
import { ManageQuoteSharesDialog } from '@/components/messaging/ManageQuoteSharesDialog';
import { QuotePreviewSummary } from '@/components/dashboard/QuotePreviewSummary';
import { toast } from 'sonner';

export type Quote = {
    id: string;
    user_id: string;
    created_by?: string | null;
    assigned_to?: string | null;
    created_by_name?: string | null;
    assigned_to_name?: string | null;
    can_edit?: boolean;
    can_delete?: boolean;
    series: string | null;
    series_list?: string[] | null;
    product_previews?: QuoteProductPreviewItem[] | null;
    status?: 'draft' | 'saved' | string | null;
    config?: Record<string, unknown>;
    price_breakdown?: Record<string, unknown> | null;
    total: number | null;
    saved_total?: number | null;
    option_count?: number | null;
    catalog_version?: string | null;
    version?: number | null;
    quote_name: string | null;
    pdf_url?: string | null;
    created_at: string | null;
    updated_at?: string | null;
    customer_name: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    city?: string | null;
    province?: string | null;
    postal_code: string | null;
    notes: string | null;
};

type ViewMode = 'grid' | 'list';
type SortBy = 'updated_at' | 'total';
type SortDir = 'asc' | 'desc';

const VIEW_STORAGE_KEY = 'sliding_doors_dashboard_view';

function useCanHover(): boolean {
    const [canHover, setCanHover] = useState<boolean>(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
        return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    });

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
        const onChange = (e: MediaQueryListEvent) => setCanHover(e.matches);
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    return canHover;
}

export default function Dashboard() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const canHover = useCanHover();

    const [isDeleting, setIsDeleting] = useState<string | null>(null);
    const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
    const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
    const [deleteTargetQuote, setDeleteTargetQuote] = useState<Quote | null>(null);
    const [reassignTargetQuote, setReassignTargetQuote] = useState<Quote | null>(null);
    const [manageSharesTargetQuote, setManageSharesTargetQuote] = useState<Quote | null>(null);
    const [previewTargetQuote, setPreviewTargetQuote] = useState<Quote | null>(null);

    const [viewMode, setViewMode] = useState<ViewMode>(() => {
        try {
            return localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid';
        } catch {
            return 'grid';
        }
    });

    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch] = useDebounce(searchTerm, 300);
    const [draftsOnly, setDraftsOnly] = useState(false);
    const [dateFilter, setDateFilter] = useState('');
    const [ownerFilter, setOwnerFilter] = useState('');
    const [sharedWithMe, setSharedWithMe] = useState(false);
    const [sortBy, setSortBy] = useState<SortBy>('updated_at');
    const [sortDir, setSortDir] = useState<SortDir>('desc');
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 20;
    const pdfCooldownRef = useRef<Map<string, number>>(new Map());

    const handleSetViewMode = (next: ViewMode) => {
        setViewMode(next);
        try {
            localStorage.setItem(VIEW_STORAGE_KEY, next);
        } catch {
            // ignore storage errors
        }
    };

    const toggleColumnSort = (column: SortBy) => {
        setCurrentPage(1);
        if (sortBy === column) {
            setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
        } else {
            setSortBy(column);
            setSortDir('desc');
        }
    };

    const activeFilterCount =
        (draftsOnly ? 1 : 0) +
        (sharedWithMe ? 1 : 0) +
        (dateFilter ? 1 : 0) +
        (ownerFilter ? 1 : 0);

    const hasCustomSort = sortBy !== 'updated_at' || sortDir !== 'desc';

    const resetAllFilters = () => {
        setDraftsOnly(false);
        setSharedWithMe(false);
        setDateFilter('');
        setOwnerFilter('');
        setSearchTerm('');
        setSortBy('updated_at');
        setSortDir('desc');
        setCurrentPage(1);
    };

    const ownersQuery = useQuery({
        queryKey: ['quotes', 'owners'],
        staleTime: 5 * 60_000,
        queryFn: async ({ signal }) => {
            const { data } = await API.get('/quotes/owners', { signal });
            return Array.isArray(data?.users)
                ? (data.users as Array<{ id: string; full_name: string | null }>)
                : [];
        },
    });
    const owners = ownersQuery.data ?? [];

    const quotesQueryKey = [
        'quotes',
        'list',
        {
            page: currentPage,
            limit: itemsPerPage,
            status: draftsOnly ? 'draft' : 'all',
            sharedWithMe,
            date: dateFilter,
            owner: ownerFilter,
            search: debouncedSearch.trim(),
            sortBy,
            sortDir,
        },
    ] as const;

    const quotesQuery = useQuery({
        queryKey: quotesQueryKey,
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        queryFn: async ({ signal }) => {
            const response = await API.get('/quotes', {
                signal,
                params: {
                    page: currentPage,
                    limit: itemsPerPage,
                    // Always pass explicit status ('all' or 'draft') so backend default 'saved' never hides drafts
                    status: draftsOnly ? 'draft' : 'all',
                    sharedWithMe: sharedWithMe ? 'true' : undefined,
                    date: dateFilter || undefined,
                    userId: ownerFilter || undefined,
                    search: debouncedSearch.trim() || undefined,
                    sortBy,
                    sortDir,
                },
            });
            const list = (response.data.quotes || []) as Quote[];
            const total = Number(response.data.total ?? list.length ?? 0);
            return { quotes: list, total };
        },
    });

    useEffect(() => {
        if (quotesQuery.isError) {
            toast.error('Failed to load quotes');
        }
    }, [quotesQuery.isError, quotesQuery.errorUpdatedAt]);

    const quotes = quotesQuery.data?.quotes ?? [];
    const totalCount = quotesQuery.data?.total ?? 0;
    const isLoading = quotesQuery.isPending || quotesQuery.isFetching;

    const fetchQuotes = useCallback(async () => {
        await queryClient.invalidateQueries({ queryKey: ['quotes', 'list'] });
    }, [queryClient]);

    const filteredQuotes = quotes;
    const totalPages = Math.max(1, Math.ceil((totalCount || filteredQuotes.length) / itemsPerPage));

    useEffect(() => {
        if (!quotesQuery.isPlaceholderData && currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [quotesQuery.isPlaceholderData, currentPage, totalPages]);

    const handleViewPdf = (quote: Quote) => {
        const now = Date.now();
        const last = pdfCooldownRef.current.get(quote.id) ?? 0;
        if (now - last < 800) return;
        pdfCooldownRef.current.set(quote.id, now);
        window.open(`/quote/preview/${quote.id}`, '_blank', 'noopener,noreferrer');
    };

    const handleOpenInCalculator = (quote: Quote) => {
        navigate(`/calculator?quoteId=${encodeURIComponent(quote.id)}`);
    };

    const handleDuplicate = async (quote: Quote) => {
        if (duplicatingId) return;
        setDuplicatingId(quote.id);
        try {
            const { data } = await API.post(
                `/quotes/${encodeURIComponent(quote.id)}/duplicate`,
                {},
                { headers: { 'Idempotency-Key': crypto.randomUUID() } }
            );
            const newId: string | undefined = data?.quoteId || data?.quote?.id;
            toast.success('Quote duplicated', {
                description: `"${data?.quote?.quote_name || 'Copy'}" created as a draft.`,
                ...(newId
                    ? {
                          action: {
                              label: 'Open',
                              onClick: () => navigate(`/calculator?quoteId=${encodeURIComponent(newId)}`),
                          },
                      }
                    : {}),
            });
            await fetchQuotes();
        } catch (err: unknown) {
            const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(msg || 'Failed to duplicate quote.');
        } finally {
            setDuplicatingId(null);
        }
    };

    const handleDelete = async (quote: Quote) => {
        setIsDeleting(quote.id);
        try {
            await API.delete(`/quotes/${quote.id}`);
            queryClient.setQueryData<{ quotes: Quote[]; total: number }>(quotesQueryKey, (old) =>
                old
                    ? {
                          quotes: old.quotes.filter((q) => q.id !== quote.id),
                          total: Math.max(0, old.total - 1),
                      }
                    : old
            );
            void queryClient.invalidateQueries({ queryKey: ['quotes', 'list'] });
            setDeleteTargetQuote(null);
            toast.success('Quote deleted.');
        } catch (e: unknown) {
            const axiosErr = e as { response?: { status?: number; data?: { error?: string } } };
            console.error('Error deleting quote:', e);
            if (axiosErr?.response?.status === 423) {
                toast.error(axiosErr.response.data?.error || 'Quote is currently being edited by another user.');
            } else {
                toast.error('Failed to delete quote.');
            }
            throw e;
        } finally {
            setIsDeleting(null);
        }
    };

    const renderSortIcon = (column: SortBy) => {
        if (sortBy !== column) {
            return <ArrowUpDown className="h-3.5 w-3.5 opacity-45" />;
        }
        return sortDir === 'asc' ? (
            <ArrowUp className="h-3.5 w-3.5 text-primary" />
        ) : (
            <ArrowDown className="h-3.5 w-3.5 text-primary" />
        );
    };

    if (isLoading && quotes.length === 0) {
        return (
            <div className="flex h-[60vh] items-center justify-center space-x-2">
                <Loader2 className="w-7 h-7 animate-spin text-primary" />
                <span className="text-muted-foreground font-medium">Loading your quotes...</span>
            </div>
        );
    }

    if (quotesQuery.isError && quotes.length === 0) {
        return (
            <div className="h-[60vh] flex items-center justify-center">
                <Empty className="bg-card border border-destructive/30 rounded-2xl p-10 shadow-xs max-w-md">
                    <EmptyTitle className="text-foreground">Could not load quotes</EmptyTitle>
                    <EmptyDescription className="text-muted-foreground mb-5">
                        A network or server error prevented loading your quote list. Please try again.
                    </EmptyDescription>
                    <Button type="button" onClick={() => void quotesQuery.refetch()} className="gap-2">
                        <RefreshCw className="h-4 w-4" /> Retry
                    </Button>
                </Empty>
            </div>
        );
    }

    const isInitialEmptyWorkspace =
        !isLoading &&
        !quotesQuery.isError &&
        quotes.length === 0 &&
        activeFilterCount === 0 &&
        !searchTerm.trim() &&
        !debouncedSearch.trim() &&
        currentPage === 1;

    return (
        <div className="space-y-4">
            {/* Header Bar */}
            <div className="flex flex-wrap justify-between items-center gap-3 sm:gap-4 bg-card p-4 sm:p-5 rounded-2xl border border-border shadow-xs">
                <div>
                    <h2 className="text-2xl font-bold text-foreground tracking-tight">Dashboard</h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                        {hasRoleAtLeast(user?.role, 'admin')
                            ? `${user?.role === 'sysadmin' ? 'SysAdmin' : 'Admin'} view — managing all company quotes`
                            : 'Manage and resume your quotes'}
                    </p>
                </div>
                <div className="flex items-center gap-2.5">
                    {/* Grid | List Toggle */}
                    <div className="inline-flex items-center rounded-lg border border-border bg-muted/60 p-0.5">
                        <button
                            type="button"
                            onClick={() => handleSetViewMode('grid')}
                            aria-pressed={viewMode === 'grid'}
                            aria-label="Card Grid View"
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                                viewMode === 'grid'
                                    ? 'bg-card text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground'
                            }`}
                            title="Card Grid View"
                        >
                            <LayoutGrid className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Grid</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSetViewMode('list')}
                            aria-pressed={viewMode === 'list'}
                            aria-label="Compact List View"
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                                viewMode === 'list'
                                    ? 'bg-card text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground'
                            }`}
                            title="Compact List View"
                        >
                            <List className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">List</span>
                        </button>
                    </div>

                    <Button
                        onClick={fetchQuotes}
                        variant="outline"
                        size="icon"
                        disabled={isLoading}
                        title="Refresh"
                        aria-label="Refresh quotes"
                    >
                        <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
                    </Button>

                    <NewQuoteScreen
                        layoutId="dashboard-header-new-quote"
                        trigger={
                            <div className="inline-flex items-center justify-center rounded-lg px-4 h-9 text-sm bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-semibold shadow-xs cursor-pointer">
                                <Plus className="mr-1.5 h-4 w-4" /> New Quote
                            </div>
                        }
                    />
                </div>
            </div>

            {/* Unified Search + Inline Filters & Sorting Bar (shared identically across List and Grid views) */}
            <div className="flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2.5 min-w-0 max-w-full">
                <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                    <SearchInput
                        value={searchTerm}
                        onChange={(next) => {
                            setSearchTerm(next);
                            setCurrentPage(1);
                        }}
                        placeholder="Search quotes, customers, #ID..."
                        collapsedWidth={250}
                        expandedWidth={360}
                        fullWidthOnMobile
                    />

                    {/* Inline Owner Filter */}
                    <ResponsiveSelect
                        ariaLabel="Filter by assigned user"
                        value={ownerFilter}
                        onValueChange={(next) => {
                            setOwnerFilter(next);
                            setCurrentPage(1);
                        }}
                        active={Boolean(ownerFilter)}
                        icon={<User className="h-3.5 w-3.5" />}
                        placeholder="All assignees"
                        triggerClassName="flex-1 sm:flex-none min-w-[140px] max-w-[200px]"
                        options={[
                            { value: '', label: 'All assignees' },
                            ...owners.map((o) => ({
                                value: o.id,
                                label: formatUserLabel(o),
                            })),
                        ]}
                    />

                    {/* Inline Updated Date Filter (America/Toronto day) */}
                    <DateFilterInput
                        id="dashboard-updated-date"
                        value={dateFilter}
                        onChange={(next) => {
                            setDateFilter(next);
                            setCurrentPage(1);
                        }}
                        placeholder="Updated date"
                        ariaLabel="Filter by updated date"
                        className="flex-1 sm:flex-none min-w-[140px] sm:min-w-[148px]"
                    />

                    {/* Compact Drafts-Only Toggle */}
                    <button
                        type="button"
                        onClick={() => {
                            setDraftsOnly((prev) => !prev);
                            setCurrentPage(1);
                        }}
                        aria-pressed={draftsOnly}
                        className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                            draftsOnly
                                ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:bg-accent/50'
                        }`}
                    >
                        <span>Drafts only</span>
                    </button>

                    {/* Shared With Me Toggle */}
                    <button
                        type="button"
                        onClick={() => {
                            setSharedWithMe((prev) => !prev);
                            setCurrentPage(1);
                        }}
                        aria-pressed={sharedWithMe}
                        className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                            sharedWithMe
                                ? 'border-primary/50 bg-primary/15 text-primary'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:bg-accent/50'
                        }`}
                    >
                        <span>Shared with me</span>
                    </button>

                    {(activeFilterCount > 0 || searchTerm.trim() || hasCustomSort) && (
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={resetAllFilters}
                            className="h-9 px-2.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
                        >
                            <X className="w-3.5 h-3.5 mr-1" /> Reset
                        </Button>
                    )}
                </div>

                {/* Shared Sort Selector (always accessible in Grid view & mobile; synced with List column headers) */}
                <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-muted-foreground hidden sm:inline">Sort:</span>
                    <ResponsiveSelect
                        ariaLabel="Sort quotes"
                        value={`${sortBy}:${sortDir}`}
                        onValueChange={(next) => {
                            const [col, dir] = next.split(':') as [SortBy, SortDir];
                            setSortBy(col);
                            setSortDir(dir);
                            setCurrentPage(1);
                        }}
                        active={hasCustomSort}
                        icon={<ArrowUpDown className="h-3.5 w-3.5" />}
                        align="end"
                        triggerClassName="w-full sm:w-auto min-w-[168px]"
                        options={[
                            { value: 'updated_at:desc', label: 'Updated (Newest)' },
                            { value: 'updated_at:asc', label: 'Updated (Oldest)' },
                            { value: 'total:desc', label: 'Total (High → Low)' },
                            { value: 'total:asc', label: 'Total (Low → High)' },
                        ]}
                    />
                </div>
            </div>

            {filteredQuotes.length === 0 ? (
                isInitialEmptyWorkspace ? (
                    <div className="py-10 flex items-center justify-center">
                        <Empty className="bg-card border border-dashed border-border rounded-2xl p-10 shadow-xs max-w-md w-full">
                            <EmptyMedia className="text-primary opacity-70">
                                <FileText className="size-12" />
                            </EmptyMedia>
                            <EmptyTitle className="text-foreground mt-4">No quotes yet</EmptyTitle>
                            <EmptyDescription className="text-muted-foreground max-w-sm mx-auto mb-6">
                                Start a new quote to configure Capri or Amalfi doors, or toggle &ldquo;Shared with me&rdquo; above to view quotes teammates shared with you.
                            </EmptyDescription>
                            <NewQuoteScreen
                                layoutId="dashboard-empty-new-quote"
                                trigger={
                                    <div className="inline-flex items-center justify-center rounded-lg px-5 py-2.5 text-sm font-semibold bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer transition-all shadow-xs">
                                        <Plus className="mr-2 h-4 w-4" /> Create First Quote
                                    </div>
                                }
                            />
                        </Empty>
                    </div>
                ) : (
                    <div className="rounded-2xl border border-border bg-card p-12 text-center space-y-3">
                        <p className="text-muted-foreground">No quotes match your current filters.</p>
                        {(activeFilterCount > 0 || searchTerm.trim() || hasCustomSort) && (
                            <Button variant="outline" size="sm" onClick={resetAllFilters}>
                                Reset filters
                            </Button>
                        )}
                    </div>
                )
            ) : viewMode === 'list' ? (
                /* Compact List View */
                <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-muted/50 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                                <tr>
                                    <th className="text-left py-3 px-4 font-semibold">Quote / Customer</th>
                                    <th className="text-left py-3 px-3 font-semibold hidden md:table-cell">Assigned</th>
                                    <th
                                        className="text-left py-3 px-3 font-semibold hidden sm:table-cell"
                                        aria-sort={
                                            sortBy === 'updated_at'
                                                ? sortDir === 'asc'
                                                    ? 'ascending'
                                                    : 'descending'
                                                : 'none'
                                        }
                                    >
                                        <button
                                            type="button"
                                            onClick={() => toggleColumnSort('updated_at')}
                                            className="inline-flex items-center gap-1 uppercase tracking-wider font-semibold hover:text-foreground transition-colors cursor-pointer"
                                        >
                                            <span>Updated</span>
                                            {renderSortIcon('updated_at')}
                                        </button>
                                    </th>
                                    <th
                                        className="text-right py-3 px-4 font-semibold"
                                        aria-sort={
                                            sortBy === 'total'
                                                ? sortDir === 'asc'
                                                    ? 'ascending'
                                                    : 'descending'
                                                : 'none'
                                        }
                                    >
                                        <button
                                            type="button"
                                            onClick={() => toggleColumnSort('total')}
                                            className="inline-flex items-center justify-end gap-1 uppercase tracking-wider font-semibold hover:text-foreground transition-colors cursor-pointer ml-auto"
                                        >
                                            <span>Total</span>
                                            {renderSortIcon('total')}
                                        </button>
                                    </th>
                                    <th className="text-center py-3 px-3 font-semibold w-[88px]">PDF</th>
                                    <th className="text-right py-3 px-4 font-semibold w-[64px]">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/80">
                                {filteredQuotes.map((quote) => {
                                    const canEdit = quote.can_edit !== false;
                                    const canDelete = quote.can_delete !== false;
                                    const isDraft = quote.status === 'draft';
                                    const assignedLabel =
                                        quote.assigned_to_name?.trim() ||
                                        (quote.assigned_to ? `#${quote.assigned_to.slice(0, 6)}` : '—');
                                    const showCreatorDiff =
                                        quote.created_by && quote.assigned_to && quote.created_by !== quote.assigned_to;
                                    const displayDate = quote.updated_at || quote.created_at;
                                    const primaryLabel =
                                        quote.quote_name || quote.customer_name || `Quote #${quote.id.slice(0, 8)}`;

                                    const quoteTitleTrigger = (
                                        <button
                                            type="button"
                                            onClick={() => handleOpenInCalculator(quote)}
                                            className="group/title block text-left w-full rounded-lg -mx-1.5 px-1.5 py-0.5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                                        >
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="font-semibold text-foreground group-hover/title:text-primary transition-colors">
                                                    {primaryLabel}
                                                </span>
                                                {isDraft && (
                                                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                                        Draft
                                                    </span>
                                                )}
                                                {!canEdit && (
                                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                                                        Read-only
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-xs text-muted-foreground flex items-center gap-1.5 mt-0.5">
                                                <span className="font-mono text-[11px]">
                                                    #{quote.id.slice(0, 8).toUpperCase()}
                                                </span>
                                                {quote.customer_name && (
                                                    <span className="truncate max-w-[220px]">
                                                        &bull; {quote.customer_name}
                                                    </span>
                                                )}
                                            </div>
                                        </button>
                                    );

                                    return (
                                        <tr
                                            key={quote.id}
                                            className={`hover:bg-muted/35 transition-colors ${
                                                isDraft ? 'border-l-2 border-l-amber-500/70' : ''
                                            }`}
                                        >
                                            <td className="py-3 px-4">
                                                {canHover ? (
                                                    <HoverCard openDelay={260} closeDelay={120}>
                                                        <HoverCardTrigger asChild>{quoteTitleTrigger}</HoverCardTrigger>
                                                        <HoverCardContent
                                                            align="start"
                                                            side="bottom"
                                                            className="w-[380px] max-w-[calc(100vw-2rem)]"
                                                        >
                                                            <QuotePreviewSummary quote={quote} />
                                                        </HoverCardContent>
                                                    </HoverCard>
                                                ) : (
                                                    quoteTitleTrigger
                                                )}
                                            </td>

                                            <td className="py-3 px-3 hidden md:table-cell">
                                                {canEdit ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setReassignTargetQuote(quote)}
                                                        title={`Reassign quote (currently ${assignedLabel})`}
                                                        className="group/assign inline-flex flex-col items-start rounded-lg px-2 py-1 -mx-2 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer max-w-[180px]"
                                                    >
                                                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground max-w-full">
                                                            <span className="truncate">{assignedLabel}</span>
                                                            <UserCheck className="h-3 w-3 shrink-0 text-primary opacity-0 group-hover/assign:opacity-100 transition-opacity" />
                                                        </span>
                                                        {showCreatorDiff && (
                                                            <span className="text-[10px] text-muted-foreground truncate max-w-full">
                                                                by {quote.created_by_name?.trim() || `#${quote.created_by?.slice(0, 6)}`}
                                                            </span>
                                                        )}
                                                    </button>
                                                ) : (
                                                    <div className="max-w-[180px]">
                                                        <div className="text-xs font-medium text-foreground truncate" title={assignedLabel}>
                                                            {assignedLabel}
                                                        </div>
                                                        {showCreatorDiff && (
                                                            <div className="text-[10px] text-muted-foreground truncate">
                                                                by {quote.created_by_name?.trim() || `#${quote.created_by?.slice(0, 6)}`}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </td>

                                            <td className="py-3 px-3 text-xs text-muted-foreground whitespace-nowrap hidden sm:table-cell tabular-nums">
                                                {displayDate ? new Date(displayDate).toLocaleDateString() : 'N/A'}
                                            </td>

                                            <td className="py-3 px-4 text-right font-mono font-bold text-primary whitespace-nowrap tabular-nums">
                                                ${quote.total?.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '0.00'}
                                            </td>

                                            <td className="py-3 px-3 text-center">
                                                <Button
                                                    type="button"
                                                    size="xs"
                                                    variant="outline"
                                                    onClick={() => handleViewPdf(quote)}
                                                    title="Open PDF preview in a new tab"
                                                    className="gap-1 font-semibold"
                                                >
                                                    <FileText className="h-3 w-3 text-primary" />
                                                    <span>PDF</span>
                                                </Button>
                                            </td>

                                            <td className="py-3 px-4 text-right">
                                                <DropdownMenu.Root>
                                                    <DropdownMenu.Trigger asChild>
                                                        <Button size="icon-sm" variant="ghost" aria-label="Quote actions">
                                                            {duplicatingId === quote.id || isDeleting === quote.id ? (
                                                                <Loader2 className="w-4 h-4 animate-spin" />
                                                            ) : (
                                                                <MoreVertical className="w-4 h-4" />
                                                            )}
                                                        </Button>
                                                    </DropdownMenu.Trigger>
                                                    <DropdownMenu.Portal>
                                                        <DropdownMenu.Content
                                                            align="end"
                                                            sideOffset={6}
                                                            className="z-50 min-w-[180px] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95"
                                                        >
                                                            <DropdownMenu.Item
                                                                onSelect={() => handleOpenInCalculator(quote)}
                                                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                            >
                                                                <CalcIcon className="w-3.5 h-3.5 text-primary" /> Open
                                                            </DropdownMenu.Item>
                                                            <DropdownMenu.Item
                                                                onSelect={() => setPreviewTargetQuote(quote)}
                                                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                            >
                                                                <Info className="w-3.5 h-3.5 text-muted-foreground" /> Quick Preview
                                                            </DropdownMenu.Item>
                                                            <DropdownMenu.Item
                                                                onSelect={() => handleViewPdf(quote)}
                                                                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                            >
                                                                <Eye className="w-3.5 h-3.5 text-muted-foreground" /> View PDF
                                                            </DropdownMenu.Item>
                                                            {canEdit && (
                                                                <>
                                                                    <DropdownMenu.Item
                                                                        disabled={duplicatingId === quote.id}
                                                                        onSelect={() => void handleDuplicate(quote)}
                                                                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40"
                                                                    >
                                                                        <Copy className="w-3.5 h-3.5 text-muted-foreground" /> Duplicate
                                                                    </DropdownMenu.Item>
                                                                    <DropdownMenu.Item
                                                                        onSelect={() => setEditingQuote(quote)}
                                                                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                                    >
                                                                        <Edit3 className="w-3.5 h-3.5 text-muted-foreground" /> Rename
                                                                    </DropdownMenu.Item>
                                                                    <DropdownMenu.Item
                                                                        onSelect={() => setReassignTargetQuote(quote)}
                                                                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                                    >
                                                                        <UserCheck className="w-3.5 h-3.5 text-primary" /> Reassign
                                                                    </DropdownMenu.Item>
                                                                    <DropdownMenu.Item
                                                                        onSelect={() => setManageSharesTargetQuote(quote)}
                                                                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                                    >
                                                                        <Share2 className="w-3.5 h-3.5 text-primary" /> Manage Shared Access
                                                                    </DropdownMenu.Item>
                                                                </>
                                                            )}
                                                            {canDelete && (
                                                                <>
                                                                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                                                                    <DropdownMenu.Item
                                                                        onSelect={() => setDeleteTargetQuote(quote)}
                                                                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive cursor-pointer outline-none hover:bg-destructive/10 focus:bg-destructive/10"
                                                                    >
                                                                        <Trash2 className="w-3.5 h-3.5" /> Delete
                                                                    </DropdownMenu.Item>
                                                                </>
                                                            )}
                                                        </DropdownMenu.Content>
                                                    </DropdownMenu.Portal>
                                                </DropdownMenu.Root>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : (
                /* Expandable Card Grid View */
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {filteredQuotes.map((quote) => {
                        const displayDate = quote.updated_at || quote.created_at;
                        return (
                            <Expandable key={quote.id} expandDirection="vertical" expandBehavior="replace">
                                {() => (
                                    <div className="bg-card border border-border hover:border-primary/50 transition-colors group rounded-2xl w-full relative overflow-hidden flex flex-col shadow-xs">
                                        <ExpandableTrigger className="w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-t-2xl cursor-pointer p-4 pb-0">
                                            <div className="flex flex-col space-y-3 pb-4 w-full">
                                                <div className="flex justify-center items-center w-full p-5 rounded-xl bg-muted/60 border border-border/80">
                                                    <div className="w-[72px] sm:w-[88px] flex items-center justify-center transition-transform group-hover:scale-105 duration-300">
                                                        <img src="/images/pdf-svg.svg" alt="PDF Icon" className="w-full h-auto opacity-90" />
                                                    </div>
                                                </div>

                                                <div className="mt-1 text-left px-1 w-full flex flex-col gap-2.5">
                                                    <div className="flex justify-between items-start w-full gap-3">
                                                        <h3 className="text-lg font-bold text-foreground leading-snug">
                                                            {quote.quote_name || quote.customer_name || `Quote #${quote.id.slice(0, 8)}`}
                                                        </h3>
                                                        <span className="text-lg font-bold text-primary font-mono tracking-tight flex items-center shrink-0">
                                                            <DollarSign className="h-4 w-4 mr-0.5" />
                                                            {quote.total?.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '0.00'}
                                                        </span>
                                                    </div>

                                                    <div className="flex flex-wrap items-center text-xs text-muted-foreground gap-1.5 font-medium">
                                                        <span className="flex items-center gap-1 bg-muted px-2 py-1 rounded-md whitespace-nowrap">
                                                            <Calendar className="h-3 w-3" />
                                                            {displayDate ? new Date(displayDate).toLocaleDateString() : 'N/A'}
                                                        </span>
                                                        <span className="bg-primary/10 text-primary px-2 py-1 rounded-md font-mono font-bold whitespace-nowrap">
                                                            #{quote.id.substring(0, 8).toUpperCase()}
                                                        </span>
                                                        {quote.status === 'draft' && (
                                                            <span className="bg-amber-500/15 text-amber-700 dark:text-amber-300 px-2 py-1 rounded-md font-mono uppercase whitespace-nowrap">
                                                                Draft
                                                            </span>
                                                        )}
                                                        {quote.can_edit === false && (
                                                            <span className="bg-muted text-muted-foreground border border-border px-2 py-1 rounded-md whitespace-nowrap">
                                                                Read-only
                                                            </span>
                                                        )}
                                                        {quote.assigned_to_name && (
                                                            <span className="flex items-center gap-1 bg-muted px-2 py-1 rounded-md whitespace-nowrap max-w-[160px] truncate" title={`Assigned to ${quote.assigned_to_name}`}>
                                                                <User className="h-3 w-3 shrink-0" />
                                                                <span className="truncate">{quote.assigned_to_name}</span>
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </ExpandableTrigger>

                                        <ExpandableContent preset="fade">
                                            <div className="border-t border-border pt-4 mt-1 space-y-4 px-5 pb-5">
                                                {(quote.email || quote.phone || quote.address || quote.city || quote.province || quote.postal_code) && (
                                                    <div className="grid grid-cols-1 gap-2 text-xs bg-muted/40 p-2.5 rounded-xl border border-border/60">
                                                        {quote.email && (
                                                            <div className="flex items-start gap-2.5 text-foreground/85">
                                                                <Mail className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                                                                <span className="break-all">{quote.email}</span>
                                                            </div>
                                                        )}
                                                        {quote.phone && (
                                                            <div className="flex items-center gap-2.5 text-foreground/85">
                                                                <Phone className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                                                <span>{quote.phone}</span>
                                                            </div>
                                                        )}
                                                        {(quote.address || quote.city || quote.province || quote.postal_code) && (
                                                            <div className="flex items-start gap-2.5 text-foreground/85">
                                                                <MapPin className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                                                                <span>
                                                                    {[quote.address, quote.city, quote.province, quote.postal_code]
                                                                        .filter(Boolean)
                                                                        .join(', ')}
                                                                </span>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}

                                                {quote.notes && (
                                                    <div className="bg-primary/5 border border-primary/20 rounded-xl p-3">
                                                        <h4 className="flex items-center gap-1.5 text-[11px] font-bold text-primary uppercase tracking-wider mb-1">
                                                            <MapPinned className="w-3.5 h-3.5" /> Project Notes
                                                        </h4>
                                                        <p className="text-xs text-foreground/85 leading-relaxed whitespace-pre-wrap break-words">{quote.notes}</p>
                                                    </div>
                                                )}

                                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                                    <Button
                                                        size="sm"
                                                        className="px-4 font-semibold whitespace-nowrap"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleOpenInCalculator(quote);
                                                        }}
                                                    >
                                                        <CalcIcon className="w-4 h-4 mr-1.5" /> Open
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        className="px-4 font-semibold whitespace-nowrap"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleViewPdf(quote);
                                                        }}
                                                    >
                                                        <Eye className="w-4 h-4 mr-1.5" /> PDF
                                                    </Button>
                                                    {quote.can_edit !== false && (
                                                        <>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setEditingQuote(quote);
                                                                }}
                                                                title="Rename"
                                                                aria-label="Rename quote"
                                                            >
                                                                <Edit3 className="w-3.5 h-3.5" />
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setReassignTargetQuote(quote);
                                                                }}
                                                                title="Reassign quote"
                                                                aria-label="Reassign quote"
                                                            >
                                                                <UserCheck className="w-3.5 h-3.5" />
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setManageSharesTargetQuote(quote);
                                                                }}
                                                                title="Manage shared access"
                                                                aria-label="Manage shared access"
                                                            >
                                                                <Share2 className="w-3.5 h-3.5" />
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                disabled={duplicatingId === quote.id}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    void handleDuplicate(quote);
                                                                }}
                                                                title="Duplicate quote"
                                                                aria-label="Duplicate quote"
                                                            >
                                                                {duplicatingId === quote.id ? (
                                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                                ) : (
                                                                    <Copy className="w-3.5 h-3.5" />
                                                                )}
                                                            </Button>
                                                        </>
                                                    )}
                                                    {quote.can_delete !== false && (
                                                        <DeleteQuoteDrawer quote={quote} onDelete={handleDelete} isDeleting={isDeleting === quote.id} />
                                                    )}
                                                </div>
                                            </div>
                                        </ExpandableContent>
                                    </div>
                                )}
                            </Expandable>
                        );
                    })}
                </div>
            )}

            {totalPages > 1 && (
                <div className="flex justify-center items-center gap-4 mt-6 bg-card p-3 rounded-2xl w-fit mx-auto border border-border shadow-xs">
                    <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1}>
                        Previous
                    </Button>
                    <span className="text-muted-foreground font-medium text-sm">
                        Page <strong className="text-foreground">{currentPage}</strong> of <strong className="text-foreground">{totalPages}</strong>
                    </span>
                    <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}>
                        Next
                    </Button>
                </div>
            )}

            {/* Touch / Keyboard Quick Preview Dialog */}
            <Dialog open={!!previewTargetQuote} onOpenChange={(open) => !open && setPreviewTargetQuote(null)}>
                <DialogContent className="bg-card border-border text-foreground sm:max-w-lg max-h-[85vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Quote Preview</DialogTitle>
                        <DialogDescription>
                            Summary of customer contact details, series, option count, and notes.
                        </DialogDescription>
                    </DialogHeader>
                    {previewTargetQuote && <QuotePreviewSummary quote={previewTargetQuote} />}
                    {previewTargetQuote && (
                        <DialogFooter className="gap-2 sm:gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => handleViewPdf(previewTargetQuote)}
                                className="gap-1.5"
                            >
                                <ExternalLink className="h-3.5 w-3.5" /> View PDF
                            </Button>
                            <Button
                                type="button"
                                onClick={() => {
                                    const q = previewTargetQuote;
                                    setPreviewTargetQuote(null);
                                    handleOpenInCalculator(q);
                                }}
                                className="gap-1.5"
                            >
                                <CalcIcon className="h-3.5 w-3.5" /> Open in Calculator
                            </Button>
                        </DialogFooter>
                    )}
                </DialogContent>
            </Dialog>

            <QuoteNameEditSheet
                quote={editingQuote}
                open={!!editingQuote}
                onOpenChange={(open) => !open && setEditingQuote(null)}
                onSuccess={fetchQuotes}
            />
            <ReassignQuoteModal
                open={!!reassignTargetQuote}
                onOpenChange={(open) => !open && setReassignTargetQuote(null)}
                quoteId={reassignTargetQuote?.id ?? null}
                quoteName={reassignTargetQuote?.quote_name}
                onReassigned={() => void fetchQuotes()}
            />
            <ManageQuoteSharesDialog
                open={!!manageSharesTargetQuote}
                onOpenChange={(open) => !open && setManageSharesTargetQuote(null)}
                quoteId={manageSharesTargetQuote?.id ?? null}
                quoteName={manageSharesTargetQuote?.quote_name}
            />
            <DeleteQuoteDrawer
                key={deleteTargetQuote?.id ?? 'none'}
                quote={deleteTargetQuote}
                open={!!deleteTargetQuote}
                onOpenChange={(open) => !open && setDeleteTargetQuote(null)}
                hideTrigger
                onDelete={handleDelete}
                isDeleting={Boolean(deleteTargetQuote && isDeleting === deleteTargetQuote.id)}
            />
        </div>
    );
}
