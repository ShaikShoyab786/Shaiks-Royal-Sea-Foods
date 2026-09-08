ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "delivery_phone" text;

UPDATE "orders" AS orders
SET "delivery_phone" = COALESCE(users."phone", '')
FROM "users" AS users
WHERE orders."customer_id" = users."id"
  AND orders."delivery_phone" IS NULL;

ALTER TABLE "orders"
  ALTER COLUMN "delivery_phone" SET NOT NULL;