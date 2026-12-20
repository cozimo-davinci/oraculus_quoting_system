import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BASE_CATALOG,
  buildEffectiveCatalog,
  type CatalogPatch,
  type EffectiveCatalog,
} from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';

export interface ActiveCatalogApiResponse {
  version: string;
  revision: number;
  patch: CatalogPatch;
  updatedAt: string;
  changeSummary: string;
}

export function useActiveCatalog(): {
  catalog: EffectiveCatalog;
  version: string;
  revision: number;
  patch: CatalogPatch;
  isLoading: boolean;
} {
  const { user } = useAuth();

  const { data, isLoading } = useQuery<ActiveCatalogApiResponse>({
    queryKey: ['catalog', 'active'],
    queryFn: async () => {
      const { data: res } = await API.get('/catalog/active');
      return res as ActiveCatalogApiResponse;
    },
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  const catalog = useMemo(() => {
    if (!data) return BASE_CATALOG;
    try {
      return buildEffectiveCatalog(data.patch ?? {}, data.revision ?? 0);
    } catch {
      return BASE_CATALOG;
    }
  }, [data]);

  return {
    catalog,
    version: catalog.version,
    revision: catalog.revision,
    patch: catalog.patch,
    isLoading,
  };
}
