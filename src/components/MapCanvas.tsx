import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import L from 'leaflet';
import { Driver, Place, Point, Zone, etaMinutes } from '../../shared/domain';
import { RoadIncident, incidentColor } from '../../shared/incidents';
import { RouteResult, edgeMatchesIncident, roadGraph } from '../../shared/routing';

export type MapHandle = { zoomIn: () => void; zoomOut: () => void; recenter: () => void; fit: () => void; focus: (point: Point) => void };
type Props = {
  drivers: Driver[];
  selectedId: string | null;
  pickup: Place;
  destination: Place | null;
  zone: Zone;
  showZone: boolean;
  showRoute: boolean;
  userLocation: Point | null;
  incidents: RoadIncident[];
  route: RouteResult | null;
  driverRoute: RouteResult | null;
  showIncidents: boolean;
  satellite: boolean;
  onSelect: (id: string) => void;
  onIncidentSelect: (incident: RoadIncident) => void;
  onMapClick: (point: Point) => void;
};

const BOUNDS: L.LatLngBoundsExpression = [[51.944264879028765, 4.130859375], [52.038976583076206, 4.28466796875]];
const carSvg = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 5.5c.3-1 1-1.5 2-1.5h6c1 0 1.7.5 2 1.5l1 4 1 2v6a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H8v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-6l1-2 1-4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7 10h10M8 14h1m6 0h1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

