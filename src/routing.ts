import { TRANSPORT_META, type ResolvedLeg, type ResolvedTour, type TourData, type TourLegInput, type TransportType } from './types';

const EARTH_RADIUS_KM = 6371;
const ROUTE_CACHE_KEY = 'travel_animator_route_cache_v1';

const memoryCache = new Map<string, Array<[number, number]>>();

function loadPersistentCache(): Record<string, Array<[number, number]>> {
  try {
    const raw = localStorage.getItem(ROUTE_CACHE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, Array<[number, number]>>;
  } catch {
    return {};
  }
}

function savePersistentCache(key: string, path: Array<[number, number]>): void {
  try {
    const cache = loadPersistentCache();
    cache[key] = path;
    const keys = Object.keys(cache);
    if (keys.length > 60) {
      delete cache[keys[0]];
    }
    localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineKm(a: [number, number], b: [number, number]): number {
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeBearing(a: [number, number], b: [number, number]): number {
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Great-circle spherical interpolation between two [lng, lat] coordinates */
function greatCircleSegment(
  from: [number, number],
  to: [number, number],
  steps = 96
): Array<[number, number]> {
  const lat1 = toRad(from[1]);
  const lon1 = toRad(from[0]);
  const lat2 = toRad(to[1]);
  const lon2 = toRad(to[0]);

  const x1 = Math.cos(lat1) * Math.cos(lon1);
  const y1 = Math.cos(lat1) * Math.sin(lon1);
  const z1 = Math.sin(lat1);

  const x2 = Math.cos(lat2) * Math.cos(lon2);
  const y2 = Math.cos(lat2) * Math.sin(lon2);
  const z2 = Math.sin(lat2);

  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);

  if (omega < 1e-6) {
    return [from, to];
  }

  const sinOmega = Math.sin(omega);
  const points: Array<[number, number]> = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const f1 = Math.sin((1 - t) * omega) / sinOmega;
    const f2 = Math.sin(t * omega) / sinOmega;

    const x = f1 * x1 + f2 * x2;
    const y = f1 * y1 + f2 * y2;
    const z = f1 * z1 + f2 * z2;

    const lat = Math.atan2(z, Math.sqrt(x * x + y * y));
    const lon = Math.atan2(y, x);
    points.push([toDeg(lon), toDeg(lat)]);
  }

  return points;
}

function buildFlightPath(
  anchors: Array<[number, number]>,
  flightIndex = 0
): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  // Subtle lateral bow so every flight traces a graceful curve (and outbound/return
  // flights between the same airports separate cleanly into distinct arcs)
  const bowRatio = 0.085 + (flightIndex % 3) * 0.025;

  for (let i = 0; i < anchors.length - 1; i++) {
    const start = anchors[i];
    const end = anchors[i + 1];
    const seg = greatCircleSegment(start, end, 96);

    const dLng = end[0] - start[0];
    const dLat = end[1] - start[1];
    const chord = Math.hypot(dLng, dLat);

    if (chord > 1e-4) {
      // Unit perpendicular vector in (lng, lat) space
      const perpLng = -dLat / chord;
      const perpLat = dLng / chord;
      const maxOffset = chord * bowRatio;
      const steps = seg.length - 1;

      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        const offset = Math.sin(Math.PI * t) * maxOffset;
        seg[k] = [seg[k][0] + perpLng * offset, seg[k][1] + perpLat * offset];
      }
    }

    if (i > 0) seg.shift();
    result.push(...seg);
  }
  return result;
}

/** Smooth Catmull-Rom spline fallback through anchor points */
function buildSmoothSpline(
  anchors: Array<[number, number]>,
  samplesPerSegment = 24
): Array<[number, number]> {
  if (anchors.length <= 2) {
    return greatCircleSegment(anchors[0], anchors[anchors.length - 1], 48);
  }

  const result: Array<[number, number]> = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const p0 = anchors[Math.max(0, i - 1)];
    const p1 = anchors[i];
    const p2 = anchors[i + 1];
    const p3 = anchors[Math.min(anchors.length - 1, i + 2)];

    for (let s = 0; s <= samplesPerSegment; s++) {
      if (i > 0 && s === 0) continue;
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;

      const lng =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);

      const lat =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);

      result.push([lng, lat]);
    }
  }
  return result;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchOsrmRoute(
  baseUrl: string,
  anchors: Array<[number, number]>,
  timeoutMs = 4500
): Promise<Array<[number, number]> | null> {
  const coordStr = anchors.map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(';');
  const url = `${baseUrl}/${coordStr}?overview=full&geometries=geojson`;
  try {
    const res = await fetchWithTimeout(url, timeoutMs);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      code?: string;
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
    };
    const coords = json.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      return coords;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchBrouterRailRoute(
  anchors: Array<[number, number]>,
  timeoutMs = 5000
): Promise<Array<[number, number]> | null> {
  const lonlats = anchors.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join('|');
  const url = `https://brouter.de/brouter?lonlats=${encodeURIComponent(lonlats)}&profile=rail&alternativeidx=0&format=geojson`;
  try {
    const res = await fetchWithTimeout(url, timeoutMs);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      features?: Array<{ geometry?: { coordinates?: Array<[number, number, ...number[]]> } }>;
    };
    const coords = json.features?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      return coords.map((pt) => [pt[0], pt[1]] as [number, number]);
    }
    return null;
  } catch {
    return null;
  }
}

