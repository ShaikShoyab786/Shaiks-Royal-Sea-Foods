ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1;

ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS order_date_scope text NOT NULL DEFAULT 'all';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coupons_order_date_scope_check'
  ) THEN
    ALTER TABLE coupons
      ADD CONSTRAINT coupons_order_date_scope_check
      CHECK (order_date_scope IN ('all', 'advance_only'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS product_daily_stock (
  id serial PRIMARY KEY,
  product_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  pack_option_id text NOT NULL,
  stock_date text NOT NULL,
  total_stock integer,
  advance_cap integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS product_daily_stock_unique_idx
  ON product_daily_stock(product_id, pack_option_id, stock_date);

CREATE INDEX IF NOT EXISTS product_daily_stock_date_idx
  ON product_daily_stock(stock_date);
