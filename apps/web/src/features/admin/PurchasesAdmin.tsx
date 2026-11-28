import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { api } from '../../lib/api';
import { formatRs, ltr, parseRs } from '../../lib/money';
import { can, useMe } from '../../lib/queries';
import type { Ingredient, PurchaseRow, Supplier } from '../../lib/types';
import { useIngredients } from './stock/useIngredients';
import { Dialog, ErrorText, Field, PageHead, Toggle } from './ui';
import { SupplierCategories } from './stock/SupplierCategories';
import { useStockCategories } from './stock/useCategories';
import { itemsForSupplier } from '../../lib/stock-units';

const SOURCES = ['DRAWER_CASH', 'OWNER_CASH', 'BANK'] as const;
const newKey = (): string => `ui-${crypto.randomUUID()}`;

interface Line {
  ingredientId: string;
  qty: string;
  unitCost: string;
}
const emptyLine = (): Line => ({ ingredientId: '', qty: '', unitCost: '' });

/** What one line comes to, in paisa (0 while it is incomplete). */
const lineTotal = (l: Line): number => {
  const unit = parseRs(l.unitCost);
  const q = Number(l.qty);
  return unit !== null && q > 0 ? Math.round(q * unit) : 0;
};

/**
 * Buying stock. A purchase raises stock and the average price; what is not paid stays owed to the supplier.
 * One screen: write what came in, see the total, see who is owed and pay them.
 */
