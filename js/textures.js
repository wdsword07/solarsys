import * as THREE from 'three';

const loader = new THREE.TextureLoader();

function loadPublicDomainTexture(url, colorSpace = THREE.SRGBColorSpace, fallbackFn = null) {
  const tex = loader.load(
    url,
    (loaded) => {
      loaded.colorSpace = colorSpace;
      loaded.anisotropy = 8;
      loaded.needsUpdate = true;
    },
    undefined,
    () => {
      if (fallbackFn) {
        const fb = fallbackFn();
        tex.image = fb.image;
        tex.colorSpace = colorSpace;
        tex.needsUpdate = true;
      }
    }
  );
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Deterministic pseudo-noise helpers for crisp seamless procedural textures
function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbmSeamlessX(u, v, octaves = 4, scaleX = 6, scaleY = 6) {
  // Use cos/sin on u for seamless longitude wrapping
  let val = 0, amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    const freq = Math.pow(2, o);
    const nx = Math.cos(u * Math.PI * 2) * scaleX * freq * 0.5 + 10.0;
    const ny = Math.sin(u * Math.PI * 2) * scaleX * freq * 0.5 + v * scaleY * freq;
    val += smoothNoise(nx, ny) * amp;
    amp *= 0.5;
  }
  return val;
}

/**
 * Generate Cassini-calibrated banded texture for Saturn (2048x1024).
 */
export function createSaturnTexture() {
  const w = 1024, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI; // -pi/2 to pi/2
    const absLat = Math.abs(v - 0.5) * 2; // 0 at equator, 1 at poles

    // Zonal bands characteristic of Saturn
    const band1 = Math.sin(v * 34.0) * 0.5 + 0.5;
    const band2 = Math.sin(v * 72.0 + 1.1) * 0.5 + 0.5;
    const eqBright = Math.exp(-Math.pow((v - 0.5) / 0.14, 2));
    const polarTint = Math.pow(absLat, 3.2);

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const turb = fbmSeamlessX(u, v * 3.0, 3, 5, 10) * 0.08;
      const b = band1 * 0.55 + band2 * 0.25 + turb + eqBright * 0.28;

      // Golden-ochre / pale butterscotch Cassini palette + muted olive-blue polar hexagon zone
      let r = 198 + b * 42 - polarTint * 55;
      let g = 178 + b * 36 - polarTint * 34;
      let bl = 136 + b * 24 + polarTint * 12;

      // Subtle darker temperate belt
      const belt = Math.exp(-Math.pow((absLat - 0.34) / 0.07, 2)) * 18;
      r -= belt; g -= belt * 1.05; bl -= belt * 0.8;

      const idx = (y * w + x) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, bl));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generate radial ring texture for Saturn (1024x32), u=0 inner edge -> u=1 outer edge.
 * Mapped proportionally from innerKm (66,900 km) to outerKm (140,180 km).
 */
