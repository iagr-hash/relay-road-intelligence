import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { demoDrivers } from '../../shared/demo';
import { Driver, Health } from '../../shared/domain';
import { api } from '../lib/api';

export type Connection = 'connecting' | 'live' | 'polling' | 'demo';

export function useFleet(zoneId: string) {
  const [drivers, setDrivers] = useState<Driver[]>(() => demoDrivers());
  const [health, setHealth] = useState<Health>({ ok: false, mode: 'demo', realtime: false, version: '1.0.0' });
  const [connection, setConnection] = useState<Connection>('connecting');
  const socket = useRef<Socket | null>(null);
  const zoneRef = useRef(zoneId);
  zoneRef.current = zoneId;

  useEffect(() => {
    let active = true;
    let interval: ReturnType<typeof setInterval> | undefined;
    let currentSocket: Socket | null = null;
    const refresh = async () => {
      try {
        const data = await api<{ drivers: Driver[] }>('/drivers');
        if (active) { setDrivers(data.drivers); setConnection((value) => value === 'live' ? value : 'polling'); }
      } catch {
        if (active) { setDrivers(demoDrivers()); setConnection('demo'); }
      }
    };
    const start = async () => {
      try {
        const data = await api<Health>('/health');
        if (!active) return;
        setHealth(data);
        await refresh();
        if (data.realtime) {
          currentSocket = io({ path: '/socket.io', transports: ['websocket', 'polling'], reconnectionAttempts: 3, timeout: 4000 });
          socket.current = currentSocket;
          currentSocket.on('connect', () => { setConnection('live'); currentSocket?.emit('zone:subscribe', zoneRef.current); });
          currentSocket.on('disconnect', () => setConnection('polling'));
          currentSocket.on('connect_error', () => setConnection('polling'));
          currentSocket.on('drivers:updated', (payload: { drivers: Driver[] }) => { if (active) setDrivers(payload.drivers); });
          currentSocket.on('roads:updated', (payload: unknown) => window.dispatchEvent(new CustomEvent('relay:roads', { detail: payload })));
        }
      } catch { if (active) { setConnection('demo'); setDrivers(demoDrivers()); } }
      interval = setInterval(() => { if (!currentSocket?.connected) void refresh(); }, 3000);
    };
    void start();
    return () => { active = false; if (interval) clearInterval(interval); currentSocket?.disconnect(); socket.current = null; };
  }, []);

  useEffect(() => { socket.current?.emit('zone:subscribe', zoneId); }, [zoneId]);
  return { drivers, health, connection };
}