export function PurchasesAdmin() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useMe();
  const ingredients = useIngredients();
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: async () => (await api<{ items: Supplier[] }>('/suppliers')).items,
  });
  const purchases = useQuery({
    queryKey: ['purchases'],
    queryFn: async () => (await api<{ items: PurchaseRow[] }>('/purchases?limit=20')).items,
  });
  const canPay = can(me.data, 'expense.manage');

  const [supplierId, setSupplierId] = useState('');
  const [showAll, setShowAll] = useState(false);
  const categories = useStockCategories();
  const [invoice, setInvoice] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [paidAll, setPaidAll] = useState(false);
  const [paid, setPaid] = useState('');
  const [source, setSource] = useState<(typeof SOURCES)[number]>('BANK');
  const [paying, setPaying] = useState<Supplier | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [newSupplier, setNewSupplier] = useState(false);
  const key = useRef(newKey());

  const byId = new Map<string, Ingredient>((ingredients.data ?? []).map((i) => [i.id, i]));
  const chosenSupplier = (suppliers.data ?? []).find((x) => x.id === supplierId);
  const offered = itemsForSupplier(
    (ingredients.data ?? []).filter((x) => x.isActive),
    chosenSupplier?.categoryIds,
    showAll,
  );
  const filtered = (chosenSupplier?.categoryIds ?? []).length > 0 && !showAll;
  const categoryNames = (ids: string[]): string =>
    (categories.data ?? [])
      .filter((c) => ids.includes(c.id))
      .map((c) => c.name)
      .join(', ');
  const total = lines.reduce((n, l) => n + lineTotal(l), 0);
  const paidNow = !canPay ? 0 : paidAll ? total : (parseRs(paid || '0') ?? 0);
  const valid =
    lines.every((l) => l.ingredientId && Number(l.qty) > 0 && parseRs(l.unitCost) !== null) &&
    paidNow <= total;
  const owedTotal = (suppliers.data ?? []).reduce((n, s) => n + s.owedPaisa, 0);

  const post = useMutation({
    mutationFn: () =>
      api('/purchases', {
        method: 'POST',
        body: {
          ...(supplierId ? { supplierId } : {}),
          ...(invoice.trim() ? { invoiceRef: invoice.trim() } : {}),
          lines: lines.map((l) => ({
            ingredientId: l.ingredientId,
            qty: Number(l.qty),
            unitCostPaisa: parseRs(l.unitCost) ?? 0,
          })),
          ...(paidNow > 0 ? { payment: { amountPaisa: paidNow, source } } : {}),
        },
        headers: { 'idempotency-key': key.current },
      }),
    onSuccess: async () => {
      toast(t('purchasePage.posted'));
      setLines([emptyLine()]);
      setInvoice('');
      setPaid('');
      key.current = newKey();
      await Promise.all(
        ['purchases', 'suppliers', 'ingredients', 'movements'].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
    },
  });
  const patch = (i: number, p: Partial<Line>): void =>
    setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));

  return (
    <div className="max-w-6xl space-y-4 p-4 md:p-6">
      <PageHead title={t('purchasePage.title')} hint={t('stockUi.purchasesHint')}>
        <button className="btn-secondary" onClick={() => setNewSupplier(true)}>
          <Icon name="plus" size={18} />
          {t('purchasePage.newSupplier')}
        </button>
      </PageHead>

      <div className="grid grid-cols-2 gap-3">
        <div className="card p-3">
          <div className="micro">{t('stockUi.owedTotal')}</div>
          <div
            className={`money mt-1 text-xl font-semibold sm:text-2xl ${owedTotal > 0 ? 'text-rose-700' : ''}`}
          >
            {ltr(formatRs(owedTotal))}
          </div>
        </div>
        <div className="card p-3">
          <div className="micro">{t('purchasePage.suppliers')}</div>
          <div className="money mt-1 text-xl font-semibold sm:text-2xl">
            {(suppliers.data ?? []).length}
          </div>
        </div>
      </div>

      <section className="card space-y-4 p-4">
        <h2 className="text-lg font-semibold">{t('purchasePage.new')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('purchasePage.supplier')}>
            <select
              className="input"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              aria-label={t('purchasePage.supplier')}
            >
              <option value="">{t('purchasePage.noSupplier')}</option>
              {(suppliers.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('purchasePage.invoice')}>
            <input className="input" value={invoice} onChange={(e) => setInvoice(e.target.value)} />
          </Field>
        </div>
        {chosenSupplier && (chosenSupplier.categoryIds ?? []).length > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {filtered
              ? t('stockUi.showingFrom', { names: categoryNames(chosenSupplier.categoryIds ?? []) })
              : t('stockUi.showingAll')}
            <button
              type="button"
              className="font-semibold text-emerald-800"
              onClick={() => setShowAll(!showAll)}
            >
              {filtered ? t('stockUi.showAllItems') : t('stockUi.onlyTheirs')}
            </button>
          </p>
        )}

        <ul className="space-y-2">
          {lines.map((l, i) => {
            const item = byId.get(l.ingredientId);
            return (
              <li key={i} className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
                <label className="min-w-44 flex-1 space-y-1">
                  <span className="label">{t('purchasePage.line')}</span>
                  <select
                    className="input"
                    value={l.ingredientId}
                    onChange={(e) => {
                      const next = byId.get(e.target.value);
                      patch(i, {
                        ingredientId: e.target.value,
                        ...(next && !l.unitCost
                          ? {
                              unitCost: String(
                                Math.round(
                                  Number(next.avgCostPerBase) * Number(next.purchaseToBase),
                                ) / 100,
                              ),
                            }
                          : {}),
                      });
                    }}
                    aria-label={`${t('purchasePage.line')} ${i + 1}`}
                  >
                    <option value="">{t('stockUi.choose')}</option>
                    {offered.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} ({x.purchaseUom})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="w-28 space-y-1">
                  <span className="label">
                    {t('purchasePage.qty')}
                    {item ? ` (${item.purchaseUom})` : ''}
                  </span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={l.qty}
                    onChange={(e) => patch(i, { qty: e.target.value.replace(/[^\d.]/g, '') })}
                    aria-label={`${t('purchasePage.qty')} ${i + 1}`}
                  />
                </label>
                <label className="w-36 space-y-1">
                  <span className="label">{t('purchasePage.unitCost')}</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={l.unitCost}
                    onChange={(e) => patch(i, { unitCost: e.target.value.replace(/[^\d.]/g, '') })}
                    aria-label={`${t('purchasePage.unitCost')} ${i + 1}`}
                  />
                </label>
                <span className="money w-28 pb-2 text-end font-semibold">
                  {ltr(formatRs(lineTotal(l)))}
                </span>
                {lines.length > 1 && (
                  <button
                    className="btn-secondary"
                    aria-label={`${t('recipePage.remove')} ${i + 1}`}
                    onClick={() => setLines(lines.filter((_, k) => k !== i))}
                  >
                    <Icon name="x" size={18} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <button className="btn-secondary" onClick={() => setLines([...lines, emptyLine()])}>
          <Icon name="plus" size={18} />
          {t('purchasePage.addLine')}
        </button>

        <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
          <div className="me-auto text-2xl font-semibold" data-testid="purchase-total">
            {t('purchasePage.total')}: {ltr(formatRs(total))}
          </div>
          {canPay && (
            <>
              <label className="flex items-center gap-3 pb-2">
                <Toggle on={paidAll} label={t('stockUi.paidInFull')} onChange={setPaidAll} />
                <span className="font-medium">{t('stockUi.paidInFull')}</span>
              </label>
              {!paidAll && (
                <label className="w-36 space-y-1">
                  <span className="label">{t('purchasePage.paidNow')}</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={paid}
                    onChange={(e) => setPaid(e.target.value.replace(/[^\d.]/g, ''))}
                    aria-label={t('purchasePage.paidNow')}
                  />
                </label>
              )}
              <label className="w-40 space-y-1">
                <span className="label">{t('purchasePage.source')}</span>
                <select
                  className="input"
                  value={source}
                  onChange={(e) => setSource(e.target.value as (typeof SOURCES)[number])}
                >
                  {SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {t(`purchasePage.${s}`)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <button
            className="btn-primary btn-lg"
            disabled={!valid || total === 0 || post.isPending}
            onClick={() => post.mutate()}
          >
            {t('purchasePage.post')}
          </button>
        </div>
        <ErrorText error={post.error} />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('purchasePage.recent')}</h2>
          {(purchases.data ?? []).length === 0 ? (
            <p className="card p-6 text-center text-slate-600">{t('purchasePage.noPurchases')}</p>
          ) : (
            <ul className="card divide-y divide-slate-100 overflow-hidden">
              {(purchases.data ?? []).map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {p.supplier ?? t('stockUi.cashMarket')}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {new Date(p.createdAt).toLocaleDateString([], {
                        day: 'numeric',
                        month: 'short',
                      })}
                      {p.invoiceRef ? ` - ${p.invoiceRef}` : ''}
                    </span>
                  </span>
                  <span className="text-end">
                    <span className="money block font-semibold">{ltr(formatRs(p.totalPaisa))}</span>
                    {p.owedPaisa > 0 ? (
                      <span className="chip-bad">
                        {t('purchasePage.owed')} {ltr(formatRs(p.owedPaisa))}
                      </span>
                    ) : (
                      <span className="chip-ok">{t('stockUi.paid')}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('purchasePage.suppliers')}</h2>
          {(suppliers.data ?? []).length === 0 ? (
            <p className="card p-6 text-center text-slate-600">{t('purchasePage.noSuppliers')}</p>
          ) : (
            <ul className="card divide-y divide-slate-100 overflow-hidden">
              {(suppliers.data ?? []).map((s) => (
                <li
                  key={s.id}
                  data-testid={`supplier-${s.name}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{s.name}</span>
                    {s.phone && (
                      <span className="block text-xs text-slate-500" dir="ltr">
                        {s.phone}
                      </span>
                    )}
                    {(s.categoryIds ?? []).length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {(categories.data ?? [])
                          .filter((c) => (s.categoryIds ?? []).includes(c.id))
                          .map((c) => (
                            <span key={c.id} className="chip-mute">
                              {c.name}
                            </span>
                          ))}
                      </span>
                    )}
                  </span>
                  <span
                    className={`money font-semibold ${s.owedPaisa > 0 ? 'text-rose-700' : 'text-slate-500'}`}
                  >
                    <span className="sr-only">{t('purchasePage.owed')} </span>
                    {ltr(formatRs(s.owedPaisa))}
                  </span>
                  <span className="flex gap-2">
                    <button
                      className="btn-secondary"
                      aria-label={`${t('admin.edit')} ${s.name}`}
                      onClick={() => setEditingSupplier(s)}
                    >
                      {t('admin.edit')}
                    </button>
                    {canPay && s.owedPaisa > 0 && (
                      <button className="btn-primary" onClick={() => setPaying(s)}>
                        {t('purchasePage.pay')}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {newSupplier && (
        <SupplierDialog
          onClose={() => setNewSupplier(false)}
          onDone={() => void qc.invalidateQueries({ queryKey: ['suppliers'] })}
        />
      )}
      {editingSupplier && (
        <SupplierDialog
          supplier={editingSupplier}
          onClose={() => setEditingSupplier(null)}
          onDone={() => void qc.invalidateQueries({ queryKey: ['suppliers'] })}
        />
      )}
      {paying && (
        <PayDialog
          supplier={paying}
          onClose={() => setPaying(null)}
          onDone={() =>
            void Promise.all(
              ['suppliers', 'purchases'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
            )
          }
        />
      )}
    </div>
  );
}

function SupplierDialog({
  supplier,
  onClose,
  onDone,
}: {
  /** given: edit this supplier; missing: make a new one */
  supplier?: Supplier;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [notes, setNotes] = useState(supplier?.notes ?? '');
  const [active, setActive] = useState(supplier?.isActive ?? true);
  const [categoryIds, setCategoryIds] = useState<string[]>(supplier?.categoryIds ?? []);
  const create = useMutation({
    mutationFn: () =>
      supplier
        ? api(`/suppliers/${supplier.id}`, {
            method: 'PATCH',
            body: {
              name: name.trim(),
              phone: phone.trim() || null,
              notes: notes.trim() || null,
              isActive: active,
              categoryIds,
            },
          })
        : api('/suppliers', {
            method: 'POST',
            body: {
              name: name.trim(),
              ...(phone.trim() ? { phone: phone.trim() } : {}),
              categoryIds,
            },
          }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  return (
    <Dialog
      title={supplier ? `${t('admin.edit')}: ${supplier.name}` : t('purchasePage.newSupplier')}
      onClose={onClose}
    >
      <div className="space-y-3">
        <Field label={t('purchasePage.name')}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        <Field label={t('purchasePage.phone')}>
          <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <SupplierCategories value={categoryIds} onChange={setCategoryIds} />
        {supplier && (
          <>
            <Field label={t('purchasePage.notes')}>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <label className="flex items-center gap-3">
              <Toggle on={active} label={t('admin.active')} onChange={setActive} />
              <span>{t('admin.active')}</span>
            </label>
          </>
        )}
        <ErrorText error={create.error} />
        <button
          className="btn-primary w-full"
          disabled={!name.trim() || create.isPending}
          onClick={() => create.mutate()}
        >
          {supplier ? t('admin.save') : t('purchasePage.add')}
        </button>
      </div>
    </Dialog>
  );
}

function PayDialog({
  supplier,
  onClose,
  onDone,
}: {
  supplier: Supplier;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(String(supplier.owedPaisa / 100));
  const [source, setSource] = useState<(typeof SOURCES)[number]>('BANK');
  const key = useState(newKey)[0];
  const pay = useMutation({
    mutationFn: () =>
      api(`/suppliers/${supplier.id}/payments`, {
        method: 'POST',
        body: { amountPaisa: parseRs(amount) ?? 0, source },
        headers: { 'idempotency-key': key },
      }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  return (
    <Dialog title={`${t('purchasePage.pay')}: ${supplier.name}`} onClose={onClose}>
      <div className="space-y-3">
        <Field label={t('purchasePage.payAmount')}>
          <input
            className="input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={t('purchasePage.source')}>
          <select
            className="input"
            value={source}
            onChange={(e) => setSource(e.target.value as (typeof SOURCES)[number])}
          >
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`purchasePage.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        <ErrorText error={pay.error} />
        <button
          className="btn-primary w-full"
          disabled={(parseRs(amount) ?? 0) <= 0 || pay.isPending}
          onClick={() => pay.mutate()}
        >
          {t('purchasePage.pay')}
        </button>
      </div>
    </Dialog>
  );
}