export function createSaturnRingTexture() {
  const w = 1024, h = 16;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const innerKm = 66900;
  const outerKm = 140180;

  for (let x = 0; x < w; x++) {
    const t = x / (w - 1);
    const km = innerKm + t * (outerKm - innerKm);

    let alpha = 0;
    let r = 212, g = 198, b = 172;

    if (km >= 66900 && km < 74658) {
      // D Ring (very tenuous)
      alpha = 0.04 + 0.03 * Math.sin(km * 0.015);
      r = 165; g = 155; b = 140;
    } else if (km >= 74658 && km < 92000) {
      // C Ring (dusky, semi-transparent)
      const ripple = 0.5 + 0.5 * Math.sin(km * 0.008);
      alpha = 0.14 + 0.14 * ripple;
      r = 172; g = 160; b = 142;
    } else if (km >= 92000 && km < 117580) {
      // B Ring (brightest, densest)
      const fine = 0.5 + 0.5 * Math.sin(km * 0.021) * Math.cos(km * 0.0047);
      const profile = Math.sin(((km - 92000) / (117580 - 92000)) * Math.PI);
      alpha = 0.65 + 0.28 * profile + 0.05 * fine;
      r = 228 - fine * 14;
      g = 214 - fine * 14;
      b = 186 - fine * 12;
    } else if (km >= 117580 && km < 122170) {
      // Cassini Division (mostly dark gap)
      alpha = 0.03;
      r = 120; g = 112; b = 100;
    } else if (km >= 122170 && km < 136775) {
      // A Ring (bright, slightly cooler/greyer, with Encke Gap around 133,589 km)
      const fine = 0.5 + 0.5 * Math.sin(km * 0.019);
      alpha = 0.45 + 0.16 * fine;
      r = 205 - fine * 10;
      g = 195 - fine * 10;
      b = 176 - fine * 8;
      if (Math.abs(km - 133589) < 325) {
        // Encke Gap
        alpha = 0.03;
      } else if (Math.abs(km - 136530) < 90) {
        // Keeler Gap
        alpha = 0.05;
      }
    } else if (km >= 139800 && km <= 140180) {
      // Narrow F Ring
      alpha = 0.35;
      r = 215; g = 205; b = 188;
    }

    const aByte = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    for (let y = 0; y < h; y++) {
      const idx = (y * w + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = aByte;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generate Voyager 2 / Hubble calibrated Uranus equirectangular texture.
 */
export function createUranusTexture() {
  const w = 1024, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const band = Math.sin(v * 18.0) * 0.5 + 0.5;
    const polarHood = Math.exp(-Math.pow((v - 0.18) / 0.18, 2)) * 18;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const n = fbmSeamlessX(u, v * 2.0, 2, 4, 6) * 0.04;
      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, 148 + band * 14 + polarHood + n * 40);
      data[idx + 1] = Math.min(255, 214 + band * 12 + polarHood * 0.8 + n * 35);
      data[idx + 2] = Math.min(255, 224 + band * 10 + polarHood * 0.6 + n * 30);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export function createUranusRingTexture() {
  const w = 512, h = 8;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const rings = [0.22, 0.34, 0.45, 0.58, 0.72, 0.86, 0.94];
  for (let x = 0; x < w; x++) {
    const t = x / (w - 1);
    let alpha = 0.02;
    for (const rp of rings) {
      const d = Math.abs(t - rp);
      if (d < 0.018) alpha = Math.max(alpha, (1 - d / 0.018) * (rp > 0.9 ? 0.45 : 0.25));
    }
    const aByte = Math.round(alpha * 255);
    for (let y = 0; y < h; y++) {
      const idx = (y * w + x) * 4;
      data[idx] = 175;
      data[idx + 1] = 195;
      data[idx + 2] = 205;
      data[idx + 3] = aByte;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generate Voyager 2 calibrated Neptune equirectangular texture (deep azure + methane streaks + Great Dark Spot).
 */
export function createNeptuneTexture() {
  const w = 1024, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const band = Math.sin(v * 26.0) * 0.5 + 0.5;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const turb = fbmSeamlessX(u, v * 3.0, 4, 6, 8);
      const streak = Math.pow(Math.max(0, fbmSeamlessX(u + 0.2, v * 8.0, 3, 8, 22) - 0.55) * 2.2, 2);

      // Great Dark Spot near southern tropics (u ~ 0.38, v ~ 0.61)
      const du = (u - 0.38) * 3.8;
      const dv = (v - 0.61) * 7.5;
      const gds = Math.exp(-(du * du + dv * dv) * 4.5);

      let r = 46 + band * 18 + turb * 16 + streak * 130 - gds * 22;
      let g = 88 + band * 28 + turb * 22 + streak * 125 - gds * 32;
      let b = 205 + band * 32 + turb * 18 + streak * 45 - gds * 35;

      const idx = (y * w + x) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Soft radial glow sprite texture for the Sun's corona & optical flare.
 */
export function createSunGlowTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;

  const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  grad.addColorStop(0.0, 'rgba(255, 252, 235, 1.0)');
  grad.addColorStop(0.12, 'rgba(255, 220, 140, 0.92)');
  grad.addColorStop(0.28, 'rgba(255, 160, 55, 0.45)');
  grad.addColorStop(0.55, 'rgba(255, 110, 20, 0.12)');
  grad.addColorStop(0.82, 'rgba(255, 80, 10, 0.025)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Dense swirling sulfuric cloud deck texture for Venus's lower/mid atmosphere.
 */
export function createVenusCloudTexture() {
  const w = 1024, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(v - 0.5) * 2.0; // 0 equator -> 1 poles
    const latFactor = Math.cos(lat * 0.7);
    const polarCollar = Math.exp(-Math.pow((absLat - 0.78) / 0.14, 2)) * 0.14;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      // Classic Venusian Y/V-chevron equatorial wave + zonal streaks
      const chevron = Math.sin((u * 2.0 + absLat * 1.35) * Math.PI * 2) * 0.14;
      const wisp = fbmSeamlessX(u + chevron * 0.28, v * 2.4, 4, 5, 8);
      const streak = fbmSeamlessX(u * 1.0 + 0.35, v * 5.5, 3, 7, 15);
      const band = 0.5 + 0.5 * Math.sin(v * 22.0 + wisp * 2.4);

      const cloudVal = wisp * 0.52 + streak * 0.32 + band * 0.16;
      const density = Math.max(0.76, Math.min(0.98, 0.78 + cloudVal * 0.22 * (0.75 + 0.25 * latFactor)));

      // Creamy sulfuric-acid ivory-gold palette with subtle dark UV-absorber streaks
      const bright = cloudVal * 0.85 + polarCollar;
      const idx = (y * w + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(218 + bright * 34)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(186 + bright * 40)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(126 + bright * 46)));
      data[idx + 3] = Math.round(density * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Upper-altitude translucent sulfuric haze veil for Venus's multi-layered atmosphere.
 */
export function createVenusHazeTexture() {
  const w = 1024, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const absLat = Math.abs(v - 0.5) * 2.0;
    const polarBright = Math.pow(absLat, 1.8) * 0.16;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const wisp = fbmSeamlessX(u + 0.17, v * 3.0, 4, 4, 7);
      const fine = fbmSeamlessX(u * 1.0 + 0.61, v * 6.0, 3, 8, 16);
      const val = wisp * 0.65 + fine * 0.35;
      const alpha = Math.max(0.32, Math.min(0.76, 0.36 + val * 0.38 + polarBright));

      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, Math.round(240 + val * 14));
      data[idx + 1] = Math.min(255, Math.round(216 + val * 18));
      data[idx + 2] = Math.min(255, Math.round(166 + val * 22));
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Helper to create a 512x256 CanvasTexture from a pixel shader function(u, v, x, y).
 */
function createProceduralMap(w, h, pixelFn) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const [r, g, b] = pixelFn(u, v);
      const idx = (y * w + x) * 4;
      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

export function createIoTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const n1 = fbmSeamlessX(u, v * 2.2, 4, 4, 6);
    const n2 = fbmSeamlessX(u + 0.37, v * 3.5, 3, 7, 10);
    const sulfur = Math.max(0, Math.min(1, n1 * 1.15 - 0.1));
    const caldera = Math.pow(Math.max(0, 1.0 - Math.abs(n2 - 0.5) * 9.0), 3.0);
    const frost = Math.max(0, n1 - 0.68) * 3.0;

    let r = 212 + sulfur * 38 - caldera * 155 + frost * 25;
    let g = 178 + sulfur * 42 - caldera * 145 + frost * 45;
    let b = 62 + sulfur * 24 - caldera * 42 + frost * 95;
    if (n2 > 0.64 && n2 < 0.72) {
      r += 24; g -= 28; b -= 22; // red-orange sulfur pyroclastic rings
    }
    return [r, g, b];
  });
}

export function createEuropaTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const base = fbmSeamlessX(u, v * 2.0, 3, 4, 5);
    const lat = (v - 0.5) * Math.PI;
    // Crisscrossing reddish-brown tectonic lineae
    const l1 = Math.pow(Math.max(0, 1 - Math.abs(Math.sin((u * 3.0 + v * 1.4 + base * 0.25) * Math.PI * 2)) * 11), 2);
    const l2 = Math.pow(Math.max(0, 1 - Math.abs(Math.sin((u * 2.0 - v * 2.1 + base * 0.22) * Math.PI * 2)) * 13), 2);
    const l3 = Math.pow(Math.max(0, 1 - Math.abs(Math.sin((u * 5.0 + v * 0.7 - base * 0.18) * Math.PI * 2)) * 16), 2);
    const lineae = Math.min(1, l1 + l2 + l3 * 0.7);
    const polar = Math.pow(Math.abs(Math.sin(lat)), 3.0) * 14;

    const r = 216 + base * 22 - lineae * 72 + polar;
    const g = 205 + base * 22 - lineae * 98 + polar;
    const b = 186 + base * 20 - lineae * 112 + polar * 1.2;
    return [r, g, b];
  });
}

export function createGanymedeTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const region = fbmSeamlessX(u, v * 2.0, 4, 3, 4);
    const groove = fbmSeamlessX(u + 0.19, v * 4.5, 3, 8, 12);
    const isDark = region < 0.48;
    const speck = Math.pow(Math.max(0, fbmSeamlessX(u + 0.51, v * 6.0, 2, 16, 20) - 0.68) * 3.2, 2);

    let r = isDark ? 112 + region * 65 : 158 + groove * 48;
    let g = isDark ? 102 + region * 60 : 148 + groove * 45;
    let b = isDark ? 92 + region * 55 : 136 + groove * 42;
    r += speck * 80; g += speck * 82; b += speck * 85;
    return [r, g, b];
  });
}

export function createCallistoTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const base = fbmSeamlessX(u, v * 2.0, 4, 4, 5);
    const craterField = fbmSeamlessX(u + 0.43, v * 5.0, 3, 14, 18);
    const brightCrater = Math.pow(Math.max(0, craterField - 0.64) * 2.9, 2.2);

    const r = 88 + base * 42 + brightCrater * 125;
    const g = 82 + base * 38 + brightCrater * 122;
    const b = 75 + base * 34 + brightCrater * 118;
    return [r, g, b];
  });
}

