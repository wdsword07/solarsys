import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BODIES,
  BODY_MAP,
  KM_PER_UNIT,
  AU_KM,
  AU_UNITS,
  EARTH_RADIUS_KM,
  SPEED_OF_LIGHT_KM_S,
  J2000_MS,
} from './solar-data.js';
import { computeOrbitPosition, sampleOrbitEllipse } from './kepler.js';
import { loadPlanetTextures } from './textures.js';
import { createSunMaterial, createOuterAtmosphereMaterial, createInnerAtmosphereMaterial, createEarthMaterial } from './shaders.js';

const DEG2RAD = Math.PI / 180;

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------
const state = {
  scaleMode: 'true', // 'true' | 'boost' | 'lineup'
  planetBoost: 35,   // used in 'boost' mode (all planets strictly proportional)
  sunBoost: 10,      // used in 'boost' mode (Sun proportional multiplier)
  paused: false,
  timeSpeedDaysPerSec: 1 / 24, // default 1 hour/sec for smooth close-up planetary rotation
  simDaysSinceJ2000: (Date.now() - J2000_MS) / 86400000,
  focusedId: 'earth',
  trackingId: 'earth',
  showOrbits: true,
  showLabels: true,
  showBelt: true,
  showAtmosphere: true,
};

// Camera tween & double-precision floating origin state
const originWorld = { x: 0, y: 0, z: 0 };
const focusWorld = { x: 0, y: 0, z: 0 };
let tween = null; // { startTime, duration, startCamOffset, endCamOffset, startFocus, endFocus }

// ---------------------------------------------------------------------------
// Renderer, Scene, Camera, Controls
// ---------------------------------------------------------------------------
const container = document.getElementById('canvas-container');
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  logarithmicDepthBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02040a);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 2e7);
camera.position.set(1.8, 0.85, 2.4);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.rotateSpeed = 0.72;
controls.zoomSpeed = 1.15;
controls.panSpeed = 0.85;
controls.minDistance = 0.2;
controls.maxDistance = 2.2e6;

// Cancel camera tween if user manually interacts
controls.addEventListener('start', () => {
  tween = null;
});

// ---------------------------------------------------------------------------
// Lighting
// ---------------------------------------------------------------------------
const ambientLight = new THREE.AmbientLight(0x28334a, 0.32);
scene.add(ambientLight);

// decay = 0 so illumination direction & terminators remain crisp out to 30+ AU
const sunLight = new THREE.PointLight(0xfff7ea, 3.0, 0, 0);
scene.add(sunLight);

// ---------------------------------------------------------------------------
// Real-World Deep-Sky Starfield & Milky Way (NASA SVS Tycho Catalog Skymap v2.0)
// ---------------------------------------------------------------------------
const textures = loadPlanetTextures();

