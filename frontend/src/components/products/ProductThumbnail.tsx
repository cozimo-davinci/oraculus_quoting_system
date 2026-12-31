import { useMemo } from 'react';
import {
  createDefaultQuoteConfig,
  getProductTypeLabel,
  renderDoorSvg,
  type QuoteConfig,
  type QuoteProductPreviewItem,
} from '@sliding-doors/shared';
import { Layers } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ProductThumbnailProps {
  item: QuoteProductPreviewItem;
  /** Unique prefix for SVG <defs> IDs to prevent collisions across multiple cards */
  idPrefix: string;
  /** Max rendered height of the visual in px */
  maxHeight?: number;
  className?: string;
}

function isSafeImageSrc(url: string | null | undefined): url is string {
  if (!url) return false;
  return /^(\/|https?:\/\/)/i.test(url.trim());
}

/**
 * Extensible product visual thumbnail renderer.
 * - `'sliding_door'` renders the exact configured architectural SVG elevation (panels, colors, grills, sidelites, transom).
 * - Future product types can register their own SVG renderer here or supply a photo `imageUrl`.
 */
export function ProductThumbnail({
  item,
  idPrefix,
  maxHeight = 68,
  className,
}: ProductThumbnailProps) {
  const doorSvgMarkup = useMemo(() => {
    if (item.productType !== 'sliding_door') return null;
    const baseSeries = item.series === 'Amalfi' ? 'Amalfi' : 'Capri';
    const baseConfig = createDefaultQuoteConfig(baseSeries);
    const mergedConfig: QuoteConfig = item.visualSpec
      ? { ...baseConfig, ...item.visualSpec }
      : baseConfig;

    return renderDoorSvg(mergedConfig, {
      idPrefix: idPrefix.replace(/[^A-Za-z0-9_-]/g, ''),
      showDimensions: false,
      includeShadow: false,
      maxHeight,
    });
  }, [item.productType, item.series, item.visualSpec, idPrefix, maxHeight]);

  const productLabel = getProductTypeLabel(item.productType);

  if (isSafeImageSrc(item.imageUrl)) {
    return (
      <div
        className={cn(
          'flex items-center justify-center rounded-lg bg-[#eef2f5] dark:bg-slate-200/95 border border-black/10 p-1.5 overflow-hidden',
          className
        )}
      >
        <img
          src={item.imageUrl}
          alt={`${item.series} ${productLabel}`}
          loading="lazy"
          style={{ maxHeight }}
          className="h-full w-auto max-w-full object-contain"
        />
      </div>
    );
  }

  if (doorSvgMarkup) {
    return (
      <div
        className={cn(
          'flex items-center justify-center rounded-lg bg-[#eef2f5] dark:bg-slate-200/95 border border-black/10 p-1.5 overflow-hidden [&>svg]:w-auto [&>svg]:max-w-full [&>svg]:h-auto',
          className
        )}
        dangerouslySetInnerHTML={{ __html: doorSvgMarkup }}
      />
    );
  }

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-1 rounded-lg bg-muted/60 border border-border p-2 text-muted-foreground',
        className
      )}
    >
      <Layers className="h-5 w-5 text-primary/70" />
      <span className="text-[10px] font-medium truncate max-w-full">{productLabel}</span>
    </div>
  );
}