function driverIcon(driver: Driver, selected: boolean) {
  return L.divIcon({ className: 'driver-marker-wrap', html: `<div class="driver-pin ${selected ? 'is-selected' : ''}" style="--driver-color:${driver.color}"><span class="driver-pin-core" style="transform:rotate(${driver.heading}deg)">${carSvg}</span>${selected ? '<span class="driver-pin-dot"></span>' : ''}</div>`, iconSize: [44, 44], iconAnchor: [22, 22] });
}
function pointIcon(kind: 'pickup' | 'destination', label: string) {
  return L.divIcon({ className: `point-marker-wrap ${kind}`, html: `<div class="point-pin"><span></span></div><span class="point-label">${label}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] });
}
function routeBetween(start: Point, end: Point): L.LatLngExpression[] {
  return [[start.lat, start.lng], [start.lat, start.lng + (end.lng - start.lng) * 0.48], [end.lat + (start.lat - end.lat) * 0.18, end.lng - (end.lng - start.lng) * 0.12], [end.lat, end.lng]];
}

const MapCanvas = forwardRef<MapHandle, Props>(function MapCanvas({ drivers, selectedId, pickup, destination, zone, showZone, showRoute, userLocation, incidents, route, driverRoute, showIncidents, satellite, onSelect, onIncidentSelect, onMapClick }, ref) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const zoneLayer = useRef<L.Polygon | null>(null);
  const routeLayers = useRef<L.LayerGroup | null>(null);
  const pickupMarker = useRef<L.Marker | null>(null);
  const destinationMarker = useRef<L.Marker | null>(null);
  const userMarker = useRef<L.CircleMarker | null>(null);
  const incidentLayers = useRef<L.LayerGroup | null>(null);
  const satelliteLayer = useRef<L.TileLayer | null>(null);
  const selectRef = useRef(onSelect);
  const incidentRef = useRef(onIncidentSelect);
  const clickRef = useRef(onMapClick);
  selectRef.current = onSelect;
  incidentRef.current = onIncidentSelect;
  clickRef.current = onMapClick;

  useImperativeHandle(ref, () => ({
    zoomIn: () => map.current?.zoomIn(0.5),
    zoomOut: () => map.current?.zoomOut(0.5),
    recenter: () => map.current?.flyTo([zone.center.lat, zone.center.lng], zone.zoom, { duration: 0.7 }),
    focus: (point) => map.current?.flyTo([point.lat, point.lng], 15, { duration: 0.7 }),
    fit: () => { if (!map.current) return; const points: L.LatLngExpression[] = [[pickup.lat, pickup.lng]]; if (destination) points.push([destination.lat, destination.lng]); const selected = drivers.find((driver) => driver.id === selectedId); if (selected) points.push([selected.lat, selected.lng]); map.current.fitBounds(L.latLngBounds(points), { padding: [80, 80], maxZoom: 15, animate: true }); },
  }), [drivers, destination, pickup, selectedId, zone]);

  useEffect(() => {
    if (!element.current || map.current) return;
    const instance = L.map(element.current, { zoomControl: false, attributionControl: false, minZoom: 12, maxZoom: 16, zoomSnap: 0.5, zoomDelta: 0.5, scrollWheelZoom: true, preferCanvas: true, maxBounds: BOUNDS, maxBoundsViscosity: 0.8 }).setView([zone.center.lat, zone.center.lng], zone.zoom);
    L.imageOverlay('/map/westland.jpg', BOUNDS, { className: 'basemap-image', interactive: false, opacity: 1, pane: 'tilePane', zIndex: 0 }).addTo(instance);
    instance.on('click', (event: L.LeafletMouseEvent) => clickRef.current({ lat: event.latlng.lat, lng: event.latlng.lng }));
    map.current = instance;
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(element.current);
    return () => { resize.disconnect(); instance.remove(); map.current = null; markers.current.clear(); };
  }, []);

  useEffect(() => { if (map.current) map.current.flyTo([zone.center.lat, zone.center.lng], zone.zoom, { duration: 0.7 }); }, [zone.id]);

  useEffect(() => {
    if (!map.current) return;
    if (zoneLayer.current) { zoneLayer.current.remove(); zoneLayer.current = null; }
    if (showZone) zoneLayer.current = L.polygon(zone.polygon[0].map(([lng, lat]) => [lat, lng] as L.LatLngTuple), { color: '#b9e84e', weight: 1.3, opacity: 0.65, dashArray: '6 8', fillColor: '#b9e84e', fillOpacity: 0.035, interactive: false }).addTo(map.current);
  }, [showZone, zone]);

  useEffect(() => {
    if (!map.current) return;
    const ids = new Set(drivers.map((driver) => driver.id));
    for (const [id, marker] of markers.current) if (!ids.has(id)) { marker.remove(); markers.current.delete(id); }
    for (const driver of drivers) {
      const selected = driver.id === selectedId;
      let marker = markers.current.get(driver.id);
      if (!marker) {
        marker = L.marker([driver.lat, driver.lng], { icon: driverIcon(driver, selected), zIndexOffset: selected ? 1000 : 100, keyboard: true, title: `${driver.name} · ${driver.vehicle}` }).addTo(map.current);
        marker.on('click', () => selectRef.current(driver.id));
        markers.current.set(driver.id, marker);
      } else {
        marker.setLatLng([driver.lat, driver.lng]);
        const element = marker.getElement();
        if (Boolean(element?.querySelector('.driver-pin.is-selected')) !== selected) marker.setIcon(driverIcon(driver, selected));
        else { const core = element?.querySelector<HTMLElement>('.driver-pin-core'); if (core) core.style.transform = `rotate(${driver.heading}deg)`; }
        marker.setZIndexOffset(selected ? 1000 : 100);
      }
      if (selected) { const text = `${etaMinutes(driver, pickup)} min away`; if (!marker.getTooltip()) marker.bindTooltip(text, { permanent: true, direction: 'top', offset: [0, -24], className: 'driver-tooltip' }); else marker.setTooltipContent(text); }
      else if (marker.getTooltip()) marker.unbindTooltip();
    }
  }, [drivers, selectedId, pickup]);

  useEffect(() => {
    if (!map.current) return;
    if (pickupMarker.current) pickupMarker.current.remove();
    pickupMarker.current = L.marker([pickup.lat, pickup.lng], { icon: pointIcon('pickup', 'Pickup'), zIndexOffset: 800, keyboard: true, title: pickup.name }).addTo(map.current);
    if (destinationMarker.current) { destinationMarker.current.remove(); destinationMarker.current = null; }
    if (destination) destinationMarker.current = L.marker([destination.lat, destination.lng], { icon: pointIcon('destination', 'Destination'), zIndexOffset: 800, keyboard: true, title: destination.name }).addTo(map.current);
  }, [pickup, destination]);

  useEffect(() => {
    if (!map.current) return;
    if (routeLayers.current) { routeLayers.current.remove(); routeLayers.current = null; }
    if (!showRoute) return;
    const selected = drivers.find((driver) => driver.id === selectedId);
    if (!selected) return;
    const group = L.layerGroup().addTo(map.current);
    const points = driverRoute?.status === 'ok' ? driverRoute.points.map((point) => [point.lat, point.lng] as L.LatLngTuple) : driverRoute?.status === 'no_route' ? [] : routeBetween(selected, pickup);
    if (points.length) {
      L.polyline(points, { color: '#0b0e14', weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
      L.polyline(points, { color: '#d5fa46', weight: 4, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
    }
    if (destination) {
      const destinationRoute = route?.status === 'ok' ? route.points.map((point) => [point.lat, point.lng] as L.LatLngTuple) : route?.status === 'no_route' ? [] : routeBetween(pickup, destination);
      if (destinationRoute.length) {
        L.polyline(destinationRoute, { color: '#10131b', weight: 8, opacity: 0.8, interactive: false }).addTo(group);
        L.polyline(destinationRoute, { color: '#a995f8', weight: 3, dashArray: '8 8', opacity: 0.95, interactive: false }).addTo(group);
      }
    }
    routeLayers.current = group;
  }, [drivers, selectedId, pickup, destination, showRoute, route, driverRoute]);

  useEffect(() => {
    if (!map.current) return;
    if (userMarker.current) { userMarker.current.remove(); userMarker.current = null; }
    if (userLocation) userMarker.current = L.circleMarker([userLocation.lat, userLocation.lng], { radius: 7, color: '#78b9ff', weight: 3, fillColor: '#78b9ff', fillOpacity: 0.9 }).addTo(map.current);
  }, [userLocation]);

  useEffect(() => {
    if (!map.current) return;
    if (incidentLayers.current) { incidentLayers.current.remove(); incidentLayers.current = null; }
    if (!showIncidents) return;
    const group = L.layerGroup().addTo(map.current);
    for (const incident of incidents) {
      const color = incidentColor(incident.kind);
      const affected = roadGraph.edges.filter((edge) => edgeMatchesIncident(edge, incident));
      for (const edge of affected.slice(0, 30)) L.polyline(edge.points.map((point) => [point.lat, point.lng] as L.LatLngTuple), { color, weight: incident.kind === 'closure' ? 6 : 4, opacity: 0.95, dashArray: incident.kind === 'closure' ? '7 6' : undefined, lineCap: 'round', interactive: false }).addTo(group);
      const marker = L.circleMarker([incident.lat, incident.lng], { radius: incident.kind === 'closure' ? 8 : 6, color, weight: 2, fillColor: '#10131b', fillOpacity: 0.95 }).addTo(group);
      marker.bindTooltip(`${incident.kind === 'closure' ? 'Closed' : incident.kind === 'damage' ? 'Damage' : 'Alert'} · ${incident.streetName}`, { direction: 'top', className: 'incident-tooltip' });
      marker.on('click', (event) => { L.DomEvent.stopPropagation(event); incidentRef.current(incident); });
    }
    incidentLayers.current = group;
  }, [incidents, showIncidents]);

  useEffect(() => {
    if (!map.current) return;
    if (satelliteLayer.current) { satelliteLayer.current.remove(); satelliteLayer.current = null; }
    if (satellite) satelliteLayer.current = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, opacity: 0.92, zIndex: 2 }).addTo(map.current);
  }, [satellite]);

  return <div ref={element} className="map-canvas" aria-label="Interactive map of Westland with nearby drivers and street-level road incidents" role="region" />;
});

export default MapCanvas;
