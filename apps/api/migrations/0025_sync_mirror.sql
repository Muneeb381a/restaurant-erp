-- Up Migration
-- Mirror to the cloud (ADR 0042, phase 2). On the restaurant's computer every change to a business table is written to
-- `sync_outbox` (a trigger, installed by sync_install_triggers() from the local program only: the cloud copy never
-- installs them). A worker sends the rows, oldest first, to the cloud; the cloud applies them in the same order, so its
-- own guards (append-only payments, immutable settled bills) see exactly the transitions the local ones saw.
-- Nothing here is ever deleted from financial history: only the outbox rows that the cloud has confirmed.

CREATE TABLE sync_outbox (
  seq   bigserial PRIMARY KEY,
  tbl   text  NOT NULL,
  op    char(1) NOT NULL CHECK (op IN ('I','U','D')),
  pk    jsonb NOT NULL,           -- the primary key columns of the row, e.g. {"id": "…"}
  row   jsonb,                    -- the whole row after the change (NULL for a delete)
  at    timestamptz NOT NULL DEFAULT now()
);

-- local only: where the cloud is and what it last said
CREATE TABLE sync_config (
  id            int PRIMARY KEY CHECK (id = 1),
  url           text NOT NULL,
  sync_key      text NOT NULL,
  enabled       boolean NOT NULL DEFAULT true,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz
);

-- cloud only: the last outbox number applied, so a repeated batch changes nothing
CREATE TABLE sync_state (
  id          int PRIMARY KEY CHECK (id = 1),
  last_seq    bigint NOT NULL DEFAULT 0,
  -- local only: the rows the migrations seeded (roles, tax categories) were queued once
  baseline_done boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sync_state(id) VALUES (1);

CREATE FUNCTION sync_capture() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r jsonb;
  k jsonb := '{}'::jsonb;
  c text;
BEGIN
  IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
  FOREACH c IN ARRAY TG_ARGV LOOP
    k := k || jsonb_build_object(c, r -> c);
  END LOOP;
  INSERT INTO sync_outbox(tbl, op, pk, row)
  VALUES (TG_TABLE_NAME, left(TG_OP, 1), k, CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE r END);
  RETURN NULL;
END $$;

-- Puts the capture trigger on every business table (idempotent). Local program only.
-- Not mirrored: the queue itself, local settings, login sessions, printer queues and helper keys, offline-number
-- bookkeeping, per-day number counters (the cloud copy creates no documents), the internal event queue.
CREATE FUNCTION sync_install_triggers() RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  t record;
  cols text;
  n int := 0;
BEGIN
  FOR t IN
    SELECT c.oid, c.relname
      FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE s.nspname = 'public' AND c.relkind = 'r'
       AND c.relname NOT LIKE 'pgmigrations%'
       AND c.relname NOT IN ('sync_outbox','sync_config','sync_state','sessions','outbox_events','print_jobs',
                             'print_agents','order_command_keys','number_blocks','doc_counters')
  LOOP
    SELECT string_agg(quote_literal(a.attname), ',' ORDER BY k.ord) INTO cols
      FROM pg_constraint p
      CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_attribute a ON a.attrelid = p.conrelid AND a.attnum = k.attnum
     WHERE p.conrelid = t.oid AND p.contype = 'p';
    IF cols IS NULL THEN CONTINUE; END IF;   -- no primary key: cannot be mirrored
    EXECUTE format('DROP TRIGGER IF EXISTS zz_sync_capture ON %I', t.relname);
    EXECUTE format('CREATE TRIGGER zz_sync_capture AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_capture(%s)', t.relname, cols);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- The reference rows the migrations created before the triggers existed (roles with their permissions, tax categories) are
-- queued once, so the cloud copy has the same ids. Local program only, called right after sync_install_triggers().
CREATE FUNCTION sync_baseline() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT baseline_done FROM sync_state WHERE id = 1) THEN RETURN; END IF;
  INSERT INTO sync_outbox(tbl, op, pk, row)
    SELECT 'roles', 'I', jsonb_build_object('id', id), to_jsonb(r) FROM roles r;
  INSERT INTO sync_outbox(tbl, op, pk, row)
    SELECT 'tax_categories', 'I', jsonb_build_object('id', id), to_jsonb(t) FROM tax_categories t;
  INSERT INTO sync_outbox(tbl, op, pk, row)
    SELECT 'role_permissions', 'I', jsonb_build_object('role_id', role_id, 'permission_code', permission_code), to_jsonb(rp)
      FROM role_permissions rp;
  UPDATE sync_state SET baseline_done = true WHERE id = 1;
END $$;
