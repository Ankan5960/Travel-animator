import type { LatLngPoint, TourData, TourLegInput, TransportType } from './types';

const TYPE_ALIASES: Record<string, TransportType> = {
  flight: 'flight',
  plane: 'flight',
  airplane: 'flight',
  air: 'flight',
  fly: 'flight',
  train: 'train',
  rail: 'train',
  railway: 'train',
  metro: 'train',
  car: 'car',
  drive: 'car',
  driving: 'car',
  road: 'car',
  cab: 'car',
  taxi: 'car',
  bike: 'bike',
  motorbike: 'bike',
  motorcycle: 'bike',
  bicycle: 'bike',
  cycling: 'bike',
  scooter: 'bike',
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parsePoint(raw: unknown, label: string): LatLngPoint {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid "${label}" point: expected an object with lat and lng.`);
  }
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj.lat);
  const lng = Number(obj.lng ?? obj.lon);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new Error(`Invalid latitude in "${label}".`);
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new Error(`Invalid longitude in "${label}".`);
  }

  return {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : undefined,
    lat,
    lng,
  };
}

function normalizeTransportType(raw: unknown, index: number): TransportType {
  if (typeof raw !== 'string') {
    throw new Error(`Leg #${index + 1} is missing a valid "type" (flight, train, car, bike).`);
  }
  const normalized = TYPE_ALIASES[raw.trim().toLowerCase()];
  if (!normalized) {
    throw new Error(
      `Leg #${index + 1} has unsupported type "${raw}". Use flight, train, car, or bike.`
    );
  }
  return normalized;
}

export function parseTourJson(raw: unknown): TourData {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Tour JSON must be a valid JSON object.');
  }

  const data = raw as Record<string, unknown>;
  const rawLegs = Array.isArray(data.legs)
    ? data.legs
    : Array.isArray(data.trips)
      ? data.trips
      : Array.isArray(data.routes)
        ? data.routes
        : Array.isArray(raw)
          ? raw
          : null;

  if (!rawLegs || rawLegs.length === 0) {
    throw new Error('Tour JSON must contain a non-empty "legs" array.');
  }

  const legs: TourLegInput[] = rawLegs.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Leg #${idx + 1} must be an object.`);
    }
    const legObj = item as Record<string, unknown>;
    const type = normalizeTransportType(legObj.type ?? legObj.mode, idx);
    const from = parsePoint(legObj.from ?? legObj.origin ?? legObj.start, `leg[${idx}].from`);
    const to = parsePoint(legObj.to ?? legObj.destination ?? legObj.end, `leg[${idx}].to`);

    let waypoints: TourLegInput['waypoints'];
    if (Array.isArray(legObj.waypoints)) {
      waypoints = legObj.waypoints.map((wp, wpIdx) =>
        parsePoint(wp, `leg[${idx}].waypoints[${wpIdx}]`)
      );
    }

    let coordinates: Array<[number, number]> | undefined;
    if (Array.isArray(legObj.coordinates)) {
      coordinates = legObj.coordinates
        .filter((pair): pair is [number, number] => Array.isArray(pair) && pair.length >= 2)
        .map((pair) => [Number(pair[0]), Number(pair[1])] as [number, number])
        .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
    }

    let route: Array<[number, number]> | undefined;
    if (Array.isArray(legObj.route)) {
      route = legObj.route
        .filter((pair): pair is [number, number] => Array.isArray(pair) && pair.length >= 2)
        .map((pair) => [Number(pair[0]), Number(pair[1])] as [number, number])
        .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));
    }

    const zoom = isFiniteNumber(legObj.zoom) ? legObj.zoom : undefined;
    const durationSeconds = isFiniteNumber(legObj.durationSeconds)
      ? legObj.durationSeconds
      : undefined;

    return {
      id: typeof legObj.id === 'string' && legObj.id.trim() ? legObj.id.trim() : `leg-${idx + 1}`,
      type,
      title: typeof legObj.title === 'string' && legObj.title.trim() ? legObj.title.trim() : undefined,
      date: typeof legObj.date === 'string' ? legObj.date.trim() : undefined,
      from,
      to,
      waypoints,
      coordinates,
      route,
      zoom,
      durationSeconds,
    };
  });

  const defaultZoom: Partial<Record<TransportType, number>> = {};
  if (data.defaultZoom && typeof data.defaultZoom === 'object') {
    for (const [k, v] of Object.entries(data.defaultZoom as Record<string, unknown>)) {
      const normalizedKey = TYPE_ALIASES[k.toLowerCase()];
      if (normalizedKey && isFiniteNumber(v)) {
        defaultZoom[normalizedKey] = v;
      }
    }
  }

  return {
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : '2026 Tour',
    year: isFiniteNumber(data.year) ? data.year : 2026,
    defaultZoom: Object.keys(defaultZoom).length > 0 ? defaultZoom : undefined,
    legs,
  };
}
