import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRupees, getPackPricing, roundCurrency } from "../src/lib/productPricing.ts";

test("pack discount math uses the selected pack's regular and offer prices", () => {
  const oneKg = getPackPricing({
    id: "one-kg",
    label: "1 kg",
    weightGrams: 1000,
    price: 600,
    regularPrice: 1000,
    offerPrice: 600,
    discountEnabled: true,
  });
  assert.equal(oneKg.sellingPrice, 600);
  assert.equal(oneKg.savings, 400);
  assert.equal(oneKg.discountPercent, 40);

  const halfKg = getPackPricing({
    id: "half-kg",
    label: "500 g",
    weightGrams: 500,
    price: 350,
    regularPrice: 550,
    offerPrice: 350,
    discountEnabled: true,
  });
  assert.equal(halfKg.sellingPrice, 350);
  assert.equal(halfKg.savings, 200);
  assert.equal(halfKg.discountPercent, 36);
});

test("disabled and legacy packs keep their regular selling price with no promotional values", () => {
  const disabled = getPackPricing({
    id: "disabled",
    label: "1 kg",
    weightGrams: 1000,
    price: 1000,
    regularPrice: 1000,
    offerPrice: 600,
    discountEnabled: false,
  });
  assert.equal(disabled.sellingPrice, 1000);
  assert.equal(disabled.discountEnabled, false);
  assert.equal(disabled.savings, 0);

  const legacy = getPackPricing({
    id: "legacy",
    label: "500 g",
    weightGrams: 500,
    price: 250,
  });
  assert.equal(legacy.regularPrice, 250);
  assert.equal(legacy.sellingPrice, 250);
  assert.equal(legacy.discountEnabled, false);
});

test("currency formatting rounds to paise and formats rupees for customers", () => {
  assert.equal(roundCurrency(12.345), 12.35);
  assert.equal(formatRupees(1000), "₹1,000");
  assert.equal(formatRupees(12.345), "₹12.35");
});
