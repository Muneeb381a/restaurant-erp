import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { payChoices } from '@erp/domain';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { formatRs, ltr, parseRs } from '../../../lib/money';
import type { Supplier } from '../../../lib/types';
import { ErrorText } from '../ui';
import { useStockCategories } from './useCategories';

const SOURCES = ['DRAWER_CASH', 'OWNER_CASH', 'BANK'] as const;
const newKey = (): string => `ui-${crypto.randomUUID()}`;

export interface SupplierAccount {
  supplier: Supplier & { categoryIds: string[] };
  entries: {
    kind: 'PURCHASE' | 'PAYMENT';
    id: string;
    at: string;
    amountPaisa: number;
    balancePaisa: number;
    ref?: string | null;
    source?: string;
    note?: string | null;
    by?: string | null;
  }[];
  purchases: {
    id: string;
    paidPaisa: number;
    leftPaisa: number;
    status: 'PAID' | 'PART' | 'UNPAID';
  }[];
  boughtPaisa: number;
  paidPaisa: number;
  owedPaisa: number;
}

export const useSupplierAccount = (id: string) =>
  useQuery({
    queryKey: ['supplier-account', id],
    queryFn: () => api<SupplierAccount>(`/suppliers/${id}/account`),
  });

const when = (iso: string): string =>
  new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Paying a supplier: all of what is owed, or a part now and the rest later. One tap picks all / half / the oldest bill,
 * or a different amount is typed. The screen says what will still be owed after this payment.
 */
