// Delivery hub: Sri Keerthi Function Hall, Kanuru, Vijayawada.
export const HUB_LAT = 16.4926266;
export const HUB_LNG = 80.6853127;
export const RATE_PER_KM = 10;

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
 * Calculate delivery charge in whole rupees, rounding to the nearest rupee.
 */
export function calcDeliveryCharge(distanceKm: number): number {
  return Math.round(distanceKm * RATE_PER_KM);
}
