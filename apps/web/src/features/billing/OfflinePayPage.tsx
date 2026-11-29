import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { localName } from '../../i18n';
import { api } from '../../lib/api';
import { formatRs, ltr, parseRs } from '../../lib/money';
import { useNumbers } from '../../lib/numbers';
import { offlineBillBlocker, offlineTotals } from '../../lib/offline-sale';
import { useOutbox } from '../../lib/outbox';
import { useOrder, usePaymentMethods, useSettings } from '../../lib/queries';
import type { ReceiptDocView } from '../../lib/types';
import { ReceiptSheet } from './ReceiptSheet';

/**
 * Bill and payment while the internet is down (ADR 0040). The total is worked out here with the same domain code as the
 * server; the bill number comes from the block reserved earlier; the bill and the payment are kept on the device and
 * replayed, in order, with the moment they happened. Cash (or any method that needs no reference); discounts, khata and
 * split bills need the server and are not offered here.
 */
export function OfflinePayPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const order = useOrder(id);
  const settings = useSettings();
  const methods = usePaymentMethods();
  const branch = useQuery({
    queryKey: ['branch'],
    queryFn: () => api<{ name: string; name_ur: string | null }>('/branch'),
    staleTime: 5 * 60_000,
  });
  const items = useOutbox((s) => s.items);
  const pending = useMemo(() => items.filter((c) => c.orderId === id), [items, id]);
  const [methodId, setMethodId] = useState<string | null>(null);
  const [given, setGiven] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptDocView | null>(null);

  const o = order.data;
  const live = (o?.items ?? []).filter((l) => l.status !== 'VOID' && !l.parentId);
  const adds = pending.filter((c) => c.kind === 'ADD');
  const unpriced = adds.some((c) => c.amountPaisa === undefined);
  const subtotal =
    live.reduce((s, l) => s + l.lineTotalPaisa, 0) +
    adds.reduce((s, c) => s + (c.amountPaisa ?? 0), 0);
  const blocker = offlineBillBlocker(settings.data) ?? (unpriced ? 'UNPRICED' : null);
  const totals = settings.data ? offlineTotals(subtotal, settings.data) : null;
  const usable = (methods.data ?? []).filter((m) => m.code !== 'KHATA' && !m.needs_reference);
  const chosen = usable.find((m) => m.id === methodId) ?? usable[0];
  const total = totals?.totalPaisa ?? 0;
  const tendered = given.trim() === '' ? total : (parseRs(given) ?? 0);
  const short = chosen?.opens_drawer ? tendered < total : false;
  const change = chosen?.opens_drawer ? Math.max(0, tendered - total) : 0;

  if (!o) return <p className="p-6 text-slate-500">{t('common.loading')}</p>;

  const finish = (): void => {
    if (!totals || !chosen) return;
    const billNo = useNumbers.getState().takeBill();
    if (billNo === null) {
      setMessage(t('offlinePay.noNumbers'));
      return;
    }
    const out = useOutbox.getState();
    const last = pending[pending.length - 1];
    // the kitchen ticket must go before the bill (the server will not bill dishes that were never sent)
    if (!last || last.kind !== 'SEND')
      out.enqueue({ orderId: id, kind: 'SEND', body: {}, label: t('order.send'), qty: 0 });
    out.enqueue({
      orderId: id,
      kind: 'BILL',
      body: { billNo },
      label: `${t('offlinePay.bill')} #${billNo}`,
      qty: 0,
      amountPaisa: totals.totalPaisa,
    });
    out.enqueue({
      orderId: id,
      kind: 'SETTLE',
      body: {
        tenders: [
          {
            methodId: chosen.id,
            amountPaisa: totals.totalPaisa,
            ...(chosen.opens_drawer
              ? { tenderedPaisa: Math.max(tendered, totals.totalPaisa) }
              : {}),
          },
        ],
      },
      label: `${t('offlinePay.payment')} ${formatRs(totals.totalPaisa)}`,
      qty: 0,
      amountPaisa: totals.totalPaisa,
    });
    const lines: ReceiptDocView['lines'] = [
      ...live.map((l) => ({
        qty: l.qty,
        name: l.name,
        nameUr: l.nameUr,
        weightG: l.weightG,
        modifiers: l.modifiers.map((m) => m.name),
        amountPaisa: l.lineTotalPaisa,
      })),
      ...adds.map((c) => ({ qty: c.qty, name: c.label, amountPaisa: c.amountPaisa ?? 0 })),
    ];
    setReceipt({
      restaurant: branch.data?.name ?? '',
      restaurantUr: branch.data?.name_ur ?? null,
      billNo,
      orderNo: o.orderNo,
      orderType: o.type,
      tableCode: o.tableCode,
      dateTime: new Date().toLocaleString('en-GB'),
      lines,
      subtotalPaisa: totals.subtotalPaisa,
      discountPaisa: 0,
      serviceChargePaisa: totals.serviceChargePaisa,
      taxPaisa: 0,
      roundOffPaisa: totals.roundOffPaisa,
      totalPaisa: totals.totalPaisa,
      payments: [
        {
          method: chosen.name,
          amountPaisa: totals.totalPaisa,
          tenderedPaisa: chosen.opens_drawer ? Math.max(tendered, totals.totalPaisa) : null,
          changePaisa: change,
        },
      ],
    });
    toast(t('offlinePay.kept'), 'warn');
  };

  return (
    <div className="mx-auto max-w-xl space-y-4 p-4">
      <Link to={`/order/${id}`} className="btn-quiet inline-flex">
        <Icon name="chevronLeft" size={18} /> {t('offlinePay.back')}
      </Link>
      <h1 className="text-2xl font-semibold">
        {t('offlinePay.title')} · {o.tableCode ?? `#${o.orderNo}`}
      </h1>
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('offlinePay.note')}</p>

      {blocker ? (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">
          {t(`offlinePay.blocked.${blocker}`)}
        </p>
      ) : (
        totals && (
          <>
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
              {live.map((l) => (
                <li key={l.id} className="flex justify-between gap-3 p-3">
                  <span>
                    {ltr(`${l.qty}×`)} {localName(i18n.language, l.name, l.nameUr)}
                  </span>
                  <span className="money">{ltr(formatRs(l.lineTotalPaisa))}</span>
                </li>
              ))}
              {adds.map((c) => (
                <li key={c.id} className="flex justify-between gap-3 p-3">
                  <span>
                    {ltr(`${c.qty}×`)} {c.label}
                  </span>
                  <span className="money">{ltr(formatRs(c.amountPaisa ?? 0))}</span>
                </li>
              ))}
            </ul>
            <dl className="space-y-1 rounded-xl bg-slate-50 p-3">
              <div className="flex justify-between">
                <dt>{t('order.subtotal')}</dt>
                <dd className="money">{ltr(formatRs(totals.subtotalPaisa))}</dd>
              </div>
              {totals.serviceChargePaisa > 0 && (
                <div className="flex justify-between">
                  <dt>{t('offlinePay.service')}</dt>
                  <dd className="money">{ltr(formatRs(totals.serviceChargePaisa))}</dd>
                </div>
              )}
              {totals.roundOffPaisa !== 0 && (
                <div className="flex justify-between">
                  <dt>{t('offlinePay.roundOff')}</dt>
                  <dd className="money">{ltr(formatRs(totals.roundOffPaisa))}</dd>
                </div>
              )}
              <div className="flex justify-between text-xl font-bold">
                <dt>{t('offlinePay.total')}</dt>
                <dd className="money" data-testid="offline-total">
                  {ltr(formatRs(totals.totalPaisa))}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('offlinePay.method')}>
              {usable.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={chosen?.id === m.id}
                  className={`btn min-h-primary border ${chosen?.id === m.id ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-white'}`}
                  onClick={() => setMethodId(m.id)}
                >
                  {m.name}
                </button>
              ))}
            </div>
            {chosen?.opens_drawer && (
              <label className="block">
                <span className="micro">{t('offlinePay.received')}</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={given}
                  placeholder={String(total / 100)}
                  onChange={(e) => setGiven(e.target.value)}
                />
                {change > 0 && (
                  <span className="mt-1 block font-semibold">
                    {t('offlinePay.change')}: {ltr(formatRs(change))}
                  </span>
                )}
              </label>
            )}
            {message && (
              <p role="alert" className="text-rose-700">
                {message}
              </p>
            )}
            <button
              className="btn-primary btn-lg w-full"
              disabled={!chosen || short || subtotal === 0 || receipt !== null}
              onClick={finish}
            >
              {t('offlinePay.take')} · {ltr(formatRs(total))}
            </button>
          </>
        )
      )}
      {receipt && (
        <ReceiptSheet
          doc={receipt}
          language={i18n.language === 'ur' ? 'ur' : 'en'}
          onDone={() => nav('/')}
        />
      )}
    </div>
  );
}
