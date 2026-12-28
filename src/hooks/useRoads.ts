import { useCallback, useEffect, useRef, useState } from 'react';
import { demoIncidents, RoadIncident } from '../../shared/incidents';
import { api } from '../lib/api';

type Feed = { incidents: RoadIncident[]; source: 'demo' | 'official' | 'mixed'; lastSync: number; stale: boolean };
function readLocal(): RoadIncident[] { try { return JSON.parse(localStorage.getItem('relay-road-reports') ?? '[]'); } catch { return []; } }
function readCleared(): string[] { try { return JSON.parse(localStorage.getItem('relay-road-cleared') ?? '[]'); } catch { return []; } }

export function useRoads() {
  const local = useRef(new Map(readLocal().map((incident) => [incident.id, incident])));
  const cleared = useRef(new Set(readCleared()));
  const [incidents, setIncidents] = useState<RoadIncident[]>(() => [...local.current.values(), ...demoIncidents().filter((item) => !cleared.current.has(item.id))]);
  const [source, setSource] = useState<'demo' | 'official' | 'mixed'>('demo');
  const [lastSync, setLastSync] = useState(Date.now());
  const [stale, setStale] = useState(false);
  const merge = useCallback((remote: RoadIncident[]) => [...local.current.values(), ...remote.filter((item) => !local.current.has(item.id) && !cleared.current.has(item.id))], []);
  const refresh = useCallback(async () => {
    try { const data = await api<Feed>('/road-incidents'); setIncidents(merge(data.incidents)); setSource(data.source); setLastSync(data.lastSync); setStale(data.stale); }
    catch { setStale(true); setIncidents(merge(demoIncidents())); }
  }, [merge]);
  useEffect(() => {
    void refresh(); const timer = setInterval(refresh, 15000);
    const event = (event: Event) => { const data = (event as CustomEvent<Feed>).detail; if (data?.incidents) { setIncidents(merge(data.incidents)); setSource(data.source); setLastSync(data.lastSync); setStale(data.stale); } };
    window.addEventListener('relay:roads', event);
    return () => { clearInterval(timer); window.removeEventListener('relay:roads', event); };
  }, [refresh, merge]);
  const addLocal = useCallback((incident: RoadIncident) => { local.current.set(incident.id, incident); try { localStorage.setItem('relay-road-reports', JSON.stringify([...local.current.values()])); } catch { /* optional */ } setIncidents((current) => [incident, ...current.filter((item) => item.id !== incident.id)]); }, []);
  const clearLocal = useCallback((id: string) => { local.current.delete(id); cleared.current.add(id); try { localStorage.setItem('relay-road-reports', JSON.stringify([...local.current.values()])); localStorage.setItem('relay-road-cleared', JSON.stringify([...cleared.current])); } catch { /* optional */ } setIncidents((current) => current.filter((item) => item.id !== id)); }, []);
  return { incidents, source, lastSync, stale, refresh, addLocal, clearLocal };
}
