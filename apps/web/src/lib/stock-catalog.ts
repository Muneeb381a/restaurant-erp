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
  /** Bought in packs: what a pack is called and how much it holds (g, ml or pieces). Absent: by kg / litre / piece. */
  pack?: { label: string; size: number };
}

const kg = (name: string, category: string): CatalogItem => ({ name, category, measure: 'g' });
const litre = (name: string, category: string): CatalogItem => ({ name, category, measure: 'ml' });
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
  packed('Eggs', 'Dairy & eggs', 'pcs', 'dozen', 12),
  packed('Butter', 'Dairy & eggs', 'g', 'packet', 200),

  packed('Cola 345 ml bottle', 'Drinks & bottles', 'pcs', 'carton', 24),
  packed('Cola 1.5 L bottle', 'Drinks & bottles', 'pcs', 'carton', 6),
  packed('Water 500 ml bottle', 'Drinks & bottles', 'pcs', 'carton', 12),
  packed('Water 1.5 L bottle', 'Drinks & bottles', 'pcs', 'carton', 6),
  packed('Tea leaves', 'Drinks & bottles', 'g', 'packet', 430),

  packed('Takeaway box', 'Packaging', 'pcs', 'pack', 50),
  { name: 'Foil roll', category: 'Packaging', measure: 'pcs' },
  packed('Tissue box', 'Packaging', 'pcs', 'carton', 48),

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
