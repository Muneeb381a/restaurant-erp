-- Up Migration
-- A cashier or waiter must be able to take a dish off an order after it was sent to the kitchen (the guest changes their
-- mind, the wrong dish was punched). Until now only OWNER and MANAGER could, so the floor staff were refused.
-- The safeguards stay: a reason of at least 3 characters is required, the void is audited (ITEM_VOID_AFTER_SEND) and the
-- kitchen is told to stop with a cancel ticket. The owner can take the permission away again on the Roles screen.
INSERT INTO role_permissions(role_id, permission_code)
SELECT r.id, 'kot.void'
  FROM roles r
 WHERE r.code IN ('CASHIER', 'CAPTAIN')
ON CONFLICT DO NOTHING;
