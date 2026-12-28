import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RoadIncident, demoIncidents } from '../shared/incidents.js';
import { nearestStreet, routeBetween } from '../shared/routing.js';
import { ApiError } from './service.js';

const reportSchema = z.object({ kind: z.enum(['closure', 'damage', 'works', 'hazard']), severity: z.enum(['high', 'medium', 'low']).default('medium'), streetName: z.string().min(2).max(100), description: z.string().max(240).default(''), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), wayId: z.number().optional(), edgeId: z.string().optional(), radiusM: z.number().min(20).max(500).default(120), scope: z.enum(['segment', 'street']).default('street'), zoneId: z.string().default('naaldwijk') });
const routeSchema = z.object({ from: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }), to: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }) });

type FeedResult = { incidents: RoadIncident[]; lastSync: number; stale: boolean; source: 'demo' | 'official' | 'mixed' };

async function redis(command: (string | number)[]) {
  const url = process.env.UPSTASH_REDIS_REST_URL; const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Redis request failed (${response.status})`);
  const body = await response.json() as { result?: unknown; error?: string }; if (body.error) throw new Error(body.error); return body.result;
}
function hashEntries(value: unknown): [string, string][] {
  if (Array.isArray(value)) { const entries: [string, string][] = []; for (let index = 0; index < value.length; index += 2) entries.push([String(value[index]), String(value[index + 1])]); return entries; }
  if (value && typeof value === 'object') return Object.entries(value as Record<string, string>); return [];
}

function normalizeFeature(feature: unknown): RoadIncident | null {
  if (!feature || typeof feature !== 'object') return null;
  const item = feature as { id?: string | number; properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } };
  const properties = item.properties ?? {};
  const geometry = item.geometry;
  let point: { lat: number; lng: number } | null = null;
  if (geometry?.type === 'Point' && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) point = { lng: Number(geometry.coordinates[0]), lat: Number(geometry.coordinates[1]) };
  if (geometry?.type === 'LineString' && Array.isArray(geometry.coordinates) && geometry.coordinates.length) { const coordinates = geometry.coordinates as number[][]; const mid = coordinates[Math.floor(coordinates.length / 2)]; if (mid?.length >= 2) point = { lng: Number(mid[0]), lat: Number(mid[1]) }; }
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const rawKind = String(properties.kind ?? properties.type ?? properties.category ?? 'hazard').toLowerCase();
  const kind = /clos|blocked/.test(rawKind) ? 'closure' : /damage|pothole|surface/.test(rawKind) ? 'damage' : /work|construction/.test(rawKind) ? 'works' : 'hazard';
  const status = /clear|resolved|inactive/.test(String(properties.status ?? 'active').toLowerCase()) ? 'cleared' : 'active';
  const reported = Date.parse(String(properties.reportedAt ?? properties.updatedAt ?? properties.timestamp ?? ''));
  const streetName = String(properties.streetName ?? properties.road ?? properties.name ?? nearestStreet(point)?.name ?? 'Unknown street').slice(0, 100);
  return { id: `feed-${item.id ?? `${point.lat}-${point.lng}-${streetName}`}`, kind, severity: String(properties.severity ?? 'medium') === 'high' ? 'high' : String(properties.severity ?? '') === 'low' ? 'low' : 'medium', status, streetName, description: String(properties.description ?? properties.message ?? 'Official road alert').slice(0, 240), source: 'official', confidence: 'verified', reportedAt: Number.isFinite(reported) ? reported : Date.now(), confirmations: Number(properties.confirmations ?? 1), radiusM: Math.max(20, Math.min(500, Number(properties.radiusM ?? 120))), scope: properties.scope === 'street' ? 'street' : 'segment', wayId: typeof properties.wayId === 'number' ? properties.wayId : undefined, zoneId: String(properties.zoneId ?? 'naaldwijk'), ...point };
}

export class RoadService {
  private reports = new Map<string, RoadIncident>();
  private feed: RoadIncident[] = [];
  private lastSync = 0;
  private feedError = false;
  private demo = demoIncidents();

  private async readReports() {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      const data = await redis(['HGETALL', 'relay:road-reports:v1']);
      return hashEntries(data).map(([, value]) => JSON.parse(value) as RoadIncident);
    }
    return [...this.reports.values()];
  }
  private async saveReport(report: RoadIncident) {
    this.reports.set(report.id, report);
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) await redis(['HSET', 'relay:road-reports:v1', report.id, JSON.stringify(report)]);
  }
  private async refreshFeed() {
    const url = process.env.ROAD_FEED_URL;
    if (!url) return;
    if (Date.now() - this.lastSync < 30000 && !this.feedError) return;
    try {
      const response = await fetch(url, { headers: process.env.ROAD_FEED_TOKEN ? { Authorization: `Bearer ${process.env.ROAD_FEED_TOKEN}` } : {}, signal: AbortSignal.timeout(7000) });
      if (!response.ok) throw new Error(`Feed returned ${response.status}`);
      const body = await response.json() as { features?: unknown[]; incidents?: unknown[] };
      const features = body.features ?? body.incidents ?? [];
      this.feed = features.map(normalizeFeature).filter((item): item is RoadIncident => Boolean(item));
      this.lastSync = Date.now(); this.feedError = false;
    } catch { this.feedError = true; }
  }
  async list(): Promise<FeedResult> {
    await this.refreshFeed();
    const reports = await this.readReports();
    const incidents = [...this.feed, ...reports, ...this.demo.filter((item) => !reports.some((report) => report.id === item.id))].filter((item) => item.status === 'active' && (!item.expiresAt || item.expiresAt > Date.now()));
    return { incidents, lastSync: this.lastSync || Date.now(), stale: this.feedError, source: this.feed.length ? 'mixed' : process.env.ROAD_FEED_URL ? 'official' : 'demo' };
  }
  async report(input: unknown) {
    const data = reportSchema.parse(input);
    const street = nearestStreet(data);
    const report: RoadIncident = { ...data, id: `report-${randomUUID()}`, source: 'community', confidence: 'reported', status: 'active', reportedAt: Date.now(), confirmations: 1, streetName: data.streetName || street?.name || 'Unknown street', wayId: data.wayId ?? street?.wayId, edgeIds: data.edgeId ? [data.edgeId] : undefined };
    await this.saveReport(report);
    return report;
  }
  async confirm(id: string) {
    const report = (await this.readReports()).find((item) => item.id === id);
    if (!report) throw new ApiError(404, 'NOT_FOUND', 'Report not found.');
    const updated = { ...report, confirmations: report.confirmations + 1, confidence: report.confirmations + 1 >= 2 ? 'verified' as const : 'reported' as const };
    await this.saveReport(updated); return updated;
  }
  async clear(id: string, token?: string) {
    if (process.env.ROAD_ADMIN_TOKEN && token !== process.env.ROAD_ADMIN_TOKEN) throw new ApiError(403, 'FORBIDDEN', 'A road moderator token is required.');
    const report = (await this.readReports()).find((item) => item.id === id) ?? this.demo.find((item) => item.id === id);
    if (!report) throw new ApiError(404, 'NOT_FOUND', 'Incident not found.');
    const updated = { ...report, status: 'cleared' as const }; await this.saveReport(updated); return updated;
  }
  async route(input: unknown) { const data = routeSchema.parse(input); const feed = await this.list(); return { ...routeBetween(data.from, data.to, feed.incidents), feedSource: feed.source, feedStale: feed.stale }; }
}
