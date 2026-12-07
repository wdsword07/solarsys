# True-Scale 3D Solar System Simulation

**English** | [简体中文](./README.zh-CN.md)

An interactive, true-scale 3D Solar System simulation built with **Three.js r170** and vanilla ES Modules. All 18 celestial bodies—the Sun, 8 planets, and 9 major moons—are positioned in real time using NASA/JPL **J2000.0 Keplerian orbital elements**, with zero build steps and zero external runtime network requests.

**Live Demo:** https://wdsword07.github.io/solarsys/

## Features

- **Real-Time J2000.0 Orbital Mechanics**: Solves Kepler's equation ($M = E - e \sin E$) via Newton-Raphson iteration (`js/kepler.js`) using NASA/JPL J2000.0 orbital elements (`js/solar-data.js`).
- **18 Celestial Bodies**:
  - **Sun** & **8 Planets**: Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune
  - **9 Major Moons**: Moon, Io, Europa, Ganymede, Callisto, Enceladus, Titan, Titania, Triton (supporting equatorial orbital frames aligned to parent axial tilt, including Uranus's 97.77° tilt and Triton's 156.9° retrograde orbit)
  - **Main Asteroid Belt**: 2,400 `InstancedMesh` asteroids orbiting between 2.15 AU and 3.30 AU following Kepler's 3rd law
- **Three Scale Modes**:
  - **1:1 True Scale**: Distance and body diameter share the exact same scale (`1 scene unit = 10,000 km`, `1 AU ≈ 14,959.787 units`).
  - **Boosted Body Scale**: Keeps 1:1 orbital distances while independently scaling planets (`×1`–`×120`) and the Sun (`×1`–`×25`), automatically expanding moon orbits when needed to prevent clipping.
  - **Size Lineup**: Places all 18 bodies side by side along the X-axis at true 1:1 relative diameters.
- **Floating Origin & Logarithmic Depth Buffer**: Double-precision world coordinates are shifted relative to the camera focus every frame (`originWorld`), eliminating floating-point jitter and z-fighting across scales from lunar close-ups (~0.17 units) to Neptune (30+ AU).
- **Custom GLSL Shaders & Procedural Textures**:
  - Animated solar photosphere with granulation, sunspots, and limb darkening (`js/shaders.js`)
  - Dual-layer atmospheric scattering (outer halo + inner Fresnel/twilight terminator) for Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune, and Titan
  - Earth shader with night city lights, normal relief, and 3D-noise micro-wave ocean sun-glint (Schlick Fresnel)
  - Venus dual-layer sulfuric clouds & upper haze with 4.2-day retrograde super-rotation
  - Procedural Canvas textures (`js/textures.js`) for Cassini-calibrated Saturn rings (C, B, Cassini Division, A, Encke Gap, F), Uranus/Neptune, and 8 outer moons
- **Interactive HUD**: Quick view presets (Earth–Moon true distance, Inner Solar System, Full Solar System), time speed controls (paused, real-time `1×` up to `1 year/sec`), body inspector with live heliocentric/camera distances, and display toggles.

## Quick Start

ES Modules and texture loading require an HTTP server (opening `index.html` via `file://` will be blocked by browser CORS policy):

```bash
python3 -m http.server 8765
```

Then open `http://localhost:8765/` in your browser.

## Project Structure

```text
solarsys/
├── index.html          # Page layout, HUD panels, bottom dock, importmap
├── style.css           # HUD, responsive layout, and modal styles
├── js/
│   ├── main.js         # Renderer, scene, floating origin, camera tween, animation loop, UI
│   ├── solar-data.js   # Astronomical constants & J2000.0 data for 18 celestial bodies
│   ├── kepler.js       # Kepler equation solver, 3D coordinate transform, orbit sampling
│   ├── shaders.js      # Custom GLSL shaders (Sun, dual-layer atmospheres, Earth ocean/lights)
│   └── textures.js     # Public-domain texture loader & procedural Canvas texture generators
├── assets/textures/    # Local public-domain planetary & deep-sky maps (NASA/JPL/GSFC/USGS)
├── vendor/             # Local Three.js r170 & OrbitControls (zero CDN dependencies)
├── CREDITS.md          # Public-domain asset & library attributions
└── AGENT.md            # Developer & AI agent architecture guide
```

## Public Domain Assets & Credits

All planetary and deep-sky imagery is sourced from U.S. Government / NASA / JPL / USGS / GSFC **Public Domain** datasets or generated procedurally. Three.js (`r170`) is licensed under the MIT License. See [CREDITS.md](./CREDITS.md) for full details.

## AI-Generated Disclaimer

This project's code was generated entirely by AI (Vibe Coding) without line-by-line human audit. The code is provided "as is" without any guarantee of originality, security, or copyright cleanliness. Use at your own risk.

## License

The code in this project is released under the [0BSD (BSD Zero Clause License)](./LICENSE). Third-party libraries and public-domain datasets retain their respective terms as documented in [CREDITS.md](./CREDITS.md).
