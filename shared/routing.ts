import raw from './roads.json' with { type: 'json' };
import { Point, distanceMeters, headingBetween } from './domain.js';
import { RoadIncident } from './incidents.js';

type RawGraph = { nodes: [number, number, number][]; ways: [number, string, string, number, number[]][] };
export type RoadEdge = { id: string; wayId: number; from: number; to: number; name: string; highway: string; oneway: number; length: number; points: [Point, Point] };
export type Maneuver = { street: string; distanceMeters: number; heading: number; turn: 'straight' | 'left' | 'right'; point: Point };
export type RouteResult = { status: 'ok' | 'no_route'; points: Point[]; distanceMeters: number; durationSeconds: number; avoidedIncidents: string[]; blockedEdges: number; edgeIds: string[]; roadNames: string[]; maneuvers: Maneuver[]; source: 'openstreetmap'; startNode: number | null; endNode: number | null };

const data = raw as RawGraph;
const nodes = new Map<number, Point>(data.nodes.map(([id, lat, lng]) => [id, { lat, lng }]));
const edges: RoadEdge[] = [];
const adjacency = new Map<number, RoadEdge[]>();
const edgeById = new Map<string, RoadEdge>();
for (const [wayId, name, highway, oneway, refs] of data.ways) {
  for (let index = 0; index < refs.length - 1; index++) {
    const from = refs[index]; const to = refs[index + 1]; const a = nodes.get(from); const b = nodes.get(to); if (!a || !b) continue;
    const edge: RoadEdge = { id: `${wayId}:${index}`, wayId, from, to, name, highway, oneway, length: distanceMeters(a, b), points: [a, b] };
    edges.push(edge); edgeById.set(edge.id, edge);
    if (oneway !== -1) adjacency.set(from, [...(adjacency.get(from) ?? []), edge]);
    if (oneway !== 1) { const reverse = { ...edge, id: `${edge.id}:r`, from: to, to: from, points: [b, a] as [Point, Point] }; adjacency.set(to, [...(adjacency.get(to) ?? []), reverse]); edgeById.set(reverse.id, reverse); }
  }
}

export const roadGraph = { nodes, edges, adjacency, edgeById };
export const roadNames = [...new Set(edges.map((edge) => edge.name).filter((name) => !name.startsWith('Unnamed')))].sort((a, b) => a.localeCompare(b));

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = (b.lng - a.lng) * Math.cos(point.lat * Math.PI / 180);
  const dy = b.lat - a.lat;
  const px = (point.lng - a.lng) * Math.cos(point.lat * Math.PI / 180);
  const py = point.lat - a.lat;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
  return distanceMeters(point, { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) });
}

export function edgeMatchesIncident(edge: RoadEdge, incident: RoadIncident): boolean {
  if (incident.status !== 'active') return false;
  if (incident.expiresAt && incident.expiresAt < Date.now()) return false;
  if (incident.scope === 'street' && incident.streetName && edge.name === incident.streetName) return distanceToSegment(incident, edge.points[0], edge.points[1]) <= Math.max(incident.radiusM, 500);
  if (incident.edgeIds?.length) return incident.edgeIds.some((id) => edge.id === id || edge.id.replace(/:r$/, '') === id);
  if (incident.wayId && edge.wayId !== incident.wayId) return false;
  if (incident.streetName && edge.name !== incident.streetName && !incident.wayId) return false;
  return distanceToSegment(incident, edge.points[0], edge.points[1]) <= incident.radiusM;
}

export function isHardBlocked(edge: RoadEdge, incidents: RoadIncident[]): boolean {
  return incidents.some((incident) => edgeMatchesIncident(edge, incident) && (incident.kind === 'closure' && (incident.confidence === 'verified' || incident.source === 'official' || incident.confirmations >= 2) || incident.kind === 'damage' && incident.severity === 'high' && incident.confidence === 'verified'));
}
export function edgePenalty(edge: RoadEdge, incidents: RoadIncident[]): number {
  let penalty = 1;
  for (const incident of incidents) if (edgeMatchesIncident(edge, incident)) {
    if (incident.kind === 'closure' && !isHardBlocked(edge, [incident])) penalty = Math.max(penalty, 3);
    if (incident.kind === 'damage') penalty = Math.max(penalty, incident.severity === 'high' ? 2.8 : 1.8);
    if (incident.kind === 'works' || incident.kind === 'hazard') penalty = Math.max(penalty, 1.5);
  }
  if (edge.highway === 'service') penalty *= 1.15;
  return penalty;
}

function nearestNode(point: Point): number | null {
  let best: number | null = null; let score = Infinity;
  for (const [id, candidate] of nodes) { const dx = (candidate.lng - point.lng) * Math.cos(point.lat * Math.PI / 180); const dy = candidate.lat - point.lat; const value = dx * dx + dy * dy; if (value < score) { score = value; best = id; } }
  if (best === null || distanceMeters(point, nodes.get(best)!) > 1200) return null;
  return best;
}

class MinHeap {
  private values: { id: number; score: number }[] = [];
  push(value: { id: number; score: number }) { this.values.push(value); let index = this.values.length - 1; while (index > 0) { const parent = (index - 1) >> 1; if (this.values[parent].score <= value.score) break; this.values[index] = this.values[parent]; index = parent; } this.values[index] = value; }
  pop() { const first = this.values[0]; const last = this.values.pop(); if (this.values.length && last) { let index = 0; while (true) { const left = index * 2 + 1; const right = left + 1; if (left >= this.values.length) break; const child = right < this.values.length && this.values[right].score < this.values[left].score ? right : left; if (this.values[child].score >= last.score) break; this.values[index] = this.values[child]; index = child; } this.values[index] = last; } return first; }
  get size() { return this.values.length; }
}