function createDeepSkyBackground(skymapTex) {
  const geo = new THREE.SphereGeometry(8.0e6, 72, 48);
  const mat = new THREE.MeshBasicMaterial({
    map: skymapTex,
    color: 0x94a2c0, // deep cosmos contrast with crisp Milky Way & Tycho-2 stars
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(-1, 1, 1); // preserve true celestial parity when viewed from inside
  mesh.rotation.x = 23.4393 * DEG2RAD; // align J2000 equatorial map to ecliptic plane
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

const skyDome = createDeepSkyBackground(textures.skymap);
scene.add(skyDome);

// ---------------------------------------------------------------------------
// Helper: Radial Ring Geometry UVs
// ---------------------------------------------------------------------------
function createRadialRingGeometry(innerRadius, outerRadius, segments = 160) {
  const geo = new THREE.RingGeometry(innerRadius, outerRadius, segments, 1);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v3 = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v3.fromBufferAttribute(pos, i);
    const r = v3.length();
    const u = (r - innerRadius) / (outerRadius - innerRadius);
    const angle = (Math.atan2(v3.y, v3.x) + Math.PI) / (2 * Math.PI);
    uv.setXY(i, u, angle);
  }
  geo.rotateX(-Math.PI / 2); // lie in equatorial XZ plane
  return geo;
}

// ---------------------------------------------------------------------------
// Build Celestial Bodies & Orbits
// ---------------------------------------------------------------------------
const sunOrbitGroup = new THREE.Group();
const planetMoonOrbitGroups = {}; // parentId -> THREE.Group
scene.add(sunOrbitGroup);

function getMoonOrbitGroup(parentId) {
  if (!planetMoonOrbitGroups[parentId]) {
    const grp = new THREE.Group();
    scene.add(grp);
    planetMoonOrbitGroups[parentId] = grp;
  }
  return planetMoonOrbitGroups[parentId];
}

const bodyObjects = {}; // id -> { data, root, tiltGroup, spinMesh, cloudMesh, atmoGroup, outerAtmoMat, innerAtmoMat, ringMesh, sunMat, glowSprite, worldPos }
const orbitLines = {};  // id -> THREE.Line
const labelElements = {}; // id -> HTMLElement

const sphereGeoHigh = new THREE.SphereGeometry(1, 96, 64);
const sphereGeoClouds = new THREE.SphereGeometry(1.012, 96, 64);
const sphereGeoInnerAtmo = new THREE.SphereGeometry(1.004, 96, 64);

const ATMO_PROFILES = {
  venus: {
    colorHex: 0xffd78a,
    twilightHex: 0xff8c3b,
    outerRadius: 1.082,
    outerIntensity: 1.26,
    outerPower: 1.95,
    innerIntensity: 1.02,
    innerPower: 2.2,
    discHaze: 0.25,
    twilightMix: 0.56,
  },
  earth: {
    colorHex: 0x4ea8ff,
    twilightHex: 0xff8a47,
    outerRadius: 1.048,
    outerIntensity: 0.96,
    outerPower: 2.5,
    innerIntensity: 0.65,
    innerPower: 2.9,
    discHaze: 0.06,
    twilightMix: 0.48,
  },
  mars: {
    colorHex: 0xe38f62,
    twilightHex: 0xffae73,
    outerRadius: 1.038,
    outerIntensity: 0.46,
    outerPower: 2.8,
    innerIntensity: 0.34,
    innerPower: 3.2,
    discHaze: 0.04,
    twilightMix: 0.38,
  },
  jupiter: {
    colorHex: 0xe8c59b,
    twilightHex: 0xf2a766,
    outerRadius: 1.034,
    outerIntensity: 0.42,
    outerPower: 2.8,
    innerIntensity: 0.28,
    innerPower: 3.4,
    discHaze: 0.03,
    twilightMix: 0.25,
  },
  saturn: {
    colorHex: 0xedd7a6,
    twilightHex: 0xf0b56d,
    outerRadius: 1.036,
    outerIntensity: 0.42,
    outerPower: 2.8,
    innerIntensity: 0.28,
    innerPower: 3.4,
    discHaze: 0.03,
    twilightMix: 0.25,
  },
  uranus: {
    colorHex: 0x7be6f0,
    twilightHex: 0x9ef7ff,
    outerRadius: 1.044,
    outerIntensity: 0.62,
    outerPower: 2.6,
    innerIntensity: 0.42,
    innerPower: 3.0,
    discHaze: 0.05,
    twilightMix: 0.18,
  },
  neptune: {
    colorHex: 0x4988ff,
    twilightHex: 0x7cb8ff,
    outerRadius: 1.046,
    outerIntensity: 0.72,
    outerPower: 2.5,
    innerIntensity: 0.50,
    innerPower: 2.9,
    discHaze: 0.06,
    twilightMix: 0.22,
  },
  titan: {
    colorHex: 0xf2a84b,
    twilightHex: 0xff6b2b,
    outerRadius: 1.072,
    outerIntensity: 1.05,
    outerPower: 2.1,
    innerIntensity: 0.78,
    innerPower: 2.4,
    discHaze: 0.18,
    twilightMix: 0.52,
  },
};

const hudLabelsContainer = document.getElementById('hud-labels');

for (const body of BODIES) {
  const root = new THREE.Group();
  const tiltGroup = new THREE.Group();
  // Axial tilt around Z axis (tilts +Y North Pole)
  tiltGroup.rotation.z = body.axialTiltDeg * DEG2RAD;
  root.add(tiltGroup);

  let spinMesh;
  let cloudMesh = null;
  let atmoGroup = null;
  let outerAtmoMat = null;
  let innerAtmoMat = null;
  let ringMesh = null;
  let sunMat = null;
  let glowSprite = null;

  if (body.id === 'sun') {
    sunMat = createSunMaterial();
    spinMesh = new THREE.Mesh(sphereGeoHigh, sunMat);
    tiltGroup.add(spinMesh);

    const spriteMat = new THREE.SpriteMaterial({
      map: textures.sunGlow,
      color: 0xffd79a,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.92,
    });
    glowSprite = new THREE.Sprite(spriteMat);
    root.add(glowSprite);
  } else if (body.id === 'earth') {
    const earthMat = createEarthMaterial({
      map: textures.earth.map,
      normalMap: textures.earth.normalMap,
      specularMap: textures.earth.specularMap,
      lightsMap: textures.earth.lightsMap,
    });
    spinMesh = new THREE.Mesh(sphereGeoHigh, earthMat);
    tiltGroup.add(spinMesh);

    const cloudMat = new THREE.MeshPhongMaterial({
      map: textures.earth.cloudsMap,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    cloudMesh = new THREE.Mesh(sphereGeoClouds, cloudMat);
    tiltGroup.add(cloudMesh);
  } else {
    const texPack = textures[body.id] || {};
    const mat = new THREE.MeshStandardMaterial({
      map: texPack.map || null,
      color: texPack.map ? 0xffffff : body.color,
      roughness: body.id === 'jupiter' || body.id === 'saturn' || body.id === 'uranus' || body.id === 'neptune' ? 0.72 : 0.88,
      metalness: 0.02,
    });
    spinMesh = new THREE.Mesh(sphereGeoHigh, mat);
    tiltGroup.add(spinMesh);

    if (body.id === 'venus' && texPack.cloudsMap) {
      const venusCloudMat = new THREE.MeshPhongMaterial({
        map: texPack.cloudsMap,
        transparent: true,
        opacity: 0.90,
        depthWrite: false,
        shininess: 4,
      });
      cloudMesh = new THREE.Mesh(sphereGeoClouds, venusCloudMat);

      if (texPack.hazeMap) {
        const venusHazeMat = new THREE.MeshPhongMaterial({
          map: texPack.hazeMap,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
          shininess: 6,
        });
        const upperHazeMesh = new THREE.Mesh(sphereGeoClouds, venusHazeMat);
        upperHazeMesh.scale.setScalar(1.008);
        cloudMesh.add(upperHazeMesh);
      }

      tiltGroup.add(cloudMesh);
    }

    if (body.rings) {
      const innerNorm = body.rings.innerKm / body.radiusKm;
      const outerNorm = body.rings.outerKm / body.radiusKm;
      const ringGeo = createRadialRingGeometry(innerNorm, outerNorm, 180);
      const ringMat = new THREE.MeshBasicMaterial({
        map: texPack.ringMap,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        opacity: body.rings.faint ? 0.6 : 0.94,
      });
      ringMesh = new THREE.Mesh(ringGeo, ringMat);
      tiltGroup.add(ringMesh);
    }
  }

  // Two-layer atmospheric scattering (outer halo + inner Fresnel & terminator twilight)
  const atmoProf = ATMO_PROFILES[body.id];
  if (atmoProf) {
    atmoGroup = new THREE.Group();
    outerAtmoMat = createOuterAtmosphereMaterial({
      ...atmoProf,
      oblateness: body.oblateness,
    });
    const outerGeo = new THREE.SphereGeometry(atmoProf.outerRadius, 96, 64);
    const outerMesh = new THREE.Mesh(outerGeo, outerAtmoMat);
    atmoGroup.add(outerMesh);

    innerAtmoMat = createInnerAtmosphereMaterial({
      colorHex: atmoProf.colorHex,
      twilightHex: atmoProf.twilightHex,
      intensity: atmoProf.innerIntensity,
      power: atmoProf.innerPower,
      discHaze: atmoProf.discHaze,
      twilightMix: atmoProf.twilightMix,
      oblateness: body.oblateness,
    });
    const innerMesh = new THREE.Mesh(sphereGeoInnerAtmo, innerAtmoMat);
    atmoGroup.add(innerMesh);

    if (body.oblateness > 0.001) {
      atmoGroup.scale.set(1, 1 - body.oblateness, 1);
    }
    tiltGroup.add(atmoGroup);
  }

  // Oblateness (equatorial radius = 1, polar Y = 1 - oblateness)
  if (body.oblateness > 0.001) {
    spinMesh.scale.set(1, 1 - body.oblateness, 1);
  }

  scene.add(root);

  bodyObjects[body.id] = {
    data: body,
    root,
    tiltGroup,
    spinMesh,
    cloudMesh,
    atmoGroup,
    outerAtmoMat,
    innerAtmoMat,
    ringMesh,
    sunMat,
    glowSprite,
    worldPos: { x: 0, y: 0, z: 0 },
    visualRadius: body.radiusKm / KM_PER_UNIT,
  };

  // Create orbit line
  if (body.orbit) {
    const isMoon = body.parent && body.parent !== 'sun';
    const pts = sampleOrbitEllipse(body.orbit, isMoon ? 160 : 320);
    const positions = new Float32Array(pts.length * 3);
    for (let i = 0; i < pts.length; i++) {
      positions[i * 3] = pts[i].x;
      positions[i * 3 + 1] = pts[i].y;
      positions[i * 3 + 2] = pts[i].z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: body.color,
      transparent: true,
      opacity: isMoon ? 0.36 : 0.34,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    if (isMoon) {
      if (body.orbit.frame === 'equatorial') {
        const parentBody = BODY_MAP[body.parent];
        if (parentBody) {
          line.rotation.z = parentBody.axialTiltDeg * DEG2RAD;
        }
      }
      getMoonOrbitGroup(body.parent).add(line);
    } else {
      sunOrbitGroup.add(line);
    }
    orbitLines[body.id] = line;
  }

  // Create 2D HUD Marker Label
  const el = document.createElement('button');
  el.className = 'planet-marker';
  el.type = 'button';
  el.innerHTML = `<span class="marker-dot" style="background:${body.color};box-shadow:0 0 8px ${body.color}"></span><span class="marker-name">${body.symbol} ${body.name}</span>`;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    selectBody(body.id, true);
  });
  hudLabelsContainer.appendChild(el);
  labelElements[body.id] = el;
}

// ---------------------------------------------------------------------------
// Main Asteroid Belt (2.2 AU - 3.2 AU, proportional placement)
// ---------------------------------------------------------------------------
const ASTEROID_COUNT = 2400;
const asteroidData = [];
const asteroidDummy = new THREE.Object3D();
let asteroidBeltMesh = null;

function createAsteroidBelt() {
  const geo = new THREE.DodecahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x8f877d,
    roughness: 0.95,
    metalness: 0.08,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, ASTEROID_COUNT);
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < ASTEROID_COUNT; i++) {
    const aAU = 2.15 + Math.random() * 1.15; // 2.15 - 3.30 AU
    const rUnits = aAU * AU_UNITS;
    const angle0 = Math.random() * Math.PI * 2;
    const yOffset = (Math.random() - 0.5) * 0.28 * AU_UNITS * (0.4 + Math.random() * 0.6);
    const periodDays = Math.pow(aAU, 1.5) * 365.256; // Kepler's 3rd Law!
    const size = 18 + Math.random() * 55; // visual rock size for belt visibility
    const rot = new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6);

    asteroidData.push({ rUnits, angle0, yOffset, periodDays, size, rot });

    dummy.position.set(Math.cos(angle0) * rUnits, yOffset, -Math.sin(angle0) * rUnits);
    dummy.rotation.copy(rot);
    dummy.scale.setScalar(size);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  sunOrbitGroup.add(mesh);
  return mesh;
}

asteroidBeltMesh = createAsteroidBelt();

// ---------------------------------------------------------------------------
// Scale & Position Calculation
// ---------------------------------------------------------------------------
function getVisualRadius(body) {
  const trueR = body.radiusKm / KM_PER_UNIT;
  if (state.scaleMode === 'true' || state.scaleMode === 'lineup') {
    return trueR;
  }
  if (body.id === 'sun') {
    return trueR * state.sunBoost;
  }
  return trueR * state.planetBoost;
}

function updateBodyPhysicsAndPositions(days) {
  const isLineup = state.scaleMode === 'lineup';

  if (isLineup) {
    // True 1:1 relative diameter lineup along X axis!
    let cursorX = 0;
    const order = [
      'sun', 'mercury', 'venus', 'earth', 'moon', 'mars',
      'jupiter', 'io', 'europa', 'ganymede', 'callisto',
      'saturn', 'enceladus', 'titan',
      'uranus', 'titania',
      'neptune', 'triton',
    ];
    for (let idx = 0; idx < order.length; idx++) {
      const id = order[idx];
      const obj = bodyObjects[id];
      const r = obj.data.radiusKm / KM_PER_UNIT;
      const outerR = obj.data.rings ? (obj.data.rings.outerKm / KM_PER_UNIT) : r;

      if (idx === 0) {
        obj.worldPos = { x: 0, y: 0, z: 0 };
        cursorX = outerR;
      } else {
        const gap = Math.max(2.2, outerR * 0.45);
        const cx = cursorX + gap + outerR;
        obj.worldPos = { x: cx, y: 0, z: 0 };
        cursorX = cx + outerR;
      }
      obj.visualRadius = r;
      obj.root.scale.setScalar(r);
    }
  } else {
    // Sun at origin of heliocentric frame
    const sunObj = bodyObjects.sun;
    sunObj.worldPos = { x: 0, y: 0, z: 0 };
    sunObj.visualRadius = getVisualRadius(sunObj.data);
    sunObj.root.scale.setScalar(sunObj.visualRadius);

    // Planets
    for (const body of BODIES) {
      if (!body.orbit || body.parent !== 'sun') continue;
      const obj = bodyObjects[body.id];
      obj.worldPos = computeOrbitPosition(body.orbit, days);
      obj.visualRadius = getVisualRadius(body);
      obj.root.scale.setScalar(obj.visualRadius);
    }

    // Moons grouped by parent planet
    const moonsByParent = {};
    for (const body of BODIES) {
      if (!body.orbit || !body.parent || body.parent === 'sun') continue;
      if (!moonsByParent[body.parent]) moonsByParent[body.parent] = [];
      moonsByParent[body.parent].push(body);
    }

    for (const [parentId, moons] of Object.entries(moonsByParent)) {
      const parentObj = bodyObjects[parentId];
      const parentOuterR = parentObj.data.rings
        ? (parentObj.data.rings.outerKm / parentObj.data.radiusKm) * parentObj.visualRadius
        : parentObj.visualRadius;
      const tiltRad = parentObj.data.axialTiltDeg * DEG2RAD;
      const cosT = Math.cos(tiltRad);
      const sinT = Math.sin(tiltRad);

      let moonOrbitScale = 1.0;
      const relPositions = moons.map((moon) => {
        const moonObj = bodyObjects[moon.id];
        moonObj.visualRadius = getVisualRadius(moon);
        moonObj.root.scale.setScalar(moonObj.visualRadius);

        const rawRel = computeOrbitPosition(moon.orbit, days);
        let rel = rawRel;
        if (moon.orbit.frame === 'equatorial') {
          rel = {
            x: rawRel.x * cosT - rawRel.y * sinT,
            y: rawRel.x * sinT + rawRel.y * cosT,
            z: rawRel.z,
          };
        }

        if (state.scaleMode === 'boost') {
          const trueDist = Math.hypot(rel.x, rel.y, rel.z);
          const minSafeDist = (parentOuterR + moonObj.visualRadius) * 1.35;
          if (trueDist < minSafeDist) {
            moonOrbitScale = Math.max(moonOrbitScale, minSafeDist / trueDist);
          }
        }
        return { moonObj, rel };
      });

      for (const { moonObj, rel } of relPositions) {
        moonObj.worldPos = {
          x: parentObj.worldPos.x + rel.x * moonOrbitScale,
          y: parentObj.worldPos.y + rel.y * moonOrbitScale,
          z: parentObj.worldPos.z + rel.z * moonOrbitScale,
        };
      }
      if (planetMoonOrbitGroups[parentId]) {
        planetMoonOrbitGroups[parentId].scale.setScalar(moonOrbitScale);
      }
    }
  }

  // Spin rotations (sidereal rotation periods)
  for (const body of BODIES) {
    const obj = bodyObjects[body.id];
    const spinAngle = (days / body.rotationPeriodDays) * Math.PI * 2;
    obj.spinMesh.rotation.y = spinAngle;
    if (obj.cloudMesh) {
      if (body.id === 'venus') {
        // Venus upper sulfuric clouds super-rotate every ~4.2 Earth days (retrograde)
        obj.cloudMesh.rotation.y = (days / 4.2) * Math.PI * 2;
        if (obj.cloudMesh.children.length > 0) {
          obj.cloudMesh.children[0].rotation.y = (days / 24.0) * Math.PI * 2;
        }
      } else {
        obj.cloudMesh.rotation.y = spinAngle * 1.045;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Camera Focus & Smooth Transitions
// ---------------------------------------------------------------------------
function getIdealViewDistance(id) {
  const obj = bodyObjects[id];
  if (!obj) return 200;
  const r = obj.visualRadius;
  if (obj.data.rings && !obj.data.rings.faint) {
    const outerR = (obj.data.rings.outerKm / obj.data.radiusKm) * r;
    return outerR * 2.9;
  }
  return Math.max(r * 4.4, 0.08);
}

function flyToCameraPreset(targetWorld, camOffset, trackingId = null, durationMs = 950) {
  state.trackingId = trackingId;
  tween = {
    startTime: performance.now(),
    duration: durationMs,
    startFocus: { ...focusWorld },
    endFocus: { ...targetWorld },
    startOffset: camera.position.clone(),
    endOffset: camOffset.clone(),
  };
}

function selectBody(id, fly = true) {
  state.focusedId = id;
  updateActiveButtons();
  updateInspectorPanel();

  if (!fly) return;

  const obj = bodyObjects[id];
  if (!obj) return;

  const dist = getIdealViewDistance(id);
  // Look slightly from sun-lit side so planet is nicely illuminated!
  const sunPos = bodyObjects.sun.worldPos;
  let dirToSun = new THREE.Vector3(
    sunPos.x - obj.worldPos.x,
    sunPos.y - obj.worldPos.y,
    sunPos.z - obj.worldPos.z
  );
  if (dirToSun.lengthSq() < 1e-4) {
    dirToSun.set(0.6, 0.35, 0.72);
  }
  dirToSun.normalize();

  // Offset camera ~42 deg away from sun-planet line + elevated above ecliptic
  const side = new THREE.Vector3(-dirToSun.z, 0, dirToSun.x).normalize();
  const offsetDir = dirToSun.clone().multiplyScalar(0.68)
    .addScaledVector(side, 0.65)
    .add(new THREE.Vector3(0, 0.34, 0))
    .normalize();

  const camOffset = offsetDir.multiplyScalar(dist);
  flyToCameraPreset(obj.worldPos, camOffset, id, 900);
}

function selectOverviewPreset(preset) {
  tween = null;
  if (preset === 'lineup-all') {
    state.trackingId = null;
    const sunR = bodyObjects.sun.visualRadius;
    const lastObj = bodyObjects.triton;
    const leftEdge = -sunR;
    const rightEdge = lastObj.worldPos.x + lastObj.visualRadius;
    const midX = (leftEdge + rightEdge) * 0.5;
    const halfWidth = (rightEdge - leftEdge) * 0.5;
    const tanHalfVFov = Math.tan((camera.fov * DEG2RAD) * 0.5);
    const tanHalfHFov = tanHalfVFov * Math.max(camera.aspect, 0.45);
    const dist = Math.max(halfWidth / tanHalfHFov, sunR / tanHalfVFov) * 1.16;
    flyToCameraPreset(
      { x: midX, y: 0, z: 0 },
      new THREE.Vector3(0, dist * 0.14, dist),
      null,
      1000
    );
    return;
  }

  state.focusedId = 'sun';
  state.trackingId = 'sun';
  updateActiveButtons();
  updateInspectorPanel();

  if (preset === 'earth-moon') {
    state.focusedId = 'earth';
    state.trackingId = 'earth';
    updateActiveButtons();
    updateInspectorPanel();
    const moonDist = 38.44;
    flyToCameraPreset(
      bodyObjects.earth.worldPos,
      new THREE.Vector3(moonDist * 1.4, moonDist * 1.15, moonDist * 1.9),
      'earth',
      950
    );
  } else if (preset === 'inner') {
    flyToCameraPreset(
      bodyObjects.sun.worldPos,
      new THREE.Vector3(0, 22000, 34000),
      'sun',
      1000
    );
  } else if (preset === 'full') {
    flyToCameraPreset(
      bodyObjects.sun.worldPos,
      new THREE.Vector3(0, 380000, 620000),
      'sun',
      1100
    );
  }
}

// ---------------------------------------------------------------------------
// UI Bindings & Inspector Panel
// ---------------------------------------------------------------------------
const dockButtons = document.querySelectorAll('[data-body]');
const presetButtons = document.querySelectorAll('[data-preset]');
const scaleModeButtons = document.querySelectorAll('[data-scale-mode]');
const boostControlsEl = document.getElementById('boost-controls');
const planetBoostSlider = document.getElementById('planet-boost-slider');
const sunBoostSlider = document.getElementById('sun-boost-slider');
const planetBoostVal = document.getElementById('planet-boost-val');
const sunBoostVal = document.getElementById('sun-boost-val');
const scaleBadgeEl = document.getElementById('scale-badge');
const simDateEl = document.getElementById('sim-date');
const speedButtons = document.querySelectorAll('[data-speed]');
const pauseBtn = document.getElementById('btn-pause');
const moonsMenuBtn = document.getElementById('btn-moons-menu');
const moonsSubmenu = document.getElementById('moons-submenu');
const optionsMenuBtn = document.getElementById('btn-options-menu');
const optionsSubmenu = document.getElementById('options-submenu');

function closeAllSubmenus() {
  moonsSubmenu.classList.add('hidden');
  moonsMenuBtn.setAttribute('aria-expanded', 'false');
  optionsSubmenu.classList.add('hidden');
  optionsMenuBtn.setAttribute('aria-expanded', 'false');
}

moonsMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = moonsSubmenu.classList.contains('hidden');
  closeAllSubmenus();
  if (willOpen) {
    moonsSubmenu.classList.remove('hidden');
    moonsMenuBtn.setAttribute('aria-expanded', 'true');
  }
});

optionsMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = optionsSubmenu.classList.contains('hidden');
  closeAllSubmenus();
  if (willOpen) {
    optionsSubmenu.classList.remove('hidden');
    optionsMenuBtn.setAttribute('aria-expanded', 'true');
  }
});

moonsSubmenu.addEventListener('click', (e) => e.stopPropagation());
optionsSubmenu.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', closeAllSubmenus);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAllSubmenus();
});

