import { AU_UNITS, KM_PER_UNIT } from './solar-data.js';

const DEG2RAD = Math.PI / 180;

/**
 * Solve Kepler's Equation: M = E - e * sin(E) using Newton-Raphson.
 * Returns eccentric anomaly E in radians.
 */
export function solveEccentricAnomaly(M, e) {
  // Normalize M into [-PI, PI]
  let mNorm = ((M + Math.PI) % (2 * Math.PI));
  if (mNorm < 0) mNorm += 2 * Math.PI;
  mNorm -= Math.PI;

  let E = e < 0.8 ? mNorm : Math.sign(mNorm) * Math.PI;
  for (let iter = 0; iter < 12; iter++) {
    const f = E - e * Math.sin(E) - mNorm;
    const fp = 1 - e * Math.cos(E);
    const delta = f / fp;
    E -= delta;
    if (Math.abs(delta) < 1e-12) break;
  }
  return E;
}

/**
 * Compute 3D ecliptic position (in scene units, where 1 unit = 10,000 km)
 * for a given Keplerian orbit and days since J2000.0.
 * Three.js coordinate mapping: +X = vernal equinox, +Y = ecliptic North, +Z = -Y_ecliptic
 */
export function computeOrbitPosition(orbit, daysSinceJ2000) {
  const aUnits = orbit.aAU !== undefined
    ? orbit.aAU * AU_UNITS
    : orbit.aKm / KM_PER_UNIT;

  const e = orbit.e;
  const n = (2 * Math.PI) / orbit.periodDays; // mean motion (rad/day)
  const M0 = orbit.meanAnomalyJ2000Deg * DEG2RAD;
  const M = M0 + n * daysSinceJ2000;

  const E = solveEccentricAnomaly(M, e);
  return eccentricAnomalyTo3D(aUnits, e, orbit, E);
}

/**
 * Convert eccentric anomaly E to 3D Three.js position in scene units.
 */
export function eccentricAnomalyTo3D(aUnits, e, orbit, E) {
  const xOrb = aUnits * (Math.cos(E) - e);
  const yOrb = aUnits * Math.sqrt(1 - e * e) * Math.sin(E);

  const omega = orbit.argPeriDeg * DEG2RAD;
  const i = orbit.iDeg * DEG2RAD;
  const Omega = orbit.omegaNodeDeg * DEG2RAD;

  const cosO = Math.cos(Omega), sinO = Math.sin(Omega);
  const cosw = Math.cos(omega), sinw = Math.sin(omega);
  const cosi = Math.cos(i), sini = Math.sin(i);

  // Perifocal -> Ecliptic astro coordinates
  const px = cosw * xOrb - sinw * yOrb;
  const py = sinw * xOrb + cosw * yOrb;

  const xAstro = cosO * px - sinO * cosi * py;
  const yAstro = sinO * px + cosO * cosi * py;
  const zAstro = sini * py;

  // Map astro (+Z north) to Three.js (+Y north, right-handed)
  return {
    x: xAstro,
    y: zAstro,
    z: -yAstro,
  };
}

/**
 * Sample N+1 points along the full Keplerian ellipse for orbit line rendering.
 */
export function sampleOrbitEllipse(orbit, segments = 256) {
  const aUnits = orbit.aAU !== undefined
    ? orbit.aAU * AU_UNITS
    : orbit.aKm / KM_PER_UNIT;

  const pts = [];
  for (let s = 0; s <= segments; s++) {
    const E = (s / segments) * Math.PI * 2;
    pts.push(eccentricAnomalyTo3D(aUnits, orbit.e, orbit, E));
  }
  return pts;
}
