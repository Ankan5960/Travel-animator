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
}

const DEG_TO_RAD = Math.PI / 180;
const ROTATION_X_90 = new THREE.Matrix4().makeRotationAxis(
  new THREE.Vector3(1, 0, 0),
  Math.PI / 2
);

/**
 * MapLibre GL JS Custom 3D WebGL Layer powered by Three.js.
 * Renders real 3D models (Airplane, Multi-Bogie Train, Car, Motorcycle) directly
 * in the map's 3D camera perspective with zoom-invariant sizing, grounded shadows,
 * flight altitude arc, and articulated multi-bogie train curve tracking.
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

  private state: Vehicle3DState = {
    visible: false,
    type: 'flight',
    color: '#0ea5e9',
    position: [76.5, 20.5],
    bearing: 0,
    legProgress: 0,
    leg: null,
  };

  private lastColor = '';

  constructor() {
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();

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
    if (!this.state.visible) return;
    this.state.visible = false;
    this.map?.triggerRepaint();
  }

  public render(
    _gl: WebGLRenderingContext | WebGL2RenderingContext,
    options: CustomRenderMethodInput
  ): void {
    if (!this.renderer || !this.map || !this.state.visible) return;

    const { type, position, bearing, legProgress, leg } = this.state;

    // Show only the active 3D vehicle model
    this.airplane.root.visible = type === 'flight';
    this.car.root.visible = type === 'car';
    this.bike.root.visible = type === 'bike';
    this.train.root.visible = type === 'train';

    const zoom = this.map.getZoom();
    // Keep 3D vehicles visually consistent in screen pixels across all zoom levels
    const pxPerUnit =
      type === 'flight' ? 11.5 : type === 'train' ? 9.6 : type === 'bike' ? 11.5 : 10.8;
    const mercatorScale = pxPerUnit / (512 * Math.pow(2, zoom));

    const anchorMerc = maplibregl.MercatorCoordinate.fromLngLat(position, 0);
    const bearingRad = bearing * DEG_TO_RAD;

    if (type === 'flight') {
      // Smooth takeoff climb, high cruise altitude, and landing descent
      const altitudeArc = Math.sin(Math.PI * Math.max(0, Math.min(1, legProgress)));
      const cruiseHeightUnits = 3.8;
      const altitudeUnits = 0.55 + altitudeArc * cruiseHeightUnits;

      this.airplane.root.position.set(0, 0, 0);
      this.airplane.root.rotation.set(0, -bearingRad, 0);

      // Subtle nose-up during climb and nose-down during descent
      const climbSlope = Math.cos(Math.PI * legProgress);
      this.airplane.body.position.set(0, altitudeUnits, 0);
      this.airplane.body.rotation.set(climbSlope * 0.16, 0, 0);

      // Soft ground shadow directly below airplane widens slightly with height
      const shadowScale = 0.92 + altitudeArc * 0.35;
      this.airplane.shadow.scale.set(shadowScale, 1, shadowScale);
      const shadowMat = this.airplane.shadow.material as THREE.MeshBasicMaterial;
      shadowMat.opacity = 0.68 - altitudeArc * 0.25;
    } else if (type === 'car') {
      this.car.root.position.set(0, 0, 0);
      this.car.root.rotation.set(0, -bearingRad, 0);
    } else if (type === 'bike') {
      this.bike.root.position.set(0, 0, 0);
      this.bike.root.rotation.set(0, -bearingRad, 0);
    } else if (type === 'train') {
      this.positionMultiBogieTrain(anchorMerc, mercatorScale, bearing, legProgress, leg);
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
      // Fallback straight-line formation if no leg geometry is available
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