function getCacheKey(type: TransportType, anchors: Array<[number, number]>): string {
  const sig = anchors.map(([lng, lat]) => `${lng.toFixed(4)},${lat.toFixed(4)}`).join('|');
  return `${type}:${sig}`;
}

async function resolveLegPath(
  leg: TourLegInput,
  flightIndex = 0
): Promise<Array<[number, number]>> {
  // 1. Respect explicit custom route coordinates if provided in JSON
  if (leg.route && leg.route.length >= 2) {
    return leg.route;
  }
  if (leg.coordinates && leg.coordinates.length >= 2) {
    return leg.coordinates.map(([lat, lng]) => [lng, lat] as [number, number]);
  }

  const anchors: Array<[number, number]> = [
    [leg.from.lng, leg.from.lat],
    ...(leg.waypoints ?? []).map((wp) => [wp.lng, wp.lat] as [number, number]),
    [leg.to.lng, leg.to.lat],
  ];

  // 2. Flights always use smooth curved arcs
  if (leg.type === 'flight') {
    return buildFlightPath(anchors, flightIndex);
  }

  // 3. Check memory + localStorage cache
  const cacheKey = getCacheKey(leg.type, anchors);
  const cachedMem = memoryCache.get(cacheKey);
  if (cachedMem) return cachedMem;

  const persistent = loadPersistentCache();
  if (persistent[cacheKey] && persistent[cacheKey].length >= 2) {
    memoryCache.set(cacheKey, persistent[cacheKey]);
    return persistent[cacheKey];
  }

  // 4. Query real-world routing services per transport mode
  let fetched: Array<[number, number]> | null = null;

  if (leg.type === 'car') {
    fetched = await fetchOsrmRoute('https://router.project-osrm.org/route/v1/driving', anchors);
  } else if (leg.type === 'bike') {
    fetched =
      (await fetchOsrmRoute(
        'https://routing.openstreetmap.de/routed-bike/route/v1/driving',
        anchors,
        3800
      )) ??
      (await fetchOsrmRoute('https://router.project-osrm.org/route/v1/driving', anchors, 4000));
  } else if (leg.type === 'train') {
    fetched = await fetchBrouterRailRoute(anchors, 5000);
  }

  if (fetched && fetched.length >= 2) {
    // Ensure exact start & end alignment
    const normalized = densifyIfSparse(fetched);
    memoryCache.set(cacheKey, normalized);
    savePersistentCache(cacheKey, normalized);
    return normalized;
  }

  // 5. Graceful fallback if offline or external router unavailable
  return buildSmoothSpline(anchors, 28);
}

/** Ensures long straight segments still have intermediate vertices for smooth camera tracking */
function densifyIfSparse(path: Array<[number, number]>): Array<[number, number]> {
  if (path.length >= 120) return path;
  const output: Array<[number, number]> = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const prev = path[i - 1];
    const curr = path[i];
    const dist = haversineKm(prev, curr);
    const subdivisions = Math.min(20, Math.max(1, Math.ceil(dist / 3)));
    for (let s = 1; s <= subdivisions; s++) {
      const t = s / subdivisions;
      output.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
    }
  }
  return output;
}

