import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { STOCK_CATALOG, searchCatalog, type CatalogItem } from '../../../lib/stock-catalog';

/**
 * The name of a new item, with a drop-down of the common items (chicken masala, cola bottle ...). Choosing one fills in how
 * it is counted and its category; anything else typed is used as it is. Open with an empty box, it lists every common item
 * by category. Keyboard: arrows, Enter, Escape.
 */
export function NameCombobox({
  value,
  onChange,
  onPick,
  label,
  placeholder,
  existing,
}: {
  value: string;
  onChange: (name: string) => void;
  onPick: (item: CatalogItem) => void;
  label: string;
  placeholder: string;
  /** names already in stock (lower case): they are not offered again */
  existing: Set<string>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const list = value.trim() ? searchCatalog(value, 30) : STOCK_CATALOG;
    return list.filter((c) => !existing.has(c.name.toLowerCase()));
  }, [value, existing]);
  const groups = useMemo(() => {
    const m = new Map<string, CatalogItem[]>();
    for (const c of matches) m.set(c.category, [...(m.get(c.category) ?? []), c]);
    return [...m.entries()];
  }, [matches]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  useEffect(() => setActive(0), [value, open]);

  const choose = (c: CatalogItem): void => {
    onPick(c);
    setOpen(false);
  };
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open && matches[active] && value.trim() === '') {
      e.preventDefault();
      choose(matches[active]!);
    } else if (e.key === 'Enter' && open && matches[active] && value.trim() !== '') {
      // an exact common name is taken as it is; otherwise Enter keeps what was typed
      const exact = matches.find((m) => m.name.toLowerCase() === value.trim().toLowerCase());
      if (exact) {
        e.preventDefault();
        choose(exact);
      } else setOpen(false);
    }
  };

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={onKey}
      onBlur={(e) => {
        // Tab (or any move of the focus) to something outside closes the list
        if (!root.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <input
        className="input"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-autocomplete="list"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        autoFocus
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <ul
          role="listbox"
          aria-label={t('stockUi.suggestions')}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-auto rounded-xl border border-slate-300 bg-white py-1 shadow-lg"
        >
          {groups.map(([cat, list]) => (
            <li key={cat} role="presentation">
              <div className="micro px-4 pb-1 pt-2">{cat}</div>
              <ul role="presentation">
                {list.map((c) => {
                  const on = matches[active]?.name === c.name;
                  return (
                    <li
                      key={c.name}
                      role="option"
                      aria-selected={on}
                      onMouseEnter={() => setActive(matches.indexOf(c))}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => choose(c)}
                      className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 ${on ? 'bg-emerald-50' : ''}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <span className="shrink-0 text-xs text-slate-500">
                        {c.pack
                          ? `${c.pack.label} ${c.pack.size} ${c.measure === 'pcs' ? '' : c.measure}`.trim()
                          : c.unit
                            ? c.unit
                            : c.measure === 'g'
                              ? 'kg'
                              : c.measure === 'ml'
                                ? 'litre'
                                : 'piece'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {value.trim() !== '' && (
            <li
              role="option"
              aria-selected={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOpen(false)}
              className="cursor-pointer border-t border-slate-100 px-4 py-2.5 text-emerald-800"
            >
              {t('stockUi.useAsNew', { name: value.trim() })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
