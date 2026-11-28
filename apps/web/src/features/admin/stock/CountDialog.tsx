import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { formatRs, ltr } from '../../../lib/money';
import { displayQty, fromBase, toBase, unitChoices, unitsFor } from '../../../lib/stock-units';
import type { Ingredient, StocktakeView } from '../../../lib/types';
import { ErrorText } from '../ui';

/**
 * Counting what is really on the shelf. Start, type what you see (in kg, litres or pieces) beside what the system
 * expects, then post: only the items you counted change, each by the difference. One count at a time.
 */
export function CountDialog({
  ingredients,
  onClose,
  onDone,
}: {
  ingredients: Ingredient[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const open = useQuery({
    queryKey: ['stocktake-open'],
    queryFn: async () => {
      const found = (
        await api<{ items: { id: string; status: string }[] }>('/stocktakes')
      ).items.find((s) => s.status === 'OPEN');
      return found ? api<StocktakeView>(`/stocktakes/${found.id}`) : null;
    },
  });
  const start = useMutation({
    mutationFn: () => api<StocktakeView>('/stocktakes', { method: 'POST' }),
    onSuccess: (s) => qc.setQueryData(['stocktake-open'], s),
    onError: setError,
  });
  const count = useMutation({
    mutationFn: (v: { id: string; ingredientId: string; countedQty: number | null }) =>
      api<StocktakeView>(`/stocktakes/${v.id}/lines`, {
        method: 'PUT',
        body: { ingredientId: v.ingredientId, countedQty: v.countedQty },
      }),
    onSuccess: (s) => qc.setQueryData(['stocktake-open'], s),
    onError: setError,
  });
  const post = useMutation({
    mutationFn: (id: string) => api(`/stocktakes/${id}/post`, { method: 'POST' }),
    onSuccess: async () => {
      toast(t('stockPage.posted'));
      await qc.invalidateQueries({ queryKey: ['stocktake-open'] });
      onDone();
      onClose();
    },
    onError: setError,
  });

  const st = open.data;
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const rows = (st?.lines ?? []).map((l) => {
    const ing = byId.get(l.ingredientId);
    const variance = l.varianceQty === null ? null : Number(l.varianceQty);
    const value = variance !== null && ing ? Math.round(variance * Number(ing.avgCostPerBase)) : 0;
    return { l, ing, variance, value };
  });
  const counted = rows.filter((r) => r.l.countedQty !== null);
  const changed = counted.filter((r) => (r.variance ?? 0) !== 0);
  const netValue = changed.reduce((n, r) => n + r.value, 0);
  const term = search.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!term || r.l.name.toLowerCase().includes(term)) &&
      (!onlyDiff || (r.l.countedQty !== null && (r.variance ?? 0) !== 0)),
  );

  return (
    <Modal
      title={t('stockPage.stocktake')}
      size="lg"
      onClose={onClose}
      dismissible={!count.isPending}
      footer={
        !st ? (
          <>
            <button className="btn-secondary" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              disabled={start.isPending || open.isPending}
              onClick={() => start.mutate()}
            >
              {t('stockPage.startCount')}
            </button>
          </>
        ) : confirming ? (
          <>
            <button className="btn-secondary" onClick={() => setConfirming(false)}>
              {t('stockUi.backToCount')}
            </button>
            <button
              className="btn-primary"
              disabled={post.isPending}
              onClick={() => post.mutate(st.id)}
            >
              {t('stockUi.confirmPost')}
            </button>
          </>
        ) : (
          <>
            <span className="me-auto text-sm text-slate-600" aria-live="polite">
              {t('stockUi.countedOf', { done: counted.length, all: rows.length })}
            </span>
            <button
              className="btn-primary"
              disabled={counted.length === 0}
              onClick={() => setConfirming(true)}
            >
              {t('stockPage.post')}
            </button>
          </>
        )
      }
    >
      <div className="space-y-3">
        {!st && !open.isPending && (
          <div className="space-y-3 text-slate-700">
            <p>{t('stockUi.countIntro')}</p>
            <ol className="list-decimal space-y-1 ps-5 text-sm">
              <li>{t('stockUi.countStep1')}</li>
              <li>{t('stockUi.countStep2')}</li>
              <li>{t('stockUi.countStep3')}</li>
            </ol>
          </div>
        )}
        {st && confirming && (
          <div className="space-y-3">
            <p className="text-lg font-semibold">
              {changed.length === 0
                ? t('stockUi.nothingChanged')
                : t('stockUi.willChange', { count: changed.length })}
            </p>
            {changed.length > 0 && (
              <>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {changed.map((r) => (
                    <li key={r.l.ingredientId} className="flex items-center gap-3 px-3 py-2">
                      <span className="me-auto font-medium">{r.l.name}</span>
                      <span className="money text-sm text-slate-600">
                        {ltr(displayQty(r.l.systemQty, r.l.baseUom as never))} {'->'}{' '}
                        {ltr(displayQty(r.l.countedQty ?? 0, r.l.baseUom as never))}
                      </span>
                      <span
                        className={`money w-24 text-end font-semibold ${r.value < 0 ? 'text-rose-700' : 'text-emerald-700'}`}
                      >
                        {ltr(formatRs(r.value))}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-end font-semibold">
                  {t('stockUi.netValue')}:{' '}
                  <span className={netValue < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                    {ltr(formatRs(netValue))}
                  </span>
                </p>
              </>
            )}
            <p className="hint">{t('stockUi.countPostHint')}</p>
          </div>
        )}
        {st && !confirming && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-40 flex-1">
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
              <button
                className="seg-item border border-slate-300 bg-white"
                aria-pressed={onlyDiff}
                onClick={() => setOnlyDiff(!onlyDiff)}
              >
                {t('stockUi.onlyDifferent')}
              </button>
            </div>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {shown.map(({ l, ing, variance, value }) => {
                const unit = (ing ? unitsFor(ing) : unitChoices(l.baseUom as never))[0]!;
                const diff = variance !== null && variance !== 0;
                return (
                  <li
                    key={l.ingredientId}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{l.name}</span>
                      <span className="block text-xs text-slate-500">
                        {t('stockPage.system')}: {ltr(displayQty(l.systemQty, l.baseUom as never))}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <input
                        key={`${l.ingredientId}-${l.countedQty ?? ''}`}
                        className="input w-28 text-end"
                        inputMode="decimal"
                        aria-label={`${l.name} ${t('stockPage.counted')}`}
                        placeholder={t('stockPage.counted')}
                        defaultValue={
                          l.countedQty === null ? '' : fromBase(l.countedQty, unit.factor)
                        }
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          const base = v === '' ? null : toBase(v, unit.factor);
                          if (v !== '' && base === null) return;
                          const same =
                            base === null
                              ? l.countedQty === null
                              : l.countedQty !== null && Number(l.countedQty) === base;
                          if (same) return;
                          count.mutate({
                            id: st.id,
                            ingredientId: l.ingredientId,
                            countedQty: base,
                          });
                        }}
                      />
                      <span className="w-8 text-sm text-slate-600">{unit.label}</span>
                    </span>
                    <span className="w-28 text-end">
                      {diff ? (
                        <span
                          className={`money block text-sm font-semibold ${variance! < 0 ? 'text-rose-700' : 'text-emerald-700'}`}
                        >
                          {ltr(
                            `${variance! > 0 ? '+' : '-'}${displayQty(Math.abs(variance!), l.baseUom as never)}`,
                          )}
                          <span className="block text-xs font-normal">{ltr(formatRs(value))}</span>
                        </span>
                      ) : variance === 0 ? (
                        <span className="chip-ok">{t('stockUi.matches')}</span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="px-3 py-6 text-center text-slate-500">{t('stockPage.none')}</li>
              )}
            </ul>
          </>
        )}
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}
