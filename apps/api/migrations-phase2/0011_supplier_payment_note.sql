-- Up Migration
-- A payment to a supplier can say what it was for ("part payment for the meat bill", a cheque number). Until now the note
-- only went to the audit log. It is kept on the payment, which stays append-only.

ALTER TABLE supplier_payments ADD COLUMN note text CHECK (note IS NULL OR length(note) <= 300);