function search(start: number, end: number, incidents: RoadIncident[]): { edges: RoadEdge[]; distance: number } | null {
  const heap = new MinHeap(); const costs = new Map<number, number>([[start, 0]]); const previous = new Map<number, RoadEdge>(); const visited = new Set<number>();
  heap.push({ id: start, score: 0 });
  while (heap.size) {
    const current = heap.pop()!; if (visited.has(current.id)) continue; visited.add(current.id);
    if (current.id === end) { const path: RoadEdge[] = []; let node = end; while (node !== start) { const edge = previous.get(node); if (!edge) break; path.unshift(edge); node = edge.from; } return { edges: path, distance: costs.get(end) ?? 0 }; }
    for (const edge of adjacency.get(current.id) ?? []) {
      if (isHardBlocked(edge, incidents)) continue;
      const cost = (costs.get(current.id) ?? 0) + edge.length * edgePenalty(edge, incidents);
      if (cost < (costs.get(edge.to) ?? Infinity)) { costs.set(edge.to, cost); previous.set(edge.to, edge); const target = nodes.get(end)!; const heuristic = distanceMeters(nodes.get(edge.to)!, target); heap.push({ id: edge.to, score: cost + heuristic }); }
    }
  }
  return null;
}

function maneuvers(path: RoadEdge[]): Maneuver[] {
  const grouped: { street: string; edges: RoadEdge[] }[] = [];
  for (const edge of path) { const last = grouped[grouped.length - 1]; if (last?.street === edge.name) last.edges.push(edge); else grouped.push({ street: edge.name, edges: [edge] }); }
  return grouped.map((group, index) => {
    const first = group.edges[0]; const heading = headingBetween(first.points[0], first.points[1]); const previous = grouped[index - 1]?.edges.at(-1); const previousHeading = previous ? headingBetween(previous.points[0], previous.points[1]) : heading; const delta = ((heading - previousHeading + 540) % 360) - 180;
    return { street: group.street, distanceMeters: group.edges.reduce((sum, edge) => sum + edge.length, 0), heading, turn: Math.abs(delta) < 25 ? 'straight' : delta > 0 ? 'right' : 'left', point: first.points[0] };
  });
}

export function routeBetween(start: Point, end: Point, incidents: RoadIncident[] = []): RouteResult {
  const startNode = nearestNode(start); const endNode = nearestNode(end);
  const empty: RouteResult = { status: 'no_route', points: [], distanceMeters: 0, durationSeconds: 0, avoidedIncidents: [], blockedEdges: 0, edgeIds: [], roadNames: [], maneuvers: [], source: 'openstreetmap', startNode, endNode };
  if (startNode === null || endNode === null) return empty;
  const baseline = search(startNode, endNode, []);
  const result = search(startNode, endNode, incidents);
  if (!result) return empty;
  const path = result.edges;
  const points = [start, ...(path.length ? [nodes.get(startNode)!] : []), ...path.map((edge) => edge.points[1]), end];
  const distance = path.reduce((sum, edge) => sum + edge.length, 0) + (path.length ? distanceMeters(start, nodes.get(startNode)!) + distanceMeters(end, nodes.get(endNode)!) : distanceMeters(start, end));
  const avoided = incidents.filter((incident) => baseline?.edges.some((edge) => edgeMatchesIncident(edge, incident) && isHardBlocked(edge, [incident])) && !path.some((edge) => edgeMatchesIncident(edge, incident) && isHardBlocked(edge, [incident]))).map((incident) => incident.id);
  return { status: 'ok', points, distanceMeters: Math.round(distance), durationSeconds: Math.max(60, Math.round(distance / 6.5)), avoidedIncidents: avoided, blockedEdges: path.filter((edge) => isHardBlocked(edge, incidents)).length, edgeIds: path.map((edge) => edge.id.replace(/:r$/, '')), roadNames: [...new Set(path.map((edge) => edge.name))], maneuvers: maneuvers(path), source: 'openstreetmap', startNode, endNode };
}

export function nearestStreet(point: Point): { name: string; highway: string; wayId: number; edgeId: string; point: Point } | null {
  let best: RoadEdge | null = null; let score = Infinity;
  for (const edge of edges) { const value = distanceToSegment(point, edge.points[0], edge.points[1]); if (value < score) { score = value; best = edge; } }
  if (!best || score > 400) return null;
  return { name: best.name, highway: best.highway, wayId: best.wayId, edgeId: best.id, point: { lat: (best.points[0].lat + best.points[1].lat) / 2, lng: (best.points[0].lng + best.points[1].lng) / 2 } };
}

export function streetPoint(name: string, near: Point): Point | null {
  const matches = edges.filter((edge) => edge.name === name);
  if (!matches.length) return null;
  matches.sort((a, b) => distanceMeters(near, a.points[0]) - distanceMeters(near, b.points[0]));
  const edge = matches[0]; return { lat: (edge.points[0].lat + edge.points[1].lat) / 2, lng: (edge.points[0].lng + edge.points[1].lng) / 2 };
}
