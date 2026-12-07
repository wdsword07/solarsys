# AGENT.md — 3D 太阳系等比模拟 (True-Scale Solar System)

## 项目概述

基于 **Three.js r170** 的 3D 太阳系等比模拟网页应用：太阳、八大行星与 9 颗主要卫星（共 **18 个天体**）按 NASA/JPL **J2000.0 开普勒轨道根数**实时计算位置，支持真实 1:1 比例（距离与直径同比例）、天体等比放大、大小等比陈列三种模式。

- 纯原生 HTML / CSS / JavaScript（ES Modules），**无构建步骤、无包管理器、无框架、无测试框架**。
- 所有依赖与贴图**本地化**（`vendor/`、`assets/textures/`），运行时无外部网络请求。
- 界面语言为简体中文（zh-CN），天体名称中英并列。

## 运行与验证

```bash
python3 -m http.server 8765   # 必须在 HTTP 服务器下运行，file:// 无法加载 ES Modules 与贴图
```

访问 `http://localhost:8765/`。验证方式：打开页面检查渲染效果，并确认浏览器控制台无报错（`errors: []`）。

## 文件结构

| 路径 | 职责 |
| --- | --- |
| `index.html` | 页面骨架：HUD 面板、底部导航坞、时间控制、Credits 弹窗、importmap |
| `style.css` | HUD / 面板 / 弹窗样式（CSS 变量定义于 `:root`） |
| `js/solar-data.js` | 天体物理常量与 BODIES 数据（半径、扁率、轴倾角、自转周期、J2000 轨道根数、描述文案） |
| `js/kepler.js` | 开普勒方程牛顿迭代求解 + 轨道根数 → 3D 坐标转换 + 轨道线采样 |
| `js/textures.js` | 贴图加载（带程序化 fallback）与所有程序化 Canvas 纹理生成 |
| `js/shaders.js` | GLSL：太阳光球层动画、双层大气散射、地球昼夜灯光材质 |
| `js/main.js` | 渲染器、场景构建、浮动原点、相机补间、动画主循环、全部 UI 绑定（约 1355 行，核心文件） |
| `assets/textures/` | 公有领域行星/深空贴图（NASA 等），**不得替换为有版权素材** |
| `vendor/` | `three.module.min.js` 与 `jsm/` 附加组件（importmap 指向此处） |
| `CREDITS.md` | 公有领域资产出处说明 |

## 领域核心：单位与坐标

- **基准尺度：`1 scene unit = 10,000 km`**（`KM_PER_UNIT`），`1 AU = 14,959.787 units`（`AU_UNITS`）。
- **时间基准：J2000.0**（`J2000_MS` = 2000-01-01T12:00Z），全仿真统一使用「自 J2000 起的天数」`simDaysSinceJ2000` 推进。
- **坐标映射**：天文坐标（+Z 北、+X 春分点）→ Three.js（+Y 北）：`(x, y, z) = (xAstro, zAstro, -yAstro)`，见 `eccentricAnomalyTo3D()`。
- 所有物理参数必须保持真实比例；行星轨道用 `aAU`（AU），卫星轨道用 `aKm`（km），`computeOrbitPosition` 按字段存在性区分。外行星卫星通过 `orbit.frame === 'equatorial'` 标记其轨道基于母星赤道面（渲染与位置计算时按母星 `axialTiltDeg` 绕 Z 轴旋转至黄道面）。

## 关键架构：浮动原点 (Floating Origin)

场景尺度横跨月球近景（~0.17 units）到海王星（~45 万 units），必须依赖浮动原点防止浮点抖动：

1. 轨道位置以**双精度 JS 数字**算入 `bodyObjects[id].worldPos`（世界坐标），计算发生在 `updateBodyPhysicsAndPositions()`。
2. 渲染时所有物体位置 = `worldPos - originWorld`，`originWorld` 在 `animate()` 中每帧等于相机焦点 `focusWorld`（跟随被跟踪天体）。
3. 太阳点光源、太阳系/卫星轨道线组（`sunOrbitGroup`、`planetMoonOrbitGroups`）、深空天穹均需同步相对原点定位（`main.js` `animate()` 动画循环内）。
4. 修改任何定位逻辑时，**必须经过这条双精度 → 相对原点路径**，不要把世界坐标直接赋给 `mesh.position`。

其他必须保持的技术特性：

