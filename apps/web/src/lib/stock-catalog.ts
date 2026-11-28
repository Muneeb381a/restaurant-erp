import type { BaseUom } from './stock-units';

/**
 * Common things a desi restaurant keeps in stock, to pick from instead of typing: each says what it is measured by,
 * how it is usually bought and which category it goes in. Picking one fills the New item form; everything stays editable.
 * Category names are the suggested ones the server adds (apps/api/src/modules/inventory/categories.ts).
 */
export interface CatalogItem {
  name: string;
  category: string;
  measure: BaseUom;
  /** Counted per piece under this name ("bottle", "can", "box"). Absent: kg / litre, or a plain piece. */
  unit?: string;
  /** Counted in packs that each hold `size` g, ml or pieces (a packet of masala is priced per packet). */
  pack?: { label: string; size: number };
  /** A bulk pack used to type how much came in (a carton of 24 bottles); the item is still counted and priced per unit. */
  bulk?: { label: string; size: number };
}

const kg = (name: string, category: string): CatalogItem => ({ name, category, measure: 'g' });
const litre = (name: string, category: string): CatalogItem => ({ name, category, measure: 'ml' });
const bottled = (
  name: string,
  category: string,
  unit: string,
  bulkLabel: string,
  bulkSize: number,
): CatalogItem => ({
  name,
  category,
  measure: 'pcs',
  unit,
  bulk: { label: bulkLabel, size: bulkSize },
});
const packed = (
  name: string,
  category: string,
  measure: BaseUom,
  label: string,
  size: number,
): CatalogItem => ({ name, category, measure, pack: { label, size } });

export const STOCK_CATALOG: CatalogItem[] = [
  kg('Chicken', 'Meat & chicken'),
  kg('Chicken boneless', 'Meat & chicken'),
  kg('Mutton', 'Meat & chicken'),
  kg('Beef', 'Meat & chicken'),
  kg('Mince (keema)', 'Meat & chicken'),
  kg('Fish', 'Meat & chicken'),

  kg('Onion', 'Vegetables & fruit'),
  kg('Tomato', 'Vegetables & fruit'),
  kg('Potato', 'Vegetables & fruit'),
  kg('Ginger', 'Vegetables & fruit'),
  kg('Garlic', 'Vegetables & fruit'),
  kg('Green chilli', 'Vegetables & fruit'),
  kg('Lemon', 'Vegetables & fruit'),

  packed('Chicken masala', 'Spices & masala', 'g', 'packet', 200),
  packed('Biryani masala', 'Spices & masala', 'g', 'packet', 100),
  packed('Garam masala', 'Spices & masala', 'g', 'packet', 100),
  kg('Red chilli powder', 'Spices & masala'),
  kg('Turmeric', 'Spices & masala'),
  kg('Cumin (zeera)', 'Spices & masala'),
  kg('Black pepper', 'Spices & masala'),
  kg('Salt', 'Spices & masala'),

  kg('Basmati rice', 'Rice, atta & dal'),
  kg('Atta', 'Rice, atta & dal'),
  kg('Maida', 'Rice, atta & dal'),
  kg('Daal chana', 'Rice, atta & dal'),
  kg('Daal masoor', 'Rice, atta & dal'),
  kg('Sugar', 'Rice, atta & dal'),

  litre('Cooking oil', 'Oil & ghee'),
  kg('Ghee', 'Oil & ghee'),

  litre('Milk', 'Dairy & eggs'),
  kg('Yogurt', 'Dairy & eggs'),
  bottled('Eggs', 'Dairy & eggs', 'egg', 'dozen', 12),
  packed('Butter', 'Dairy & eggs', 'g', 'packet', 200),

  bottled('Cola 345 ml bottle', 'Drinks & bottles', 'bottle', 'carton', 24),
  bottled('Cola 1.5 L bottle', 'Drinks & bottles', 'bottle', 'carton', 6),
  bottled('Water 500 ml bottle', 'Drinks & bottles', 'bottle', 'carton', 12),
  bottled('Water 1.5 L bottle', 'Drinks & bottles', 'bottle', 'carton', 6),
  packed('Tea leaves', 'Drinks & bottles', 'g', 'packet', 430),

  bottled('Takeaway box', 'Packaging', 'box', 'pack', 50),
  { name: 'Foil roll', category: 'Packaging', measure: 'pcs', unit: 'roll' },
  bottled('Tissue box', 'Packaging', 'box', 'carton', 48),

  litre('Dishwash liquid', 'Cleaning'),
  litre('Floor cleaner', 'Cleaning'),
];

/** Items whose name contains what was typed (every word), names starting with it first; at most `limit`. */
export function searchCatalog(text: string, limit = 8): CatalogItem[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const first = words[0]!;
  return STOCK_CATALOG.filter((c) => words.every((w) => c.name.toLowerCase().includes(w)))
    .sort(
      (a, b) =>
        Number(b.name.toLowerCase().startsWith(first)) -
          Number(a.name.toLowerCase().startsWith(first)) || a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}
