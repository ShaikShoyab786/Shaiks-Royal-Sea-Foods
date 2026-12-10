ALTER TABLE coupons
  DROP CONSTRAINT IF EXISTS coupons_order_date_scope_check;

ALTER TABLE coupons
  ADD CONSTRAINT coupons_order_date_scope_check
  CHECK (order_date_scope IN ('all', 'today_only', 'advance_only'));
