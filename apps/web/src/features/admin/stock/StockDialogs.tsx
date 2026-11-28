import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { formatRs, ltr, parseRs } from '../../../lib/money';
import type { CatalogItem } from '../../../lib/stock-catalog';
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
import { ErrorText, Toggle } from '../ui';
import { ItemPicker } from './ItemPicker';
import { NameCombobox } from './NameCombobox';
import { useIngredients } from './useIngredients';
import { useStockCategories } from './useCategories';

const newKey = (): string => `ui-${crypto.randomUUID()}`;

/** What a purchase of this ingredient is counted in, and its price per that unit (paisa). */
export const pricePerPurchaseUnit = (i: Ingredient): number => i.pricePaisa;

// ───────────────────────────── a new item ─────────────────────────────

const SINGLE_NAMES = ['piece', 'bottle', 'can', 'box', 'roll', 'bun'] as const;
const PACKET_NAMES = ['packet', 'bag', 'tin', 'jar', 'sachet'] as const;
const BULK_NAMES = ['carton', 'box', 'crate', 'case', 'dozen'] as const;
type CountKind = 'kg' | 'litre' | 'piece' | 'packet' | 'dozen';
const COUNT_KINDS: CountKind[] = ['kg', 'litre', 'piece', 'packet', 'dozen'];

/** A titled card of a form: what it is about in a line, then its controls. */
export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <header>
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        {hint && <p className="mt-0.5 text-sm text-slate-500">{hint}</p>}
      </header>
      {children}
    </section>
  );
}

