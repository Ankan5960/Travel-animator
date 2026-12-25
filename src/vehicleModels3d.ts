import * as THREE from 'three';

export interface AirplaneModel3D {
  root: THREE.Group;
  body: THREE.Group;
  shadow: THREE.Mesh;
  setAccentColor: (color: string) => void;
}

export interface SimpleVehicleModel3D {
  root: THREE.Group;
  setAccentColor: (color: string) => void;
}

export interface MultiBogieTrain3D {
  root: THREE.Group;
  /** Index 0 is the locomotive, indices 1..N are articulated passenger bogies */
  cars: THREE.Group[];
  /** Center-to-center spacing along track in model units between consecutive cars */
  carSpacingUnits: number;
  setAccentColor: (color: string) => void;
}

let cachedShadowTexture: THREE.CanvasTexture | null = null;

function getSoftShadowTexture(): THREE.CanvasTexture {
  if (cachedShadowTexture) return cachedShadowTexture;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.06,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(2, 6, 23, 0.56)');
    grad.addColorStop(0.5, 'rgba(2, 6, 23, 0.28)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  cachedShadowTexture = texture;
  return texture;
}

function createShadowPlane(width: number, length: number, opacity = 0.85): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, length);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: getSoftShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.03;
  return mesh;
}

function createExtrudedWing(
  points: Array<[number, number]>,
  thickness: number,
  material: THREE.Material
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.22,
    bevelSize: thickness * 0.22,
    bevelSegments: 2,
  });
  // Rotate shape (XY plane) into XZ horizontal plane with Y as thickness
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  return new THREE.Mesh(geo, material);
}

/**
 * 3D Commercial Jetliner facing -Z (North), +Y up.
 * Separates elevated fuselage/wings (`body`) from its ground contact `shadow`.
 */
