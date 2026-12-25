import { getMapLayout, type MapLayoutId } from './mapStyles';
import type { ResolvedLeg, ResolvedTour } from './types';

function lngLatToTile(lng: number, lat: number, zoom: number): { x: number; y: number } {
  const z = Math.max(0, Math.min(18, Math.floor(zoom)));
  const n = Math.pow(2, z);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return {
    x: ((x % n) + n) % n,
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

function resolveTileUrl(templates: string[], z: number, x: number, y: number): string {
  // Deterministic shard selection matching MapLibre's round-robin/hash distribution
  const tpl = templates[(x + y) % templates.length];
  return tpl
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

/**
 * Silently warms the browser's HTTP cache for raster map tiles along the tour
 * and ahead of the moving camera so zoomed-in, zoomed-out, and tilted outer
 * horizon tiles appear instantaneously without blank edges during playback.
 */
export class TilePrefetcher {
  private layoutId: MapLayoutId;
  private fetchedUrls = new Set<string>();
  private queuedUrls = new Set<string>();
  private highPriorityQueue: string[] = [];
  private lowPriorityQueue: string[] = [];
  private activeCount = 0;
  private readonly maxConcurrency = 8;
  private controller: AbortController | null = null;
  private lastLookAheadKey = '';

  constructor(initialLayout: MapLayoutId) {
    this.layoutId = initialLayout;
  }

  public setLayout(layoutId: MapLayoutId): void {
    if (this.layoutId === layoutId) return;
    this.layoutId = layoutId;
    this.resetQueues();
  }

  public resetQueues(): void {
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
    this.highPriorityQueue = [];
    this.lowPriorityQueue = [];
    this.queuedUrls.clear();
    this.lastLookAheadKey = '';
  }

  /**
   * Pre-warms regional overview tiles (z=4..6) plus corridor & outer-ring tiles
   * for every leg in the tour so Play starts with a fully loaded map.
   */
  public warmTour(tour: ResolvedTour): void {
    const sources = getMapLayout(this.layoutId).prefetchTileTemplates;
    if (!sources || sources.length === 0) return;

    this.resetQueues();
    this.controller = new AbortController();

    // 1. High priority: full tour bounding box at z=4, 5, 6 with wide outer margin
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const leg of tour.legs) {
      for (const [lng, lat] of leg.path) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }

    if (Number.isFinite(minLng)) {
      for (const z of [4, 5, 6]) {
        const nw = lngLatToTile(minLng, maxLat, z);
        const se = lngLatToTile(maxLng, minLat, z);
        const pad = z <= 5 ? 2 : 1;
        const maxIdx = Math.pow(2, z) - 1;
        for (let x = Math.max(0, nw.x - pad); x <= Math.min(maxIdx, se.x + pad); x++) {
          for (let y = Math.max(0, nw.y - pad); y <= Math.min(maxIdx, se.y + pad); y++) {
            this.enqueueAllSources(sources, z, x, y, true);
          }
        }
      }
    }

    // 2. High priority: first 2 legs at their target zoom + outer ring so Play is instant
    for (let i = 0; i < Math.min(2, tour.legs.length); i++) {
      this.enqueueLegCorridor(sources, tour.legs[i], true, 2);
    }

    // 3. Background low priority: remaining legs along the entire tour
    for (let i = 2; i < tour.legs.length; i++) {
      this.enqueueLegCorridor(sources, tour.legs[i], false, 1);
    }

    this.pump();
  }

  /**
   * Continuously preloads outer-horizon tiles around the moving vehicle and
   * ahead into the upcoming leg before zoom transitions occur.
   */
  public warmLookAhead(
    tour: ResolvedTour,
    legIndex: number,
    position: [number, number],
    currentZoom: number
  ): void {
    const sources = getMapLayout(this.layoutId).prefetchTileTemplates;
    if (!sources || sources.length === 0) return;

    const zInt = Math.max(4, Math.min(14, Math.round(currentZoom)));
    const centerTile = lngLatToTile(position[0], position[1], zInt);
    const key = `${this.layoutId}:${legIndex}:${zInt}:${centerTile.x}:${centerTile.y}`;
    if (key === this.lastLookAheadKey) return;
    this.lastLookAheadKey = key;

    if (!this.controller) {
      this.controller = new AbortController();
    }

    // Wide outer-horizon ring around current camera position at zInt and zInt - 1
    this.enqueuePointRing(sources, position[0], position[1], zInt, 2, true);
    if (zInt > 5) {
      this.enqueuePointRing(sources, position[0], position[1], zInt - 1, 2, true);
    }

    // Pre-warm the upcoming leg (critical for zoom-in / zoom-out transitions!)
    const nextLeg = tour.legs[legIndex + 1];
    if (nextLeg) {
      this.enqueueLegCorridor(sources, nextLeg, true, 2);
    }

    this.pump();
  }

  private enqueueLegCorridor(
    sources: Array<{ templates: string[]; maxzoom: number }>,
    leg: ResolvedLeg,
    highPriority: boolean,
    radius: number
  ): void {
    const zMain = Math.max(5, Math.min(13, Math.round(leg.targetZoom)));
    const zParent = Math.max(4, zMain - 1);
    const path = leg.path;
    if (path.length === 0) return;

    // Warm mid-level zoom (z=7..8) around endpoints so zoom-in / zoom-out transitions stay crisp
    const [startLng, startLat] = path[0];
    const [endLng, endLat] = path[path.length - 1];
    for (const midZ of [7, 8]) {
      if (midZ < zParent) {
        this.enqueuePointRing(sources, startLng, startLat, midZ, 1, highPriority);
        this.enqueuePointRing(sources, endLng, endLat, midZ, 1, highPriority);
      }
    }

    // Sample evenly along the leg path
    const samples = Math.min(12, Math.max(3, Math.ceil(leg.totalDistanceKm / 45)));
    for (let s = 0; s <= samples; s++) {
      const idx = Math.min(path.length - 1, Math.round((s / samples) * (path.length - 1)));
      const [lng, lat] = path[idx];
      this.enqueuePointRing(sources, lng, lat, zParent, radius, highPriority);
      this.enqueuePointRing(sources, lng, lat, zMain, Math.max(1, radius - 1), highPriority);
    }
  }

  private enqueuePointRing(
    sources: Array<{ templates: string[]; maxzoom: number }>,
    lng: number,
    lat: number,
    z: number,
    radius: number,
    highPriority: boolean
  ): void {
    const center = lngLatToTile(lng, lat, z);
    const maxIdx = Math.pow(2, z) - 1;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const tx = center.x + dx;
        const ty = center.y + dy;
        if (tx >= 0 && tx <= maxIdx && ty >= 0 && ty <= maxIdx) {
          this.enqueueAllSources(sources, z, tx, ty, highPriority);
        }
      }
    }
  }

  private enqueueAllSources(
    sources: Array<{ templates: string[]; maxzoom: number }>,
    z: number,
    x: number,
    y: number,
    highPriority: boolean
  ): void {
    for (const src of sources) {
      if (z > src.maxzoom) continue;
      const url = resolveTileUrl(src.templates, z, x, y);
      if (this.fetchedUrls.has(url) || this.queuedUrls.has(url)) continue;
      this.queuedUrls.add(url);
      if (highPriority) {
        this.highPriorityQueue.push(url);
      } else {
        this.lowPriorityQueue.push(url);
      }
    }
  }

  private pump(): void {
    if (!this.controller) return;
    const signal = this.controller.signal;

    while (this.activeCount < this.maxConcurrency) {
      const nextUrl =
        this.highPriorityQueue.length > 0
          ? this.highPriorityQueue.shift()
          : this.lowPriorityQueue.shift();

      if (!nextUrl) break;

      this.activeCount++;
      this.fetchedUrls.add(nextUrl);

      fetch(nextUrl, { mode: 'cors', cache: 'force-cache', signal })
        .then((res) => (res.ok ? res.arrayBuffer() : undefined))
        .catch(() => {
          // Ignore aborts or transient tile errors
        })
        .finally(() => {
          this.activeCount--;
          if (!signal.aborted) {
            this.pump();
          }
        });
    }
  }
}
