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
export const pricePerPurchaseUnit = (i: Ingredient): number => i.pricePaisa;

// ───────────────────────────── a new item ─────────────────────────────

const PACK_NAMES = ['packet', 'carton', 'bottle', 'box', 'bag', 'tin'] as const;
type CountKind = 'kg' | 'litre' | 'piece' | 'dozen' | 'pack';
const COUNT_KINDS: CountKind[] = ['kg', 'litre', 'piece', 'dozen', 'pack'];

/** A numbered step of a form: a big heading, then its controls. */
function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-3 text-lg font-semibold text-slate-900">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-base font-bold text-white">
          {n}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * Adding an item takes three answers: its name, how you count it (kilo, litre, piece, dozen or a pack such as a packet
 * or carton), and its price and how much there is now. Picking a common item (chicken masala, cola bottle) fills all of
 * it. Category, the warning level and the rest are optional. The price is saved even when there is no stock yet.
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
  /** a category that does not exist yet (from the common list): the server makes it */
  const [categoryName, setCategoryName] = useState('');
  const [kind, setKind] = useState<CountKind>('kg');
  const [packLabel, setPackLabel] = useState('packet');
  const [packSize, setPackSize] = useState('');
  const [packContent, setPackContent] = useState<BaseUom>('g');
  const [have, setHave] = useState('');
  const [price, setPrice] = useState('');
  const [warn, setWarn] = useState('');
  const [showList, setShowList] = useState(false);
  const [more, setMore] = useState(false);
  const [yieldPct, setYieldPct] = useState('100');
  const [isPrep, setIsPrep] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const cats = (categories.data ?? []).filter((c) => c.isActive);
  const suggestions = searchCatalog(name, 5).filter(
    (c) => c.name.toLowerCase() !== name.trim().toLowerCase(),
  );

  // what one shop unit is, and what the stock is stored in
  const size = Number(packSize);
  const measure: BaseUom =
    kind === 'kg' ? 'g' : kind === 'litre' ? 'ml' : kind === 'pack' ? packContent : 'pcs';
  const unit: UnitChoice | null =
    kind === 'kg'
      ? { label: 'kg', factor: 1000 }
      : kind === 'litre'
        ? { label: 'litre', factor: 1000 }
        : kind === 'piece'
          ? { label: 'piece', factor: 1 }
          : kind === 'dozen'
            ? { label: 'dozen', factor: 12 }
            : packLabel.trim() && size > 1
              ? { label: packLabel.trim(), factor: size }
              : null;

  const haveNum = Number(have);
  const priceRs = parseRs(price);
  const warnBase = warn.trim() && unit ? toBase(warn, unit.factor) : null;
  const valid =
    name.trim().length > 0 &&
    unit !== null &&
    Number(yieldPct) > 0 &&
    Number(yieldPct) <= 100 &&
    (price.trim() === '' || priceRs !== null) &&
    (!have.trim() || haveNum > 0) &&
    (!warn.trim() || warnBase !== null);

  const pick = (c: CatalogItem): void => {
    setName(c.name);
    if (c.pack) {
      if (c.pack.label === 'dozen' && c.measure === 'pcs' && c.pack.size === 12) setKind('dozen');
      else {
        setKind('pack');
        setPackLabel(c.pack.label);
        setPackSize(String(c.pack.size));
        setPackContent(c.measure);
      }
    } else setKind(c.measure === 'g' ? 'kg' : c.measure === 'ml' ? 'litre' : 'piece');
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

  const kindLabel = (k: CountKind): string => t(`stockUi.count_${k}`);
  // one plain sentence that says what will be made
  const stockPaisa = haveNum > 0 && priceRs !== null ? Math.round(haveNum * priceRs) : null;
  const summary = [
    name.trim() || t('stockUi.thisItem'),
    unit ? t('stockUi.perUnit', { unit: unit.label }) : null,
    priceRs !== null && unit ? `${formatRs(priceRs)} / ${unit.label}` : null,
    haveNum > 0 && unit ? `${haveNum} ${plural(unit.label, haveNum)}` : null,
    stockPaisa !== null ? formatRs(stockPaisa) : null,
  ]
    .filter(Boolean)
    .join('  ·  ');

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
            {ltr(summary)}
          </p>
          <button className="btn-secondary btn-lg" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary btn-lg"
            disabled={!valid || create.isPending}
            onClick={() => create.mutate()}
          >
            {t('stockPage.create')}
          </button>
        </>
      }
    >
      <div className="stock-form space-y-7">
        <Step n={1} title={t('stockUi.step1')}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('stockUi.namePlaceholder')}
            aria-label={t('stockPage.name')}
            autoFocus
          />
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
                  className="chip-info min-h-10 cursor-pointer px-4 text-sm"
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
            <div className="max-h-64 space-y-3 overflow-auto rounded-xl border border-slate-200 p-3">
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
          <label className="block space-y-1">
            <span className="label">{t('stockUi.categoryLabel')}</span>
            <select
              className="input"
              value={categoryId || (categoryName ? '__new' : '')}
              onChange={(e) => {
                setCategoryId(e.target.value === '__new' ? '' : e.target.value);
                if (e.target.value !== '__new') setCategoryName('');
              }}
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
        </Step>

        <Step n={2} title={t('stockUi.howCount')}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {COUNT_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`flex min-h-20 flex-col items-center justify-center rounded-2xl border-2 px-2 py-3 text-center transition ${kind === k ? 'border-emerald-600 bg-emerald-50 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-400'}`}
              >
                <span className="text-lg font-semibold">{kindLabel(k)}</span>
                <span className="text-xs text-slate-600">{t(`stockUi.count_${k}_eg`)}</span>
              </button>
            ))}
          </div>
          {kind === 'pack' && (
            <div className="space-y-3 rounded-2xl bg-slate-50 p-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('stockUi.packName')}>
                {PACK_NAMES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="seg-item border border-slate-300 bg-white"
                    aria-pressed={packLabel === p}
                    onClick={() => setPackLabel(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <span className="pb-3 text-lg font-semibold">1</span>
                <label className="block w-36 space-y-1">
                  <span className="label">{t('stockUi.packName')}</span>
                  <input
                    className="input"
                    value={packLabel}
                    maxLength={20}
                    onChange={(e) => setPackLabel(e.target.value)}
                  />
                </label>
                <span className="pb-3 text-lg font-semibold">=</span>
                <label className="block w-32 space-y-1">
                  <span className="label">{t('stockUi.packSize')}</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={packSize}
                    onChange={(e) => setPackSize(e.target.value.replace(/[^\d.]/g, ''))}
                    aria-label={t('stockUi.packSize')}
                  />
                </label>
                <div className="seg" role="group" aria-label={t('stockUi.unit')}>
                  {(['pcs', 'g', 'ml'] as const).map((m) => (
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
              </div>
              {packSize !== '' && size <= 1 && (
                <p className="text-sm text-rose-700">{t('stockUi.packSizeHint')}</p>
              )}
            </div>
          )}
        </Step>

        <Step n={3} title={t('stockUi.step3')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="label">{t('stockUi.priceFor', { unit: unit?.label ?? '...' })}</span>
              <input
                className="input"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockUi.openingPrice')}
              />
            </label>
            <label className="block space-y-1">
              <span className="label">
                {t('stockUi.haveNowShort')} ({unit ? plural(unit.label, 2) : '...'})
              </span>
              <input
                className="input"
                inputMode="decimal"
                value={have}
                onChange={(e) => setHave(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockPage.openingQty')}
              />
            </label>
          </div>
          <p className="hint">{t('stockUi.step3Hint')}</p>
        </Step>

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
          <div className="space-y-3 rounded-2xl border border-slate-200 p-4">
            <label className="block space-y-1">
              <span className="label">
                {t('stockUi.warnBelow', { unit: unit ? plural(unit.label, 2) : '...' })}
              </span>
              <input
                className="input"
                inputMode="decimal"
                value={warn}
                onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label={t('stockPage.reorder')}
              />
            </label>
            {recipes && (
              <>
                <label className="block space-y-1">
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
  const q = Number(qty);
  const known = item ? priceLabel(item) : null;
  const typed = parseRs(price);
  const unitPaisa = price.trim() === '' ? (known?.paisa ?? 0) : typed;
  const total = item && q > 0 && unitPaisa !== null ? Math.round(q * unitPaisa) : 0;
  const valid = !!item && q > 0 && unitPaisa !== null;
  const unitName = known?.unit ?? '...';
  // what the shelf will hold after this
  const addedBase = item ? toBase(qty, Number(item.purchaseToBase)) : null;
  const after =
    item && addedBase !== null
      ? displayStock({ ...item, onHand: Number(item.onHand) + addedBase }).main
      : null;

  const post = useMutation({
    mutationFn: () =>
      api('/purchases', {
        method: 'POST',
        body: {
          ...(supplierId ? { supplierId } : {}),
          lines: [{ ingredientId: id, qty: q, unitCostPaisa: unitPaisa ?? 0 }],
          ...(canPay && payNow && total > 0 ? { payment: { amountPaisa: total, source } } : {}),
        },
        headers: { 'idempotency-key': key.current },
      }),
    onSuccess: () => {
      toast(
        t('stockUi.boughtOk', {
          qty: `${qty} ${item ? plural(known?.unit ?? '', q) : ''}`,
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
          <span className="me-auto text-xl font-semibold" data-testid="stockin-total">
            {total > 0 ? `${t('purchasePage.total')}: ${ltr(formatRs(total))}` : ''}
          </span>
          <button className="btn-secondary btn-lg" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary btn-lg"
            disabled={!valid || post.isPending}
            onClick={() => post.mutate()}
          >
            {t('stockUi.addToStock')}
          </button>
        </>
      }
    >
      <div className="stock-form grid gap-6 sm:grid-cols-2">
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="label">{t('stockPage.ingredient')}</span>
            <select
              className="input"
              value={id}
              onChange={(e) => setId(e.target.value)}
              autoFocus={!initial}
              aria-label={t('stockPage.ingredient')}
            >
              <option value="">{t('stockUi.choose')}</option>
              {options.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({priceLabel(i).unit})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="label">
              {t('stockUi.howMuch')} ({unitName})
            </span>
            <input
              className="input"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('purchasePage.qty')}
              autoFocus={!!initial}
            />
          </label>
          <label className="block space-y-1">
            <span className="label">{t('stockUi.priceFor', { unit: unitName })}</span>
            <input
              className="input"
              inputMode="decimal"
              value={price}
              placeholder={known ? t('stockUi.lastPrice', { price: formatRs(known.paisa) }) : ''}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('purchasePage.unitCost')}
            />
            <span className="hint">{t('stockUi.priceBlankHint')}</span>
          </label>
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="micro">{t('stockUi.afterThis')}</div>
            <div className="money mt-1 text-2xl font-semibold" data-testid="stockin-after">
              {after ? ltr(after) : item ? ltr(displayStock(item).main) : '-'}
            </div>
            {item && (
              <div className="mt-1 text-sm text-slate-600">
                {t('stockUi.nowHas', { qty: displayStock(item).main })}
              </div>
            )}
          </div>
          <label className="block space-y-1">
            <span className="label">{t('purchasePage.supplier')}</span>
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
          </label>
          {canPay && (
            <div className="space-y-3 rounded-2xl bg-slate-50 p-4">
              <label className="flex items-center gap-3">
                <Toggle on={payNow} label={t('stockUi.paidNow')} onChange={setPayNow} />
                <span className="font-medium">{t('stockUi.paidNow')}</span>
              </label>
              {payNow ? (
                <label className="block space-y-1">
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
              ) : (
                <p className="hint">{t('stockUi.owedHint')}</p>
              )}
            </div>
          )}
        </div>
        <div className="sm:col-span-2">
          <ErrorText error={error} />
        </div>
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
      size="lg"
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
      <div className="stock-form space-y-5">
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
 * Name, category, price, when to warn, and deleting. Its unit and the stock already counted are not editable: every
 * movement is on record, and changing them would rewrite history. "Delete" switches it off and hides it from every list
 * (the history and old reports stay, and it can be brought back from "Deleted items").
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const warnBase = warn.trim() ? toBase(warn, unit.factor) : null;
  const priceRs = parseRs(price);
  const priceChanged = price.trim() !== '' && priceRs !== null && priceRs !== current.paisa;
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
            <button className="btn-secondary btn-lg" onClick={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </button>
            <button
              className="btn-danger btn-lg"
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
          <button
            className="btn-danger-quiet btn-lg me-auto"
            onClick={() => setConfirmDelete(true)}
          >
            <Icon name="trash" size={18} />
            {t('admin.delete')}
          </button>
          <button className="btn-secondary btn-lg" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary btn-lg"
            disabled={
              save.isPending ||
              !name.trim() ||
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
      <div className="stock-form grid gap-6 sm:grid-cols-2">
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="label">{t('stockPage.name')}</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
          <label className="block space-y-1">
            <span className="label">{t('admin.menuPage.nameUr')}</span>
            <input
              className="input"
              dir="rtl"
              value={nameUr}
              onChange={(e) => setNameUr(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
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
        </div>
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="label">{t('stockUi.priceFor', { unit: current.unit })}</span>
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
                : t('stockUi.priceEditHint')}
            </span>
          </label>
          <label className="block space-y-1">
            <span className="label">{t('stockUi.warnBelow', { unit: unit.label })}</span>
            <input
              className="input"
              inputMode="decimal"
              value={warn}
              onChange={(e) => setWarn(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('stockPage.reorder')}
            />
          </label>
        </div>
        <div className="space-y-3 sm:col-span-2">
          <p className="hint">{t('stockPage.editHint')}</p>
          <ErrorText error={error} />
        </div>
      </div>
    </Modal>
  );
}