function computeCumulativeDistances(path: Array<[number, number]>): number[] {
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineKm(path[i - 1], path[i]);
    cum.push(total);
  }
  return cum;
}

function computeAdaptiveZoom(
  type: TransportType,
  distanceKm: number,
  overrideZoom?: number,
  tourDefaultZoom?: number
): number {
  if (typeof overrideZoom === 'number') return overrideZoom;
  if (typeof tourDefaultZoom === 'number') return tourDefaultZoom;

  switch (type) {
    case 'flight':
      if (distanceKm > 2500) return 4.8;
      if (distanceKm > 1200) return 5.8;
      return 6.6;
    case 'train':
      if (distanceKm > 600) return 8.2;
      if (distanceKm > 200) return 9.0;
      return 9.8;
    case 'car':
      if (distanceKm > 350) return 9.8;
      if (distanceKm > 100) return 10.6;
      return 11.6;
    case 'bike':
      if (distanceKm > 80) return 11.4;
      if (distanceKm > 25) return 12.2;
      return 13.0;
  }
}

function computeAdaptiveDurationMs(
  type: TransportType,
  distanceKm: number,
  overrideSeconds?: number
): number {
  if (typeof overrideSeconds === 'number' && overrideSeconds > 0.5) {
    return overrideSeconds * 1000;
  }

  // Logarithmic cinematic pacing so both short bike rides and long flights feel crisp
  const baseMs: Record<TransportType, number> = {
    flight: 4800,
    train: 5200,
    car: 5400,
    bike: 5000,
  };

  const extra = Math.min(3400, Math.log10(Math.max(1, distanceKm)) * 950);
  return Math.round(baseMs[type] + extra);
}

