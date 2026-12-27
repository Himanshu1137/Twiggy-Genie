import { CITIES, type CityInfo } from '../config.js';

const EARTH_RADIUS_KM = 6371;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Travel time model for Indian metro scooter delivery (~24 km/h avg + 2 min pickup buffer).
 */
export function estimateTravelMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return 15;
  return Math.max(5, Math.round(distanceKm * 2.5 + 2));
}

export function estimateEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.max(10, Math.round(prepMinutes) + estimateTravelMinutes(distanceKm));
}

export function resolveCity(rawCity?: string | null): CityInfo {
  if (!rawCity) return CITIES.Bengaluru;
  const norm = rawCity.trim().toLowerCase();
  const aliases: Record<string, string> = {
    bangalore: 'Bengaluru',
    blr: 'Bengaluru',
    bengaluru: 'Bengaluru',
    bombay: 'Mumbai',
    bom: 'Mumbai',
    mumbai: 'Mumbai',
    'new delhi': 'Delhi',
    delhi: 'Delhi',
    del: 'Delhi',
    ncr: 'Delhi',
    hyd: 'Hyderabad',
    hyderabad: 'Hyderabad',
    madras: 'Chennai',
    chennai: 'Chennai',
    maa: 'Chennai',
    pune: 'Pune',
    poona: 'Pune',
    pnq: 'Pune',
  };
  const key = aliases[norm];
  if (key && CITIES[key]) return CITIES[key];
  for (const city of Object.values(CITIES)) {
    if (city.name.toLowerCase() === norm) return city;
  }
  return CITIES.Bengaluru;
}

