export type TransportType = 'flight' | 'train' | 'car' | 'bike';

export interface LatLngPoint {
  name?: string;
  lat: number;
  lng: number;
}

export interface TourLegInput {
  id?: string;
  type: TransportType;
  title?: string;
  date?: string;
  from: LatLngPoint;
  to: LatLngPoint;
  /** Optional intermediate stops/via points in { lat, lng } format */
  waypoints?: Array<{ lat: number; lng: number; name?: string }>;
  /** Optional exact path as [lat, lng] pairs (bypasses external routing) */
  coordinates?: Array<[number, number]>;
  /** Optional exact path as GeoJSON [lng, lat] pairs (bypasses external routing) */
  route?: Array<[number, number]>;
  /** Optional camera zoom level override for this leg */
  zoom?: number;
  /** Optional animation duration override in seconds */
  durationSeconds?: number;
}

export interface TourData {
  title: string;
  year?: number;
  defaultZoom?: Partial<Record<TransportType, number>>;
  legs: TourLegInput[];
}

export interface ResolvedLeg {
  id: string;
  index: number;
  type: TransportType;
  title: string;
  date: string;
  from: LatLngPoint;
  to: LatLngPoint;
  /** Exact route vertices in [lng, lat] order */
  path: Array<[number, number]>;
  /** Cumulative distance in km at each vertex */
  cumulativeDistances: number[];
  totalDistanceKm: number;
  targetZoom: number;
  durationMs: number;
  color: string;
}

export interface ResolvedTour {
  title: string;
  year?: number;
  legs: ResolvedLeg[];
  totalDurationMs: number;
  totalDistanceKm: number;
}

export const TRANSPORT_META: Record<
  TransportType,
  { label: string; color: string; glowColor: string; defaultZoom: number }
> = {
  flight: {
    label: 'Flight',
    color: '#0ea5e9',
    glowColor: 'rgba(14, 165, 233, 0.35)',
    defaultZoom: 6.2,
  },
  train: {
    label: 'Train',
    color: '#f59e0b',
    glowColor: 'rgba(245, 158, 11, 0.35)',
    defaultZoom: 9.2,
  },
  car: {
    label: 'Car',
    color: '#10b981',
    glowColor: 'rgba(16, 185, 129, 0.35)',
    defaultZoom: 10.8,
  },
  bike: {
    label: 'Bike',
    color: '#f43f5e',
    glowColor: 'rgba(244, 63, 94, 0.35)',
    defaultZoom: 12.6,
  },
};
