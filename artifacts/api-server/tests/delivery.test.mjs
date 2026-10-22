import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calcDeliveryCharge,
  haversineKm,
  HUB_LAT,
  HUB_LNG,
  RATE_PER_KM,
} from "../../../lib/delivery/src/index.ts";

test("checkout delivery estimates use the Kanuru hub and ₹10/km rule", () => {
  assert.equal(HUB_LAT, 16.4926266);
  assert.equal(HUB_LNG, 80.6853127);
  assert.equal(RATE_PER_KM, 10);

  const distancesAndCharges = [
    [0, 0],
    [0.24, 2],
    [0.5, 5],
    [1.26, 13],
    [3, 30],
  ];

  for (const [distanceKm, expectedCharge] of distancesAndCharges) {
    const latitude = HUB_LAT + (distanceKm / 6371) * (180 / Math.PI);
    const measuredDistance = haversineKm(HUB_LAT, HUB_LNG, latitude, HUB_LNG);
    assert.ok(Math.abs(measuredDistance - distanceKm) < 1e-9);
    assert.equal(calcDeliveryCharge(measuredDistance), expectedCharge);
  }
});
