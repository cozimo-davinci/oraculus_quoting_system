import { useState, useEffect, useRef } from 'react';
import API from '@/services/api';

export interface PlaceSuggestion {
    placePrediction?: {
        placeId: string;
        text?: {
            text: string;
        };
    };
}

export interface AddressDetails {
    address: string;
    city?: string;
    province?: string;
    postalCode?: string;
}

export interface UseAddressSuggestionsOptions {
    enabled?: boolean;
    shouldOpenOnFetch?: () => boolean;
    onSelectComplete?: () => void;
}

export function useAddressSuggestions(
    debouncedAddress: string,
    onAddressSelect: (details: AddressDetails) => void,
    options?: UseAddressSuggestionsOptions
) {
    const enabled = options?.enabled ?? true;
    const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [isFetchingSuggestions, setIsFetchingSuggestions] = useState(false);

    const sessionTokenRef = useRef(crypto.randomUUID());
    const isSelectingRef = useRef(false);
    const shouldOpenOnFetchRef = useRef(options?.shouldOpenOnFetch);
    shouldOpenOnFetchRef.current = options?.shouldOpenOnFetch;
    const onSelectCompleteRef = useRef(options?.onSelectComplete);
    onSelectCompleteRef.current = options?.onSelectComplete;

    useEffect(() => {
        if (!enabled) {
            setSuggestions([]);
            setShowSuggestions(false);
            setIsFetchingSuggestions(false);
            return;
        }

        const controller = new AbortController();

        const fetchSuggestions = async () => {
            if (!debouncedAddress || debouncedAddress.trim().length < 3) {
                setSuggestions([]);
                setShowSuggestions(false);
                return;
            }

            if (isSelectingRef.current) {
                isSelectingRef.current = false;
                return;
            }

            setIsFetchingSuggestions(true);
            try {
                const { data } = await API.post(
                    '/address/suggestions',
                    {
                        input: debouncedAddress,
                        sessionToken: sessionTokenRef.current,
                    },
                    { signal: controller.signal }
                );

                const nextSuggestions: PlaceSuggestion[] = Array.isArray(data?.suggestions) ? data.suggestions : [];
                setSuggestions(nextSuggestions);
                const canOpen = shouldOpenOnFetchRef.current ? shouldOpenOnFetchRef.current() : true;
                setShowSuggestions(canOpen && nextSuggestions.length > 0);
            } catch (error) {
                const err = error as { name?: string; code?: string };
                if (err?.name !== 'CanceledError' && err?.code !== 'ERR_CANCELED') {
                    console.error('Error fetching suggestions:', error);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setIsFetchingSuggestions(false);
                }
            }
        };

        void fetchSuggestions();

        return () => controller.abort();
    }, [debouncedAddress, enabled]);

    const handleSuggestionClick = async (placeId: string, description: string) => {
        isSelectingRef.current = true;
        onSelectCompleteRef.current?.();

        // Optimistically set the primary street address
        onAddressSelect({ address: description });
        setShowSuggestions(false);
        setSuggestions([]);

        try {
            const { data } = await API.post('/address/details', {
                placeId,
                sessionToken: sessionTokenRef.current,
            });

            if (data?.address) {
                onAddressSelect({
                    address: data.address.street || description.split(',')[0].trim(),
                    city: data.address.city,
                    province: data.address.province,
                    postalCode: data.address.postalCode,
                });
            }
            // Reset session token for next query
            sessionTokenRef.current = crypto.randomUUID();
        } catch (error) {
            console.error('Error fetching place details:', error);
        }
    };

    return {
        suggestions,
        showSuggestions,
        setShowSuggestions,
        isFetchingSuggestions,
        handleSuggestionClick,
        isSelectingRef,
    };
}