export function createEnceladusTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const base = fbmSeamlessX(u, v * 2.0, 3, 5, 6);
    // South polar tiger stripes (v > 0.78)
    const south = Math.max(0, (v - 0.74) / 0.26);
    const stripe = Math.pow(Math.max(0, Math.sin((u * 4.0 + v * 9.0 + base * 0.4) * Math.PI * 2)), 8) * south;

    const r = 228 + base * 22 - stripe * 68;
    const g = 236 + base * 16 - stripe * 28;
    const b = 245 + base * 10 - stripe * 4;
    return [r, g, b];
  });
}

export function createTitanTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const absLat = Math.abs(v - 0.5) * 2.0;
    const band = Math.sin(v * 14.0) * 0.5 + 0.5;
    const haze = fbmSeamlessX(u, v * 2.2, 3, 3, 5);
    const northHood = Math.exp(-Math.pow((v - 0.08) / 0.14, 2)) * 28;

    const r = 212 + band * 16 + haze * 18 - northHood * 0.8 - absLat * 14;
    const g = 148 + band * 14 + haze * 15 - northHood * 0.6 - absLat * 18;
    const b = 64 + band * 10 + haze * 10 + northHood * 0.4 - absLat * 10;
    return [r, g, b];
  });
}

export function createTitaniaTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const base = fbmSeamlessX(u, v * 2.2, 4, 5, 6);
    // Messina Chasmata fault canyon
    const canyon = Math.exp(-Math.pow((v - 0.55 - Math.sin(u * Math.PI * 2) * 0.08) / 0.025, 2)) * 34;
    const r = 152 + base * 38 - canyon;
    const g = 148 + base * 36 - canyon;
    const b = 144 + base * 34 - canyon * 0.9;
    return [r, g, b];
  });
}

