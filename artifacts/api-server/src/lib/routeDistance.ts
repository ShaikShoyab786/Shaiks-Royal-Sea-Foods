import {
  calcDeliveryCharge,
  DEFAULT_DELIVERY_SETTINGS,
  HUB_LAT,
  HUB_LNG,
  type DeliverySettings,
} from "@workspace/delivery";

const ROUTES_API_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const ROUTE_QUOTE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_ROUTE_QUOTES = 500;

type RouteFailureReason = "missing_key" | "upstream_error" | "no_route" | "delivery_unavailable";

export interface HubCoordinates {
  latitude: number;
  longitude: number;
}

export class RouteDistanceError extends Error {
  readonly reason: RouteFailureReason;
  readonly upstreamStatus?: number;

  constructor(
    reason: RouteFailureReason,
    upstreamStatus?: number,
  ) {
    super("Road distance is currently unavailable.");
    this.name = "RouteDistanceError";
    this.reason = reason;
    this.upstreamStatus = upstreamStatus;
  }
}

type CachedRoute = { distanceKm: number; expiresAt: number };

const routeQuoteCache = new Map<string, CachedRoute>();
const pendingRouteRequests = new Map<string, Promise<number>>();

export function invalidateRouteQuoteCache() {
  routeQuoteCache.clear();
}

function cacheKey(origin: HubCoordinates, latitude: number, longitude: number) {
  return `${origin.latitude},${origin.longitude}->${latitude},${longitude}`;
}

function pruneExpiredCache(now: number) {
  for (const [key, quote] of routeQuoteCache) {
    if (quote.expiresAt <= now) routeQuoteCache.delete(key);
  }
  while (routeQuoteCache.size >= MAX_CACHED_ROUTE_QUOTES) {
    const oldestKey = routeQuoteCache.keys().next().value;
    if (oldestKey === undefined) break;
    routeQuoteCache.delete(oldestKey);
  }
}

async function fetchRoadDistanceKm(
  latitude: number,
  longitude: number,
  origin: HubCoordinates,
): Promise<number> {
  const apiKey = process.env.GOOGLE_MAPS_ROUTES_API_KEY?.trim();
  if (!apiKey) throw new RouteDistanceError("missing_key");

  let response: Response;
  try {
    response = await fetch(ROUTES_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters",
      },
      body: JSON.stringify({
        origin: {
          location: {
            latLng: { latitude: origin.latitude, longitude: origin.longitude },
          },
        },
        destination: {
          location: {
            latLng: { latitude, longitude },
          },
        },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        computeAlternativeRoutes: false,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new RouteDistanceError("upstream_error");
  }

  if (!response.ok) {
    throw new RouteDistanceError("upstream_error", response.status);
  }

  let payload: { routes?: Array<{ distanceMeters?: number }> };
  try {
    payload = await response.json() as { routes?: Array<{ distanceMeters?: number }> };
  } catch {
    throw new RouteDistanceError("upstream_error", response.status);
  }

  const distanceMeters = payload.routes?.[0]?.distanceMeters;
  if (typeof distanceMeters !== "number" || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    throw new RouteDistanceError("no_route", response.status);
  }

  return distanceMeters / 1000;
}

export async function getRoadDistanceKm(
  latitude: number,
  longitude: number,
  origin: HubCoordinates = { latitude: HUB_LAT, longitude: HUB_LNG },
): Promise<number> {
  if (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new RouteDistanceError("no_route");
  }

  const key = cacheKey(origin, latitude, longitude);
  const now = Date.now();
  const cached = routeQuoteCache.get(key);
  if (cached && cached.expiresAt > now) return cached.distanceKm;

  const pending = pendingRouteRequests.get(key);
  if (pending) return pending;

  const request = fetchRoadDistanceKm(latitude, longitude, origin);
  pendingRouteRequests.set(key, request);
  try {
    const distanceKm = await request;
    pruneExpiredCache(Date.now());
    routeQuoteCache.set(key, {
      distanceKm,
      expiresAt: Date.now() + ROUTE_QUOTE_TTL_MS,
    });
    return distanceKm;
  } finally {
    pendingRouteRequests.delete(key);
  }
}

export async function getRoadDeliveryQuote(
  latitude: number,
  longitude: number,
  settings: DeliverySettings = DEFAULT_DELIVERY_SETTINGS,
) {
  const distanceKm = await getRoadDistanceKm(latitude, longitude, {
    latitude: settings.hubLatitude,
    longitude: settings.hubLongitude,
  });
  if (distanceKm > settings.maxDistanceKm) {
    throw new RouteDistanceError("delivery_unavailable");
  }
  return {
    distanceKm,
    deliveryCharge: calcDeliveryCharge(distanceKm, settings),
  };
}
