import { Driver, Point, headingBetween } from './domain.js';

type DemoDefinition = Omit<Driver, 'lat' | 'lng' | 'heading' | 'updatedAt' | 'speedMps' | 'accuracyM'> & { path: Point[] };

const definitions: DemoDefinition[] = [
  { id: 'demo-milan', name: 'Milan de Vries', initials: 'MV', color: '#b8a4ff', vehicle: 'Toyota Prius', plate: 'K-482-NL', rating: 4.9, trips: 1248, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:51.9995,lng:4.1996},{lat:52.0001,lng:4.2021},{lat:51.9988,lng:4.2044},{lat:51.9975,lng:4.2022}] },
  { id: 'demo-sanne', name: 'Sanne Bakker', initials: 'SB', color: '#f3aa78', vehicle: 'Volkswagen ID.3', plate: 'S-791-NL', rating: 4.8, trips: 862, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:51.9904,lng:4.2165},{lat:51.9918,lng:4.2182},{lat:51.9932,lng:4.2169},{lat:51.9921,lng:4.2151}] },
  { id: 'demo-daan', name: 'Daan Visser', initials: 'DV', color: '#7fc9ef', vehicle: 'Hyundai IONIQ 5', plate: 'D-336-NL', rating: 4.9, trips: 2104, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:52.0022,lng:4.2180},{lat:52.0033,lng:4.2194},{lat:52.0024,lng:4.2210},{lat:52.0013,lng:4.2193}] },
  { id: 'demo-noor', name: 'Noor Jansen', initials: 'NJ', color: '#ec91b3', vehicle: 'Kia Niro', plate: 'N-128-NL', rating: 4.7, trips: 643, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:51.9898,lng:4.1987},{lat:51.9907,lng:4.2003},{lat:51.9899,lng:4.2021},{lat:51.9889,lng:4.2004}] },
  { id: 'demo-bram', name: 'Bram de Groot', initials: 'BG', color: '#e8cb72', vehicle: 'Tesla Model 3', plate: 'B-904-NL', rating: 5.0, trips: 1567, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:51.9974,lng:4.2248},{lat:51.9983,lng:4.2263},{lat:51.9971,lng:4.2274},{lat:51.9962,lng:4.2258}] },
  { id: 'demo-eva', name: 'Eva van Dijk', initials: 'EV', color: '#79d6b0', vehicle: 'Toyota Corolla', plate: 'E-552-NL', rating: 4.8, trips: 978, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:52.0050,lng:4.2022},{lat:52.0060,lng:4.2038},{lat:52.0051,lng:4.2053},{lat:52.0042,lng:4.2037}] },
  { id: 'demo-thomas', name: 'Thomas Smit', initials: 'TS', color: '#8ea9f3', vehicle: 'Renault Zoe', plate: 'T-670-NL', rating: 4.9, trips: 1832, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:51.9856,lng:4.2112},{lat:51.9866,lng:4.2128},{lat:51.9857,lng:4.2143},{lat:51.9848,lng:4.2127}] },
  { id: 'demo-lotte', name: 'Lotte Bos', initials: 'LB', color: '#eea6d2', vehicle: 'Skoda Enyaq', plate: 'L-213-NL', rating: 4.8, trips: 721, zoneId: 'naaldwijk', status: 'available', source: 'demo', path: [{lat:51.9947,lng:4.1908},{lat:51.9956,lng:4.1924},{lat:51.9947,lng:4.1940},{lat:51.9938,lng:4.1923}] },
  { id: 'demo-honsel', name: 'Jesse van Leeuwen', initials: 'JL', color: '#b8a4ff', vehicle: 'Toyota Yaris', plate: 'J-480-NL', rating: 4.9, trips: 920, zoneId: 'honselersdijk', status: 'available', source: 'demo', path: [{lat:52.0072,lng:4.2245},{lat:52.0080,lng:4.2261},{lat:52.0068,lng:4.2273},{lat:52.0060,lng:4.2255}] },
  { id: 'demo-water', name: 'Robin Dekker', initials: 'RD', color: '#79d6b0', vehicle: 'Kia EV6', plate: 'R-116-NL', rating: 4.8, trips: 1102, zoneId: 'wateringen', status: 'available', source: 'demo', path: [{lat:52.0242,lng:4.2752},{lat:52.0251,lng:4.2768},{lat:52.0239,lng:4.2780},{lat:52.0230,lng:4.2763}] },
  { id: 'demo-lier', name: 'Isa de Wit', initials: 'IW', color: '#f3aa78', vehicle: 'Volkswagen Golf', plate: 'I-882-NL', rating: 4.9, trips: 1340, zoneId: 'de-lier', status: 'available', source: 'demo', path: [{lat:51.9751,lng:4.2492},{lat:51.9760,lng:4.2508},{lat:51.9748,lng:4.2520},{lat:51.9739,lng:4.2503}] },
];

export function demoDrivers(now = Date.now()): Driver[] {
  return definitions.map((definition, index) => {
    const { path, ...driver } = definition;
    const phase = ((now / 1000) + index * 9) % 72 / 18;
    const segment = Math.floor(phase) % path.length;
    const fraction = phase - Math.floor(phase);
    const from = path[segment];
    const to = path[(segment + 1) % path.length];
    const point = { lat: from.lat + (to.lat - from.lat) * fraction, lng: from.lng + (to.lng - from.lng) * fraction };
    return { ...driver, ...point, heading: headingBetween(from, to), speedMps: 6.2, accuracyM: 8, updatedAt: now };
  });
}

export function demoDriver(id: string, now = Date.now()): Driver | undefined { return demoDrivers(now).find((driver) => driver.id === id); }