function formatDateLabel(raw?: string): string {
  if (!raw) return '';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function hslToHex(h: number, s: number, l: number): string {
  const sNorm = s / 100;
  const lNorm = l / 100;
  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lNorm - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (v: number): string =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Generates a unique, luminous electric-neon color for every leg using
 * golden-angle hue distribution so every bike, car, train, and flight path
 * glows vividly and adjacent legs are always visually distinct.
 */
function getUniqueLegColor(index: number): string {
  const hue = (188 + index * 137.50776405003785) % 360;
  const satLevels = [100, 98, 100, 96, 100];
  const lightLevels = [58, 63, 56, 61, 60];
  const saturation = satLevels[index % satLevels.length];
  const lightness = lightLevels[Math.floor(index / satLevels.length) % lightLevels.length];
  return hslToHex(hue, saturation, lightness);
}

export async function resolveTour(tour: TourData): Promise<ResolvedTour> {
  let flightCounter = 0;
  const flightIndices = tour.legs.map((leg) => (leg.type === 'flight' ? flightCounter++ : 0));

  const resolvedLegs = await Promise.all(
    tour.legs.map(async (leg, index): Promise<ResolvedLeg> => {
      const path = await resolveLegPath(leg, flightIndices[index]);
      const cumulativeDistances = computeCumulativeDistances(path);
      const totalDistanceKm = cumulativeDistances[cumulativeDistances.length - 1] || 0.01;
      const meta = TRANSPORT_META[leg.type];

      const fallbackTitle =
        leg.from.name && leg.to.name
          ? `${leg.from.name} → ${leg.to.name}`
          : `${meta.label} #${index + 1}`;

      return {
        id: leg.id ?? `leg-${index + 1}`,
        index,
        type: leg.type,
        title: leg.title ?? fallbackTitle,
        date: formatDateLabel(leg.date),
        from: leg.from,
        to: leg.to,
        path,
        cumulativeDistances,
        totalDistanceKm,
        targetZoom: computeAdaptiveZoom(
          leg.type,
          totalDistanceKm,
          leg.zoom,
          tour.defaultZoom?.[leg.type]
        ),
        durationMs: computeAdaptiveDurationMs(leg.type, totalDistanceKm, leg.durationSeconds),
        color: getUniqueLegColor(index),
      };
    })
  );

  const totalDurationMs = resolvedLegs.reduce((sum, leg) => sum + leg.durationMs, 0);
  const totalDistanceKm = resolvedLegs.reduce((sum, leg) => sum + leg.totalDistanceKm, 0);

  return {
    title: tour.title,
    year: tour.year,
    legs: resolvedLegs,
    totalDurationMs,
    totalDistanceKm,
  };
}

/** Interpolates exact [lng, lat] and bearing at a specific distance (km) along a leg */
export function sampleLegAtDistanceKm(
  leg: ResolvedLeg,
  distanceKm: number
): {
  position: [number, number];
  bearing: number;
} {
  const { path, cumulativeDistances, totalDistanceKm } = leg;
  if (path.length < 2) {
    return { position: path[0], bearing: 0 };
  }

  const targetDist = Math.max(0, Math.min(totalDistanceKm, distanceKm));

  if (targetDist <= 0) {
    const lookIdx = Math.min(path.length - 1, 2);
    return {
      position: path[0],
      bearing: computeBearing(path[0], path[lookIdx]),
    };
  }

  if (targetDist >= totalDistanceKm) {
    const n = path.length;
    const prevIdx = Math.max(0, n - 3);
    return {
      position: path[n - 1],
      bearing: computeBearing(path[prevIdx], path[n - 1]),
    };
  }

  let low = 0;
  let high = cumulativeDistances.length - 1;
  while (low < high - 1) {
    const mid = (low + high) >> 1;
    if (cumulativeDistances[mid] <= targetDist) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const segStartDist = cumulativeDistances[low];
  const segEndDist = cumulativeDistances[high];
  const segLen = Math.max(1e-9, segEndDist - segStartDist);
  const segT = Math.max(0, Math.min(1, (targetDist - segStartDist) / segLen));

  const a = path[low];
  const b = path[high];
  const position: [number, number] = [
    a[0] + (b[0] - a[0]) * segT,
    a[1] + (b[1] - a[1]) * segT,
  ];

  const lookBackIndex = Math.max(0, low - 1);
  const lookAheadIndex = Math.min(path.length - 1, high + 2);
  const bearing = computeBearing(path[lookBackIndex], path[lookAheadIndex]);

  return { position, bearing };
}

/** Interpolates exact [lng, lat], bearing, and partial trail at progress t in [0, 1] */
export function sampleLegAtProgress(
  leg: ResolvedLeg,
  t: number
): {
  position: [number, number];
  bearing: number;
  trail: Array<[number, number]>;
} {
  const clamped = Math.max(0, Math.min(1, t));
  const { path, cumulativeDistances, totalDistanceKm } = leg;

  if (path.length < 2) {
    return { position: path[0], bearing: 0, trail: [path[0]] };
  }

  if (clamped <= 0) {
    return {
      position: path[0],
      bearing: computeBearing(path[0], path[1]),
      trail: [path[0]],
    };
  }

  if (clamped >= 1) {
    const n = path.length;
    return {
      position: path[n - 1],
      bearing: computeBearing(path[n - 2], path[n - 1]),
      trail: path,
    };
  }

  const targetDist = clamped * totalDistanceKm;

  // Binary search for segment containing targetDist
  let low = 0;
  let high = cumulativeDistances.length - 1;
  while (low < high - 1) {
    const mid = (low + high) >> 1;
    if (cumulativeDistances[mid] <= targetDist) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const segStartDist = cumulativeDistances[low];
  const segEndDist = cumulativeDistances[high];
  const segLen = Math.max(1e-9, segEndDist - segStartDist);
  const segT = Math.max(0, Math.min(1, (targetDist - segStartDist) / segLen));

  const a = path[low];
  const b = path[high];
  const position: [number, number] = [
    a[0] + (b[0] - a[0]) * segT,
    a[1] + (b[1] - a[1]) * segT,
  ];

  // Compute smoother look-ahead bearing over a few vertices to avoid micro-jitter on roads
  const lookAheadIndex = Math.min(path.length - 1, high + 2);
  const bearing = computeBearing(a, path[lookAheadIndex]);

  const trail = path.slice(0, low + 1);
  trail.push(position);

  return { position, bearing, trail };
}
