import maplibregl, { type GeoJSONSource, type LngLatBoundsLike } from 'maplibre-gl';
import { DEFAULT_MAP_LAYOUT, getMapLayout, type MapLayoutId } from './mapStyles';
import { sampleLegAtProgress } from './routing';
import { TilePrefetcher } from './tilePrefetcher';
import { TRANSPORT_META, type ResolvedLeg, type ResolvedTour, type TransportType } from './types';
import { Vehicle3DLayer } from './vehicleLayer3d';

// Allow MapLibre to stream more map tiles in parallel during fast zoom/pan animation
maplibregl.setMaxParallelImageRequests(32);

export interface PlaybackState {
  isPlaying: boolean;
  hasStarted: boolean;
  overallProgress: number; // 0..1
  activeLeg: ResolvedLeg | null;
  legProgress: number; // 0..1
  traveledDistanceKm: number;
  totalDistanceKm: number;
  playbackSpeed: number;
  finished: boolean;
}

type StateListener = (state: PlaybackState) => void;
type FinaleListener = () => void;

interface StopLabelEntry {
  key: string;
  name: string;
  coord: [number, number];
  color: string;
  order: number;
  occluded: boolean;
  marker: maplibregl.Marker;
  pill: HTMLDivElement;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  let diff = ((toDeg - fromDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function emptyFeatureCollection(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

export class TravelMapAnimator {
  private container: HTMLElement;
  private map: maplibregl.Map;
  private currentLayout: MapLayoutId;
  private isMapReady = false;
  private usedFallbackStyle = false;
  private hasRenderedInitialTour = false;

  private tour: ResolvedTour | null = null;
  private vehicleLayer: Vehicle3DLayer;
  private tilePrefetcher: TilePrefetcher;
  private stopLabels = new Map<string, StopLabelEntry>();

  private isPlaying = false;
  private isIntroFlying = false;
  private finished = false;
  private isFinalZoomOut = false;
  private elapsedMs = 0;
  private playbackSpeed = 1;
  private lastFrameTs = 0;
  private rafId: number | null = null;
  private introCancelTimer: number | null = null;

  private smoothedBearing = 0;
  private hasSmoothedBearing = false;
  private cameraCenter: [number, number] | null = null;
  private cameraZoom = 6;
  private cameraPitch = 48;
  private lastActiveLegIndex = -1;

  private listeners = new Set<StateListener>();
  private finaleListeners = new Set<FinaleListener>();
  private finaleTimer: number | null = null;

  constructor(container: HTMLElement, initialLayout: MapLayoutId = DEFAULT_MAP_LAYOUT) {
    this.container = container;
    this.currentLayout = initialLayout;
    const layout = getMapLayout(initialLayout);
    this.container.dataset.mapTheme = layout.isDark ? 'dark' : 'light';

    this.map = new maplibregl.Map({
      container,
      style: layout.style,
      center: [76.5, 20.5],
      zoom: 4.3,
      pitch: 0,
      bearing: 0,
      maxPitch: 65,
      fadeDuration: 0,
      maxTileCacheSize: 900,
      maxTileCacheZoomLevels: 14,
      refreshExpiredTiles: false,
      canvasContextAttributes: {
        antialias: true,
        preserveDrawingBuffer: true,
      },
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });

    this.vehicleLayer = new Vehicle3DLayer();
    this.tilePrefetcher = new TilePrefetcher(initialLayout);

    this.map.on('error', () => {
      const activeLayout = getMapLayout(this.currentLayout);
      if (!this.isMapReady && !this.usedFallbackStyle && activeLayout.fallbackStyle) {
        this.usedFallbackStyle = true;
        this.map.setStyle(activeLayout.fallbackStyle);
      }
    });

    this.map.on('move', () => {
      if (this.stopLabels.size > 0) {
        this.layoutStopLabels();
      }
    });

    this.map.on('style.load', () => {
      this.setupLayers();
      this.isMapReady = true;
      if (this.tour) {
        if (!this.hasRenderedInitialTour) {
          this.hasRenderedInitialTour = true;
          this.renderTourOverview();
        } else if (this.elapsedMs > 0 || this.isPlaying || this.finished) {
          this.renderFrameAtElapsed(this.elapsedMs, false);
        } else {
          this.clearAllTourGraphics();
        }
      }
    });
  }

  public getMapLayout(): MapLayoutId {
    return this.currentLayout;
  }

  public setMapLayout(layoutId: MapLayoutId): void {
    if (this.currentLayout === layoutId) return;
    this.currentLayout = layoutId;
    const layout = getMapLayout(layoutId);
    this.container.dataset.mapTheme = layout.isDark ? 'dark' : 'light';
    this.isMapReady = false;
    this.usedFallbackStyle = false;
    this.tilePrefetcher.setLayout(layoutId);
    if (this.tour) {
      this.tilePrefetcher.warmTour(this.tour);
    }
    this.map.setStyle(layout.style);
  }

  public getPlaybackSpeed(): number {
    return this.playbackSpeed;
  }

  public setPlaybackSpeed(speed: number): void {
    const clamped = Math.max(1, Math.min(10, Math.round(speed)));
    if (this.playbackSpeed === clamped) return;
    this.playbackSpeed = clamped;
    this.emitState();
  }

  public onStateChange(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public onTourFinaleComplete(listener: FinaleListener): () => void {
    this.finaleListeners.add(listener);
    return () => this.finaleListeners.delete(listener);
  }

  public getMapCanvas(): HTMLCanvasElement {
    return this.map.getCanvas();
  }

  public getVisibleStopLabels(): Array<{ x: number; y: number; name: string; color: string }> {
    const visible: Array<{ x: number; y: number; name: string; color: string }> = [];
    for (const entry of this.stopLabels.values()) {
      if (entry.occluded) continue;
      const pt = this.map.project(entry.coord);
      visible.push({
        x: pt.x,
        y: pt.y,
        name: entry.name,
        color: entry.color,
      });
    }
    return visible;
  }

  private computeTraveledDistanceKm(
    info: { leg: ResolvedLeg; legIndex: number; legProgress: number } | null
  ): number {
    if (!this.tour || !info) return 0;
    if (this.finished) return this.tour.totalDistanceKm;
    let sum = 0;
    for (let i = 0; i < info.legIndex; i++) {
      sum += this.tour.legs[i].totalDistanceKm;
    }
    sum += info.leg.totalDistanceKm * info.legProgress;
    return Math.min(this.tour.totalDistanceKm, Math.max(0, sum));
  }

  private emitState(): void {
    const info = this.getLegStateAtElapsed(this.elapsedMs);
    const hasStarted = this.elapsedMs > 0 || this.isPlaying || this.finished;
    const state: PlaybackState = {
      isPlaying: this.isPlaying,
      hasStarted,
      overallProgress:
        this.tour && this.tour.totalDurationMs > 0
          ? Math.min(1, Math.max(0, this.elapsedMs / this.tour.totalDurationMs))
          : 0,
      activeLeg: info?.leg ?? this.tour?.legs[0] ?? null,
      legProgress: info?.legProgress ?? 0,
      traveledDistanceKm: hasStarted ? this.computeTraveledDistanceKm(info) : 0,
      totalDistanceKm: this.tour?.totalDistanceKm ?? 0,
      playbackSpeed: this.playbackSpeed,
      finished: this.finished,
    };
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  private setupLayers(): void {
    if (this.map.getSource('completed-routes')) return;

    const isDark = getMapLayout(this.currentLayout).isDark;

    this.map.addSource('completed-routes', {
      type: 'geojson',
      data: emptyFeatureCollection(),
    });
    this.map.addSource('active-route', {
      type: 'geojson',
      data: emptyFeatureCollection(),
    });
    this.map.addSource('tour-stops', {
      type: 'geojson',
      data: emptyFeatureCollection(),
    });

    // 1. Completed ground routes — outer neon bloom + vibrant neon tube + bright core
    this.map.addLayer({
      id: 'completed-routes-bloom',
      type: 'line',
      source: 'completed-routes',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': isDark ? 16 : 13,
        'line-opacity': isDark ? 0.42 : 0.28,
        'line-blur': 8,
      },
    });

    this.map.addLayer({
      id: 'completed-routes-ground',
      type: 'line',
      source: 'completed-routes',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 4.8,
        'line-opacity': 0.98,
      },
    });

    this.map.addLayer({
      id: 'completed-routes-core',
      type: 'line',
      source: 'completed-routes',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#ffffff',
        'line-width': 1.4,
        'line-opacity': isDark ? 0.58 : 0.42,
      },
    });

    // 2. Active animating ground route — electric neon bloom + bright tube + white-hot core
    this.map.addLayer({
      id: 'active-route-bloom',
      type: 'line',
      source: 'active-route',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': isDark ? 20 : 16,
        'line-opacity': isDark ? 0.56 : 0.38,
        'line-blur': 9,
      },
    });

    this.map.addLayer({
      id: 'active-route-ground',
      type: 'line',
      source: 'active-route',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 5.4,
        'line-opacity': 1,
      },
    });

    this.map.addLayer({
      id: 'active-route-core',
      type: 'line',
      source: 'active-route',
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#ffffff',
        'line-width': 1.9,
        'line-opacity': isDark ? 0.82 : 0.6,
      },
    });

    // 5. Clean minimal city/stop markers
    this.map.addLayer({
      id: 'tour-stops-halo',
      type: 'circle',
      source: 'tour-stops',
      paint: {
        'circle-radius': 6.5,
        'circle-color': '#ffffff',
        'circle-opacity': 0.95,
      },
    });

    this.map.addLayer({
      id: 'tour-stops-dot',
      type: 'circle',
      source: 'tour-stops',
      paint: {
        'circle-radius': 4,
        'circle-color': '#0f172a',
      },
    });

    // 5. Real 3D WebGL vehicle layer (Flight, Multi-Bogie Train, Car, Motorcycle)
    if (!this.map.getLayer(this.vehicleLayer.id)) {
      this.map.addLayer(this.vehicleLayer);
    }
  }

