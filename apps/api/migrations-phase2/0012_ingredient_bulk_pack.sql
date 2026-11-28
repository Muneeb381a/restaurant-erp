-- Up Migration
-- Price and count per SINGLE unit. An item counted in pieces (a bottle, a bun) was bought in cartons and priced per carton,
-- which nobody wanted to work out. The item is now counted and priced per piece; the carton ("carton of 24") is only a
-- helper for typing how much came in ("3 cartons" = 72 bottles).

ALTER TABLE ingredients
  ADD COLUMN bulk_label text CHECK (bulk_label IS NULL OR length(btrim(bulk_label)) BETWEEN 1 AND 20),
  ADD COLUMN bulk_size  numeric(14,4) CHECK (bulk_size IS NULL OR bulk_size > 1);

-- items counted in pieces but bought in cartons/boxes: keep the carton as the helper, count and price per piece
UPDATE ingredients
   SET bulk_label       = btrim(purchase_uom),
       bulk_size        = purchase_to_base,
       price_paisa      = CASE WHEN price_paisa IS NULL THEN NULL ELSE round(price_paisa::numeric / purchase_to_base) END,
       purchase_uom     = 'piece',
       purchase_to_base = 1
 WHERE base_uom = 'pcs'
   AND purchase_to_base > 1
   AND lower(btrim(purchase_uom)) NOT IN ('dozen', 'piece', 'pieces', 'pc', 'pcs');