export function createAirplaneModel3D(): AirplaneModel3D {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const shadow = createShadowPlane(7.8, 7.8, 0.72);
  root.add(shadow);

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    roughness: 0.3,
    metalness: 0.28,
  });
  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.26,
    metalness: 0.16,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.32,
    metalness: 0.55,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.18,
    metalness: 0.45,
  });
  const bellyMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.38,
    metalness: 0.2,
  });

  // Main fuselage cylinder along Z axis
  const fuselageGeo = new THREE.CylinderGeometry(0.46, 0.44, 4.1, 20);
  fuselageGeo.rotateX(Math.PI / 2);
  const fuselage = new THREE.Mesh(fuselageGeo, whiteMat);
  fuselage.position.set(0, 0.5, 0);
  body.add(fuselage);

  // Nose cone (front at -Z)
  const noseGeo = new THREE.SphereGeometry(0.46, 20, 14);
  noseGeo.scale(1, 0.95, 2.2);
  const nose = new THREE.Mesh(noseGeo, whiteMat);
  nose.position.set(0, 0.47, -2.02);
  body.add(nose);

  // Cockpit wrap-around glass
  const cockpitGeo = new THREE.BoxGeometry(0.62, 0.22, 0.52);
  const cockpit = new THREE.Mesh(cockpitGeo, darkMat);
  cockpit.position.set(0, 0.72, -2.18);
  cockpit.rotation.x = 0.22;
  body.add(cockpit);

  // Tapered tail cone (back at +Z)
  const tailConeGeo = new THREE.ConeGeometry(0.44, 1.85, 20);
  tailConeGeo.rotateX(Math.PI / 2);
  const tailCone = new THREE.Mesh(tailConeGeo, whiteMat);
  tailCone.position.set(0, 0.53, 2.92);
  body.add(tailCone);

  // Belly stripe in accent color
  const stripeGeo = new THREE.BoxGeometry(0.95, 0.12, 3.8);
  const stripe = new THREE.Mesh(stripeGeo, accentMat);
  stripe.position.set(0, 0.46, 0.05);
  body.add(stripe);

  // Swept main wings (right & left)
  const rightWing = createExtrudedWing(
    [
      [0.32, -0.75],
      [3.35, 0.82],
      [3.35, 1.28],
      [0.32, 0.55],
    ],
    0.1,
    bellyMat
  );
  rightWing.position.set(0, 0.42, 0);
  body.add(rightWing);

  const leftWing = createExtrudedWing(
    [
      [-0.32, -0.75],
      [-0.32, 0.55],
      [-3.35, 1.28],
      [-3.35, 0.82],
    ],
    0.1,
    bellyMat
  );
  leftWing.position.set(0, 0.42, 0);
  body.add(leftWing);

  // Upturned winglets in accent color
  const wingletGeo = new THREE.BoxGeometry(0.08, 0.52, 0.44);
  const rightWinglet = new THREE.Mesh(wingletGeo, accentMat);
  rightWinglet.position.set(3.38, 0.66, 1.06);
  rightWinglet.rotation.z = -0.25;
  body.add(rightWinglet);

  const leftWinglet = new THREE.Mesh(wingletGeo, accentMat);
  leftWinglet.position.set(-3.38, 0.66, 1.06);
  leftWinglet.rotation.z = 0.25;
  body.add(leftWinglet);

  // Twin underwing jet engines
  for (const side of [-1, 1]) {
    const engineGroup = new THREE.Group();
    const nacelleGeo = new THREE.CylinderGeometry(0.22, 0.19, 0.92, 16);
    nacelleGeo.rotateX(Math.PI / 2);
    const nacelle = new THREE.Mesh(nacelleGeo, metalMat);
    engineGroup.add(nacelle);

    const intakeGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.08, 16);
    intakeGeo.rotateX(Math.PI / 2);
    const intake = new THREE.Mesh(intakeGeo, darkMat);
    intake.position.z = -0.45;
    engineGroup.add(intake);

    engineGroup.position.set(side * 1.38, 0.22, -0.05);
    body.add(engineGroup);
  }

  // Horizontal rear stabilizers
  const rightStab = createExtrudedWing(
    [
      [0.12, 2.35],
      [1.32, 3.05],
      [1.32, 3.35],
      [0.12, 3.12],
    ],
    0.07,
    bellyMat
  );
  rightStab.position.set(0, 0.56, 0);
  body.add(rightStab);

  const leftStab = createExtrudedWing(
    [
      [-0.12, 2.35],
      [-0.12, 3.12],
      [-1.32, 3.35],
      [-1.32, 3.05],
    ],
    0.07,
    bellyMat
  );
  leftStab.position.set(0, 0.56, 0);
  body.add(leftStab);

  // Tall swept vertical tailfin in accent color
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(1.25, 0);
  finShape.lineTo(1.58, 1.38);
  finShape.lineTo(1.02, 1.38);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  // Place in YZ plane: local X -> +Z (back), local Y -> +Y (up)
  finGeo.rotateY(-Math.PI / 2);
  finGeo.translate(0.05, 0.72, 1.98);
  const tailFin = new THREE.Mesh(finGeo, accentMat);
  body.add(tailFin);

  return {
    root,
    body,
    shadow,
    setAccentColor: (color: string) => {
      accentMat.color.set(color);
    },
  };
}

/**
 * 3D Modern SUV / Touring Car facing -Z (North), +Y up.
 */
