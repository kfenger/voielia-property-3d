# v3: physically calibrated look (lighting, GI, shadows, AO, exposure)

Branch `v3`. Built on v2's WebGPURenderer + TSL architecture; walk controls, dollhouse, tour, time
slider and phone UI are unchanged. Rig code: `src/render/look.js`; post: `src/render/pipeline.js`.

## 1. Audit of v2 (measured, not guessed)

Grey-card test (18 % albedo, linear radiance from a float render target, no tone mapping),
13:00 on the model's date (sun elevation 22.2°, Kristiansand mid-October):

| | v2 | clear-sky target |
|---|---|---|
| ground-facing card, sun : shade | 3.4 : 1 | 3.6 : 1 |
| sun-facing wall, sun : shade | **4.0 : 1** | ~7–8 : 1 incl. ground bounce |
| sky fill on walls vs ground | walls **1.7×** higher | ≤ 1× |

Causes of **flat lighting**
1. Sky fill on vertical surfaces ~2× too strong: a hemisphere light (0.22) and an ambient light
   (0.045) on top of the environment, and an environment whose horizon and lower hemisphere were too
   bright (HDRI forest floor under the horizon at gain 0.85, ground disc ~3× physical radiance).
2. Unoccluded environment light indoors: rooms were lit like an open field; four RectAreaLight
   "windows" were added on top, so interiors were evenly bright and modelled nothing.
3. AO multiplied the **final** colour, darkening sun and lamps too, and was tuned to 0.45 m.

Causes of **shadow artifacts**
4. One 52 × 52 m shadow map: no shadows past ~26 m from the house (trees, neighbours), and the
   whole 52 m on one 2048² map = 2.5 cm texels with a fixed depth bias of -0.0004 over a 140 m depth
   range (≈ 5.6 cm of peter-panning at thin posts) plus a fixed 2.5 cm normal bias.

