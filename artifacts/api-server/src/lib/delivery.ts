// Hub location: Sri Keerthi Function Hall, Kanuru, Vijayawada
export const HUB_LAT = 16.4926266;
export const HUB_LNG = 80.6853127;

// Delivery charge: ₹10 per kilometer from the hub
export const RATE_PER_KM = 10;

/**
 * Haversine distance between two lat/lng coordinates in km
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calculate delivery charge in ₹
 * Round the distance-based fare to the nearest whole rupee.
 */
export function calcDeliveryCharge(distanceKm: number): number {
  return Math.round(distanceKm * RATE_PER_KM);
}