export function createTritonTexture() {
  return createProceduralMap(512, 256, (u, v) => {
    const cantaloupe = fbmSeamlessX(u, v * 3.5, 4, 8, 12);
    const southFrost = Math.max(0, (v - 0.56) / 0.44);
    const streak = Math.pow(Math.max(0, cantaloupe - 0.62) * 2.5, 2) * southFrost;

    const r = 186 + cantaloupe * 32 + southFrost * 24 - streak * 70;
    const g = 164 + cantaloupe * 28 + southFrost * 34 - streak * 65;
    const b = 162 + cantaloupe * 24 + southFrost * 40 - streak * 55;
    return [r, g, b];
  });
}

export function loadPlanetTextures() {
  return {
    skymap: loadPublicDomainTexture('./assets/textures/skymap.jpg'),
    mercury: {
      map: loadPublicDomainTexture('./assets/textures/mercury.jpg'),
    },
    venus: {
      map: loadPublicDomainTexture('./assets/textures/venus.jpg'),
      cloudsMap: createVenusCloudTexture(),
      hazeMap: createVenusHazeTexture(),
    },
    earth: {
      map: loadPublicDomainTexture('./assets/textures/earth_atmos.jpg'),
      normalMap: loadPublicDomainTexture('./assets/textures/earth_normal.jpg', THREE.NoColorSpace),
      specularMap: loadPublicDomainTexture('./assets/textures/earth_specular.jpg', THREE.NoColorSpace),
      cloudsMap: loadPublicDomainTexture('./assets/textures/earth_clouds.png'),
      lightsMap: loadPublicDomainTexture('./assets/textures/earth_lights.png'),
    },
    moon: {
      map: loadPublicDomainTexture('./assets/textures/moon.jpg'),
    },
    mars: {
      map: loadPublicDomainTexture('./assets/textures/mars.jpg'),
    },
    jupiter: {
      map: loadPublicDomainTexture('./assets/textures/jupiter.jpg'),
    },
    io: {
      map: createIoTexture(),
    },
    europa: {
      map: createEuropaTexture(),
    },
    ganymede: {
      map: createGanymedeTexture(),
    },
    callisto: {
      map: createCallistoTexture(),
    },
    saturn: {
      map: createSaturnTexture(),
      ringMap: createSaturnRingTexture(),
    },
    enceladus: {
      map: createEnceladusTexture(),
    },
    titan: {
      map: createTitanTexture(),
    },
    uranus: {
      map: createUranusTexture(),
      ringMap: createUranusRingTexture(),
    },
    titania: {
      map: createTitaniaTexture(),
    },
    neptune: {
      map: createNeptuneTexture(),
    },
    triton: {
      map: createTritonTexture(),
    },
    sunGlow: createSunGlowTexture(),
  };
}
