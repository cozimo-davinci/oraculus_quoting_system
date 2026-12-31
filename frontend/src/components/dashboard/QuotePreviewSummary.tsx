import {
  Calendar,
  FileText,
  Layers,
  Mail,
  MapPin,
  MapPinned,
  Phone,
  User,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export interface QuoteSummaryData {
  id: string;
  quote_name: string | null;
  customer_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city?: string | null;
  province?: string | null;
  postal_code: string | null;
  notes: string | null;
  series: string | null;
  status?: string | null;
  total: number | null;
  option_count?: number | null;
  created_at: string | null;
  updated_at?: string | null;
  assigned_to_name?: string | null;
  created_by_name?: string | null;
}

interface QuotePreviewSummaryProps {
  quote: QuoteSummaryData;
}

/**
 * Renders a rich, zero-fetch preview summary strictly from GET /api/quotes summary fields.
 * Shared between desktop Radix HoverCard and touch Quick Preview Dialog.
 */
export function QuotePreviewSummary({ quote }: QuotePreviewSummaryProps) {
  const locationParts = [quote.address, quote.city, quote.province, quote.postal_code].filter(Boolean);
  const optionCount = typeof quote.option_count === 'number' ? quote.option_count : null;
  const updatedLabel = (quote.updated_at || quote.created_at)
    ? new Date((quote.updated_at || quote.created_at) as string).toLocaleDateString()
    : null;
  const createdLabel = quote.created_at ? new Date(quote.created_at).toLocaleDateString() : null;
  const showCreatedSeparately = Boolean(createdLabel && updatedLabel && createdLabel !== updatedLabel);

  return (
    <div className="space-y-3 text-left">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h4 className="text-sm font-bold text-foreground leading-snug break-words">
              {quote.quote_name || quote.customer_name || `Quote #${quote.id.slice(0, 8)}`}
            </h4>
            {quote.status === 'draft' && (
              <Badge
                variant="outline"
                className="text-[10px] px-1.5 py-0 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              >
                Draft
              </Badge>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground font-mono">
            <span>#{quote.id.slice(0, 8).toUpperCase()}</span>
            {quote.customer_name && (
              <span className="font-sans truncate">· {quote.customer_name}</span>
            )}
          </div>
        </div>
        <div className="text-sm font-bold font-mono text-primary shrink-0 tabular-nums">
          ${quote.total?.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '0.00'}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        {quote.series && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-mono uppercase text-foreground">
            <Layers className="h-3 w-3 text-primary" />
            {quote.series}
          </span>
        )}
        {optionCount !== null && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5">
            <FileText className="h-3 w-3" />
            {optionCount} {optionCount === 1 ? 'option' : 'options'}
          </span>
        )}
        {quote.assigned_to_name && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 truncate max-w-[160px]">
            <User className="h-3 w-3 shrink-0" />
            <span className="truncate">{quote.assigned_to_name}</span>
          </span>
        )}
        {updatedLabel && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5">
            <Calendar className="h-3 w-3" />
            Updated {updatedLabel}
          </span>
        )}
        {showCreatedSeparately && (
          <span className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-2 py-0.5">
            Created {createdLabel}
          </span>
        )}
      </div>

      {(quote.email || quote.phone || locationParts.length > 0) && (
        <div className="space-y-1.5 rounded-xl border border-border/70 bg-muted/40 p-2.5 text-xs">
          {quote.email && (
            <div className="flex items-start gap-2 text-foreground/85">
              <Mail className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
              <span className="break-all">{quote.email}</span>
            </div>
          )}
          {quote.phone && (
            <div className="flex items-center gap-2 text-foreground/85">
              <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <span>{quote.phone}</span>
            </div>
          )}
          {locationParts.length > 0 && (
            <div className="flex items-start gap-2 text-foreground/85">
              <MapPin className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
              <span>{locationParts.join(', ')}</span>
            </div>
          )}
        </div>
      )}

      {quote.notes && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-2.5">
          <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-primary">
            <MapPinned className="h-3 w-3" /> Project Notes
          </div>
          <p className="text-xs text-foreground/85 leading-relaxed line-clamp-4 whitespace-pre-wrap break-words">
            {quote.notes}
          </p>
        </div>
      )}
    </div>
  );
}
