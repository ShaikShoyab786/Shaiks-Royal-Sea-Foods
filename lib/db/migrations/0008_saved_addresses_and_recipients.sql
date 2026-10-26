CREATE TABLE saved_addresses (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (label IN ('Home', 'Office', 'Other')),
  address text NOT NULL,
  latitude real,
  longitude real,
  is_primary boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saved_addresses_coordinates_pair_check CHECK (
    (latitude IS NULL AND longitude IS NULL) OR
    (latitude IS NOT NULL AND longitude IS NOT NULL)
  )
);

CREATE INDEX saved_addresses_user_id_idx ON saved_addresses(user_id);
CREATE UNIQUE INDEX saved_addresses_one_primary_per_user_idx
  ON saved_addresses(user_id)
  WHERE is_primary = true;

-- Preserve current profile values; legacy coordinates may no longer match
-- the address text, so imported addresses require a fresh map confirmation.
INSERT INTO saved_addresses (user_id, label, address, latitude, longitude, is_primary)
SELECT u.id, 'Home', btrim(u.default_address), NULL, NULL, true
FROM users AS u
WHERE u.role = 'customer'
  AND u.default_address IS NOT NULL
  AND btrim(u.default_address) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM saved_addresses AS existing WHERE existing.user_id = u.id
  );

ALTER TABLE orders
  ADD COLUMN recipient_name text,
  ADD COLUMN submission_key text;

CREATE UNIQUE INDEX orders_submission_key_unique_idx
  ON orders(customer_id, submission_key)
  WHERE submission_key IS NOT NULL;
