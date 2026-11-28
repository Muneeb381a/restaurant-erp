import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { Loader } from '../../components/Loader';
import { ApiError, api } from '../../lib/api';
import { formatRs, ltr } from '../../lib/money';
import { can, useMe, useStockRecipes } from '../../lib/queries';
import {
  levelPercent,
  displayStock,
  priceLabel,
  stockState,
  type StockState,
} from '../../lib/stock-units';
import type { AdminMenu, Ingredient, MarginRow, Supplier } from '../../lib/types';
import { CategoriesDialog } from './stock/CategoriesDialog';
import { CountDialog } from './stock/CountDialog';
import { useStockCategories } from './stock/useCategories';
import { ShoppingDialog } from './stock/ShoppingDialog';
import { ItemDialog, NewItemDialog, StockInDialog, WasteDialog } from './stock/StockDialogs';
import { useIngredients } from './stock/useIngredients';
import { PageHead } from './ui';

export { useIngredients };

type Filter = 'ALL' | 'ATTENTION' | StockState;

const TONE: Record<StockState, string> = {
  OK: 'chip-ok',
  LOW: 'chip-warn',
  OUT: 'chip-bad',
};
const BAR: Record<StockState, string> = {
  OK: 'bg-emerald-500',
  LOW: 'bg-amber-500',
  OUT: 'bg-rose-500',
};

type Dialog =
  | { kind: 'new' }
  | { kind: 'in'; item: Ingredient | null }
  | { kind: 'waste'; item: Ingredient | null }
  | { kind: 'item'; item: Ingredient; edit?: boolean }
  | { kind: 'count' }
  | { kind: 'shopping' }
  | { kind: 'categories' }
  | null;

/**
 * Stock: what is on the shelf, in kilograms, litres and pieces, how much it is worth, and what needs buying.
 * Sales take stock down by themselves through recipes; buying, wastage and a count put it right.
 */
