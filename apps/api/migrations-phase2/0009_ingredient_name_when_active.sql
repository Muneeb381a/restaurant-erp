-- Up Migration
-- A deleted (switched-off) ingredient must free its name: delete "Cold drink 1.5 L" and add it again. The name is now
-- unique only among the ingredients that are in use. (The service also refuses a same name in other letters.)

ALTER TABLE ingredients DROP CONSTRAINT ingredients_branch_id_name_key;
CREATE UNIQUE INDEX ingredients_active_name ON ingredients (branch_id, name) WHERE is_active;