function updateActiveButtons() {
  dockButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.body === state.focusedId);
  });
  const focusedBody = BODY_MAP[state.focusedId];
  const isMoon = Boolean(focusedBody && focusedBody.parent && focusedBody.parent !== 'sun');
  moonsMenuBtn.classList.toggle('active', isMoon);
  moonsMenuBtn.textContent = isMoon ? `☽ ${focusedBody.name} ▾` : '☽ 卫星 ▾';

  scaleModeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scaleMode === state.scaleMode);
  });
}

function updateScaleUI() {
  boostControlsEl.classList.toggle('hidden', state.scaleMode !== 'boost');
  if (state.scaleMode === 'true') {
    scaleBadgeEl.textContent = '1:1 真实物理等比 (距离 & 直径同比例)';
  } else if (state.scaleMode === 'boost') {
    scaleBadgeEl.textContent = `轨道 1:1 | 行星 ×${state.planetBoost} | 太阳 ×${state.sunBoost}`;
  } else {
    scaleBadgeEl.textContent = '1:1 天体大小等比陈列 (非轨道距离)';
  }

  const showOrbits = state.scaleMode !== 'lineup' && state.showOrbits;
  sunOrbitGroup.visible = showOrbits;
  for (const grp of Object.values(planetMoonOrbitGroups)) {
    grp.visible = showOrbits;
  }
  if (asteroidBeltMesh) {
    asteroidBeltMesh.visible = state.scaleMode !== 'lineup' && state.showBelt;
  }
  for (const body of BODIES) {
    const obj = bodyObjects[body.id];
    if (obj.atmoGroup) {
      obj.atmoGroup.visible = state.showAtmosphere;
    }
    if (obj.cloudMesh) {
      obj.cloudMesh.visible = state.showAtmosphere;
    }
  }
}

