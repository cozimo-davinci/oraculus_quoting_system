import { useMemo } from 'react';
import { useQuoteStore } from '../store/quoteStore';
import { calculateCapriPrice, type PriceBreakdown } from '@sliding-doors/shared';

export function useCapriPricing(): PriceBreakdown {
  const config = useQuoteStore();
  return useMemo(() => calculateCapriPrice(config), [config]);
}
