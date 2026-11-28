import { useTranslation } from 'react-i18next';
import { useStockCategories } from './useCategories';

/** "What do they supply?": the categories as chips to switch on and off. */
export function SupplierCategories({
  value,
  onChange,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const cats = (useStockCategories().data ?? []).filter((c) => c.isActive || value.includes(c.id));
  return (
    <fieldset className="space-y-2">
      <legend className="label">{t('stockUi.supplies')}</legend>
      {cats.length === 0 ? (
        <p className="hint">{t('stockUi.noCategories')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => {
            const on = value.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                className="seg-item border border-slate-300 bg-white"
                aria-pressed={on}
                onClick={() => onChange(on ? value.filter((x) => x !== c.id) : [...value, c.id])}
              >
                {c.name}
              </button>
            );
          })}
        </div>
      )}
      <p className="hint">{t('stockUi.suppliesHint')}</p>
    </fieldset>
  );
}