function setScaleMode(mode) {
  state.scaleMode = mode;
  updateActiveButtons();
  updateScaleUI();
  updateBodyPhysicsAndPositions(state.simDaysSinceJ2000);

  if (mode === 'lineup') {
    selectOverviewPreset('lineup-all');
  } else if (state.focusedId && bodyObjects[state.focusedId]) {
    selectBody(state.focusedId, true);
  }
}

dockButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    closeAllSubmenus();
    selectBody(btn.dataset.body, true);
  });
});

presetButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (state.scaleMode === 'lineup' && btn.dataset.preset !== 'lineup-all') {
      state.scaleMode = 'true';
      updateActiveButtons();
      updateScaleUI();
      updateBodyPhysicsAndPositions(state.simDaysSinceJ2000);
    }
    selectOverviewPreset(btn.dataset.preset);
  });
});

scaleModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => setScaleMode(btn.dataset.scaleMode));
});

planetBoostSlider.addEventListener('input', () => {
  state.planetBoost = Number(planetBoostSlider.value);
  planetBoostVal.textContent = `×${state.planetBoost}`;
  updateScaleUI();
});

sunBoostSlider.addEventListener('input', () => {
  state.sunBoost = Number(sunBoostSlider.value);
  sunBoostVal.textContent = `×${state.sunBoost}`;
  updateScaleUI();
});

speedButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.timeSpeedDaysPerSec = Number(btn.dataset.speed);
    state.paused = false;
    pauseBtn.textContent = '暂停';
    speedButtons.forEach((b) => b.classList.toggle('active', b === btn));
  });
});

pauseBtn.addEventListener('click', () => {
  state.paused = !state.paused;
  pauseBtn.textContent = state.paused ? '继续' : '暂停';
});

document.getElementById('toggle-orbits').addEventListener('change', (e) => {
  state.showOrbits = e.target.checked;
  updateScaleUI();
});
document.getElementById('toggle-labels').addEventListener('change', (e) => {
  state.showLabels = e.target.checked;
  hudLabelsContainer.style.display = state.showLabels ? 'block' : 'none';
});
document.getElementById('toggle-belt').addEventListener('change', (e) => {
  state.showBelt = e.target.checked;
  updateScaleUI();
});
document.getElementById('toggle-atmo').addEventListener('change', (e) => {
  state.showAtmosphere = e.target.checked;
  updateScaleUI();
});

// Credits modal
const creditsModal = document.getElementById('credits-modal');
document.getElementById('btn-credits').addEventListener('click', () => {
  closeAllSubmenus();
  creditsModal.classList.remove('hidden');
});
document.getElementById('btn-close-credits').addEventListener('click', () => creditsModal.classList.add('hidden'));
creditsModal.addEventListener('click', (e) => {
  if (e.target === creditsModal) creditsModal.classList.add('hidden');
});

