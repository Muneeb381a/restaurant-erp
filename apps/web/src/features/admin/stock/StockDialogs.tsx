import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { formatRs, ltr, parseRs } from '../../../lib/money';
import { STOCK_CATALOG, searchCatalog, type CatalogItem } from '../../../lib/stock-catalog';
import {
  displayQty,
  fromBase,
  plural,
  priceLabel,
  stockState,
  toBase,
  unitsFor,
  displayStock,
  itemsForSupplier,
  type BaseUom,
  type UnitChoice,
} from '../../../lib/stock-units';
import type { Ingredient, Supplier } from '../../../lib/types';
import { ErrorText, Field, Toggle } from '../ui';
import { useStockCategories } from './useCategories';

const newKey = (): string => `ui-${crypto.randomUUID()}`;

/** What a purchase of this ingredient is counted in, and its price per that unit (paisa). */
export const pricePerPurchaseUnit = (i: Ingredient): number =>
  Math.round(Number(i.avgCostPerBase) * Number(i.purchaseToBase));

// ───────────────────────────── a new ingredient ─────────────────────────────

const PACK_NAMES = ['packet', 'carton', 'bottle', 'box', 'bag', 'tin', 'dozen'] as const;
const MEASURES: BaseUom[] = ['g', 'ml', 'pcs'];

