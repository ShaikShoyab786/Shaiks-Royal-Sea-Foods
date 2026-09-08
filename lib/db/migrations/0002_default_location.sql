ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "default_latitude" real,
  ADD COLUMN IF NOT EXISTS "default_longitude" real;