Causes of **blown / wrong exposure**
5. ACES Filmic with a fixed exposure: sunlit whites clip toward yellow-white, and ACES crushes the
   dark range (needs ~1.8× AgX's exposure there), so v2 needed ad-hoc night boosts.
6. Indoors a fixed 1.55× boost; nothing measured the scene.

Materials & camera
7. 132 materials outside physical PBR ranges (white paint at 0.93 linear albedo, half-metal 0.5
   metalness, near-black at 0.01). Glass: white albedo at 20 % coverage (milky veil) and 2.8× IBL.
8. Camera scale is right: eye 1.62 m, walk 1.35 m/s (run 2.4), doors 2.1 m, ceilings
   2.7 / 2.7 / 2.3 m. Vertical FOV 63° landscape (~96° horizontal on 16:9, real-estate wide) and 80°
   portrait (~42° horizontal on a phone) were kept.

## 2. What v3 changes

**Lighting & GI**
* One sun vector drives the sun light, sky model, shadows and the GI bake (tunable with
  *Solretning / Solhøyde*).
* Sky fill = sun irradiance × clear-sky DHI/DNI (Kasten–Young air mass, Meinel DNI, Haurwitz GHI).
  After every environment rebuild a white up-facing card is rendered with the new PMREM and the
  environment is scaled so its up-facing irradiance equals that target (`EnvCalibrator`).
* The visible sky uses the same scale (one sky: what you see is what lights the scene).
* Environment ground = albedo 0.11 × ground irradiance / π; HDRI band only above the horizon,
  hot sky gaps clipped at 1.5 (the HDRI's own sun at +44.6° is outside the band), gain from a
  foliage-albedo budget. No hemisphere/ambient light in daylight.
* **LightProbeGrid** (L2 SH) over the house: 1.25 m cells desktop (~1,350 probes), 2 m phones;
  direct pass at load, bounce passes progressively (desktop 2 bounces, phone 1). Inside the grid the
  probes **replace** environment diffuse and scale environment specular by probe sky-visibility, with a
  0.75-cell soft edge. Baked from a GI proxy (house merged into one vertex-coloured mesh, 457k → 59k
  triangles, + terrain patch + sky shell), so a bake is ~1 draw per cube face, not ~490.
  Re-bakes after the time slider or the style changes, spread over frames.
* The 4 RectAreaLight window fakes are removed on WebGPU (kept on the WebGL2 fallback, which cannot
  bake).

**Shadows**: `CSMShadowNode`, desktop 3 × 2048² to 200 m, phone 2 × 1024² to 90 m, cascade fade,
texel-snapped, **depth bias 0**, normal bias = 1.2 world texels per cascade. Cascades re-render only
when the camera or sun moved (cascade 0 every refit, 1 every 2nd, 2 every 4th).

**AO**: opaque depth/normal pre-pass → GTAO (0.9 m radius, 0.6 m thickness, 12 samples, half res)
→ edge-aware denoise → `builtinAOContext`: AO now scales **indirect light only** (sun, lamps, sky,
glass, windows untouched), faded to 1 between 60 and 140 m. Desktop only.

**Exposure & tone**: AgX, one tone map (`renderOutput`, `outputColorTransform = false`). Exposure
anchored at 1.7 for a scene median of 0.04 (≈ 85/255; sun-lit white wall ≈ 230/255, unclipped), then metered: 64 × 36
log-luminance, centre-weighted **median** (a room with big windows is exposed for the room; AgX keeps
the windows), highlights above +1 EV clipped in the meter, adaptation 1.4 s to
dark / 0.45 s to bright, up to 14× indoors by day, ~4× at night. Vignette 0.16, shadow-weighted grain.

**Materials**: dielectric albedo clamped to 0.025–0.85 linear, no half-metals, roughness ≥ 0.03
(re-applied after style changes). Glass: albedo 0.03, 1× IBL, 18 % coverage.

## 3. Tuning parameters

Press **L** (or open with `?tune=1`, e.g. on a phone) for the panel; values persist per browser.

| Parameter | URL | Meaning |
|---|---|---|
| Eksponering (EV) | `?ev=0.5` | offset on top of metered exposure |
| Kontaktskygge (AO) | `?ao=1.2` | AO^intensity (0 off, 1 physical) |
| Himmellys | `?sky=1` | sky fill × physical clear-sky value |
| Indirekte lys (GI) | `?gi=1` | probe-grid intensity |
| Solretning | `?sunaz=20` | rotate the sun (degrees) |
| Solhøyde | `?sunel=5` | raise/lower the sun (degrees) |

Debug views: `?view=clay` (18 % grey clay), `?view=gi` (clay, sun off: sky + GI only),
`?view=ao` (AO buffer), `?view=nopost` (tone map only).

## 4. Validation (WebGPU backend, fixed views, same camera for v2 and v3)

Grey card (18 %), linear radiance, no tone mapping:

| | v2 | v3 | clear-sky target |
|---|---|---|---|
| ground-facing sun : shade, 13:00 (sun 22°) | 3.4 | 3.34 | 3.6 |
| sun-facing wall sun : shade, 13:00 | 4.0 | 5.0 | ~7–8 |
| sun-facing wall sun : shade, 16:24 (sun 14°) | – | 6.4 | ~7–8 |
| uniform hemisphere + ambient fill (daylight) | 0.27 | 0 | 0 |

The remaining extra wall fill at midday is the sky model's circumsolar glow near the low sun.

Image metrics (`measure.py`, sRGB 0–255; *local* = median 8 × 8 luma std):

| view / region | v2 | v3 |
|---|---|---|
| exterior: sky clipped (top band) | 32 % | 0 % |
| exterior: local contrast, frame | 3.7 | 14.6 |
| living room: window view local contrast | 11.0 | 27.1 |
| living room: room median / p5 | 120 / 21 (flat) | 68 / 19 |
| TV room: room median / p5 | 138 / 56 (flat) | 92 / 30 |
| ceiling falloff (p75–p25), living room | 9 | 20 |
| clipped pixels, all interior views | 0 | 0 |

v3 interiors are exposed lower than v2's evenly over-lit rooms (light now falls off from the
windows), so their 8 × 8 surface contrast is lower than v2's (5.1 vs 8.3 in the living room);
*Eksponering* +0.5 EV brings it to v2's brightness if wanted.

Cost (measured on the CPU reference renderer, ~1000× slower than a GPU): GI proxy build 1.7 s CPU;
one full probe pass ≈ 16 s CPU per 200 probes, i.e. roughly 0.1–0.2 s per pass on a desktop GPU.
At load only the direct pass runs; bounces are spread over the following frames (64 probes/frame
desktop, 16 phone).

## 5. Known limits

* Reversed depth (`reversedDepthBuffer`) broke depth ordering against the sky in this scene with
  r187, so it is off (`?rdz` to test). AO is faded out by 140 m so far depth precision is not needed.
* GI is static between re-bakes; lamps are not baked (they move with the camera pool), so lamp light
  has no bounce. Probe cells (1.25 m) are wider than interior walls, so a little light can leak
  through thin partitions.
* The WebGL2 fallback has no GI bake (keeps v2's window lights) and no AO.