/**
 * Making an item takes a few taps: pick it from the common list (or type it), pick its category, say what it is
 * measured by and how it is bought (by the kg, or in packets / cartons / bottles of a size), what is on the shelf now,
 * and when to warn. Everything else is tucked away.
 */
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
  const categories = useStockCategories();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  /** a category that does not exist yet (picked from the common list, or typed here): the server makes it */
  const [categoryName, setCategoryName] = useState('');
  const [adding, setAdding] = useState(false);
  const [measure, setMeasure] = useState<BaseUom>('g');
  const [inPacks, setInPacks] = useState(false);
  const [packLabel, setPackLabel] = useState('packet');
  const [packSize, setPackSize] = useState('');
  const [have, setHave] = useState('');
  const [price, setPrice] = useState('');
  const [warn, setWarn] = useState('');
  const [showList, setShowList] = useState(false);
  const [more, setMore] = useState(false);
  const [yieldPct, setYieldPct] = useState('100');
  const [isPrep, setIsPrep] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const cats = (categories.data ?? []).filter((c) => c.isActive);
  const suggestions = searchCatalog(name).filter(
    (c) => c.name.toLowerCase() !== name.trim().toLowerCase(),
  );

  // what one shop unit is: kg / litre / piece, or the pack and how much it holds
  const size = Number(packSize);
  const unit: UnitChoice | null = inPacks
    ? packLabel.trim() && size > 1
      ? { label: packLabel.trim(), factor: size }
      : null
    : {
        label: measure === 'g' ? 'kg' : measure === 'ml' ? 'litre' : 'piece',
        factor: measure === 'pcs' ? 1 : 1000,
      };
  const contentUnit = measure === 'pcs' ? t('stockUi.pieces') : measure;

  const haveNum = Number(have);
  const priceRs = parseRs(price);
  const warnBase = warn.trim() && unit ? toBase(warn, unit.factor) : null;
  const valid =
    name.trim().length > 0 &&
    unit !== null &&
    Number(yieldPct) > 0 &&
    Number(yieldPct) <= 100 &&
    (!have.trim() || (haveNum > 0 && priceRs !== null)) &&
    (!warn.trim() || warnBase !== null);

  const pick = (c: CatalogItem): void => {
    setName(c.name);
    setMeasure(c.measure);
    setInPacks(!!c.pack);
    if (c.pack) {
      setPackLabel(c.pack.label);
      setPackSize(String(c.pack.size));
    }
    const existing = cats.find((x) => x.name.toLowerCase() === c.category.toLowerCase());
    setCategoryId(existing?.id ?? '');
    setCategoryName(existing ? '' : c.category);
    setShowList(false);
  };

  const create = useMutation({
    mutationFn: () =>
      api('/inventory/ingredients', {
        method: 'POST',
        body: {
          name: name.trim(),
          baseUom: measure,
          purchaseUom: unit!.label,
          purchaseToBase: unit!.factor,
          yieldBps: Math.round(Number(yieldPct) * 100),
          isPrep,
          ...(categoryId
            ? { categoryId }
            : categoryName.trim()
              ? { category: categoryName.trim() }
              : {}),
          ...(warnBase !== null ? { reorderLevel: warnBase } : {}),
          ...(have.trim()
            ? { openingQty: haveNum, openingCostPaisaPerPurchase: priceRs ?? 0 }
            : {}),
        },
      }),
    onSuccess: async () => {
      toast(t('stockUi.itemAdded', { name: name.trim() }));
      await qc.invalidateQueries({ queryKey: ['stock-categories'] });
      onDone();
      onClose();
    },
    onError: setError,
  });
  const usual = useMutation({
    mutationFn: () => api('/inventory/categories/suggested', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stock-categories'] }),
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
      <div className="space-y-5">
        <div className="space-y-2">
          <Field label={t('stockPage.name')}>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('stockUi.namePlaceholder')}
              autoFocus
            />
          </Field>
          {suggestions.length > 0 && (
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={t('stockUi.suggestions')}
            >
              {suggestions.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className="chip-info min-h-9 cursor-pointer px-3"
                  onClick={() => pick(c)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="flex items-center gap-1 text-sm font-semibold text-emerald-800"
            aria-expanded={showList}
            onClick={() => setShowList(!showList)}
          >
            <Icon name={showList ? 'chevronDown' : 'chevronRight'} size={16} data-flip />
            {t('stockUi.pickFromList')}
          </button>
          {showList && (
            <div className="max-h-60 space-y-3 overflow-auto rounded-xl border border-slate-200 p-3">
              {[...new Set(STOCK_CATALOG.map((c) => c.category))].map((cat) => (
                <div key={cat}>
                  <div className="micro mb-1">{cat}</div>
                  <div className="flex flex-wrap gap-2">
                    {STOCK_CATALOG.filter((c) => c.category === cat).map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        className="seg-item border border-slate-300 bg-white"
                        onClick={() => pick(c)}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <fieldset className="space-y-2">
          <legend className="label">{t('stockUi.categoryLabel')}</legend>
          {cats.length === 0 && !categoryName ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn-secondary"
                disabled={usual.isPending}
                onClick={() => usual.mutate()}
              >
                {t('stockUi.addUsual')}
              </button>
              <span className="hint">{t('stockUi.orTypeOne')}</span>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {cats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="seg-item border border-slate-300 bg-white"
                  aria-pressed={categoryId === c.id}
                  onClick={() => {
                    setCategoryId(categoryId === c.id ? '' : c.id);
                    setCategoryName('');
                  }}
                >
                  {c.name}
                </button>
              ))}
              {categoryName && (
                <button
                  type="button"
                  className="seg-item border border-slate-300 bg-white"
                  aria-pressed
                  onClick={() => setCategoryName('')}
                >
                  {categoryName}
                </button>
              )}
            </div>
          )}
          {adding ? (
            <input
              className="input"
              autoFocus
              maxLength={40}
              placeholder={t('stockUi.newCategoryPlaceholder')}
              aria-label={t('stockUi.newCategory')}
              value={categoryName}
              onChange={(e) => {
                setCategoryName(e.target.value);
                setCategoryId('');
              }}
            />
          ) : (
            <button
              type="button"
              className="text-sm font-semibold text-emerald-800"
              onClick={() => setAdding(true)}
            >
              + {t('stockUi.newCategory')}
            </button>
          )}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="label">{t('stockUi.measuredBy')}</legend>
          <div className="grid grid-cols-3 gap-2">
            {MEASURES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={measure === m}
                onClick={() => setMeasure(m)}
                className={`min-h-14 rounded-xl border-2 px-2 py-2 text-start transition ${measure === m ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}
              >
                <span className="block font-semibold">{t(`stockUi.measure_${m}`)}</span>
                <span className="block text-xs text-slate-600">{t(`stockUi.measure_${m}_eg`)}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="label">{t('stockUi.howBought')}</legend>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={!inPacks}
              onClick={() => setInPacks(false)}
              className={`min-h-12 rounded-xl border-2 px-3 py-2 text-start font-semibold transition ${!inPacks ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              {t(`stockUi.buyPlain_${measure}`)}
            </button>
            <button
              type="button"
              aria-pressed={inPacks}
              onClick={() => setInPacks(true)}
              className={`min-h-12 rounded-xl border-2 px-3 py-2 text-start font-semibold transition ${inPacks ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              {t('stockUi.buyPack')}
            </button>
          </div>
          {inPacks && (
            <div className="space-y-3 rounded-xl bg-slate-50 p-3">
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('stockUi.packName')}>
                {PACK_NAMES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="seg-item border border-slate-300 bg-white"
                    aria-pressed={packLabel === p}
                    onClick={() => {
                      setPackLabel(p);
                      if (p === 'dozen' && measure === 'pcs') setPackSize('12');
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('stockUi.packName')}>
                  <input
                    className="input"
                    value={packLabel}
                    maxLength={20}
                    onChange={(e) => setPackLabel(e.target.value)}
                  />
                </Field>
                <Field
                  label={t('stockUi.packHolds', { pack: packLabel || '...', unit: contentUnit })}
                >
                  <input
                    className="input"
                    inputMode="decimal"
                    value={packSize}
                    onChange={(e) => setPackSize(e.target.value.replace(/[^\d.]/g, ''))}
                    aria-label={t('stockUi.packSize')}
                  />
                </Field>
              </div>
              {packSize !== '' && size <= 1 && (
                <p className="text-sm text-rose-700">{t('stockUi.packSizeHint')}</p>
              )}
            </div>
          )}
        </fieldset>

        <div className="rounded-xl bg-slate-50 p-3">
          <p className="mb-2 text-sm font-semibold text-slate-700">{t('stockUi.haveNow')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`${t('stockUi.quantity')} (${unit ? plural(unit.label, 2) : '...'})`}>
              <input
                className="input"
                inputMode="decimal"
                value={have}
                onChange={(e) => setHave(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockPage.openingQty')}
              />
            </Field>
            <Field label={t('stockUi.priceFor', { unit: unit?.label ?? '...' })}>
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

        <Field label={t('stockUi.warnBelow', { unit: unit ? plural(unit.label, 2) : '...' })}>
          <input
            className="input"
            inputMode="decimal"
            value={warn}
            onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
            aria-label={t('stockPage.reorder')}
          />
        </Field>

        {recipes && (
          <>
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
              </div>
            )}
          </>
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
  const supplier = suppliers.find((x) => x.id === supplierId);
  // buying from a supplier: offer what it supplies (and the item already chosen, so it never disappears)
  const offered = itemsForSupplier(ingredients, supplier?.categoryIds, false);
  const options = item && !offered.some((o) => o.id === item.id) ? [...offered, item] : offered;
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
            {options.map((i) => (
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
  const units = item ? unitsFor(item) : [];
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
                {i.name} - {displayStock(i).main}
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
  const price = priceLabel(item);
  const stockText = displayStock(item);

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
              {ltr(stockText.main)}
              {stockText.sub && (
                <span className="block text-xs font-normal text-slate-500">
                  {ltr(stockText.sub)}
                </span>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="micro">{t('stockUi.pricePer', { unit: price.unit })}</div>
            <div className="money mt-1 text-xl font-semibold">{ltr(formatRs(price.paisa))}</div>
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
 * Name, category, when to warn, and deleting. Its unit and the stock already counted are not editable: every movement
 * is on record, and changing them would rewrite history. "Delete" switches it off and hides it from every list (the
 * history and old reports stay, and it can be brought back from "Deleted items").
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
  const categories = useStockCategories();
  const unit = unitsFor(item)[0]!;
  const [name, setName] = useState(item.name);
  const [nameUr, setNameUr] = useState(item.nameUr ?? '');
  const [categoryId, setCategoryId] = useState(item.categoryId ?? '');
  const [warn, setWarn] = useState(
    item.reorderLevel === null ? '' : fromBase(item.reorderLevel, unit.factor),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const warnBase = warn.trim() ? toBase(warn, unit.factor) : null;
  const save = useMutation({
    mutationFn: () =>
      api(`/inventory/ingredients/${item.id}`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          nameUr: nameUr.trim() || null,
          categoryId: categoryId || null,
          reorderLevel: warnBase,
        },
      }),
    onSuccess: () => {
      toast(t('stockPage.saved'));
      onDone();
    },
    onError: setError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/inventory/ingredients/${item.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast(t('stockUi.deleted', { name: item.name }));
      onDone();
    },
    onError: (e) => {
      setConfirmDelete(false);
      setError(e);
    },
  });
  const cats = (categories.data ?? []).filter((c) => c.isActive || c.id === categoryId);

  if (confirmDelete)
    return (
      <Modal
        title={t('stockUi.deleteTitle', { name: item.name })}
        size="sm"
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </button>
            <button
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t('admin.delete')}
            </button>
          </>
        }
      >
        <div className="space-y-2 text-slate-700">
          <p>{t('stockUi.deleteBody')}</p>
          {Number(item.onHand) > 0 && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              {t('stockUi.deleteStillHas', { qty: displayStock(item).main })}
            </p>
          )}
        </div>
      </Modal>
    );

  return (
    <Modal
      title={`${t('admin.edit')}: ${item.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn-danger-quiet me-auto" onClick={() => setConfirmDelete(true)}>
            <Icon name="trash" size={18} />
            {t('admin.delete')}
          </button>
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
        <fieldset className="space-y-2">
          <legend className="label">{t('stockUi.categoryLabel')}</legend>
          <div className="flex flex-wrap gap-2">
            {cats.map((c) => (
              <button
                key={c.id}
                type="button"
                className="seg-item border border-slate-300 bg-white"
                aria-pressed={categoryId === c.id}
                onClick={() => setCategoryId(categoryId === c.id ? '' : c.id)}
              >
                {c.name}
              </button>
            ))}
            {cats.length === 0 && <span className="hint">{t('stockUi.noCategories')}</span>}
          </div>
        </fieldset>
        <Field label={t('stockUi.warnBelow', { unit: unit.label })}>
          <input
            className="input"
            inputMode="decimal"
            value={warn}
            onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
            aria-label={t('stockPage.reorder')}
          />
        </Field>
        <p className="hint">{t('stockPage.editHint')}</p>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}
