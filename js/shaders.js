import * as THREE from 'three';

/**
 * Animated procedural Sun photosphere ShaderMaterial (logarithmicDepthBuffer-safe).
 */
export function createSunMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vNormalObj;
      varying vec3 vPosObj;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vNormalObj = normalize(normal);
        vPosObj = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      varying vec3 vNormalObj;
      varying vec3 vPosObj;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * noise3(p);
          p = p * 2.07 + vec3(1.7, 9.2, 4.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 p = vPosObj * 14.0;
        float t = uTime * 0.16;
        float n1 = fbm(p + vec3(t, -t * 0.6, t * 0.4));
        float n2 = fbm(p * 2.8 - vec3(t * 1.5, t * 0.9, -t) + n1 * 1.2);
        float fine = fbm(vPosObj * 38.0 + vec3(-t * 0.7, t * 1.1, t * 0.5));

        // Realistic subtle sunspot pores (only rare small dark regions, soft blend)
        float spotField = fbm(vPosObj * 6.5 + vec3(0.0, t * 0.08, 0.0));
        float spots = smoothstep(0.18, 0.30, spotField);

        float gran = mix(0.76, 1.22, n2 * 0.65 + fine * 0.35) * mix(0.55, 1.0, spots);

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndotv = clamp(dot(normalize(vWorldNormal), viewDir), 0.0, 1.0);
        float limb = pow(ndotv, 0.48);

        vec3 coreColor = vec3(1.0, 0.97, 0.86);
        vec3 midColor = vec3(1.0, 0.66, 0.16);
        vec3 limbColor = vec3(0.92, 0.32, 0.05);

        vec3 col = mix(limbColor, midColor, smoothstep(0.0, 0.5, limb));
        col = mix(col, coreColor, smoothstep(0.42, 1.0, limb * gran));
        col *= (0.86 + 0.30 * gran);

        // Bright chromosphere rim
        float rim = pow(1.0 - ndotv, 3.2);
        col += vec3(1.0, 0.48, 0.10) * rim * 0.75;

        gl_FragColor = vec4(col, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
  });
}

/**
 * Outer atmospheric halo shell (BackSide, radius > 1.0, zero hard-edge cutoff).
 * Uses normalMatrix / oblateness-corrected world normal for exact limb math.
 */
export function createOuterAtmosphereMaterial({
  colorHex,
  twilightHex = colorHex,
  outerRadius = 1.055,
  intensity = 0.95,
  power = 2.6,
  twilightMix = 0.35,
  oblateness = 0.0,
}) {
  const sinLimb = Math.sqrt(Math.max(0.01, 1.0 - 1.0 / (outerRadius * outerRadius)));
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTwilightColor: { value: new THREE.Color(twilightHex) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uSinLimb: { value: sinLimb },
      uIntensity: { value: intensity },
      uPower: { value: power },
      uTwilightMix: { value: twilightMix },
      uInvPolarScale: { value: 1.0 / Math.max(0.5, 1.0 - oblateness) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uInvPolarScale;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec3 corrNormal = normalize(vec3(normal.x, normal.y * uInvPolarScale, normal.z));
        vWorldNormal = normalize(mat3(modelMatrix) * corrNormal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uTwilightColor;
      uniform vec3 uSunDir;
      uniform float uSinLimb;
      uniform float uIntensity;
      uniform float uPower;
      uniform float uTwilightMix;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // On BackSide, N points outward while V points toward camera:
        // dot(N, V) == 0 at outer sphere edge, and == -uSinLimb at the planet limb.
        float ndotv = dot(N, V);
        float limbProfile = clamp(-ndotv / uSinLimb, 0.0, 1.0);
        float halo = pow(limbProfile, uPower);

        float sunDot = dot(N, normalize(uSunDir));
        float dayFactor = smoothstep(-0.30, 0.42, sunDot);
        float twilight = exp(-pow((sunDot + 0.04) / 0.22, 2.0));

        vec3 col = mix(uColor, uTwilightColor, twilight * uTwilightMix);
        float alpha = halo * uIntensity * (0.04 + 0.96 * dayFactor);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
        #include <logdepthbuf_fragment>
      }
    `,
  });
}

/**
 * Inner atmospheric Fresnel limb scatter + twilight terminator scatter (FrontSide).
 */
export function createInnerAtmosphereMaterial({
  colorHex,
  twilightHex = colorHex,
  intensity = 0.65,
  power = 3.0,
  discHaze = 0.08,
  twilightMix = 0.45,
  oblateness = 0.0,
}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTwilightColor: { value: new THREE.Color(twilightHex) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uIntensity: { value: intensity },
      uPower: { value: power },
      uDiscHaze: { value: discHaze },
      uTwilightMix: { value: twilightMix },
      uInvPolarScale: { value: 1.0 / Math.max(0.5, 1.0 - oblateness) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uInvPolarScale;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec3 corrNormal = normalize(vec3(normal.x, normal.y * uInvPolarScale, normal.z));
        vWorldNormal = normalize(mat3(modelMatrix) * corrNormal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uTwilightColor;
      uniform vec3 uSunDir;
      uniform float uIntensity;
      uniform float uPower;
      uniform float uDiscHaze;
      uniform float uTwilightMix;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);

        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, uPower);

        float sunDot = dot(N, normalize(uSunDir));
        float dayMask = smoothstep(-0.22, 0.45, sunDot);
        float twilight = exp(-pow((sunDot + 0.02) / 0.19, 2.0));

        vec3 col = mix(uColor, uTwilightColor, twilight * uTwilightMix);
        float alpha = (fresnel * uIntensity + uDiscHaze) * dayMask + twilight * fresnel * uTwilightMix * 0.25;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
        #include <logdepthbuf_fragment>
      }
    `,
  });
}

