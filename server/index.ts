import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Server } from 'socket.io';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3001);
const { app, service, roads } = createApp(true);
const server = createServer(app);
const io = new Server(server, { cors: { origin: false }, maxHttpBufferSize: 16000 });
let timer: NodeJS.Timeout | undefined;

io.on('connection', (socket) => {
  socket.on('zone:subscribe', (zoneId: unknown) => { if (typeof zoneId === 'string' && zoneId.length < 80) { for (const room of socket.rooms) if (room.startsWith('zone:')) socket.leave(room); socket.join(`zone:${zoneId}`); } });
  socket.on('disconnect', () => {});
});

async function broadcast() {
  try { const drivers = await service.drivers(); io.emit('drivers:updated', { drivers, updatedAt: Date.now() }); } catch { /* REST remains available; do not crash the gateway. */ }
}
async function broadcastRoads() {
  try { io.emit('roads:updated', await roads.list()); } catch { /* REST remains available; do not crash the gateway. */ }
}
let roadTimer: NodeJS.Timeout | undefined;
if (process.env.NODE_ENV !== 'test') { timer = setInterval(broadcast, 3000); roadTimer = setInterval(broadcastRoads, 15000); }

const dist = path.resolve('dist');
if (existsSync(dist)) { app.use(express.static(dist)); app.get('*', (_request, response) => response.sendFile(path.join(dist, 'index.html'))); }
server.listen(port, '0.0.0.0', () => console.log(`Relay API and Socket.IO listening on ${port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { if (timer) clearInterval(timer); if (roadTimer) clearInterval(roadTimer); io.close(); server.close(); process.exit(0); });