export function StockAdmin() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useMe();
  const write = can(me.data, 'stock.manage');
  const canPay = can(me.data, 'expense.manage');
  const recipesOn = useStockRecipes();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [category, setCategory] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const list = useIngredients('', false);
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: async () => (await api<{ items: Supplier[] }>('/suppliers')).items,
    enabled: write,
  });
  // dishes that have no recipe do not take stock down when they sell: say so
  const menu = useQuery({
    queryKey: ['admin-menu'],
    queryFn: () => api<AdminMenu>('/menu/admin'),
    enabled: write && recipesOn,
  });
  const margins = useQuery({
    queryKey: ['margins'],
    queryFn: async () => (await api<{ items: MarginRow[] }>('/inventory/margins')).items,
    enabled: write && recipesOn,
  });
  const restore = async (i: Ingredient): Promise<void> => {
    try {
      await api(`/inventory/ingredients/${i.id}`, { method: 'PATCH', body: { isActive: true } });
      toast(t('stockUi.restored', { name: i.name }));
      refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('common.error'), 'warn');
    }
  };
  const refresh = (): void => {
    void qc.invalidateQueries({ queryKey: ['ingredients'] });
    void qc.invalidateQueries({ queryKey: ['movements'] });
  };

  const all = useMemo(() => (list.data ?? []).filter((i) => i.isActive), [list.data]);
  const deleted = useMemo(() => (list.data ?? []).filter((i) => !i.isActive), [list.data]);
  const withRecipe = new Set((margins.data ?? []).map((m) => m.variantId));
  const dishesWithout = (menu.data?.items ?? [])
    .filter((i) => i.kind !== 'DEAL' && i.isActive)
    .flatMap((i) => i.variants)
    .filter((v) => !withRecipe.has(v.id)).length;

  const counts = {
    out: all.filter((i) => stockState(i) === 'OUT').length,
    low: all.filter((i) => stockState(i) === 'LOW').length,
  };
  const value = all.reduce((n, i) => n + i.stockValuePaisa, 0);
  const stockCategories = useStockCategories();
  // the categories that hold at least one item (or are all there is), with how many
  const categories = (stockCategories.data ?? [])
    .filter((c) => c.isActive)
    .map((c) => ({ ...c, count: all.filter((i) => i.categoryId === c.id).length }))
    .filter((c) => c.count > 0);
  const uncategorised = all.filter((i) => !i.categoryId).length;
  const term = search.trim().toLowerCase();
  const shown = all.filter((i) => {
    const s = stockState(i);
    return (
      (filter === 'ALL' || (filter === 'ATTENTION' ? s !== 'OK' : s === filter)) &&
      (!category || (category === 'NONE' ? !i.categoryId : i.categoryId === category)) &&
      (!term || `${i.name} ${i.nameUr ?? ''}`.toLowerCase().includes(term))
    );
  });

  const filters: { key: Filter; label: string; count?: number }[] = [
    { key: 'ALL', label: t('common.all'), count: all.length },
    { key: 'ATTENTION', label: t('stockUi.needsBuying'), count: counts.low + counts.out },
    { key: 'LOW', label: t('stockPage.low'), count: counts.low },
    { key: 'OUT', label: t('stockUi.out'), count: counts.out },
  ];

  return (
    <div className="max-w-6xl space-y-4 p-4 md:p-6">
      <PageHead
        title={t('stockPage.title')}
        hint={recipesOn ? t('stockPage.hint') : t('stockUi.hintSimple')}
      >
        {write && (
          <>
            <button className="btn-secondary" onClick={() => setDialog({ kind: 'count' })}>
              {t('stockUi.count')}
            </button>
            <button
              className="btn-secondary"
              onClick={() => setDialog({ kind: 'waste', item: null })}
            >
              {t('stockUi.useOrWaste')}
            </button>
            <button className="btn-secondary" onClick={() => setDialog({ kind: 'new' })}>
              <Icon name="plus" size={18} />
              {t('stockPage.newIngredient')}
            </button>
            <button className="btn-primary" onClick={() => setDialog({ kind: 'in', item: null })}>
              {t('stockUi.stockIn')}
            </button>
          </>
        )}
      </PageHead>

      {/* the numbers that matter */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-3">
          <div className="micro">{t('stockUi.items')}</div>
          <div className="money mt-1 text-xl font-semibold sm:text-2xl">{all.length}</div>
        </div>
        <div className="card p-3">
          <div className="micro">{t('stockUi.stockValue')}</div>
          <div className="money mt-1 text-xl font-semibold sm:text-2xl">{ltr(formatRs(value))}</div>
        </div>
        <button
          className={`card p-3 text-start ${counts.low ? 'ring-2 ring-amber-300' : ''}`}
          onClick={() => setFilter('LOW')}
        >
          <div className="micro">{t('stockPage.low')}</div>
          <div
            className={`money mt-1 text-xl font-semibold sm:text-2xl ${counts.low ? 'text-amber-700' : ''}`}
          >
            {counts.low}
          </div>
        </button>
        <button
          className={`card p-3 text-start ${counts.out ? 'ring-2 ring-rose-300' : ''}`}
          onClick={() => setFilter('OUT')}
        >
          <div className="micro">{t('stockUi.out')}</div>
          <div
            className={`money mt-1 text-xl font-semibold sm:text-2xl ${counts.out ? 'text-rose-700' : ''}`}
          >
            {counts.out}
          </div>
        </button>
      </div>

      {write && recipesOn && dishesWithout > 0 && all.length > 0 && (
        <div
          role="note"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-3 text-amber-900"
        >
          <Icon name="info" size={20} />
          <p className="min-w-0 flex-1 text-sm">
            {t('stockUi.noRecipeBanner', { count: dishesWithout })}
          </p>
          <Link className="btn-secondary" to="/admin/recipes">
            {t('stockUi.addRecipes')}
          </Link>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Icon
            name="search"
            size={18}
            className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-slate-500"
          />
          <input
            className="input ps-10"
            placeholder={t('stockPage.search')}
            aria-label={t('stockPage.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="seg" role="group" aria-label={t('stockUi.filter')}>
          {filters.map((f) => (
            <button
              key={f.key}
              className="seg-item"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
              {f.count !== undefined && <span className="ms-1.5 opacity-70">{f.count}</span>}
            </button>
          ))}
        </div>
        {write && (
          <button
            className="btn-secondary ms-auto"
            onClick={() => setDialog({ kind: 'categories' })}
          >
            {t('stockUi.categories')}
          </button>
        )}
        {write && counts.low + counts.out > 0 && (
          <button className="btn-secondary" onClick={() => setDialog({ kind: 'shopping' })}>
            <Icon name="receipt" size={18} />
            {t('stockUi.shopping')} ({counts.low + counts.out})
          </button>
        )}
      </div>

      {categories.length > 0 && (
        <div
          className="-mt-1 flex gap-2 overflow-x-auto pb-1"
          role="group"
          aria-label={t('stockPage.category')}
        >
          <button
            className="seg-item shrink-0 border border-slate-300 bg-white"
            aria-pressed={category === ''}
            onClick={() => setCategory('')}
          >
            {t('stockUi.allCategories')}
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              className="seg-item shrink-0 border border-slate-300 bg-white"
              aria-pressed={category === c.id}
              onClick={() => setCategory(category === c.id ? '' : c.id)}
            >
              {c.name}
              <span className="ms-1.5 opacity-70">{c.count}</span>
            </button>
          ))}
          {uncategorised > 0 && (
            <button
              className="seg-item shrink-0 border border-slate-300 bg-white"
              aria-pressed={category === 'NONE'}
              onClick={() => setCategory(category === 'NONE' ? '' : 'NONE')}
            >
              {t('stockUi.noCategory')}
              <span className="ms-1.5 opacity-70">{uncategorised}</span>
            </button>
          )}
        </div>
      )}

      {list.isPending && <Loader />}
      {list.isSuccess && all.length === 0 && (
        <div className="card flex flex-col items-center gap-3 p-10 text-center text-slate-600">
          <span className="flex size-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <Icon name="box" size={26} />
          </span>
          <p className="max-w-md">{t('stockPage.none')}</p>
          {write && (
            <button className="btn-primary" onClick={() => setDialog({ kind: 'new' })}>
              <Icon name="plus" size={18} />
              {t('stockUi.addFirst')}
            </button>
          )}
        </div>
      )}
      {list.isSuccess && all.length > 0 && shown.length === 0 && (
        <p className="card p-8 text-center text-slate-600">{t('stockUi.noMatch')}</p>
      )}

      <ul className="space-y-2">
        {shown.map((i) => {
          const state = stockState(i);
          const pct = levelPercent(i);
          return (
            <li
              key={i.id}
              data-testid={`ingredient-${i.name}`}
              className="card flex flex-wrap items-center gap-x-4 gap-y-2 p-3"
            >
              <button
                className="flex min-w-0 flex-1 basis-56 flex-col items-start text-start"
                onClick={() => setDialog({ kind: 'item', item: i })}
                aria-label={`${t('stockUi.open')} ${i.name}`}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold">{i.name}</span>
                  {i.isPrep && <span className="chip-info">{t('stockUi.prep')}</span>}
                  {i.category && <span className="chip-mute">{i.category}</span>}
                </span>
                <span className="text-sm text-slate-500">
                  {ltr(formatRs(priceLabel(i).paisa))} / {priceLabel(i).unit}
                </span>
              </button>

              <div className="w-44">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`money text-lg font-semibold ${state === 'OUT' ? 'text-rose-700' : ''}`}
                  >
                    {ltr(displayStock(i).main)}
                    {displayStock(i).sub && (
                      <span className="block text-xs font-normal text-slate-500">
                        {ltr(displayStock(i).sub!)}
                      </span>
                    )}
                  </span>
                  <span className={TONE[state]}>
                    {state === 'OK'
                      ? t('stockUi.ok')
                      : state === 'LOW'
                        ? t('stockPage.low')
                        : t('stockUi.out')}
                  </span>
                </div>
                {pct !== null && (
                  <div
                    className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"
                    role="img"
                    aria-label={`${pct}%`}
                  >
                    <div
                      className={`h-full rounded-full ${BAR[state]}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="w-28 text-end">
                <div className="micro">{t('stockPage.value')}</div>
                <div className="money font-semibold">{ltr(formatRs(i.stockValuePaisa))}</div>
              </div>

              {write && (
                <div className="flex items-center gap-2">
                  <button
                    className="btn-secondary"
                    aria-label={`${t('stockUi.stockIn')} ${i.name}`}
                    onClick={() => setDialog({ kind: 'in', item: i })}
                  >
                    <Icon name="plus" size={18} />
                    {t('stockUi.in')}
                  </button>
                  <button
                    className="btn-secondary"
                    aria-label={`${t('admin.edit')} ${i.name}`}
                    onClick={() => setDialog({ kind: 'item', item: i, edit: true })}
                  >
                    {t('admin.edit')}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {write && deleted.length > 0 && (
        <section className="space-y-2">
          <button
            className="text-sm font-semibold text-slate-600"
            aria-expanded={showDeleted}
            onClick={() => setShowDeleted(!showDeleted)}
          >
            {t('stockUi.deletedItems', { count: deleted.length })}
          </button>
          {showDeleted && (
            <ul className="card divide-y divide-slate-100 overflow-hidden">
              {deleted.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="me-auto font-medium text-slate-600">{i.name}</span>
                  <button
                    className="btn-secondary"
                    aria-label={`${t('stockUi.restore')} ${i.name}`}
                    onClick={() => void restore(i)}
                  >
                    {t('stockUi.restore')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {dialog?.kind === 'new' && (
        <NewItemDialog recipes={recipesOn} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog?.kind === 'in' && (
        <StockInDialog
          ingredients={all}
          suppliers={suppliers.data ?? []}
          initial={dialog.item}
          canPay={canPay}
          onClose={() => setDialog(null)}
          onDone={() => {
            refresh();
            void qc.invalidateQueries({ queryKey: ['purchases'] });
            void qc.invalidateQueries({ queryKey: ['suppliers'] });
          }}
        />
      )}
      {dialog?.kind === 'waste' && (
        <WasteDialog
          ingredients={all}
          initial={dialog.item}
          onClose={() => setDialog(null)}
          onDone={refresh}
        />
      )}
      {dialog?.kind === 'item' && (
        <ItemDialog
          item={dialog.item}
          canWrite={write}
          startEditing={dialog.edit === true}
          onClose={() => setDialog(null)}
          onDone={refresh}
          onStockIn={() => setDialog({ kind: 'in', item: dialog.item })}
          onWaste={() => setDialog({ kind: 'waste', item: dialog.item })}
        />
      )}
      {dialog?.kind === 'count' && (
        <CountDialog ingredients={all} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog?.kind === 'categories' && <CategoriesDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'shopping' && (
        <ShoppingDialog
          items={all}
          onClose={() => setDialog(null)}
          onBuy={(i) => setDialog({ kind: 'in', item: i })}
        />
      )}
    </div>
  );
}
