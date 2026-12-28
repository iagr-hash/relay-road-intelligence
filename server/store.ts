import pg from 'pg';
import type { Driver, Trip } from '../shared/domain.js';

export type DriverRecord = Driver & { sessionId: string; token: string; seq: number };

interface DriverStore {
  list(): Promise<DriverRecord[]>;
  get(id: string): Promise<DriverRecord | null>;
  put(driver: DriverRecord): Promise<void>;
  remove(id: string): Promise<void>;
}
interface TripStore {
  get(id: string): Promise<Trip | null>;
  put(trip: Trip): Promise<void>;
  list(): Promise<Trip[]>;
}
interface IdempotencyStore { get(key: string): Promise<string | null>; put(key: string, tripId: string): Promise<void>; }

class MemoryDriverStore implements DriverStore {
  private records = new Map<string, DriverRecord>();
  async list() { return [...this.records.values()]; }
  async get(id: string) { return this.records.get(id) ?? null; }
  async put(driver: DriverRecord) { this.records.set(driver.id, driver); }
  async remove(id: string) { this.records.delete(id); }
}
class MemoryTripStore implements TripStore {
  private records = new Map<string, Trip>();
  async get(id: string) { return this.records.get(id) ?? null; }
  async put(trip: Trip) { this.records.set(trip.id, trip); }
  async list() { return [...this.records.values()]; }
}
class MemoryIdempotencyStore implements IdempotencyStore {
  private records = new Map<string, { id: string; expires: number }>();
  async get(key: string) { const value = this.records.get(key); if (value && value.expires > Date.now()) return value.id; this.records.delete(key); return null; }
  async put(key: string, id: string) { this.records.set(key, { id, expires: Date.now() + 3600000 }); }
}

class RedisClient {
  constructor(private url: string, private token: string) {}
  async command<T = unknown>(...command: (string | number)[]): Promise<T> {
    const response = await fetch(this.url, { method: 'POST', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Redis request failed (${response.status})`);
    const body = await response.json() as { result?: T; error?: string };
    if (body.error) throw new Error(body.error);
    return body.result as T;
  }
}

function hashEntries(value: unknown): [string, string][] {
  if (Array.isArray(value)) {
    const entries: [string, string][] = [];
    for (let index = 0; index < value.length; index += 2) entries.push([String(value[index]), String(value[index + 1])]);
    return entries;
  }
  if (value && typeof value === 'object') return Object.entries(value as Record<string, string>);
  return [];
}

class RedisDriverStore implements DriverStore {
  constructor(private redis: RedisClient) {}
  async list() { const value = await this.redis.command('HGETALL', 'relay:drivers:v1'); return hashEntries(value).map(([, data]) => JSON.parse(data) as DriverRecord); }
  async get(id: string) { const value = await this.redis.command<string | null>('HGET', 'relay:drivers:v1', id); return value ? JSON.parse(value) as DriverRecord : null; }
  async put(driver: DriverRecord) { await this.redis.command('HSET', 'relay:drivers:v1', driver.id, JSON.stringify(driver)); }
  async remove(id: string) { await this.redis.command('HDEL', 'relay:drivers:v1', id); }
}
class RedisTripStore implements TripStore {
  constructor(private redis: RedisClient) {}
  async get(id: string) { const value = await this.redis.command<string | null>('GET', `relay:trip:v1:${id}`); return value ? JSON.parse(value) as Trip : null; }
  async put(trip: Trip) { await this.redis.command('SET', `relay:trip:v1:${trip.id}`, JSON.stringify(trip), 'EX', 86400); }
  async list() { return []; }
}
class RedisIdempotencyStore implements IdempotencyStore {
  constructor(private redis: RedisClient) {}
  async get(key: string) { return this.redis.command<string | null>('GET', `relay:idempotency:v1:${key}`); }
  async put(key: string, id: string) { await this.redis.command('SET', `relay:idempotency:v1:${key}`, id, 'EX', 3600, 'NX'); }
}

class PostgresTripStore implements TripStore {
  private pool: pg.Pool;
  constructor(connectionString: string) { this.pool = new pg.Pool({ connectionString, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined, max: 3 }); }
  async get(id: string) { const result = await this.pool.query('SELECT data FROM relay_trips WHERE id = $1', [id]); return result.rows[0]?.data ?? null; }
  async put(trip: Trip) {
    await this.pool.query(`INSERT INTO relay_trips (id, rider_id, driver_id, state, data, updated_at) VALUES ($1,$2,$3,$4,$5,NOW()) ON CONFLICT (id) DO UPDATE SET rider_id=EXCLUDED.rider_id, driver_id=EXCLUDED.driver_id, state=EXCLUDED.state, data=EXCLUDED.data, updated_at=NOW()`, [trip.id, trip.riderId, trip.driverId, trip.state, JSON.stringify(trip)]);
  }
  async list() { const result = await this.pool.query('SELECT data FROM relay_trips ORDER BY updated_at DESC LIMIT 100'); return result.rows.map((row) => row.data as Trip); }
}

export function createStores() {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const redis = redisUrl && redisToken ? new RedisClient(redisUrl, redisToken) : null;
  const databaseUrl = process.env.DATABASE_URL;
  const driverStore: DriverStore = redis ? new RedisDriverStore(redis) : new MemoryDriverStore();
  const tripStore: TripStore = databaseUrl ? new PostgresTripStore(databaseUrl) : redis ? new RedisTripStore(redis) : new MemoryTripStore();
  const idempotency: IdempotencyStore = redis ? new RedisIdempotencyStore(redis) : new MemoryIdempotencyStore();
  return { driverStore, tripStore, idempotency, shared: Boolean(redis), persistent: Boolean(databaseUrl) };
}
