import { Hono } from 'hono';
import { z } from 'zod';
import { AddressSuggestionsSchema, AddressDetailsSchema } from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth } from '../auth/session';

export const addressRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

addressRoutes.use('*', requireAuth);

function parseGoogleAddress(addressComponents: Array<Record<string, unknown>>) {
  let streetNumber = '';
  let route = '';
  let city = '';
  let province = '';
  let postalCode = '';

  for (const comp of addressComponents) {
    const types = Array.isArray(comp.types) ? (comp.types as string[]) : [];
    const longText = String(comp.longText || comp.longName || comp.long_name || '');
    const shortText = String(comp.shortText || comp.shortName || comp.short_name || '');

    if (types.includes('street_number')) streetNumber = longText;
    if (types.includes('route')) route = longText;
    if ((types.includes('locality') || types.includes('postal_town') || types.includes('sublocality_level_1')) && !city) {
      city = longText;
    }
    if (types.includes('administrative_area_level_1')) province = shortText;
    if (types.includes('postal_code')) postalCode = longText;
  }

  return {
    street: [streetNumber, route].filter(Boolean).join(' ').trim(),
    city,
    province,
    postalCode,
  };
}

addressRoutes.post('/suggestions', async (c) => {
  const requestId = c.get('requestId');
  try {
    const { input, sessionToken } = AddressSuggestionsSchema.parse(await c.req.json());
    if (!input || input.trim().length < 3) {
      return c.json({ suggestions: [] });
    }
    if (!c.env.GOOGLE_PLACES_API_KEY) {
      return c.json({ suggestions: [], message: 'Address autocomplete unavailable' });
    }

    const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': c.env.GOOGLE_PLACES_API_KEY,
        'X-Goog-FieldMask':
          'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat',
      },
      body: JSON.stringify({
        input: input.trim(),
        includedRegionCodes: ['CA'],
        sessionToken,
        locationBias: {
          circle: {
            center: { latitude: 43.6532, longitude: -79.3832 },
            radius: 50000,
          },
        },
      }),
    });

    if (!res.ok) {
      return c.json({ suggestions: [] });
    }

    const data = (await res.json()) as { suggestions?: unknown[] };
    return c.json({ suggestions: data.suggestions || [] });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid input', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'address_suggestions_error', message: (err as Error).message });
    return c.json({ suggestions: [] });
  }
});

addressRoutes.post('/details', async (c) => {
  const requestId = c.get('requestId');
  try {
    const { placeId, sessionToken } = AddressDetailsSchema.parse(await c.req.json());
    if (!c.env.GOOGLE_PLACES_API_KEY) {
      return c.json({ error: 'Address details unavailable' }, 503);
    }

    const headers: Record<string, string> = {
      'X-Goog-Api-Key': c.env.GOOGLE_PLACES_API_KEY,
      'X-Goog-FieldMask': 'addressComponents,formattedAddress',
    };
    if (sessionToken) {
      headers['X-Goog-Session-Token'] = sessionToken;
    }

    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      method: 'GET',
      headers,
    });

    if (!res.ok) {
      return c.json({ error: 'Failed to fetch place details' }, 502);
    }

    const data = (await res.json()) as { addressComponents?: Array<Record<string, unknown>> };
    return c.json({ address: parseGoogleAddress(data.addressComponents || []) });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid PlaceID', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'address_details_error', message: (err as Error).message });
    return c.json({ error: 'Failed to fetch place details' }, 500);
  }
});
