CREATE TABLE coupons (
  id serial PRIMARY KEY,
  code text NOT NULL,
  discount_type text NOT NULL,
  discount_value real NOT NULL,
  minimum_subtotal real NOT NULL DEFAULT 0,
  maximum_discount_amount real,
  starts_at timestamptz,
  expires_at timestamptz,
  max_redemptions integer,
  max_redemptions_per_customer integer,
  is_active boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupons_code_format_check CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  CONSTRAINT coupons_discount_type_check CHECK (discount_type IN ('fixed', 'percentage')),
  CONSTRAINT coupons_discount_value_positive_check CHECK (discount_value > 0),
  CONSTRAINT coupons_percentage_range_check CHECK (discount_type <> 'percentage' OR discount_value <= 100),
  CONSTRAINT coupons_minimum_subtotal_nonnegative_check CHECK (minimum_subtotal >= 0),
  CONSTRAINT coupons_maximum_discount_check CHECK (
    maximum_discount_amount IS NULL OR
    (discount_type = 'percentage' AND maximum_discount_amount > 0)
  ),
  CONSTRAINT coupons_max_redemptions_positive_check CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  CONSTRAINT coupons_customer_limit_positive_check CHECK (
    max_redemptions_per_customer IS NULL OR max_redemptions_per_customer > 0
  ),
  CONSTRAINT coupons_validity_dates_check CHECK (
    starts_at IS NULL OR expires_at IS NULL OR starts_at < expires_at
  )
);

CREATE UNIQUE INDEX coupons_code_unique_idx ON coupons(code);
CREATE INDEX coupons_active_dates_idx ON coupons(is_active, starts_at, expires_at);

ALTER TABLE orders
  ADD COLUMN coupon_id integer REFERENCES coupons(id) ON DELETE SET NULL,
  ADD COLUMN coupon_code_snapshot text,
  ADD COLUMN coupon_discount_type_snapshot text,
  ADD COLUMN coupon_discount_value_snapshot real,
  ADD COLUMN coupon_discount real NOT NULL DEFAULT 0;

CREATE TABLE coupon_redemptions (
  id serial PRIMARY KEY,
  coupon_id integer NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  customer_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'reserved',
  created_at timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz,
  released_at timestamptz,
  CONSTRAINT coupon_redemptions_status_check CHECK (status IN ('reserved', 'redeemed', 'released'))
);

CREATE UNIQUE INDEX coupon_redemptions_order_unique_idx ON coupon_redemptions(order_id);
CREATE INDEX coupon_redemptions_coupon_status_idx ON coupon_redemptions(coupon_id, status);
CREATE INDEX coupon_redemptions_customer_coupon_status_idx
  ON coupon_redemptions(customer_id, coupon_id, status);