// Collapse inspector automatically on narrow viewports unless user manually toggled
let userToggledInspector = false;
const inspectorEl = document.getElementById('inspector-panel');
function syncInspectorResponsive() {
  if (!userToggledInspector) {
    inspectorEl.classList.toggle('collapsed', window.innerWidth < 960);
  }
}
syncInspectorResponsive();
document.getElementById('btn-toggle-inspector').addEventListener('click', () => {
  userToggledInspector = true;
  inspectorEl.classList.toggle('collapsed');
});

function formatDurationDays(days) {
  if (days < 2) {
    const hrs = days * 24;
    return `${hrs.toFixed(2)} 小时`;
  }
  if (days < 600) return `${days.toFixed(2)} 天`;
  return `${(days / 365.256).toFixed(2)} 年 (${Math.round(days).toLocaleString()} 天)`;
}

function updateInspectorPanel() {
  const body = BODY_MAP[state.focusedId];
  if (!body) return;

  const bodyEl = inspectorEl.querySelector('.inspector-body');
  if (bodyEl) {
    bodyEl.classList.add('updating');
    void bodyEl.offsetWidth;
    bodyEl.classList.remove('updating');
  }

  document.getElementById('info-symbol').textContent = body.symbol;
  document.getElementById('info-symbol').style.color = body.color;
  document.getElementById('info-name').textContent = `${body.name} (${body.enName})`;
  document.getElementById('info-type').textContent = body.type;
  document.getElementById('info-desc').textContent = body.description;

  const nasaLink = document.getElementById('link-nasa');
  const wikiLink = document.getElementById('link-wiki');
  if (body.links?.nasa) {
    nasaLink.href = body.links.nasa;
    nasaLink.classList.remove('hidden');
  } else {
    nasaLink.classList.add('hidden');
  }
  if (body.links?.wiki) {
    wikiLink.href = body.links.wiki;
    wikiLink.classList.remove('hidden');
  } else {
    wikiLink.classList.add('hidden');
  }

  const radiusRatioEarth = (body.radiusKm / EARTH_RADIUS_KM);
  document.getElementById('stat-radius').textContent = `${body.radiusKm.toLocaleString()} km (${radiusRatioEarth >= 10 ? radiusRatioEarth.toFixed(1) : radiusRatioEarth.toFixed(3)} R⊕)`;
  document.getElementById('stat-tilt').textContent = `${body.axialTiltDeg}°${body.retrogradeNote ? ' · ' + body.retrogradeNote : ''}`;
  document.getElementById('stat-rot').textContent = formatDurationDays(body.rotationPeriodDays);
  document.getElementById('stat-temp').textContent = body.tempDesc;
  document.getElementById('stat-mass').textContent = body.massEarth;

  if (body.orbit) {
    if (body.orbit.aAU !== undefined) {
      const km = body.orbit.aAU * AU_KM;
      const lightSec = km / SPEED_OF_LIGHT_KM_S;
      const lightStr = lightSec >= 60
        ? `${Math.floor(lightSec / 60)} 分 ${Math.round(lightSec % 60)} 秒`
        : `${lightSec.toFixed(1)} 秒`;
      document.getElementById('stat-dist').textContent = `${body.orbit.aAU.toFixed(4)} AU (${(km / 1e6).toFixed(1)}M km)`;
      document.getElementById('stat-light').textContent = lightStr;
    } else {
      const parentBody = BODY_MAP[body.parent];
      const ratio = parentBody ? (body.orbit.aKm / parentBody.radiusKm).toFixed(1) : '—';
      const pName = parentBody ? parentBody.name : '母星';
      document.getElementById('stat-dist').textContent = `${body.orbit.aKm.toLocaleString()} km (${ratio} R_${pName})`;
      document.getElementById('stat-light').textContent = `${(body.orbit.aKm / SPEED_OF_LIGHT_KM_S).toFixed(2)} 秒 (距${pName})`;
    }
    document.getElementById('stat-period').textContent = formatDurationDays(body.orbit.periodDays);
    document.getElementById('stat-ecc').textContent = body.orbit.e.toFixed(5);
  } else {
    document.getElementById('stat-dist').textContent = '0 AU (系统质心附近)';
    document.getElementById('stat-period').textContent = '绕银心约 2.25 亿年';
    document.getElementById('stat-ecc').textContent = '—';
    document.getElementById('stat-light').textContent = '0 秒';
  }
}

// Live camera telemetry updater (lightweight)
const camDistEl = document.getElementById('stat-cam-dist');
const sunDistEl = document.getElementById('stat-live-sun');

