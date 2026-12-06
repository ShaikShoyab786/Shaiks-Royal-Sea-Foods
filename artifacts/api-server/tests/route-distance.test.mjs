import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_DELIVERY_SETTINGS,
  HUB_LAT,
  HUB_LNG,
} from "@workspace/delivery";
import {
  getRoadDeliveryQuote,
  getRoadDistanceKm,
  invalidateRouteQuoteCache,
  RouteDistanceError,
} from "../src/lib/routeDistance.ts";

function restoreEnvironment(t, previousKey) {
  t.after(() => {
    if (previousKey === undefined) delete process.env.GOOGLE_MAPS_ROUTES_API_KEY;
    else process.env.GOOGLE_MAPS_ROUTES_API_KEY = previousKey;
  });
}

test("road quote uses a one-way driving route, applies ₹10/km rounding, and caches the result", async (t) => {
  const previousKey = process.env.GOOGLE_MAPS_ROUTES_API_KEY;
  restoreEnvironment(t, previousKey);
  process.env.GOOGLE_MAPS_ROUTES_API_KEY = "test-only-server-key";

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  let requestCount = 0;
  let requestBody;
  let requestHeaders;
  globalThis.fetch = async (_url, options) => {
    requestCount += 1;
    requestBody = JSON.parse(options.body);
    requestHeaders = options.headers;
    return new Response(JSON.stringify({ routes: [{ distanceMeters: 3300 }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const quote = await getRoadDeliveryQuote(16.501234, 80.696543);
  assert.deepEqual(quote, { distanceKm: 3.3, deliveryCharge: 33 });
  assert.equal(requestCount, 1);
  assert.equal(requestHeaders["X-Goog-FieldMask"], "routes.distanceMeters");
  assert.equal(requestHeaders["X-Goog-Api-Key"], "test-only-server-key");
  assert.equal(requestBody.travelMode, "DRIVE");
  assert.equal(requestBody.routingPreference, "TRAFFIC_UNAWARE");
  assert.equal(requestBody.computeAlternativeRoutes, false);
  assert.deepEqual(requestBody.origin.location.latLng, {
    latitude: HUB_LAT,
    longitude: HUB_LNG,
  });
  assert.deepEqual(requestBody.destination.location.latLng, {
    latitude: 16.501234,
    longitude: 80.696543,
  });

  assert.equal(await getRoadDistanceKm(16.501234, 80.696543), 3.3);
  assert.equal(requestCount, 1, "a repeated quote for the same point should use the short-lived cache");
});

test("missing server key fails explicitly without making a route request", async (t) => {
  const previousKey = process.env.GOOGLE_MAPS_ROUTES_API_KEY;
  restoreEnvironment(t, previousKey);
  delete process.env.GOOGLE_MAPS_ROUTES_API_KEY;

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    throw new Error("fetch should not be called");
  };

  await assert.rejects(
    getRoadDeliveryQuote(16.511111, 80.611111),
    (error) => error instanceof RouteDistanceError && error.reason === "missing_key",
  );
  assert.equal(requestCount, 0);
});

test("Routes API failures are surfaced and never replaced by straight-line distance", async (t) => {
  const previousKey = process.env.GOOGLE_MAPS_ROUTES_API_KEY;
  restoreEnvironment(t, previousKey);
  process.env.GOOGLE_MAPS_ROUTES_API_KEY = "test-only-server-key";

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response("{}", { status: 403 });

  await assert.rejects(
    getRoadDeliveryQuote(16.522222, 80.622222),
    (error) => error instanceof RouteDistanceError &&
      error.reason === "upstream_error" &&
      error.upstreamStatus === 403,
  );
});

test("a road route beyond 30 km is unavailable and never receives a delivery fee", async (t) => {
  const previousKey = process.env.GOOGLE_MAPS_ROUTES_API_KEY;
  restoreEnvironment(t, previousKey);
  process.env.GOOGLE_MAPS_ROUTES_API_KEY = "test-only-server-key";

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return new Response(JSON.stringify({ routes: [{ distanceMeters: 30_001 }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await assert.rejects(
    getRoadDeliveryQuote(16.577777, 80.677777),
    (error) => error instanceof RouteDistanceError && error.reason === "delivery_unavailable",
  );
  assert.equal(requestCount, 1);
});

test("custom hub location bypasses old hub cache and uses custom max distance and slabs", async (t) => {
  const previousKey = process.env.GOOGLE_MAPS_ROUTES_API_KEY;
  restoreEnvironment(t, previousKey);
  process.env.GOOGLE_MAPS_ROUTES_API_KEY = "test-only-server-key";
  invalidateRouteQuoteCache();

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = [];
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ routes: [{ distanceMeters: 35_000 }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const extendedSettings = {
    ...DEFAULT_DELIVERY_SETTINGS,
    hubLatitude: 16.51,
    hubLongitude: 80.66,
    maxDistanceKm: 40,
  };

  const quote = await getRoadDeliveryQuote(16.6, 80.7, extendedSettings);
  assert.equal(quote.distanceKm, 35);
  // 5*10 + 5*7 + 25*5 = 50 + 35 + 125 = 210
  assert.equal(quote.deliveryCharge, 210);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].origin.location.latLng, {
    latitude: 16.51,
    longitude: 80.66,
  });
});
