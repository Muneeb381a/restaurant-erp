import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import type { StockCategory } from '../../../lib/types';
import { ErrorText, Toggle } from '../ui';
import { useStockCategories } from './useCategories';

/**
 * The stock categories: add one, rename one, switch one off. Items are put in a category when they are made, and a
 * supplier says which categories it supplies. "Add the usual ones" adds a starting list for a desi restaurant.
 */
export function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useStockCategories();
  const [name, setName] = useState('');
  const [error, setError] = useState<unknown>(null);
  const refresh = (): Promise<void> => qc.invalidateQueries({ queryKey: ['stock-categories'] });

  const add = useMutation({
    mutationFn: (n: string) => api('/inventory/categories', { method: 'POST', body: { name: n } }),
    onSuccess: async () => {
      setName('');
      setError(null);
      await refresh();
    },
    onError: setError,
  });
  const suggested = useMutation({
    mutationFn: () => api<{ added: number }>('/inventory/categories/suggested', { method: 'POST' }),
    onSuccess: async (out) => {
      toast(t('stockUi.catAdded', { count: out.added }));
      await refresh();
    },
    onError: setError,
  });
  const update = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) =>
      api(`/inventory/categories/${v.id}`, { method: 'PATCH', body: v.body }),
    onSuccess: async () => {
      setError(null);
      await refresh();
      await qc.invalidateQueries({ queryKey: ['ingredients'] });
    },
    onError: setError,
  });

  const items = list.data ?? [];
  return (
    <Modal title={t('stockUi.categories')} onClose={onClose}>
      <div className="space-y-4">
        <p className="hint">{t('stockUi.categoriesHint')}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) add.mutate(name.trim());
          }}
        >
          <input
            className="input flex-1"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('stockUi.newCategoryPlaceholder')}
            aria-label={t('stockUi.newCategory')}
          />
          <button className="btn-primary" disabled={!name.trim() || add.isPending} type="submit">
            <Icon name="plus" size={18} />
            {t('purchasePage.add')}
          </button>
        </form>
        <button
          className="btn-secondary w-full"
          disabled={suggested.isPending}
          onClick={() => suggested.mutate()}
        >
          {t('stockUi.addUsual')}
        </button>
        <ErrorText error={error} />
        {items.length === 0 ? (
          <p className="py-4 text-center text-slate-500">{t('stockUi.noCategories')}</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {items.map((c) => (
              <CategoryRow
                key={c.id}
                c={c}
                onRename={(n) => update.mutate({ id: c.id, body: { name: n } })}
                onActive={(v) => update.mutate({ id: c.id, body: { isActive: v } })}
              />
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function CategoryRow({
  c,
  onRename,
  onActive,
}: {
  c: StockCategory;
  onRename: (name: string) => void;
  onActive: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(c.name);
  return (
    <li className={`flex items-center gap-3 px-3 py-2 ${c.isActive ? '' : 'opacity-60'}`}>
      <input
        className="input flex-1"
        value={value}
        maxLength={40}
        aria-label={`${t('stockUi.categoryName')} ${c.name}`}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          const v = value.trim();
          if (v && v !== c.name) onRename(v);
          else setValue(c.name);
        }}
      />
      <span className="w-16 text-end text-sm text-slate-500">
        {t('stockUi.itemsCount', { count: c.items })}
      </span>
      <Toggle on={c.isActive} label={`${t('admin.active')} ${c.name}`} onChange={onActive} />
    </li>
  );
}
