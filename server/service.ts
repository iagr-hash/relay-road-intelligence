import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { demoDrivers } from '../shared/demo.js';
import { Driver, Place, Trip, TripState, distanceMeters, etaMinutes, getZone, isValidPoint, resolveZone } from '../shared/domain.js';
import { createStores, DriverRecord } from './store.js';

const pointSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const placeSchema = pointSchema.extend({ id: z.string().min(1), name: z.string().min(1).max(120), address: z.string().max(200), zoneId: z.string().min(1) });
const pingSchema = pointSchema.extend({ sessionId: z.string().min(1), seq: z.number().int().nonnegative(), heading: z.number().min(0).max(360).nullable().optional(), speedMps: z.number().min(0).max(100).nullable().optional(), accuracyM: z.number().min(0).max(10000).nullable().optional(), timestamp: z.number().optional() });
const onlineSchema = pointSchema.extend({ name: z.string().min(2).max(80), vehicle: z.string().min(2).max(80), zoneId: z.string().optional(), accuracyM: z.number().min(0).max(10000).optional() });
const tripSchema = z.object({ pickup: placeSchema, destination: placeSchema, driverId: z.string().optional(), zoneId: z.string().min(1), idempotencyKey: z.string().min(8).max(120).optional() });

export class ApiError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

export function publicDriver(record: DriverRecord | Driver): Driver {
  const { sessionId: _session, token: _token, seq: _seq, ...driver } = record as DriverRecord;
  return { ...driver, plate: driver.source === 'gps' ? '••• ' + driver.plate.slice(-3) : driver.plate };
}

export class RelayService {
  private stores = createStores();
  readonly shared = this.stores.shared;
  readonly persistent = this.stores.persistent;

  async drivers(zoneId?: string): Promise<Driver[]> {
    const live = (await this.stores.driverStore.list()).filter((driver) => Date.now() - driver.updatedAt < 30000 && driver.status !== 'offline');
    const demo = demoDrivers().filter((driver) => !live.some((real) => real.id === driver.id));
    return [...live.map(publicDriver), ...demo].filter((driver) => !zoneId || driver.zoneId === zoneId);
  }

  async online(input: unknown, accessCode?: string) {
    if (process.env.DRIVER_ACCESS_CODE && accessCode !== process.env.DRIVER_ACCESS_CODE) throw new ApiError(403, 'FORBIDDEN', 'A valid driver access code is required.');
    const data = onlineSchema.parse(input);
    const zone = resolveZone(data);
    if (!zone) throw new ApiError(422, 'OUTSIDE_SERVICE_AREA', 'This location is outside the configured demo service area.');
    const id = `gps-${randomUUID()}`;
    const token = randomUUID();
    const sessionId = randomUUID();
    const record: DriverRecord = { id, name: data.name, initials: data.name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase(), color: '#d5fa46', vehicle: data.vehicle, plate: 'LIVE', rating: 5, trips: 0, lat: data.lat, lng: data.lng, heading: 0, speedMps: 0, accuracyM: data.accuracyM ?? 20, updatedAt: Date.now(), zoneId: zone.id, status: 'available', source: 'gps', sessionId, token, seq: 0 };
    await this.stores.driverStore.put(record);
    return { driver: publicDriver(record), sessionId, token };
  }

  async ping(id: string, token: string, input: unknown) {
    const data = pingSchema.parse(input);
    const record = await this.stores.driverStore.get(id);
    if (!record || record.token !== token) throw new ApiError(401, 'UNAUTHORIZED', 'Driver session is invalid.');
    if (record.sessionId !== data.sessionId) throw new ApiError(409, 'SESSION_CHANGED', 'Start a new online session.');
    if (data.seq <= record.seq) return { ok: true, seq: record.seq, ignored: true };
    if (data.timestamp && Math.abs(Date.now() - data.timestamp) > 60000) throw new ApiError(422, 'STALE_TIMESTAMP', 'Location timestamp is too old.');
    const zone = resolveZone(data);
    const updated: DriverRecord = { ...record, lat: data.lat, lng: data.lng, heading: data.heading ?? record.heading, speedMps: data.speedMps ?? 0, accuracyM: data.accuracyM ?? record.accuracyM, updatedAt: Date.now(), zoneId: zone?.id ?? 'outside', status: zone ? record.status === 'busy' ? 'busy' : 'available' : 'offline', seq: data.seq };
    await this.stores.driverStore.put(updated);
    return { ok: true, seq: data.seq, zoneId: updated.zoneId, serverTimestamp: Date.now() };
  }