function updateLiveTelemetry() {
  const dUnits = camera.position.length();
  const dKm = dUnits * KM_PER_UNIT;
  if (dKm >= AU_KM * 0.1) {
    camDistEl.textContent = `${(dKm / AU_KM).toFixed(3)} AU`;
  } else if (dKm >= 1e6) {
    camDistEl.textContent = `${(dKm / 1e6).toFixed(2)}M km`;
  } else {
    camDistEl.textContent = `${Math.round(dKm).toLocaleString()} km`;
  }

  const body = BODY_MAP[state.focusedId];
  const obj = bodyObjects[state.focusedId];
  if (body && obj && state.scaleMode !== 'lineup') {
    const sunPos = bodyObjects.sun.worldPos;
    const distUnits = Math.hypot(
      obj.worldPos.x - sunPos.x,
      obj.worldPos.y - sunPos.y,
      obj.worldPos.z - sunPos.z
    );
    sunDistEl.textContent = body.id === 'sun'
      ? '0.0000 AU'
      : `${(distUnits / AU_UNITS).toFixed(5)} AU`;
  } else {
    sunDistEl.textContent = '陈列对比模式';
  }
}

// ---------------------------------------------------------------------------
// 2D Screen Projection for Planet Markers
// ---------------------------------------------------------------------------
const projVec = new THREE.Vector3();
const sunDirTmp = new THREE.Vector3();