  public setTour(tour: ResolvedTour): void {
    this.pause();
    this.tour = tour;
    this.elapsedMs = 0;
    this.finished = false;
    this.isFinalZoomOut = false;
    this.hasSmoothedBearing = false;
    this.lastActiveLegIndex = -1;
    this.cameraCenter = null;

    if (this.isMapReady) {
      this.hasRenderedInitialTour = true;
      this.renderTourOverview();
    } else {
      this.hasRenderedInitialTour = false;
    }
    this.tilePrefetcher.warmTour(tour);
    this.emitState();
  }

  private getTargetPitch(type: TransportType): number {
    return type === 'flight' ? 42 : 48;
  }

  private clearStopLabels(): void {
    for (const entry of this.stopLabels.values()) {
      entry.marker.remove();
    }
    this.stopLabels.clear();
  }

  private syncStopLabels(
    visitedStops: Map<string, { name: string; coord: [number, number]; color: string; order: number }>
  ): void {
    // Remove labels that are ahead of current playback time (e.g. after scrubbing backward)
    for (const [key, entry] of this.stopLabels.entries()) {
      if (!visitedStops.has(key)) {
        entry.marker.remove();
        this.stopLabels.delete(key);
      }
    }

    // Add newly started / reached location labels
    for (const [key, stop] of visitedStops.entries()) {
      if (!stop.name) continue;
      const existing = this.stopLabels.get(key);
      if (existing) {
        existing.order = stop.order;
        existing.color = stop.color;
        existing.pill.style.setProperty('--label-accent', stop.color);
        continue;
      }

      const root = document.createElement('div');
      root.className = 'stop-label-anchor';

      const pill = document.createElement('div');
      pill.className = 'stop-label-pill';
      pill.style.setProperty('--label-accent', stop.color);

      const dot = document.createElement('span');
      dot.className = 'stop-label-dot';

      const text = document.createElement('span');
      text.className = 'stop-label-text';
      text.textContent = stop.name;

      pill.appendChild(dot);
      pill.appendChild(text);
      root.appendChild(pill);

      const marker = new maplibregl.Marker({
        element: root,
        anchor: 'bottom',
        offset: [0, -10],
      })
        .setLngLat(stop.coord)
        .addTo(this.map);

      this.stopLabels.set(key, {
        key,
        name: stop.name,
        coord: stop.coord,
        color: stop.color,
        order: stop.order,
        occluded: false,
        marker,
        pill,
      });
    }

    this.layoutStopLabels();
  }

