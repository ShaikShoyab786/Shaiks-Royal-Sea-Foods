ALTER TABLE products
  ADD COLUMN IF NOT EXISTS pack_options jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

UPDATE products
SET pack_options = jsonb_build_array(
  jsonb_build_object(
    'id', 'legacy-' || id::text,
    'label', trim(trailing '.0' from weight_kg::text) || ' kg',
    'weightGrams', round(weight_kg * 1000),
    'price', round((price_per_kg * weight_kg)::numeric, 2)
  )
)
WHERE pack_options = '[]'::jsonb;

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS pack_option_id text,
  ADD COLUMN IF NOT EXISTS pack_label text,
  ADD COLUMN IF NOT EXISTS unit_price real;

UPDATE order_items
SET
  pack_label = trim(trailing '.0' from weight_kg::text) || ' kg',
  unit_price = total
WHERE pack_label IS NULL OR unit_price IS NULL;

UPDATE notification_preferences
SET
  notifications_enabled = true,
  sound_enabled = true,
  vibration_enabled = true,
  updated_at = now();

CREATE TABLE IF NOT EXISTS notification_sound_settings (
  id serial PRIMARY KEY,
  role text NOT NULL,
  event text NOT NULL,
  label text NOT NULL,
  audio_url text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS notification_sound_settings_role_event_idx
  ON notification_sound_settings(role, event);

INSERT INTO notification_sound_settings (role, event, label)
VALUES
  ('admin', 'new_order', 'New order'),
  ('executive', 'assignment_offer', 'Delivery assignment offer'),
  ('customer', 'order_update', 'Order status update'),
  ('customer', 'cart_added', 'Item added to cart'),
  ('customer', 'order_placed', 'Order placed')
ON CONFLICT (role, event) DO NOTHING;
