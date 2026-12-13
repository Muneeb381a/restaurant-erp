-- Up Migration
-- A restaurant can be a MIRROR (ADR 0042): its real work happens on the restaurant's own computer, and this copy only
-- receives what the computer sends, for viewing reports from anywhere. A mirror refuses sales here (two places must
-- never create the same bill number). The sync key is stored as a hash only; it is shown once, when created.
ALTER TABLE tenants
  ADD COLUMN mirror_mode    boolean NOT NULL DEFAULT false,
  ADD COLUMN sync_key_hash  text,
  ADD COLUMN last_sync_at   timestamptz,
  ADD COLUMN last_sync_seq  bigint;