- `logarithmicDepthBuffer: true` —— 保证 30 AU 与行星表面深度无 z-fighting，自定义 ShaderMaterial 需包含 `#include <logdepthbuf_pars_vertex/fragment>` 与 `logdepthbuf_vertex/fragment`。
- 太阳 PointLight `decay = 0`，保证 30+ AU 外晨昏线仍然锐利。
- 相机补间（`flyToCameraPreset`/`selectBody`）使用 cubic ease，用户手动操作 `OrbitControls` 会取消补间（`controls.addEventListener('start')`）。
- 小行星带：2400 个 `InstancedMesh`，轨道周期按开普勒第三定律 `periodDays = aAU^1.5 × 365.256` 计算。
- 三种比例模式字符串常量：`'true' | 'boost' | 'lineup'`（`state.scaleMode`），模式切换入口 `setScaleMode()`。在 `boost` 模式下，若放大后的行星/光环与卫星轨道过近，会自动计算 `moonOrbitScale` 同步放大该行星的卫星轨道与 `planetMoonOrbitGroups`。

## 大气与着色器约定

- 有大气天体（金星、地球、火星、木星、土星、天王星、海王星、**土卫六泰坦**）采用**内外双层大气**：外层 BackSide 晕 + 内层 FrontSide 瑞利/晨昏线散射，逐天体参数在 `main.js` 的 `ATMO_PROFILES` 中配置（含气态巨行星扁率贴合）。
- 地球材质 `createEarthMaterial()` 在 `MeshPhongMaterial` 基础上通过 `onBeforeCompile` 注入了夜间城市灯光，以及基于 3D 噪声微波纹法线扰动的海洋太阳耀光（dual-lobe sun-glint）与 Schlick Fresnel 天空反射。
- 金星拥有双层云雾：底层硫酸云（4.2 地球日逆向超旋转）+ 上层半透明硫酸霾（`createVenusHazeTexture()`，24 地球日旋转）。
- 大气开关 `#toggle-atmo` 同时控制 `atmoGroup` 与云层 `cloudMesh` 的可见性。
- 程序化纹理全部为 Canvas 逐像素生成（土星环按 Cassini 径向剖面 C/B/卡西尼缝/A/恩克缝/F 环；天王星/海王星按 Voyager 2 标定色板；木卫一~四、土卫二/六、天卫三、海卫一按观测地貌特征生成），见 `textures.js`。

## 修改约定

- **UI 文案**：新增天体/按钮文字使用中文；天体数据字段参考 `solar-data.js` 中既有结构（`id/name/enName/symbol/type/color/radiusKm/oblateness/axialTiltDeg/rotationPeriodDays/retrogradeNote?/parent/orbit/rings?/tempDesc/massEarth/description/links?`）。新增行星需在 `BODIES` 与 `index.html` 底部导航坞 `[data-body]` 按钮登记，新增卫星需在 `BODIES` 与 `#moons-submenu` 卫星子菜单中登记。
- **素材许可**：仅允许**公有领域**资产（NASA / JPL / USGS / GSFC 等美国政府作品）或程序化生成。新素材必须在 `CREDITS.md` 与 `index.html` 内 Credits 弹窗**两处同步登记出处**。
- **新 Three.js 附加组件**：复制到 `vendor/jsm/` 并在 `index.html` 的 importmap 中登记路径，不得引入 CDN 依赖。
- **不要引入构建工具、npm、框架或任何运行时网络请求**。
- 新增着色器统一放 `js/shaders.js`，导出工厂函数；禁止内联大段 GLSL 到 `main.js`。
- 时间流速档位用 `data-speed` 按钮 + `state.timeSpeedDaysPerSec`（如实时 `0.00001157`、1 小时/秒 `0.0416667`、1 年/秒 `365.25`）。

## 已知注意点

- 金星 `axialTiltDeg: 177.36`（IAU 极向约定，表现为逆向自转），天王星 `97.77`（侧躺），云层超旋转周期 4.2 地球日 —— 均为真实天文值，不要"修正"。
- 轨道倾角/升交点经度/近日点幅角为 J2000.0 值，直接来自 NASA Planetary Fact Sheet / JPL SSD。
- 深空背景天穹按黄赤交角 `23.4393°` 对齐黄道面，且 `scale.set(-1,1,1)` 保持星图左右视差正确。
- 非聚焦卫星标注在相机距离母星超过 `Math.max(900, parentObj.visualRadius * 80)` 时自动隐藏；天体标注在自身聚焦且屏幕半径 >50px 时隐藏；`lineup` 模式下通过 `lineupStagger` 交错上下排布标注（`updateHUDLabels()`）。
- 视口宽度 `< 960px` 时右侧信息面板 `#inspector-panel` 默认折叠（除非用户手动点击过切换按钮）。