/**
 * Custom Earth surface material with daytime NASA Blue Marble, physically-inspired ocean
 * sun-glint + micro-wave ripples + Schlick Fresnel, normal relief, and night city lights.
 */
export function createEarthMaterial({ map, normalMap, specularMap, lightsMap }) {
  const mat = new THREE.MeshPhongMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    specular: new THREE.Color(0x000000),
    shininess: 1,
  });

  mat.userData.uSunDir = { value: new THREE.Vector3(1, 0, 0) };
  mat.userData.uLightsMap = { value: lightsMap };
  mat.userData.uOceanMap = { value: specularMap };

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = mat.userData.uSunDir;
    shader.uniforms.uLightsMap = mat.userData.uLightsMap;
    shader.uniforms.uOceanMap = mat.userData.uOceanMap;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vEarthWorldNormal;
        varying vec3 vEarthWorldPos;
        varying vec3 vEarthObjPos;
        varying vec2 vEarthUv;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vEarthWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vEarthWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vEarthObjPos = normalize(position);
        vEarthUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform sampler2D uLightsMap;
        uniform sampler2D uOceanMap;
        varying vec3 vEarthWorldNormal;
        varying vec3 vEarthWorldPos;
        varying vec3 vEarthObjPos;
        varying vec2 vEarthUv;

        float earthHash3(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        float earthNoise3(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(earthHash3(i + vec3(0,0,0)), earthHash3(i + vec3(1,0,0)), f.x),
                mix(earthHash3(i + vec3(0,1,0)), earthHash3(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(earthHash3(i + vec3(0,0,1)), earthHash3(i + vec3(1,0,1)), f.x),
                mix(earthHash3(i + vec3(0,1,1)), earthHash3(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }

        // Smooth 3D wave height gradient for micro-ripple ocean normals without polar pinching
        vec3 oceanWavePerturb(vec3 objPos, vec3 worldN) {
          vec3 p1 = objPos * 210.0;
          vec3 p2 = objPos * 490.0 + vec3(13.7, 5.2, 9.1);
          float e = 0.08;
          float h0 = earthNoise3(p1) * 0.65 + earthNoise3(p2) * 0.35;
          float hx = earthNoise3(p1 + vec3(e, 0.0, 0.0)) * 0.65 + earthNoise3(p2 + vec3(e * 2.0, 0.0, 0.0)) * 0.35;
          float hy = earthNoise3(p1 + vec3(0.0, e, 0.0)) * 0.65 + earthNoise3(p2 + vec3(0.0, e * 2.0, 0.0)) * 0.35;
          float hz = earthNoise3(p1 + vec3(0.0, 0.0, e)) * 0.65 + earthNoise3(p2 + vec3(0.0, 0.0, e * 2.0)) * 0.35;
          vec3 grad = vec3(hx - h0, hy - h0, hz - h0) / e;
          vec3 tangentGrad = grad - worldN * dot(grad, worldN);
          return normalize(worldN + tangentGrad * 0.026);
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `
        vec3 earthN = normalize(vEarthWorldNormal);
        vec3 earthL = normalize(uSunDir);
        vec3 earthV = normalize(cameraPosition - vEarthWorldPos);
        float earthNdotL = dot(earthN, earthL);
        float oceanMask = smoothstep(0.15, 0.60, texture2D(uOceanMap, vEarthUv).r);

        if (oceanMask > 0.01) {
          vec3 waterN = oceanWavePerturb(normalize(vEarthObjPos), earthN);
          float wNdotV = max(dot(waterN, earthV), 0.001);
          float wNdotL = max(dot(waterN, earthL), 0.0);
          vec3 H = normalize(earthL + earthV);
          float wNdotH = max(dot(waterN, H), 0.0);

          // Schlick Fresnel for water (IOR ~ 1.333 -> F0 ~ 0.02)
          float fresnel = 0.02 + 0.98 * pow(1.0 - wNdotV, 5.0);

          // Deepen non-glint ocean albedo so water looks deep & liquid rather than milky plastic
          outgoingLight *= mix(1.0, 0.76, oceanMask * (1.0 - fresnel * 0.45));

          // Dual-lobe sun-glint: tight sparkling core + subtle broader swell sheen
          float dayGate = smoothstep(-0.04, 0.18, earthNdotL);
          float glintCore = pow(wNdotH, 150.0) * 1.45;
          float glintSwell = pow(wNdotH, 28.0) * 0.14;
          vec3 sunGlint = vec3(1.0, 0.95, 0.86) * (glintCore + glintSwell) * mix(0.32, 1.0, fresnel) * wNdotL * dayGate;

          // Grazing-angle sky reflection on sunlit ocean
          vec3 skyReflect = vec3(0.18, 0.42, 0.78) * fresnel * smoothstep(-0.06, 0.35, earthNdotL) * 0.52;

          outgoingLight += (sunGlint + skyReflect) * oceanMask;
        }
        #include <opaque_fragment>
        `
      )
      .replace(
        '#include <dithering_fragment>',
        `
        float ndotl = dot(normalize(vEarthWorldNormal), normalize(uSunDir));
        float nightMask = smoothstep(0.12, -0.22, ndotl);
        vec3 cityLights = texture2D(uLightsMap, vEarthUv).rgb;
        gl_FragColor.rgb += cityLights * nightMask * vec3(1.15, 0.88, 0.52) * 1.1;
        #include <dithering_fragment>
        `
      );
  };

  return mat;
}
