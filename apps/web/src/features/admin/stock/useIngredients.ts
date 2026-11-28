import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { Ingredient } from '../../../lib/types';

/** The ingredients of this restaurant with their stock, optionally only those that need buying. */
export const useIngredients = (search = '', low = false) =>
  useQuery({
    queryKey: ['ingredients', search, low],
    queryFn: async () =>
      (
        await api<{ items: Ingredient[] }>(
          `/inventory/ingredients?search=${encodeURIComponent(search)}${low ? '&low=true' : ''}`,
        )
      ).items,
  });