function updateHUDLabels() {
  if (!state.showLabels) return;
  const w = window.innerWidth;
  const h = window.innerHeight;

  for (const body of BODIES) {
    const el = labelElements[body.id];
    const obj = bodyObjects[body.id];

    // Hide moon labels when zoomed far away from their parent planet unless focused
    if (body.parent && body.parent !== 'sun' && state.scaleMode !== 'lineup' && state.focusedId !== body.id) {
      const parentObj = bodyObjects[body.parent];
      const camToParent = Math.hypot(
        (parentObj.worldPos.x - originWorld.x) - camera.position.x,
        (parentObj.worldPos.y - originWorld.y) - camera.position.y,
        (parentObj.worldPos.z - originWorld.z) - camera.position.z
      );
      const hideDist = Math.max(900, parentObj.visualRadius * 80);
      if (camToParent > hideDist) {
        el.style.display = 'none';
        continue;
      }
    }

    projVec.set(
      obj.worldPos.x - originWorld.x,
      obj.worldPos.y - originWorld.y,
      obj.worldPos.z - originWorld.z
    );
    const distToCam = projVec.distanceTo(camera.position);
    projVec.project(camera);

    if (projVec.z > 1 || projVec.z < -1) {
      el.style.display = 'none';
      continue;
    }

    const sx = (projVec.x * 0.5 + 0.5) * w;
    const sy = (-projVec.y * 0.5 + 0.5) * h;

    if (sx < -60 || sx > w + 60 || sy < -40 || sy > h + 40) {
      el.style.display = 'none';
      continue;
    }

    // Offset label slightly above the planet's apparent screen radius
    const fovRad = camera.fov * DEG2RAD;
    const apparentPx = (obj.visualRadius / Math.max(distToCam, 0.001)) * (h / (2 * Math.tan(fovRad / 2)));
    if (body.id === state.focusedId && apparentPx > 50) {
      el.style.display = 'none';
      continue;
    }
    let yShift = Math.min(140, Math.max(12, apparentPx + 10));
    if (state.scaleMode === 'lineup') {
      const lineupStagger = {
        sun: Math.max(24, apparentPx + 8),
        mercury: 26,
        venus: -32,
        earth: 56,
        moon: -58,
        mars: 86,
        jupiter: Math.max(26, apparentPx + 12),
        io: 28,
        europa: -30,
        ganymede: 58,
        callisto: -60,
        saturn: -Math.max(30, apparentPx + 16),
        enceladus: 28,
        titan: -32,
        uranus: Math.max(26, apparentPx + 12),
        titania: -30,
        neptune: -Math.max(30, apparentPx + 16),
        triton: 28,
      };
      yShift = lineupStagger[body.id] ?? yShift;
    }

    el.style.display = 'flex';
    const anchorY = yShift >= 0 ? '-100%' : '0%';
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${(sy - yShift).toFixed(1)}px, 0) translate(-50%, ${anchorY})`;
    el.classList.toggle('active', body.id === state.focusedId);
  }
}

// ---------------------------------------------------------------------------
// Resize Handling
// ---------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  syncInspectorResponsive();
});

// ---------------------------------------------------------------------------
// Animation Loop
// ---------------------------------------------------------------------------
let lastTime = performance.now();
let uiTick = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  if (!state.paused && state.scaleMode !== 'lineup') {
    state.simDaysSinceJ2000 += dt * state.timeSpeedDaysPerSec;
  }

  // 1. Update double-precision orbital positions
  updateBodyPhysicsAndPositions(state.simDaysSinceJ2000);

  // 2. Handle active camera fly-to tween or tracked body movement
  if (tween) {
    const t = Math.min((now - tween.startTime) / tween.duration, 1);
    const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const targetEnd = state.trackingId && bodyObjects[state.trackingId]
      ? bodyObjects[state.trackingId].worldPos
      : tween.endFocus;

    focusWorld.x = tween.startFocus.x + (targetEnd.x - tween.startFocus.x) * ease;
    focusWorld.y = tween.startFocus.y + (targetEnd.y - tween.startFocus.y) * ease;
    focusWorld.z = tween.startFocus.z + (targetEnd.z - tween.startFocus.z) * ease;

    camera.position.lerpVectors(tween.startOffset, tween.endOffset, ease);
    controls.target.set(0, 0, 0);

    if (t >= 1) tween = null;
  } else {
    // Fold any user OrbitControls panning back into double-precision focusWorld
    if (controls.target.lengthSq() > 1e-12) {
      focusWorld.x += controls.target.x;
      focusWorld.y += controls.target.y;
      focusWorld.z += controls.target.z;
      camera.position.sub(controls.target);
      controls.target.set(0, 0, 0);
      // If user panned manually away from planet center, stop hard lock if far
      if (state.trackingId && bodyObjects[state.trackingId]) {
        const bPos = bodyObjects[state.trackingId].worldPos;
        const drift = Math.hypot(focusWorld.x - bPos.x, focusWorld.y - bPos.y, focusWorld.z - bPos.z);
        if (drift > bodyObjects[state.trackingId].visualRadius * 3) {
          state.trackingId = null;
        }
      }
    }

    if (state.trackingId && bodyObjects[state.trackingId]) {
      const bPos = bodyObjects[state.trackingId].worldPos;
      focusWorld.x = bPos.x;
      focusWorld.y = bPos.y;
      focusWorld.z = bPos.z;
    }
  }

  // Dynamic minDistance so user can zoom close without clipping inside planet/moon
  const trackedObj = bodyObjects[state.trackingId || state.focusedId];
  controls.minDistance = trackedObj ? Math.max(trackedObj.visualRadius * 1.28, 0.025) : 0.1;
  controls.update();

  // 3. Apply Floating Origin shift
  originWorld.x = focusWorld.x;
  originWorld.y = focusWorld.y;
  originWorld.z = focusWorld.z;

  for (const body of BODIES) {
    const obj = bodyObjects[body.id];
    obj.root.position.set(
      obj.worldPos.x - originWorld.x,
      obj.worldPos.y - originWorld.y,
      obj.worldPos.z - originWorld.z
    );
  }

  const sunPos = bodyObjects.sun.worldPos;

  sunOrbitGroup.position.set(
    sunPos.x - originWorld.x,
    sunPos.y - originWorld.y,
    sunPos.z - originWorld.z
  );
  for (const [parentId, grp] of Object.entries(planetMoonOrbitGroups)) {
    const parentPos = bodyObjects[parentId].worldPos;
    grp.position.set(
      parentPos.x - originWorld.x,
      parentPos.y - originWorld.y,
      parentPos.z - originWorld.z
    );
  }
  sunLight.position.set(
    sunPos.x - originWorld.x,
    sunPos.y - originWorld.y,
    sunPos.z - originWorld.z
  );

  // Keep deep-sky sphere centered on camera (zero parallax at infinity)
  skyDome.position.copy(camera.position);

  // 4. Update shaders (Sun animation, Sun glow billboard, atmospheric sun directions)
  const sunObj = bodyObjects.sun;
  if (sunObj.sunMat) {
    sunObj.sunMat.uniforms.uTime.value = now * 0.001;
  }
  if (sunObj.glowSprite) {
    const distToSun = sunObj.root.position.distanceTo(camera.position);
    // Keep apparent solar corona visible even from 30 AU, while matching physical sun near Earth
    const glowScale = Math.max(sunObj.visualRadius * 4.2, distToSun * 0.032);
    // Sprite is inside sunObj.root which is already scaled by sunObj.visualRadius!
    const localScale = glowScale / Math.max(sunObj.visualRadius, 1e-4);
    sunObj.glowSprite.scale.set(localScale, localScale, 1);
  }

  // Update sun direction uniforms on atmospheres & Earth city lights
  for (const body of BODIES) {
    const obj = bodyObjects[body.id];
    if (body.id === 'sun') continue;
    sunDirTmp.set(
      sunPos.x - obj.worldPos.x,
      sunPos.y - obj.worldPos.y,
      sunPos.z - obj.worldPos.z
    ).normalize();

    if (obj.outerAtmoMat) {
      obj.outerAtmoMat.uniforms.uSunDir.value.copy(sunDirTmp);
    }
    if (obj.innerAtmoMat) {
      obj.innerAtmoMat.uniforms.uSunDir.value.copy(sunDirTmp);
    }
    if (body.id === 'earth') {
      obj.spinMesh.material.userData.uSunDir.value.copy(sunDirTmp);
    }
  }

  // Slowly rotate asteroids according to Kepler's 3rd law
  if (asteroidBeltMesh && asteroidBeltMesh.visible && !state.paused) {
    for (let i = 0; i < ASTEROID_COUNT; i++) {
      const a = asteroidData[i];
      const ang = a.angle0 + (state.simDaysSinceJ2000 / a.periodDays) * Math.PI * 2;
      asteroidDummy.position.set(Math.cos(ang) * a.rUnits, a.yOffset, -Math.sin(ang) * a.rUnits);
      asteroidDummy.rotation.copy(a.rot);
      asteroidDummy.scale.setScalar(a.size);
      asteroidDummy.updateMatrix();
      asteroidBeltMesh.setMatrixAt(i, asteroidDummy.matrix);
    }
    asteroidBeltMesh.instanceMatrix.needsUpdate = true;
  }

  // 5. Render scene
  renderer.render(scene, camera);

  // 6. Update HUD labels & date/telemetry
  updateHUDLabels();

  uiTick++;
  if (uiTick % 6 === 0) {
    const simDate = new Date(J2000_MS + state.simDaysSinceJ2000 * 86400000);
    simDateEl.textContent = simDate.toISOString().slice(0, 10);
    updateLiveTelemetry();
  }
}

// ---------------------------------------------------------------------------
// Initial Startup: True 1:1 Scale focused on Earth with Sun & Moon visible
// ---------------------------------------------------------------------------
updateBodyPhysicsAndPositions(state.simDaysSinceJ2000);
updateScaleUI();
updateActiveButtons();
updateInspectorPanel();

// Start immediately centered on Earth (no initial tween delay)
{
  const earthPos = bodyObjects.earth.worldPos;
  focusWorld.x = earthPos.x;
  focusWorld.y = earthPos.y;
  focusWorld.z = earthPos.z;
  originWorld.x = earthPos.x;
  originWorld.y = earthPos.y;
  originWorld.z = earthPos.z;

  const sunPos = bodyObjects.sun.worldPos;
  const dirToSun = new THREE.Vector3(
    sunPos.x - earthPos.x,
    sunPos.y - earthPos.y,
    sunPos.z - earthPos.z
  ).normalize();
  const side = new THREE.Vector3(-dirToSun.z, 0, dirToSun.x).normalize();
  const initOffset = dirToSun.clone().multiplyScalar(0.65)
    .addScaledVector(side, 0.72)
    .add(new THREE.Vector3(0, 0.34, 0))
    .normalize()
    .multiplyScalar(getIdealViewDistance('earth'));

  camera.position.copy(initOffset);
  controls.target.set(0, 0, 0);
  controls.update();
}

requestAnimationFrame(animate);
