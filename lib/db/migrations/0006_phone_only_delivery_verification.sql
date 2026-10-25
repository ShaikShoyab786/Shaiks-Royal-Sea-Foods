ALTER TABLE orders
  ALTER COLUMN customer_id DROP NOT NULL;

ALTER TABLE order_delivery_otps
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;
