import test from 'node:test';
import assert from 'node:assert/strict';
import { PLACES, resolveZone } from '../shared/domain';
import { demoIncidents, RoadIncident } from '../shared/incidents';
import { edgeMatchesIncident, isHardBlocked, nearestStreet, roadGraph, routeBetween } from '../shared/routing';

const pickup = PLACES[0];
const destination = PLACES[3];

test('street graph includes residential, living, and service roads', () => {
  const types = new Set(roadGraph.edges.map((edge) => edge.highway));
  assert.ok(types.has('residential'));
  assert.ok(types.has('service'));
  assert.ok(types.has('living_street'));
  assert.ok(roadGraph.edges.length > 1000);
});

test('default route follows the OpenStreetMap graph', () => {
  const route = routeBetween(pickup, destination, demoIncidents());
  assert.equal(route.status, 'ok');
  assert.ok(route.points.length > 3);
  assert.ok(route.distanceMeters > 0);
  assert.ok(route.edgeIds.length > 0);
});

test('verified minor-street closure is hard-blocked and reroutes when possible', () => {
  const baseline = routeBetween(pickup, destination, []);
  assert.equal(baseline.status, 'ok');
  let rerouted = false;
  for (const id of baseline.edgeIds) {
    const edge = roadGraph.edgeById.get(id);
    if (!edge || !['residential', 'living_street', 'service', 'unclassified'].includes(edge.highway)) continue;
    const point = { lat: (edge.points[0].lat + edge.points[1].lat) / 2, lng: (edge.points[0].lng + edge.points[1].lng) / 2 };
    const incident: RoadIncident = { id: 'test-closure', kind: 'closure', severity: 'high', status: 'active', streetName: edge.name, description: 'Test closure', source: 'official', confidence: 'verified', reportedAt: Date.now(), confirmations: 2, radiusM: 40, wayId: edge.wayId, edgeIds: [id], zoneId: 'naaldwijk', ...point };
    assert.equal(edgeMatchesIncident(edge, incident), true);
    assert.equal(isHardBlocked(edge, [incident]), true);
    const route = routeBetween(pickup, destination, [incident]);
    if (route.status === 'ok' && !route.edgeIds.includes(id)) { assert.ok(route.avoidedIncidents.includes(incident.id)); rerouted = true; break; }
  }
  assert.equal(rerouted, true);
});

test('unverified closure is not hard-blocked until confirmed', () => {
  const edge = roadGraph.edges.find((item) => item.name === 'Molenstraat')!;
  const incident = { ...demoIncidents()[0], confidence: 'reported' as const, confirmations: 1, edgeIds: [edge.id] };
  assert.equal(isHardBlocked(edge, [incident]), false);
  assert.equal(isHardBlocked(edge, [{ ...incident, confirmations: 2 }]), true);
});

test('nearest street resolves a minor road and geofence resolves the correct zone', () => {
  const street = nearestStreet({ lat: 51.99489, lng: 4.2074 });
  assert.ok(street);
  assert.equal(street?.name, 'Molenstraat');
  assert.equal(resolveZone(pickup)?.id, 'naaldwijk');
  assert.equal(resolveZone({ lat: 52.0072, lng: 4.2245 })?.id, 'honselersdijk');
});