export function createCarModel3D(): SimpleVehicleModel3D {
  const root = new THREE.Group();
  root.add(createShadowPlane(3.2, 5.4, 0.82));

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    roughness: 0.24,
    metalness: 0.34,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.12,
    metalness: 0.65,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.6,
    metalness: 0.2,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0b0f19,
    roughness: 0.85,
    metalness: 0.08,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.25,
    metalness: 0.8,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 0.8,
    roughness: 0.2,
  });

  // Lower chassis / skirt
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.26, 4.18), trimMat);
  chassis.position.set(0, 0.42, 0);
  root.add(chassis);

  // Sculpted main painted body
  const mainBody = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.56, 4.24), accentMat);
  mainBody.position.set(0, 0.78, 0);
  root.add(mainBody);

  // Slightly sloped hood cap
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.14, 1.32), accentMat);
  hood.position.set(0, 1.07, -1.35);
  hood.rotation.x = 0.08;
  root.add(hood);

  // Upper glass greenhouse cabin
  const cabinGlass = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.58, 2.02), glassMat);
  cabinGlass.position.set(0, 1.3, 0.18);
  root.add(cabinGlass);

  // Sloped front windshield wedge
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.56, 0.52), glassMat);
  windshield.position.set(0, 1.24, -0.84);
  windshield.rotation.x = 0.45;
  root.add(windshield);

  // Painted roof top
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 1.85), accentMat);
  roof.position.set(0, 1.61, 0.22);
  root.add(roof);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.24, 0.14, 0.18);
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(mirrorGeo, accentMat);
    mirror.position.set(side * 1.12, 1.12, -0.58);
    root.add(mirror);
  }

  // Headlights (-Z front) & taillights (+Z rear)
  const lightGeo = new THREE.BoxGeometry(0.46, 0.18, 0.1);
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(lightGeo, headlightMat);
    hl.position.set(side * 0.66, 0.82, -2.12);
    root.add(hl);

    const tl = new THREE.Mesh(lightGeo, taillightMat);
    tl.position.set(side * 0.68, 0.84, 2.12);
    root.add(tl);
  }

  // Front grille
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.24, 0.08), trimMat);
  grille.position.set(0, 0.66, -2.12);
  root.add(grille);

  // 4 Wheels with metallic rims
  const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 18);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.36, 14);
  rimGeo.rotateZ(Math.PI / 2);

  const wheelCoords: Array<[number, number]> = [
    [-0.98, -1.26],
    [0.98, -1.26],
    [-0.98, 1.26],
    [0.98, 1.26],
  ];
  for (const [wx, wz] of wheelCoords) {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(wx, 0.42, wz);
    root.add(tire);

    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, 0.42, wz);
    root.add(rim);
  }

  return {
    root,
    setAccentColor: (color: string) => {
      accentMat.color.set(color);
    },
  };
}

/**
 * 3D Adventure / Sport Motorcycle with stylized rider facing -Z (North), +Y up.
 */
