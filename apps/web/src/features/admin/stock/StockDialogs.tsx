import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { formatRs, ltr, parseRs } from '../../../lib/money';
import {
  costPerUnitPaisa,
  displayQty,
  fromBase,
  priceUnit,
  stockState,
  toBase,
  unitChoices,
} from '../../../lib/stock-units';
import type { Ingredient, Supplier } from '../../../lib/types';
import { ErrorText, Field, Toggle } from '../ui';

const newKey = (): string => `ui-${crypto.randomUUID()}`;

/** What a purchase of this ingredient is counted in, and its price per that unit (paisa). */
export const pricePerPurchaseUnit = (i: Ingredient): number =>
  Math.round(Number(i.avgCostPerBase) * Number(i.purchaseToBase));

// ───────────────────────────── a new ingredient ─────────────────────────────

const KINDS = [
  { key: 'weight', base: 'g', unit: 'kg', factor: 1000, icon: 'box' },
  { key: 'liquid', base: 'ml', unit: 'litre', factor: 1000, icon: 'box' },
  { key: 'count', base: 'pcs', unit: 'piece', factor: 1, icon: 'box' },
  { key: 'dozen', base: 'pcs', unit: 'dozen', factor: 12, icon: 'box' },
] as const;

/** Four questions: what is it, how is it bought, how much is there now, when should it warn. Everything else is tucked away. */
export function NewItemDialog({
  recipes,
  onClose,
  onDone,
}: {
  /** recipes are on: also ask for the usable % and whether it is prepared in-house */
  recipes: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number]>(KINDS[0]);
  const [have, setHave] = useState('');
  const [price, setPrice] = useState('');
  const [warn, setWarn] = useState('');
  const [more, setMore] = useState(false);
  const [category, setCategory] = useState('');
  const [yieldPct, setYieldPct] = useState('100');
  const [isPrep, setIsPrep] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const haveNum = Number(have);
  const priceRs = parseRs(price);
  const warnBase = warn.trim() ? toBase(warn, kind.factor) : null;
  const valid =
    name.trim().length > 0 &&
    Number(yieldPct) > 0 &&
    Number(yieldPct) <= 100 &&
    (!have.trim() || (haveNum > 0 && priceRs !== null)) &&
    (!warn.trim() || warnBase !== null);

  const create = useMutation({
    mutationFn: () =>
      api('/inventory/ingredients', {
        method: 'POST',
        body: {
          name: name.trim(),
          baseUom: kind.base,
          purchaseUom: kind.unit,
          purchaseToBase: kind.factor,
          yieldBps: Math.round(Number(yieldPct) * 100),
          isPrep,
          ...(category.trim() ? { category: category.trim() } : {}),
          ...(warnBase !== null ? { reorderLevel: warnBase } : {}),
          ...(have.trim()
            ? { openingQty: haveNum, openingCostPaisaPerPurchase: priceRs ?? 0 }
            : {}),
        },
      }),
    onSuccess: () => {
      toast(t('stockUi.itemAdded', { name: name.trim() }));
      onDone();
      onClose();
    },
    onError: setError,
  });

  return (
    <Modal
      title={t('stockPage.newIngredient')}
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary"
            disabled={!valid || create.isPending}
            onClick={() => create.mutate()}
          >
            {t('stockPage.create')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('stockPage.name')}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('stockUi.namePlaceholder')}
            autoFocus
          />
        </Field>

        <fieldset className="space-y-2">
          <legend className="label">{t('stockUi.howBought')}</legend>
          <div className="grid grid-cols-2 gap-2">
            {KINDS.map((k) => (
              <button
                key={k.key}
                type="button"
                aria-pressed={kind.key === k.key}
                onClick={() => setKind(k)}
                className={`min-h-14 rounded-xl border-2 px-3 py-2 text-start transition ${kind.key === k.key ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}
              >
                <span className="block font-semibold">{t(`stockUi.kind_${k.key}`)}</span>
                <span className="block text-xs text-slate-600">
                  {t(`stockUi.kind_${k.key}_eg`)}
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="rounded-xl bg-slate-50 p-3">
          <p className="mb-2 text-sm font-semibold text-slate-700">{t('stockUi.haveNow')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`${t('stockUi.quantity')} (${kind.unit})`}>
              <input
                className="input"
                inputMode="decimal"
                value={have}
                onChange={(e) => setHave(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockPage.openingQty')}
              />
            </Field>
            <Field label={t('stockUi.priceFor', { unit: kind.unit })}>
              <input
                className="input"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockUi.openingPrice')}
              />
            </Field>
          </div>
          <p className="hint mt-2">{t('stockUi.haveHint')}</p>
        </div>

        <Field label={t('stockUi.warnBelow', { unit: kind.unit })}>
          <input
            className="input"
            inputMode="decimal"
            value={warn}
            onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
            aria-label={t('stockPage.reorder')}
          />
        </Field>

        <button
          type="button"
          className="flex items-center gap-1 text-sm font-semibold text-slate-600"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <Icon name={more ? 'chevronDown' : 'chevronRight'} size={16} data-flip />
          {t('stockUi.moreOptions')}
        </button>
        {more && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3">
            <Field label={t('stockPage.category')}>
              <input
                className="input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder={t('stockUi.categoryPlaceholder')}
              />
            </Field>
            {recipes && (
              <>
                <Field label={t('stockPage.yield')}>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={yieldPct}
                    onChange={(e) => setYieldPct(e.target.value.replace(/[^\d.]/g, ''))}
                  />
                </Field>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={isPrep}
                    onChange={(e) => setIsPrep(e.target.checked)}
                  />
                  {t('stockPage.isPrep')}
                </label>
              </>
            )}
          </div>
        )}
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}

// ───────────────────────────── stock in (a purchase) ─────────────────────────────

const SOURCES = ['DRAWER_CASH', 'OWNER_CASH', 'BANK'] as const;

/** "I bought this": one tap from the stock list. A purchase of several things is on the Purchases tab. */
export function StockInDialog({
  ingredients,
  suppliers,
  initial,
  canPay,
  onClose,
  onDone,
}: {
  ingredients: Ingredient[];
  suppliers: Supplier[];
  initial?: Ingredient | null;
  canPay: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [id, setId] = useState(initial?.id ?? '');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState(initial ? fromBase(pricePerPurchaseUnit(initial), 100) : '');
  const [supplierId, setSupplierId] = useState('');
  const [payNow, setPayNow] = useState(false);
  const [source, setSource] = useState<(typeof SOURCES)[number]>('BANK');
  const [error, setError] = useState<unknown>(null);
  const key = useRef(newKey());
  const item = ingredients.find((i) => i.id === id);
  const q = Number(qty);
  const typed = parseRs(price);
  const unit = price.trim() === '' ? (item ? pricePerPurchaseUnit(item) : 0) : typed;
  const total = item && q > 0 && unit !== null ? Math.round(q * unit) : 0;
  const valid = !!item && q > 0 && unit !== null;

  const post = useMutation({
    mutationFn: () =>
      api('/purchases', {
        method: 'POST',
        body: {
          ...(supplierId ? { supplierId } : {}),
          lines: [{ ingredientId: id, qty: q, unitCostPaisa: unit ?? 0 }],
          ...(canPay && payNow && total > 0 ? { payment: { amountPaisa: total, source } } : {}),
        },
        headers: { 'idempotency-key': key.current },
      }),
    onSuccess: () => {
      toast(
        t('stockUi.boughtOk', {
          qty: `${qty} ${item?.purchaseUom ?? ''}`,
          name: item?.name ?? '',
        }),
      );
      onDone();
      onClose();
    },
    onError: setError,
  });

  return (
    <Modal
      title={t('stockUi.stockIn')}
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-lg font-semibold" data-testid="stockin-total">
            {t('purchasePage.total')}: {ltr(formatRs(total))}
          </span>
          <button
            className="btn-primary"
            disabled={!valid || post.isPending}
            onClick={() => post.mutate()}
          >
            {t('stockUi.addToStock')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('stockPage.ingredient')}>
          <select
            className="input"
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              const next = ingredients.find((i) => i.id === e.target.value);
              if (next && !price) setPrice(fromBase(pricePerPurchaseUnit(next), 100));
            }}
            autoFocus={!initial}
          >
            <option value="">{t('stockUi.choose')}</option>
            {ingredients.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.purchaseUom})
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`${t('stockUi.howMuch')} (${item?.purchaseUom ?? '...'})`}>
            <input
              className="input"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('purchasePage.qty')}
              autoFocus={!!initial}
            />
          </Field>
          <Field label={t('stockUi.priceFor', { unit: item?.purchaseUom ?? '...' })}>
            <input
              className="input"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('purchasePage.unitCost')}
            />
          </Field>
        </div>
        <Field label={t('purchasePage.supplier')}>
          <select
            className="input"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
          >
            <option value="">{t('purchasePage.noSupplier')}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        {canPay && (
          <div className="space-y-2 rounded-xl bg-slate-50 p-3">
            <label className="flex items-center gap-3">
              <Toggle on={payNow} label={t('stockUi.paidNow')} onChange={setPayNow} />
              <span className="font-medium">{t('stockUi.paidNow')}</span>
            </label>
            {payNow ? (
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
            ) : (
              <p className="hint">{t('stockUi.owedHint')}</p>
            )}
          </div>
        )}
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}

// ───────────────────────────── wastage and staff meals ─────────────────────────────

const REASONS = ['SPOILAGE', 'OVERCOOK', 'DROPPED', 'EXPIRED', 'OTHER'] as const;

type HowOut = 'USAGE' | 'WASTAGE' | 'STAFF_MEAL';

/** Taking stock out by hand: used in the kitchen, wasted (with a reason) or eaten by the staff. */
export function WasteDialog({
  ingredients,
  initial,
  onClose,
  onDone,
}: {
  ingredients: Ingredient[];
  initial?: Ingredient | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [id, setId] = useState(initial?.id ?? '');
  const item = ingredients.find((i) => i.id === id);
  const units = item ? unitChoices(item.baseUom) : [];
  const [unitIx, setUnitIx] = useState(0);
  const [qty, setQty] = useState('');
  const [how, setHow] = useState<HowOut>('USAGE');
  const [reason, setReason] = useState<(typeof REASONS)[number]>('SPOILAGE');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const key = useRef(newKey());
  const base = item ? toBase(qty, units[unitIx]?.factor ?? 1) : null;

  const record = useMutation({
    mutationFn: () =>
      api('/inventory/wastage', {
        method: 'POST',
        body: {
          ingredientId: id,
          qty: base ?? 0,
          kind: how,
          ...(how === 'WASTAGE' ? { reasonCode: reason } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        headers: { 'idempotency-key': key.current },
      }),
    onSuccess: () => {
      toast(t('stockPage.recorded'));
      onDone();
      onClose();
    },
    onError: setError,
  });

  const hows: { key: HowOut; label: string }[] = [
    { key: 'USAGE', label: t('stockUi.howUsed') },
    { key: 'WASTAGE', label: t('stockUi.howWasted') },
    { key: 'STAFF_MEAL', label: t('stockPage.staffMeal') },
  ];

  return (
    <Modal
      title={t('stockUi.useOrWaste')}
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary"
            disabled={!item || !base || base <= 0 || record.isPending}
            onClick={() => record.mutate()}
          >
            {t('stockPage.record')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="seg w-full" role="group" aria-label={t('stockUi.howOut')}>
          {hows.map((h) => (
            <button
              key={h.key}
              className="seg-item flex-1"
              aria-pressed={how === h.key}
              onClick={() => setHow(h.key)}
            >
              {h.label}
            </button>
          ))}
        </div>
        <Field label={t('stockPage.ingredient')}>
          <select
            className="input"
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              setUnitIx(0);
            }}
            autoFocus={!initial}
          >
            <option value="">{t('stockUi.choose')}</option>
            {ingredients.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} - {displayQty(i.onHand, i.baseUom)}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label={t('stockPage.qty')}>
              <input
                className="input"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ''))}
                autoFocus={!!initial}
              />
            </Field>
          </div>
          {units.length > 0 && (
            <div className="seg" role="group" aria-label={t('stockUi.unit')}>
              {units.map((u, n) => (
                <button
                  key={u.label}
                  className="seg-item"
                  aria-pressed={unitIx === n}
                  onClick={() => setUnitIx(n)}
                >
                  {u.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {how === 'WASTAGE' && (
          <fieldset className="space-y-2">
            <legend className="label">{t('stockPage.reason')}</legend>
            <div className="flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <button
                  key={r}
                  className="seg-item border border-slate-300 bg-white"
                  aria-pressed={reason === r}
                  onClick={() => setReason(r)}
                >
                  {t(`stockPage.${r === 'OVERCOOK' ? 'overcook' : r.toLowerCase()}`)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <Field label={t('stockPage.note')}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}

// ───────────────────────────── one ingredient: history and editing ─────────────────────────────

interface Movement {
  id: string;
  kind: string;
  qty: string;
  reasonCode: string | null;
  note: string | null;
  createdAt: string;
}

export function ItemDialog({
  item,
  canWrite,
  startEditing = false,
  onClose,
  onDone,
  onStockIn,
  onWaste,
}: {
  item: Ingredient;
  /** open straight on the edit form (the Edit button of the list) */
  startEditing?: boolean;
  canWrite: boolean;
  onClose: () => void;
  onDone: () => void;
  onStockIn: () => void;
  onWaste: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(startEditing && canWrite);
  const history = useQuery({
    queryKey: ['movements', item.id],
    queryFn: async () =>
      (await api<{ items: Movement[] }>(`/inventory/movements?ingredientId=${item.id}&limit=30`))
        .items,
  });
  const state = stockState(item);
  const perUnit = costPerUnitPaisa(item.avgCostPerBase, item.baseUom);

  if (editing)
    return (
      <EditItem
        item={item}
        onClose={() => setEditing(false)}
        onDone={() => {
          onDone();
          setEditing(false);
          onClose();
        }}
      />
    );
  return (
    <Modal
      title={item.name}
      size="lg"
      onClose={onClose}
      footer={
        canWrite ? (
          <>
            <button className="btn-secondary me-auto" onClick={() => setEditing(true)}>
              <Icon name="edit" size={18} />
              {t('admin.edit')}
            </button>
            <button className="btn-secondary" onClick={onWaste}>
              {t('stockUi.waste')}
            </button>
            <button className="btn-primary" onClick={onStockIn}>
              <Icon name="plus" size={18} />
              {t('stockUi.stockIn')}
            </button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="micro">{t('stockPage.onHand')}</div>
            <div
              className={`money mt-1 text-xl font-semibold ${state === 'OUT' ? 'text-rose-700' : state === 'LOW' ? 'text-amber-700' : ''}`}
            >
              {ltr(displayQty(item.onHand, item.baseUom))}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="micro">{t('stockUi.pricePer', { unit: priceUnit(item.baseUom) })}</div>
            <div className="money mt-1 text-xl font-semibold">{ltr(formatRs(perUnit))}</div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="micro">{t('stockPage.value')}</div>
            <div className="money mt-1 text-xl font-semibold">
              {ltr(formatRs(item.stockValuePaisa))}
            </div>
          </div>
        </div>

        <section>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
            {t('stockUi.history')}
          </h3>
          {history.isPending ? (
            <p className="text-slate-500">...</p>
          ) : (history.data ?? []).length === 0 ? (
            <p className="text-slate-500">{t('stockUi.noHistory')}</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {(history.data ?? []).map((m) => {
                const n = Number(m.qty);
                return (
                  <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                    <span
                      className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${n >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}
                    >
                      {n >= 0 ? '+' : '-'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {t(`stockUi.kind.${m.kind}`, { defaultValue: m.kind })}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {new Date(m.createdAt).toLocaleString([], {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {m.reasonCode && m.kind === 'WASTAGE'
                          ? ` - ${m.reasonCode.toLowerCase()}`
                          : ''}
                        {m.note ? ` - ${m.note}` : ''}
                      </span>
                    </span>
                    <span
                      className={`money font-semibold ${n >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}
                    >
                      {ltr(`${n >= 0 ? '+' : '-'}${displayQty(Math.abs(n), item.baseUom)}`)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}

/**
 * Name, category, when to warn, and switching an ingredient off. Its unit and the stock already counted are not
 * editable: every movement is on record, and changing them would rewrite history. It is never deleted for the same reason.
 */
function EditItem({
  item,
  onClose,
  onDone,
}: {
  item: Ingredient;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const unit = unitChoices(item.baseUom)[0]!;
  const [name, setName] = useState(item.name);
  const [nameUr, setNameUr] = useState(item.nameUr ?? '');
  const [category, setCategory] = useState(item.category ?? '');
  const [warn, setWarn] = useState(
    item.reorderLevel === null ? '' : fromBase(item.reorderLevel, unit.factor),
  );
  const [active, setActive] = useState(item.isActive);
  const [error, setError] = useState<unknown>(null);
  const warnBase = warn.trim() ? toBase(warn, unit.factor) : null;
  const save = useMutation({
    mutationFn: () =>
      api(`/inventory/ingredients/${item.id}`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          nameUr: nameUr.trim() || null,
          category: category.trim() || null,
          reorderLevel: warnBase,
          isActive: active,
        },
      }),
    onSuccess: () => {
      toast(t('stockPage.saved'));
      onDone();
    },
    onError: setError,
  });
  return (
    <Modal
      title={`${t('admin.edit')}: ${item.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary"
            disabled={save.isPending || !name.trim() || (warn.trim() !== '' && warnBase === null)}
            onClick={() => save.mutate()}
          >
            {t('admin.save')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('stockPage.name')}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        <Field label={t('admin.menuPage.nameUr')}>
          <input
            className="input"
            dir="rtl"
            value={nameUr}
            onChange={(e) => setNameUr(e.target.value)}
          />
        </Field>
        <Field label={t('stockPage.category')}>
          <input className="input" value={category} onChange={(e) => setCategory(e.target.value)} />
        </Field>
        <Field label={t('stockUi.warnBelow', { unit: unit.label })}>
          <input
            className="input"
            inputMode="decimal"
            value={warn}
            onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
            aria-label={t('stockPage.reorder')}
          />
        </Field>
        <label className="flex items-center gap-3">
          <Toggle on={active} label={t('admin.active')} onChange={setActive} />
          <span>{t('admin.active')}</span>
        </label>
        <p className="hint">{t('stockPage.editHint')}</p>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}
