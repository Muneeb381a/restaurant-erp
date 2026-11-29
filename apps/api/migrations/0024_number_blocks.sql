-- Up Migration
-- Offline sales (ADR 0040). A till that is about to lose the internet reserves a block of order (token) and bill numbers
-- while it is still online, so that what it prints offline carries real, unique numbers. The server takes the numbers out
-- of the day's counters at once (they are gap-free per day for everyone else) and remembers the block; when the offline
-- sales arrive later, only a number inside a block reserved by that device (or user) is accepted.

CREATE TABLE number_blocks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id       uuid NOT NULL REFERENCES branches(id),
  business_day_id uuid NOT NULL REFERENCES business_days(id),
  device_id       uuid REFERENCES devices(id),
  doc_type        text NOT NULL CHECK (doc_type IN ('ORDER', 'BILL')),
  from_no         int  NOT NULL CHECK (from_no >= 1),
  to_no           int  NOT NULL,
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (to_no >= from_no)
);
CREATE INDEX number_blocks_lookup ON number_blocks (branch_id, business_day_id, doc_type);
CREATE TRIGGER number_blocks_immutable BEFORE UPDATE OR DELETE ON number_blocks
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- takes p_n numbers off the counter in one step; returns the first of them
CREATE FUNCTION reserve_doc_block(p_branch uuid, p_day uuid, p_type text, p_n int) RETURNS int
LANGUAGE sql AS $$
  INSERT INTO doc_counters AS c (branch_id, business_day_id, doc_type, last_no)
  VALUES (p_branch, p_day, p_type, p_n)
  ON CONFLICT (branch_id, business_day_id, doc_type)
  DO UPDATE SET last_no = c.last_no + p_n
  RETURNING last_no - p_n + 1;
$$;
