import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity as ActivityIcon, ArrowDownLeft, ArrowRight, ArrowUpRight, Bell, CarFront, Check, CheckCircle2, ChevronDown, ChevronRight, CircleHelp, Clock3, Compass, Flag, Gauge, Layers, LocateFixed, MapPin, MapPinned, Menu, Minus, Navigation, Plus, Radio, RefreshCw, Route, Search, Settings2, ShieldCheck, Signal, SlidersHorizontal, Star, TriangleAlert, Users, Wifi, WifiOff, X } from 'lucide-react';
import MapCanvas, { MapHandle } from './components/MapCanvas';
import Modal from './components/Modal';
import PlaceField from './components/PlaceField';
import { useFleet } from './hooks/useFleet';
import { useRoads } from './hooks/useRoads';
import { api } from './lib/api';
import { Activity, Driver, PLACES, Place, Point, Trip, TripState, ZONES, distanceMeters, etaMinutes, formatDistance, getZone, resolveZone } from '../shared/domain';
import { RoadIncident, incidentColor, incidentLabel } from '../shared/incidents';
import { nearestStreet, roadGraph, roadNames, routeBetween } from '../shared/routing';

type ModalName = 'trips' | 'drivers' | 'activity' | 'settings' | 'help' | 'profile' | 'report' | 'incident' | 'places' | 'route' | null;
type DriverSession = { id: string; sessionId: string; token: string; seq: number };
const defaultPickup = PLACES[0];
const defaultDestination = PLACES[3];
const initialActivity: Activity[] = [
  { id: 'a1', title: 'Street-level feed connected', detail: 'Residential and service roads are included in routing.', time: Date.now() - 60000, kind: 'success' },
  { id: 'a2', title: 'Molenstraat closure verified', detail: 'Demo road intelligence: closure is excluded from routes.', time: Date.now() - 8 * 60000, kind: 'warning' },
  { id: 'a3', title: 'Demo fleet is ready', detail: 'Eight simulated drivers are available in Naaldwijk.', time: Date.now() - 12 * 60000, kind: 'info' },
];

