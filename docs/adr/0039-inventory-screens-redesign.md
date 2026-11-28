# ADR 0039 - Inventory screens redesigned (no change to the ledger)

Status: accepted

## Context
The stock ledger, recipes, purchases and stocktake (ADR 0014) work and are tested. The screens did not serve a shop:
stock was shown in grams and "average cost 180.00", a new ingredient asked for "base units per purchase unit", the
stocktake was a plain list typed in grams, nothing said what to buy, and nothing warned that dishes without a
recipe do not take stock down when they sell (the most common reason stock "does not move").

## Decision
No API, schema or accounting change. The web screens only:

- **Units on screen** (`apps/web/src/lib/stock-units.ts`, unit tested): stock shows as kg / L / pieces (grams below
  1 kg), prices as Rs per kg / L / piece, and every quantity a person types is in the shop unit (kg, litre, piece,
  dozen) and converted to stored units (g, ml, pcs) before it is sent. What is stored never changes.
- **Stock screen:** summary (items, value, low, out), filters (all, needs buying, low, out, category), search, a row per
  item with a level bar against its warning level, and one-tap *Stock in*, *Waste*, *Edit*. An item opens with its
  history (what was bought, sold, wasted, corrected).
- **New item** asks four things: name, how it is bought (weight, volume, piece, dozen), what is on the shelf now with its
  price, and when to warn. Yield, category and "prepared in-house" are under *More options*.
- **Stock in:** a purchase of one item from the stock list (the Purchases screen is for several items). Not paid by
  default, so it stays owed to the supplier unless "Paid now" is switched on (needs `expense.manage`, as before).
- **Count stock:** a guided count in kg / L / pieces beside the system quantity, the difference and its value, "only
  different", a summary of what will change before posting. Only counted items change (as before).
- **Shopping list:** items at or under their warning level, how much brings them back to twice that level (rounded to
  0.5 kg / 0.5 L / whole pieces), an estimate of the cost, and a copy-to-WhatsApp text.
- **Recipes:** counts of dishes with and without a recipe, a live ingredient cost while editing, and "start from the
  recipe of another dish". The stock screen shows a banner when dishes have no recipe.
- **Purchases:** one screen with line cards and totals, who is owed and how much, pay a supplier.

## Not changed
Selling below zero stock is still allowed; credit notes still do not restock; consumption is still theoretical (recipes)
with the stocktake as the correction. Barcode, purchase orders, expiry and multi-branch transfers remain out of scope.

## Addendum: simple by default, recipes optional
A shop that has not written recipes did not need the recipe warnings and screens, and found them confusing.
- Setting `stock.recipes` (default off, Settings, "Use recipes"). Off: the Recipes screen, the "dishes without a
  recipe" note, and the usable % / "prepared in-house" questions are not shown. On: all of them, as before.
  Suppliers and Purchases are always shown (that is where stock comes from).
- Stock is then changed by hand: Stock in (a price left empty uses the last price), Use / waste, and Count stock.
- New movement kind `USAGE` ("used in the kitchen", migration phase2 0007, audit `STOCK_USAGE`): it only removes stock,
  needs no reason and is not wastage, so it never shows as a loss in the wastage and staff-meal reports. The
  append-only ledger and its sign trigger are unchanged apart from listing the new kind.

## Addendum: categories, packs and what a supplier supplies (migration phase2 0008)
Adding "chicken masala" or "cola bottles" had no good way: free-text category, no packs, and nothing tied a supplier to
what it sells.
- **Categories are records** (`stock_categories`, unique name per branch ignoring case, never deleted, only switched off);
  `ingredients.category_id` points to one, and the old text column is kept equal to the name (a rename updates it).
  Existing typed categories were turned into categories by the migration. `POST /inventory/categories/suggested` adds a
  starting list for a desi restaurant once (running it again adds nothing). Audit: `STOCK_CATEGORY_CREATE/UPDATE`.
  Error code `CATEGORY_EXISTS`.
- **Suppliers** have `supplier_categories` ("What do they supply?"). Buying from a supplier offers the items of its
  categories first, with "Show all items"; a supplier with no categories offers everything.
