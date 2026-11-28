import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { formatRs, ltr } from '../../../lib/money';
import { displayStock, priceLabel } from '../../../lib/stock-units';
import type { Ingredient } from '../../../lib/types';

/**
 * A drop-down to choose an item: it shows the chosen one (with what is on the shelf), opens a searchable list grouped by
 * category, and each line shows the stock and the price. Keyboard: arrows, Enter to choose, Escape to close. The list floats over the form (it does not push anything, so a click
 * outside it never lands on something that moved).
 */
export function ItemPicker({
  items,
  value,
  onChange,
  label,
  autoFocus = false,
  disabled = false,
}: {
  items: Ingredient[];
  value: string;
  onChange: (id: string) => void;
  /** accessible name of the drop-down */
  label: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const chosen = items.find((i) => i.id === value);

  const shown = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => {
      const hay = `${i.name} ${i.nameUr ?? ''} ${i.category ?? ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [items, text]);
  // grouped by category (no category last), in the order shown
  const groups = useMemo(() => {
    const m = new Map<string, Ingredient[]>();
    for (const i of shown) m.set(i.category ?? '', [...(m.get(i.category ?? '') ?? []), i]);
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [shown]);
  const flat = groups.flatMap(([, g]) => g);

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const away = (e: MouseEvent): void => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  useEffect(() => setActive(0), [text, open]);

  const pick = (id: string): void => {
    onChange(id);
    setOpen(false);
    setText('');
  };
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation(); // closes the list, not the dialog around it
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && flat[active]) {
      e.preventDefault();
      pick(flat[active]!.id);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={() => setOpen(!open)}
        className="input flex items-center gap-3 text-start disabled:opacity-60"
      >
        <span className="min-w-0 flex-1">
          {chosen ? (
            <>
              <span className="block truncate font-medium">{chosen.name}</span>
              <span className="block truncate text-xs text-slate-500">
                {ltr(displayStock(chosen).main)} - {ltr(formatRs(priceLabel(chosen).paisa))} /{' '}
                {priceLabel(chosen).unit}
              </span>
            </>
          ) : (
            <span className="text-slate-500">{t('stockUi.chooseItem')}</span>
          )}
        </span>
        <Icon name="chevronDown" size={18} className="shrink-0 text-slate-500" />
      </button>
      {open && (
        <div
          className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-slate-300 bg-white shadow-lg"
          onKeyDown={onKey}
        >
          <div className="relative border-b border-slate-200 p-2">
            <Icon
              name="search"
              size={18}
              className="pointer-events-none absolute start-5 top-1/2 -translate-y-1/2 text-slate-500"
            />
            <input
              ref={search}
              className="input ps-10"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('stockPage.search')}
              aria-label={t('stockPage.search')}
            />
          </div>
          <ul role="listbox" aria-label={label} className="max-h-64 overflow-auto py-1">
            {groups.map(([cat, list]) => (
              <li key={cat || '-'} role="presentation">
                <div className="micro px-4 pb-1 pt-2">{cat || t('stockUi.noCategory')}</div>
                <ul role="presentation">
                  {list.map((i) => {
                    const on = flat[active]?.id === i.id;
                    return (
                      <li
                        key={i.id}
                        role="option"
                        aria-selected={i.id === value}
                        data-active={on || undefined}
                        onMouseEnter={() => setActive(flat.indexOf(i))}
                        onClick={() => pick(i.id)}
                        className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 ${on ? 'bg-emerald-50' : ''} ${i.id === value ? 'font-semibold' : ''}`}
                      >
                        <span className="min-w-0 flex-1 truncate">{i.name}</span>
                        <span className="shrink-0 text-end text-xs text-slate-500">
                          <span className="money block text-sm text-slate-700">
                            {ltr(displayStock(i).main)}
                          </span>
                          {ltr(formatRs(priceLabel(i).paisa))} / {priceLabel(i).unit}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
            {flat.length === 0 && (
              <li className="px-4 py-6 text-center text-sm text-slate-500">
                {t('stockUi.noMatch')}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
