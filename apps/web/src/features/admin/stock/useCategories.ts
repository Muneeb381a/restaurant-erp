import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { StockCategory } from '../../../lib/types';

/** The stock categories (including switched-off ones; screens filter by isActive). */
export const useStockCategories = (enabled = true) =>
  useQuery({
    queryKey: ['stock-categories'],
    queryFn: async () => (await api<{ items: StockCategory[] }>('/inventory/categories')).items,
    enabled,
  });
