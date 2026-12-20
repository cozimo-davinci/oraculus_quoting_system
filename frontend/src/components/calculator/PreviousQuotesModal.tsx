import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FolderOpen, Trash2, Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import API from '../../services/api';

interface QuoteSummaryRow {
    id: string;
    quote_name: string | null;
    customer_name: string | null;
    series: string | null;
    status: 'draft' | 'saved';
    total: number | null;
    updated_at: string | null;
}

interface PreviousQuotesModalProps {
    open: boolean;
    setOpen: (open: boolean) => void;
    currentQuoteId: string | null;
}

export default function PreviousQuotesModal({
    open,
    setOpen,
    currentQuoteId,
}: PreviousQuotesModalProps) {
    const navigate = useNavigate();
    const [quotes, setQuotes] = useState<QuoteSummaryRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const fetchQuotes = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await API.get('/quotes?status=all&limit=30');
            setQuotes(Array.isArray(data?.quotes) ? data.quotes : []);
        } catch {
            toast.error('Failed to load previous quotes');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (open) {
            fetchQuotes();
        }
    }, [open, fetchQuotes]);

    const handleLoad = (quoteId: string) => {
        setOpen(false);
        navigate(`/calculator?quoteId=${quoteId}`);
    };

    const handleDelete = async (quoteId: string) => {
        setDeletingId(quoteId);
        try {
            await API.delete(`/quotes/${quoteId}`);
            setQuotes((prev) => prev.filter((q) => q.id !== quoteId));
            toast.success('Quote deleted');
        } catch {
            toast.error('Failed to delete quote');
        } finally {
            setDeletingId(null);
        }
    };

    const shortId = (id: string) => id.slice(0, 8).toUpperCase();

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="bg-card border-border text-foreground w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] sm:max-w-lg max-h-[82dvh] rounded-2xl flex flex-col">
                <DialogHeader className="pr-10 text-left">
                    <DialogTitle className="text-foreground text-xl font-bold flex items-center gap-2">
                        <FolderOpen className="w-5 h-5 text-primary" />
                        Previous Quotes
                    </DialogTitle>
                </DialogHeader>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y space-y-3 mt-4 pr-1 custom-scrollbar">
                    {loading ? (
                        <div className="flex items-center justify-center py-12">
                            <Loader2 className="w-6 h-6 animate-spin text-primary" />
                            <span className="ml-2 text-muted-foreground">Loading quotes...</span>
                        </div>
                    ) : quotes.length === 0 ? (
                        <div className="text-center py-12 text-muted-foreground">
                            <FolderOpen className="w-10 h-10 mx-auto mb-3 opacity-40" />
                            <p className="text-sm">No quotes found</p>
                        </div>
                    ) : (
                        quotes.map((q) => {
                            const isCurrent = q.id === currentQuoteId;
                            return (
                                <div
                                    key={q.id}
                                    className={`rounded-xl border p-4 transition-all duration-200 ${
                                        isCurrent
                                            ? 'border-primary/40 bg-primary/10'
                                            : 'border-border bg-background hover:bg-accent/50'
                                    }`}
                                >
                                    <div className="flex items-center justify-between mb-1.5">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="text-xs font-mono text-muted-foreground bg-muted px-2 py-0.5 rounded shrink-0">
                                                #{shortId(q.id)}
                                            </span>
                                            <span className="text-sm font-semibold text-foreground truncate">
                                                {q.quote_name || q.customer_name || 'Untitled Quote'}
                                            </span>
                                            {isCurrent && (
                                                <span className="text-[10px] font-bold text-primary bg-primary/15 px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0">
                                                    Current
                                                </span>
                                            )}
                                        </div>
                                        <span
                                            className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                                q.status === 'draft'
                                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                            }`}
                                        >
                                            {q.status}
                                        </span>
                                    </div>

                                    <div className="flex items-center justify-between text-xs text-muted-foreground mb-3">
                                        <span>
                                            {q.series || 'Capri'}
                                            {q.customer_name ? ` • ${q.customer_name}` : ''}
                                        </span>
                                        {typeof q.total === 'number' && (
                                            <span className="font-semibold text-primary">
                                                ${q.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {!isCurrent && (
                                            <Button size="sm" onClick={() => handleLoad(q.id)} className="text-xs h-7 px-3">
                                                <Download className="w-3 h-3 mr-1" />
                                                Open
                                            </Button>
                                        )}
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => handleDelete(q.id)}
                                            disabled={deletingId === q.id}
                                            className="text-destructive hover:text-destructive hover:bg-destructive/10 text-xs h-7 px-3"
                                        >
                                            {deletingId === q.id ? (
                                                <Loader2 className="w-3 h-3 animate-spin mr-1" />
                                            ) : (
                                                <Trash2 className="w-3 h-3 mr-1" />
                                            )}
                                            Delete
                                        </Button>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
