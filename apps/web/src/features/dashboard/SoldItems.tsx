import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatRs, ltr } from '../../lib/money';
import type { Dashboard } from './types';

type Sold = Dashboard['soldItems'][number];

const SHOW_FIRST = 12;
const qtyText = (q: number): string => ltr(String(Math.round(q * 10) / 10));
const rs = (paisa: number): string => ltr(formatRs(paisa));
const kgText = (g: number): string => ltr(String(Math.round(g) / 1000));

/** The medal colours for the first three places; everything after is a quiet number. */
const MEDAL = [
  'bg-amber-400 text-amber-950',
  'bg-slate-300 text-slate-900',
  'bg-orange-500 text-white',
];

/**
 * "Which dishes sold, and how many of each": every dish of the period, most plates first, each with a bar
 * sized against the best seller. Plain counts (the plates the guests were served), then the money.
 * Display only: all figures come from the server.
 */
export function SoldItems({ items }: { items: Sold[] }) {
  const { t, i18n } = useTranslation();
  const urdu = i18n.language.startsWith('ur');
  const dishName = (i: Sold): string => (urdu && i.nameUr) || i.name;
  const sizeLabel = (z: Sold['sizes'][number]): string => {
    const variant = (urdu && z.variantUr) || z.variant;
    if (z.weightG === null) return variant ?? '';
    const fraction = { 250: '¼', 500: '½', 750: '¾' }[z.weightG];
    const weight = fraction
      ? t('dash.kg', { n: fraction })
      : z.weightG < 1000
        ? t('dash.gram', { n: ltr(String(z.weightG)) })
        : t('dash.kg', { n: kgText(z.weightG) });
    return variant ? `${variant} · ${weight}` : weight;
  };
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(false);

  const totalPlates = items.reduce((n, i) => n + i.qty, 0);

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.category, (m.get(i.category) ?? 0) + i.qty);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  const needle = search.trim().toLowerCase();
  const shown = items.filter(
    (i) =>
      (category === null || i.category === category) &&
      (needle === '' || `${i.name} ${i.nameUr ?? ''}`.toLowerCase().includes(needle)),
  );
  const max = Math.max(...shown.map((i) => i.qty), 1);
  const rows = all || needle !== '' ? shown : shown.slice(0, SHOW_FIRST);
  const filteredPlates = shown.reduce((n, i) => n + i.qty, 0);

  if (items.length === 0) return <p className="hint">{t('dash.noSalesYet')}</p>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="panel space-y-1 p-3">
          <div className="micro">{t('dash.plates')}</div>
          <div className="money text-2xl font-semibold">{qtyText(totalPlates)}</div>
        </div>
        <div className="panel space-y-1 p-3">
          <div className="micro">{t('dash.dishes')}</div>
          <div className="money text-2xl font-semibold">{ltr(String(items.length))}</div>
        </div>
        <div className="panel col-span-2 space-y-1 p-3 sm:col-span-1">
          <div className="micro">{t('dash.best')}</div>
          <div className="truncate text-lg font-semibold">{dishName(items[0]!)}</div>
          <div className="text-xs text-slate-600">
            {t('dash.soldN', { count: Math.round(items[0]!.qty * 10) / 10 })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 basis-full gap-2 overflow-x-auto pb-1 sm:basis-auto">
          <button
            type="button"
            aria-pressed={category === null}
            className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold ${
              category === null
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
            onClick={() => setCategory(null)}
          >
            {t('dash.allCats')}
            <span className="money text-xs opacity-80">{qtyText(totalPlates)}</span>
          </button>
          {categories.map(([name, plates]) => (
            <button
              key={name}
              type="button"
              aria-pressed={category === name}
              className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold ${
                category === name
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
              onClick={() => setCategory(category === name ? null : name)}
            >
              {name}
              <span className="money text-xs opacity-80">{qtyText(plates)}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          className="input w-full sm:w-56"
          placeholder={t('dash.findDish')}
          aria-label={t('dash.findDish')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {shown.length === 0 ? (
        <p className="hint">{t('dash.noMatch')}</p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {rows.map((i) => {
            const rank = shown.indexOf(i);
            return (
              <li key={i.id} className="flex items-start gap-3 py-3">
                <span
                  className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                    rank < 3 && category === null && needle === ''
                      ? MEDAL[rank]
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {ltr(String(rank + 1))}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-base font-semibold">{dishName(i)}</span>
                    <span className="money shrink-0 text-xl font-bold leading-none">
                      {qtyText(i.qty)}
                      <span className="ms-1 text-xs font-medium text-slate-600">
                        {t('dash.platesUnit')}
                      </span>
                      {i.weightG > 0 && (
                        <span className="ms-2 text-sm font-semibold text-emerald-700">
                          {t('dash.kg', { n: kgText(i.weightG) })}
                        </span>
                      )}
                    </span>
                  </div>
                  {i.sizes.length > 0 && (
                    <ul className="flex flex-wrap gap-2 py-1" aria-label={t('dash.sizes')}>
                      {i.sizes.map((z) => (
                        <li
                          key={`${z.variant ?? ''}/${z.weightG ?? ''}`}
                          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 py-1 pe-1 ps-3"
                        >
                          <span className="text-sm font-medium">{sizeLabel(z)}</span>
                          <span className="money min-w-9 rounded-md bg-slate-900 px-2 py-0.5 text-center text-base font-bold text-white">
                            {qtyText(z.qty)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.max(2, (i.qty / max) * 100)}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 text-xs text-slate-600">
                    <span>
                      {i.category} · {t('dash.inOrders', { count: i.orders })}
                      {i.dealQty > 0 && ` · ${t('dash.inDeals', { n: qtyText(i.dealQty) })}`}
                    </span>
                    <span className="money">{rs(i.revenuePaisa)}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-sm">
        <span className="text-slate-600">
          {t('dash.showingTotal', {
            plates: qtyText(filteredPlates),
            amount: rs(shown.reduce((n, i) => n + i.revenuePaisa, 0)),
          })}
        </span>
        {!needle && shown.length > SHOW_FIRST && (
          <button type="button" className="btn-secondary" onClick={() => setAll(!all)}>
            {all ? t('dash.showFewer') : t('dash.showAll', { count: shown.length })}
          </button>
        )}
      </div>
    </div>
  );
}
