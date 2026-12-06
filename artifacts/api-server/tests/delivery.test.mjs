import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calcDeliveryCharge,
  DEFAULT_DELIVERY_SETTINGS,
  haversineKm,
  HUB_LAT,
  HUB_LNG,
  MAX_DELIVERY_DISTANCE_KM,
  RATE_PER_KM,
  validateDeliverySettings,
} from "../../../lib/delivery/src/index.ts";

test("checkout delivery estimates use progressive slabs up to 30 km", () => {
  assert.equal(HUB_LAT, 16.4926266);
  assert.equal(HUB_LNG, 80.6853127);
  assert.equal(RATE_PER_KM, 10);
  assert.equal(MAX_DELIVERY_DISTANCE_KM, 30);

  // 0-5 km @ ₹10/km, 5.1-10 km @ ₹7/km, 10.1-30 km @ ₹5/km
  const distancesAndCharges = [
    [0, 0],
    [0.24, 2],
    [0.5, 5],
    [1.26, 13],
    [2, 20],
    [5, 50],
    [5.1, 51],   // 50 + 0.7 = 50.7 -> 51
    [6, 57],     // 50 + 7
    [7, 64],     // 50 + 14
    [10, 85],    // 50 + 35
    [12, 95],    // 50 + 35 + 10
    [15, 110],   // 50 + 35 + 25
    [30, 185],   // 50 + 35 + 100
  ];

  for (const [distanceKm, expectedCharge] of distancesAndCharges) {
    const latitude = HUB_LAT + (distanceKm / 6371) * (180 / Math.PI);
    const measuredDistance = haversineKm(HUB_LAT, HUB_LNG, latitude, HUB_LNG);
    assert.ok(Math.abs(measuredDistance - distanceKm) < 1e-9);
    assert.equal(calcDeliveryCharge(distanceKm), expectedCharge);
  }
  assert.throws(() => calcDeliveryCharge(30.001), /unavailable/i);
  assert.throws(() => calcDeliveryCharge(Number.NaN), /finite/i);
});

test("custom admin delivery settings validate and extend max radius and fare slabs", () => {
  const customInput = {
    version: 1,
    hubName: "Benz Circle Hub",
    hubAddress: "Benz Circle, Vijayawada, Andhra Pradesh",
    hubLatitude: 16.499,
    hubLongitude: 80.654,
    maxDistanceKm: 40,
    slabs: [
      { upToKm: 5, ratePerKm: 12 },
      { upToKm: 15, ratePerKm: 8 },
      { upToKm: null, ratePerKm: 6 },
    ],
  };

  const validated = validateDeliverySettings(customInput);
  assert.equal(validated.ok, true);
  if (!validated.ok) return;

  // 35 km: (5*12) + (10*8) + (20*6) = 60 + 80 + 120 = 260
  assert.equal(calcDeliveryCharge(35, validated.data), 260);
  assert.equal(calcDeliveryCharge(40, validated.data), 290);
  assert.throws(() => calcDeliveryCharge(40.1, validated.data), /40 km/i);

  const invalidOrder = validateDeliverySettings({
    ...DEFAULT_DELIVERY_SETTINGS,
    slabs: [
      { upToKm: 10, ratePerKm: 10 },
      { upToKm: 5, ratePerKm: 7 },
      { upToKm: null, ratePerKm: 5 },
    ],
  });
  assert.equal(invalidOrder.ok, false);

  const exceedingMax = validateDeliverySettings({
    ...DEFAULT_DELIVERY_SETTINGS,
    maxDistanceKm: 10,
    slabs: [
      { upToKm: 5, ratePerKm: 10 },
      { upToKm: 10, ratePerKm: 7 },
      { upToKm: null, ratePerKm: 5 },
    ],
  });
  assert.equal(exceedingMax.ok, false);
});
