import express, { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { ApiError, RelayService } from './service.js';
import { RoadService } from './road-service.js';
import { PLACES, ZONES, resolveZone } from '../shared/domain.js';

export function createApp(realtime = false) {
  const app = express();
  const service = new RelayService();
  const roads = new RoadService();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use('/api', (_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.get('/api/health', (_request, response) => response.json({ ok: true, mode: service.shared || service.persistent ? 'live' : 'demo', realtime, version: '1.0.0' }));
  app.get('/api/zones', (_request, response) => response.json({ zones: ZONES, places: PLACES }));
  app.get('/api/road-incidents', async (_request, response, next) => { try { response.json(await roads.list()); } catch (error) { next(error); } });
  app.post('/api/road-incidents', async (request, response, next) => { try { response.status(201).json(await roads.report(request.body)); } catch (error) { next(error); } });
  app.post('/api/road-incidents/:id/confirm', async (request, response, next) => { try { response.json(await roads.confirm(request.params.id)); } catch (error) { next(error); } });
  app.post('/api/road-incidents/:id/clear', async (request, response, next) => { try { response.json(await roads.clear(request.params.id, request.get('authorization')?.replace(/^Bearer /, ''))); } catch (error) { next(error); } });
  app.post('/api/route', async (request, response, next) => { try { response.json(await roads.route(request.body)); } catch (error) { next(error); } });
  app.post('/api/zones/resolve', (request, response) => {
    const point = request.body;
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return response.status(400).json({ error: { code: 'INVALID_LOCATION', message: 'A valid latitude and longitude are required.' } });
    const zone = resolveZone(point);
    response.json({ zone, supported: Boolean(zone), revision: 1 });
  });
  app.get('/api/drivers', async (request, response, next) => { try { response.json({ drivers: await service.drivers(typeof request.query.zone === 'string' ? request.query.zone : undefined), updatedAt: Date.now() }); } catch (error) { next(error); } });
  app.post('/api/drivers/online', async (request, response, next) => { try { response.status(201).json(await service.online(request.body, request.get('x-driver-code'))); } catch (error) { next(error); } });
  app.post('/api/drivers/:id/location', async (request, response, next) => { try { response.json(await service.ping(request.params.id, request.get('authorization')?.replace(/^Bearer /, '') ?? '', request.body)); } catch (error) { next(error); } });
  app.post('/api/drivers/:id/offline', async (request, response, next) => { try { response.json(await service.offline(request.params.id, request.get('authorization')?.replace(/^Bearer /, '') ?? '')); } catch (error) { next(error); } });
  app.post('/api/trips', async (request, response, next) => { try { response.status(201).json(await service.createTrip(request.body)); } catch (error) { next(error); } });
  app.get('/api/trips/:id', async (request, response, next) => { try { response.json(await service.trip(request.params.id, request.get('authorization')?.replace(/^Bearer /, ''))); } catch (error) { next(error); } });
  app.post('/api/trips/:id/cancel', async (request, response, next) => { try { response.json(await service.transition(request.params.id, request.get('authorization')?.replace(/^Bearer /, ''), 'cancelled')); } catch (error) { next(error); } });
  app.post('/api/trips/:id/events', async (request, response, next) => { try { const state = request.body.state; if (!['arrived', 'in_progress', 'completed'].includes(state)) throw new ApiError(422, 'INVALID_STATE', 'Unsupported trip event.'); response.json(await service.transition(request.params.id, request.get('authorization')?.replace(/^Bearer /, ''), state)); } catch (error) { next(error); } });
  app.use('/api', (_request, response) => response.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } }));
  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof ZodError) return response.status(422).json({ error: { code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'Invalid input.' } });
    if (error instanceof ApiError) return response.status(error.status).json({ error: { code: error.code, message: error.message } });
    console.error('[relay-api]', error instanceof Error ? error.message : 'Unknown error');
    response.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'The service is temporarily unavailable.' } });
  });
  return { app, service, roads };
}
