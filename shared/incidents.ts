import { Point } from './domain.js';

export type IncidentKind = 'closure' | 'damage' | 'works' | 'hazard';
export type IncidentSource = 'demo' | 'official' | 'community';
export type IncidentConfidence = 'verified' | 'reported' | 'unverified';
export type RoadIncident = Point & {
  id: string;
  kind: IncidentKind;
  severity: 'high' | 'medium' | 'low';
  status: 'active' | 'cleared';
  streetName: string;
  description: string;
  source: IncidentSource;
  confidence: IncidentConfidence;
  reportedAt: number;
  expiresAt?: number;
  confirmations: number;
  radiusM: number;
  scope?: 'segment' | 'street';
  wayId?: number;
  edgeIds?: string[];
  zoneId: string;
};

export function demoIncidents(now = Date.now()): RoadIncident[] {
  return [
    { id: 'demo-molenstraat', kind: 'closure', severity: 'high', status: 'active', streetName: 'Molenstraat', description: 'Road closed for utility work. Residential access is affected.', source: 'demo', confidence: 'verified', reportedAt: now - 8 * 60000, confirmations: 3, radiusM: 250, scope: 'street', wayId: 7567472, zoneId: 'naaldwijk', lat: 51.99489, lng: 4.2074 },
    { id: 'demo-pauwstraat', kind: 'closure', severity: 'high', status: 'active', streetName: 'Pauwstraat', description: 'Service street blocked by a temporary barrier.', source: 'demo', confidence: 'verified', reportedAt: now - 17 * 60000, confirmations: 2, radiusM: 150, scope: 'street', wayId: 7567833, zoneId: 'naaldwijk', lat: 51.99248, lng: 4.20702 },
    { id: 'demo-koningstraat', kind: 'damage', severity: 'medium', status: 'active', streetName: 'Koningstraat', description: 'Reported surface damage; approach carefully.', source: 'demo', confidence: 'reported', reportedAt: now - 24 * 60000, confirmations: 1, radiusM: 130, scope: 'segment', wayId: 7567640, zoneId: 'naaldwijk', lat: 51.99242, lng: 4.20797 },
  ];
}

export function incidentLabel(kind: IncidentKind): string {
  return { closure: 'Road closed', damage: 'Road damage', works: 'Roadworks', hazard: 'Road hazard' }[kind];
}
export function incidentColor(kind: IncidentKind): string { return { closure: '#ff6b70', damage: '#ffbd66', works: '#a995f8', hazard: '#f4cf62' }[kind]; }
