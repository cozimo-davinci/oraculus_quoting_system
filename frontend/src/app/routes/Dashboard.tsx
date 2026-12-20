import { useEffect, useState, useCallback, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { DropdownMenu, Popover } from 'radix-ui';
import { useDebounce } from 'use-debounce';
import { Empty, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
    SlidersHorizontal,
    Search,
    X,
    Copy,
    MoreVertical,
    UserCheck,
    Trash2,
    User,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Expandable, ExpandableContent, ExpandableTrigger } from '@/components/ui/expandable';
import API from '@/services/api';
import { hasRoleAtLeast } from '@sliding-doors/shared';
import { useAuth } from '@/context/AuthContext';
import { DeleteQuoteDrawer } from '@/components/util-component/delete-quote-drawer';
import { QuoteNameEditSheet } from '@/components/util-component/quote-name-edit-sheet';
import { NewQuoteScreen } from '@/components/calculator/NewQuoteScreen';
import { ReassignQuoteModal, formatUserLabel } from '@/components/calculator/ReassignQuoteModal';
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
    status?: 'draft' | 'saved' | string | null;
    config: Record<string, unknown>;
    price_breakdown: Record<string, unknown> | null;
    total: number | null;
    quote_name: string | null;
    pdf_url: string | null;
    created_at: string | null;
    customer_name: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    postal_code: string | null;
    notes: string | null;
};

type ViewMode = 'grid' | 'list';
type StatusFilter = 'all' | 'saved' | 'draft';
type SeriesFilter = 'all' | 'Capri' | 'Amalfi';

const VIEW_STORAGE_KEY = 'sliding_doors_dashboard_view';

