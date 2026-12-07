ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS razorpay_payment_id text,
  ADD COLUMN IF NOT EXISTS razorpay_refund_id text,
  ADD COLUMN IF NOT EXISTS refund_status text;

CREATE TABLE IF NOT EXISTS razorpay_checkouts (
  id serial PRIMARY KEY,
  razorpay_order_id text NOT NULL UNIQUE,
  customer_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submission_key text NOT NULL,
  amount_paise integer NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  payload_json text NOT NULL,
  status text NOT NULL DEFAULT 'created',
  razorpay_payment_id text,
  razorpay_refund_id text,
  refund_status text,
  failure_reason text,
  order_id integer REFERENCES orders(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS razorpay_checkouts_customer_idx
  ON razorpay_checkouts(customer_id, created_at);
CREATE INDEX IF NOT EXISTS razorpay_checkouts_order_idx
  ON razorpay_checkouts(order_id);
