import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayService } from '../server/service';
import { RoadService } from '../server/road-service';
import { PLACES } from '../shared/domain';

test('demo fleet and trip idempotency work without external services', async () => {
  const service = new RelayService();
  const drivers = await service.drivers('naaldwijk');
  assert.ok(drivers.length >= 8);
  const input = { pickup: PLACES[0], destination: PLACES[3], zoneId: 'naaldwijk', driverId: 'demo-milan', idempotencyKey: 'test-idempotency-1' };
  const first = await service.createTrip(input);
  const second = await service.createTrip(input);
  assert.equal(first.id, second.id);
  assert.equal(first.state, 'assigned');
  await assert.rejects(service.trip(first.id, 'wrong-token'), /invalid/i);
});

test('road reports can be confirmed and cleared', async () => {
  const service = new RoadService();
  const report = await service.report({ kind: 'closure', severity: 'high', streetName: 'Molenstraat', description: 'Test report', lat: 51.99489, lng: 4.2074, radiusM: 100, zoneId: 'naaldwijk' });
  assert.equal(report.confidence, 'reported');
  const confirmed = await service.confirm(report.id);
  assert.equal(confirmed.confidence, 'verified');
  await service.clear(report.id);
  const feed = await service.list();
  assert.equal(feed.incidents.some((incident) => incident.id === report.id), false);
});