export default function Dashboard() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [isDeleting, setIsDeleting] = useState<string | null>(null);
    const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
    const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
    const [deleteTargetQuote, setDeleteTargetQuote] = useState<Quote | null>(null);
    const [reassignTargetQuote, setReassignTargetQuote] = useState<Quote | null>(null);

    const [viewMode, setViewMode] = useState<ViewMode>(() => {
        try {
            return localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid';
        } catch {
            return 'grid';
        }
    });

    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch] = useDebounce(searchTerm, 300);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
    const [seriesFilter, setSeriesFilter] = useState<SeriesFilter>('all');
    const [dateFilter, setDateFilter] = useState('');
    const [ownerFilter, setOwnerFilter] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 20;
    const deleteTimerRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (deleteTimerRef.current !== null) window.clearTimeout(deleteTimerRef.current);
        };
    }, []);

    const handleSetViewMode = (next: ViewMode) => {
        setViewMode(next);
        try {
            localStorage.setItem(VIEW_STORAGE_KEY, next);
        } catch {
            // ignore storage errors
        }
    };

    const activeFilterCount =
        (statusFilter !== 'all' ? 1 : 0) +
        (seriesFilter !== 'all' ? 1 : 0) +
        (dateFilter ? 1 : 0) +
        (ownerFilter ? 1 : 0);

    const resetAllFilters = () => {
        setStatusFilter('all');
        setSeriesFilter('all');
        setDateFilter('');
        setOwnerFilter('');
        setSearchTerm('');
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
            status: statusFilter,
            series: seriesFilter,
            date: dateFilter,
            owner: ownerFilter,
            search: debouncedSearch.trim(),
        },
    ] as const;

    const quotesQuery = useQuery({
        queryKey: quotesQueryKey,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
        queryFn: async ({ signal }) => {
            const response = await API.get('/quotes', {
                signal,
                params: {
                    page: currentPage,
                    limit: itemsPerPage,
                    status: statusFilter,
                    series: seriesFilter !== 'all' ? seriesFilter : undefined,
                    date: dateFilter || undefined,
                    userId: ownerFilter || undefined,
                    search: debouncedSearch.trim() || undefined,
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

    const handleViewPdf = (quote: Quote) => {
        window.open(`/quote/preview/${quote.id}`, '_blank');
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
            if (deleteTimerRef.current !== null) window.clearTimeout(deleteTimerRef.current);
            deleteTimerRef.current = window.setTimeout(() => {
                queryClient.setQueryData<{ quotes: Quote[]; total: number }>(quotesQueryKey, (old) =>
                    old
                        ? {
                              quotes: old.quotes.filter((q) => q.id !== quote.id),
                              total: Math.max(0, old.total - 1),
                          }
                        : old
                );
                void queryClient.invalidateQueries({ queryKey: ['quotes', 'list'] });
                setIsDeleting(null);
            }, 600);
        } catch (e: unknown) {
            const axiosErr = e as { response?: { status?: number; data?: { error?: string } } };
            console.error('Error deleting quote:', e);
            if (axiosErr?.response?.status === 423) {
                toast.error(axiosErr.response.data?.error || 'Quote is currently being edited by another user.');
            } else {
                toast.error('Failed to delete quote.');
            }
            setIsDeleting(null);
        }
    };

    if (isLoading && quotes.length === 0) {
        return (
            <div className="flex h-[60vh] items-center justify-center space-x-2">
                <Loader2 className="w-7 h-7 animate-spin text-primary" />
                <span className="text-muted-foreground font-medium">Loading your quotes...</span>
            </div>
        );
    }

    if (!isLoading && quotes.length === 0 && activeFilterCount === 0 && !searchTerm.trim()) {
        return (
            <div className="h-[78vh] flex items-center justify-center">
                <Empty className="bg-card border border-dashed border-border rounded-2xl p-10 shadow-xs">
                    <EmptyMedia className="text-primary opacity-70">
                        <FileText className="size-12" />
                    </EmptyMedia>
                    <EmptyTitle className="text-foreground mt-4">No quotes yet</EmptyTitle>
                    <EmptyDescription className="text-muted-foreground max-w-sm mx-auto mb-6">
                        Start a new quote to configure Capri or Amalfi doors and export customer-ready PDFs.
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
        );
    }

    return (
        <div className="space-y-5">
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

                    <Button onClick={fetchQuotes} variant="outline" size="icon" disabled={isLoading} title="Refresh">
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

            {/* Search + Animated Filter Disclosure Popover */}
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[240px]">
                    <Search className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                        value={searchTerm}
                        onChange={(e) => {
                            setSearchTerm(e.target.value);
                            setCurrentPage(1);
                        }}
                        placeholder="Search by quote name, customer, email, or #ID..."
                        className="pl-10 pr-9 h-10 bg-card border-border text-foreground rounded-xl"
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            onClick={() => setSearchTerm('')}
                            className="absolute right-3 top-3 text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    )}
                </div>

                {/* VioraUI Filter-Disclosure Pattern built on Radix Popover */}
                <Popover.Root>
                    <Popover.Trigger asChild>
                        <Button variant="outline" className="h-10 rounded-xl gap-2">
                            <SlidersHorizontal className="w-4 h-4 text-primary" />
                            <span>Filters</span>
                            {activeFilterCount > 0 && (
                                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-[11px] font-bold">
                                    {activeFilterCount}
                                </span>
                            )}
                        </Button>
                    </Popover.Trigger>
                    <Popover.Portal>
                        <Popover.Content
                            align="end"
                            sideOffset={8}
                            className="z-50 w-[calc(100vw-2rem)] sm:w-80 rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl space-y-4 animate-in fade-in-0 zoom-in-95"
                        >
                            <div className="flex items-center justify-between">
                                <span className="text-sm font-bold text-foreground">Filter Quotes</span>
                                {activeFilterCount > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setStatusFilter('all');
                                            setSeriesFilter('all');
                                            setDateFilter('');
                                            setOwnerFilter('');
                                            setCurrentPage(1);
                                        }}
                                        className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                                    >
                                        Reset all
                                    </button>
                                )}
                            </div>

                            <div className="space-y-1.5">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Status</span>
                                <div className="grid grid-cols-3 gap-1.5">
                                    {(['all', 'saved', 'draft'] as const).map((st) => (
                                        <button
                                            key={st}
                                            type="button"
                                            onClick={() => {
                                                setStatusFilter(st);
                                                setCurrentPage(1);
                                            }}
                                            className={`py-1.5 rounded-lg text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                                                statusFilter === st
                                                    ? 'bg-primary text-primary-foreground border-primary'
                                                    : 'bg-background text-muted-foreground border-border hover:text-foreground'
                                            }`}
                                        >
                                            {st}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Series</span>
                                <div className="grid grid-cols-3 gap-1.5">
                                    {(['all', 'Capri', 'Amalfi'] as const).map((sr) => (
                                        <button
                                            key={sr}
                                            type="button"
                                            onClick={() => {
                                                setSeriesFilter(sr);
                                                setCurrentPage(1);
                                            }}
                                            className={`py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                                seriesFilter === sr
                                                    ? 'bg-primary text-primary-foreground border-primary'
                                                    : 'bg-background text-muted-foreground border-border hover:text-foreground'
                                            }`}
                                        >
                                            {sr === 'all' ? 'All' : sr}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Owner / Assigned</span>
                                <select
                                    aria-label="Filter by quote owner"
                                    value={ownerFilter}
                                    onChange={(e) => {
                                        setOwnerFilter(e.target.value);
                                        setCurrentPage(1);
                                    }}
                                    className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground"
                                >
                                    <option value="">All users</option>
                                    {owners.map((o) => (
                                        <option key={o.id} value={o.id}>
                                            {formatUserLabel(o)}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="space-y-1.5">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Created Date</span>
                                <Input
                                    type="date"
                                    value={dateFilter}
                                    onChange={(e) => {
                                        setDateFilter(e.target.value);
                                        setCurrentPage(1);
                                    }}
                                    className="h-9 bg-background border-input text-sm"
                                />
                            </div>
                        </Popover.Content>
                    </Popover.Portal>
                </Popover.Root>

                {(activeFilterCount > 0 || searchTerm.trim()) && (
                    <Button variant="ghost" size="sm" onClick={resetAllFilters} className="h-10 px-3 text-xs font-semibold">
                        <X className="w-3.5 h-3.5 mr-1" /> Reset
                    </Button>
                )}
            </div>

            {filteredQuotes.length === 0 ? (
                <div className="rounded-2xl border border-border bg-card p-12 text-center text-muted-foreground">
                    No quotes match your current filters.
                </div>
            ) : viewMode === 'list' ? (
                /* Compact List View */
                <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-muted/60 border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                                <tr>
                                    <th className="text-left py-3 px-4 font-semibold">Quote / Customer</th>
                                    <th className="text-left py-3 px-3 font-semibold hidden md:table-cell">Assigned</th>
                                    <th className="text-left py-3 px-3 font-semibold">Series</th>
                                    <th className="text-left py-3 px-3 font-semibold">Status</th>
                                    <th className="text-left py-3 px-3 font-semibold hidden sm:table-cell">Date</th>
                                    <th className="text-right py-3 px-4 font-semibold">Total</th>
                                    <th className="text-right py-3 px-4 font-semibold">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                                {filteredQuotes.map((quote) => {
                                    const canEdit = quote.can_edit !== false;
                                    const canDelete = quote.can_delete !== false;
                                    const assignedLabel = quote.assigned_to_name?.trim() || (quote.assigned_to ? `#${quote.assigned_to.slice(0, 6)}` : '—');
                                    const showCreatorDiff = quote.created_by && quote.assigned_to && quote.created_by !== quote.assigned_to;
                                    return (
                                    <tr key={quote.id} className="hover:bg-muted/40 transition-colors">
                                        <td className="py-3 px-4">
                                            <div className="flex items-center gap-1.5">
                                                <span className="font-semibold text-foreground">
                                                    {quote.quote_name || quote.customer_name || `Quote #${quote.id.slice(0, 8)}`}
                                                </span>
                                                {!canEdit && (
                                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                                                        Read-only
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-xs text-muted-foreground flex items-center gap-2">
                                                <span className="font-mono">#{quote.id.slice(0, 8).toUpperCase()}</span>
                                                {quote.customer_name && <span>&bull; {quote.customer_name}</span>}
                                            </div>
                                        </td>
                                        <td className="py-3 px-3 hidden md:table-cell">
                                            <div className="text-xs font-medium text-foreground truncate max-w-[160px]" title={assignedLabel}>
                                                {assignedLabel}
                                            </div>
                                            {showCreatorDiff && (
                                                <div className="text-[10px] text-muted-foreground truncate max-w-[160px]">
                                                    by {quote.created_by_name?.trim() || `#${quote.created_by?.slice(0, 6)}`}
                                                </div>
                                            )}
                                        </td>
                                        <td className="py-3 px-3">
                                            <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-muted text-foreground">
                                                {quote.series || 'Capri'}
                                            </span>
                                        </td>
                                        <td className="py-3 px-3">
                                            <span
                                                className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                                    quote.status === 'draft'
                                                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                }`}
                                            >
                                                {quote.status || 'saved'}
                                            </span>
                                        </td>
                                        <td className="py-3 px-3 text-xs text-muted-foreground whitespace-nowrap hidden sm:table-cell">
                                            {quote.created_at ? new Date(quote.created_at).toLocaleDateString() : 'N/A'}
                                        </td>
                                        <td className="py-3 px-4 text-right font-mono font-bold text-primary whitespace-nowrap">
                                            ${quote.total?.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '0.00'}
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
                                                            onSelect={() => handleViewPdf(quote)}
                                                            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent"
                                                        >
                                                            <Eye className="w-3.5 h-3.5 text-muted-foreground" /> View PDF
                                                        </DropdownMenu.Item>
                                                        <DropdownMenu.Item
                                                            disabled={duplicatingId === quote.id}
                                                            onSelect={() => void handleDuplicate(quote)}
                                                            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer outline-none hover:bg-accent focus:bg-accent data-[disabled]:opacity-40"
                                                        >
                                                            <Copy className="w-3.5 h-3.5 text-muted-foreground" /> Duplicate
                                                        </DropdownMenu.Item>
                                                        {canEdit && (
                                                            <>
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
                    {filteredQuotes.map((quote) => (
                        <Expandable key={quote.id} expandDirection="vertical" expandBehavior="replace">
                            {() => (
                                <div className="bg-card border border-border hover:border-primary/50 transition-colors group rounded-2xl w-full relative overflow-hidden flex flex-col shadow-xs">
                                    <ExpandableTrigger className="w-full text-left outline-none focus-visible:ring-0 cursor-pointer p-4 pb-0">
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
                                                        {quote.created_at ? new Date(quote.created_at).toLocaleDateString() : 'N/A'}
                                                    </span>
                                                    <span className="bg-muted px-2 py-1 rounded-md font-mono uppercase whitespace-nowrap">
                                                        {quote.series || 'Capri'}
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
                                            {(quote.email || quote.phone || quote.address || quote.postal_code) && (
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
                                                    {(quote.address || quote.postal_code) && (
                                                        <div className="flex items-start gap-2.5 text-foreground/85">
                                                            <MapPin className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                                                            <span>
                                                                {quote.address}
                                                                {quote.postal_code ? ` ${quote.postal_code}` : ''}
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
                                                        >
                                                            <UserCheck className="w-3.5 h-3.5" />
                                                        </Button>
                                                    </>
                                                )}
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={duplicatingId === quote.id}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        void handleDuplicate(quote);
                                                    }}
                                                    title="Duplicate quote"
                                                >
                                                    {duplicatingId === quote.id ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : (
                                                        <Copy className="w-3.5 h-3.5" />
                                                    )}
                                                </Button>
                                                {quote.can_delete !== false && (
                                                    <DeleteQuoteDrawer quote={quote} onDelete={handleDelete} isDeleting={isDeleting === quote.id} />
                                                )}
                                            </div>
                                        </div>
                                    </ExpandableContent>
                                </div>
                            )}
                        </Expandable>
                    ))}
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
            <DeleteQuoteDrawer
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
