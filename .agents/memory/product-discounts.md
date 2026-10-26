---
name: Product discount snapshots
description: Pricing model for per-pack discounts and preserving historical order prices without a schema migration.
---

Per-pack products keep `regularPrice`, `offerPrice`, `discountEnabled`, and the effective selling `price` together in `pack_options`. The server is authoritative: when a discount is active, `price` is the offer; otherwise it is the regular price. Legacy packs without discount metadata are treated as regular-price packs.

**Why:** Order records already store `unit_price`, `total`, and `price_per_kg`. New discounted orders snapshot the actual selling amount in `unit_price`/`total` and the regular-price-per-weight reference in `price_per_kg`, allowing the historical breakdown to remain stable if the product offer changes without adding a migration.

**How to apply:** Keep discounts specific to each pack, never calculate pack selling prices from kilograms, and ensure order creation always reads the current effective price from the database rather than trusting the browser.