- **Packs** need no schema change: the purchase unit (packet, carton, bottle) with its size is the existing
  `purchase_uom` + `purchase_to_base`. The screens now show packs as packs ("10 packets", with "2 kg" under it), price per
  pack, and count and waste in packs (`lib/stock-units.ts`).
- **New item** is picked from a list of common items (`lib/stock-catalog.ts`: chicken masala = packet of 200 g, cola 1.5 L
  = carton of 6 ...) or typed; it asks what it is measured by, how it is bought (by the kg / litre / one by one, or in packs
  of a size), what is on the shelf, and when to warn.

## Addendum: deleting an ingredient
`DELETE /inventory/ingredients/:id` switches the ingredient off (it is never removed: every movement is on record). It leaves
every list, history and reports stay, and "Deleted items" brings it back. Refused with `IN_USE` while a recipe uses it.
Audit `INGREDIENT_ARCHIVE`. Needs `stock.manage`.

## Addendum: a deleted item frees its name; adding an item in three answers (migration phase2 0009)
- The name of an ingredient is unique only among the ones in use (`ingredients_active_name`, partial index), and the service
  also refuses the same name in other letters (`ITEM_EXISTS`, with the id of the existing item). Delete "Cold drink 1.5 L", add it
  again: a new item with a clean history. The old one stays under "Deleted items" and cannot be restored while the new one is in use.
- New item: name (common items fill everything), how you count it (kilo, litre, piece, dozen or a pack of a size) and how much is
  there now. Category is one dropdown; the warning level and the recipe questions are under "More options". The screens say
  "item" instead of "ingredient".

## Addendum: the item has a price (migration phase2 0010)
The price of an item was only a weighted-average cost: a price typed without a quantity was dropped, Stock in filled the old
price in by itself, and after the next purchase the shown price was an average, not what the person typed.
- `ingredients.price_paisa`: the price of one shop unit (kg, litre, packet, carton ...), kept as typed (new item, with or without
  stock; Edit; or the last purchase). Existing items were filled from their average cost.
- Simple stock (recipes off): a purchase sets the average cost to the price paid, so the shelf is worth quantity x price. With recipes
  on, the cost stays the weighted average (ADR 0014) and the price is still the last one paid.
- Setting the price from Edit reprices the stock on hand (audited as INGREDIENT_UPDATE); the screen says what it will be worth.
- Stock in and Purchases do not fill the price in: it is empty with "Last: Rs X" as the hint, and left empty it means that price.
- The stock dialogs are larger (two columns, bigger controls); New item is three steps with a summary line.

## Addendum: a supplier is paid in parts (migration phase2 0011)
Supplier payments could already be any size, but nothing showed the account. Now:
- `GET /suppliers/:id/account` returns every purchase and payment in order with the balance after each, and for each purchase
  PAID / PART / UNPAID with what is left. The arithmetic is pure and property-tested in `packages/domain/src/inventory/supplier-ledger.ts`:
  a payment made with a purchase belongs to that purchase, every other payment goes to the oldest unpaid one.
- A payment keeps an optional note (`supplier_payments.note`, still append-only); the audit entry stays as it was.
- The Pay screen offers All / Half / the oldest bill, or a typed amount, shows what is still owed after the payment, and refuses
  more than is owed (`SUPPLIER_OVERPAYMENT`). Tapping a supplier's name opens its account.

## Addendum: count and price per single unit; drop-downs; a cleaner form (migration phase2 0012)
Pricing a carton of bottles was the confusing part. An item is now counted and priced per SINGLE unit (a bottle, a kg, a packet);
a carton is only a helper (`bulk_label`, `bulk_size`) to type how much came in ("3 cartons" = 18 bottles). Existing items counted in
pieces but priced per carton were converted by the migration (price divided by the carton size, the carton kept as the helper).
- Stock shows "72 bottles" with "3 cartons" under it; the price is "Rs 90 / bottle". Stock in, Use / waste and Count take the quantity in
  the unit, the carton, or g/ml.
- Item choice is a searchable drop-down grouped by category with stock and price per line (`ItemPicker`); the name of a new item is a
  drop-down of the common items (`NameCombobox`) that fills the form. A label must not wrap these lists (a click inside a label is a
  click on its control).
- The dialogs use plain cards (what it is, price and stock), two columns, standard controls and a clearly filled selected state.
