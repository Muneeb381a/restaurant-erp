-- Up Migration
-- An item has a PRICE: what one shop unit (kg, litre, packet, carton ...) costs, the number the person types. It was only
-- ever kept as a weighted average cost, so a typed price changed into something else after the next purchase, and a price
-- typed without a quantity was dropped. The price is now stored as it was set (new item, edit, or the last purchase).
-- The weighted average cost stays for the recipes and the food-cost reports (ADR 0014).

ALTER TABLE ingredients ADD COLUMN price_paisa bigint CHECK (price_paisa IS NULL OR price_paisa >= 0);

-- what the existing items cost per shop unit now: average cost per stored unit x stored units per shop unit x usable share
UPDATE ingredients
   SET price_paisa = round(avg_cost_per_base * purchase_to_base * yield_bps / 10000.0)
 WHERE avg_cost_per_base > 0;
