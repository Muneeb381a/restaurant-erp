-- Up Migration
-- Stock categories as real records (Meat, Spices and masala, Drinks and bottles ...) instead of free text, so an item
-- is picked from a list, the list can be managed, and a supplier can say which categories it supplies.
-- The old free-text ingredients.category stays and is kept equal to the category's name (nothing else is lost).

CREATE TABLE stock_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id   uuid NOT NULL REFERENCES branches(id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  name_ur     text CHECK (name_ur IS NULL OR length(name_ur) <= 60),
  sort        integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX stock_categories_name ON stock_categories (branch_id, lower(btrim(name)));

ALTER TABLE ingredients ADD COLUMN category_id uuid REFERENCES stock_categories(id);
CREATE INDEX ingredients_category ON ingredients (category_id);

-- what was typed before becomes a category
INSERT INTO stock_categories (branch_id, name)
SELECT DISTINCT ON (branch_id, lower(btrim(category))) branch_id, btrim(category)
  FROM ingredients
 WHERE btrim(coalesce(category, '')) <> ''
ON CONFLICT DO NOTHING;

UPDATE ingredients i
   SET category_id = c.id
  FROM stock_categories c
 WHERE c.branch_id = i.branch_id
   AND lower(btrim(c.name)) = lower(btrim(i.category));

-- which categories a supplier supplies
CREATE TABLE supplier_categories (
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  category_id uuid NOT NULL REFERENCES stock_categories(id),
  PRIMARY KEY (supplier_id, category_id)
);
CREATE INDEX supplier_categories_category ON supplier_categories (category_id);