  async offline(id: string, token: string) {
    const record = await this.stores.driverStore.get(id);
    if (!record || record.token !== token) throw new ApiError(401, 'UNAUTHORIZED', 'Driver session is invalid.');
    if (record.status === 'busy') throw new ApiError(409, 'ACTIVE_TRIP', 'Complete or cancel the active trip before going offline.');
    await this.stores.driverStore.remove(id);
    return { ok: true };
  }

  async createTrip(input: unknown) {
    const data = tripSchema.parse(input);
    if (!isValidPoint(data.pickup) || !isValidPoint(data.destination)) throw new ApiError(422, 'INVALID_LOCATION', 'Pickup and destination must be valid coordinates.');
    const zone = getZone(data.zoneId);
    if (zone.id !== data.zoneId) throw new ApiError(422, 'INVALID_ZONE', 'Choose a configured service area.');
    if (data.idempotencyKey) {
      const existingId = await this.stores.idempotency.get(data.idempotencyKey);
      if (existingId) { const existing = await this.stores.tripStore.get(existingId); if (existing) return existing; }
    }
    const available = (await this.drivers(zone.id)).filter((driver) => driver.status === 'available');
    const selected = data.driverId ? available.find((driver) => driver.id === data.driverId) : available.sort((a, b) => distanceMeters(a, data.pickup) - distanceMeters(b, data.pickup))[0];
    if (!selected) throw new ApiError(409, 'NO_DRIVER', 'No available drivers were found in this area.');
    const trip: Trip = { id: `trip-${randomUUID()}`, riderId: `rider-${randomUUID()}`, driverId: selected.id, state: 'assigned', pickup: data.pickup as Place, destination: data.destination as Place, zoneId: zone.id, createdAt: Date.now(), updatedAt: Date.now(), etaSeconds: etaMinutes(selected, data.pickup) * 60, distanceMeters: Math.round(distanceMeters(selected, data.pickup)), source: selected.source === 'demo' ? 'demo' : 'live', token: randomUUID() };
    await this.stores.tripStore.put(trip);
    if (data.idempotencyKey) await this.stores.idempotency.put(data.idempotencyKey, trip.id);
    return trip;
  }

  async trip(id: string, token?: string) {
    const trip = await this.stores.tripStore.get(id);
    if (!trip) throw new ApiError(404, 'NOT_FOUND', 'Trip not found.');
    const driver = trip.driverId ? await this.stores.driverStore.get(trip.driverId) : null;
    if (trip.token && token !== trip.token && (!driver || token !== driver.token)) throw new ApiError(401, 'UNAUTHORIZED', 'Trip access token is invalid.');
    return trip;
  }

  async transition(id: string, token: string | undefined, state: TripState) {
    const trip = await this.trip(id, token);
    if (state !== 'cancelled' && trip.driverId) { const driver = await this.stores.driverStore.get(trip.driverId); if (!driver || token !== driver.token) throw new ApiError(403, 'FORBIDDEN', 'Only the assigned driver may update trip progress.'); }
    const allowed: Record<TripState, TripState[]> = { searching: ['assigned', 'cancelled'], assigned: ['arrived', 'cancelled'], arrived: ['in_progress', 'cancelled'], in_progress: ['completed', 'cancelled'], completed: [], cancelled: [] };
    if (!allowed[trip.state].includes(state)) throw new ApiError(409, 'INVALID_TRANSITION', `Cannot change ${trip.state} to ${state}.`);
    const updated = { ...trip, state, updatedAt: Date.now(), etaSeconds: state === 'arrived' ? 0 : trip.etaSeconds };
    await this.stores.tripStore.put(updated);
    return updated;
  }
}