export function PayDialog({
  supplier,
  owedPaisa,
  oldestLeftPaisa,
  onClose,
  onDone,
}: {
  supplier: { id: string; name: string };
  owedPaisa: number;
  /** what is left of the oldest purchase that is not yet fully paid, if known */
  oldestLeftPaisa?: number | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(String(owedPaisa / 100));
  const [source, setSource] = useState<(typeof SOURCES)[number]>('BANK');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const key = useRef(newKey());
  const paisa = parseRs(amount);
  const valid = paisa !== null && paisa > 0 && paisa <= owedPaisa;
  const after = paisa === null ? owedPaisa : owedPaisa - paisa;
  const choices = payChoices(owedPaisa, oldestLeftPaisa ?? null);

  const pay = useMutation({
    mutationFn: () =>
      api(`/suppliers/${supplier.id}/payments`, {
        method: 'POST',
        body: { amountPaisa: paisa ?? 0, source, ...(note.trim() ? { note: note.trim() } : {}) },
        headers: { 'idempotency-key': key.current },
      }),
    onSuccess: () => {
      toast(t('stockUi.paidTo', { name: supplier.name, amount: formatRs(paisa ?? 0) }));
      onDone();
      onClose();
    },
    onError: setError,
  });

  return (
    <Modal
      title={`${t('purchasePage.pay')}: ${supplier.name}`}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-lg" data-testid="pay-after">
            {valid && after === 0 ? (
              <span className="font-semibold text-emerald-700">{t('stockUi.settled')}</span>
            ) : (
              <>
                {t('stockUi.stillOwed')}:{' '}
                <b className="money">{ltr(formatRs(Math.max(after, 0)))}</b>
              </>
            )}
          </span>
          <button className="btn-secondary btn-lg" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary btn-lg"
            disabled={!valid || pay.isPending}
            onClick={() => pay.mutate()}
          >
            {t('purchasePage.pay')}
          </button>
        </>
      }
    >
      <div className="stock-form space-y-6">
        <div className="rounded-2xl bg-rose-50 p-4">
          <div className="micro text-rose-800">{t('stockUi.owedNow')}</div>
          <div className="money mt-1 text-3xl font-semibold text-rose-700">
            {ltr(formatRs(owedPaisa))}
          </div>
        </div>

        <div className="space-y-3">
          <div className="label">{t('stockUi.howMuchPay')}</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('stockUi.howMuchPay')}>
            {choices.map((c) => (
              <button
                key={c.kind}
                type="button"
                className="seg-item border border-slate-300 bg-white"
                aria-pressed={paisa === c.amountPaisa}
                onClick={() => setAmount(String(c.amountPaisa / 100))}
              >
                {t(`stockUi.pay_${c.kind}`)} {ltr(formatRs(c.amountPaisa))}
              </button>
            ))}
          </div>
          <label className="block space-y-1">
            <span className="label">{t('purchasePage.payAmount')}</span>
            <input
              className="input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
              aria-label={t('purchasePage.payAmount')}
              autoFocus
            />
          </label>
          {paisa !== null && paisa > owedPaisa && (
            <p className="text-sm text-rose-700">{t('stockUi.moreThanOwed')}</p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="label">{t('purchasePage.source')}</span>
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
          </label>
          <label className="block space-y-1">
            <span className="label">{t('stockUi.payNote')}</span>
            <input
              className="input"
              value={note}
              maxLength={300}
              placeholder={t('stockUi.payNotePlaceholder')}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}

/** What a supplier has sold us and what we have paid, line by line, with what is owed after each. */
export function SupplierAccountDialog({
  supplierId,
  canPay,
  onClose,
  onPay,
}: {
  supplierId: string;
  canPay: boolean;
  onClose: () => void;
  onPay: (acc: SupplierAccount) => void;
}) {
  const { t } = useTranslation();
  const account = useSupplierAccount(supplierId);
  const categories = useStockCategories();
  const acc = account.data;
  const state = new Map((acc?.purchases ?? []).map((p) => [p.id, p]));
  const names = (categories.data ?? [])
    .filter((c) => acc?.supplier.categoryIds.includes(c.id))
    .map((c) => c.name);
  // newest first: what just happened is at the top
  const entries = [...(acc?.entries ?? [])].reverse();

  return (
    <Modal
      title={acc ? `${t('stockUi.account')}: ${acc.supplier.name}` : t('stockUi.account')}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary btn-lg" onClick={onClose}>
            {t('common.close')}
          </button>
          {acc && canPay && acc.owedPaisa > 0 && (
            <button className="btn-primary btn-lg" onClick={() => onPay(acc)}>
              <Icon name="cash" size={18} />
              {t('purchasePage.pay')}
            </button>
          )}
        </>
      }
    >
      {!acc ? (
        <p className="py-8 text-center text-slate-500">...</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {acc.supplier.phone && <span dir="ltr">{acc.supplier.phone}</span>}
            {names.map((n) => (
              <span key={n} className="chip-mute">
                {n}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl bg-slate-50 p-3">
              <div className="micro">{t('stockUi.bought')}</div>
              <div className="money mt-1 text-lg font-semibold sm:text-xl">
                {ltr(formatRs(acc.boughtPaisa))}
              </div>
            </div>
            <div className="rounded-2xl bg-emerald-50 p-3">
              <div className="micro">{t('stockUi.paidSoFar')}</div>
              <div className="money mt-1 text-lg font-semibold text-emerald-700 sm:text-xl">
                {ltr(formatRs(acc.paidPaisa))}
              </div>
            </div>
            <div className={`rounded-2xl p-3 ${acc.owedPaisa > 0 ? 'bg-rose-50' : 'bg-slate-50'}`}>
              <div className="micro">{t('purchasePage.owed')}</div>
              <div
                className={`money mt-1 text-lg font-semibold sm:text-xl ${acc.owedPaisa > 0 ? 'text-rose-700' : ''}`}
                data-testid="account-owed"
              >
                {ltr(formatRs(acc.owedPaisa))}
              </div>
            </div>
          </div>

          {entries.length === 0 ? (
            <p className="py-6 text-center text-slate-500">{t('stockUi.noAccountYet')}</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
              {entries.map((e) => {
                const buy = e.kind === 'PURCHASE';
                const st = state.get(e.id);
                return (
                  <li key={`${e.kind}-${e.id}`} className="flex items-center gap-3 px-4 py-3">
                    <span
                      className={`flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${buy ? 'bg-slate-100 text-slate-700' : 'bg-emerald-100 text-emerald-700'}`}
                    >
                      {buy ? '+' : '-'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {buy ? t('stockUi.boughtGoods') : t('stockUi.paymentMade')}
                        {e.ref ? ` - ${e.ref}` : ''}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {when(e.at)}
                        {!buy && e.source ? ` - ${t(`purchasePage.${e.source}`)}` : ''}
                        {e.by ? ` - ${e.by}` : ''}
                        {e.note ? ` - ${e.note}` : ''}
                      </span>
                      {buy && st && (
                        <span className="mt-1 inline-block">
                          {st.status === 'PAID' ? (
                            <span className="chip-ok">{t('stockUi.paid')}</span>
                          ) : st.status === 'PART' ? (
                            <span className="chip-warn">
                              {t('stockUi.partPaid', { left: formatRs(st.leftPaisa) })}
                            </span>
                          ) : (
                            <span className="chip-bad">{t('stockUi.unpaid')}</span>
                          )}
                        </span>
                      )}
                    </span>
                    <span className="text-end">
                      <span
                        className={`money block font-semibold ${buy ? '' : 'text-emerald-700'}`}
                      >
                        {ltr(`${buy ? '' : '-'}${formatRs(e.amountPaisa)}`)}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {t('stockUi.balance')}:{' '}
                        <span className="money">{ltr(formatRs(e.balancePaisa))}</span>
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
