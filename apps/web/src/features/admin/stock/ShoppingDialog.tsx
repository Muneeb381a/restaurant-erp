import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { Modal } from '../../../components/Modal';
import { toast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { localDate } from '../../../lib/dates';
import { formatRs, ltr } from '../../../lib/money';
import {
  displayQty,
  roundBuy,
  shoppingText,
  stockState,
  suggestedBuy,
} from '../../../lib/stock-units';
import type { Ingredient } from '../../../lib/types';

interface Branch {
  name: string;
}

/** What to buy: everything at or under its warning level, how much to get it back up, and what that costs. */
export function ShoppingDialog({
  items,
  onClose,
  onBuy,
}: {
  items: Ingredient[];
  onClose: () => void;
  onBuy: (i: Ingredient) => void;
}) {
  const { t } = useTranslation();
  const branch = useQuery({ queryKey: ['branch'], queryFn: () => api<Branch>('/branch') });
  const [copied, setCopied] = useState(false);
  const rows = items
    .filter((i) => i.reorderLevel !== null && stockState(i) !== 'OK')
    .map((i) => {
      const buy = roundBuy(
        suggestedBuy({ onHand: Number(i.onHand), reorderLevel: Number(i.reorderLevel) }),
        i.baseUom,
      );
      return { i, buy, cost: Math.round(buy * Number(i.avgCostPerBase)) };
    });
  const total = rows.reduce((n, r) => n + r.cost, 0);

  const text = shoppingText(
    branch.data?.name ?? '',
    localDate(new Date()),
    rows.map((r) => ({
      name: r.i.name,
      uom: r.i.baseUom,
      onHand: Number(r.i.onHand),
      reorderLevel: Number(r.i.reorderLevel),
    })),
  );
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast(t('stockUi.copied'));
    } catch {
      toast(t('stockUi.copyFailed'), 'warn');
    }
  };

  return (
    <Modal
      title={t('stockUi.shopping')}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-sm text-slate-600">
            {t('stockUi.estimate')}: <b className="money">{ltr(formatRs(total))}</b>
          </span>
          <button className="btn-primary" disabled={rows.length === 0} onClick={() => void copy()}>
            <Icon name={copied ? 'check' : 'receipt'} size={18} />
            {t('stockUi.copyList')}
          </button>
        </>
      }
    >
      {rows.length === 0 ? (
        <p className="py-8 text-center text-slate-600">{t('stockUi.nothingToBuy')}</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {rows.map(({ i, buy, cost }) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{i.name}</span>
                <span className="block text-xs text-slate-500">
                  {t('stockUi.haveWord')}{' '}
                  {ltr(displayQty(Math.max(Number(i.onHand), 0), i.baseUom))}
                </span>
              </span>
              <span className="money text-end">
                <span className="block font-semibold">{ltr(displayQty(buy, i.baseUom))}</span>
                <span className="block text-xs text-slate-500">{ltr(formatRs(cost))}</span>
              </span>
              <button className="btn-secondary" onClick={() => onBuy(i)}>
                {t('stockUi.bought')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
