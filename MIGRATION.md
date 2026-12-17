# v2: WebGPURenderer + TSL migration

> v3 (branch `v3`) adds the physically calibrated lighting/GI/shadow/AO/exposure rig: see `V3-LOOK.md`.

`v1` branch = the original single-file viewer (WebGLRenderer, EffectComposer, 16 MB `index.html`).
`v2-webgpu` branch = this version (three **r187**, `three/webgpu` + TSL), served on GitHub Pages.

Open `?webgl` to force WebGPURenderer's WebGL2 backend (Safari < 26, old Android, debugging).

## 1. Why v1 was heavy

Measured on the same camera view ("Utsiden", 1280×720, one frame incl. shadow update):

| | v1 | v2 |
|---|---|---|
| Draw calls / frame | **5,417** | **1,995** |
| Triangles / frame | **14.7 M** | **5.4 M** |
| Visible meshes | 2,019 (52 huge instanced) | 1,437 (806 small, culled instanced tiles) |
| Shadow casters | 853 | 650 |
| `index.html` | 16.3 MB (all base64) | 17 KB + cached asset files |
| Car model | 432 KB | 61 KB (Draco) |

Root causes, biggest first:

1. **Vegetation drawn in full every pass.** Each tree kind was ONE `InstancedMesh` with
   `frustumCulled = false`: ~38k instances / 5.1 M triangles were drawn in the main pass, the
   shadow pass *and* GTAO's extra normal pass, even trees behind the camera or 2 km away.
2. **GTAOPass rendered the whole scene a second time** (its own normal pass) → ~2× draw calls and
   triangles on desktop.
3. **~1,500 unmerged site meshes** (`siteW`: neighbours, fences, posts, stairs, cars). The new house
   was merged, the surroundings were not; each was a draw call in the main and shadow pass.
4. **Everything inlined as base64** (GLB, Draco decoder, 30+ textures, renders): +33 % size,
   no per-file HTTP caching, main-thread `atob` loops, 2048² canvas ground painted at start-up even
   when the photogrammetry ground replaced it.
5. **Shadow map**: 4096² PCFSoft on desktop (now 2048² PCF + `shadow.radius`, updated only when the
   sun moves via `sun.shadow.autoUpdate = false`).
6. Bloom pass ran at strength 0 in daylight.
7. Heavy assets still left (see §4): `b0_trim` in `site3d.glb` is 236k unwelded vertices / ~22 MB
   GPU memory, and the terrain mesh is 163k vertices.

The render loop itself was fine (single rAF, dt-clamped, adaptive pixel ratio); it is now
`renderer.setAnimationLoop()` as WebGPU requires.

## 2. What changed

* `src/app.js` – the v1 app ported to `three/webgpu`; bundled to `dist/app.js` with esbuild.
* `src/render/pipeline.js` – `RenderPipeline` (r183 name for PostProcessing): **one** MSAA scene
  pass with MRT (colour + packed normal + depth) → half-res **GTAO** + edge-aware denoise → bloom
  only while visible (night lights) → vignette/grain → **ACES Filmic** + sRGB in the output transform.
  Phones: no MSAA/AO, FXAA after tone mapping.
* `src/render/environment.js` – HDRI IBL: PMREM is baked from an env scene with the TSL `SkyMesh`
  (follows the time-of-day sun) **plus** a CC0 forest HDRI horizon band, so glass/lacquer reflect
  trees instead of an empty gradient. A fixed HDRI alone would contradict the animated sun.
* `src/render/materials.js` – v1's GLSL `onBeforeCompile` ground shader rewritten as TSL nodes
  (`colorNode` + derivative bump `normalNode`). WebGPU has no `onBeforeCompile`.
* `src/render/batching.js` – spatially tiled static batching of the site (80 m tiles keep culling).
* `src/assets.js` – one shared `GLTFLoader` + `DRACOLoader` + `KTX2Loader`
  (`detectSupport(renderer)` after `await renderer.init()`), JSON data as files, vegetation tiles
  with per-tile draw distance (near trees 260 m, far 650 m), low-poly far crowns.
* Sky: GLSL `Sky` → TSL `SkyMesh`. RectAreaLights: `RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init())`.

## 3. How the site is served

GitHub Pages serves `main` directly: `index.html` loads the pre-built `dist/app.js`, so nothing has to
be installed or run to publish. `src/` holds the readable source that `dist/app.js` is built from.

## 4. Asset optimization (done)

* **Textures → KTX2 (Basis Universal)**, 23 files, loaded by `AssetTextureLoader` in `src/assets.js`
  and transcoded on the GPU to BC7 / ASTC / ETC2 depending on the device. Originals stay as fallback.
  * colour maps: ETC1S (sRGB)
  * ground normal maps (grass, gravel, asphalt): ETC1S normal-map mode, smaller than the JPGs
  * masks, cut-out leaves, wood/tile normals, concrete normal: UASTC + Zstd
  * stored Y-flipped to match three's `flipY` UV convention; mipmaps pre-generated
  * GPU memory for these textures drops roughly 4–8× vs. decoded RGBA, and uploads no longer stall
* **Geometry**: `site3d.glb` was already Draco; `car.glb` is now Draco (432 → 61 KB).
* **Not simplified on purpose**: `b0_trim` (Voielia 1's window frames/trim, 236k triangles). Every
  triangle is flat-shaded with its own normals, so automatic welding/simplification removed nothing
  without visibly damaging the facade. It is one draw call and is culled with the rest, so the frame
  cost is small; only GPU memory (~22 MB) remains. A cleaner low-poly trim would have to be remodelled
  in Blender.

## 5. Notes / known limits

* Headless testing ran on SwiftShader (CPU); real FPS must be checked on a GPU device.
  The WebGL2 backend was visually verified identical to v1; WebGPU backend loads and renders
  without errors.
* WebGPU: Chrome/Edge 113+, Safari 26+, Firefox 141+ (Windows). Others fall back to WebGL2 automatically.

## 6. Fixes after first release (17 Dec)

* **Dollhouse / section cut**: WebGPURenderer ignores `material.clippingPlanes`; floors and roof now
  sit in a `ClippingGroup`, so the cut-away works again.
* **Day slider**: each sky update allocated a new environment texture, which forced every material to
  recompile (~90 shader compiles per hour of slider movement). The PMREM target is now reused;
  measured 0 compiles across a full day sweep.
* **Post-processing**: one fixed graph; bloom (dusk/night) and AO are switched by uniforms and their
  passes skipped when off, instead of rebuilding the graph (which made GTAO recompile at every
  dusk/dawn crossing). Everything compiles once behind the loading screen.
* **Frame cost** (CPU reference renderer, same view): lamp lights (8 point + 4 area) were evaluated on
  every pixel of the neighbourhood; the surroundings now only get sun/sky/ambient (−45 % frame cost).
  4× MSAA on the MRT pass replaced by FXAA (v1's composer had no MSAA). Shadow map re-renders while
  the sun moves are capped at 10/s. Result: 25 frames/min vs v1's 12 on the same test renderer.
* **Night brightness**: ACES needs ~1.8× AgX's exposure in the dark range; night exposure raised so
  night scenes look like v1. HDRI horizon band fades out at night (v1's moonlit dome lights the scene).
