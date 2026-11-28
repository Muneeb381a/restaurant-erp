-- Up Migration
-- A shop without recipes takes stock out by hand: "used in the kitchen". It is a plain consumption movement of its own
-- (not wastage, so it never shows up as a loss) that always removes stock, like a sale. The ledger stays append-only.

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check CHECK (kind IN
  ('OPENING','PURCHASE','SALE','WASTAGE','STAFF_MEAL','ADJUSTMENT',
   'PREP_IN','PREP_OUT','TRANSFER_IN','TRANSFER_OUT','RETURN_TO_SUPPLIER','USAGE'));

CREATE OR REPLACE FUNCTION guard_stock_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ing_branch uuid;
BEGIN
  SELECT branch_id INTO ing_branch FROM ingredients WHERE id = NEW.ingredient_id;
  IF ing_branch IS DISTINCT FROM NEW.branch_id THEN
    RAISE EXCEPTION 'ingredient % does not belong to branch %', NEW.ingredient_id, NEW.branch_id USING ERRCODE = 'check_violation';
  END IF;
  -- signs by kind: receipts add, consumption removes (ADJUSTMENT may be either)
  IF NEW.kind IN ('OPENING','PURCHASE','PREP_IN','TRANSFER_IN') AND NEW.qty_base <= 0 THEN
    RAISE EXCEPTION '% must add stock', NEW.kind USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.kind IN ('SALE','WASTAGE','STAFF_MEAL','PREP_OUT','TRANSFER_OUT','RETURN_TO_SUPPLIER','USAGE') AND NEW.qty_base >= 0 THEN
    RAISE EXCEPTION '% must remove stock', NEW.kind USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