export function createBikeModel3D(): SimpleVehicleModel3D {
  const root = new THREE.Group();
  root.add(createShadowPlane(2.4, 4.4, 0.8));

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    roughness: 0.25,
    metalness: 0.32,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.65,
    metalness: 0.2,
  });
  const jacketMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.55,
    metalness: 0.15,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.78,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x090d16,
    roughness: 0.88,
    metalness: 0.08,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.2,
    metalness: 0.25,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 0.9,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 0.85,
  });

  // Front & rear tires (chunky for crisp visibility from aerial 3D view)
  const wheelGeo = new THREE.CylinderGeometry(0.54, 0.54, 0.34, 20);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.36, 16);
  rimGeo.rotateZ(Math.PI / 2);

  for (const wz of [-1.22, 1.18]) {
    const tire = new THREE.Mesh(wheelGeo, tireMat);
    tire.position.set(0, 0.54, wz);
    root.add(tire);

    const rim = new THREE.Mesh(rimGeo, metalMat);
    rim.position.set(0, 0.54, wz);
    root.add(rim);
  }

  // Engine block & frame
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 1.3), darkMat);
  engine.position.set(0, 0.72, 0.02);
  root.add(engine);

  // Twin side metallic exhaust pipes
  const exhaustGeo = new THREE.CylinderGeometry(0.09, 0.11, 1.35, 12);
  exhaustGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const pipe = new THREE.Mesh(exhaustGeo, metalMat);
    pipe.position.set(side * 0.38, 0.54, 0.78);
    pipe.rotation.x = -0.14;
    root.add(pipe);
  }

  // Sculpted fuel tank & front fairing in vibrant accent color
  const tank = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.95), accentMat);
  tank.position.set(0, 1.18, -0.35);
  tank.rotation.x = 0.14;
  root.add(tank);

  const fairing = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.56, 0.64), accentMat);
  fairing.position.set(0, 1.14, -1.04);
  fairing.rotation.x = -0.3;
  root.add(fairing);

  // Front forks
  const forkGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.12, 10);
  for (const side of [-1, 1]) {
    const fork = new THREE.Mesh(forkGeo, metalMat);
    fork.position.set(side * 0.24, 0.96, -1.05);
    fork.rotation.x = 0.34;
    root.add(fork);
  }

  // Wide handlebars
  const handlebarGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.28, 10);
  handlebarGeo.rotateZ(Math.PI / 2);
  const handlebar = new THREE.Mesh(handlebarGeo, darkMat);
  handlebar.position.set(0, 1.44, -0.82);
  root.add(handlebar);

  // Headlight & tail cowling
  const headlight = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 12), headlightMat);
  headlight.position.set(0, 1.24, -1.36);
  root.add(headlight);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 1.02), darkMat);
  seat.position.set(0, 1.08, 0.55);
  root.add(seat);

  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.24, 0.62), accentMat);
  tail.position.set(0, 1.18, 1.24);
  tail.rotation.x = -0.22;
  root.add(tail);

  const taillight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.08), taillightMat);
  taillight.position.set(0, 1.18, 1.56);
  root.add(taillight);

  // Stylized 3D Rider (leaning sportily forward)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.82, 0.46), jacketMat);
  torso.position.set(0, 1.62, 0.18);
  torso.rotation.x = -0.36;
  root.add(torso);

  // Rider accent shoulder strip
  const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.2, 0.48), accentMat);
  shoulder.position.set(0, 1.82, 0.08);
  shoulder.rotation.x = -0.36;
  root.add(shoulder);

  // Rider arms reaching to handlebars
  const armGeo = new THREE.CylinderGeometry(0.09, 0.08, 0.82, 10);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, jacketMat);
    arm.position.set(side * 0.42, 1.56, -0.34);
    arm.rotation.x = 1.22;
    arm.rotation.z = side * 0.22;
    root.add(arm);
  }

  // Helmet + dark visor
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 14), helmetMat);
  helmet.position.set(0, 2.22, -0.06);
  root.add(helmet);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.26), darkMat);
  visor.position.set(0, 2.2, -0.28);
  root.add(visor);

  return {
    root,
    setAccentColor: (color: string) => {
      accentMat.color.set(color);
    },
  };
}

/**
 * 3D Multi-Bogie Articulated Express Train (1 Locomotive + 4 Passenger Bogies).
 * Each car is its own THREE.Group facing -Z (North) so the layer can place & orient
 * every individual bogie along curved railway tracks.
 */