  private layoutStopLabels(): void {
    if (this.stopLabels.size === 0) return;

    // Give highest visibility priority to the most recently started/reached stop
    const entries = Array.from(this.stopLabels.values()).sort((a, b) => b.order - a.order);
    const placed: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = [];

    for (const entry of entries) {
      const pt = this.map.project(entry.coord);
      const halfW = Math.min(108, Math.max(38, entry.name.length * 3.8 + 18));
      const box = {
        minX: pt.x - halfW,
        maxX: pt.x + halfW,
        minY: pt.y - 38,
        maxY: pt.y - 8,
      };

      const collides = placed.some(
        (other) =>
          box.minX < other.maxX &&
          box.maxX > other.minX &&
          box.minY < other.maxY &&
          box.maxY > other.minY
      );

      entry.occluded = collides;
      entry.pill.classList.toggle('is-occluded', collides);
      if (!collides) {
        placed.push(box);
      }
    }
  }

  private clearAllTourGraphics(): void {
    this.setSourceData('completed-routes', emptyFeatureCollection());
    this.setSourceData('active-route', emptyFeatureCollection());
    this.setSourceData('tour-stops', emptyFeatureCollection());
    this.clearStopLabels();
    this.vehicleLayer.hide();
  }

  private renderTourOverview(): void {
    if (!this.tour) return;

    // Keep the initial map 100% clean — no pre-drawn paths or landmark dots
    this.clearAllTourGraphics();

    const bounds = this.computeTourBounds(this.tour);
    if (bounds) {
      this.map.fitBounds(bounds, {
        padding: { top: 64, right: 64, bottom: 112, left: 64 },
        pitch: 0,
        bearing: 0,
        duration: 900,
        maxZoom: 11,
      });
    }
  }