function readHistory(): Trip[] { try { return JSON.parse(localStorage.getItem('relay-trip-history') ?? '[]'); } catch { return []; } }
function relativeTime(time: number) { const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000)); return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`; }
function initials(name: string) { return name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase(); }
function BrandMark() { return <svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#d5fa46"/><path d="M11 25V15a4 4 0 0 1 4-4h10M29 15v10a4 4 0 0 1-4 4H15" stroke="#11160a" strokeWidth="3.1" strokeLinecap="round"/><path d="m20 16 4 4-4 4m-4-4h8" stroke="#11160a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function Avatar({ driver, size = 'normal' }: { driver: Driver; size?: 'small' | 'normal' | 'large' }) { return <span className={`avatar avatar-${size}`} style={{ '--avatar-color': driver.color } as React.CSSProperties}>{driver.initials}</span>; }
function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) { return <button className={`toggle ${checked ? 'on' : ''}`} role="switch" aria-checked={checked} aria-label={label} onClick={onChange}><span /></button>; }

export default function App() {
  const [zoneId, setZoneId] = useState('naaldwijk');
  const zone = getZone(zoneId);
  const { drivers, health, connection } = useFleet(zoneId);
  const roads = useRoads();
  const [selectedId, setSelectedId] = useState<string | null>('demo-milan');
  const [pickup, setPickup] = useState<Place>(defaultPickup);
  const [destination, setDestination] = useState<Place | null>(defaultDestination);
  const [mode, setMode] = useState<'rider' | 'driver'>('rider');
  const [modal, setModal] = useState<ModalName>(null);
  const [zoneMenu, setZoneMenu] = useState(false);
  const [layersMenu, setLayersMenu] = useState(false);
  const [showZone, setShowZone] = useState(true);
  const [showRoute, setShowRoute] = useState(true);
  const [showIncidents, setShowIncidents] = useState(true);
  const [satellite, setSatellite] = useState(false);
  const [showDemoFleet, setShowDemoFleet] = useState(true);
  const [autoReroute, setAutoReroute] = useState(true);
  const [frozenIncidents, setFrozenIncidents] = useState<RoadIncident[]>([]);
  const [incidentFilter, setIncidentFilter] = useState<'all' | 'closure' | 'damage'>('all');
  const [selectedIncident, setSelectedIncident] = useState<RoadIncident | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [history, setHistory] = useState<Trip[]>(readHistory);
  const [requesting, setRequesting] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const [activity, setActivity] = useState<Activity[]>(initialActivity);
  const [toast, setToast] = useState<{ message: string; kind: 'success' | 'warning' | 'info' } | null>(null);
  const [userLocation, setUserLocation] = useState<Point | null>(null);
  const [driverOnline, setDriverOnline] = useState(false);
  const [driverSession, setDriverSession] = useState<DriverSession | null>(null);
  const [localDriver, setLocalDriver] = useState<Driver | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'active' | 'denied' | 'demo'>('idle');
  const [driverName, setDriverName] = useState('Alex Morgan');
  const [driverVehicle, setDriverVehicle] = useState('Toyota Prius');
  const [driverAccessCode, setDriverAccessCode] = useState('');
  const [reportKind, setReportKind] = useState<RoadIncident['kind']>('closure');
  const [reportStreet, setReportStreet] = useState('Molenstraat');
  const [reportDescription, setReportDescription] = useState('');
  const [reportPoint, setReportPoint] = useState<Point>(defaultPickup);
  const [reportingPoint, setReportingPoint] = useState(false);
  const mapRef = useRef<MapHandle>(null);
  const watchId = useRef<number | null>(null);
  const gpsPoint = useRef<Point | null>(null);
  const sequence = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string, kind: 'success' | 'warning' | 'info' = 'info') => {
    setToast({ message, kind }); if (toastTimer.current) clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(null), 4500);
    setActivity((current) => [{ id: crypto.randomUUID(), title: message, detail: 'Relay road intelligence', time: Date.now(), kind }, ...current].slice(0, 30));
  }, []);

  const visibleDrivers = useMemo(() => {
    const list = [...drivers.filter((driver) => driver.zoneId === zoneId && driver.status !== 'offline' && (showDemoFleet || driver.source !== 'demo'))];
    if (localDriver && localDriver.zoneId === zoneId && !list.some((driver) => driver.id === localDriver.id)) list.unshift(localDriver);
    return list;
  }, [drivers, zoneId, showDemoFleet, localDriver]);
  const selected = visibleDrivers.find((driver) => driver.id === selectedId) ?? visibleDrivers[0] ?? null;
  const routingIncidents = autoReroute ? roads.incidents : frozenIncidents;
  const route = useMemo(() => destination ? routeBetween(pickup, destination, routingIncidents) : null, [pickup, destination, routingIncidents]);
  const driverRoute = useMemo(() => selected ? routeBetween(selected, pickup, routingIncidents) : null, [selected, pickup, routingIncidents]);
  const avoided = [...new Set([...(route?.avoidedIncidents ?? []), ...(driverRoute?.avoidedIncidents ?? [])])];
  const filteredIncidents = roads.incidents.filter((incident) => incidentFilter === 'all' || incident.kind === incidentFilter);
  const closureCount = roads.incidents.filter((incident) => incident.kind === 'closure').length;
  const damageCount = roads.incidents.filter((incident) => incident.kind === 'damage').length;
  const averageEta = visibleDrivers.length ? Math.round(visibleDrivers.reduce((sum, driver) => sum + etaMinutes(driver, pickup), 0) / visibleDrivers.length) : 0;
  const currentManeuver = route?.maneuvers.find((maneuver) => !maneuver.street.startsWith('Unnamed')) ?? route?.maneuvers[0];

  useEffect(() => { if (selected && selected.id !== selectedId) setSelectedId(selected.id); }, [selected, selectedId]);
  useEffect(() => { if (autoReroute) setFrozenIncidents(roads.incidents); }, [autoReroute, roads.incidents]);
  useEffect(() => { try { localStorage.setItem('relay-trip-history', JSON.stringify(history)); } catch { /* storage is optional */ } }, [history]);
  useEffect(() => { if (avoided.length) setActivity((current) => current.some((item) => item.id === `avoid-${avoided.join('-')}`) ? current : [{ id: `avoid-${avoided.join('-')}`, title: 'Route avoids a verified closure', detail: `${avoided.length} closed street${avoided.length === 1 ? '' : 's'} excluded from routing.`, time: Date.now(), kind: 'success' as const }, ...current].slice(0, 30)); }, [avoided.join('|')]);
  useEffect(() => () => { if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current); if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const changeZone = (id: string) => { setZoneId(id); setZoneMenu(false); const place = PLACES.find((item) => item.zoneId === id); if (place) setPickup(place); setDestination(null); setSelectedId(null); notify(`Service area changed to ${getZone(id).name}.`); };
  const locate = () => {
    if (!navigator.geolocation) { notify('Geolocation is not supported. Choose a service area manually.', 'warning'); return; }
    navigator.geolocation.getCurrentPosition(async (position) => {
      const point = { lat: position.coords.latitude, lng: position.coords.longitude };
      setUserLocation(point);
      let detected = resolveZone(point);
      try { const data = await api<{ zone: typeof zone | null }>('/zones/resolve', { method: 'POST', body: JSON.stringify(point) }); detected = data.zone; } catch { /* use local geofence */ }
      if (detected) { setZoneId(detected.id); const place = PLACES.find((item) => item.zoneId === detected.id); if (place) setPickup(place); notify(`Location detected: ${detected.name}.`, 'success'); }
      else notify('You are outside the demo service area. Choose a zone manually.', 'warning');
    }, () => notify('Location permission denied. Manual area selection is available.', 'warning'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  };

  const saveTrip = (next: Trip) => { setTrip(next); setHistory((current) => [next, ...current.filter((item) => item.id !== next.id)].slice(0, 20)); };
  const requestRide = async () => {
    if (!destination) { notify('Choose a destination first.', 'warning'); return; }
    if (!selected) { notify('No drivers are available in this area.', 'warning'); return; }
    if (route?.status === 'no_route') { notify('No safe route is available. Clear a closure or choose another destination.', 'warning'); return; }
    setRequesting(true);
    const base: Trip = { id: `trip-${crypto.randomUUID()}`, riderId: 'demo-rider', driverId: selected.id, state: 'searching', pickup, destination, zoneId, createdAt: Date.now(), updatedAt: Date.now(), etaSeconds: etaMinutes(selected, pickup) * 60, distanceMeters: Math.round(distanceMeters(selected, pickup)), source: 'demo' };
    try {
      if (health.mode === 'live') { const created = await api<Trip>('/trips', { method: 'POST', body: JSON.stringify({ pickup, destination, driverId: selected.id, zoneId, idempotencyKey: base.id }) }); saveTrip(created); notify('Ride assigned. Live tracking is ready.', 'success'); }
      else { saveTrip(base); setTimeout(() => { saveTrip({ ...base, state: 'assigned', updatedAt: Date.now() }); notify(`${selected.name} is on the way.`, 'success'); }, 1000); }
    } catch { saveTrip({ ...base, state: 'assigned' }); notify('Demo ride assigned locally.', 'info'); }
    finally { setRequesting(false); }
  };
  const advanceTrip = async () => {
    if (!trip) return;
    const next: Record<TripState, TripState | null> = { searching: 'assigned', assigned: 'arrived', arrived: 'in_progress', in_progress: 'completed', completed: null, cancelled: null };
    const state = next[trip.state]; if (!state) return;
    if (trip.source === 'live' && trip.token) { try { const updated = await api<Trip>(`/trips/${trip.id}/events`, { method: 'POST', headers: { Authorization: `Bearer ${trip.token}` }, body: JSON.stringify({ state }) }); saveTrip(updated); } catch (error) { notify(error instanceof Error ? error.message : 'Could not update trip.', 'warning'); } }
    else { saveTrip({ ...trip, state, updatedAt: Date.now(), etaSeconds: state === 'arrived' ? 0 : trip.etaSeconds }); notify(state === 'completed' ? 'Trip completed. Thanks for riding with Relay.' : `Trip status: ${state.replace('_', ' ')}.`, 'success'); }
  };
  const cancelTrip = async () => {
    if (!trip) return;
    if (trip.source === 'live' && trip.token) { try { await api(`/trips/${trip.id}/cancel`, { method: 'POST', headers: { Authorization: `Bearer ${trip.token}` } }); } catch { /* local UI still reflects cancellation */ } }
    saveTrip({ ...trip, state: 'cancelled', updatedAt: Date.now() }); notify('Ride cancelled.', 'info');
  };

  const startDriver = async (demo: boolean) => {
    setGpsStatus(demo ? 'demo' : 'locating');
    const point = demo ? zone.center : await new Promise<Point>((resolve, reject) => { if (!navigator.geolocation) return reject(new Error('Geolocation is unavailable.')); navigator.geolocation.getCurrentPosition((position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }), reject, { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }); });
    const detected = resolveZone(point);
    if (!detected) { setGpsStatus('idle'); notify('You are outside the configured service area. Use demo GPS or choose a supported zone.', 'warning'); return; }
    gpsPoint.current = point; sequence.current = 0;
    const record: Driver = { id: `local-${crypto.randomUUID()}`, name: driverName, initials: initials(driverName), color: '#d5fa46', vehicle: driverVehicle, plate: 'DEMO', rating: 5, trips: 0, ...point, heading: 0, speedMps: 0, accuracyM: 12, updatedAt: Date.now(), zoneId: detected.id, status: 'available', source: 'gps' };
    try {
      const response = await api<{ driver: Driver; sessionId: string; token: string }>('/drivers/online', { method: 'POST', headers: driverAccessCode ? { 'x-driver-code': driverAccessCode } : {}, body: JSON.stringify({ name: driverName, vehicle: driverVehicle, ...point, zoneId: detected.id, accuracyM: 12 }) });
      setLocalDriver(response.driver); setDriverSession({ id: response.driver.id, sessionId: response.sessionId, token: response.token, seq: 0 });
    } catch (error) { if (health.mode === 'live' && !demo) { setGpsStatus('idle'); notify(error instanceof Error ? error.message : 'Could not start driver session.', 'warning'); return; } setLocalDriver(record); setDriverSession(null); }
    setDriverOnline(true); setGpsStatus(demo ? 'demo' : 'active'); setZoneId(detected.id); notify(demo ? 'Demo GPS is online. Your marker is visible locally.' : 'You are online. Foreground GPS tracking is active.', 'success');
    if (!demo && navigator.geolocation) watchId.current = navigator.geolocation.watchPosition((position) => { gpsPoint.current = { lat: position.coords.latitude, lng: position.coords.longitude }; }, () => { setGpsStatus('denied'); notify('GPS permission was lost. Go offline or enable location access.', 'warning'); }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 });
  };
  const goOnline = async (demo = false) => { try { await startDriver(demo); } catch { setGpsStatus('denied'); notify('Location permission denied. Use demo GPS or enable location access.', 'warning'); } };
  const goOffline = async () => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null; gpsPoint.current = null;
    if (driverSession) { try { await api(`/drivers/${driverSession.id}/offline`, { method: 'POST', headers: { Authorization: `Bearer ${driverSession.token}` } }); } catch { /* local offline still succeeds */ } }
    setDriverOnline(false); setDriverSession(null); setLocalDriver(null); setGpsStatus('idle'); notify('You are offline. GPS tracking has stopped.', 'info');
  };
  useEffect(() => {
    if (!driverOnline) return;
    const timer = setInterval(async () => {
      const point = gpsStatus === 'demo' ? { lat: zone.center.lat + Math.sin(Date.now() / 18000) * 0.0012, lng: zone.center.lng + Math.cos(Date.now() / 18000) * 0.0018 } : gpsPoint.current;
      if (!point) return; gpsPoint.current = point; sequence.current += 1;
      setLocalDriver((current) => current ? { ...current, ...point, updatedAt: Date.now(), heading: (current.heading + 12) % 360 } : current);
      if (driverSession) { try { await api(`/drivers/${driverSession.id}/location`, { method: 'POST', headers: { Authorization: `Bearer ${driverSession.token}` }, body: JSON.stringify({ sessionId: driverSession.sessionId, seq: sequence.current, ...point, heading: localDriver?.heading ?? 0, speedMps: gpsStatus === 'demo' ? 6 : 0, accuracyM: 12, timestamp: Date.now() }) }); } catch { setGpsStatus('denied'); } }
    }, 3000);
    return () => clearInterval(timer);
  }, [driverOnline, driverSession, gpsStatus, zone.center, localDriver?.heading]);

  const openReport = (point: Point = pickup) => { setReportPoint(point); const street = nearestStreet(point); if (street) setReportStreet(street.name); setModal('report'); };
  const submitReport = async () => {
    const street = nearestStreet(reportPoint);
    const report: RoadIncident = { id: `local-${crypto.randomUUID()}`, kind: reportKind, severity: reportKind === 'closure' ? 'high' : 'medium', status: 'active', streetName: reportStreet, description: reportDescription || 'Community-reported road issue.', source: 'community', confidence: 'reported', reportedAt: Date.now(), confirmations: 1, radiusM: 500, scope: 'street', wayId: street?.wayId, zoneId, ...reportPoint };
    try { const saved = await api<RoadIncident>('/road-incidents', { method: 'POST', body: JSON.stringify({ kind: reportKind, severity: report.severity, streetName: reportStreet, description: report.description, lat: reportPoint.lat, lng: reportPoint.lng, wayId: street?.wayId, radiusM: 500, scope: 'street', zoneId }) }); roads.addLocal(saved); }
    catch { roads.addLocal(report); }
    setModal(null); setReportDescription(''); notify('Road report added. It needs a second confirmation before hard blocking.', 'success');
  };
  const simulateClosure = () => {
    const candidates = route?.edgeIds.map((id) => roadGraph.edgeById.get(id)).filter((item) => item && ['residential', 'living_street', 'service', 'unclassified'].includes(item.highway) && !roads.incidents.some((incident) => incident.edgeIds?.includes(item.id) || incident.wayId === item.wayId)) ?? [];
    let edge = null;
    for (const candidate of candidates) {
      if (!candidate || !destination) continue;
      const point = { lat: (candidate.points[0].lat + candidate.points[1].lat) / 2, lng: (candidate.points[0].lng + candidate.points[1].lng) / 2 };
      const trial: RoadIncident = { id: 'trial', kind: 'closure', severity: 'high', status: 'active', streetName: candidate.name, description: '', source: 'demo', confidence: 'verified', reportedAt: Date.now(), confirmations: 2, radiusM: 50, wayId: candidate.wayId, edgeIds: [candidate.id], zoneId, ...point };
      const alternative = routeBetween(pickup, destination, [...roads.incidents, trial]);
      if (alternative.status === 'ok' && !alternative.edgeIds.includes(candidate.id)) { edge = candidate; break; }
    }
    const fallback = roadGraph.edges.find((item) => item.name === 'Molenstraat' && !roads.incidents.some((incident) => incident.wayId === item.wayId));
    const target = edge ?? fallback ?? roadGraph.edges.find((item) => item.highway === 'residential' && !item.name.startsWith('Unnamed'));
    if (!target) return;
    const point = { lat: (target.points[0].lat + target.points[1].lat) / 2, lng: (target.points[0].lng + target.points[1].lng) / 2 };
    const incident: RoadIncident = { id: `sim-${crypto.randomUUID()}`, kind: 'closure', severity: 'high', status: 'active', streetName: target.name, description: 'Simulated verified closure for the demo.', source: 'demo', confidence: 'verified', reportedAt: Date.now(), confirmations: 3, radiusM: 70, scope: 'segment', wayId: target.wayId, edgeIds: [target.id], zoneId, ...point };
    roads.addLocal(incident); setSelectedIncident(incident); notify(`Verified closure simulated on ${target.name}. Routes are recalculating.`, 'warning');
  };
  const confirmIncident = async (incident: RoadIncident) => {
    if (incident.source === 'demo') { notify('This demo incident is already verified.', 'info'); return; }
    try { const updated = await api<RoadIncident>(`/road-incidents/${incident.id}/confirm`, { method: 'POST' }); roads.addLocal(updated); setSelectedIncident(updated); notify('Report confirmed. It now affects routing.', 'success'); }
    catch { const updated = { ...incident, confirmations: incident.confirmations + 1, confidence: 'verified' as const }; roads.addLocal(updated); setSelectedIncident(updated); notify('Report confirmed locally.', 'success'); }
  };
  const clearIncident = async (incident: RoadIncident) => { try { await api(`/road-incidents/${incident.id}/clear`, { method: 'POST' }); } catch { /* local demo clear */ } roads.clearLocal(incident.id); setSelectedIncident(null); setModal(null); notify(`${incident.streetName} cleared. Routes refreshed.`, 'success'); };
  const startNavigation = () => { if (!route || route.status !== 'ok') { notify('Choose a reachable destination first.', 'warning'); return; } setNavigating(true); setAutoReroute(true); notify('Navigation started. Closure-aware rerouting is active.', 'success'); };

  const openIncident = (incident: RoadIncident) => { setSelectedIncident(incident); setModal('incident'); mapRef.current?.focus(incident); };
  const activeTrip = trip && !['completed', 'cancelled'].includes(trip.state);
  const connectionLabel = connection === 'live' ? 'Live updates' : connection === 'polling' ? 'Auto refresh' : connection === 'connecting' ? 'Connecting' : 'Demo mode';

  return <div className="app-shell">
    <aside className="rail"><button className="brand" aria-label="Relay home" onClick={() => setModal(null)}><BrandMark /></button><div className="rail-nav"><button className={!modal ? 'active' : ''} aria-label="Live map" title="Live map" onClick={() => setModal(null)}><MapPinned size={21} /></button><button className={modal === 'trips' ? 'active' : ''} aria-label="Trips" title="Trips" onClick={() => setModal('trips')}><Route size={21} /></button><button className={modal === 'drivers' ? 'active' : ''} aria-label="Drivers" title="Drivers" onClick={() => setModal('drivers')}><Users size={21} /></button><button className={modal === 'activity' ? 'active' : ''} aria-label="Activity" title="Activity" onClick={() => setModal('activity')}><ActivityIcon size={21} /></button></div><div className="rail-bottom"><button aria-label="Help" title="Help" onClick={() => setModal('help')}><CircleHelp size={21} /></button><button aria-label="Settings" title="Settings" onClick={() => setModal('settings')}><Settings2 size={21} /></button><button className="rail-avatar" aria-label="Account settings" onClick={() => setModal('settings')}>AM</button></div></aside>
    <div className="workspace"><header className="topbar"><div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>Live map</strong></div><div className="top-actions"><span className={`connection-pill ${connection === 'live' ? 'live' : ''}`}><span />{connectionLabel}</span><span className="demo-pill">Demo fleet</span><button className="icon-button notification-button" aria-label="Notifications" onClick={() => setModal('activity')}><Bell size={19} /><i /></button><button className="top-avatar" aria-label="Open account settings" onClick={() => setModal('settings')}>AM</button></div></header>
    <main className="main"><div className="page-heading"><div><div className="eyebrow"><span /> LIVE OPERATIONS</div><h1>Live map<span>.</span></h1><p>Street-level routing. Fewer surprises.</p></div><div className="view-switch"><button className={mode === 'rider' ? 'active' : ''} onClick={() => setMode('rider')}><Users size={15} />Rider view</button><button className={mode === 'driver' ? 'active' : ''} onClick={() => setMode('driver')}><CarFront size={15} />Driver view</button></div></div>
    <section className="stats-grid" aria-label="Live statistics"><article className="stat-card"><div className="stat-icon lime"><CarFront size={19} /></div><div><span>Drivers online</span><strong>{visibleDrivers.length.toString().padStart(2, '0')}<small>available</small></strong></div><span className="stat-note"><span className="dot" />In {zone.shortName}</span></article><article className="stat-card"><div className="stat-icon amber"><TriangleAlert size={19} /></div><div><span>Road alerts</span><strong>{roads.incidents.length.toString().padStart(2, '0')}<small>active</small></strong></div><span className="stat-note">{closureCount} closures · {damageCount} damage</span></article><article className="stat-card"><div className="stat-icon purple"><ShieldCheck size={19} /></div><div><span>Route confidence</span><strong>{route?.status === 'ok' ? 'High' : '—'}<small>{route?.status === 'ok' ? 'street-level' : 'no route'}</small></strong></div><span className="stat-note">{avoided.length ? `${avoided.length} closure${avoided.length === 1 ? '' : 's'} avoided` : 'Includes minor streets'}</span></article><article className="stat-card"><div className="stat-icon blue"><Clock3 size={19} /></div><div><span>Average pickup</span><strong>{averageEta || '—'}<small>min</small></strong></div><span className="stat-note">Estimated · demo fleet</span></article></section>
    <div className="content-grid"><section className="map-card"><div className="map-toolbar"><div className="map-location"><button onClick={() => setZoneMenu(!zoneMenu)} aria-expanded={zoneMenu}><span className="map-location-icon"><MapPin size={17} /></span><span><strong>{zone.name}, NL</strong><small>Service area</small></span><ChevronDown size={16} /></button>{zoneMenu && <div className="zone-menu">{ZONES.map((item) => <button key={item.id} onClick={() => changeZone(item.id)}><MapPin size={15} /><span>{item.name}</span>{item.id === zoneId && <Check size={15} />}</button>)}</div>}</div><button className="map-search" onClick={() => setModal('places')}><Search size={16} /><span>Search a place</span><kbd>/</kbd></button><div className="map-toolbar-right"><span className="live-chip"><span />LIVE</span><button className={`map-tool ${layersMenu ? 'active' : ''}`} aria-label="Map layers" onClick={() => setLayersMenu(!layersMenu)}><Layers size={18} /></button></div>{layersMenu && <div className="layers-menu"><strong>Map layers</strong><label><span>Service boundary</span><Toggle checked={showZone} onChange={() => setShowZone(!showZone)} label="Show service boundary" /></label><label><span>Road incidents</span><Toggle checked={showIncidents} onChange={() => setShowIncidents(!showIncidents)} label="Show road incidents" /></label><label><span>Route preview</span><Toggle checked={showRoute} onChange={() => setShowRoute(!showRoute)} label="Show route preview" /></label><label><span>Satellite reference<small>Imagery is not live</small></span><Toggle checked={satellite} onChange={() => setSatellite(!satellite)} label="Satellite reference layer" /></label></div>}</div>
      <div className="map-stage"><MapCanvas ref={mapRef} drivers={visibleDrivers} selectedId={selected?.id ?? null} pickup={pickup} destination={destination} zone={zone} showZone={showZone} showRoute={showRoute} userLocation={userLocation} incidents={roads.incidents} route={route} driverRoute={driverRoute} showIncidents={showIncidents} satellite={satellite} onSelect={setSelectedId} onIncidentSelect={openIncident} onMapClick={(point) => { if (reportingPoint) { setReportingPoint(false); openReport(point); } }} />
      <div className="map-intel-pill"><span className="pulse-dot" /><ShieldCheck size={15} /><strong>Street-level intelligence</strong><span>Residential + service roads</span></div>
      {reportingPoint && <div className="map-report-hint"><MapPin size={16} />Click the map to place your road report<button onClick={() => setReportingPoint(false)} aria-label="Cancel map report"><X size={15} /></button></div>}
      <div className="map-controls"><button aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Plus size={19} /></button><button aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Minus size={19} /></button><span /><button aria-label="Use my location" onClick={locate}><LocateFixed size={19} /></button><button aria-label="Fit route" onClick={() => mapRef.current?.fit()}><Compass size={19} /></button></div>
      <div className="map-legend"><span><i className="legend-dot available" />Available</span><span><i className="legend-dot selected" />Selected</span><span><i className="legend-dot closure" />Closed street</span><span><i className="legend-dot damage" />Damage</span></div>
      {navigating && currentManeuver && <div className="navigation-banner"><span className="navigation-icon"><Navigation size={22} /></span><div><small>NEXT MANEUVER</small><strong>{currentManeuver.turn === 'straight' ? 'Continue on' : `Turn ${currentManeuver.turn} onto`} {currentManeuver.street}</strong><span>{formatDistance(currentManeuver.distanceMeters)} · Auto-reroute {autoReroute ? 'on' : 'off'}</span></div><button onClick={() => { setNavigating(false); notify('Navigation ended.'); }} aria-label="End navigation"><X size={18} /></button></div>}
      <div className="map-attribution">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> · Tiles: <a href="https://www.openstreetmap.de/" target="_blank" rel="noreferrer">openstreetmap.de</a>{satellite && <> · Esri imagery (reference only)</>}</div></div>
      <div className="map-footer"><button className="route-explain" onClick={() => setModal('route')} aria-label="Explain route"><ShieldCheck size={15} />{route?.status === 'no_route' ? 'No safe route available' : avoided.length ? `${avoided.length} verified closure${avoided.length === 1 ? '' : 's'} avoided` : 'Closure-aware routing active'}<ChevronRight size={12} /></button><span>OSM road graph · {roadGraph.edges.length.toLocaleString()} segments <i />Updated {relativeTime(roads.lastSync)}</span></div>
    </section>
    <aside className="right-column"><section className="ride-card"><div className="panel-heading"><div><span className="eyebrow">{mode === 'rider' ? 'YOUR NEXT MOVE' : 'DRIVER CONSOLE'}</span><h2>{mode === 'rider' ? activeTrip ? 'Your ride is on the way' : 'Plan a ride' : driverOnline ? 'You’re online' : 'Go online'}</h2></div><span className="panel-badge">{mode === 'rider' ? 'Rider' : 'Driver'}</span></div>
      {mode === 'rider' ? <><div className="place-fields"><PlaceField label="PICKUP" value={pickup} placeholder="Choose pickup" onChange={setPickup} /><div className="place-connector" /><PlaceField label="DESTINATION" value={destination} placeholder="Where to?" onChange={setDestination} kind="destination" /></div><div className="route-summary"><div><span>Route distance</span><strong>{route?.status === 'ok' ? formatDistance(route.distanceMeters) : '—'}</strong></div><div><span>Estimated travel</span><strong>{route?.status === 'ok' ? `${Math.ceil(route.durationSeconds / 60)} min` : '—'}</strong></div><button className="route-refresh" aria-label="Recalculate route" onClick={() => { setAutoReroute(true); notify('Route recalculated with the latest road alerts.', 'success'); }}><RefreshCw size={16} /></button></div>
      {selected && <div className="selected-driver"><Avatar driver={selected} /><div><strong>{selected.name}<span><Star size={12} fill="currentColor" />{selected.rating.toFixed(1)}</span></strong><small>{selected.vehicle} · {selected.plate}</small></div><span className="eta-pill">{etaMinutes(selected, pickup)} min</span></div>}
      {activeTrip ? <><div className="trip-status"><span className="pulse-dot" /><strong>{trip?.state.replace('_', ' ')}</strong><span>#{trip?.id.slice(-6).toUpperCase()}</span></div><div className="trip-actions"><button className="secondary-button" onClick={cancelTrip}>Cancel ride</button><button className="primary-button" onClick={advanceTrip}>{trip?.state === 'assigned' ? 'Simulate arrival' : trip?.state === 'arrived' ? 'Start ride' : trip?.state === 'in_progress' ? 'Complete ride' : 'Continue'}<ArrowRight size={16} /></button></div></> : <button className="primary-button request-button" onClick={requestRide} disabled={requesting || !selected || route?.status === 'no_route'}>{requesting ? 'Finding a driver…' : 'Request a ride'}<ArrowRight size={18} /></button>}
      <div className="ride-foot"><span><ShieldCheck size={13} />No payment in demo</span><button onClick={startNavigation}><Navigation size={13} />Start navigation</button></div></> : <><div className="driver-status"><span className={`status-orb ${driverOnline ? 'online' : ''}`} /><div><strong>{driverOnline ? gpsStatus === 'demo' ? 'Demo GPS active' : 'GPS tracking active' : 'You’re currently offline'}</strong><small>{driverOnline ? 'Location updates every 3 seconds' : 'Go online to appear on the live map'}</small></div></div><div className="driver-inputs"><label>Driver name<input value={driverName} onChange={(event) => setDriverName(event.target.value)} /></label><label>Vehicle<input value={driverVehicle} onChange={(event) => setDriverVehicle(event.target.value)} /></label><label>Access code <small>(if configured)</small><input type="password" value={driverAccessCode} onChange={(event) => setDriverAccessCode(event.target.value)} placeholder="Optional" /></label></div><button className={`primary-button request-button ${driverOnline ? 'offline-button' : ''}`} onClick={() => driverOnline ? goOffline() : goOnline(false)}>{driverOnline ? 'Go offline' : 'Go online'}<Radio size={17} /></button>{!driverOnline && <button className="text-button" onClick={() => goOnline(true)}>Use demo GPS instead</button>}<div className="driver-note"><ShieldCheck size={15} />Foreground GPS only. Location is never shared when offline.</div></>}
    </section>
    <section className="road-card"><div className="panel-heading"><div><span className="eyebrow">LIVE ROAD INTELLIGENCE</span><h2>Road alerts<span className="count-badge">{roads.incidents.length}</span></h2></div><button className="icon-button" aria-label="Refresh road alerts" onClick={() => { void roads.refresh(); notify('Road alerts refreshed.'); }}><RefreshCw size={17} /></button></div><div className="road-controls"><div className="filter-tabs"><button className={incidentFilter === 'all' ? 'active' : ''} onClick={() => setIncidentFilter('all')}>All</button><button className={incidentFilter === 'closure' ? 'active' : ''} onClick={() => setIncidentFilter('closure')}>Closures</button><button className={incidentFilter === 'damage' ? 'active' : ''} onClick={() => setIncidentFilter('damage')}>Damage</button></div><span className={`feed-status ${roads.stale ? 'stale' : ''}`}><span />{roads.stale ? 'Stale' : roads.source === 'demo' ? 'Demo feed' : 'Public feed'}</span></div><div className="incident-list">{filteredIncidents.length ? filteredIncidents.slice(0, 3).map((incident) => <button className="incident-row" key={incident.id} onClick={() => openIncident(incident)}><span className={`incident-icon ${incident.kind}`} style={{ '--incident-color': incidentColor(incident.kind) } as React.CSSProperties}>{incident.kind === 'closure' ? <X size={16} /> : <TriangleAlert size={16} />}</span><span className="incident-copy"><strong>{incident.streetName}<span className="street-type">{incident.streetName === 'Pauwstraat' ? 'service' : 'minor road'}</span></strong><small>{incidentLabel(incident.kind)} · {incident.confidence === 'verified' ? 'Verified' : 'Reported'} · {relativeTime(incident.reportedAt)}</small></span><ChevronRight size={15} /></button>) : <div className="empty-inline">No {incidentFilter === 'all' ? 'road' : incidentFilter} alerts in this view.</div>}</div><div className="road-actions"><button className="secondary-button" onClick={() => openReport()}><Flag size={15} />Report issue</button><button className="text-button" onClick={simulateClosure}><Radio size={15} />Simulate closure</button></div><div className="auto-reroute"><span><Route size={15} /><strong>Auto-reroute</strong><small>Exclude verified closures</small></span><Toggle checked={autoReroute} onChange={() => { if (autoReroute) setFrozenIncidents(roads.incidents); setAutoReroute(!autoReroute); }} label="Auto-reroute around closures" /></div></section>
    </aside></div>
    <footer className="page-footer"><span><span className="dot" />Relay prototype · TypeScript web app</span><span>Public road data + verified reports. No live police tracking or military scraping.</span></footer>
    </main></div>

    {toast && <div className={`toast ${toast.kind}`} role="status">{toast.kind === 'success' ? <CheckCircle2 size={18} /> : toast.kind === 'warning' ? <TriangleAlert size={18} /> : <Radio size={18} />}<span>{toast.message}</span><button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={16} /></button></div>}

    {modal === 'drivers' && <Modal title="Drivers in this area" eyebrow="LIVE FLEET" onClose={() => setModal(null)}><div className="modal-driver-list">{visibleDrivers.map((driver) => <button key={driver.id} onClick={() => { setSelectedId(driver.id); setModal(null); }}><Avatar driver={driver} /><span><strong>{driver.name}</strong><small>{driver.vehicle} · {driver.source === 'demo' ? 'Demo driver' : 'GPS driver'}</small></span><span className="driver-rating"><Star size={13} fill="currentColor" />{driver.rating.toFixed(1)}</span><ChevronRight size={17} /></button>)}</div></Modal>}
    {modal === 'trips' && <Modal title="Trip history" eyebrow="YOUR RIDES" onClose={() => setModal(null)}>{history.length ? <div className="trip-history">{history.map((item) => <article key={item.id}><span className="history-icon"><Route size={19} /></span><div><strong>{item.pickup.name} → {item.destination.name}</strong><small>{item.state.replace('_', ' ')} · {relativeTime(item.createdAt)} · {item.source === 'demo' ? 'Demo' : 'Live'}</small></div><span className={`history-status ${item.state}`}>{item.state.replace('_', ' ')}</span></article>)}</div> : <div className="empty-state"><Route size={36} /><h3>No trips yet</h3><p>Plan a ride to see its status and history here.</p><button className="primary-button" onClick={() => setModal(null)}>Plan a ride<ArrowRight size={16} /></button></div>}</Modal>}
    {modal === 'activity' && <Modal title="Activity & notifications" eyebrow="LIVE OPERATIONS" onClose={() => setModal(null)}><div className="activity-list">{activity.map((item) => <article key={item.id}><span className={`activity-icon ${item.kind}`}>{item.kind === 'warning' ? <TriangleAlert size={17} /> : item.kind === 'success' ? <CheckCircle2 size={17} /> : <Radio size={17} />}</span><div><strong>{item.title}</strong><p>{item.detail}</p><small>{relativeTime(item.time)}</small></div></article>)}</div></Modal>}
    {modal === 'settings' && <Modal title="Map & tracking settings" eyebrow="PREFERENCES" onClose={() => setModal(null)}><div className="settings-list"><label><span><strong>Show service boundary</strong><small>Illustrative geofence for the selected area</small></span><Toggle checked={showZone} onChange={() => setShowZone(!showZone)} label="Show service boundary" /></label><label><span><strong>Show road incidents</strong><small>Closures, damage, and verified reports</small></span><Toggle checked={showIncidents} onChange={() => setShowIncidents(!showIncidents)} label="Show road incidents" /></label><label><span><strong>Show demo fleet</strong><small>Simulated drivers for testing and previews</small></span><Toggle checked={showDemoFleet} onChange={() => setShowDemoFleet(!showDemoFleet)} label="Show demo fleet" /></label><label><span><strong>Auto-reroute</strong><small>Recalculate when verified closures change</small></span><Toggle checked={autoReroute} onChange={() => setAutoReroute(!autoReroute)} label="Auto-reroute around closures" /></label><label><span><strong>Satellite reference</strong><small>Public imagery is not live and cannot detect closures</small></span><Toggle checked={satellite} onChange={() => setSatellite(!satellite)} label="Satellite reference layer" /></label></div><button className="secondary-button full-width" onClick={locate}><LocateFixed size={16} />Detect my area</button><button className="text-button danger" onClick={() => { setTrip(null); setHistory([]); setNavigating(false); notify('Demo state reset.'); }}>Reset demo trip history</button></Modal>}
    {modal === 'help' && <Modal title="What makes Relay different" eyebrow="ROAD INTELLIGENCE" onClose={() => setModal(null)}><div className="help-content"><p>Relay routes on a bundled OpenStreetMap street graph, including residential, living, unclassified, and service roads—not only major roads.</p><ul><li><strong>Verified closures</strong> are hard-blocked; unverified reports add a routing penalty until confirmed.</li><li><strong>Live rerouting</strong> recalculates when incidents change and explains which streets were avoided.</li><li><strong>Community reports</strong> and an optional official GeoJSON feed can supply road incidents.</li><li><strong>Satellite imagery</strong> is reference-only. It is not live and cannot reliably detect road damage or police locations.</li></ul><p className="muted">No military scraping or live police tracking is included. Demo drivers and incidents are clearly labeled.</p></div></Modal>}
    {modal === 'route' && <Modal title="Why this route?" eyebrow="EXPLAINABLE ROUTING" onClose={() => setModal(null)}><div className="route-explanation"><div className="route-explanation-summary"><ShieldCheck size={24} /><div><strong>{route?.status === 'ok' ? 'Closure-aware route found' : 'No safe route available'}</strong><small>{route?.status === 'ok' ? `${formatDistance(route.distanceMeters)} · ${Math.ceil(route.durationSeconds / 60)} min · OpenStreetMap graph` : 'A verified closure may block access to the destination.'}</small></div></div><h3>Streets used</h3><p>{route?.roadNames.filter((name) => !name.startsWith('Unnamed')).join(' → ') || 'No route selected.'}</p><h3>Verified closures avoided</h3>{avoided.length ? <ul>{avoided.map((id) => <li key={id}>{roads.incidents.find((incident) => incident.id === id)?.streetName ?? id}</li>)}</ul> : <p>No verified closure intersects the baseline route.</p>}<p className="muted">Unverified closures receive a routing penalty; two confirmations are required for hard blocking. Road damage is penalized and severe verified damage can be blocked.</p></div></Modal>}
    {modal === 'profile' && selected && <Modal title={selected.name} eyebrow="DRIVER PROFILE" onClose={() => setModal(null)}><div className="profile-card"><Avatar driver={selected} size="large" /><h3>{selected.name}</h3><p>{selected.vehicle} · {selected.plate}</p><span><Star size={15} fill="currentColor" />{selected.rating.toFixed(1)} · {selected.trips.toLocaleString()} trips</span></div></Modal>}
    {modal === 'places' && <Modal title="Search demo places" eyebrow="SERVICE AREA" onClose={() => setModal(null)}><div className="place-modal-list">{PLACES.map((place) => <button key={place.id} onClick={() => { setPickup(place); setZoneId(place.zoneId); setModal(null); mapRef.current?.focus(place); }}><MapPin size={17} /><span><strong>{place.name}</strong><small>{place.address}</small></span><ArrowUpRight size={16} /></button>)}</div></Modal>}
    {modal === 'report' && <Modal title="Report a road issue" eyebrow="COMMUNITY ROAD INTELLIGENCE" onClose={() => setModal(null)}><form className="report-form" onSubmit={(event) => { event.preventDefault(); void submitReport(); }}><label>Street<input list="road-names" value={reportStreet} onChange={(event) => setReportStreet(event.target.value)} required /><datalist id="road-names">{roadNames.slice(0, 500).map((name) => <option key={name} value={name} />)}</datalist></label><div className="form-row"><label>Issue type<select value={reportKind} onChange={(event) => setReportKind(event.target.value as RoadIncident['kind'])}><option value="closure">Closure</option><option value="damage">Road damage</option><option value="works">Roadworks</option><option value="hazard">Hazard</option></select></label><label>Location<button type="button" className="secondary-button" onClick={() => { setModal(null); setReportingPoint(true); }}><MapPin size={15} />Pick on map</button></label></div><label>Details<textarea value={reportDescription} onChange={(event) => setReportDescription(event.target.value)} maxLength={240} placeholder="What is blocking or damaging the road?" /></label><p className="form-note">Community reports are labeled unverified. Two confirmations are required before a closure is hard-blocked.</p><button type="submit" className="primary-button full-width">Submit report<ArrowRight size={16} /></button></form></Modal>}
    {modal === 'incident' && selectedIncident && <Modal title={selectedIncident.streetName} eyebrow="ROAD INTELLIGENCE" onClose={() => setModal(null)}><div className="incident-detail"><span className={`incident-detail-badge ${selectedIncident.kind}`} style={{ '--incident-color': incidentColor(selectedIncident.kind) } as React.CSSProperties}>{incidentLabel(selectedIncident.kind)}</span><p>{selectedIncident.description}</p><dl><div><dt>Confidence</dt><dd>{selectedIncident.confidence}</dd></div><div><dt>Source</dt><dd>{selectedIncident.source}</dd></div><div><dt>Reported</dt><dd>{relativeTime(selectedIncident.reportedAt)}</dd></div><div><dt>Routing impact</dt><dd>{selectedIncident.kind === 'closure' && selectedIncident.confidence === 'verified' ? 'Hard-blocked' : 'Penalty / caution'}</dd></div></dl><div className="incident-detail-actions"><button className="secondary-button" onClick={() => { mapRef.current?.focus(selectedIncident); setModal(null); }}><LocateFixed size={15} />Show on map</button>{selectedIncident.source === 'community' && <button className="primary-button" onClick={() => confirmIncident(selectedIncident)}><Check size={15} />Confirm report</button>}{selectedIncident.source === 'demo' && <button className="text-button" onClick={() => clearIncident(selectedIncident)}>Clear demo alert</button>}</div></div></Modal>}
  </div>;
}