export function createMultiBogieTrain3D(bogieCount = 4): MultiBogieTrain3D {
  const root = new THREE.Group();
  const cars: THREE.Group[] = [];

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.28,
    metalness: 0.26,
  });
  const bodyWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.3,
    metalness: 0.18,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.35,
    metalness: 0.5,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.35,
    metalness: 0.4,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    emissive: 0xfef3c7,
    emissiveIntensity: 0.32,
    roughness: 0.15,
    metalness: 0.5,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.7,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfef08a,
    emissiveIntensity: 1.0,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 0.9,
  });

  const addUndercarriage = (group: THREE.Group, length: number): void => {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.22, length * 0.94), darkMat);
    base.position.set(0, 0.28, 0);
    group.add(base);

    const wheelGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.92, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const bogieZOffsets = [-length * 0.34, -length * 0.2, length * 0.2, length * 0.34];
    for (const wz of bogieZOffsets) {
      const axle = new THREE.Mesh(wheelGeo, wheelMat);
      axle.position.set(0, 0.19, wz);
      group.add(axle);
    }
  };

  // --- Car 0: Sleek Aerodynamic Express Locomotive ---
  const loco = new THREE.Group();
  const locoLength = 4.1;
  loco.add(createShadowPlane(1.55, 5.0, 0.8));
  addUndercarriage(loco, locoLength);

  // Lower accent hull (slim realistic train width)
  const locoLower = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.56, 3.55), accentMat);
  locoLower.position.set(0, 0.67, 0.18);
  loco.add(locoLower);

  // Upper cab body
  const locoUpper = new THREE.Mesh(new THREE.BoxGeometry(0.91, 0.44, 3.45), bodyWhiteMat);
  locoUpper.position.set(0, 1.14, 0.2);
  loco.add(locoUpper);

  // Sloped aerodynamic nose at -Z
  const noseLower = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.78), accentMat);
  noseLower.position.set(0, 0.61, -1.8);
  noseLower.rotation.x = 0.22;
  loco.add(noseLower);

  const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.42, 0.7), darkMat);
  cabGlass.position.set(0, 1.05, -1.62);
  cabGlass.rotation.x = 0.42;
  loco.add(cabGlass);

  // Roof shroud + pantograph detail
  const locoRoof = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.12, 3.3), roofMat);
  locoRoof.position.set(0, 1.4, 0.22);
  loco.add(locoRoof);

  const pantoBase = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.58), darkMat);
  pantoBase.position.set(0, 1.5, 0.9);
  loco.add(pantoBase);

  const pantoArm = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.1), roofMat);
  pantoArm.position.set(0, 1.66, 0.9);
  loco.add(pantoArm);

  // Glowing twin front headlights
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.08), headlightMat);
    hl.position.set(side * 0.26, 0.66, -2.19);
    loco.add(hl);
  }

  // Side accent racing stripe
  const sideStripe = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.13, 3.4), accentMat);
  sideStripe.position.set(0, 1.09, 0.2);
  loco.add(sideStripe);

  // Rear vestibule coupler
  const locoRearBellows = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.88, 0.32), darkMat);
  locoRearBellows.position.set(0, 0.85, 2.06);
  loco.add(locoRearBellows);

  root.add(loco);
  cars.push(loco);

  // --- Cars 1..N: Slim Articulated Passenger Bogies ---
  const bogieLength = 3.7;
  for (let i = 0; i < bogieCount; i++) {
    const bogie = new THREE.Group();
    bogie.add(createShadowPlane(1.5, 4.5, 0.76));
    addUndercarriage(bogie, bogieLength);

    // Lower painted livery hull
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.48, bogieLength), accentMat);
    lower.position.set(0, 0.63, 0);
    bogie.add(lower);

    // Upper cream/white window band
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.44, bogieLength), bodyWhiteMat);
    upper.position.set(0, 1.08, 0);
    bogie.add(upper);

    // Top accent trim band
    const topBand = new THREE.Mesh(new THREE.BoxGeometry(0.91, 0.1, bogieLength), accentMat);
    topBand.position.set(0, 1.32, 0);
    bogie.add(topBand);

    // Silver roof + twin AC pods
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.1, bogieLength * 0.96), roofMat);
    roof.position.set(0, 1.39, 0);
    bogie.add(roof);

    for (const acZ of [-1.05, 1.05]) {
      const acPod = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.1, 0.68), roofMat);
      acPod.position.set(0, 1.47, acZ);
      bogie.add(acPod);
    }

    // Illuminated passenger windows along both sides
    const winGeo = new THREE.BoxGeometry(0.94, 0.22, 0.42);
    for (let w = 0; w < 5; w++) {
      const wz = -1.32 + w * 0.66;
      const win = new THREE.Mesh(winGeo, windowMat);
      win.position.set(0, 1.08, wz);
      bogie.add(win);
    }

    // Front vestibule connector bellows
    const frontBellows = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.84, 0.32), darkMat);
    frontBellows.position.set(0, 0.84, -bogieLength / 2 - 0.14);
    bogie.add(frontBellows);

    // Rear bellows (or red tail markers on the last bogie)
    if (i < bogieCount - 1) {
      const rearBellows = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.84, 0.32), darkMat);
      rearBellows.position.set(0, 0.84, bogieLength / 2 + 0.14);
      bogie.add(rearBellows);
    } else {
      for (const side of [-1, 1]) {
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.08), taillightMat);
        tl.position.set(side * 0.28, 0.74, bogieLength / 2 + 0.03);
        bogie.add(tl);
      }
    }

    root.add(bogie);
    cars.push(bogie);
  }

  return {
    root,
    cars,
    carSpacingUnits: 4.1,
    setAccentColor: (color: string) => {
      accentMat.color.set(color);
    },
  };
}