/**
 * Adding an item. The item is COUNTED and PRICED PER SINGLE UNIT: a bottle, a kilo, a packet. If it comes in a carton, the
 * carton is only a helper for typing how much came in. Choosing a common item from the name's drop-down fills everything.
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
  const all = useIngredients();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  /** a category that does not exist yet (from the common list): the server makes it */
  const [categoryName, setCategoryName] = useState('');
  const [kind, setKind] = useState<CountKind>('kg');
  const [single, setSingle] = useState('piece');
  const [packLabel, setPackLabel] = useState('packet');
  const [packSize, setPackSize] = useState('');
  const [packContent, setPackContent] = useState<BaseUom>('g');
  const [hasBulk, setHasBulk] = useState(false);
  const [bulkLabel, setBulkLabel] = useState('carton');
  const [bulkSize, setBulkSize] = useState('');
  const [price, setPrice] = useState('');
  const [have, setHave] = useState('');
  const [warn, setWarn] = useState('');
  const [yieldPct, setYieldPct] = useState('100');
  const [isPrep, setIsPrep] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const cats = (categories.data ?? []).filter((c) => c.isActive);
  const inUse = new Set(
    (all.data ?? []).filter((i) => i.isActive).map((i) => i.name.toLowerCase()),
  );

  // what one counted unit is, and what the stock is stored in
  const size = Number(packSize);
  const measure: BaseUom =
    kind === 'kg' ? 'g' : kind === 'litre' ? 'ml' : kind === 'packet' ? packContent : 'pcs';
  const unit: UnitChoice | null =
    kind === 'kg'
      ? { label: 'kg', factor: 1000 }
      : kind === 'litre'
        ? { label: 'litre', factor: 1000 }
        : kind === 'dozen'
          ? { label: 'dozen', factor: 12 }
          : kind === 'piece'
            ? { label: single.trim() || 'piece', factor: 1 }
            : packLabel.trim() && size > 1
              ? { label: packLabel.trim(), factor: size }
              : null;
  const bulkN = Number(bulkSize);
  const bulkOk = !hasBulk || (bulkLabel.trim() !== '' && bulkN > 1);
  const bulkAllowed = kind !== 'dozen';

  const haveNum = Number(have);
  const priceRs = parseRs(price);
  const warnBase = warn.trim() && unit ? toBase(warn, unit.factor) : null;
  const valid =
    name.trim().length > 0 &&
    unit !== null &&
    bulkOk &&
    Number(yieldPct) > 0 &&
    Number(yieldPct) <= 100 &&
    (price.trim() === '' || priceRs !== null) &&
    (!have.trim() || haveNum > 0) &&
    (!warn.trim() || warnBase !== null);

  const pick = (c: CatalogItem): void => {
    setName(c.name);
    if (c.pack) {
      setKind('packet');
      setPackLabel(c.pack.label);
      setPackSize(String(c.pack.size));
      setPackContent(c.measure);
    } else if (c.measure === 'g') setKind('kg');
    else if (c.measure === 'ml') setKind('litre');
    else {
      setKind('piece');
      setSingle(c.unit ?? 'piece');
    }
    setHasBulk(!!c.bulk);
    if (c.bulk) {
      setBulkLabel(c.bulk.label);
      setBulkSize(String(c.bulk.size));
    }
    const existing = cats.find((x) => x.name.toLowerCase() === c.category.toLowerCase());
    setCategoryId(existing?.id ?? '');
    setCategoryName(existing ? '' : c.category);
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
          ...(hasBulk && bulkAllowed ? { bulkLabel: bulkLabel.trim(), bulkSize: bulkN } : {}),
          // the price is kept even when there is nothing on the shelf yet
          ...(priceRs !== null ? { pricePaisa: priceRs } : {}),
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

  const u = unit?.label ?? '...';
  const stockPaisa = haveNum > 0 && priceRs !== null ? Math.round(haveNum * priceRs) : null;

  return (
    <Modal
      title={t('stockPage.newIngredient')}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <p
            className="me-auto hidden min-w-0 flex-1 truncate text-sm text-slate-600 sm:block"
            aria-live="polite"
          >
            {stockPaisa !== null && ltr(t('stockUi.stockWorth', { value: formatRs(stockPaisa) }))}
          </p>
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
        <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
          <div className="block space-y-1.5">
            <span className="label">{t('stockPage.name')}</span>
            <NameCombobox
              value={name}
              onChange={setName}
              onPick={pick}
              label={t('stockPage.name')}
              placeholder={t('stockUi.namePlaceholder')}
              existing={inUse}
            />
          </div>
          <label className="block space-y-1.5">
            <span className="label">{t('stockUi.categoryLabel')}</span>
            <select
              className="input"
              value={categoryId || (categoryName ? '__new' : '')}
              onChange={(e) => {
                setCategoryId(e.target.value === '__new' ? '' : e.target.value);
                if (e.target.value !== '__new') setCategoryName('');
              }}
              aria-label={t('stockUi.categoryLabel')}
            >
              <option value="">{t('stockUi.noCategory')}</option>
              {categoryName && <option value="__new">{categoryName}</option>}
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Section title={t('stockUi.countedIn')} hint={t('stockUi.countedInHint')}>
            <div
              className="seg seg-strong flex w-full flex-wrap"
              role="group"
              aria-label={t('stockUi.countedIn')}
            >
              {COUNT_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="seg-item flex-1"
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k);
                    if (k === 'dozen') setHasBulk(false);
                  }}
                >
                  {t(`stockUi.count_${k}`)}
                </button>
              ))}
            </div>

            {kind === 'piece' && (
              <label className="block space-y-1.5">
                <span className="label">{t('stockUi.unitName')}</span>
                <input
                  className="input"
                  list="single-names"
                  value={single}
                  maxLength={20}
                  onChange={(e) => setSingle(e.target.value)}
                />
                <datalist id="single-names">
                  {SINGLE_NAMES.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </label>
            )}
            {kind === 'packet' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="label">{t('stockUi.packName')}</span>
                    <input
                      className="input"
                      list="packet-names"
                      value={packLabel}
                      maxLength={20}
                      onChange={(e) => setPackLabel(e.target.value)}
                    />
                    <datalist id="packet-names">
                      {PACKET_NAMES.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="label">{t('stockUi.packHoldsShort')}</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      value={packSize}
                      onChange={(e) => setPackSize(e.target.value.replace(/[^\d.]/g, ''))}
                      aria-label={t('stockUi.packSize')}
                    />
                  </label>
                </div>
                <div className="seg seg-strong" role="group" aria-label={t('stockUi.unit')}>
                  {(['g', 'ml', 'pcs'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="seg-item"
                      aria-pressed={packContent === m}
                      onClick={() => setPackContent(m)}
                    >
                      {m === 'pcs' ? t('stockUi.pieces') : m}
                    </button>
                  ))}
                </div>
                {packSize !== '' && size <= 1 && (
                  <p className="text-sm text-rose-700">{t('stockUi.packSizeHint')}</p>
                )}
              </div>
            )}

            {bulkAllowed && (
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <label className="flex items-center gap-3">
                  <Toggle on={hasBulk} label={t('stockUi.hasBulk')} onChange={setHasBulk} />
                  <span className="text-sm font-medium">{t('stockUi.hasBulk')}</span>
                </label>
                {hasBulk && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1.5">
                      <span className="label">{t('stockUi.bulkName')}</span>
                      <input
                        className="input"
                        list="bulk-names"
                        value={bulkLabel}
                        maxLength={20}
                        onChange={(e) => setBulkLabel(e.target.value)}
                      />
                      <datalist id="bulk-names">
                        {BULK_NAMES.map((n) => (
                          <option key={n} value={n} />
                        ))}
                      </datalist>
                    </label>
                    <label className="block space-y-1.5">
                      <span className="label">
                        {t('stockUi.bulkHolds', { unit: plural(u, 2) })}
                      </span>
                      <input
                        className="input"
                        inputMode="decimal"
                        value={bulkSize}
                        onChange={(e) => setBulkSize(e.target.value.replace(/[^\d.]/g, ''))}
                        aria-label={t('stockUi.bulkSize')}
                      />
                    </label>
                  </div>
                )}
                {hasBulk && bulkSize !== '' && bulkN <= 1 && (
                  <p className="text-sm text-rose-700">{t('stockUi.packSizeHint')}</p>
                )}
              </div>
            )}
          </Section>

          <Section title={t('stockUi.priceAndStock')} hint={t('stockUi.priceAndStockHint')}>
            <label className="block space-y-1.5">
              <span className="label">{t('stockUi.priceOfOne', { unit: u })}</span>
              <input
                className="input"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockUi.openingPrice')}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="label">{t('stockUi.howManyNow', { unit: plural(u, 2) })}</span>
              <input
                className="input"
                inputMode="decimal"
                value={have}
                onChange={(e) => setHave(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockPage.openingQty')}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="label">{t('stockUi.warnBelow', { unit: plural(u, 2) })}</span>
              <input
                className="input"
                inputMode="decimal"
                value={warn}
                onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockPage.reorder')}
              />
            </label>
            {recipes && (
              <details className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-slate-600">
                  {t('stockUi.moreOptions')}
                </summary>
                <div className="mt-3 space-y-3">
                  <label className="block space-y-1.5">
                    <span className="label">{t('stockPage.yield')}</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      value={yieldPct}
                      onChange={(e) => setYieldPct(e.target.value.replace(/[^\d.]/g, ''))}
                    />
                  </label>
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
              </details>
            )}
          </Section>
        </div>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}

// ───────────────────────────── stock in (a purchase) ─────────────────────────────

const SOURCES = ['DRAWER_CASH', 'OWNER_CASH', 'BANK'] as const;

/**
 * "I bought this": one tap from the stock list. The quantity can be typed in the unit the item is counted in (bottles) or in
 * its bulk pack (cartons); the price is always the price of ONE unit. A purchase of several things is on the Purchases tab.
 */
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
  const [unitIx, setUnitIx] = useState(0);
  // the price is typed by the person; left empty, the item's own price is used (it is shown as the hint)
  const [price, setPrice] = useState('');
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

  const units = item ? unitsFor(item) : [];
  const typedUnit = units[Math.min(unitIx, Math.max(units.length - 1, 0))];
  const known = item ? priceLabel(item) : null;
  const unitName = known?.unit ?? '...';
  const baseQty = item && typedUnit ? toBase(qty, typedUnit.factor) : null;
  // how many of the counted unit (the price's unit) this is
  const countedQty = item && baseQty !== null ? baseQty / Number(item.purchaseToBase) : 0;
  const typed = parseRs(price);
  const unitPaisa = price.trim() === '' ? (known?.paisa ?? 0) : typed;
  const total =
    item && countedQty > 0 && unitPaisa !== null ? Math.round(countedQty * unitPaisa) : 0;
  const valid = !!item && countedQty > 0 && unitPaisa !== null;
  const after =
    item && baseQty !== null
      ? displayStock({ ...item, onHand: Number(item.onHand) + baseQty })
      : null;

  const post = useMutation({
    mutationFn: () =>
      api('/purchases', {
        method: 'POST',
        body: {
          ...(supplierId ? { supplierId } : {}),
          lines: [{ ingredientId: id, qty: countedQty, unitCostPaisa: unitPaisa ?? 0 }],
          ...(canPay && payNow && total > 0 ? { payment: { amountPaisa: total, source } } : {}),
        },
        headers: { 'idempotency-key': key.current },
      }),
    onSuccess: () => {
      toast(
        t('stockUi.boughtOk', {
          qty: `${qty} ${typedUnit ? plural(typedUnit.label, Number(qty)) : ''}`,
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
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-lg font-semibold" data-testid="stockin-total">
            {total > 0 ? `${t('purchasePage.total')}: ${ltr(formatRs(total))}` : ''}
          </span>
          <button className="btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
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
        <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
          <div className="block space-y-1.5">
            <span className="label">{t('stockPage.ingredient')}</span>
            <ItemPicker
              items={options}
              value={id}
              onChange={(v) => {
                setId(v);
                setUnitIx(0);
              }}
              label={t('stockPage.ingredient')}
              autoFocus={!initial}
            />
          </div>
          <label className="block space-y-1.5">
            <span className="label">{t('purchasePage.supplier')}</span>
            <select
              className="input"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              aria-label={t('purchasePage.supplier')}
            >
              <option value="">{t('purchasePage.noSupplier')}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Section title={t('stockUi.whatCameIn')} hint={t('stockUi.pricePerOneHint')}>
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <label className="block space-y-1.5">
                <span className="label">{t('stockUi.howMuch')}</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={qty}
                  onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ''))}
                  aria-label={t('purchasePage.qty')}
                  autoFocus={!!initial}
                />
              </label>
              <select
                className="input w-32"
                value={Math.min(unitIx, Math.max(units.length - 1, 0))}
                onChange={(e) => setUnitIx(Number(e.target.value))}
                aria-label={t('stockUi.unit')}
                disabled={units.length <= 1}
              >
                {units.map((u, n) => (
                  <option key={u.label} value={n}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
            {typedUnit &&
              item &&
              typedUnit.factor !== Number(item.purchaseToBase) &&
              baseQty !== null && (
                <p className="-mt-2 text-sm text-slate-600" data-testid="stockin-equals">
                  = {ltr(displayStock({ ...item, onHand: baseQty }).main)}
                </p>
              )}
            <label className="block space-y-1.5">
              <span className="label">{t('stockUi.priceOfOne', { unit: unitName })}</span>
              <input
                className="input"
                inputMode="decimal"
                value={price}
                placeholder={known ? t('stockUi.lastPrice', { price: formatRs(known.paisa) }) : ''}
                onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('purchasePage.unitCost')}
              />
            </label>
          </Section>

          <div className="space-y-4">
            <Section title={t('stockUi.onTheShelf')}>
              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="micro">{t('stockUi.nowLabel')}</dt>
                  <dd className="money mt-1 text-lg font-semibold">
                    {item ? ltr(displayStock(item).main) : '-'}
                  </dd>
                </div>
                <div>
                  <dt className="micro">{t('stockUi.afterThis')}</dt>
                  <dd
                    className="money mt-1 text-lg font-semibold text-emerald-700"
                    data-testid="stockin-after"
                  >
                    {after ? ltr(after.main) : item ? ltr(displayStock(item).main) : '-'}
                  </dd>
                </div>
              </dl>
            </Section>
            {canPay && (
              <Section title={t('stockUi.payment')}>
                <label className="flex items-center gap-3">
                  <Toggle on={payNow} label={t('stockUi.paidNow')} onChange={setPayNow} />
                  <span className="text-sm font-medium">{t('stockUi.paidNow')}</span>
                </label>
                {payNow ? (
                  <select
                    className="input"
                    value={source}
                    onChange={(e) => setSource(e.target.value as (typeof SOURCES)[number])}
                    aria-label={t('purchasePage.source')}
                  >
                    {SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {t(`purchasePage.${s}`)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="hint">{t('stockUi.owedHint')}</p>
                )}
              </Section>
            )}
          </div>
        </div>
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
  const unit = units[Math.min(unitIx, Math.max(units.length - 1, 0))];
  const [qty, setQty] = useState('');
  const [how, setHow] = useState<HowOut>('USAGE');
  const [reason, setReason] = useState<(typeof REASONS)[number]>('SPOILAGE');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const key = useRef(newKey());
  const base = item && unit ? toBase(qty, unit.factor) : null;
  const left =
    item && base !== null
      ? displayStock({ ...item, onHand: Number(item.onHand) - base }).main
      : null;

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
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-sm text-slate-600" aria-live="polite">
            {left && t('stockUi.leftAfter', { qty: left })}
          </span>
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
        <div className="seg seg-strong w-full" role="group" aria-label={t('stockUi.howOut')}>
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
        <div className="grid gap-4 md:grid-cols-2">
          <Section title={t('stockUi.whichItem')}>
            <ItemPicker
              items={ingredients}
              value={id}
              onChange={(v) => {
                setId(v);
                setUnitIx(0);
              }}
              label={t('stockPage.ingredient')}
              autoFocus={!initial}
            />
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <label className="block space-y-1.5">
                <span className="label">{t('stockPage.qty')}</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={qty}
                  onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ''))}
                  autoFocus={!!initial}
                />
              </label>
              <select
                className="input w-32"
                value={Math.min(unitIx, Math.max(units.length - 1, 0))}
                onChange={(e) => setUnitIx(Number(e.target.value))}
                aria-label={t('stockUi.unit')}
                disabled={units.length <= 1}
              >
                {units.map((u, n) => (
                  <option key={u.label} value={n}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
          </Section>
          <Section title={how === 'WASTAGE' ? t('stockPage.reason') : t('stockPage.note')}>
            {how === 'WASTAGE' && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('stockPage.reason')}>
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
            )}
            <label className="block space-y-1.5">
              <span className="label">{t('stockPage.note')}</span>
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </Section>
        </div>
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
 * Name, category, price of one unit, when to warn, the bulk pack, and deleting. The unit and the stock already counted are
 * not editable: every movement is on record, and changing them would rewrite history. "Delete" switches the item off and
 * hides it from every list (history and old reports stay; it can be brought back from "Deleted items").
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
  const current = priceLabel(item);
  const [name, setName] = useState(item.name);
  const [nameUr, setNameUr] = useState(item.nameUr ?? '');
  const [categoryId, setCategoryId] = useState(item.categoryId ?? '');
  const [price, setPrice] = useState(current.paisa > 0 ? fromBase(current.paisa, 100) : '');
  const [warn, setWarn] = useState(
    item.reorderLevel === null ? '' : fromBase(item.reorderLevel, unit.factor),
  );
  const [bulkLabel, setBulkLabel] = useState(item.bulkLabel ?? '');
  const [bulkSize, setBulkSize] = useState(item.bulkSize ? fromBase(item.bulkSize, 1) : '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const warnBase = warn.trim() ? toBase(warn, unit.factor) : null;
  const priceRs = parseRs(price);
  const priceChanged = price.trim() !== '' && priceRs !== null && priceRs !== current.paisa;
  const bulkN = Number(bulkSize);
  const bulkBoth = bulkLabel.trim() !== '' && bulkN > 1;
  const bulkNone = bulkLabel.trim() === '' && bulkSize.trim() === '';
  const bulkOk = bulkBoth || bulkNone;
  const canBulk = item.baseUom !== 'pcs' || item.purchaseUom.toLowerCase() !== 'dozen';
  const save = useMutation({
    mutationFn: () =>
      api(`/inventory/ingredients/${item.id}`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          nameUr: nameUr.trim() || null,
          categoryId: categoryId || null,
          reorderLevel: warnBase,
          ...(priceChanged ? { pricePaisa: priceRs } : {}),
          ...(canBulk
            ? bulkBoth
              ? { bulkLabel: bulkLabel.trim(), bulkSize: bulkN }
              : { bulkLabel: null, bulkSize: null }
            : {}),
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
      size="lg"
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
            disabled={
              save.isPending ||
              !name.trim() ||
              !bulkOk ||
              (warn.trim() !== '' && warnBase === null) ||
              (price.trim() !== '' && priceRs === null)
            }
            onClick={() => save.mutate()}
          >
            {t('admin.save')}
          </button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Section title={t('stockUi.theItem')}>
          <label className="block space-y-1.5">
            <span className="label">{t('stockPage.name')}</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
          <label className="block space-y-1.5">
            <span className="label">{t('admin.menuPage.nameUr')}</span>
            <input
              className="input"
              dir="rtl"
              value={nameUr}
              onChange={(e) => setNameUr(e.target.value)}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="label">{t('stockUi.categoryLabel')}</span>
            <select
              className="input"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">{t('stockUi.noCategory')}</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </Section>
        <Section title={t('stockUi.priceAndStock')}>
          <label className="block space-y-1.5">
            <span className="label">{t('stockUi.priceOfOne', { unit: current.unit })}</span>
            <input
              className="input"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('stockUi.itemPrice')}
            />
            <span className="hint">
              {priceChanged && Number(item.onHand) > 0
                ? t('stockUi.priceWillChange', {
                    value: formatRs(
                      Math.round(
                        (Number(item.onHand) / Number(item.purchaseToBase)) * (priceRs ?? 0),
                      ),
                    ),
                  })
                : t('stockUi.priceEditHint', { unit: current.unit })}
            </span>
          </label>
          <label className="block space-y-1.5">
            <span className="label">
              {t('stockUi.warnBelow', { unit: plural(current.unit, 2) })}
            </span>
            <input
              className="input"
              inputMode="decimal"
              value={warn}
              onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('stockPage.reorder')}
            />
          </label>
          {canBulk && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="label">{t('stockUi.bulkName')}</span>
                <input
                  className="input"
                  value={bulkLabel}
                  maxLength={20}
                  placeholder={t('stockUi.bulkNone')}
                  onChange={(e) => setBulkLabel(e.target.value)}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="label">
                  {t('stockUi.bulkHolds', { unit: plural(current.unit, 2) })}
                </span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={bulkSize}
                  onChange={(e) => setBulkSize(e.target.value.replace(/[^\d.]/g, ''))}
                  aria-label={t('stockUi.bulkSize')}
                />
              </label>
            </div>
          )}
        </Section>
      </div>
      <div className="mt-4 space-y-2">
        <p className="hint">{t('stockPage.editHint')}</p>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}
