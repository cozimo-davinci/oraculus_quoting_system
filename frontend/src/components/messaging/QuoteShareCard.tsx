import { useNavigate } from 'react-router-dom';
import { ExternalLink, FileText, Lock, Shield, ShieldAlert } from 'lucide-react';
import type { ChatQuoteCardDTO } from '@sliding-doors/shared';
import { ProductThumbnail } from '@/components/products/ProductThumbnail';
import { Button } from '@/components/ui/button';

interface QuoteShareCardProps {
  card: ChatQuoteCardDTO;
  onManageAccess?: (quoteId: string, quoteName: string | null) => void;
}

export function QuoteShareCard({ card, onManageAccess }: QuoteShareCardProps) {
  const navigate = useNavigate();

  if (!card.accessible) {
    return (
      <div className="mt-1.5 rounded-xl border border-border bg-card/90 p-3 text-card-foreground shadow-xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          {card.revoked ? (
            <ShieldAlert className="h-4 w-4 text-destructive shrink-0" />
          ) : (
            <Lock className="h-4 w-4 text-muted-foreground shrink-0" />
          )}
          <span>
            {card.revoked
              ? 'Quote · Read-only access revoked'
              : `Quote${card.shortId ? ` #${card.shortId.toUpperCase()}` : ''} · Access restricted`}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {card.revoked
            ? 'The quote owner or an Admin revoked read-only access to this quote.'
            : 'Ask the quote owner or an Admin to grant read-only access or attach a PDF copy.'}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-1.5 rounded-xl border border-border bg-card p-3 text-card-foreground shadow-xs space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-bold text-foreground truncate max-w-[180px] sm:max-w-[220px]">
              {card.quoteName || 'Untitled Quote'}
            </span>
            {card.shortId && (
              <span className="text-[10px] font-mono text-muted-foreground">
                #{card.shortId.toUpperCase()}
              </span>
            )}
          </div>
          <div className="text-[11px] text-muted-foreground truncate">
            {card.customerName || 'No customer name'} · {card.optionCount}{' '}
            {card.optionCount === 1 ? 'option' : 'options'}
          </div>
        </div>
        {card.total !== null && (
          <span className="shrink-0 text-xs font-bold font-mono text-primary tabular-nums">
            ${card.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        )}
      </div>

      {/* Series badges + Read-only indicator */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {card.seriesList.map((s) => (
          <span
            key={s}
            className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-foreground"
          >
            {s}
          </span>
        ))}
        {!card.canEdit && (
          <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
            Read-only{card.grantedByName ? ` via ${card.grantedByName}` : ''}
          </span>
        )}
      </div>

      {/* Compact product thumbnails */}
      {card.productPreviews.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {card.productPreviews.map((item) => (
            <div
              key={item.optionId}
              className="flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 px-2 py-1 shrink-0"
            >
              <ProductThumbnail
                item={item}
                idPrefix={`chat-${card.quoteId.slice(0, 8)}-${item.optionId}`}
                maxHeight={36}
              />
              <div className="text-[10px] leading-tight">
                <div className="font-semibold text-foreground">{item.series}</div>
                <div className="text-muted-foreground">{item.dimensionsLabel || item.panelsLabel}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2 pt-0.5">
        <Button
          type="button"
          size="sm"
          variant="default"
          onClick={() => navigate(`/calculator?quoteId=${encodeURIComponent(card.quoteId)}`)}
          className="h-7 px-2.5 text-[11px] flex-1"
        >
          <ExternalLink className="h-3 w-3 mr-1" />
          {card.canEdit ? 'Open Quote' : 'View Read-Only'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => navigate(`/quote/preview/${encodeURIComponent(card.quoteId)}`)}
          className="h-7 px-2.5 text-[11px]"
        >
          <FileText className="h-3 w-3 mr-1" />
          PDF
        </Button>
        {card.canEdit && onManageAccess && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            title="Manage shared read-only access"
            aria-label="Manage shared read-only access"
            onClick={() => onManageAccess(card.quoteId, card.quoteName)}
            className="h-7 px-2 text-[11px]"
          >
            <Shield className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );
}
