import { describe, expect, it } from 'vitest';
import {
  extractQuoteProductPreviews,
  extractQuoteSeriesList,
  getProductTypeLabel,
} from './index';

describe('extractQuoteProductPreviews & extractQuoteSeriesList', () => {
  it('extracts up to maxItems visual specs and deduplicated multi-series list from multi-option quotes', () => {
    const row = {
      id: 'q-multi',
      series: 'Amalfi',
      options: [
        {
          tabId: 'opt-1',
          tabName: 'Patio West',
          config: { activeSeries: 'Amalfi', panels: '3', standardW: 106.5, standardH: 79.5, doorQuantity: 2 },
        },
        {
          tabId: 'opt-2',
          tabName: 'Backyard East',
          config: { activeSeries: 'Capri', panels: '2', standardW: 71.5, standardH: 79.5, doorQuantity: 1 },
        },
        {
          tabId: 'opt-3',
          tabName: 'Balcony',
          config: { activeSeries: 'Amalfi', panels: '4', standardW: 141.5, standardH: 95.5, doorQuantity: 1 },
        },
      ],
    };

    const previews = extractQuoteProductPreviews(row, 2);
    expect(previews).toHaveLength(2);
    expect(previews[0]).toMatchObject({
      optionId: 'opt-1',
      label: 'Patio West',
      productType: 'sliding_door',
      series: 'Amalfi',
      quantity: 2,
      panelsLabel: '3P',
    });
    expect(previews[0].visualSpec?.panels).toBe('3');
    expect(previews[1].series).toBe('Capri');

    expect(extractQuoteSeriesList(row)).toEqual(['Amalfi', 'Capri']);
  });

  it('supports future productType & safe imageUrl while blocking javascript: URLs', () => {
    const row = {
      id: 'q-future',
      series: 'Capri',
      options: [
        {
          tabId: 'opt-win',
          tabName: 'Living Room Bay',
          productType: 'casement_window',
          imageUrl: 'https://cdn.example.com/window.webp',
          config: { activeSeries: 'Capri', panels: '2', doorQuantity: 1 },
        },
        {
          tabId: 'opt-xss',
          tabName: 'Bad URL',
          productType: 'entry_door',
          imageUrl: 'javascript:alert(1)',
          config: { activeSeries: 'Amalfi', panels: '2', doorQuantity: 1 },
        },
      ],
    };

    const previews = extractQuoteProductPreviews(row, 4);
    expect(previews[0].productType).toBe('casement_window');
    expect(previews[0].imageUrl).toBe('https://cdn.example.com/window.webp');
    expect(previews[0].visualSpec).toBeUndefined();
    expect(previews[1].imageUrl).toBeNull();
    expect(getProductTypeLabel('casement_window')).toBe('Casement Window');
  });

  it('falls back cleanly for draft quotes with no options array', () => {
    const previews = extractQuoteProductPreviews({ id: 'q-draft', series: 'Capri', config: {} });
    expect(previews).toHaveLength(1);
    expect(previews[0].series).toBe('Capri');
    expect(previews[0].productType).toBe('sliding_door');
  });
});
