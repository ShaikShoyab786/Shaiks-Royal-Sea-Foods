// Delivery hub: Sri Keerthi Function Hall, Kanuru, Vijayawada.
export const HUB_LAT = 16.4926266;
export const HUB_LNG = 80.6853127;
export const RATE_PER_KM = 10;
export const FIRST_DELIVERY_BAND_KM = 5;
export const ADDITIONAL_DELIVERY_RATE_PER_KM = 6;
export const MAX_DELIVERY_DISTANCE_KM = 15;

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
 * nearest rupee. Distances beyond the supported delivery area are rejected.
 */
export function calcDeliveryCharge(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError("Delivery distance must be a finite, non-negative number.");
  }
  if (distanceKm > MAX_DELIVERY_DISTANCE_KM) {
    throw new RangeError("Delivery is unavailable beyond 15 km.");
  }
  const rawCharge = distanceKm <= FIRST_DELIVERY_BAND_KM
    ? distanceKm * RATE_PER_KM
    : FIRST_DELIVERY_BAND_KM * RATE_PER_KM +
      (distanceKm - FIRST_DELIVERY_BAND_KM) * ADDITIONAL_DELIVERY_RATE_PER_KM;
  return Math.round(rawCharge);
}