  private computeTourBounds(tour: ResolvedTour): LngLatBoundsLike | null {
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

    if (!Number.isFinite(minLng)) return null;
    if (Math.abs(maxLng - minLng) < 0.01 && Math.abs(maxLat - minLat) < 0.01) {
      return [
        [minLng - 0.05, minLat - 0.05],
        [maxLng + 0.05, maxLat + 0.05],
      ];
    }
    return [
      [minLng, minLat],
      [maxLng, maxLat],
    ];
  }

  public togglePlay(): void {
    if (!this.tour || this.tour.legs.length === 0) return;
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  public play(): void {
    if (!this.tour || this.tour.legs.length === 0 || this.isPlaying) return;

    // Restart from beginning if already finished
    if (this.finished || this.elapsedMs >= this.tour.totalDurationMs) {
      this.elapsedMs = 0;
      this.finished = false;
      this.hasSmoothedBearing = false;
      this.lastActiveLegIndex = -1;
    }

    this.isFinalZoomOut = false;
    this.isPlaying = true;
    this.emitState();

    const state = this.getLegStateAtElapsed(this.elapsedMs);
    if (!state) return;

    const sample = sampleLegAtProgress(state.leg, state.legProgress);
    const targetPitch = this.getTargetPitch(state.leg.type);
    this.smoothedBearing = sample.bearing;
    this.hasSmoothedBearing = true;

    this.vehicleLayer.updateState({
      visible: true,
      type: state.leg.type,
      color: state.leg.color,
      position: sample.position,
      bearing: sample.bearing,
      legProgress: state.legProgress,
      leg: state.leg,
    });

    this.renderFrameAtElapsed(this.elapsedMs, false);

    // Smooth cinematic zoom-in & 3D tilt to the leg's exact route level before moving
    const currentZoom = this.map.getZoom();
    const currentPitch = this.map.getPitch();
    const needsZoomIn =
      Math.abs(currentZoom - state.leg.targetZoom) > 0.6 ||
      Math.abs(currentPitch - targetPitch) > 8 ||
      this.distanceFromMapCenter(sample.position) > 0.25;

    if (needsZoomIn) {
      this.isIntroFlying = true;
      const flyDuration = Math.max(360, Math.round(1100 / Math.sqrt(this.playbackSpeed)));
      this.map.flyTo({
        center: sample.position,
        zoom: state.leg.targetZoom,
        pitch: targetPitch,
        bearing: 0,
        duration: flyDuration,
        essential: true,
      });

      this.clearIntroTimer();
      this.introCancelTimer = window.setTimeout(() => {
        if (!this.isPlaying) return;
        this.isIntroFlying = false;
        this.cameraCenter = [...sample.position];
        this.cameraZoom = state.leg.targetZoom;
        this.cameraPitch = targetPitch;
        this.lastFrameTs = performance.now();
        this.scheduleLoop();
      }, flyDuration + 40);
    } else {
      this.cameraCenter = [this.map.getCenter().lng, this.map.getCenter().lat];
      this.cameraZoom = this.map.getZoom();
      this.cameraPitch = this.map.getPitch();
      this.lastFrameTs = performance.now();
      this.scheduleLoop();
    }
  }

  public pause(): void {
    this.isPlaying = false;
    this.isIntroFlying = false;
    this.clearIntroTimer();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.map.stop();
    this.emitState();
  }

  public seekToProgress(progress: number): void {
    if (!this.tour || this.tour.legs.length === 0) return;

    const clamped = Math.max(0, Math.min(1, progress));
    const wasPlaying = this.isPlaying;
    if (this.isIntroFlying) {
      this.clearIntroTimer();
      this.isIntroFlying = false;
      this.map.stop();
    }

    this.elapsedMs = clamped * this.tour.totalDurationMs;
    this.finished = clamped >= 1;
    this.isFinalZoomOut = this.finished;
    this.hasSmoothedBearing = false;

    const info = this.getLegStateAtElapsed(this.elapsedMs);
    if (info) {
      const sample = sampleLegAtProgress(info.leg, info.legProgress);
      const targetPitch = this.getTargetPitch(info.leg.type);
      this.cameraCenter = [...sample.position];
      this.cameraZoom = info.leg.targetZoom;
      this.cameraPitch = targetPitch;
      this.renderFrameAtElapsed(this.elapsedMs, false);
      this.map.jumpTo({
        center: sample.position,
        zoom: info.leg.targetZoom,
        pitch: targetPitch,
      });
    }

    if (wasPlaying && !this.finished) {
      this.lastFrameTs = performance.now();
      if (this.rafId === null) {
        this.scheduleLoop();
      }
    } else if (this.finished) {
      this.isPlaying = false;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    this.emitState();
  }

  private distanceFromMapCenter(coord: [number, number]): number {
    const c = this.map.getCenter();
    return Math.hypot(c.lng - coord[0], c.lat - coord[1]);
  }

  private clearIntroTimer(): void {
    if (this.introCancelTimer !== null) {
      window.clearTimeout(this.introCancelTimer);
      this.introCancelTimer = null;
    }
    if (this.finaleTimer !== null) {
      window.clearTimeout(this.finaleTimer);
      this.finaleTimer = null;
    }
  }

  private scheduleLoop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    if (!this.isPlaying || !this.tour) return;

    const dt = Math.min(100, Math.max(0, now - this.lastFrameTs));
    this.lastFrameTs = now;
    this.elapsedMs += dt * this.playbackSpeed;

    if (this.elapsedMs >= this.tour.totalDurationMs) {
      this.elapsedMs = this.tour.totalDurationMs;
      this.renderFrameAtElapsed(this.elapsedMs, true, dt);
      this.completeTour();
      return;
    }

    this.renderFrameAtElapsed(this.elapsedMs, true, dt);
    this.emitState();
    this.rafId = requestAnimationFrame(this.tick);
  };

  private completeTour(): void {
    this.isPlaying = false;
    this.finished = true;
    this.rafId = null;
    this.emitState();

    if (!this.tour) return;
    const bounds = this.computeTourBounds(this.tour);
    const zoomOutDelayMs = 650;
    const zoomOutDurationMs = 1400;
    const finaleHoldMs = 750;

    if (bounds) {
      this.clearIntroTimer();
      this.introCancelTimer = window.setTimeout(() => {
        if (this.isPlaying || !this.finished) return;
        this.isFinalZoomOut = true;
        this.renderFrameAtElapsed(this.elapsedMs, false);
        this.map.fitBounds(bounds, {
          padding: { top: 64, right: 64, bottom: 112, left: 64 },
          pitch: 28,
          bearing: 0,
          duration: zoomOutDurationMs,
          maxZoom: 11,
        });

        this.finaleTimer = window.setTimeout(() => {
          this.finaleTimer = null;
          if (this.isPlaying || !this.finished) return;
          for (const listener of this.finaleListeners) {
            listener();
          }
        }, zoomOutDurationMs + finaleHoldMs);
      }, zoomOutDelayMs);
    } else {
      for (const listener of this.finaleListeners) {
        listener();
      }
    }
  }

  private getLegStateAtElapsed(
    elapsedMs: number
  ): { leg: ResolvedLeg; legIndex: number; legProgress: number } | null {
    if (!this.tour || this.tour.legs.length === 0) return null;

    let acc = 0;
    for (let i = 0; i < this.tour.legs.length; i++) {
      const leg = this.tour.legs[i];
      if (elapsedMs <= acc + leg.durationMs || i === this.tour.legs.length - 1) {
        const localMs = Math.max(0, Math.min(leg.durationMs, elapsedMs - acc));
        const rawT = leg.durationMs > 0 ? localMs / leg.durationMs : 1;
        // Subtle ease-in-out on flights, linear constant speed on roads/trains for realistic motion
        const legProgress =
          leg.type === 'flight' ? 0.5 - 0.5 * Math.cos(Math.PI * rawT) : rawT;
        return { leg, legIndex: i, legProgress };
      }
      acc += leg.durationMs;
    }

    return null;
  }

  private renderFrameAtElapsed(elapsedMs: number, updateCamera: boolean, dtMs = 16): void {
    if (!this.tour || !this.isMapReady) return;
    const state = this.getLegStateAtElapsed(elapsedMs);
    if (!state) return;

    const { leg, legIndex, legProgress } = state;
    const sample = sampleLegAtProgress(leg, legProgress);
    const speedBoost = Math.min(3.5, Math.sqrt(this.playbackSpeed));

    // Update 3D vehicle orientation & smooth bearing
    if (legIndex !== this.lastActiveLegIndex) {
      this.lastActiveLegIndex = legIndex;
      this.smoothedBearing = sample.bearing;
      this.hasSmoothedBearing = true;
    } else if (!this.hasSmoothedBearing) {
      this.smoothedBearing = sample.bearing;
      this.hasSmoothedBearing = true;
    } else {
      const delta = shortestAngleDelta(this.smoothedBearing, sample.bearing);
      const bearingAlpha = 1 - Math.exp(-dtMs * 0.014 * speedBoost);
      this.smoothedBearing = (this.smoothedBearing + delta * bearingAlpha + 360) % 360;
    }

    // Completed legs + visited stops GeoJSON (flights render as 3D sky curves, not flat ground lines)
    const completedFeatures: GeoJSON.Feature[] = [];
    const completedFlights: ResolvedLeg[] = [];
    const visitedStops = new Map<
      string,
      { name: string; coord: [number, number]; color: string; order: number }
    >();
    let visitOrder = 0;
    const addVisitedStop = (
      point: { name?: string; lng: number; lat: number },
      color: string
    ): void => {
      const key = `${point.lng.toFixed(3)},${point.lat.toFixed(3)}`;
      const existing = visitedStops.get(key);
      visitOrder++;
      if (!existing) {
        visitedStops.set(key, {
          name: point.name ?? '',
          coord: [point.lng, point.lat],
          color,
          order: visitOrder,
        });
      } else {
        existing.color = color;
        existing.order = visitOrder;
      }
    };

    for (let i = 0; i < legIndex; i++) {
      const doneLeg = this.tour.legs[i];
      if (doneLeg.type === 'flight') {
        completedFlights.push(doneLeg);
      } else {
        completedFeatures.push({
          type: 'Feature',
          properties: { type: doneLeg.type, color: doneLeg.color },
          geometry: {
            type: 'LineString',
            coordinates: doneLeg.path,
          },
        });
      }
      addVisitedStop(doneLeg.from, doneLeg.color);
      addVisitedStop(doneLeg.to, doneLeg.color);
    }

    addVisitedStop(leg.from, leg.color);
    if (legProgress >= 0.96 || this.finished) {
      addVisitedStop(leg.to, leg.color);
    }

    // When hiding the 3D vehicle during the final zoom-out overview, keep the
    // final leg rendered as a completed route/flight arc
    const showVehicle = !this.isFinalZoomOut;
    if (!showVehicle) {
      if (leg.type === 'flight') {
        completedFlights.push(leg);
      } else {
        completedFeatures.push({
          type: 'Feature',
          properties: { type: leg.type, color: leg.color },
          geometry: {
            type: 'LineString',
            coordinates: leg.path,
          },
        });
      }
    }

    this.vehicleLayer.updateState({
      visible: showVehicle,
      type: leg.type,
      color: leg.color,
      position: sample.position,
      bearing: this.smoothedBearing,
      legProgress,
      leg,
      completedFlights,
    });

    this.setSourceData('completed-routes', {
      type: 'FeatureCollection',
      features: completedFeatures,
    });
    this.setSourceData('tour-stops', {
      type: 'FeatureCollection',
      features: Array.from(visitedStops.values()).map((stop) => ({
        type: 'Feature',
        properties: { name: stop.name },
        geometry: {
          type: 'Point',
          coordinates: stop.coord,
        },
      })),
    });
    this.syncStopLabels(visitedStops);

    // Active leg progressive route GeoJSON (ground vehicles only; flights draw 3D sky arch)
    const activeFeatures: GeoJSON.Feature[] =
      showVehicle && leg.type !== 'flight' && sample.trail.length >= 2
        ? [
            {
              type: 'Feature',
              properties: { type: leg.type, color: leg.color },
              geometry: {
                type: 'LineString',
                coordinates: sample.trail,
              },
            },
          ]
        : [];
    this.setSourceData('active-route', {
      type: 'FeatureCollection',
      features: activeFeatures,
    });

    // Smooth camera tracking + smooth zoom & 3D pitch transition between transport modes
    if (updateCamera) {
      const targetPitch = this.getTargetPitch(leg.type);
      if (!this.cameraCenter) {
        this.cameraCenter = [...sample.position];
        this.cameraZoom = leg.targetZoom;
        this.cameraPitch = targetPitch;
      } else {
        const posAlpha = 1 - Math.exp(-dtMs * 0.0085 * speedBoost);
        const zoomAlpha = 1 - Math.exp(-dtMs * 0.0045 * speedBoost);

        this.cameraCenter[0] += (sample.position[0] - this.cameraCenter[0]) * posAlpha;
        this.cameraCenter[1] += (sample.position[1] - this.cameraCenter[1]) * posAlpha;
        this.cameraZoom += (leg.targetZoom - this.cameraZoom) * zoomAlpha;
        this.cameraPitch += (targetPitch - this.cameraPitch) * zoomAlpha;
      }

      this.map.jumpTo({
        center: this.cameraCenter,
        zoom: this.cameraZoom,
        pitch: this.cameraPitch,
      });

      this.tilePrefetcher.warmLookAhead(this.tour, legIndex, sample.position, this.cameraZoom);
    }
  }

  private setSourceData(sourceId: string, data: GeoJSON.FeatureCollection): void {
    const src = this.map.getSource(sourceId) as GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
    }
  }
}

export function getTransportAccent(type: TransportType): string {
  return TRANSPORT_META[type].color;
}
