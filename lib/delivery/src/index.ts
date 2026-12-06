// Default delivery hub: Sri Keerthi Function Hall, Kanuru, Vijayawada.
export const HUB_LAT = 16.4926266;
export const HUB_LNG = 80.6853127;
export const RATE_PER_KM = 10;
export const FIRST_DELIVERY_BAND_KM = 5;
export const SECOND_DELIVERY_BAND_KM = 10;
export const SECOND_DELIVERY_RATE_PER_KM = 7;
export const ADDITIONAL_DELIVERY_RATE_PER_KM = 5;
export const MAX_DELIVERY_DISTANCE_KM = 30;

export interface DeliveryFareSlab {
  /** Upper distance threshold (km) for this slab; null covers the remaining distance up to maxDistanceKm. */
  upToKm: number | null;
  ratePerKm: number;
}

export interface DeliverySettings {
  version: 1;
  hubName: string;
  hubAddress: string;
  hubLatitude: number;
  hubLongitude: number;
  maxDistanceKm: number;
  slabs: DeliveryFareSlab[];
}

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
  version: 1,
  hubName: "Kanuru Hub",
  hubAddress: "Sri Keerthi Function Hall, Kanuru, Vijayawada",
  hubLatitude: HUB_LAT,
  hubLongitude: HUB_LNG,
  maxDistanceKm: MAX_DELIVERY_DISTANCE_KM,
  slabs: [
    { upToKm: FIRST_DELIVERY_BAND_KM, ratePerKm: RATE_PER_KM },
    { upToKm: SECOND_DELIVERY_BAND_KM, ratePerKm: SECOND_DELIVERY_RATE_PER_KM },
    { upToKm: null, ratePerKm: ADDITIONAL_DELIVERY_RATE_PER_KM },
  ],
};

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/**
 * Validates admin-editable hub location, delivery range, and progressive km slabs.
 */
export function validateDeliverySettings(
  input: unknown,
): { ok: true; data: DeliverySettings } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Delivery settings must be an object." };
  }
  const raw = input as Record<string, unknown>;
  if (raw.version !== 1) {
    return { ok: false, error: "Unsupported delivery settings version." };
  }
  const hubName = typeof raw.hubName === "string" ? raw.hubName.trim() : "";
  if (hubName.length < 1 || hubName.length > 100) {
    return { ok: false, error: "Hub name must be between 1 and 100 characters." };
  }
  const hubAddress = typeof raw.hubAddress === "string" ? raw.hubAddress.trim() : "";
  if (hubAddress.length < 5 || hubAddress.length > 500) {
    return { ok: false, error: "Hub address must be between 5 and 500 characters." };
  }
  if (!isFiniteInRange(raw.hubLatitude, -90, 90)) {
    return { ok: false, error: "Hub latitude must be between -90 and 90." };
  }
  if (!isFiniteInRange(raw.hubLongitude, -180, 180)) {
    return { ok: false, error: "Hub longitude must be between -180 and 180." };
  }
  if (!isFiniteInRange(raw.maxDistanceKm, 1, 200)) {
    return { ok: false, error: "Max delivery distance must be between 1 and 200 km." };
  }
  const maxDistanceKm = Math.round(raw.maxDistanceKm * 10) / 10;

  if (!Array.isArray(raw.slabs) || raw.slabs.length < 1 || raw.slabs.length > 10) {
    return { ok: false, error: "Configure between 1 and 10 progressive fare slabs." };
  }

  const normalizedSlabs: DeliveryFareSlab[] = [];
  let previousKm = 0;

  for (let index = 0; index < raw.slabs.length; index++) {
    const slab = raw.slabs[index] as Record<string, unknown> | null;
    if (!slab || typeof slab !== "object") {
      return { ok: false, error: `Fare slab #${index + 1} is invalid.` };
    }
    if (!isFiniteInRange(slab.ratePerKm, 0, 1000)) {
      return { ok: false, error: `Slab #${index + 1} rate must be between ₹0 and ₹1,000 per km.` };
    }
    const ratePerKm = Math.round(slab.ratePerKm * 100) / 100;
    const isLast = index === raw.slabs.length - 1;

    if (isLast) {
      if (slab.upToKm !== null && slab.upToKm !== undefined) {
        return { ok: false, error: "The final fare slab must cover the remaining distance up to the max radius." };
      }
      normalizedSlabs.push({ upToKm: null, ratePerKm });
    } else {
      if (!isFiniteInRange(slab.upToKm, previousKm + 0.1, maxDistanceKm - 0.1)) {
        return {
          ok: false,
          error: `Slab #${index + 1} upper limit must be greater than ${previousKm} km and less than ${maxDistanceKm} km.`,
        };
      }
      const upToKm = Math.round(slab.upToKm * 10) / 10;
      previousKm = upToKm;
      normalizedSlabs.push({ upToKm, ratePerKm });
    }
  }

  return {
    ok: true,
    data: {
      version: 1,
      hubName,
      hubAddress,
      hubLatitude: raw.hubLatitude,
      hubLongitude: raw.hubLongitude,
      maxDistanceKm,
      slabs: normalizedSlabs,
    },
  };
}

export function normalizeDeliverySettings(input: unknown): DeliverySettings {
  const result = validateDeliverySettings(input);
  return result.ok ? result.data : DEFAULT_DELIVERY_SETTINGS;
}

/**
 * Haversine distance between two latitude/longitude coordinates, in km.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const earthRadiusKm = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Calculate the progressive delivery charge in whole rupees, rounding to the
 * nearest rupee. Distances beyond the configured delivery radius are rejected.
 */
export function calcDeliveryCharge(
  distanceKm: number,
  settings: DeliverySettings = DEFAULT_DELIVERY_SETTINGS,
): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError("Delivery distance must be a finite, non-negative number.");
  }
  if (distanceKm > settings.maxDistanceKm) {
    throw new RangeError(`Delivery is unavailable beyond ${settings.maxDistanceKm} km.`);
  }

  let rawCharge = 0;
  let coveredKm = 0;
  for (const slab of settings.slabs) {
    if (distanceKm <= coveredKm) break;
    const upperKm = slab.upToKm === null
      ? settings.maxDistanceKm
      : Math.min(slab.upToKm, settings.maxDistanceKm);
    const bandDistance = Math.min(distanceKm, upperKm) - coveredKm;
    if (bandDistance > 0) {
      rawCharge += bandDistance * slab.ratePerKm;
    }
    coveredKm = upperKm;
  }

  return Math.round(rawCharge);
}
