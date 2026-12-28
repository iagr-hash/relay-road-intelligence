import booleanPointInPolygon from '@turf/boolean-point-in-polygon';

export type Point = { lat: number; lng: number };
export type Zone = {
  id: string;
  name: string;
  shortName: string;
  center: Point;
  zoom: number;
  polygon: number[][][];
};
export type Place = Point & { id: string; name: string; address: string; zoneId: string };
export type Driver = Point & {
  id: string;
  name: string;
  initials: string;
  color: string;
  vehicle: string;
  plate: string;
  rating: number;
  trips: number;
  heading: number;
  speedMps: number;
  accuracyM: number;
  updatedAt: number;
  zoneId: string;
  status: 'available' | 'busy' | 'offline';
  source: 'demo' | 'gps';
  etaMinutes?: number;
};
export type TripState = 'searching' | 'assigned' | 'arrived' | 'in_progress' | 'completed' | 'cancelled';
export type Trip = {
  id: string;
  riderId: string;
  driverId: string | null;
  state: TripState;
  pickup: Place;
  destination: Place;
  zoneId: string;
  createdAt: number;
  updatedAt: number;
  etaSeconds: number | null;
  distanceMeters: number | null;
  source: 'demo' | 'live';
  token?: string;
};
export type Health = { ok: boolean; mode: 'demo' | 'live'; realtime: boolean; version: string };
export type Activity = { id: string; title: string; detail: string; time: number; kind: 'info' | 'success' | 'warning' };

function box(center: Point, halfLat: number, halfLng: number): number[][][] {
  return [[
    [center.lng - halfLng, center.lat - halfLat],
    [center.lng + halfLng, center.lat - halfLat],
    [center.lng + halfLng, center.lat + halfLat],
    [center.lng - halfLng, center.lat + halfLat],
    [center.lng - halfLng, center.lat - halfLat],
  ]];
}

export const ZONES: Zone[] = [
  { id: 'naaldwijk', name: 'Naaldwijk', shortName: 'Naaldwijk', center: { lat: 51.9942, lng: 4.2097 }, zoom: 14, polygon: box({ lat: 51.9942, lng: 4.2097 }, 0.018, 0.026) },
  { id: 'honselersdijk', name: 'Honselersdijk', shortName: 'Honselersdijk', center: { lat: 52.0072, lng: 4.2245 }, zoom: 14, polygon: box({ lat: 52.0072, lng: 4.2245 }, 0.012, 0.018) },
  { id: 'wateringen', name: 'Wateringen', shortName: 'Wateringen', center: { lat: 52.0242, lng: 4.2752 }, zoom: 14, polygon: box({ lat: 52.0242, lng: 4.2752 }, 0.014, 0.02) },
  { id: 'de-lier', name: 'De Lier', shortName: 'De Lier', center: { lat: 51.9751, lng: 4.2492 }, zoom: 14, polygon: box({ lat: 51.9751, lng: 4.2492 }, 0.014, 0.02) },
];

export const PLACES: Place[] = [
  { id: 'naaldwijk-centre', name: 'Naaldwijk Centrum', address: 'Havenstraat / Verdilaan, Naaldwijk', lat: 51.9942, lng: 4.2097, zoneId: 'naaldwijk' },
  { id: 'westlandse-markt', name: 'Westlandse Markt', address: 'Markt, Naaldwijk', lat: 51.9929, lng: 4.2078, zoneId: 'naaldwijk' },
  { id: 'gemeentehuis', name: 'Gemeentehuis Westland', address: 'Verdilaan, Naaldwijk', lat: 51.9958, lng: 4.2082, zoneId: 'naaldwijk' },
  { id: 'de-tuinen', name: 'Winkelcentrum De Tuinen', address: 'De Tuinen, Naaldwijk', lat: 51.9974, lng: 4.2038, zoneId: 'naaldwijk' },
  { id: 'honselersdijk', name: 'Honselersdijk Centrum', address: 'Honselersdijk', lat: 52.0072, lng: 4.2245, zoneId: 'honselersdijk' },
  { id: 'wateringen', name: 'Wateringen Centrum', address: 'Wateringen', lat: 52.0242, lng: 4.2752, zoneId: 'wateringen' },
  { id: 'de-lier', name: 'De Lier Centrum', address: 'De Lier', lat: 51.9751, lng: 4.2492, zoneId: 'de-lier' },
];

export function getZone(id: string): Zone { return ZONES.find((zone) => zone.id === id) ?? ZONES[0]; }
export function resolveZone(point: Point): Zone | null {
  const matches = ZONES.filter((zone) => booleanPointInPolygon([point.lng, point.lat], { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: zone.polygon } }));
  return matches.sort((a, b) => distanceMeters(point, a.center) - distanceMeters(point, b.center))[0] ?? null;
}
export function distanceMeters(a: Point, b: Point): number {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}
export function etaMinutes(driver: Point, pickup: Point): number { return Math.max(2, Math.ceil(distanceMeters(driver, pickup) / 300)); }
export function formatDistance(meters: number): string { return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`; }
export function headingBetween(a: Point, b: Point): number {
  const dx = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180);
  const dy = b.lat - a.lat;
  return (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
}
export function isValidPoint(value: unknown): value is Point {
  if (!value || typeof value !== 'object') return false;
  const point = value as Point;
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) && point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180;
}
