import maplibregl, {
  type CustomLayerInterface,
  type CustomRenderMethodInput,
} from 'maplibre-gl';
import * as THREE from 'three';
import { sampleLegAtDistanceKm } from './routing';
import type { ResolvedLeg, TransportType } from './types';
import {
  createAirplaneModel3D,
  createBikeModel3D,
  createCarModel3D,
  createMultiBogieTrain3D,
  type AirplaneModel3D,
  type MultiBogieTrain3D,
  type SimpleVehicleModel3D,
} from './vehicleModels3d';

export interface Vehicle3DState {
  visible: boolean;
  type: TransportType;
  color: string;
  position: [number, number];
  bearing: number;
  legProgress: number;
  leg: ResolvedLeg | null;
  completedFlights: ResolvedLeg[];
}

const DEG_TO_RAD = Math.PI / 180;
const ROTATION_X_90 = new THREE.Matrix4().makeRotationAxis(
  new THREE.Vector3(1, 0, 0),
  Math.PI / 2
);

const ARC_MAX_SEGMENTS = 72;
const ARC_RADIAL_SIDES = 6;

interface FlightArcRenderSlot {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  coreGeo: THREE.BufferGeometry;
  glowGeo: THREE.BufferGeometry;
  coreMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
}

function createTubeBufferGeometry(maxPoints: number, radialSides: number): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const maxVerts = maxPoints * radialSides;
  const positions = new Float32Array(maxVerts * 3);
  const indices: number[] = [];

  for (let i = 0; i < maxPoints - 1; i++) {
    const ringA = i * radialSides;
    const ringB = (i + 1) * radialSides;
    for (let j = 0; j < radialSides; j++) {
      const nextJ = (j + 1) % radialSides;
      const a = ringA + j;
      const b = ringA + nextJ;
      const c = ringB + nextJ;
      const d = ringB + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.setDrawRange(0, 0);
  return geo;
}

const _tangent = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _normal = new THREE.Vector3();

function updateTubeGeometryFromPoints(
  geo: THREE.BufferGeometry,
  points: THREE.Vector3[],
  radius: number
): void {
  const count = Math.min(points.length, ARC_MAX_SEGMENTS + 1);
  if (count < 2) {
    geo.setDrawRange(0, 0);
    return;
  }

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;

  for (let i = 0; i < count; i++) {
    const p = points[i];
    if (i === 0) {
      _tangent.subVectors(points[1], p);
    } else if (i === count - 1) {
      _tangent.subVectors(p, points[count - 2]);
    } else {
      _tangent.subVectors(points[i + 1], points[i - 1]);
    }

    if (_tangent.lengthSq() < 1e-10) {
      _tangent.set(0, 0, -1);
    } else {
      _tangent.normalize();
    }

    if (Math.abs(_tangent.y) > 0.96) {
      _up.set(1, 0, 0);
    } else {
      _up.set(0, 1, 0);
    }

    _right.crossVectors(_tangent, _up).normalize();
    _normal.crossVectors(_right, _tangent).normalize();

    const baseVert = i * ARC_RADIAL_SIDES;
    for (let j = 0; j < ARC_RADIAL_SIDES; j++) {
      const angle = (j / ARC_RADIAL_SIDES) * Math.PI * 2;
      const cosA = Math.cos(angle) * radius;
      const sinA = Math.sin(angle) * radius;

      const idx = (baseVert + j) * 3;
      arr[idx] = p.x + _right.x * cosA + _normal.x * sinA;
      arr[idx + 1] = p.y + _right.y * cosA + _normal.y * sinA;
      arr[idx + 2] = p.z + _right.z * cosA + _normal.z * sinA;
    }
  }

  posAttr.needsUpdate = true;
  geo.setDrawRange(0, (count - 1) * ARC_RADIAL_SIDES * 6);
}

/**
 * Computes the peak sky altitude in Mercator Z units for a flight leg so the
 * 3D airborne arch scales naturally with the flight's geographic length.
 */
function computeFlightPeakMercatorZ(leg: ResolvedLeg): number {
  const path = leg.path;
  if (path.length < 2) return 0.004;
  const start = maplibregl.MercatorCoordinate.fromLngLat(path[0], 0);
  const end = maplibregl.MercatorCoordinate.fromLngLat(path[path.length - 1], 0);
  const chordMerc = Math.hypot(end.x - start.x, end.y - start.y);
  return Math.min(0.024, Math.max(0.0022, chordMerc * 0.145));
}

/**
 * MapLibre GL JS Custom 3D WebGL Layer powered by Three.js.
 * Renders real 3D models (Airplane, Multi-Bogie Train, Car, Motorcycle) and
 * soaring 3D airborne flight curves directly in the map's 3D camera perspective.
 */
export class Vehicle3DLayer implements CustomLayerInterface {
  public readonly id = 'travel-vehicle-3d';
  public readonly type = 'custom' as const;
  public readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private camera: THREE.Camera;
  private scene: THREE.Scene;

  private airplane: AirplaneModel3D;
  private car: SimpleVehicleModel3D;
  private bike: SimpleVehicleModel3D;
  private train: MultiBogieTrain3D;

  private flightArcsGroup: THREE.Group;
  private flightArcSlots: FlightArcRenderSlot[] = [];
  private reusableArcPoints: THREE.Vector3[] = [];

  private state: Vehicle3DState = {
    visible: false,
    type: 'flight',
    color: '#0ea5e9',
    position: [76.5, 20.5],
    bearing: 0,
    legProgress: 0,
    leg: null,
    completedFlights: [],
  };

  private lastColor = '';

  constructor() {
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();

    for (let i = 0; i <= ARC_MAX_SEGMENTS; i++) {
      this.reusableArcPoints.push(new THREE.Vector3());
    }

    // Bright outdoor lighting for crisp 3D shading against Satellite, Dark, & Light maps
    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.45);
    hemiLight.position.set(0, 40, 0);
    this.scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffffff, 1.9);
    sunLight.position.set(16, 28, 12);
    this.scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.75);
    rimLight.position.set(-14, 12, -16);
    this.scene.add(rimLight);

    this.flightArcsGroup = new THREE.Group();
    this.scene.add(this.flightArcsGroup);

    this.airplane = createAirplaneModel3D();
    this.car = createCarModel3D();
    this.bike = createBikeModel3D();
    this.train = createMultiBogieTrain3D(4);

    this.airplane.root.visible = false;
    this.car.root.visible = false;
    this.bike.root.visible = false;
    this.train.root.visible = false;

    this.scene.add(this.airplane.root);
    this.scene.add(this.car.root);
    this.scene.add(this.bike.root);
    this.scene.add(this.train.root);

    // Disable frustum culling on custom-projected Mercator meshes to prevent precision-based culling
    this.scene.traverse((obj) => {
      obj.frustumCulled = false;
    });
  }

  private ensureArcSlot(index: number): FlightArcRenderSlot {
    while (this.flightArcSlots.length <= index) {
      const group = new THREE.Group();
      const coreGeo = createTubeBufferGeometry(ARC_MAX_SEGMENTS + 1, ARC_RADIAL_SIDES);
      const glowGeo = createTubeBufferGeometry(ARC_MAX_SEGMENTS + 1, ARC_RADIAL_SIDES);

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
      });
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      glowMesh.frustumCulled = false;
      coreMesh.frustumCulled = false;
      glowMesh.renderOrder = 1;
      coreMesh.renderOrder = 2;

      group.add(glowMesh);
      group.add(coreMesh);
      group.visible = false;
      this.flightArcsGroup.add(group);

      this.flightArcSlots.push({
        group,
        coreMesh,
        glowMesh,
        coreGeo,
        glowGeo,
        coreMat,
        glowMat,
      });
    }
    return this.flightArcSlots[index];
  }

  public onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    if (!this.renderer || this.gl !== gl) {
      this.gl = gl;
      this.renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      this.renderer.autoClear = false;
    }
  }

  public onRemove(): void {
    this.map = null;
  }

  public updateState(next: Partial<Vehicle3DState>): void {
    Object.assign(this.state, next);
    if (this.state.color !== this.lastColor) {
      this.lastColor = this.state.color;
      this.airplane.setAccentColor(this.state.color);
      this.car.setAccentColor(this.state.color);
      this.bike.setAccentColor(this.state.color);
      this.train.setAccentColor(this.state.color);
    }
    this.map?.triggerRepaint();
  }

  public hide(): void {
    this.state.visible = false;
    this.state.completedFlights = [];
    this.map?.triggerRepaint();
  }

  public render(
    _gl: WebGLRenderingContext | WebGL2RenderingContext,
    options: CustomRenderMethodInput
  ): void {
    const hasCompletedFlights = this.state.completedFlights.length > 0;
    if (!this.renderer || !this.map || (!this.state.visible && !hasCompletedFlights)) return;

    const { visible, type, position, bearing, legProgress, leg, completedFlights } = this.state;

    // Show only the active 3D vehicle model (when visible)
    this.airplane.root.visible = visible && type === 'flight';
    this.car.root.visible = visible && type === 'car';
    this.bike.root.visible = visible && type === 'bike';
    this.train.root.visible = visible && type === 'train';

    const zoom = this.map.getZoom();
    // Keep 3D vehicles visually consistent in screen pixels across all zoom levels
    const pxPerUnit =
      type === 'flight' ? 11.5 : type === 'train' ? 8.6 : type === 'bike' ? 11.5 : 10.8;
    const mercatorScale = pxPerUnit / (512 * Math.pow(2, zoom));

    const anchorMerc = maplibregl.MercatorCoordinate.fromLngLat(position, 0);
    const bearingRad = bearing * DEG_TO_RAD;

    // 1. Render 3D airborne flight curves (completed flights + active growing flight)
    let usedSlots = 0;
    for (const doneFlight of completedFlights) {
      this.updateFlightArcSlot(usedSlots++, doneFlight, 1, anchorMerc, mercatorScale, false);
    }
    if (visible && type === 'flight' && leg && legProgress > 0.002) {
      this.updateFlightArcSlot(usedSlots++, leg, legProgress, anchorMerc, mercatorScale, true);
    }
    for (let i = usedSlots; i < this.flightArcSlots.length; i++) {
      this.flightArcSlots[i].group.visible = false;
    }

    // 2. Position active 3D vehicle
    if (visible) {
      if (type === 'flight') {
        const clampedT = Math.max(0, Math.min(1, legProgress));
        const altitudeArc = Math.sin(Math.PI * clampedT);
        const peakMercZ = leg ? computeFlightPeakMercatorZ(leg) : 0.005;
        // Exact airborne Z height matching the 3D flight curve tip
        const altitudeUnits = (peakMercZ * altitudeArc) / mercatorScale + 0.16;

        this.airplane.root.position.set(0, 0, 0);
        this.airplane.root.rotation.set(0, -bearingRad, 0);

        // Nose pitches up smoothly along the climb and down along the descent
        const climbAngle = Math.atan(0.45 * Math.cos(Math.PI * clampedT));
        this.airplane.body.position.set(0, altitudeUnits, 0);
        this.airplane.body.rotation.set(climbAngle, 0, 0);

        // Soft ground shadow directly below airplane widens slightly with altitude
        const shadowScale = 0.88 + altitudeArc * 0.42;
        this.airplane.shadow.scale.set(shadowScale, 1, shadowScale);
        const shadowMat = this.airplane.shadow.material as THREE.MeshBasicMaterial;
        shadowMat.opacity = 0.65 - altitudeArc * 0.28;
      } else if (type === 'car') {
        this.car.root.position.set(0, 0, 0);
        this.car.root.rotation.set(0, -bearingRad, 0);
      } else if (type === 'bike') {
        this.bike.root.position.set(0, 0, 0);
        this.bike.root.rotation.set(0, -bearingRad, 0);
      } else if (type === 'train') {
        this.positionMultiBogieTrain(anchorMerc, mercatorScale, bearing, legProgress, leg);
      }
    }

    const modelMatrix = new THREE.Matrix4()
      .makeTranslation(anchorMerc.x, anchorMerc.y, anchorMerc.z)
      .scale(new THREE.Vector3(mercatorScale, -mercatorScale, mercatorScale))
      .multiply(ROTATION_X_90);

    const mapMatrix = new THREE.Matrix4().fromArray(
      Array.from(options.defaultProjectionData.mainMatrix)
    );
    this.camera.projectionMatrix = mapMatrix.multiply(modelMatrix);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Builds a smooth 3D arched flight tube in the air from origin airport up to `endProgress`.
   */
  private updateFlightArcSlot(
    slotIndex: number,
    flightLeg: ResolvedLeg,
    endProgress: number,
    anchorMerc: maplibregl.MercatorCoordinate,
    mercatorScale: number,
    isActive: boolean
  ): void {
    const slot = this.ensureArcSlot(slotIndex);
    const clampedEnd = Math.max(0, Math.min(1, endProgress));
    const segments = Math.max(8, Math.round(ARC_MAX_SEGMENTS * clampedEnd));
    const peakMercZ = computeFlightPeakMercatorZ(flightLeg);

    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const u = (i / segments) * clampedEnd;
      const sample = sampleLegAtDistanceKm(flightLeg, u * flightLeg.totalDistanceKm);
      const ptMerc = maplibregl.MercatorCoordinate.fromLngLat(sample.position, 0);
      const altMercZ = peakMercZ * Math.sin(Math.PI * u);

      const vec = this.reusableArcPoints[i];
      vec.set(
        (ptMerc.x - anchorMerc.x) / mercatorScale,
        altMercZ / mercatorScale + 0.08,
        (ptMerc.y - anchorMerc.y) / mercatorScale
      );
      points.push(vec);
    }

    const coreRadius = isActive ? 0.25 : 0.2;
    const glowRadius = isActive ? 0.62 : 0.46;

    updateTubeGeometryFromPoints(slot.coreGeo, points, coreRadius);
    updateTubeGeometryFromPoints(slot.glowGeo, points, glowRadius);

    slot.coreMat.color.set(flightLeg.color);
    slot.coreMat.opacity = isActive ? 0.98 : 0.88;
    slot.glowMat.color.set(flightLeg.color);
    slot.glowMat.opacity = isActive ? 0.34 : 0.22;
    slot.group.visible = true;
  }

  /**
   * Places the locomotive at origin (0, 0, 0) and positions each trailing bogie
   * along the exact curved railway route behind it so the train snakes naturally
   * around railway bends.
   */
  private positionMultiBogieTrain(
    anchorMerc: maplibregl.MercatorCoordinate,
    mercatorScale: number,
    headBearingDeg: number,
    legProgress: number,
    leg: ResolvedLeg | null
  ): void {
    const cars = this.train.cars;
    const spacingUnits = this.train.carSpacingUnits;

    // Car 0: Locomotive sits right at the active head point
    cars[0].position.set(0, 0, 0);
    cars[0].rotation.set(0, -headBearingDeg * DEG_TO_RAD, 0);

    if (!leg || leg.totalDistanceKm <= 0) {
      const headRad = headBearingDeg * DEG_TO_RAD;
      const backDirX = -Math.sin(headRad);
      const backDirZ = Math.cos(headRad);
      for (let i = 1; i < cars.length; i++) {
        cars[i].position.set(backDirX * spacingUnits * i, 0, backDirZ * spacingUnits * i);
        cars[i].rotation.set(0, -headRad, 0);
      }
      return;
    }

    const currentDistKm = legProgress * leg.totalDistanceKm;
    const metersPerMercatorUnit = 1 / anchorMerc.meterInMercatorCoordinateUnits();
    const kmPerModelUnit = (mercatorScale * metersPerMercatorUnit) / 1000;

    // Precompute start point in local coordinates for bogies still pulling out of station
    const startSample = sampleLegAtDistanceKm(leg, 0);
    const startMerc = maplibregl.MercatorCoordinate.fromLngLat(startSample.position, 0);
    const startLocalX = (startMerc.x - anchorMerc.x) / mercatorScale;
    const startLocalZ = (startMerc.y - anchorMerc.y) / mercatorScale;
    const startRad = startSample.bearing * DEG_TO_RAD;
    const startBackX = -Math.sin(startRad);
    const startBackZ = Math.cos(startRad);

    for (let i = 1; i < cars.length; i++) {
      const offsetUnits = spacingUnits * i;
      const offsetKm = offsetUnits * kmPerModelUnit;
      const bogieDistKm = currentDistKm - offsetKm;

      if (bogieDistKm >= 0) {
        const bogieSample = sampleLegAtDistanceKm(leg, bogieDistKm);
        const bogieMerc = maplibregl.MercatorCoordinate.fromLngLat(bogieSample.position, 0);
        const lx = (bogieMerc.x - anchorMerc.x) / mercatorScale;
        const lz = (bogieMerc.y - anchorMerc.y) / mercatorScale;
        cars[i].position.set(lx, 0, lz);
        cars[i].rotation.set(0, -bogieSample.bearing * DEG_TO_RAD, 0);
      } else {
        // Smoothly extend trailing bogies behind departure station along initial track heading
        const remainingUnits = -bogieDistKm / Math.max(1e-9, kmPerModelUnit);
        cars[i].position.set(
          startLocalX + startBackX * remainingUnits,
          0,
          startLocalZ + startBackZ * remainingUnits
        );
        cars[i].rotation.set(0, -startRad, 0);
      }
    }
  }
}
