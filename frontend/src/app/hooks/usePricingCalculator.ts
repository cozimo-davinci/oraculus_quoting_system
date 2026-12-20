import { useMemo } from 'react';
import { calculateDoorPrice, type PriceBreakdown } from '@sliding-doors/shared';
import { useQuoteStore } from '../store/quoteStore';
import { useActiveCatalog } from './useActiveCatalog';

export function usePricingCalculator(): PriceBreakdown {
  const config = useQuoteStore();
  const { catalog } = useActiveCatalog();

  return useMemo(() => {
    return calculateDoorPrice(
      {
        ...config,
        activeSeries: config.activeSeries === 'Amalfi' ? 'Amalfi' : 'Capri',
      },
      catalog
    );
  }, [config, catalog]);
}
