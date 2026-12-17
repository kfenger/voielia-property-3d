// Voielia – nytt hus · 3D viewer, v2 (WebGPURenderer + TSL, three r187).
//
// This is the v1 application (which was a 2.7 MB esbuild bundle inlined into a 16 MB index.html)
// ported to three/webgpu. Rendering-specific code lives in ./render/*, asset loading in ./assets.js.
// Open with ?webgl to force the WebGL2 backend of WebGPURenderer for comparison.

import * as THREE from 'three/webgpu';
import {
	ACESFilmicToneMapping, AgXToneMapping, AmbientLight, ClippingGroup, BackSide, Box3, BoxGeometry, BufferAttribute, BufferGeometry,
	CanvasTexture, CapsuleGeometry, CatmullRomCurve3, CircleGeometry, ClampToEdgeWrapping, Clock, Color,
	ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Euler, ExtrudeGeometry,
	Float32BufferAttribute, Fog, FrontSide, Group, HemisphereLight, IcosahedronGeometry, InstancedMesh,
	LatheGeometry, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
	MeshStandardMaterial, MeshStandardNodeMaterial, NoColorSpace, Object3D, PCFShadowMap, PMREMGenerator,
	PerspectiveCamera, Plane, PlaneGeometry, PointLight, Points, PointsMaterial, Quaternion, Raycaster,
	RectAreaLight, RectAreaLightNode, RepeatWrapping, SRGBColorSpace, Scene, Shape, ShapeGeometry,
	SphereGeometry, Sprite, SpriteMaterial, TorusGeometry, TubeGeometry, Vector2, Vector3,
	WebGPURenderer
} from 'three/webgpu';
import { lights, min, positionWorld, texture, uniform, vec3, vec4 } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RectAreaLightTexturesLib } from 'three/addons/lights/RectAreaLightTexturesLib.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { FORCE_WEBGL, GLTF, VEG, initLoaders, preloadData, vegCull, AssetTextureLoader as TextureLoader } from './assets.js';
import { groundNodes } from './render/materials.js';
import { makeHdriBand } from './render/environment.js';
import { makePipeline } from './render/pipeline.js';
import { batchStatic, restrictLights } from './render/batching.js';
import { LOOK as TUNE, VIEW as DEBUG_VIEW, tuneSunDir, skyTarget, EnvCalibrator, ProbeGI, buildGIProxy, LightProbeGrid as LPG, SunShadows, AutoExposure, auditMaterials, tuningPanel } from './render/look.js';

await preloadData();

var CAR_SLOTS = [],
  FL = [0, 3, 6],
  CLEAR = [2.7, 2.7, 2.3],
  TOPS = [3, 6, 9.9],
  ROOF_PITCH = 6 * Math.PI / 180,
  ROOF_Z0 = 2.5,
  ROOF_Z1 = 12,
  CEIL3 = z => FL[2] + CLEAR[2] + Math.tan(ROOF_PITCH) * (Math.min(ROOF_Z1, Math.max(ROOF_Z0, z)) - ROOF_Z0);
var EXT_T = .3,
  INT_T = .1,
  renderer = new WebGPURenderer({
    antialias: !1, // AA is FXAA after the single tone map
    forceWebGL: FORCE_WEBGL,
    powerPreference: "high-performance",
    // v3: reversed float depth keeps far depth precise (no AO / shadow banding toward the horizon)
    reversedDepthBuffer: !FORCE_WEBGL && !!navigator.gpu && new URLSearchParams(location.search).has("rdz")
  });
await renderer.init();
initLoaders(renderer);
window.__backend = renderer.backend.isWebGPUBackend ? "webgpu" : "webgl2";
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !0;
renderer.shadowMap.type = PCFShadowMap; // PCFSoft is gone in WebGPURenderer; sun.shadow.radius still softens PCF
// v3: AgX keeps hue and detail into bright highlights (sunlit white walls, windows seen from inside);
// exposure is metered every frame by AutoExposure (centre-weighted median, anchor 1.7).
renderer.toneMapping = AgXToneMapping;
renderer.toneMappingExposure = 1.3;
document.body.prepend(renderer.domElement);
var MOBILE = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window && innerWidth < 1100;
MOBILE && document.body.classList.add("touch");
var TXS = MOBILE ? 512 : 1024,
  C = window.CONFIG || {},
  setT = (id, t) => {
    let el = document.getElementById(id);
    el && (el.textContent = t)
  };
document.title = `${C.projectName} \xB7 3D-visning`;
setT("w-name", C.projectName);
setT("w-tag", C.tagline);
setT("w-addr", C.address);
setT("w-price", C.price);
setT("hudname", C.projectName);
setT("c-name", C.agentName);
setT("c-role", C.agentTitle);
setT("c-phone", C.phone);
setT("c-about", `${C.projectName} \xB7 ${C.address}`);
{
  let tel = (C.phone || "").replace(/[^+0-9]/g, "");
  document.getElementById("c-call").href = `tel:${tel}`, document.getElementById("c-sms").href = `sms:${tel}`;
  let m = document.getElementById("c-mail");
  C.email ? m.href = `mailto:${C.email}?subject=${encodeURIComponent(C.projectName+" \u2013 "+C.address)}` : m.style.display = "none", document.getElementById("w-contact").innerHTML = "";
  let line = document.getElementById("w-contact");
  if (C.phone) {
    line.append(`Sp\xF8rsm\xE5l? ${C.agentName} \xB7 `);
    let a = document.createElement("a");
    a.href = `tel:${tel}`, a.textContent = C.phone, line.append(a)
  }
  if (C.price || document.querySelectorAll("#start .meta dt:nth-of-type(2), #w-price").forEach(e => e.style.display = "none"), !C.phone)
    for (let id of ["contactbtn", "tourcontact", "w-contact"]) {
      let e = document.getElementById(id);
      e && (e.style.display = "none")
    }
}
await new Promise(r => setTimeout(r, 40));
var scene = new Scene,
  camera = new PerspectiveCamera(70, innerWidth / innerHeight, .05, 3200);
camera.rotation.order = "YXZ";
var pmrem = new PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment, .04).texture;
scene.environmentIntensity = .5;
var SITE_TH = window.SITE_DATA.theta * Math.PI / 180,
  enuToWorld = (e, nn, up) => new Vector3(e * -Math.cos(SITE_TH) + nn * Math.sin(SITE_TH), up, e * Math.sin(SITE_TH) + nn * Math.cos(SITE_TH)),
  SOLAR = {
    lat: 58.109 * Math.PI / 180,
    decl: -9.6 * Math.PI / 180,
    offset: 1.225
  };

function solar(t) {
  let H = (t - SOLAR.offset - 12) * 15 * Math.PI / 180,
    {
      lat,
      decl
    } = SOLAR,
    sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H),
    el = Math.asin(sinEl),
    az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI,
    ce = Math.cos(el);
  return {
    el: el * 180 / Math.PI,
    az: az * 180 / Math.PI,
    dir: enuToWorld(Math.sin(az) * ce, Math.cos(az) * ce, Math.sin(el)).normalize()
  }
}
var sunDir = solar(13).dir,
  clampSky = s => {
    // TSL version of the old GLSL patch: scale the sky down and clamp the sun disc
    let base = s.material.colorNode;
    s.material.colorNode = vec4(min(base.rgb.mul(.62), vec3(14)), 1), s.material.needsUpdate = !0;
    s.cloudCoverage.value = .32, s.cloudDensity.value = .35, s.cloudSpeed.value = 1e-5;
  },
  sky = new SkyMesh;
sky.scale.setScalar(3e3);
clampSky(sky);
// SkyMesh exposes its uniforms as nodes with .value, so the old "uniforms" object keeps working
var su = sky;
su.turbidity.value = 4;
su.rayleigh.value = 1.4;
su.mieCoefficient.value = .004;
su.mieDirectionalG.value = .8;
su.sunPosition.value.copy(sunDir);
scene.add(sky);
scene.fog = new Fog(13621728, 150, 420);
var hemi = new HemisphereLight(14674421, 9075299, .55);
scene.add(hemi);
var amb = new AmbientLight(16774374, .16);
scene.add(amb);
var sun = new DirectionalLight(16770756, 4.4),
  houseC = new Vector3(4, 3, 8);
sun.position.copy(houseC).addScaledVector(sunDir, 70);
sun.target.position.copy(houseC);
sun.castShadow = !0;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, {
  left: -26,
  right: 26,
  top: 26,
  bottom: -26,
  near: 1,
  far: 140
});
sun.shadow.bias = -4e-4;
sun.shadow.normalBias = .025;
scene.add(sun, sun.target);

function rnd(seed) {
  let s = seed >>> 0;
  return () => (s = s * 1664525 + 1013904223 >>> 0) / 4294967296
}
var MAX_ANISO = Math.min(8, renderer.getMaxAnisotropy());

function toTex(canvas2, metres, srgb, whole) {
  let t = new CanvasTexture(canvas2);
  return t.wrapS = t.wrapT = RepeatWrapping, whole || t.repeat.set(1 / metres, 1 / metres), t.anisotropy = MAX_ANISO, srgb && (t.colorSpace = SRGBColorSpace), t
}

function makeTex(px2, metres, draw, opts = {}) {
  let c = document.createElement("canvas");
  c.width = c.height = px2;
  let g = c.getContext("2d");
  return draw(g, px2), toTex(c, metres, !opts.data, opts.whole)
}

function noise(g, px2, amt, seed = 1) {
  let r = rnd(seed),
    d = g.getImageData(0, 0, px2, px2),
    a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    let n = (r() - .5) * amt;
    a[i] += n, a[i + 1] += n, a[i + 2] += n
  }
  g.putImageData(d, 0, 0)
}
var hsl = (h, s, l) => `hsl(${h},${s}%,${l}%)`,
  NP = 256,
  NV = new Float32Array(NP * NP);
{
  let r = rnd(1234);
  for (let i = 0; i < NV.length; i++) NV[i] = r()
}
var pmod = (a, n) => (a % n + n) % n;

function vn(x, y, px2 = 256, py2 = px2) {
  let xi = Math.floor(x),
    yi = Math.floor(y),
    xf = x - xi,
    yf = y - yi,
    u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf),
    x0 = pmod(xi, px2) % NP,
    x1 = pmod(xi + 1, px2) % NP,
    y0 = pmod(yi, py2) % NP,
    y1 = pmod(yi + 1, py2) % NP,
    a = NV[y0 * NP + x0],
    b = NV[y0 * NP + x1],
    c = NV[y1 * NP + x0],
    d = NV[y1 * NP + x1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function fbm(x, y, oct = 4, px2 = 256, py2 = px2) {
  let s = 0,
    a = .5,
    f = 1,
    n = 0;
  for (let i = 0; i < oct; i++) s += a * vn(x * f, y * f, px2 * f, py2 * f), n += a, f *= 2, a *= .5;
  return s / n
}

function pixTex(px2, metres, fn, wantBump = !0, whole = !1) {
  let mk = () => {
      let c = document.createElement("canvas");
      c.width = c.height = px2;
      let g = c.getContext("2d");
      return [c, g, g.createImageData(px2, px2)]
    },
    [c1, g1, d1] = mk(),
    a1 = d1.data,
    c2, g2, d2, a2;
  wantBump && ([c2, g2, d2] = mk(), a2 = d2.data);
  let col = [0, 0, 0],
    b = [.5];
  for (let y = 0; y < px2; y++)
    for (let x = 0; x < px2; x++) {
      fn(x, y, col, b);
      let i = (y * px2 + x) * 4;
      if (a1[i] = col[0], a1[i + 1] = col[1], a1[i + 2] = col[2], a1[i + 3] = 255, wantBump) {
        let v = b[0] * 255;
        a2[i] = a2[i + 1] = a2[i + 2] = v, a2[i + 3] = 255
      }
    }
  return g1.putImageData(d1, 0, 0), wantBump && g2.putImageData(d2, 0, 0), {
    map: toTex(c1, metres, !0, whole),
    bump: wantBump ? toTex(c2, metres, !1, whole) : null
  }
}

function woodTex(px2, metres, plankW, minL, maxL, seed, seams = !0) {
  let r = rnd(seed),
    rows = Math.max(1, Math.round(metres / plankW)),
    rh = px2 / rows,
    rowsData = [];
  for (let j = 0; j < rows; j++) {
    let off = r() * px2,
      segs = [],
      tot = 0;
    do {
      let L = px2 * (minL + r() * (maxL - minL)) / metres;
      segs.push({
        s: tot,
        L,
        tone: .84 + r() * .24,
        a: r() * 90,
        b: r() * 90,
        k: .08 + r() * .06
      }), tot += L
    } while (tot < px2 * .98);
    let sc = px2 / tot,
      acc = 0;
    for (let s of segs) s.L *= sc, s.s = acc, acc += s.L;
    rowsData.push({
      off,
      segs
    })
  }
  let dark = [146, 104, 66],
    light = [240, 219, 188];
  return pixTex(px2, metres, (x, y, col, b) => {
    let j = Math.min(rows - 1, Math.floor(y / rh)),
      v = y - j * rh,
      row = rowsData[j],
      xx = (x - row.off + px2) % px2,
      seg = row.segs[0];
    for (let s of row.segs) xx >= s.s && (seg = s);
    let u = xx - seg.s,
      warp = fbm(u * .0045 + seg.a, v * .03 + seg.b, 3),
      t = v * seg.k + warp * 9 + seg.a,
      ring = Math.sin(t),
      r2 = Math.sin(t * 2.6 + warp * 5),
      streak = fbm(u * .02 + seg.b, v * .5 + seg.a, 3),
      pore = fbm(u * .25, v * 1.5, 1),
      g = .5 + .22 * ring * Math.abs(ring) + .08 * r2 + (streak - .5) * .65 - (pore > .78 ? .06 : 0);
    g = Math.max(0, Math.min(1, g));
    let k = seg.tone,
      bb = .62 + .3 * (g - .5);
    seams && (u < 1.7 || v < 1.4) && (k *= .5, bb = .08), col[0] = (dark[0] + (light[0] - dark[0]) * g) * k, col[1] = (dark[1] + (light[1] - dark[1]) * g) * k, col[2] = (dark[2] + (light[2] - dark[2]) * g) * k, b[0] = bb
  })
}

function marbleTex(px2, metres, bg, vein, vein2, sharp = 16) {
  return pixTex(px2, metres, (x, y, col, b) => {
    let X = x / px2,
      Y = y / px2,
      n = fbm(X * 4, Y * 4, 5, 4),
      n2 = fbm(X * 8, Y * 8, 4, 8),
      cl = fbm(X * 3, Y * 3, 4, 3),
      v1 = Math.pow(1 - Math.abs(Math.sin((X + Y * 2) * 2 * Math.PI + n * 9)), sharp),
      v2 = Math.pow(1 - Math.abs(Math.sin((X * 2 - Y) * 2 * Math.PI + n2 * 11)), sharp * 2.5) * .65,
      vv = Math.min(1, v1 + v2),
      sh = .94 + .12 * (cl - .5),
      m = n2;
    for (let i = 0; i < 3; i++) {
      let vc = vein[i] * (1 - m) + vein2[i] * m;
      col[i] = bg[i] * sh * (1 - vv) + vc * vv
    }
    b[0] = .5
  }, !1)
}
var TEX = {},
  TX = {},
  HOUSE_TEX = {
    oakWhiteP: "assets/tex/oakWhiteP.jpg",
    oakWhitePn: "assets/tex/oakWhitePn.jpg",
    oakNatP: "assets/tex/oakNatP.jpg",
    oakNatPn: "assets/tex/oakNatPn.jpg",
    oakSmokedP: "assets/tex/oakSmokedP.jpg",
    oakSmokedPn: "assets/tex/oakSmokedPn.jpg",
    tileLightP: "assets/tex/tileLightP.jpg",
    tileLightPn: "assets/tex/tileLightPn.jpg",
    tileDarkP: "assets/tex/tileDarkP.jpg",
    tileDarkPn: "assets/tex/tileLightPn.jpg"
  };

function loadHouseTex() {
  let L = new TextureLoader;
  for (let [k, v] of Object.entries(HOUSE_TEX)) {
    let t = L.load(v);
    t.wrapS = t.wrapT = RepeatWrapping, t.anisotropy = MAX_ANISO;
    let m = k.startsWith("oak") ? 2 : 1.2;
    t.repeat.set(1 / m, 1 / m), k.endsWith("n") || (t.colorSpace = SRGBColorSpace), TEX[k] = t
  }
}

function buildTextures() {
  let w = woodTex(TXS, 2.4, .2, .9, 2, 7);
  TEX.oakN = w.map, TEX.oakNb = w.bump, w = woodTex(TXS, 3, .27, 1.6, 2.9, 17), TEX.oakW = w.map, TEX.oakWb = w.bump, w = woodTex(512, 1, .25, 3, 4, 27, !1), TEX.veneer = w.map, TEX.veneerB = w.bump, TEX.marbleW = marbleTex(TXS, 2.2, [244, 242, 238], [120, 112, 104], [176, 150, 112]).map, TEX.marbleB = marbleTex(TXS, 2.2, [30, 30, 32], [205, 203, 198], [150, 146, 140], 22).map, TEX.marbleG = marbleTex(512, 1.6, [42, 70, 58], [186, 205, 190], [120, 150, 130], 18).map;
  let t = pixTex(512, 1.2, (x, y, col, b) => {
    let X = x / px512,
      Y = y / px512,
      band = fbm(X * 2, Y * 16, 4, 2, 16),
      pores = fbm(X * 24, Y * 72, 2, 24, 72),
      k = .86 + .24 * band,
      p = pores < .3;
    col[0] = 220 * k * (p ? .72 : 1), col[1] = 202 * k * (p ? .72 : 1), col[2] = 176 * k * (p ? .7 : 1), b[0] = p ? .15 : .6 + .1 * band
  });
  TEX.trav = t.map, TEX.travB = t.bump, t = pixTex(512, 1.5, (x, y, col, b) => {
    let X = x / px512,
      Y = y / px512,
      v = .9 + .12 * fbm(X * 3, Y * 3, 5, 3) + .035 * (fbm(X * 48, Y * 48, 2, 48) - .5);
    col[0] = col[1] = col[2] = 248 * v, b[0] = .5 + .2 * (v - .9)
  }), TEX.lime = t.map, TEX.limeB = t.bump, t = pixTex(512, 2, (x, y, col, b) => {
    let X = x / px512,
      Y = y / px512,
      v = .78 + .26 * fbm(X * 4, Y * 4, 5, 4) + .05 * (fbm(X * 64, Y * 64, 1, 64) - .5);
    col[0] = col[1] = col[2] = 236 * v, b[0] = .5 + .3 * (v - .8)
  }), TEX.cement = t.map, TEX.cementB = t.bump, t = pixTex(512, .8, (x, y, col, b) => {
    let X = x / px512,
      Y = y / px512,
      v = .95 + .05 * fbm(X * 12, Y * 12, 3, 12),
      s = fbm(X * 128, Y * 128, 1, 128),
      d = s > .83 ? .7 : s < .12 ? .86 : 1;
    col[0] = col[1] = 244 * v * d, col[2] = 240 * v * d, b[0] = .5
  }, !1), TEX.quartz = t.map, TEX.terrazzo = makeTex(512, .9, (g, p) => {
    g.fillStyle = "#e6e2da", g.fillRect(0, 0, p, p), noise(g, p, 10, 3);
    let r = rnd(77),
      cols = ["#8f8a83", "#c2785a", "#9aa58f", "#3b3b3b", "#d9c4a5", "#b7b2aa"];
    for (let i = 0; i < 900; i++) {
      let x = r() * p,
        y = r() * p,
        s = 2 + r() * (r() > .9 ? 12 : 6);
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      for (let [ox, oy] of [
          [0, 0],
          [p, 0],
          [-p, 0],
          [0, p],
          [0, -p]
        ]) {
        g.beginPath();
        let n = 5 + Math.floor(r() * 3);
        for (let k = 0; k < n; k++) {
          let a = k / n * Math.PI * 2,
            rr = s * (.6 + .4 * Math.sin(k * 2.3 + i));
          g.lineTo(x + ox + Math.cos(a) * rr, y + oy + Math.sin(a) * rr)
        }
        g.fill()
      }
    }
  }), TEX.zellige = makeTex(512, 1.2, (g, p) => {
    let s = p / 12,
      r = rnd(5);
    g.fillStyle = "#d6d2ca", g.fillRect(0, 0, p, p);
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 12; j++) {
        let l = 88 + (r() - .5) * 12,
          x = i * s + 1.5,
          y = j * s + 1.5,
          gr = g.createRadialGradient(x + s * (.3 + r() * .4), y + s * (.3 + r() * .4), 2, x + s / 2, y + s / 2, s * .8);
        gr.addColorStop(0, `hsl(40,8%,${l+6}%)`), gr.addColorStop(1, `hsl(40,8%,${l-6}%)`), g.fillStyle = gr, g.fillRect(x, y, s - 3, s - 3)
      }
    noise(g, p, 6, 6)
  }), TEX.tileL = makeTex(512, 1.2, (g, p) => {
    g.fillStyle = "#e9e7e3", g.fillRect(0, 0, p, p), noise(g, p, 12, 9), g.fillStyle = "rgba(80,80,80,.5)";
    for (let k of [0, p / 2]) g.fillRect(k, 0, 1.5, p), g.fillRect(0, k, p, 1.5)
  }), TEX.tileV = makeTex(512, .9, (g, p) => {
    let r = rnd(12),
      nx = 12,
      ny = 3,
      sx = p / nx,
      sy = p / ny;
    g.fillStyle = "#cfccc6", g.fillRect(0, 0, p, p);
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) g.fillStyle = `hsl(40,6%,${86+(r()-.5)*8}%)`, g.fillRect(i * sx + 1.5, j * sy + 1.5, sx - 3, sy - 3);
    noise(g, p, 6, 13)
  }), TEX.plaster = makeTex(256, 2, (g, p) => {
    g.fillStyle = "#f4f2ee", g.fillRect(0, 0, p, p), noise(g, p, 7, 11)
  });
  let fab = (metres, f) => pixTex(256, metres, (x, y, col, b) => {
    let v = f(x / 256, y / 256);
    col[0] = col[1] = col[2] = 200 + 55 * v, b[0] = v
  });
  t = fab(.05, (X, Y) => .5 + .35 * Math.sin(X * Math.PI * 32) * Math.sin(Y * Math.PI * 32) + .25 * (fbm(X * 64, Y * 64, 1, 64) - .5)), TEX.weave = t.map, TEX.weaveB = t.bump, t = fab(.12, (X, Y) => Math.pow(fbm(X * 28, Y * 28, 3, 28), 1.5) * 1.4), TEX.boucle = t.map, TEX.boucleB = t.bump, t = fab(.18, (X, Y) => .5 + .5 * Math.sin((Y * 10 + Math.abs(X * 20 % 1 - .5) * .9) * 2 * Math.PI)), TEX.knit = t.map, TEX.knitB = t.bump, t = fab(.25, (X, Y) => .5 + .6 * (fbm(X * 4, Y * 96, 2, 4, 96) - .5) + .6 * (fbm(X * 96, Y * 4, 2, 96, 4) - .5)), TEX.linen = t.map, TEX.linenB = t.bump, t = fab(.35, (X, Y) => .55 + .5 * (fbm(X * 24, Y * 24, 4, 24) - .5) - .25 * Math.pow(1 - Math.abs(Math.sin((X * 3 + Y) * 2 * Math.PI + fbm(X * 6, Y * 6, 3, 6) * 6)), 30)), TEX.leather = t.map, TEX.leatherB = t.bump, TEX.white = makeTex(4, 1, (g, p) => {
    g.fillStyle = "#fff", g.fillRect(0, 0, p, p)
  }), TEX.flat = makeTex(4, 1, (g, p) => {
    g.fillStyle = "#808080", g.fillRect(0, 0, p, p)
  }, {
    data: !0
  }), buildRugs(), buildArt()
}
var px512 = 512;

function rugCanvas(draw, seed) {
  return makeTex(512, 1, (g, p) => {
    draw(g, p, rnd(seed)), noise(g, p, 18, seed)
  }, {
    whole: !0
  })
}

function buildRugs() {
  let lattice = (bg, ln) => (g, p, r) => {
      g.fillStyle = bg, g.fillRect(0, 0, p, p), g.strokeStyle = ln, g.lineWidth = 5, g.lineCap = "round";
      let n = 5,
        s = p / n;
      for (let i = -1; i <= n; i++)
        for (let j = 0; j <= n * 2; j++) {
          let x = i * s + j % 2 * s / 2,
            y = j * s / 2;
          g.beginPath(), g.moveTo(x + (r() - .5) * 6, y - s / 2), g.lineTo(x + s / 2 + (r() - .5) * 6, y), g.lineTo(x + (r() - .5) * 6, y + s / 2), g.stroke()
        }
      g.strokeStyle = ln, g.lineWidth = 3, g.strokeRect(14, 14, p - 28, p - 28)
    },
    stripes = (cols, n) => (g, p, r) => {
      let s = p / n;
      for (let i = 0; i < n; i++) g.fillStyle = cols[i % cols.length], g.fillRect(0, i * s, p, s + 1)
    },
    jute = (c1, c2, border) => (g, p, r) => {
      g.fillStyle = c1, g.fillRect(0, 0, p, p);
      for (let y = 0; y < p; y += 6)
        for (let x = 0; x < p; x += 6) g.fillStyle = (x + y) / 6 % 2 ? c2 : c1, g.fillRect(x, y, 6, 3);
      border && (g.strokeStyle = border, g.lineWidth = 16, g.strokeRect(8, 8, p - 16, p - 16))
    },
    blocks = cols => (g, p, r) => {
      g.fillStyle = cols[0], g.fillRect(0, 0, p, p);
      for (let i = 0; i < 9; i++) {
        g.fillStyle = cols[1 + i % (cols.length - 1)], g.globalAlpha = .85;
        let x = r() * p * .8,
          y = r() * p * .8;
        g.fillRect(x, y, p * (.15 + r() * .35), p * (.1 + r() * .3))
      }
      g.globalAlpha = 1
    },
    vintage = (bg, b1, b2, med, motif) => (g, p, r) => {
      g.fillStyle = bg, g.fillRect(0, 0, p, p);
      for (let [inset, c, wd] of [
          [10, b1, 26],
          [44, b2, 12],
          [62, b1, 6]
        ]) g.strokeStyle = c, g.lineWidth = wd, g.strokeRect(inset, inset, p - inset * 2, p - inset * 2);
      g.save(), g.translate(p / 2, p / 2);
      for (let [s, c] of [
          [150, b1],
          [118, med],
          [82, b2],
          [48, bg],
          [26, med]
        ]) g.fillStyle = c, g.beginPath(), g.moveTo(0, -s), g.lineTo(s * .7, 0), g.lineTo(0, s), g.lineTo(-s * .7, 0), g.closePath(), g.fill();
      g.restore(), g.fillStyle = motif;
      for (let i = 0; i < 70; i++) {
        let x = 80 + r() * (p - 160),
          y = 80 + r() * (p - 160);
        Math.hypot(x - p / 2, y - p / 2) < 170 || (g.save(), g.translate(x, y), g.rotate(Math.PI / 4), g.fillRect(-5, -5, 10, 10), g.restore())
      }
      for (let i = 0; i < 40; i++) g.fillStyle = `rgba(255,240,220,${r()*.12})`, g.beginPath(), g.ellipse(r() * p, r() * p, 30 + r() * 80, 10 + r() * 30, r() * 3, 0, 7), g.fill()
    };
  TEX.rug = {
    scandi: [rugCanvas(lattice("#ece6da", "#3a3836"), 1), rugCanvas(stripes(["#e9e4da", "#d6d0c4", "#e9e4da", "#cfc8ba"], 14), 2), rugCanvas(jute("#c8ae86", "#b89b72", "#e8e1d4"), 3), rugCanvas(jute("#cdb48c", "#bda27a"), 4)],
    modern: [rugCanvas(blocks(["#6a6866", "#4a4947", "#8d8a85", "#2f2f2f", "#a39e96"]), 5), rugCanvas(jute("#5b5a58", "#535250", "#d9d4cb"), 6), rugCanvas(stripes(["#1f1f1f", "#e7e2d9"], 22), 7), rugCanvas(jute("#3c3c3c", "#333333"), 8)],
    luxury: [rugCanvas(vintage("#9b4a32", "#2f3f5a", "#c99a55", "#e3cfa8", "#2f3f5a"), 9), rugCanvas(vintage("#d8b9a8", "#8a6a5c", "#efe1d2", "#b58a74", "#7d5f52"), 10), rugCanvas(vintage("#7a5634", "#56603e", "#c7a26a", "#b5774a", "#3e4630"), 11), rugCanvas(vintage("#b0745a", "#4b4a3c", "#d9b98a", "#e6d3b4", "#4b4a3c"), 12)]
  }
}

function buildArt() {
  let mk = (fn, seed) => makeTex(512, 1, (g, p) => fn(g, p, rnd(seed)), {
      whole: !0
    }),
    scandi = i => (g, p, r) => {
      let pal = ["#c96f4a", "#d8b48a", "#8f9c84", "#2f3a3a", "#e8c9a8", "#b88a6a"];
      if (g.fillStyle = ["#f1ebe0", "#ece4d6", "#f4efe6"][i % 3], g.fillRect(0, 0, p, p), i % 4 === 0)
        for (let k = 0; k < 3; k++) g.fillStyle = pal[(i + k) % pal.length], g.beginPath(), g.arc(p * (.3 + k * .2), p * .62, p * (.26 - k * .05), Math.PI, 0), g.lineTo(p * (.3 + k * .2) + p * (.26 - k * .05), p * .85), g.lineTo(p * (.3 + k * .2) - p * (.26 - k * .05), p * .85), g.fill();
      else if (i % 4 === 1) g.fillStyle = pal[i % 6], g.beginPath(), g.arc(p * .5, p * .4, p * .2, 0, 7), g.fill(), g.fillStyle = pal[(i + 2) % 6], g.fillRect(0, p * .62, p, p * .38), g.fillStyle = pal[(i + 3) % 6], g.fillRect(0, p * .78, p, p * .22);
      else if (i % 4 === 2) {
        g.strokeStyle = "#2b2b2b", g.lineWidth = 3, g.beginPath();
        let x = p * .2,
          y = p * .5;
        g.moveTo(x, y);
        for (let k = 0; k < 9; k++) g.bezierCurveTo(x + r() * 120 - 40, y + r() * 160 - 80, x + r() * 120 - 20, y + r() * 160 - 80, x = p * (.2 + r() * .6), y = p * (.2 + r() * .6));
        g.stroke()
      } else
        for (let k = 0; k < 5; k++) g.fillStyle = pal[(i + k) % 6], g.beginPath(), g.ellipse(p * (.25 + r() * .5), p * (.25 + r() * .5), p * (.08 + r() * .14), p * (.05 + r() * .12), r() * 3, 0, 7), g.fill();
      noise(g, p, 10, i + 40)
    },
    modern = i => (g, p, r) => {
      let bg = ["#f2f1ee", "#141414", "#d9d6d0"][i % 3],
        fg = bg === "#141414" ? "#f2f1ee" : "#141414";
      if (g.fillStyle = bg, g.fillRect(0, 0, p, p), i % 4 === 0) g.fillStyle = fg, g.beginPath(), g.arc(p / 2, p / 2, p * .3, 0, 7), g.fill(), g.fillStyle = "#b5482f", g.fillRect(p * .5, p * .2, p * .06, p * .6);
      else if (i % 4 === 1) {
        g.fillStyle = fg;
        for (let k = 0; k < 7; k++) g.fillRect(p * .12 + k * p * .11, p * (.15 + r() * .3), p * .05, p * (.3 + r() * .4))
      } else if (i % 4 === 2) g.strokeStyle = fg, g.lineWidth = 30, g.lineCap = "round", g.beginPath(), g.moveTo(p * .15, p * .7), g.bezierCurveTo(p * .35, p * .1, p * .6, p * .95, p * .85, p * .3), g.stroke();
      else {
        let gr = g.createLinearGradient(0, 0, 0, p);
        gr.addColorStop(0, "#2c3a4a"), gr.addColorStop(1, "#c9c5bd"), g.fillStyle = gr, g.fillRect(p * .1, p * .1, p * .8, p * .8)
      }
      noise(g, p, 8, i + 70)
    },
    luxury = i => (g, p, r) => {
      let grounds = ["#6e2b23", "#c49a62", "#2e3b33", "#e6d6bf", "#8a5a3c", "#3b2a24"];
      g.fillStyle = grounds[i % 6], g.fillRect(0, 0, p, p);
      let strokes = ["#e9d8b8", "#b5482f", "#1f1a17", "#d7b16a", "#8e9c7c", "#f3ece0"];
      for (let k = 0; k < 14; k++) {
        g.strokeStyle = strokes[(i + k) % 6], g.globalAlpha = .35 + r() * .5, g.lineWidth = 10 + r() * 50, g.lineCap = "round", g.beginPath();
        let x = r() * p,
          y = r() * p;
        g.moveTo(x, y), g.quadraticCurveTo(r() * p, r() * p, r() * p, r() * p), g.stroke()
      }
      g.globalAlpha = 1;
      for (let k = 0; k < 60; k++) g.fillStyle = `rgba(214,174,92,${.5+r()*.5})`, g.fillRect(r() * p, r() * p, 2 + r() * 10, 2 + r() * 10);
      noise(g, p, 14, i + 99)
    };
  TEX.art = {
    scandi: [],
    modern: [],
    luxury: []
  };
  for (let i = 0; i < 12; i++) TEX.art.scandi.push(mk(scandi(i), 200 + i)), TEX.art.modern.push(mk(modern(i), 300 + i)), TEX.art.luxury.push(mk(luxury(i), 400 + i))
}
buildTextures();
loadHouseTex();
TX.clad = makeTex(512, 1.2, (g, p) => {
  let r = rnd(21),
    n = 8,
    w = p / n;
  for (let i = 0; i < n; i++) {
    g.fillStyle = hsl(24, 11, 19 + r() * 7), g.fillRect(i * w, 0, w, p);
    for (let k = 0; k < 40; k++) {
      g.strokeStyle = `rgba(${r()<.5?"255,240,220":"0,0,0"},${.03+r()*.05})`, g.lineWidth = 1 + r() * 2;
      let x0 = i * w + r() * w;
      g.beginPath(), g.moveTo(x0, 0), g.bezierCurveTo(x0 + (r() - .5) * 8, p * .33, x0 + (r() - .5) * 8, p * .66, x0 + (r() - .5) * 6, p), g.stroke()
    }
    g.strokeStyle = "rgba(0,0,0,.25)";
    for (let k = 0; k < 6; k++) {
      let x = i * w + r() * w;
      g.beginPath(), g.moveTo(x, 0), g.lineTo(x + (r() - .5) * 4, p), g.stroke()
    }
    g.fillStyle = "rgba(0,0,0,.6)", g.fillRect(i * w, 0, 3, p)
  }
  noise(g, p, 12, 4)
});
TX.concrete = makeTex(512, 2.5, (g, p) => {
  g.fillStyle = "#9d9a94", g.fillRect(0, 0, p, p), noise(g, p, 30, 8)
});
TX.epoxy = makeTex(512, 2.5, (g, p) => {
  g.fillStyle = "#a7aaad", g.fillRect(0, 0, p, p), noise(g, p, 10, 12);
  let r = rnd(13);
  for (let i = 0; i < 2500; i++) g.fillStyle = r() > .5 ? "#5b5f63" : "#e6e8ea", g.fillRect(r() * p, r() * p, 1.5, 1.5)
});
TX.deck = makeTex(512, 1.4, (g, p) => {
  let r = rnd(31),
    n = 10,
    h = p / n;
  for (let i = 0; i < n; i++) g.fillStyle = hsl(30, 14, 38 + r() * 8), g.fillRect(0, i * h, p, h), g.fillStyle = "rgba(0,0,0,.55)", g.fillRect(0, i * h, p, 3);
  noise(g, p, 18, 32)
});
TX.grass = makeTex(512, 3, (g, p) => {
  g.fillStyle = "#5d6e36", g.fillRect(0, 0, p, p);
  let r = rnd(41);
  for (let i = 0; i < 9e3; i++) {
    g.strokeStyle = hsl(70 + r() * 30, 35 + r() * 20, 22 + r() * 22);
    let x = r() * p,
      y = r() * p;
    g.beginPath(), g.moveTo(x, y), g.lineTo(x + (r() - .5) * 3, y - 3 - r() * 5), g.stroke()
  }
});
TX.asphalt = makeTex(512, 3, (g, p) => {
  g.fillStyle = "#3d3e40", g.fillRect(0, 0, p, p), noise(g, p, 40, 51)
});
TX.paving = makeTex(512, 1.2, (g, p) => {
  g.fillStyle = "#55524e", g.fillRect(0, 0, p, p);
  let r = rnd(61),
    n = 3,
    s = p / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) g.fillStyle = hsl(30, 4, 52 + (r() - .5) * 8), g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
  noise(g, p, 10, 62)
});
TX.dirt = makeTex(512, 4, (g, p) => {
  g.fillStyle = "#4f4234", g.fillRect(0, 0, p, p), noise(g, p, 45, 71)
});
var M = o => new MeshStandardMaterial(o),
  P = o => new MeshPhysicalMaterial(o);
TX.cladB = makeTex(512, 1.2, (g, p) => {
  g.fillStyle = "#909090", g.fillRect(0, 0, p, p);
  let w = p / 8;
  for (let i = 0; i < 8; i++) g.fillStyle = "#202020", g.fillRect(i * w, 0, 5, p), g.fillStyle = "#b0b0b0", g.fillRect(i * w + 6, 0, 3, p);
  noise(g, p, 25, 31)
}, {
  data: !0
});
var MAT = {
    ceiling: M({
      color: 16250611,
      roughness: .95
    }),
    clad: M({
      map: TX.clad,
      bumpMap: TX.cladB,
      bumpScale: 1.4,
      roughness: .78
    }),
    concrete: M({
      map: TX.concrete,
      roughness: .9
    }),
    epoxy: M({
      map: TX.epoxy,
      roughness: .35
    }),
    deck: M({
      map: TX.deck,
      roughness: .8
    }),
    grass: M({
      map: TX.grass,
      roughness: 1
    }),
    asphalt: M({
      map: TX.asphalt,
      roughness: .95
    }),
    paving: M({
      map: TX.paving,
      roughness: .85
    }),
    dirt: M({
      map: TX.dirt,
      roughness: 1
    }),
    slabEdge: M({
      color: 7828333,
      roughness: .9
    }),
    roofTop: M({
      color: 3882303,
      roughness: .9
    }),
    frame: M({
      color: 1974049,
      roughness: .42,
      metalness: .5
    }),
    trim: M({
      color: 15987438,
      roughness: .42
    }),
    cap: M({
      color: 2500135,
      roughness: .95
    }),
    alu: M({
      color: 9343380,
      roughness: .35,
      metalness: .85
    }),
    glass: P({
      color: 14675698,
      roughness: .04,
      transparent: !0,
      opacity: .16,
      envMapIntensity: 1.6,
      depthWrite: !1
    }),
    glassware: M({
      color: 16777215,
      roughness: .08,
      metalness: .1,
      transparent: !0,
      opacity: .3,
      envMapIntensity: 2.2,
      depthWrite: !1
    }),
    doorWhite: M({
      color: 15921387,
      roughness: .5
    }),
    doorExt: M({
      color: 2763564,
      roughness: .5
    }),
    white: M({
      color: 16053231,
      roughness: .45
    }),
    porcelain: P({
      color: 16514042,
      roughness: .12,
      clearcoat: .6
    }),
    steel: M({
      color: 13224909,
      roughness: .25,
      metalness: .9
    }),
    chrome: M({
      color: 16777215,
      roughness: .06,
      metalness: 1
    }),
    mirror: M({
      color: 16777215,
      roughness: .02,
      metalness: 1,
      envMapIntensity: 1.5
    }),
    black: M({
      color: 1776412,
      roughness: .5,
      metalness: .2
    }),
    blackMetal: M({
      color: 1447446,
      roughness: .38,
      metalness: .6
    }),
    brass: M({
      color: 13214299,
      roughness: .28,
      metalness: 1
    }),
    oakFix: M({
      map: TEX.veneer,
      bumpMap: TEX.veneerB,
      color: 15783600,
      roughness: .5
    }),
    smoked: M({
      map: TEX.veneer,
      bumpMap: TEX.veneerB,
      color: 7034952,
      roughness: .45
    }),
    walnutFix: M({
      map: TEX.veneer,
      bumpMap: TEX.veneerB,
      color: 8016438,
      roughness: .42
    }),
    trav: M({
      map: TEX.trav,
      bumpMap: TEX.travB,
      roughness: .6
    }),
    marbleW: P({
      map: TEX.marbleW,
      roughness: .18,
      clearcoat: .3
    }),
    marbleB: P({
      map: TEX.marbleB,
      roughness: .2,
      clearcoat: .3
    }),
    opal: M({
      color: 16774890,
      emissive: 16768174,
      emissiveIntensity: 1.1,
      roughness: .4
    }),
    domeWhite: M({
      color: 16184560,
      roughness: .55,
      side: DoubleSide
    }),
    sheepskin: P({
      map: TEX.boucle,
      bumpMap: TEX.boucleB,
      bumpScale: 3,
      color: 15986404,
      roughness: 1,
      sheen: .6,
      sheenColor: 16777215
    }),
    screen: M({
      color: 723981,
      roughness: .12,
      metalness: .3
    }),
    ovenGlass: M({
      color: 1052946,
      roughness: .08,
      metalness: .5
    }),
    bulb: M({
      color: 16777215,
      emissive: 16769712,
      emissiveIntensity: 2.5
    }),
    flame: M({
      color: 16765066,
      emissive: 16752704,
      emissiveIntensity: 3
    }),
    water: P({
      color: 12375001,
      roughness: .03,
      transparent: !0,
      opacity: .7
    }),
    soil: M({
      color: 3812386,
      roughness: 1
    }),
    stem: M({
      color: 5982774,
      roughness: .9
    }),
    leafA: M({
      color: 4155956,
      roughness: .55,
      side: DoubleSide
    }),
    leafB: M({
      color: 3102e3,
      roughness: .55,
      side: DoubleSide
    }),
    leafOlive: M({
      color: 9083512,
      roughness: .7,
      side: DoubleSide
    }),
    leafEuc: M({
      color: 8362636,
      roughness: .7,
      side: DoubleSide
    }),
    fruit: [14715436, 14271050, 9417290, 12071466].map(c => P({
      color: c,
      roughness: .35,
      clearcoat: .4
    })),
    bloom: [15853272, 15251878, 14272416].map(c => M({
      color: c,
      roughness: .8
    })),
    bread: M({
      color: 12157511,
      roughness: .9
    }),
    amber: P({
      color: 10119714,
      roughness: .05,
      transparent: !0,
      opacity: .75
    }),
    book: [8080186, 4086379, 13481610, 6187850, 2829099, 11117466, 15130836, 9191212].map(c => M({
      color: c,
      roughness: .8
    })),
    carBody: P({
      color: 5333099,
      roughness: .25,
      metalness: .6,
      clearcoat: 1
    }),
    tyre: M({
      color: 1381653,
      roughness: .9
    }),
    birch: M({
      color: 15328991,
      roughness: .8
    }),
    foliage: [14263098, 13208108, 12085290, 10133578].map(c => M({
      color: c,
      roughness: .9
    })),
    neighbour: M({
      color: 9149091,
      roughness: .8
    }),
    neighbourRoof: M({
      color: 5913395,
      roughness: .8
    }),
    stoveBlack: M({
      color: 1447446,
      roughness: .6,
      metalness: .3
    }),
    fire: M({
      color: 16751164,
      emissive: 16742938,
      emissiveIntensity: 2
    }),
    outdoorFab: P({
      map: TEX.weave,
      bumpMap: TEX.weaveB,
      color: 14209734,
      roughness: 1,
      sheen: .3
    }),
    teak: M({
      map: TEX.veneer,
      color: 10779218,
      roughness: .7
    }),
    basket: M({
      map: TEX.knit,
      bumpMap: TEX.knitB,
      bumpScale: 3,
      color: 12096614,
      roughness: 1
    })
  },
  SLOT_NAMES = ["floor", "wall", "wetFloor", "wetWall", "wcWall", "hallFloor", "kFront", "kIsland", "counter", "backsplash", "metal", "wood", "woodDark", "tableTop", "wardrobe", "sofa", "accent", "cushionA", "cushionB", "throw", "duvet", "sheet", "bedFrame", "chairSeat", "towel", "pot", "ceramic", "shade", "curtain", "artFrame", "rugMain", "rugBed", "rugRunner", "rugDining"],
  SLOT = {},
  FABRIC_SLOTS = new Set(["sofa", "accent", "cushionA", "cushionB", "throw", "duvet", "sheet", "bedFrame", "chairSeat", "towel", "curtain"]);
for (let n of SLOT_NAMES) SLOT[n] = P({
  color: 16777215,
  roughness: .8,
  map: TEX.white,
  sheen: FABRIC_SLOTS.has(n) ? .01 : 0,
  side: n === "curtain" ? DoubleSide : FrontSide
}), SLOT[n].userData.fab = FABRIC_SLOTS.has(n);
var ART_N = 12;
SLOT.art = Array.from({
  length: ART_N
}, () => M({
  color: 16777215,
  roughness: .85,
  map: TEX.white
}));
var fabric = (c, map = "weave", extra = {}) => ({
    c,
    map,
    bump: map + "B",
    bs: 2,
    r: .95,
    sheen: .35,
    ...extra
  }),
  STYLES = {
    scandi: {
      name: "Nordisk lys",
      light: 16768174,
      floor: {
        c: 16777215,
        map: "oakWhiteP",
        nm: "oakWhitePn",
        ns: .55,
        r: .42,
        cc: .06
      },
      wall: {
        c: 16052973,
        map: "plaster",
        r: .95
      },
      wetFloor: {
        c: 16777215,
        map: "tileLightP",
        nm: "tileLightPn",
        ns: .5,
        r: .38
      },
      wetWall: {
        c: 16052974,
        map: "tileLightP",
        nm: "tileLightPn",
        ns: .4,
        r: .3,
        cc: .15
      },
      wcWall: {
        c: 11122851,
        map: "zellige",
        r: .12,
        cc: .4
      },
      hallFloor: {
        c: 16777215,
        map: "tileLightP",
        nm: "tileLightPn",
        ns: .5,
        r: .4
      },
      kFront: {
        c: 15921387,
        r: .6
      },
      kIsland: {
        c: 15849650,
        map: "veneer",
        bump: "veneerB",
        r: .5
      },
      counter: {
        c: 16777215,
        map: "quartz",
        r: .25
      },
      backsplash: {
        c: 16250094,
        map: "zellige",
        r: .12,
        cc: .4
      },
      metal: {
        c: 1907997,
        r: .45,
        m: .5
      },
      wood: {
        c: 15783084,
        map: "veneer",
        bump: "veneerB",
        r: .5
      },
      woodDark: {
        c: 15124380,
        map: "veneer",
        bump: "veneerB",
        r: .5
      },
      tableTop: {
        c: 15783084,
        map: "veneer",
        bump: "veneerB",
        r: .45
      },
      wardrobe: {
        c: 15921387,
        r: .6
      },
      sofa: fabric(14866889, "boucle", {
        bs: 3
      }),
      accent: fabric(15986404, "boucle", {
        bs: 4,
        sheen: .6
      }),
      cushionA: fabric(10135182, "linen"),
      cushionB: fabric(13804380, "knit", {
        bs: 3
      }),
      throw: fabric(15656922, "knit", {
        bs: 4
      }),
      duvet: fabric(15195339, "linen"),
      sheet: fabric(16513782, "linen"),
      bedFrame: {
        c: 15783084,
        map: "veneer",
        bump: "veneerB",
        r: .5
      },
      chairSeat: fabric(14271386, "knit", {
        bs: 3
      }),
      towel: fabric(15920612, "boucle", {
        bs: 3
      }),
      pot: {
        c: 12876373,
        r: .85
      },
      ceramic: {
        c: 15921128,
        r: .75
      },
      shade: {
        c: 16513007,
        map: "linen",
        r: .9,
        e: 16767392,
        ei: .45
      },
      curtain: fabric(16513265, "linen", {
        sheen: .2
      }),
      artFrame: {
        c: 15783084,
        map: "veneer",
        r: .5
      },
      rugMain: {
        rug: 0
      },
      rugBed: {
        rug: 1
      },
      rugRunner: {
        rug: 2
      },
      rugDining: {
        rug: 3
      }
    },
    modern: {
      name: "Moderne norsk",
      light: 16769728,
      floor: {
        c: 16777215,
        map: "oakSmokedP",
        nm: "oakSmokedPn",
        ns: .6,
        r: .38,
        cc: .1
      },
      wall: {
        c: 15131354,
        map: "plaster",
        r: .92
      },
      wetFloor: {
        c: 16777215,
        map: "tileDarkP",
        nm: "tileDarkPn",
        ns: .5,
        r: .42
      },
      wetWall: {
        c: 11841963,
        map: "cement",
        bump: "cementB",
        r: .55
      },
      wcWall: {
        c: 2829100,
        map: "tileV",
        r: .2,
        cc: .4
      },
      hallFloor: {
        c: 16777215,
        map: "tileDarkP",
        nm: "tileDarkPn",
        ns: .5,
        r: .45
      },
      kFront: {
        c: 3092787,
        r: .62
      },
      kIsland: {
        c: 7034952,
        map: "veneer",
        bump: "veneerB",
        r: .45
      },
      counter: {
        c: 16777215,
        map: "marbleB",
        r: .18,
        cc: .4
      },
      backsplash: {
        c: 16777215,
        map: "marbleB",
        r: .18,
        cc: .4
      },
      metal: {
        c: 1973791,
        r: .4,
        m: .6
      },
      wood: {
        c: 7034952,
        map: "veneer",
        bump: "veneerB",
        r: .45
      },
      woodDark: {
        c: 2762276,
        map: "veneer",
        bump: "veneerB",
        r: .5
      },
      tableTop: {
        c: 6179903,
        map: "veneer",
        bump: "veneerB",
        r: .4
      },
      wardrobe: {
        c: 7034952,
        map: "veneer",
        bump: "veneerB",
        r: .45
      },
      sofa: fabric(7171178, "weave"),
      accent: {
        c: 10115634,
        map: "leather",
        bump: "leatherB",
        bs: 1.5,
        r: .5,
        sheen: .05,
        cc: .15
      },
      cushionA: fabric(2763306, "weave"),
      cushionB: fabric(12170669, "boucle", {
        bs: 3
      }),
      throw: fabric(3815994, "knit", {
        bs: 4
      }),
      duvet: fabric(16185076, "linen"),
      sheet: fabric(14276820, "linen"),
      bedFrame: fabric(3881529, "weave"),
      chairSeat: {
        c: 2762019,
        map: "leather",
        bump: "leatherB",
        bs: 1.5,
        r: .45,
        cc: .15
      },
      towel: fabric(10131604, "boucle", {
        bs: 3
      }),
      pot: {
        c: 2763306,
        r: .7
      },
      ceramic: {
        c: 9407623,
        r: .65
      },
      shade: {
        c: 15789802,
        map: "linen",
        r: .9,
        e: 16770240,
        ei: .35
      },
      curtain: fabric(13223874, "linen", {
        sheen: .2
      }),
      artFrame: {
        c: 1381653,
        r: .4,
        m: .3
      },
      rugMain: {
        rug: 0
      },
      rugBed: {
        rug: 1
      },
      rugRunner: {
        rug: 2
      },
      rugDining: {
        rug: 3
      }
    },
    luxury: {
      name: "Varm nordisk",
      light: 16763788,
      floor: {
        c: 16777215,
        map: "oakNatP",
        nm: "oakNatPn",
        ns: .6,
        r: .4,
        cc: .08
      },
      wall: {
        c: 15327442,
        map: "lime",
        bump: "limeB",
        bs: 1.5,
        r: .95
      },
      wetFloor: {
        c: 9673103,
        map: "tileDarkP",
        nm: "tileDarkPn",
        ns: .7,
        r: .6
      },
      wetWall: {
        c: 16777215,
        map: "marbleW",
        r: .15,
        cc: .5
      },
      wcWall: {
        c: 16777215,
        map: "marbleG",
        r: .15,
        cc: .5
      },
      hallFloor: {
        c: 9673103,
        map: "tileDarkP",
        nm: "tileDarkPn",
        ns: .7,
        r: .6
      },
      kFront: {
        c: 5201486,
        r: .55,
        cc: .1
      },
      kIsland: {
        c: 8016438,
        map: "veneer",
        bump: "veneerB",
        r: .4
      },
      counter: {
        c: 16777215,
        map: "marbleW",
        r: .15,
        cc: .5
      },
      backsplash: {
        c: 16777215,
        map: "marbleW",
        r: .15,
        cc: .5
      },
      metal: {
        c: 13805666,
        r: .28,
        m: 1
      },
      wood: {
        c: 9068094,
        map: "veneer",
        bump: "veneerB",
        r: .4
      },
      woodDark: {
        c: 6176040,
        map: "veneer",
        bump: "veneerB",
        r: .4,
        cc: .2
      },
      tableTop: {
        c: 12159582,
        map: "veneer",
        bump: "veneerB",
        r: .45
      },
      wardrobe: {
        c: 12159582,
        map: "veneer",
        bump: "veneerB",
        r: .45
      },
      sofa: fabric(15656664, "boucle", {
        bs: 3,
        sheen: .5
      }),
      accent: {
        c: 10637615,
        r: .9,
        sheen: 1,
        sheenC: 15769712,
        map: "white"
      },
      cushionA: {
        c: 6056510,
        r: .9,
        sheen: 1,
        sheenC: 12109968
      },
      cushionB: {
        c: 12882238,
        r: .9,
        sheen: 1,
        sheenC: 15912838
      },
      throw: fabric(12884588, "knit", {
        bs: 4,
        sheen: .6
      }),
      duvet: {
        c: 15985630,
        r: .6,
        sheen: .8,
        sheenC: 16777215
      },
      sheet: {
        c: 15260870,
        r: .6,
        sheen: .8,
        sheenC: 16774368
      },
      bedFrame: {
        c: 10257780,
        r: .9,
        sheen: 1,
        sheenC: 15258304
      },
      chairSeat: {
        c: 4544575,
        r: .9,
        sheen: 1,
        sheenC: 11059352
      },
      towel: fabric(15919833, "boucle", {
        bs: 3
      }),
      pot: {
        c: 14272425,
        map: "trav",
        bump: "travB",
        r: .6
      },
      ceramic: {
        c: 15721680,
        r: .3,
        cc: .6
      },
      shade: {
        c: 16050127,
        map: "linen",
        r: .9,
        e: 16764812,
        ei: .55
      },
      curtain: fabric(15391942, "linen", {
        sheen: .4
      }),
      artFrame: {
        c: 13805666,
        r: .3,
        m: 1
      },
      rugMain: {
        rug: 0
      },
      rugBed: {
        rug: 1
      },
      rugRunner: {
        rug: 2
      },
      rugDining: {
        rug: 3
      }
    }
  };

function meterUV(geo, w, h, d) {
  let uv = geo.attributes.uv,
    per = uv.count / 6,
    dims = [
      [d, h],
      [d, h],
      [w, d],
      [w, d],
      [w, h],
      [w, h]
    ];
  for (let f = 0; f < 6; f++)
    for (let j = 0; j < per; j++) {
      let i = f * per + j;
      uv.setXY(i, uv.getX(i) * dims[f][0], uv.getY(i) * dims[f][1])
    }
  return uv.needsUpdate = !0, geo
}
var levelGroups = [new Group, new Group, new Group],
  roofGroup = new Group,
  siteGroup = new Group,
  HM = new Group;
scene.add(HM);
HM.add(...levelGroups, roofGroup, siteGroup);
var colliders = [],
  walkables = [],
  floorPick = [],
  labels = [
    [],
    [],
    []
  ];

function addCollider(minX, maxX, minY, maxY, minZ, maxZ) {
  colliders.push({
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ
  })
}

function colRect(x0, z0, x1, z1, y0, y1) {
  addCollider(Math.min(x0, x1), Math.max(x0, x1), y0, y1, Math.min(z0, z1), Math.max(z0, z1))
}

function mesh(geo, mat, parent, {
  cast = !0,
  recv = !0
} = {}) {
  let m = new Mesh(geo, mat);
  return m.castShadow = cast, m.receiveShadow = recv, parent.add(m), m
}

function boxMM(parent, x0, y0, z0, x1, y1, z1, mat, opt = {}) {
  let w = x1 - x0,
    h = y1 - y0,
    d = z1 - z0,
    m = mesh(meterUV(new BoxGeometry(w, h, d), w, h, d), mat, parent, opt);
  return m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), opt.collide && addCollider(x0, x1, y0, y1, z0, z1), m
}

function fbox(parent, cx, y, cz, w, h, d, mat, collide = !1) {
  let m = boxMM(parent, cx - w / 2, y, cz - d / 2, cx + w / 2, y + h, cz + d / 2, mat, {
    collide
  });
  return Math.max(w, h, d) < .12 && (m.castShadow = !1), m
}

function cyl(parent, cx, y, cz, rt, rb, h, mat, seg = 24) {
  let m = mesh(new CylinderGeometry(rt, rb, h, seg), mat, parent);
  return m.position.set(cx, y + h / 2, cz), Math.max(rt, rb) * 2 < .1 && h < .3 && (m.castShadow = !1), m
}

function soft(parent, cx, y, cz, w, h, d, mat, r = .04, seg = 3) {
  r = Math.max(.002, Math.min(r, w / 2 - .001, h / 2 - .001, d / 2 - .001));
  let m = mesh(meterUV(new RoundedBoxGeometry(w, h, d, seg, r), w, h, d), mat, parent);
  return m.position.set(cx, y + h / 2, cz), m
}

function sphere(parent, x, y, z, r, mat, sx = 1, sy = 1, sz = 1, seg = 16) {
  let m = mesh(new SphereGeometry(r, seg, Math.max(6, seg * .6 | 0)), mat, parent);
  return m.position.set(x, y, z), m.scale.set(sx, sy, sz), r < .06 && (m.castShadow = !1), m
}
var FRONT_ROT = {
  "+z": 0,
  "-z": Math.PI,
  "+x": Math.PI / 2,
  "-x": -Math.PI / 2
};

function grp(parent, cx, y, cz, front = "+z") {
  let g = new Group;
  return g.position.set(cx, y, cz), g.rotation.y = FRONT_ROT[front], parent.add(g), g
}

function place(parent, x0, z0, x1, z1, y, front) {
  let g = grp(parent, (x0 + x1) / 2, y, (z0 + z1) / 2, front),
    alongX = front[1] === "z";
  return {
    g,
    w: alongX ? x1 - x0 : z1 - z0,
    d: alongX ? z1 - z0 : x1 - x0
  }
}
var STYLE_KEYS = ["scandi", "modern", "luxury"],
  VARIANTS = [];

function variant(parent, fn) {
  for (let k of STYLE_KEYS) {
    let g = new Group;
    g.userData.style = k, parent.add(g), fn(g, k), VARIANTS.push(g)
  }
}
var EN = {
    "Hybel \u2013 bad": "Bad",
    "Hybel \u2013 sov 1": "Soverom 1",
    "Hybel \u2013 sov 2": "Soverom 2",
    "Hybel \u2013 stue / kj\xF8kken": "Stue og kj\xF8kken",
    "Hybel \u2013 bod": "Bod",
    Trapp: "Trapp",
    "Entr\xE9 / garderobe": "Entr\xE9",
    Vaskerom: "Vaskerom",
    "Bod / garasje": "Bod",
    Garasje: "Garasje",
    Soverom: "Soverom",
    WC: "Gjeste-WC",
    "Kj\xF8kken / spisestue": "Kj\xF8kken og spisestue",
    Spisestue: "Spisestue",
    Stue: "Stue",
    Veranda: "Veranda",
    Takterrasse: "Takterrasse",
    Hovedsoverom: "Hovedsoverom",
    Bad: "Bad",
    Gang: "Gang",
    "TV-stue": "TV-stue"
  },
  nf = (v, d = 1) => v.toFixed(d).replace(".", ","),
  enName = n => EN[n] || n,
  FLOOR_MATS = [];

function floorMatFor(L, mat) {
  if (![SLOT.floor, SLOT.wetFloor, SLOT.hallFloor].includes(mat)) return mat;
  let f = FLOOR_MATS.find(f2 => f2.src === mat && f2.L === L);
  return f || (f = {
    src: mat,
    L,
    mat: mat.clone()
  }, FLOOR_MATS.push(f)), f.mat
}
var ROOMS = [
  [],
  [],
  []
];

function room(L, name, x0, z0, x1, z1, floorMat, wallMat, extra = {}) {
  let r = {
    L,
    name,
    x0,
    z0,
    x1,
    z1,
    floorMat,
    wallMat,
    ...extra
  };
  return ROOMS[L].push(r), r
}

function roomAt(L, x, z) {
  for (let r of ROOMS[L])
    if (x > r.x0 - .001 && x < r.x1 + .001 && z > r.z0 - .001 && z < r.z1 + .001) return r;
  return null
}

function buildFloors(L) {
  for (let r of ROOMS[L]) {
    let top = FL[L],
      th = L === 0 ? .2 : .3,
      y0 = top - th,
      w = r.x1 - r.x0,
      d = r.z1 - r.z0,
      geo = meterUV(new BoxGeometry(w, th, d), w, th, d),
      mats = [MAT.slabEdge, MAT.slabEdge, floorMatFor(L, r.floorMat), MAT.ceiling, MAT.slabEdge, MAT.slabEdge],
      m = mesh(geo, mats, levelGroups[L]);
    m.position.set((r.x0 + r.x1) / 2, y0 + th / 2, (r.z0 + r.z1) / 2), m.userData = {
      level: L,
      room: r
    }, r.noWalk || walkables.push(m), floorPick.push(m), !r.outdoor && !r.noLabel && addLabel(L, enName(r.name), (r.x0 + r.x1) / 2, top + 1.2, (r.z0 + r.z1) / 2)
  }
}
var capGroups = [new Group, new Group, new Group];
capGroups.forEach(g => {
  g.visible = !1, HM.add(g)
});
var CUT = L => FL[L] + CLEAR[L] - .03;

function wall(L, dir, c, s0, s1, opts = {}) {
  let g = levelGroups[L],
    ext = opts.ext || null,
    t = ext ? EXT_T : opts.t || INT_T,
    y0 = opts.y0 ?? (ext ? L === 0 ? -.2 : FL[L] - .3 : FL[L]),
    y1 = opts.y1 ?? (ext ? TOPS[L] : FL[L] + (L === 2 ? 3.45 : CLEAR[L])),
    n0, n1;
  ext === "+" ? (n0 = c, n1 = c + t) : ext === "-" ? (n0 = c - t, n1 = c) : (n0 = c - t / 2, n1 = c + t / 2);
  let ops = (opts.open || []).slice().sort((p, q) => p.a - q.a),
    piece = (a, b, ya, yb) => {
      if (b - a < .001 || yb - ya < .001) return;
      let [x0, x1, z0, z1] = dir === "x" ? [a, b, n0, n1] : [n0, n1, a, b], w = x1 - x0, h = yb - ya, d = z1 - z0, geo = meterUV(new BoxGeometry(w, h, d), w, h, d), mats = [SLOT.wall, SLOT.wall, SLOT.wall, SLOT.wall, SLOT.wall, SLOT.wall], cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, faceMat = (px2, pz2, outward) => {
        let r = roomAt(L, px2, pz2);
        return r && !r.outdoor ? r.wallMat || SLOT.wall : ext && outward || r && r.outdoor ? MAT.clad : SLOT.wall
      };
      dir === "x" ? (mats[4] = faceMat(cx, z1 + .06, ext === "+"), mats[5] = faceMat(cx, z0 - .06, ext === "-"), ext && (mats[0] = mats[1] = MAT.clad)) : (mats[0] = faceMat(x1 + .06, cz, ext === "+"), mats[1] = faceMat(x0 - .06, cz, ext === "-"), ext && (mats[4] = mats[5] = MAT.clad)), mesh(geo, mats, g).position.set(cx, (ya + yb) / 2, cz), addCollider(x0, x1, ya, yb, z0, z1);
      let fl = FL[L];
      if (ya <= fl + .01 && yb > fl + .1)
        for (let side of [1, -1]) {
          let nFace = dir === "x" ? side > 0 ? z1 : z0 : side > 0 ? x1 : x0,
            r = dir === "x" ? roomAt(L, cx, nFace + side * .06) : roomAt(L, nFace + side * .06, cz);
          if (!r || r.outdoor || r.wallMat && r.wallMat !== SLOT.wall) continue;
          let nA = nFace,
            nB = nFace + side * .014;
          dir === "x" ? boxMM(g, x0, fl, Math.min(nA, nB), x1, fl + .075, Math.max(nA, nB), MAT.trim, {
            cast: !1
          }) : boxMM(g, Math.min(nA, nB), fl, z0, Math.max(nA, nB), fl + .075, z1, MAT.trim, {
            cast: !1
          })
        }
      let cut = CUT(L);
      ya < cut && yb > cut && boxMM(capGroups[L], x0, cut - .005, z0, x1, cut, z1, MAT.cap, {
        cast: !1
      })
    },
    cur = s0;
  for (let o of ops) {
    piece(cur, o.a, y0, y1);
    let fl = FL[L],
      oy0 = fl + (o.sill ?? 0),
      oy1 = fl + (o.head ?? 2.1);
    piece(o.a, o.b, y0, oy0), piece(o.a, o.b, oy1, y1), fillOpening(L, dir, c, n0, n1, o, oy0, oy1, ext), cur = o.b
  }
  piece(cur, s1, y0, y1)
}
var windowAnchors = [];

function fillOpening(L, dir, c, n0, n1, o, oy0, oy1, ext = null) {
  let g = levelGroups[L],
    mid = (n0 + n1) / 2,
    w = o.b - o.a,
    h = oy1 - oy0,
    fw = .06,
    at = (s, n) => dir === "x" ? [s, n] : [n, s],
    frameBox = (a, b, ya, yb, nn0, nn1, mat, opt = {
      cast: !0
    }) => {
      let [x0, z0] = at(a, nn0), [x1, z1] = at(b, nn1);
      return boxMM(g, Math.min(x0, x1), ya, Math.min(z0, z1), Math.max(x0, x1), yb, Math.max(z0, z1), mat, opt)
    },
    inSide = ext === "+" ? -1 : ext === "-" ? 1 : o.inside || 1,
    inFace = inSide > 0 ? n1 : n0,
    outFace = inSide > 0 ? n0 : n1;
  if (o.kind === "window" || o.kind === "fixed" || o.kind === "glassdoor") {
    let sa = (o.a + o.b) / 2,
      ya = (oy0 + oy1) / 2,
      [px2, pz2] = at(sa, inFace + inSide * .03),
      nrm = dir === "x" ? new Vector3(0, 0, inSide) : new Vector3(inSide, 0, 0),
      room2 = dir === "x" ? roomAt(L, sa, inFace + inSide * .4) : roomAt(L, inFace + inSide * .4, sa);
    windowAnchors.push({
      L,
      p: new Vector3(px2, ya, pz2),
      n: nrm,
      w: w - .1,
      h: h - .1,
      room: room2,
      outward: nrm.clone().negate()
    })
  }
  if (o.kind === "window" || o.kind === "fixed") {
    let fm = outFace + (inFace - outFace) * .35,
      f0 = fm - .045,
      f1 = fm + .045;
    frameBox(o.a, o.a + fw, oy0, oy1, f0, f1, MAT.frame), frameBox(o.b - fw, o.b, oy0, oy1, f0, f1, MAT.frame), frameBox(o.a, o.b, oy0, oy0 + fw, f0, f1, MAT.frame), frameBox(o.a, o.b, oy1 - fw, oy1, f0, f1, MAT.frame);
    let parts = w > 1.7 ? Math.ceil(w / 1.4) : 1;
    for (let i = 1; i < parts; i++) {
      let sx = o.a + w * i / parts;
      frameBox(sx - .03, sx + .03, oy0, oy1, f0, f1, MAT.frame)
    }
    for (let i = 0; i < parts; i++) {
      let a = o.a + w * i / parts + (i ? .03 : fw),
        b = o.a + w * (i + 1) / parts - (i < parts - 1 ? .03 : fw);
      frameBox(a, b, oy0 + fw, oy0 + fw + .02, f0 - .01, f1 + .01, MAT.frame, {
        cast: !1
      }), frameBox(a, b, oy1 - fw - .02, oy1 - fw, f0 - .01, f1 + .01, MAT.frame, {
        cast: !1
      })
    }
    let gl = frameBox(o.a + fw, o.b - fw, oy0 + fw, oy1 - fw, fm - .008, fm + .008, MAT.glass, {
      cast: !1,
      recv: !1
    });
    if (gl.renderOrder = 2, o.sill > .2) {
      let s0 = inSide > 0 ? f1 : inFace - .03,
        s1 = inSide > 0 ? inFace + .03 : f0;
      frameBox(o.a - .03, o.b + .03, oy0 - .025, oy0, Math.min(s0, s1), Math.max(s0, s1), MAT.trim)
    }
    if (ext) {
      let e0 = inSide > 0 ? outFace - .05 : f1,
        e1 = inSide > 0 ? f0 : outFace + .05;
      frameBox(o.a - .02, o.b + .02, oy0 - .03, oy0 - .005, Math.min(e0, e1), Math.max(e0, e1), MAT.alu)
    }
    let [x0, z0] = at(o.a, mid - .03), [x1, z1] = at(o.b, mid + .03);
    addCollider(Math.min(x0, x1), Math.max(x0, x1), oy0, oy1, Math.min(z0, z1), Math.max(z0, z1))
  }
  if (o.kind === "door" || o.kind === "extdoor" || o.kind === "glassdoor") {
    let interior = o.kind === "door",
      cm = interior ? MAT.trim : MAT.frame,
      cw = interior ? .07 : .05,
      cp = interior ? .014 : .008;
    frameBox(o.a - .02, o.a, oy0, oy1 + .02, n0, n1, cm), frameBox(o.b, o.b + .02, oy0, oy1 + .02, n0, n1, cm), frameBox(o.a - .02, o.b + .02, oy1, oy1 + .02, n0, n1, cm);
    for (let [fa, fb] of [
        [n0 - cp, n0],
        [n1, n1 + cp]
      ]) frameBox(o.a - cw, o.a, oy0, oy1 + cw, fa, fb, cm), frameBox(o.b, o.b + cw, oy0, oy1 + cw, fa, fb, cm), frameBox(o.a - cw, o.b + cw, oy1, oy1 + cw, fa, fb, cm);
    frameBox(o.a, o.b, oy0, oy0 + .008, n0, n1, interior ? MAT.oakFix : MAT.alu, {
      cast: !1
    });
    let lw = w - .02,
      hingeS = o.hinge === "b" ? o.b - .025 : o.a + .025,
      sw = o.swing || 1,
      face = sw > 0 ? n1 : n0,
      s0 = hingeS - .02,
      s1 = hingeS + .02,
      nA = face + sw * .005,
      nB = face + sw * lw,
      [x0, z0] = at(s0, Math.min(nA, nB)),
      [x1, z1] = at(s1, Math.max(nA, nB)),
      lm = interior ? MAT.doorWhite : o.kind === "extdoor" ? MAT.doorExt : MAT.frame,
      leaf2 = boxMM(g, Math.min(x0, x1), oy0 + .008, Math.min(z0, z1), Math.max(x0, x1), oy1 - .004, Math.max(z0, z1), o.kind === "glassdoor" ? MAT.glass : lm);
    if (o.kind === "glassdoor") {
      leaf2.castShadow = !1, leaf2.renderOrder = 2;
      let [ex0, ez0] = at(s0 - .005, nB - sw * .06), [ex1, ez1] = at(s1 + .005, nB);
      boxMM(g, Math.min(ex0, ex1), oy0 + .01, Math.min(ez0, ez1), Math.max(ex0, ex1), oy1 - .01, Math.max(ez0, ez1), MAT.frame);
      let [hx0, hz0] = at(s0 - .005, nA), [hx1, hz1] = at(s1 + .005, nA + sw * .06);
      boxMM(g, Math.min(hx0, hx1), oy0 + .01, Math.min(hz0, hz1), Math.max(hx0, hx1), oy1 - .01, Math.max(hz0, hz1), MAT.frame);
      let [fx0, fz0] = at(s0 - .005, Math.min(nA, nB)), [fx1, fz1] = at(s1 + .005, Math.max(nA, nB));
      boxMM(g, Math.min(fx0, fx1), oy0 + .01, Math.min(fz0, fz1), Math.max(fx0, fx1), oy0 + .12, Math.max(fz0, fz1), MAT.frame), boxMM(g, Math.min(fx0, fx1), oy1 - .08, Math.min(fz0, fz1), Math.max(fx0, fx1), oy1 - .01, Math.max(fz0, fz1), MAT.frame)
    }
    for (let hy of [.22, h - .25, h / 2]) {
      let [kx, kz] = at(hingeS, face + sw * .01);
      cyl(g, kx, oy0 + hy, kz, .009, .009, .1, interior ? MAT.steel : MAT.black, 10)
    }
    let hw = interior ? MAT.steel : MAT.black,
      hn = face + sw * (lw - .07);
    for (let side of [-1, 1]) {
      let [rx, rz] = at(hingeS + side * .026, hn), rose = mesh(new CylinderGeometry(.026, .026, .01, 18), hw, g, {
        cast: !1
      });
      dir === "x" ? rose.rotation.z = Math.PI / 2 : rose.rotation.x = Math.PI / 2, rose.position.set(rx, oy0 + 1, rz);
      let sL = hingeS + side * .045,
        nL0 = Math.min(hn, hn - sw * .13),
        nL1 = Math.max(hn, hn - sw * .13);
      dir === "x" ? boxMM(g, sL - .009, oy0 + .991, nL0, sL + .009, oy0 + 1.009, nL1, hw, {
        cast: !1
      }) : boxMM(g, nL0, oy0 + .991, sL - .009, nL1, oy0 + 1.009, sL + .009, hw, {
        cast: !1
      })
    }
  }
  if (o.kind === "garage") {
    let [x0, z0] = at(o.a, n0 - .2), [x1, z1] = at(o.b, n0 - .2 - 2.2);
    boxMM(g, Math.min(x0, x1), oy1 - .05, Math.min(z0, z1), Math.max(x0, x1), oy1, Math.max(z0, z1), MAT.trim), frameBox(o.a - .05, o.a, FL[L], oy1, n0 - .08, n0, MAT.alu), frameBox(o.b, o.b + .05, FL[L], oy1, n0 - .08, n0, MAT.alu)
  }
}

function railing(L, x0, z0, x1, z1, y = FL[L], h = 1) {
  let g = levelGroups[L],
    minX = Math.min(x0, x1) - (x0 === x1 ? .02 : 0),
    maxX = Math.max(x0, x1) + (x0 === x1 ? .02 : 0),
    minZ = Math.min(z0, z1) - (z0 === z1 ? .02 : 0),
    maxZ = Math.max(z0, z1) + (z0 === z1 ? .02 : 0),
    gl = boxMM(g, minX, y + .05, minZ, maxX, y + h - .04, maxZ, MAT.glass, {
      cast: !1,
      recv: !1
    });
  gl.renderOrder = 2, boxMM(g, minX - .01, y + h - .04, minZ - .01, maxX + .01, y + h, maxZ + .01, MAT.frame), addCollider(minX - .03, maxX + .03, y, y + h, minZ - .03, maxZ + .03)
}
var ST = {
  x0: 0,
  x1: 2,
  z0: 5.4,
  z1: 7.4,
  cx: 1,
  cz: 6.4,
  r: .5
};

function stairBoundary(th) {
  let dx = Math.cos(th),
    dz = Math.sin(th),
    t = Math.min(Math.abs(dx) > 1e-6 ? 1 / Math.abs(dx) : 1e9, Math.abs(dz) > 1e-6 ? 1 / Math.abs(dz) : 1e9);
  return [ST.cx + dx * t, ST.cz + dz * t]
}

function buildStair(L) {
  let g = levelGroups[L],
    rise = FL[L + 1] - FL[L],
    n = 16,
    rh = rise / n,
    LA = 1,
    LT = Math.PI * ST.r,
    LB = 1,
    Ltot = LA + LT + LB,
    go = Ltot / (n - 1),
    polysFor = (s0, s1) => {
      let out = [],
        a0 = Math.max(s0, 0),
        a1 = Math.min(s1, LA);
      a1 > a0 && out.push([
        [1, 7.4 - a1],
        [2, 7.4 - a1],
        [2, 7.4 - a0],
        [1, 7.4 - a0]
      ]);
      let t0 = Math.max(s0, LA),
        t1 = Math.min(s1, LA + LT);
      if (t1 > t0) {
        let th0 = -(t0 - LA) / ST.r,
          th1 = -(t1 - LA) / ST.r,
          pts = [
            [ST.cx, ST.cz]
          ],
          angs = [th0];
        for (let k of [-Math.PI / 4, -3 * Math.PI / 4]) k < th0 && k > th1 && angs.push(k);
        angs.push(th1);
        for (let a of angs) pts.push(stairBoundary(a));
        out.push(pts)
      }
      let b0 = Math.max(s0, LA + LT) - LA - LT,
        b1 = Math.min(s1, Ltot) - LA - LT;
      return b1 > b0 && out.push([
        [0, 6.4 + b0],
        [1, 6.4 + b0],
        [1, 6.4 + b1],
        [0, 6.4 + b1]
      ]), out
    };
  for (let i = 0; i < n - 1; i++) {
    let top = FL[L] + (i + 1) * rh;
    for (let poly of polysFor(i * go, (i + 1) * go)) {
      let sh = new Shape(poly.map(([x, z]) => new Vector2(z - 5.4, x + 5.4))),
        geo = new ExtrudeGeometry(sh, {
          depth: rh + .035,
          bevelEnabled: !1
        });
      geo.rotateX(Math.PI / 2);
      let m = mesh(geo, [SLOT.floor, MAT.trim], g);
      m.position.y = top, walkables.push(m)
    }
  }
  boxMM(g, 0, FL[L], 5.4, .04, FL[L + 1], 7.4, MAT.white), boxMM(g, 1, FL[L], 6.35, 2, FL[L + 1], 6.45, SLOT.wall, {
    collide: !0
  });
  let rail = (z, xA, xB, yA, yB, mat = SLOT.wood, r = .022) => {
    let len = Math.hypot(xB - xA, yB - yA),
      m = mesh(new CylinderGeometry(r, r, len, 10), mat, g);
    return m.position.set((xA + xB) / 2, (yA + yB) / 2 + .9, z), m.rotation.z = Math.atan2(-(xB - xA), yB - yA), m
  };
  rail(6.5, 2, 1, FL[L], FL[L] + rh * 4), rail(6.3, 1, 2, FL[L] + rh * 10, FL[L + 1]);
  {
    let yA = FL[L] + rh * 10,
      yB = FL[L + 1];
    rail(5.49, 1, 2, yA, yB, MAT.steel, .02);
    for (let t of [.15, .85]) cyl(g, 1 + t, yA + (yB - yA) * t + .86, 5.45, .008, .008, .06, MAT.steel, 8).rotation.x = Math.PI / 2;
    boxMM(g, 0, FL[L], 7.36, 2, FL[L + 1], 7.4, MAT.white), boxMM(g, 0, FL[L], 5.4, 2, FL[L + 1], 5.44, MAT.white)
  }
  CUT(L) < FL[L + 1] && boxMM(capGroups[L], 1, CUT(L) - .005, 6.35, 2, CUT(L), 6.45, MAT.cap, {
    cast: !1
  })
}

function addLabel(L, text, x, y, z) {
  let c = document.createElement("canvas"),
    g = c.getContext("2d");
  g.font = "600 44px system-ui, sans-serif";
  let w = Math.ceil(g.measureText(text).width) + 40;
  c.width = w, c.height = 72, g.font = "600 44px system-ui, sans-serif", g.fillStyle = "rgba(20,22,24,.78)", g.beginPath(), g.roundRect(0, 0, w, 72, 18), g.fill(), g.fillStyle = "#fff", g.textBaseline = "middle", g.fillText(text, 20, 38);
  let t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  let s = new Sprite(new SpriteMaterial({
    map: t,
    depthTest: !0,
    depthWrite: !1,
    transparent: !0
  }));
  s.scale.set(w / 72 * .75, .75, 1), s.position.set(x, y, z), s.renderOrder = 10, s.visible = !1, HM.add(s), labels[L].push(s)
}
room(0, "Hybel \u2013 bad", 0, 0, 3, 2, SLOT.wetFloor, SLOT.wetWall), room(0, "Hybel \u2013 sov 1", 3, 0, 5.5, 2, SLOT.floor, SLOT.wall), room(0, "Hybel \u2013 sov 2", 5.5, 0, 8, 2, SLOT.floor, SLOT.wall), room(0, "Hybel \u2013 stue / kj\xF8kken", 2, 2, 8, 6.4, SLOT.floor, SLOT.wall), room(0, "Hybel \u2013 bod", 0, 2, 2, 5.4, SLOT.floor, SLOT.wall), room(0, "Trapp", 0, 5.4, 2, 7.4, SLOT.hallFloor, SLOT.wall, {
  noLabel: !0
}), room(0, "Entr\xE9 / garderobe", 2, 6.4, 8, 8.7, SLOT.hallFloor, SLOT.wall), room(0, "Vaskerom", 0, 7.4, 2, 10.7, SLOT.wetFloor, SLOT.wetWall), room(0, "Bod / garasje", 0, 10.7, 2, 15.2, MAT.concrete, SLOT.wall), room(0, "Garasje", 2, 8.7, 8, 15.2, MAT.epoxy, SLOT.wall), buildFloors(0), wall(0, "x", 0, -.3, 8.3, {
  ext: "-",
  open: [{
    a: 1,
    b: 1.7,
    kind: "window",
    sill: 1.5,
    head: 2.1
  }, {
    a: 4.45,
    b: 5.1,
    kind: "window",
    sill: .9,
    head: 2.1,
    inside: 1
  }]
}), wall(0, "z", 0, 0, 15.2, {
  ext: "-"
}), wall(0, "z", 8, 0, 15.2, {
  ext: "+",
  open: [{
    a: .4,
    b: 1.6,
    kind: "window",
    sill: .9,
    head: 2.1,
    inside: -1
  }, {
    a: 2.6,
    b: 3.5,
    kind: "extdoor",
    hinge: "a",
    swing: 1
  }, {
    a: 4.8,
    b: 6.3,
    kind: "window",
    sill: .8,
    head: 2.1,
    inside: -1
  }, {
    a: 7.05,
    b: 7.85,
    kind: "extdoor",
    hinge: "b",
    swing: 1
  }]
}), wall(0, "x", 15.2, -.3, 8.3, {
  ext: "+",
  open: [{
    a: 2.5,
    b: 7.5,
    kind: "garage",
    head: 2.25
  }]
}), wall(0, "x", 2, 0, 8, {
  open: [{
    a: 2.2,
    b: 2.9,
    kind: "door",
    hinge: "b",
    swing: -1
  }, {
    a: 3.1,
    b: 3.8,
    kind: "door",
    hinge: "a",
    swing: -1
  }, {
    a: 5.6,
    b: 6.3,
    kind: "door",
    hinge: "a",
    swing: -1
  }]
}), wall(0, "z", 3, 0, 2), wall(0, "z", 5.5, 0, 2), wall(0, "z", 2, 2, 6.4, {
  open: [{
    a: 2.1,
    b: 2.8,
    kind: "door",
    hinge: "a",
    swing: -1
  }]
}), wall(0, "z", 2, 7.4, 8.7, {
  open: [{
    a: 7.9,
    b: 8.6,
    kind: "door",
    hinge: "b",
    swing: -1
  }]
}), wall(0, "x", 7.4, 0, 2), wall(0, "x", 5.4, 0, 2), wall(0, "x", 6.4, 2, 8), wall(0, "x", 3.8, 6, 8), wall(0, "z", 2, 8.7, 10.7, {
  open: [{
    a: 8.85,
    b: 9.65,
    kind: "door",
    hinge: "a",
    swing: 1
  }]
}), wall(0, "x", 8.7, 2, 8), wall(0, "x", 10.7, 0, 2), wall(0, "z", 2, 10.7, 15.2, {
  open: [{
    a: 11.7,
    b: 12.5,
    kind: "door",
    hinge: "a",
    swing: -1
  }]
}), boxMM(levelGroups[0], 1, 0, 5.4, 2, 1.5, 6.35, SLOT.wall, {
  collide: !0
}), buildStair(0);
room(1, "Soverom", 0, 0, 3, 3.4, SLOT.floor, SLOT.wall), room(1, "WC", 0, 3.4, 3, 5.4, SLOT.wetFloor, SLOT.wcWall), room(1, "Kj\xF8kken / spisestue", 3, 0, 8, 7.4, SLOT.floor, SLOT.wall), room(1, "Spisestue", 2, 5.4, 3, 7.4, SLOT.floor, SLOT.wall, {
  noLabel: !0
}), room(1, "Stue", 0, 7.4, 8, 12, SLOT.floor, SLOT.wall), room(1, "Veranda", -.3, 12, 8.3, 15.2, MAT.deck, null, {
  outdoor: !0
}), buildFloors(1), wall(1, "x", 0, -.3, 8.3, {
  ext: "-",
  open: [{
    a: 5,
    b: 7.2,
    kind: "window",
    sill: 1.1,
    head: 2.3,
    inside: 1
  }]
}), wall(1, "z", 0, 0, 12, {
  ext: "-",
  open: [{
    a: .8,
    b: 2.4,
    kind: "window",
    sill: .8,
    head: 2.3,
    inside: 1
  }, {
    a: 4.3,
    b: 4.9,
    kind: "window",
    sill: 1.5,
    head: 2.2
  }, {
    a: 9,
    b: 11.2,
    kind: "window",
    sill: .5,
    head: 2.3,
    inside: 1
  }]
}), wall(1, "z", 8, 0, 12, {
  ext: "+",
  open: [{
    a: 4,
    b: 6.9,
    kind: "window",
    sill: .8,
    head: 2.3,
    inside: -1
  }, {
    a: 8.6,
    b: 11.2,
    kind: "window",
    sill: .5,
    head: 2.3,
    inside: -1
  }]
}), wall(1, "x", 12, -.3, 8.3, {
  ext: "+",
  open: [{
    a: 1,
    b: 3.4,
    kind: "fixed",
    sill: 0,
    head: 2.3
  }, {
    a: 3.4,
    b: 4.6,
    kind: "glassdoor",
    head: 2.3,
    hinge: "a",
    swing: 1
  }, {
    a: 4.6,
    b: 7,
    kind: "fixed",
    sill: 0,
    head: 2.3
  }]
}), wall(1, "z", 3, 0, 5.4, {
  open: [{
    a: 2.15,
    b: 2.9,
    kind: "door",
    hinge: "b",
    swing: -1
  }, {
    a: 4.15,
    b: 4.95,
    kind: "door",
    hinge: "b",
    swing: -1
  }]
}), wall(1, "x", 3.4, 0, 3), wall(1, "x", 5.4, 0, 3), railing(1, 0, 7.4, 2, 7.4), railing(1, -.25, 12, -.25, 15.2), railing(1, 8.25, 12, 8.25, 15.2), railing(1, -.25, 15.25, 8.25, 15.25), boxMM(levelGroups[1], -.3, FL[1], 15.2, 8.3, FL[1] + .15, 15.5, MAT.clad, {
  collide: !0
}), buildStair(1);
room(2, "Takterrasse", -.3, -.3, 8.3, 2.5, MAT.deck, null, {
  outdoor: !0
}), room(2, "Soverom", 0, 2.5, 3.1, 5.4, SLOT.floor, SLOT.wall), room(2, "Hovedsoverom", 5.1, 2.5, 8, 5.5, SLOT.floor, SLOT.wall), room(2, "Bad", 5.1, 5.5, 8, 8.75, SLOT.wetFloor, SLOT.wetWall), room(2, "Gang", 3.1, 2.5, 5.1, 7.4, SLOT.floor, SLOT.wall), room(2, "Gang", 2, 5.4, 3.1, 7.4, SLOT.floor, SLOT.wall, {
  noLabel: !0
}), room(2, "Gang", 0, 7.4, 5.1, 8.75, SLOT.floor, SLOT.wall, {
  noLabel: !0
}), room(2, "TV-stue", 0, 8.75, 8, 12, SLOT.floor, SLOT.wall), buildFloors(2), wall(2, "x", 2.5, -.3, 8.3, {
  ext: "-",
  open: [{
    a: .6,
    b: 2.4,
    kind: "window",
    sill: .7,
    head: 2.2,
    inside: 1
  }, {
    a: 3.4,
    b: 4.8,
    kind: "glassdoor",
    head: 2.2,
    hinge: "a",
    swing: -1
  }, {
    a: 5.7,
    b: 7.4,
    kind: "window",
    sill: .7,
    head: 2.2,
    inside: 1
  }]
}), wall(2, "z", 0, 2.5, 12, {
  ext: "-",
  open: [{
    a: 9.4,
    b: 11.4,
    kind: "window",
    sill: .6,
    head: 2.2,
    inside: 1
  }]
}), wall(2, "z", 8, 2.5, 12, {
  ext: "+",
  open: [{
    a: 7.85,
    b: 8.6,
    kind: "window",
    sill: 1.45,
    head: 2.2
  }]
}), wall(2, "x", 12, -.3, 8.3, {
  ext: "+",
  open: [{
    a: 1,
    b: 7,
    kind: "window",
    sill: .4,
    head: 2.2,
    inside: -1
  }]
}), wall(2, "z", 3.1, 2.5, 5.4, {
  open: [{
    a: 4.4,
    b: 5.2,
    kind: "door",
    hinge: "b",
    swing: -1
  }]
}), wall(2, "x", 5.4, 0, 3.1), wall(2, "z", 5.1, 2.5, 8.75, {
  open: [{
    a: 4.5,
    b: 5.3,
    kind: "door",
    hinge: "b",
    swing: 1
  }, {
    a: 6,
    b: 6.8,
    kind: "door",
    hinge: "a",
    swing: 1
  }]
}), wall(2, "x", 5.5, 5.1, 8), wall(2, "x", 8.75, 5.1, 8), railing(2, 2, 6.45, 2, 7.4), railing(2, 0, 7.4, 2, 7.4), boxMM(levelGroups[2], 1, FL[2], 6.35, 2, FL[2] + 1, 6.45, SLOT.wall, {
  collide: !0
}), railing(2, -.25, -.25, 8.25, -.25), railing(2, -.25, -.25, -.25, 2.5), railing(2, 8.25, -.25, 8.25, 2.5);
{
  let L = (ROOF_Z1 - ROOF_Z0) / Math.cos(ROOF_PITCH),
    geo = meterUV(new BoxGeometry(8, .3, L), 8, .3, L),
    m = mesh(geo, [MAT.slabEdge, MAT.slabEdge, MAT.roofTop, MAT.ceiling, MAT.slabEdge, MAT.slabEdge], roofGroup),
    zc = (ROOF_Z0 + ROOF_Z1) / 2;
  m.rotation.x = -ROOF_PITCH, m.position.set(4, CEIL3(zc) + .3 / 2 / Math.cos(ROOF_PITCH), zc)
}
var lightAnchors = [],
  LAMP_COLOR = new Color(16766624);

function addAnchor(x, y, z, I, dist, color = null, always = 0) {
  let L = 0;
  for (let i = 0; i < 3; i++) y > FL[i] - .2 && (L = i);
  let outside = x < -.3 || x > 8.3 || z < -.3 || z > 15.5;
  lightAnchors.push({
    p: new Vector3(x, y, z),
    I,
    dist,
    color: color !== null ? new Color(color) : null,
    L: outside ? -1 : L,
    always
  })
}
var leafGeo = (() => {
    let pos = [],
      uv = [],
      idx = [];
    for (let j = 0; j <= 12; j++) {
      let t = j / 12,
        w = Math.max(.04, Math.sin(Math.PI * Math.pow(t, .75)) * (.55 + .45 * t));
      for (let i = 0; i <= 7; i++) {
        let u = i / 7 * 2 - 1,
          x = u * w,
          z = t * 2 - 1,
          y = .28 * Math.abs(u) * w - .35 * t * t + .08 * Math.sin(t * 9 + u);
        pos.push(x, y, z), uv.push(i / 7, t)
      }
    }
    for (let j = 0; j < 12; j++)
      for (let i = 0; i < 7; i++) {
        let a = j * 8 + i;
        idx.push(a, a + 7 + 1, a + 1, a + 1, a + 7 + 1, a + 7 + 2)
      }
    let g = new BufferGeometry;
    return g.setAttribute("position", new Float32BufferAttribute(pos, 3)), g.setAttribute("uv", new Float32BufferAttribute(uv, 2)), g.setIndex(idx), g.computeVertexNormals(), g
  })(),
  leafVeins = (() => {
    let c = document.createElement("canvas");
    c.width = c.height = 256;
    let g = c.getContext("2d");
    g.fillStyle = "#d8d8d8", g.fillRect(0, 0, 256, 256);
    let gr = g.createLinearGradient(0, 0, 256, 0);
    gr.addColorStop(0, "rgba(0,0,0,.25)"), gr.addColorStop(.5, "rgba(255,255,255,.12)"), gr.addColorStop(1, "rgba(0,0,0,.25)"), g.fillStyle = gr, g.fillRect(0, 0, 256, 256), g.strokeStyle = "rgba(255,255,230,.55)", g.lineWidth = 5, g.beginPath(), g.moveTo(128, 0), g.lineTo(128, 256), g.stroke(), g.lineWidth = 2, g.strokeStyle = "rgba(255,255,230,.35)";
    for (let v = 20; v < 250; v += 22) g.beginPath(), g.moveTo(128, v), g.quadraticCurveTo(60, v + 14, 4, v + 34), g.moveTo(128, v), g.quadraticCurveTo(196, v + 14, 252, v + 34), g.stroke();
    let t = new CanvasTexture(c);
    return t.colorSpace = SRGBColorSpace, t
  })();

function leaf(parent, x, y, z, sx, sy, sz, rx, ry, rz, mat) {
  !mat.map && mat.userData.leaf !== !1 && (mat.map = leafVeins, mat.needsUpdate = !0);
  let m = new Mesh(leafGeo, mat);
  return m.position.set(x, y, z), m.scale.set(sx, Math.max(sy, sx * .9), sz), m.rotation.set(rx, ry, rz), m.castShadow = !0, parent.add(m), m
}

function potBase(g, x, y, z, r, h) {
  cyl(g, x, y, z, r, r * .8, h, SLOT.pot, 28), cyl(g, x, y + h - .03, z, r * .92, r * .92, .02, MAT.soil, 20)
}

function fiddle(g, x, z, y, s = 1) {
  potBase(g, x, y, z, .2 * s, .38 * s);
  let r = rnd(Math.round(x * 97 + z * 13));
  cyl(g, x, y + .36 * s, z, .018, .025, 1.1 * s, MAT.stem, 8);
  for (let i = 0; i < 34; i++) {
    let h = y + (.65 + r() * .95) * s,
      a = r() * Math.PI * 2,
      d = (.08 + r() * .26) * s;
    leaf(g, x + Math.cos(a) * d, h, z + Math.sin(a) * d, .065 * s, .012, .11 * s, 0, 0, 0, r() > .5 ? MAT.leafA : MAT.leafB).rotation.set(-.9 - r() * .7, -a + Math.PI / 2, (r() - .5) * .5, "YXZ")
  }
  colRect(x - .22 * s, z - .22 * s, x + .22 * s, z + .22 * s, y, y + 1.8)
}

function olive(g, x, z, y, s = 1) {
  potBase(g, x, y, z, .22 * s, .42 * s);
  let r = rnd(Math.round(x * 31 + z * 71)),
    t = cyl(g, x, y + .4 * s, z, .025, .04, .8 * s, MAT.stem, 8);
  t.rotation.z = .08;
  for (let c = 0; c < 6; c++) {
    let cx = x + (r() - .5) * .45 * s,
      cy = y + (1.25 + r() * .45) * s,
      cz = z + (r() - .5) * .45 * s;
    for (let i = 0; i < 22; i++) leaf(g, cx + (r() - .5) * .3 * s, cy + (r() - .5) * .25 * s, cz + (r() - .5) * .3 * s, .012, .004, .05, r() * 3, r() * 3, r() * 3, MAT.leafOlive)
  }
  colRect(x - .24 * s, z - .24 * s, x + .24 * s, z + .24 * s, y, y + 1.8)
}

function smallPlant(g, x, z, y, s = 1) {
  cyl(g, x, y, z, .07 * s, .055 * s, .11 * s, SLOT.ceramic, 18);
  let r = rnd(Math.round(x * 53 + z * 29 + y * 7));
  for (let i = 0; i < 12; i++) {
    let a = r() * 6.28,
      d = r() * .07 * s;
    leaf(g, x + Math.cos(a) * d, y + (.13 + r() * .1) * s, z + Math.sin(a) * d, .035 * s, .006, .05 * s, r() - .5, a, r() - .5, MAT.leafA)
  }
}

function branchVase(g, x, z, y, h = .5, mat = SLOT.ceramic) {
  mesh(new LatheGeometry([
    [0, 0],
    [.07, 0],
    [.1, .08],
    [.08, .2],
    [.04, .27],
    [.045, .3]
  ].map(p => new Vector2(p[0] * h / .5, p[1] * h / .5)), 24), mat, g).position.set(x, y, z);
  let r = rnd(Math.round(x * 41 + z * 17 + y * 3));
  for (let b = 0; b < 4; b++) {
    let ang = (r() - .5) * .7,
      dir = r() * 6.28,
      L = h * (.9 + r() * .6),
      st = cyl(g, x, y + h * .5, z, .004, .006, L, MAT.stem, 5);
    st.rotation.set(Math.cos(dir) * ang, 0, Math.sin(dir) * ang), st.position.set(x + Math.sin(dir) * ang * L * .3, y + h * .5 + L / 2, z - Math.cos(dir) * ang * L * .3);
    for (let i = 0; i < 9; i++) {
      let t = .3 + i / 10;
      leaf(g, x + Math.sin(dir) * ang * L * t * .9 + (r() - .5) * .03, y + h * .5 + L * t, z - Math.cos(dir) * ang * L * t * .9 + (r() - .5) * .03, .025, .003, .025, r() * 3, r() * 3, r() * 3, MAT.leafEuc)
    }
  }
}

function flowers(g, x, z, y) {
  cyl(g, x, y, z, .06, .05, .18, MAT.glassware, 20);
  let r = rnd(Math.round(x * 11 + z * 23));
  for (let i = 0; i < 9; i++) {
    let a = r() * 6.28,
      d = .04 + r() * .08,
      hh = .28 + r() * .12;
    cyl(g, x + Math.cos(a) * d * .4, y + .02, z + Math.sin(a) * d * .4, .003, .003, hh, MAT.leafB, 4).rotation.set(Math.sin(a) * .25, 0, -Math.cos(a) * .25), sphere(g, x + Math.cos(a) * d, y + hh + .02, z + Math.sin(a) * d, .035, MAT.bloom[i % 3], 1, .75, 1, 10)
  }
}

function tableLamp(g, x, z, y, s = 1) {
  let base = sphere(g, x, y + .11 * s, z, .1 * s, SLOT.ceramic, 1, 1.1, 1, 20);
  cyl(g, x, y + .2 * s, z, .008, .008, .16 * s, SLOT.metal, 8);
  let sh = mesh(new CylinderGeometry(.11 * s, .15 * s, .2 * s, 28, 1, !0), SLOT.shade, g, {
    cast: !1
  });
  sh.material.side = DoubleSide, sh.position.set(x, y + .42 * s, z), addAnchor(x, y + .42 * s, z, 1.3, 4.5)
}

function pendantV(g, x, z, ceilY, drop = .6) {
  addAnchor(x, ceilY - drop - .15, z, 2.3, 5.5), cyl(g, x, ceilY - .02, z, .05, .05, .02, SLOT.metal, 16), variant(g, (v, k) => {
    let yb = ceilY - drop;
    if (cyl(v, x, yb + .15, z, .003, .003, drop - .15, MAT.black, 4), k === "scandi") mesh(new SphereGeometry(.2, 28, 12, 0, 6.29, 0, Math.PI / 2), MAT.domeWhite, v).position.set(x, yb, z), sphere(v, x, yb - .02, z, .045, MAT.bulb);
    else if (k === "modern") {
      let c = mesh(new CylinderGeometry(.07, .07, .3, 24, 1, !0), MAT.blackMetal, v);
      c.position.set(x, yb, z), c.material.side = DoubleSide, sphere(v, x, yb - .12, z, .03, MAT.bulb)
    } else sphere(v, x, yb - .04, z, .13, MAT.opal, 1, 1, 1, 24), cyl(v, x, yb + .08, z, .03, .03, .05, MAT.brass, 12)
  })
}

function diningLight(g, x, z, ceilY, along = "z") {
  variant(g, (v, k) => {
    if (k === "scandi")
      for (let o of [-.45, .45]) {
        let px2 = along === "x" ? x + o : x,
          pz2 = along === "z" ? z + o : z,
          yb = ceilY - .85;
        cyl(v, px2, yb + .2, pz2, .003, .003, .65, MAT.black, 4), mesh(new SphereGeometry(.28, 32, 14, 0, 6.29, 0, Math.PI / 2), MAT.domeWhite, v).position.set(px2, yb, pz2), sphere(v, px2, yb - .02, pz2, .05, MAT.bulb)
      } else if (k === "modern") {
        let yb = ceilY - .85;
        fbox(v, x, yb, z, along === "x" ? 1.5 : .06, .05, along === "z" ? 1.5 : .06, MAT.blackMetal), fbox(v, x, yb - .006, z, along === "x" ? 1.5 - .04 : .03, .006, along === "z" ? 1.5 - .04 : .03, MAT.bulb);
        for (let o of [-.6, .6]) cyl(v, along === "x" ? x + o : x, yb + .05, along === "z" ? z + o : z, .002, .002, .8, MAT.black, 4)
      } else {
        let yb = ceilY - .75;
        cyl(v, x, yb, z, .012, .012, .75, MAT.brass, 8);
        for (let i = 0; i < 7; i++) {
          let a = i / 7 * Math.PI * 2,
            rr = .42,
            px2 = x + Math.cos(a) * rr * (along === "x" ? 1.6 : .8),
            pz2 = z + Math.sin(a) * rr * (along === "z" ? 1.6 : .8),
            arm = new Vector3(px2 - x, 0, pz2 - z),
            len = arm.length(),
            am = cyl(v, x, yb, z, .008, .008, len, MAT.brass, 6);
          am.rotation.set(0, -Math.atan2(arm.z, arm.x), Math.PI / 2), am.position.set((x + px2) / 2, yb + .02, (z + pz2) / 2), sphere(v, px2, yb + .02, pz2, .09, MAT.opal, 1, 1, 1, 20)
        }
      }
  }), addAnchor(x, ceilY - 1, z, 3, 6.5)
}

function floorLamp(g, x, z, y, front = "+z") {
  addAnchor(x, y + 1.45, z, 2.2, 5);
  let L = grp(g, x, y, z, front);
  variant(L, (v, k) => {
    if (k === "scandi") {
      for (let i = 0; i < 3; i++) {
        let a = i * 2.094,
          l = cyl(v, Math.cos(a) * .12, 0, Math.sin(a) * .12, .012, .015, 1.25, MAT.oakFix, 8);
        l.rotation.set(Math.sin(a) * .12, 0, -Math.cos(a) * .12), l.position.y = .62
      }
      mesh(new CylinderGeometry(.21, .21, .3, 32, 1, !0), SLOT.shade, v, {
        cast: !1
      }).position.set(0, 1.35, 0)
    } else if (k === "modern") {
      cyl(v, 0, 0, -.1, .16, .16, .05, MAT.marbleB, 28);
      let arcC = new CatmullRomCurve3([new Vector3(0, .05, -.1), new Vector3(0, .9, -.1), new Vector3(0, 1.55, -.02), new Vector3(0, 1.98, .3), new Vector3(0, 2.06, .7), new Vector3(0, 1.94, 1.02)]);
      mesh(new TubeGeometry(arcC, 64, .012, 8, !1), MAT.blackMetal, v);
      let d = mesh(new SphereGeometry(.17, 28, 12, 0, 6.29, 0, Math.PI / 2), MAT.blackMetal, v);
      d.position.set(0, 1.76, 1.04), d.material.side = DoubleSide, cyl(v, 0, 1.76 + .17, 1.04, .01, .01, .04, MAT.blackMetal, 8), sphere(v, 0, 1.73, 1.04, .04, MAT.bulb)
    } else {
      cyl(v, 0, 0, 0, .15, .15, .03, MAT.brass, 28), cyl(v, 0, .03, 0, .012, .012, 1.3, MAT.brass, 10);
      let s = mesh(new CylinderGeometry(.16, .24, .32, 36, 1, !0), SLOT.shade, v, {
        cast: !1
      });
      s.position.set(0, 1.42, 0), s.geometry.attributes.position.array.forEach((_, i, a) => {
        if (i % 3 === 0) {
          let xx = a[i],
            zz = a[i + 2],
            ang = Math.atan2(zz, xx),
            k2 = 1 + .04 * Math.cos(ang * 36);
          a[i] = xx * k2, a[i + 2] = zz * k2
        }
      }), s.geometry.computeVertexNormals()
    }
  }), colRect(x - .18, z - .18, x + .18, z + .18, y, y + 1.6)
}
var FACE_ROT = {
  "+z": 0,
  "-z": Math.PI,
  "+x": Math.PI / 2,
  "-x": -Math.PI / 2
};

function art(g, x, yc, z, w, h, facing, idx) {
  let a = new Group;
  a.position.set(x, yc, z), a.rotation.y = FACE_ROT[facing], g.add(a);
  let fr = mesh(meterUV(new BoxGeometry(w, h, .035), w, h, .035), SLOT.artFrame, a);
  fr.position.z = .0175;
  let matW = w < .8 ? .06 : .02,
    pm = mesh(new PlaneGeometry(w - .04, h - .04), MAT.white, a, {
      cast: !1
    });
  pm.position.z = .0355;
  let cv = mesh(new PlaneGeometry(w - .04 - matW * 2, h - .04 - matW * 2), SLOT.art[idx % ART_N], a, {
    cast: !1
  });
  cv.position.z = .036
}

function mirrorV(g, x, yc, z, w, h, facing) {
  let a = new Group;
  a.position.set(x, yc, z), a.rotation.y = FACE_ROT[facing], g.add(a), variant(a, (v, k) => {
    if (k === "scandi") {
      let r = Math.min(w, h) / 2,
        m = mesh(new CircleGeometry(r, 48), MAT.mirror, v, {
          cast: !1
        });
      m.position.z = .02;
      let f = mesh(new TorusGeometry(r, .022, 10, 48), MAT.oakFix, v);
      f.position.z = .02
    } else if (k === "modern") {
      fbox(v, 0, -h / 2, .008, w + .02, h + .02, .012, MAT.blackMetal);
      let m = mesh(new PlaneGeometry(w, h), MAT.mirror, v, {
        cast: !1
      });
      m.position.z = .0145
    } else {
      let sh = new Shape,
        r = w / 2,
        hh = h - r;
      sh.moveTo(-r, -h / 2), sh.lineTo(r, -h / 2), sh.lineTo(r, -h / 2 + hh), sh.absarc(0, -h / 2 + hh, r, 0, Math.PI, !1), sh.lineTo(-r, -h / 2);
      let fg = mesh(new ExtrudeGeometry(sh, {
          depth: .02,
          bevelEnabled: !1
        }), MAT.brass, v),
        m = mesh(new ShapeGeometry(sh, 32), MAT.mirror, v, {
          cast: !1
        });
      m.scale.set(.93, .95, 1), m.position.z = .021
    }
  })
}

function curtain(L, axis, line, side, panels, rodFrom, rodTo) {
  let g = levelGroups[L],
    y0 = FL[L] + .01,
    y1 = FL[L] + CLEAR[L] - .06,
    n = line + side * .11,
    h = y1 - y0;
  for (let [s0, s1] of panels) {
    let w = s1 - s0,
      segs = Math.max(8, Math.round(w * 40)),
      geo = new PlaneGeometry(w, h, segs, 1),
      pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) / w * Math.PI * w * 14) * .03);
    geo.computeVertexNormals();
    let uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
    let m = mesh(geo, SLOT.curtain, g, {
      cast: !1
    });
    axis === "x" ? m.position.set((s0 + s1) / 2, y0 + h / 2, n) : (m.position.set(n, y0 + h / 2, (s0 + s1) / 2), m.rotation.y = Math.PI / 2)
  }
  let len = rodTo - rodFrom,
    rod = cyl(g, 0, 0, 0, .012, .012, len, SLOT.metal, 8);
  rod.rotation.set(axis === "z" ? Math.PI / 2 : 0, 0, axis === "x" ? Math.PI / 2 : 0), axis === "x" ? rod.position.set((rodFrom + rodTo) / 2, y1 + .03, n) : rod.position.set(n, y1 + .03, (rodFrom + rodTo) / 2)
}

function rug(g, cx, cz, w, d, y, slot) {
  mesh(new BoxGeometry(w, .012, d), slot, g, {
    cast: !1
  }).position.set(cx, y + .007, cz)
}
var OPP = {
  "+z": "-z",
  "-z": "+z",
  "+x": "-x",
  "-x": "+x"
};

function bed(g, x0, z0, x1, z1, head, y) {
  let {
    g: b,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, OPP[head]);
  colRect(x0, z0, x1, z1, y, y + .6);
  let single = w < 1.2,
    hz = -d / 2;
  soft(b, 0, .3, 0, w - .04, .22, d - .06, SLOT.sheet, .05);
  let dz0 = hz + .55,
    dz1 = d / 2 + .04;
  soft(b, 0, .36, (dz0 + dz1) / 2, w + .08, .22, dz1 - dz0, SLOT.duvet, .07, 4), soft(b, 0, .55, dz0 + .14, w + .09, .06, .3, SLOT.sheet, .025);
  let n = single ? 1 : 2,
    pw = (w - .12) / n - .04;
  for (let i = 0; i < n; i++) {
    let p = soft(b, -w / 2 + .06 + (i + .5) * (w - .12) / n, .5, hz + .26, pw, .15, .42, SLOT.sheet, .07, 4);
    p.rotation.x = -.32
  }
  if (!single)
    for (let i = 0; i < 2; i++) {
      let p = soft(b, -w / 4 + i * w / 2, .5, hz + .4, w / 2 - .1, .5, .15, SLOT.duvet, .07, 4);
      p.rotation.x = -.25
    }
  if (soft(b, single ? -.1 : -.22, .55, hz + .58, .45, .45, .14, SLOT.cushionA, .07, 4).rotation.set(-.3, 0, .05), soft(b, single ? .18 : .24, .55, hz + .62, single ? .38 : .45, single ? .38 : .45, .14, SLOT.cushionB, .07, 4).rotation.set(-.28, 0, -.06), !single) {
    let l = soft(b, 0, .6, hz + .72, .6, .3, .13, SLOT.cushionA, .06, 4);
    l.rotation.x = -.25
  }
  soft(b, 0, .6, d / 2 - .3, w + .12, .035, .5, SLOT.throw, .015), soft(b, 0, .3, d / 2 + .07, w + .12, .33, .035, SLOT.throw, .015), variant(b, (v, k) => {
    if (k === "scandi") {
      fbox(v, 0, .12, 0, w + .06, .18, d + .04, SLOT.bedFrame);
      for (let sx of [-1, 1])
        for (let sz of [-1, 1]) cyl(v, sx * (w / 2 - .02), 0, sz * (d / 2 - .02), .025, .02, .12, SLOT.bedFrame, 10);
      let ns = Math.round((w + .06) / .085);
      for (let i = 0; i < ns; i++) fbox(v, -w / 2 - .03 + (i + .5) * (w + .06) / ns, .12, hz - .03, .055, single ? .85 : .95, .03, SLOT.bedFrame);
      fbox(v, 0, single ? .97 : 1.07, hz - .03, w + .08, .05, .05, SLOT.bedFrame)
    } else if (k === "modern") soft(v, 0, .04, .02, w + .24, .28, d + .12, SLOT.bedFrame, .02), soft(v, 0, .04, hz - .1, w + (single ? .24 : .7), single ? .85 : .95, .09, SLOT.bedFrame, .03), fbox(v, 0, 0, 0, w, .04, d - .2, MAT.blackMetal);
    else {
      soft(v, 0, .08, .02, w + .16, .3, d + .1, SLOT.bedFrame, .04);
      for (let sx of [-1, 1])
        for (let sz of [-1, 1]) cyl(v, sx * (w / 2), 0, sz * (d / 2), .025, .018, .08, MAT.brass, 10);
      let nc = Math.round((w + .2) / .15),
        ch = single ? .95 : 1.15;
      for (let i = 0; i < nc; i++) {
        let c = mesh(new CapsuleGeometry(.072, ch - .15, 6, 14), SLOT.bedFrame, v);
        c.position.set(-w / 2 - .1 + (i + .5) * (w + .2) / nc, .1 + ch / 2, hz - .1), c.scale.z = .7
      }
    }
  })
}

function nightstand(g, cx, cz, y, lamp = !0) {
  variant(g, (v, k) => {
    if (k === "scandi") {
      fbox(v, cx, y + .12, cz, .42, .36, .36, SLOT.wood), fbox(v, cx, y + .3, cz + .181, .36, .004, .002, MAT.black);
      for (let sx of [-1, 1])
        for (let sz of [-1, 1]) cyl(v, cx + sx * .17, y, cz + sz * .14, .012, .012, .12, SLOT.wood, 8)
    } else k === "modern" ? soft(v, cx, y, cz, .45, .5, .38, SLOT.woodDark, .01) : cyl(v, cx, y, cz, .22, .22, .52, MAT.trav, 32)
  }), colRect(cx - .22, cz - .2, cx + .22, cz + .2, y, y + .5), lamp && (tableLamp(g, cx, cz, y + .5), fbox(g, cx + .12, y + .5, cz + .06, .14, .04, .2, MAT.book[1]))
}

function sofa(g, x0, z0, x1, z1, front, y) {
  let {
    g: s,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  colRect(x0, z0, x1, z1, y, y + .8);
  for (let sx of [-1, 1])
    for (let sz of [-1, 1]) fbox(s, sx * (w / 2 - .08), 0, sz * (d / 2 - .08), .04, .12, .04, SLOT.metal);
  soft(s, 0, .1, 0, w, .22, d, SLOT.sofa, .04), soft(s, 0, .1, -d / 2 + .1, w, .62, .2, SLOT.sofa, .06);
  for (let sx of [-1, 1]) soft(s, sx * (w / 2 - .1), .1, 0, .2, .5, d, SLOT.sofa, .07);
  let n = Math.max(2, Math.round((w - .4) / .85)),
    sw = (w - .4) / n;
  for (let i = 0; i < n; i++) {
    let x = -w / 2 + .2 + (i + .5) * sw;
    soft(s, x, .31, .09, sw - .02, .17, d - .26, SLOT.sofa, .06, 4);
    let b = soft(s, x, .37, -d / 2 + .3, sw - .02, .48, .2, SLOT.sofa, .08, 4);
    b.rotation.x = -.14
  }
  let c = [
    [-w / 2 + .42, SLOT.cushionA, .12],
    [-w / 2 + .78, SLOT.cushionB, -.1],
    [w / 2 - .45, SLOT.cushionA, -.12]
  ];
  for (let [x, m, rz] of c) soft(s, x, .46, -d / 2 + .42, .45, .45, .14, m, .07, 4).rotation.set(-.3, 0, rz);
  soft(s, w / 2 - .1, .6, .05, .28, .03, .55, SLOT.throw, .012), soft(s, w / 2 + .01, .25, .05, .03, .36, .55, SLOT.throw, .012)
}

function accentChair(g, x0, z0, x1, z1, front, y) {
  let {
    g: s
  } = place(g, x0, z0, x1, z1, y, front);
  colRect(x0, z0, x1, z1, y, y + .7), variant(s, (v, k) => {
    if (k === "scandi") {
      for (let sx of [-1, 1]) fbox(v, sx * .36, 0, 0, .04, .55, .78, SLOT.wood);
      fbox(v, 0, .18, .05, .72, .04, .6, SLOT.wood), soft(v, 0, .22, .06, .66, .14, .62, SLOT.accent, .06, 4);
      let b = soft(v, 0, .3, -.3, .66, .55, .14, SLOT.accent, .06, 4);
      b.rotation.x = -.28, soft(v, .05, .36, 0, .5, .05, .7, MAT.sheepskin, .025)
    } else if (k === "modern") {
      soft(v, 0, 0, 0, .8, .38, .8, SLOT.accent, .05), soft(v, 0, 0, -.3, .8, .72, .2, SLOT.accent, .06);
      for (let sx of [-1, 1]) soft(v, sx * .33, 0, 0, .14, .55, .8, SLOT.accent, .05);
      soft(v, 0, .38, .06, .52, .1, .6, SLOT.accent, .04)
    } else {
      let back = mesh(new CylinderGeometry(.42, .4, .42, 40, 1, !0, Math.PI * .75, Math.PI * 1.5), SLOT.accent, v);
      back.position.set(0, .5, 0), back.material.side = DoubleSide;
      let rim = mesh(new TorusGeometry(.42, .05, 10, 40, Math.PI * 1.5), SLOT.accent, v);
      rim.rotation.set(Math.PI / 2, 0, Math.PI * .75 - Math.PI / 2 + Math.PI), rim.position.y = .71, cyl(v, 0, 0, 0, .4, .38, .3, SLOT.accent, 40);
      let seat = mesh(new CylinderGeometry(.37, .37, .1, 40), SLOT.accent, v);
      seat.position.y = .34, cyl(v, 0, 0, 0, .3, .3, .02, MAT.brass, 30)
    }
  });
  let p = soft(s, .05, .5, -.18, .4, .36, .13, SLOT.cushionB, .06, 4);
  p.rotation.x = -.25
}

function diningChair(g, cx, cz, front, y) {
  let c = grp(g, cx, y, cz, front);
  variant(c, (v, k) => {
    if (k === "scandi") {
      for (let sx of [-1, 1])
        for (let sz of [-1, 1]) {
          let l = cyl(v, sx * .2, 0, sz * .19, .016, .014, .44, SLOT.wood, 8)
        }
      soft(v, 0, .42, .02, .46, .04, .42, SLOT.chairSeat, .012);
      let back = mesh(new TorusGeometry(.24, .016, 8, 28, Math.PI), SLOT.wood, v);
      back.rotation.x = Math.PI / 2, back.position.set(0, .72, -.02);
      for (let sx of [-1, 1]) cyl(v, sx * .22, .44, -.04, .014, .014, .28, SLOT.wood, 8);
      fbox(v, 0, .46, -.2, .05, .26, .02, SLOT.wood)
    } else if (k === "modern") {
      fbox(v, -.21, 0, 0, .018, .018, .48, MAT.blackMetal), fbox(v, .21, 0, 0, .018, .018, .48, MAT.blackMetal);
      for (let sx of [-1, 1]) fbox(v, sx * .21, 0, .23, .018, .44, .018, MAT.blackMetal), fbox(v, sx * .21, 0, -.23, .018, .86, .018, MAT.blackMetal);
      soft(v, 0, .43, 0, .46, .05, .48, SLOT.chairSeat, .015);
      let b = soft(v, 0, .55, -.22, .46, .32, .03, SLOT.chairSeat, .012);
      b.rotation.x = -.08
    } else {
      for (let sx of [-1, 1])
        for (let sz of [-1, 1]) cyl(v, sx * .19, 0, sz * .18, .018, .012, .38, SLOT.woodDark, 8);
      soft(v, 0, .36, .01, .5, .12, .48, SLOT.chairSeat, .05, 4);
      let b = soft(v, 0, .44, -.22, .5, .48, .08, SLOT.chairSeat, .04, 4);
      b.rotation.x = -.1
    }
  })
}

function diningTable(g, cx, cz, w, d, y) {
  let top = fbox(g, cx, y + .72, cz, w, .04, d, SLOT.tableTop);
  colRect(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2, y, y + .76);
  let long = d > w ? "z" : "x",
    L = Math.max(w, d),
    S = Math.min(w, d),
    at = (a, b) => long === "z" ? [cx + b, cz + a] : [cx + a, cz + b];
  return variant(g, (v, k) => {
    if (k === "scandi") {
      for (let a of [-L / 2 + .12, L / 2 - .12])
        for (let b of [-S / 2 + .1, S / 2 - .1]) {
          let [x, z] = at(a, b);
          cyl(v, x, y, z, .03, .022, .72, SLOT.wood, 12)
        }
      let [ax, az] = at(0, -S / 2 + .04), [bx, bz] = at(0, S / 2 - .04);
      fbox(v, (ax + bx) / 2, y + .64, (az + bz) / 2, long === "z" ? .02 : L - .3, .08, long === "z" ? L - .3 : .02, SLOT.wood)
    } else if (k === "modern")
      for (let a of [-L / 2 + .2, L / 2 - .2]) {
        let [x, z] = at(a, 0);
        fbox(v, x, y, z, long === "z" ? S - .12 : .04, .04, long === "z" ? .04 : S - .12, MAT.blackMetal);
        for (let b of [-S / 2 + .08, S / 2 - .08]) {
          let [x2, z2] = at(a, b);
          fbox(v, x2, y, z2, .04, .72, .04, MAT.blackMetal)
        }
        fbox(v, x, y + .68, z, long === "z" ? S - .12 : .04, .04, long === "z" ? .04 : S - .12, MAT.blackMetal)
      } else
        for (let a of L > 1.5 ? [-L / 2 + .45, L / 2 - .45] : [0]) {
          let [x, z] = at(a, 0);
          cyl(v, x, y, z, .17, .24, .72, MAT.trav, 36)
        }
  }), top
}

function placeSetting(g, x, z, y, fx, fz) {
  let px2 = -fz,
    pz2 = fx,
    ty = y + .76,
    rot = Math.atan2(fx, fz),
    pm = fbox(g, x + fx * .02, ty, z + fz * .02, .44, .004, .32, SLOT.cushionB);
  pm.rotation.y = rot, pm.castShadow = !1, cyl(g, x, ty + .004, z, .135, .12, .016, MAT.porcelain, 32), cyl(g, x, ty + .02, z, .1, .085, .014, MAT.porcelain, 32);
  let nap = soft(g, x, ty + .035, z, .11, .015, .16, SLOT.sheet, .006);
  nap.rotation.y = rot + .3;
  for (let [o, len] of [
      [-.18, .19],
      [.18, .21]
    ]) {
    let c = fbox(g, x + px2 * o, ty + .004, z + pz2 * o, .016, .006, len, SLOT.metal);
    c.rotation.y = rot
  }
  let gx = x + fx * .2 + px2 * .16,
    gz = z + fz * .2 + pz2 * .16;
  mesh(new LatheGeometry([
    [0, 0],
    [.035, 0],
    [.035, .004],
    [.004, .01],
    [.004, .09],
    [.03, .11],
    [.042, .16],
    [.036, .2]
  ].map(p => new Vector2(p[0], p[1])), 18), MAT.glassware, g, {
    cast: !1
  }).position.set(gx, ty, gz), cyl(g, gx - px2 * .08 + fx * .04, ty, gz - pz2 * .08 + fz * .04, .032, .03, .1, MAT.glassware, 16)
}

function centerpiece(g, x, z, y, along) {
  let ty = y + .76;
  branchVase(g, x, z, ty, .36);
  for (let o of [-.35, .35]) {
    let cx = along === "z" ? x : x + o,
      cz = along === "z" ? z + o : z;
    cyl(g, cx, ty, cz, .035, .04, .03, SLOT.metal, 16), cyl(g, cx, ty + .03, cz, .012, .012, .22, MAT.white, 10), sphere(g, cx, ty + .27, cz, .009, MAT.flame, 1, 1.8, 1, 8)
  }
}

function coffeeTable(g, cx, cz, y, size = "L", along = "x") {
  let S = size === "L" ? 1 : .72;
  colRect(cx - .55 * S, cz - .42 * S, cx + .55 * S, cz + .42 * S, y, y + .42), variant(g, (v, k) => {
    let ty;
    if (k === "scandi") {
      ty = y + .38, cyl(v, cx, ty - .035, cz, .5 * S, .5 * S, .035, SLOT.wood, 48);
      for (let i = 0; i < 3; i++) {
        let a = i * 2.094;
        cyl(v, cx + Math.cos(a) * .3 * S, y, cz + Math.sin(a) * .3 * S, .025, .018, .345, SLOT.wood, 10)
      }
      fbox(v, cx - .15 * S, ty, cz + .05, .26, .03, .2, MAT.book[6]), fbox(v, cx - .15 * S, ty + .03, cz + .05, .22, .025, .17, MAT.book[3]), branchVase(v, cx + .18 * S, cz - .08, ty, .3)
    } else if (k === "modern") {
      ty = y + .33;
      let w = (along === "x" ? 1.2 : .6) * S,
        d = (along === "x" ? .6 : 1.2) * S;
      fbox(v, cx, ty - .05, cz, w, .05, d, MAT.marbleB), fbox(v, cx, y, cz, w - .1, .28, d - .1, MAT.blackMetal).scale.set(1, 1, 1), fbox(v, cx - .2 * S, ty, cz, .36, .015, .24, MAT.blackMetal), sphere(v, cx - .2 * S, ty + .07, cz, .06, MAT.chrome), fbox(v, cx + .25 * S, ty, cz, .3, .04, .22, MAT.book[4])
    } else ty = y + .4, cyl(v, cx, y, cz, .45 * S, .45 * S, .4, MAT.trav, 48), fbox(v, cx + .12, ty, cz + .08, .3, .035, .24, MAT.book[7]), fbox(v, cx + .12, ty + .035, cz + .08, .25, .03, .2, MAT.book[2]), cyl(v, cx - .15, ty, cz - .05, .12, .06, .07, MAT.brass, 28), flowers(v, cx + .05 * S, cz - .2 * S, ty)
  })
}

function sideTable(g, cx, cz, y) {
  variant(g, (v, k) => {
    k === "scandi" ? (cyl(v, cx, y + .5, cz, .22, .22, .03, SLOT.wood, 32), cyl(v, cx, y, cz, .02, .02, .5, SLOT.wood, 8), cyl(v, cx, y, cz, .16, .16, .02, SLOT.wood, 24)) : k === "modern" ? cyl(v, cx, y, cz, .2, .2, .53, MAT.blackMetal, 32) : cyl(v, cx, y, cz, .18, .22, .53, MAT.marbleW, 32)
  }), colRect(cx - .22, cz - .22, cx + .22, cz + .22, y, y + .53)
}

function cabinetFront(v, w, h, y, d, n, mat, handleV = !0) {
  for (let i = 1; i < n; i++) fbox(v, -w / 2 + w * i / n, y + .01, d / 2 + .001, .004, h - .02, .002, MAT.black);
  for (let i = 0; i < n; i++) {
    let x = -w / 2 + w * (i + .5) / n + (i % 2 ? -1 : 1) * (w / n / 2 - .05);
    handleV ? fbox(v, x, y + h - .32, d / 2 + .012, .012, .22, .02, SLOT.metal) : fbox(v, -w / 2 + w * (i + .5) / n, y + h - .05, d / 2 + .012, .18, .012, .02, SLOT.metal)
  }
}

function wardrobe(g, x0, z0, x1, z1, y, h, front) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  fbox(v, 0, 0, 0, w, h, d, SLOT.wardrobe), cabinetFront(v, w, h, 0, d, Math.max(2, Math.round(w / .5)), SLOT.wardrobe), colRect(x0, z0, x1, z1, y, y + h)
}

function kitchenRun(g, x0, z0, x1, z1, front, y, opts = {}) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  if (colRect(x0, z0, x1, z1, y, y + .92), fbox(v, 0, 0, -.04, w, .1, d - .08, MAT.black), fbox(v, 0, .1, 0, w, .78, d, opts.front || SLOT.kFront), cabinetFront(v, w, .78, .1, d, Math.max(1, Math.round(w / .6)), opts.front || SLOT.kFront, !1), fbox(v, 0, .1 + .39, d / 2 + .001, w, .003, .002, MAT.black), fbox(v, 0, .88, .01, w + .01, .04, d + .02, SLOT.counter), opts.splash && fbox(v, 0, .92, -d / 2 + .008, w, opts.splash, .016, SLOT.backsplash), opts.upper) {
    fbox(v, 0, 1.45, -d / 2 + .36 / 2, w, .75, .36, opts.front || SLOT.kFront);
    let n = Math.max(1, Math.round(w / .6));
    for (let i = 1; i < n; i++) fbox(v, -w / 2 + w * i / n, 1.46, -d / 2 + .36 + .001, .004, .73, .002, MAT.black);
    let strip = fbox(v, 0, 1.44, -d / 2 + .3, w - .05, .008, .03, MAT.bulb);
    strip.castShadow = !1
  }
  return v
}

function sinkAndTap(g, x, z, y, front) {
  let t = grp(g, x, y, z, front);
  fbox(t, 0, .885, .04, .5, .04, .38, MAT.steel), fbox(t, 0, .9, .04, .46, .022, .34, MAT.black), cyl(t, 0, .92, -.2, .022, .025, .3, SLOT.metal, 14);
  let arc = mesh(new TorusGeometry(.1, .014, 10, 18, Math.PI), SLOT.metal, t);
  arc.position.set(0, 1.22, -.1), arc.rotation.y = Math.PI / 2, cyl(t, 0, 1.14, 0, .016, .016, .08, SLOT.metal, 10), fbox(t, .06, 1.02, -.2, .08, .012, .012, SLOT.metal)
}

function hob(g, x, z, y, front) {
  let t = grp(g, x, y, z, front);
  fbox(t, 0, .92, 0, .6, .006, .5, MAT.ovenGlass);
  for (let [a, b, r] of [
      [-.15, .12, .09],
      [.15, .12, .07],
      [-.15, -.12, .07],
      [.15, -.12, .09]
    ]) {
    let ring = mesh(new TorusGeometry(r, .003, 4, 32), MAT.steel, t, {
      cast: !1
    });
    ring.rotation.x = Math.PI / 2, ring.position.set(a, .927, b)
  }
}

function tallUnit(g, x0, z0, x1, z1, y, front) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  colRect(x0, z0, x1, z1, y, y + 2.35), fbox(v, 0, 0, 0, w, 2.35, d, SLOT.kFront), fbox(v, -w / 4, .85, d / 2 + .002, w / 2 - .04, .6, .004, MAT.ovenGlass), fbox(v, -w / 4, 1.5, d / 2 + .002, w / 2 - .04, .38, .004, MAT.ovenGlass), fbox(v, -w / 4, 1.38, d / 2 + .006, w / 2 - .1, .012, .01, SLOT.metal), fbox(v, 0, .02, d / 2 + .001, .004, 2.3, .002, MAT.black), fbox(v, w / 2 - .06, .85, d / 2 + .012, .012, .6, .02, SLOT.metal), fbox(v, w / 2 - .06, 1.55, d / 2 + .012, .012, .4, .02, SLOT.metal)
}

function shelvesStyled(g, x0, z0, x1, z1, y, h, n, front) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  colRect(x0, z0, x1, z1, y, y + h);
  for (let i = 0; i <= n; i++) fbox(v, 0, h * i / n - (i === n ? .03 : 0), 0, w, .03, d, SLOT.woodDark);
  for (let sx of [-1, 1]) fbox(v, sx * (w / 2 - .015), 0, 0, .03, h, d, SLOT.woodDark);
  let r = rnd(Math.round(x0 * 100 + z0 * 7 + y));
  for (let i = 0; i < n; i++) {
    let sy = h * i / n + .03,
      sh = h / n - .05,
      x = -w / 2 + .06;
    for (; x < w / 2 - .12;) {
      let kind = r();
      if (kind < .55) {
        let cnt = 4 + Math.floor(r() * 8);
        for (let b = 0; b < cnt && x < w / 2 - .06; b++) {
          let t = .025 + r() * .03,
            bh = sh * (.6 + r() * .3);
          fbox(v, x + t / 2, sy, 0, t, bh, d * .75, MAT.book[Math.floor(r() * MAT.book.length)]), x += t + .002
        }
        x += .06
      } else if (kind < .75) cyl(v, x + .07, sy, 0, .05, .06, .12 + r() * .12, SLOT.ceramic, 20), x += .2;
      else if (kind < .88) smallPlant(v, x + .08, 0, sy, .9), x += .22;
      else {
        for (let b = 0; b < 3; b++) fbox(v, x + .12, sy + b * .03, 0, .22, .03, d * .7, MAT.book[Math.floor(r() * 8)]);
        sphere(v, x + .12, sy + .13, 0, .04, SLOT.ceramic), x += .3
      }
    }
  }
}

function lowUnit(g, x0, z0, x1, z1, y, front, h = .55, tvW = 0) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  return colRect(x0, z0, x1, z1, y, y + h), variant(v, (vv, k) => {
    if (k === "scandi") {
      fbox(vv, 0, .12, 0, w, h - .12, d, SLOT.woodDark);
      for (let sx of [-1, 1])
        for (let sz of [-1, 1]) cyl(vv, sx * (w / 2 - .06), 0, sz * (d / 2 - .06), .018, .014, .12, SLOT.woodDark, 8);
      let ns = Math.round(w / .035);
      for (let i = 0; i < ns; i++) fbox(vv, -w / 2 + (i + .5) * w / ns, .14, d / 2 + .004, .012, h - .16, .008, SLOT.woodDark)
    } else if (k === "modern") fbox(vv, 0, .04, 0, w, h - .04, d, SLOT.woodDark), fbox(vv, 0, 0, -.02, w - .1, .04, d - .1, MAT.black), cabinetFront(vv, w, h - .04, .04, d, Math.max(2, Math.round(w / .6)), SLOT.woodDark, !1);
    else {
      fbox(vv, 0, .1, 0, w, h - .1, d, SLOT.woodDark), fbox(vv, 0, h, 0, w + .02, .025, d + .02, MAT.marbleW);
      for (let sx of [-1, 1]) fbox(vv, sx * (w / 2 - .05), 0, 0, .04, .1, d - .05, MAT.brass);
      let n = Math.max(2, Math.round(w / .5));
      for (let i = 1; i < n; i++) fbox(vv, -w / 2 + w * i / n, .12, d / 2 + .002, .004, h - .14, .002, MAT.brass)
    }
  }), tvW && fbox(v, 0, h + .35, -d / 2 + .05, tvW, tvW * .565, .03, MAT.screen), v
}

function bench(g, x0, z0, x1, z1, y, front) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  colRect(x0, z0, x1, z1, y, y + .46), fbox(v, 0, .36, 0, w, .04, d, SLOT.wood);
  for (let sx of [-1, 1]) fbox(v, sx * (w / 2 - .04), 0, 0, .04, .36, d - .02, SLOT.wood);
  soft(v, 0, .4, 0, w - .04, .07, d - .02, SLOT.sofa, .03)
}

function basket(g, x, z, y, r = .18, h = .3) {
  return cyl(g, x, y, z, r, r * .85, h, MAT.basket, 24)
}

function toilet(g, x, z, front, y) {
  let t = grp(g, x, y, z, front);
  colRect(x - .22, z - .3, x + .22, z + .3, y, y + .45), soft(t, 0, .3, -.04, .38, .13, .55, MAT.porcelain, .06, 4), soft(t, 0, .42, -.04, .39, .025, .54, MAT.porcelain, .012), fbox(t, 0, .3, -.29, .38, .12, .04, MAT.porcelain), fbox(t, 0, .92, -.3, .22, .15, .012, SLOT.metal)
}

function vanity(g, x0, z0, x1, z1, front, y) {
  let {
    g: v,
    w,
    d
  } = place(g, x0, z0, x1, z1, y, front);
  colRect(x0, z0, x1, z1, y + .4, y + .9), fbox(v, 0, .45, 0, w, .37, d, SLOT.woodDark), cabinetFront(v, w, .37, .45, d, w > 1 ? 2 : 1, SLOT.woodDark, !1), fbox(v, 0, .82, .005, w + .01, .04, d + .01, SLOT.counter);
  let n = w > 1.1 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    let x = -w / 2 + w * (i + .5) / n;
    mesh(new LatheGeometry([
      [0, 0],
      [.12, 0],
      [.18, .03],
      [.2, .11],
      [.19, .12],
      [.17, .04],
      [0, .03]
    ].map(p => new Vector2(p[0], p[1])), 32), MAT.porcelain, v).position.set(x, .86, .02), cyl(v, x, .86, -d / 2 + .07, .016, .018, .26, SLOT.metal, 12);
    let sp = cyl(v, x, 1.1, -d / 2 + .07, .012, .012, .13, SLOT.metal, 10);
    sp.rotation.x = Math.PI / 2, sp.position.set(x, 1.1, -d / 2 + .13), mirrorV(v, x, 1.55, -d / 2 + .002, Math.min(.7, w / n - .1), .85, "+z")
  }
  return cyl(v, w / 2 - .12, .86, -.08, .035, .035, .14, MAT.amber, 14), cyl(v, w / 2 - .12, 1, -.08, .01, .01, .04, SLOT.metal, 8), soft(v, -w / 2 + .14, .86, -.06, .2, .06, .16, SLOT.towel, .02), soft(v, -w / 2 + .14, .92, -.06, .2, .06, .16, SLOT.towel, .02), v
}

function shower(g, x0, z0, x1, z1, y, glass) {
  let f = fbox(g, (x0 + x1) / 2, y + .003, (z0 + z1) / 2, x1 - x0 - .04, .008, z1 - z0 - .04, SLOT.wetFloor);
  f.castShadow = !1;
  for (let [a0, b0, a1, b1] of glass) {
    let gl = boxMM(g, Math.min(a0, a1) - (a0 === a1 ? .005 : 0), y, Math.min(b0, b1) - (b0 === b1 ? .005 : 0), Math.max(a0, a1) + (a0 === a1 ? .005 : 0), y + 2, Math.max(b0, b1) + (b0 === b1 ? .005 : 0), MAT.glass, {
      cast: !1,
      recv: !1,
      collide: !0
    });
    gl.renderOrder = 2, boxMM(g, Math.min(a0, a1) - .01, y + 1.98, Math.min(b0, b1) - .01, Math.max(a0, a1) + .01, y + 2, Math.max(b0, b1) + .01, SLOT.metal)
  }
  cyl(g, x0 + .25, y + 2.1, z0 + .25, .13, .13, .012, SLOT.metal, 28), cyl(g, x0 + .25, y + 2.11, z0 + .05, .01, .01, .2, SLOT.metal, 8).rotation.x = Math.PI / 2, fbox(g, x0 + .03, y + 1, z0 + .5, .03, .15, .08, SLOT.metal)
}

function tub(g, x0, z0, x1, z1, y) {
  let cx = (x0 + x1) / 2,
    cz = (z0 + z1) / 2,
    w = x1 - x0,
    d = z1 - z0;
  colRect(x0, z0, x1, z1, y, y + .6), soft(g, cx, y, cz, w, .58, d, MAT.porcelain, .12, 5), soft(g, cx, y + .42, cz, w - .14, .12, d - .14, MAT.water, .05);
  let along = w > d,
    tx = along ? x1 + .15 : cx,
    tz = along ? cz : z1 + .15;
  cyl(g, tx, y, tz, .02, .025, .9, SLOT.metal, 12);
  let sp = mesh(new TorusGeometry(.1, .014, 8, 16, Math.PI), SLOT.metal, g);
  sp.position.set(tx - (along ? .1 : 0), y + .9, tz - (along ? 0 : .1)), sp.rotation.y = along ? 0 : Math.PI / 2;
  for (let o of [0, .1]) cyl(g, x0 + .15 + o, y + .58, z1 - .12, .03, .03, .08 + o * .6, MAT.white, 12)
}

function towelRail(g, x, z, y, front, w = .6) {
  let t = grp(g, x, y, z, front),
    r = cyl(t, 0, 1.05, .08, .01, .01, w, SLOT.metal, 8);
  r.rotation.z = Math.PI / 2, r.position.set(0, 1.05, .08), soft(t, 0, .65, .065, w - .12, .42, .018, SLOT.towel, .008), soft(t, 0, .75, .095, w - .12, .32, .018, SLOT.towel, .008)
}

function bathMat(g, cx, cz, y, w = .8, d = .5) {
  let m = soft(g, cx, y, cz, w, .015, d, SLOT.towel, .006);
  m.castShadow = !1
}

function stove(g, cx, cz, y, ceilY) {
  fbox(g, cx, y, cz, .5, 1.1, .45, MAT.stoveBlack, !0), fbox(g, cx + .23, y + .4, cz, .02, .4, .32, MAT.fire), cyl(g, cx, y + 1.1, cz, .075, .075, ceilY - y - 1.1, MAT.stoveBlack, 16), fbox(g, cx, y, cz, .9, .02, .9, MAT.marbleB);
  for (let i = 0; i < 6; i++) {
    let l = cyl(g, cx + .35, y + .02 + i % 3 * .1, cz - .3 + Math.floor(i / 3) * .12, .05, .05, .4, MAT.teak, 10);
    l.rotation.x = Math.PI / 2, l.position.set(cx + .33 + i % 2 * .06, y + .07 + i % 3 * .1, cz - .42)
  }
  addAnchor(cx + .5, y + .5, cz, 1.4, 3.5, 16747066, .35)
}

function downlight(g, cx, cz, ceilY) {
  addAnchor(cx, ceilY - .35, cz, 1.2, 4.5);
  let m = cyl(g, cx, ceilY - .01, cz, .05, .05, .012, MAT.bulb, 16);
  m.castShadow = !1
}

function hooks(g, x0, x1, z, y, n, front = "+z") {
  for (let i = 0; i < n; i++) fbox(g, x0 + (x1 - x0) * (i + .5) / n, y + 1.65, z, .03, .03, .06, SLOT.metal)
}

function washer(g, cx, cz, y) {
  fbox(g, cx, y, cz, .6, .85, .6, MAT.porcelain, !0);
  let m = mesh(new CylinderGeometry(.2, .2, .02, 24), MAT.ovenGlass, g);
  m.rotation.z = Math.PI / 2, m.position.set(cx + .31, y + .45, cz);
  let ring = mesh(new TorusGeometry(.21, .02, 8, 30), MAT.steel, g);
  ring.rotation.y = Math.PI / 2, ring.position.set(cx + .31, y + .45, cz)
}

function outdoorChair(g, cx, cz, front, y) {
  let c = grp(g, cx, y, cz, front);
  for (let sx of [-1, 1])
    for (let sz of [-1, 1]) fbox(c, sx * .22, 0, sz * .2, .03, .42, .03, MAT.teak);
  fbox(c, 0, .42, 0, .5, .03, .46, MAT.teak);
  let b = fbox(c, 0, .45, -.22, .5, .38, .03, MAT.teak);
  b.rotation.x = -.1, soft(c, 0, .45, .02, .46, .05, .42, MAT.outdoorFab, .02)
}

function lantern(g, x, z, y, s = 1) {
  fbox(g, x, y, z, .2 * s, .03, .2 * s, MAT.blackMetal), fbox(g, x, y + .03, z, .18 * s, .3 * s, .18 * s, MAT.glassware), fbox(g, x, y + .03 + .3 * s, z, .22 * s, .03, .22 * s, MAT.blackMetal), cyl(g, x, y + .04, z, .03, .03, .12, MAT.white, 10), sphere(g, x, y + .18, z, .01, MAT.flame, 1, 1.8, 1, 8)
} {
  let g = levelGroups[0],
    y = FL[0],
    c = y + CLEAR[0];
  shower(g, 0, 0, .9, .9, y, [
    [.9, 0, .9, .9],
    [0, .9, .55, .9]
  ]), toilet(g, 1.5, .3, "+z", y), vanity(g, 2.08, 0, 2.95, .46, "+z", y), towelRail(g, 1.15, 1.95, y, "-z", .6), bathMat(g, .5, 1.25, y), smallPlant(g, .12, 1.85, y, 1.6), downlight(g, 1.5, 1, c), bed(g, 3.42, .12, 5.38, 1.06, "+x", y), nightstand(g, 5.15, 1.36, y), art(g, 5.45, 1.68, .6, .55, .42, "-x", 0), rug(g, 4.25, 1.5, 1.7, .85, y, SLOT.rugBed), pendantV(g, 4.3, 1, c, .45), bed(g, 5.62, .12, 7.58, 1.06, "-x", y), nightstand(g, 5.85, 1.36, y), art(g, 5.55, 1.68, .6, .55, .42, "+x", 1), rug(g, 6.65, 1.5, 1.6, .85, y, SLOT.rugBed), curtain(0, "z", 8, -1, [
    [.05, .42],
    [1.58, 1.95]
  ], .05, 1.95), smallPlant(g, 7.8, 1.8, y, 1.8), pendantV(g, 6.7, 1, c, .45), kitchenRun(g, 2.05, 3.05, 2.67, 5.8, "+x", y, {
    upper: !0,
    splash: .53
  }), tallUnit(g, 2.05, 5.8, 2.67, 6.55, y, "+x"), sinkAndTap(g, 2.36, 4.75, y, "+x"), hob(g, 2.36, 3.7, y, "+x"), cyl(g, 2.3, y + .92, 4.2, .07, .08, .2, SLOT.metal, 20), fbox(g, 2.4, y + .92, 5.35, .3, .02, .4, SLOT.wood), sphere(g, 2.42, y + .98, 5.35, .06, MAT.bread, 1, .7, 1.9), smallPlant(g, 2.25, 3.25, y + .92), rug(g, 3.65, 4.6, 1.5, 2, y, SLOT.rugDining), diningTable(g, 3.65, 4.6, .8, 1.2, y), diningChair(g, 3.65, 3.78, "+z", y), diningChair(g, 3.65, 5.42, "-z", y), placeSetting(g, 3.65, 4.2, y, 0, 1), placeSetting(g, 3.65, 5, y, 0, -1), branchVase(g, 3.8, 4.6, y + .76, .28), pendantV(g, 3.65, 4.6, c, .7), rug(g, 6.75, 4.95, 2.3, 1.7, y, SLOT.rugMain), sofa(g, 5.7, 5.78, 7.85, 6.52, "-z", y), coffeeTable(g, 6.75, 4.95, y, "S"), lowUnit(g, 6.4, 3.87, 7.7, 4.25, y, "+z", .5, 1.15), art(g, 6.75, 1.5, 6.55, 1, .7, "-z", 2), floorLamp(g, 5.3, 6.25, y), fiddle(g, 4.3, 6.2, y, .9), curtain(0, "z", 8, -1, [
    [4.35, 4.85],
    [6.25, 6.55]
  ], 4.3, 6.55), hooks(g, 6.4, 7.85, 3.73, y, 5), bench(g, 6.8, 3.33, 7.6, 3.72, y, "-z"), basket(g, 6.35, 3.45, y, .14, .28);
  for (let [dx, dz] of [
      [4.6, 3],
      [6.9, 3],
      [6.9, 5.2]
    ]) downlight(g, dx, dz, c);
  shelvesStyled(g, .05, 2.3, .45, 5.35, y, 2, 4, "+x");
  for (let i = 0; i < 3; i++) basket(g, 1.4, 3.3 + i * .6, y, .2, .3);
  wardrobe(g, 3.2, 8.1, 7, 8.68, y, 2.3, "-z"), bench(g, 7.12, 8.2, 7.95, 8.62, y, "-z"), basket(g, 7.55, 8.42, y + 0, .14, .25);
  let con = lowUnit(g, 4.2, 6.46, 5.5, 6.78, y, "+z", .8);
  tableLamp(g, 4.5, 6.62, y + .8, .9), cyl(g, 5.15, y + .8, 6.62, .12, .06, .06, SLOT.ceramic, 24), mirrorV(g, 4.85, 1.55, 6.45, .7, .9, "+z"), art(g, 6.75, 1.5, 6.45, 1, .75, "+z", 3), rug(g, 5, 7.45, 3.6, .9, y, SLOT.rugRunner), olive(g, 7.55, 6.95, y, .85);
  for (let x of [3, 4.8, 6.6]) downlight(g, x, 7.4, c);
  downlight(g, 1, 7.75, c), washer(g, .35, 8.5, y), washer(g, .35, 8.5, y + .86), kitchenRun(g, .05, 9.1, .67, 10.6, "+x", y, {
    upper: !0,
    splash: .53,
    front: SLOT.kFront
  }), sinkAndTap(g, .36, 9.9, y, "+x"), basket(g, 1.4, 10.3, y, .2, .35);
  for (let i = 0; i < 3; i++) soft(g, .36, y + .92 + i * .06, 9.5, .3, .06, .25, SLOT.towel, .02);
  downlight(g, 1, 9.5, c), shelvesStyled(g, .05, 11, .6, 14.9, y, 2.1, 4, "+x"), CAR_SLOTS.push([g, 5.3, 12.6, y]), fbox(g, 7.9, y + 1.1, 10, .15, .35, .25, MAT.white), fbox(g, 7.95, y + 1.2, 10, .05, .12, .12, MAT.black);
  for (let z of [10.5, 14]) {
    let l = fbox(g, 5, c - .06, z, 1.5, .05, .12, MAT.bulb);
    l.castShadow = !1
  }
} {
  let g = levelGroups[1],
    y = FL[1],
    c = y + CLEAR[1];
  bed(g, .7, .14, 2.3, 2.24, "-z", y), nightstand(g, .4, .36, y), nightstand(g, 2.6, .36, y), art(g, 1.5, y + 1.68, 0, 1, .55, "+z", 4), wardrobe(g, .05, 2.8, 2.35, 3.37, y, 2.4, "-z"), rug(g, 1.5, 1.6, 2.4, 2.2, y, SLOT.rugBed), curtain(1, "z", 0, 1, [
    [.3, .78],
    [2.42, 2.9]
  ], .3, 2.95), pendantV(g, 1.5, 1.3, c, .4), toilet(g, .32, 4.62, "+x", y), vanity(g, 1.45, 3.45, 2.45, 3.91, "+z", y), art(g, 1.25, y + 1.55, 5.35, .42, .52, "-z", 5), downlight(g, 1.5, 4.7, c), tallUnit(g, 3.05, 0, 4.25, .62, y, "+z"), kitchenRun(g, 4.25, 0, 7.38, .62, "+z", y, {
    splash: .17
  }), kitchenRun(g, 7.38, 0, 8, 3.6, "-x", y, {
    upper: !0,
    splash: .53
  }), sinkAndTap(g, 6.1, .31, y, "+z"), hob(g, 7.69, 2.2, y, "-x"), fbox(g, 7.82, y + 1.42, 2.2, .36, .03, .88, SLOT.metal), fbox(g, 4.62, y + 1.5, .12, .7, .03, .24, SLOT.wood), cyl(g, 4.45, y + 1.53, .12, .06, .05, .14, SLOT.ceramic, 20), cyl(g, 4.65, y + 1.53, .12, .05, .05, .2, SLOT.ceramic, 20), sphere(g, 4.85, y + 1.6, .12, .06, SLOT.ceramic), fbox(g, 4.55, y + .92, .3, .26, .36, .34, MAT.blackMetal), fbox(g, 4.55, y + 1, .48, .14, .1, .02, SLOT.metal), fbox(g, 5.35, y + .92, .32, .42, .025, .3, SLOT.wood), sphere(g, 5.35, y + .99, .32, .07, MAT.bread, 1.9, .7, 1);
  for (let i = 0; i < 3; i++) cyl(g, 7.62 + i * .07, y + .92, 1.45, .025, .025, .22 + i * .03, MAT.amber, 12);
  cyl(g, 7.65, y + .92, .95, .07, .08, .2, SLOT.metal, 20), cyl(g, 6.75, y + .92, .28, .06, .06, .16, SLOT.ceramic, 18);
  for (let x of [5.4, 5.75, 6.85]) smallPlant(g, x, .1, y + 1.1, .8);
  kitchenRun(g, 4.05, 1.4, 6.25, 2.6, "+z", y, {
    front: SLOT.kIsland
  }), fbox(g, 5.15, y + .88, 2.75, 2.22, .04, .32, SLOT.counter);
  for (let x of [4.5, 5.15, 5.8]) {
    cyl(g, x, y, 3.2, .18, .18, .015, SLOT.metal, 24), cyl(g, x, y, 3.2, .02, .02, .62, SLOT.metal, 8), soft(g, x, y + .62, 3.2, .36, .06, .36, SLOT.chairSeat, .025);
    let b = soft(g, x, y + .68, 3.36, .34, .16, .03, SLOT.chairSeat, .012);
    b.rotation.x = -.12
  }
  let fb = cyl(g, 5.6, y + .92, 1.95, .17, .09, .08, SLOT.ceramic, 32);
  for (let i = 0; i < 6; i++) sphere(g, 5.6 + Math.cos(i) * .07, y + 1 + i % 2 * .03, 1.95 + Math.sin(i) * .07, .04, MAT.fruit[i % 4]);
  flowers(g, 4.65, 1.85, y + .92), fbox(g, 6, y + .92, 2.15, .24, .04, .3, MAT.book[2]), fbox(g, 6, y + .96, 2.15, .22, .035, .28, MAT.book[0]);
  for (let x of [4.5, 5.15, 5.8]) pendantV(g, x, 2.1, c, .8);
  rug(g, 6.1, 5.85, 2.4, 3.1, y, SLOT.rugDining), diningTable(g, 6.1, 5.85, 1, 2.1, y);
  for (let z of [5.2, 5.85, 6.5]) diningChair(g, 5.33, z, "+x", y), diningChair(g, 6.87, z, "-x", y), placeSetting(g, 5.83, z, y, 1, 0), placeSetting(g, 6.37, z, y, -1, 0);
  centerpiece(g, 6.1, 5.85, y, "z"), diningLight(g, 6.1, 5.85, c, "z"), fiddle(g, .45, 7.95, y), lowUnit(g, 7.52, 7.5, 8, 8.55, y, "-x", .7), tableLamp(g, 7.76, 7.75, y + .7), branchVase(g, 7.76, 8.3, y + .7, .42), art(g, 8, y + 1.62, 8.03, .85, 1.05, "-x", 6), rug(g, 4, 10.3, 3.8, 2.7, y, SLOT.rugMain), sofa(g, 2.3, 8.8, 5.7, 9.78, "+z", y), coffeeTable(g, 4, 10.55, y, "L"), accentChair(g, 6.3, 9.75, 7.15, 10.65, "-x", y), sideTable(g, 1.98, 9.3, y), tableLamp(g, 1.98, 9.3, y + .53, .95), floorLamp(g, 7.45, 9.45, y, "-x"), stove(g, .45, 8.1, y, c), olive(g, .62, 11.45, y), fiddle(g, 7.5, 11.3, y, 1.1), basket(g, 1.5, 11.6, y, .2, .32), soft(g, 1.5, y + .3, 11.6, .3, .12, .25, SLOT.throw, .05), curtain(1, "z", 0, 1, [
    [8.6, 9.02],
    [11.18, 11.6]
  ], 8.55, 11.65), curtain(1, "z", 8, -1, [
    [11.18, 11.7]
  ], 8.55, 11.75), curtain(1, "x", 12, -1, [
    [.3, .98],
    [7.02, 7.65]
  ], .25, 7.7);
  for (let x of [1.6, 4, 6.4])
    for (let z of [8.3, 11]) downlight(g, x, z, c);
  diningTable(g, 2, 13.6, 1.6, .9, y);
  for (let x of [1.5, 2.5]) outdoorChair(g, x, 12.9, "+z", y), outdoorChair(g, x, 14.3, "-z", y);
  lantern(g, 2, 13.6, y + .76, .8);
  {
    let s = place(g, 5, 13.95, 7.6, 14.8, y, "-z");
    soft(s.g, 0, 0, 0, s.w, .4, s.d, MAT.teak, .03), soft(s.g, 0, .4, .05, s.w - .1, .14, s.d - .15, MAT.outdoorFab, .05), soft(s.g, 0, .4, -s.d / 2 + .1, s.w, .4, .15, MAT.outdoorFab, .05), colRect(5, 13.95, 7.6, 14.8, y, y + .8)
  }
  fbox(g, 6.3, y, 13.2, .9, .35, .5, MAT.teak, !0), olive(g, 7.7, 12.4, y, .9), olive(g, .3, 14.6, y, .9), lantern(g, .4, 12.3, y, 1.4), lantern(g, 7.75, 14.6, y, 1.2)
} {
  let g = levelGroups[2],
    y = FL[2],
    c = y + CLEAR[2];
  bed(g, .14, 3.15, 2.14, 4.75, "-x", y), nightstand(g, .3, 2.9, y), nightstand(g, .3, 5, y), art(g, 0, y + 1.66, 3.95, 1, .58, "+x", 7), wardrobe(g, 2.45, 2.55, 3.05, 4.25, y, 2.3, "-x"), rug(g, 1.55, 3.95, 1.8, 2.4, y, SLOT.rugBed), curtain(2, "x", 2.5, 1, [
    [.12, .58]
  ], .1, 2.42), pendantV(g, 1.3, 3.95, c, .4), bed(g, 5.86, 3.2, 7.86, 4.8, "+x", y), nightstand(g, 7.7, 2.92, y), nightstand(g, 7.7, 5.08, y), art(g, 8, y + 1.68, 4, 1.15, .62, "-x", 8), bench(g, 5.32, 3.45, 5.72, 4.55, y, "-x"), rug(g, 6.6, 4, 2.5, 2.6, y, SLOT.rugBed), curtain(2, "x", 2.5, 1, [
    [5.22, 5.68],
    [7.42, 7.88]
  ], 5.2, 7.92), olive(g, 5.45, 2.88, y, .85), pendantV(g, 6.6, 4, c, .4), vanity(g, 7.43, 5.72, 7.99, 7.46, "-x", y), tub(g, 5.6, 7.95, 7.34, 8.7, y), shower(g, 7.42, 7.72, 8, 8.75, y, [
    [7.42, 7.95, 7.42, 8.75]
  ]), toilet(g, 6.45, 5.82, "+z", y), towelRail(g, 5.85, 5.55, y, "+z", .55), bathMat(g, 6.45, 7.55, y), art(g, 6.45, y + 1.6, 5.55, .4, .5, "+z", 9), smallPlant(g, 5.75, 8.55, y + .58, 1.3), downlight(g, 6.3, 6.5, c), downlight(g, 6.5, 8, c), rug(g, 4.1, 5, .9, 4, y, SLOT.rugRunner), art(g, 3.15, y + 1.5, 3.4, .6, .8, "+x", 10), art(g, 5.05, y + 1.5, 3.4, .6, .8, "-x", 11), fiddle(g, 4.75, 7.25, y, .8);
  for (let z of [3.5, 6, 8]) downlight(g, 4.1, z, c);
  rug(g, 5.2, 10.4, 3.4, 2.6, y, SLOT.rugMain), sofa(g, 2.9, 9.2, 3.95, 11.6, "+x", y), coffeeTable(g, 5.1, 10.4, y, "L", "z"), lowUnit(g, 7.5, 9.4, 7.98, 11.4, y, "-x", .5, 1.65), shelvesStyled(g, 5.25, 8.8, 7.85, 9.15, y, 2.1, 5, "+z"), floorLamp(g, 3.2, 11.82, y, "+x"), accentChair(g, .9, 10.55, 1.8, 11.45, "+x", y), sideTable(g, 1.35, 11.75, y), fiddle(g, 1.25, 9.25, y), curtain(2, "x", 12, -1, [
    [.3, .98],
    [7.02, 7.65]
  ], .25, 7.7), curtain(2, "z", 0, 1, [
    [8.88, 9.38],
    [11.42, 11.7]
  ], 8.85, 11.72), pendantV(g, 5.1, 10.4, c, .5);
  {
    let s = place(g, .35, .15, 2.65, 1, y, "+z");
    soft(s.g, 0, 0, 0, s.w, .38, s.d, MAT.teak, .03), soft(s.g, 0, .38, .05, s.w - .1, .14, s.d - .15, MAT.outdoorFab, .05), soft(s.g, 0, .38, -s.d / 2 + .1, s.w, .4, .15, MAT.outdoorFab, .05), colRect(.35, .15, 2.65, 1, y, y + .8)
  }
  fbox(g, 1.5, y, 1.65, .9, .38, .5, MAT.teak, !0), lantern(g, 1.3, 1.65, y + .38, .7);
  for (let x of [5.6, 7.2]) outdoorChair(g, x, .55, "+z", y);
  olive(g, 3.3, .25, y, 1), olive(g, 7.85, 2.15, y, .8)
} {
  let v = new Vector3,
    inv = new Matrix4,
    box3 = new Box3,
    meshes = [];
  levelGroups[2].traverse(o => {
    o.isMesh && !o.isInstancedMesh && meshes.push(o)
  });
  let fixtureTop = FL[2] + CLEAR[2];
  for (let m of meshes) {
    m.updateWorldMatrix(!0, !1), box3.setFromObject(m);
    let ext = box3.min.x < -.05 || box3.max.x > 8.05 || box3.min.z < ROOF_Z0 - .05 || box3.max.z > ROOF_Z1 + .05,
      zc = (box3.min.z + box3.max.z) / 2;
    if (!ext && box3.min.y > fixtureTop - .75 && box3.max.y <= fixtureTop + .02 && box3.max.y - box3.min.y < .75) {
      m.position.y += CEIL3(zc) - fixtureTop;
      continue
    }
    if (box3.max.y <= fixtureTop + .01) continue;
    let g = m.geometry.clone(),
      p = g.attributes.position;
    inv.copy(m.matrixWorld).invert();
    let changed = !1;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      let lim = CEIL3(v.z) + (ext ? .45 : 0);
      v.y > lim && (v.y = lim, v.applyMatrix4(inv), p.setXYZ(i, v.x, v.y, v.z), changed = !0)
    }
    changed && (g.computeVertexNormals(), g.computeBoundingBox(), g.computeBoundingSphere(), m.geometry = g)
  }
  for (let a of lightAnchors) a.L === 2 && a.p.y > fixtureTop - .6 && (a.p.y += CEIL3(a.p.z) - fixtureTop);
  let HY = ROOMS[0].filter(r => /hybel/i.test(r.name)),
    inHy = (x, z) => HY.some(r => x > r.x0 - .05 && x < r.x1 + .05 && z > r.z0 - .05 && z < r.z1 + .05);
  for (let r of HY) {
    let w = r.x1 - r.x0,
      d = r.z1 - r.z0,
      pg = new PlaneGeometry(w, d);
    pg.rotateX(Math.PI / 2);
    let c = new Mesh(pg, MAT.ceiling);
    c.position.set((r.x0 + r.x1) / 2, FL[0] + 2.4, (r.z0 + r.z1) / 2), c.receiveShadow = !0, levelGroups[0].add(c)
  }
  let m0 = [];
  levelGroups[0].traverse(o => {
    o.isMesh && m0.push(o)
  });
  for (let m of m0) {
    box3.setFromObject(m);
    let cx = (box3.min.x + box3.max.x) / 2,
      cz = (box3.min.z + box3.max.z) / 2;
    box3.min.y > FL[0] + 2.05 && box3.max.y <= FL[0] + CLEAR[0] + .02 && box3.max.y - box3.min.y < .7 && inHy(cx, cz) && (m.position.y -= CLEAR[0] - 2.4)
  }
  for (let a of lightAnchors) a.L === 0 && a.p.y > FL[0] + 2.1 && inHy(a.p.x, a.p.z) && (a.p.y -= CLEAR[0] - 2.4)
}
var SD = window.SITE_DATA,
  siteW = new Group;
scene.add(siteW);
var siteOverlay = new Group;
siteOverlay.visible = !1;
scene.add(siteOverlay);
var dec16 = b64 => {
  let s = atob(b64),
    u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return new Int16Array(u8.buffer)
};
var GEO = (() => {
    let th = SD.theta * Math.PI / 180,
      nE = -Math.cos(th),
      nN = Math.sin(th),
      uE = Math.sin(th),
      uN = Math.cos(th),
      [OE, ON] = SD.O,
      toW = (E, N) => [(E - OE) * nE + (N - ON) * nN, (E - OE) * uE + (N - ON) * uN],
      toEN = (x, z) => [OE + nE * x + uE * z, ON + nN * x + uN * z],
      F = SD.fine,
      Fh2 = dec16(F.h),
      C2 = SD.coarse,
      Ch2 = dec16(C2.h),
      P2 = SD.patch,
      Ph = dec16(P2.h),
      bil = (arr, S, i, j, k) => {
        i = Math.min(Math.max(i, 0), S - 1.0001), j = Math.min(Math.max(j, 0), S - 1.0001);
        let i0 = Math.floor(i),
          j0 = Math.floor(j),
          fi = i - i0,
          fj = j - j0,
          a = j0 * S + i0;
        return (arr[a] * (1 - fi) * (1 - fj) + arr[a + 1] * fi * (1 - fj) + arr[a + S] * (1 - fi) * fj + arr[a + S + 1] * fi * fj) * k
      },
      fineAt = (E, N) => bil(Fh2, F.S, E - F.E0, N - F.N0, .01),
      coarseAt = (E, N) => bil(Ch2, C2.S, (E - C2.E0) / C2.step, (N - C2.N0) / C2.step, .1),
      inFine = (E, N, m = 0) => E >= F.E0 + m && E <= F.E0 + F.S - 1 - m && N >= F.N0 + m && N <= F.N0 + F.S - 1 - m,
      inPatch = (x, z, m = 0) => x >= P2.x0 + m && x <= P2.x0 + (P2.nx - 1) * P2.dx - m && z >= P2.z0 + m && z <= P2.z0 + (P2.nz - 1) * P2.dz - m,
      patchAt = (x, z) => {
        let i = (x - P2.x0) / P2.dx,
          j = (z - P2.z0) / P2.dz,
          i0 = Math.min(Math.floor(i), P2.nx - 2),
          j0 = Math.min(Math.floor(j), P2.nz - 2),
          fi = i - i0,
          fj = j - j0,
          a = j0 * P2.nx + i0;
        return fi + fj <= 1 ? (Ph[a] + (Ph[a + 1] - Ph[a]) * fi + (Ph[a + P2.nx] - Ph[a]) * fj) * .01 : (Ph[a + P2.nx + 1] + (Ph[a + P2.nx] - Ph[a + P2.nx + 1]) * (1 - fi) + (Ph[a + 1] - Ph[a + P2.nx + 1]) * (1 - fj)) * .01
      };
    return {
      toW,
      toEN,
      fineAt,
      coarseAt,
      inFine,
      inPatch,
      patchAt,
      heightW: (x, z) => {
        if (inPatch(x, z)) return patchAt(x, z);
        let [E, N] = toEN(x, z);
        return inFine(E, N) ? fineAt(E, N) : coarseAt(E, N)
      },
      Ph
    }
  })(),
  heightW = GEO.heightW,
  SM = {};
{
  let T2 = (px2, draw, metres) => makeTex(px2, metres, draw);
  SM.paving = M({
    map: T2(512, (g, p) => {
      g.fillStyle = "#8f8b84", g.fillRect(0, 0, p, p);
      let r = rnd(11);
      for (let y = 0; y < 6; y++)
        for (let x = 0; x < 3; x++) {
          let v = 128 + (r() - .5) * 22;
          g.fillStyle = `rgb(${v+14},${v+10},${v+4})`, g.fillRect(x * p / 3 + y % 2 * p / 6 % (p / 3), y * p / 6, p / 3 - 3, p / 6 - 3), g.fillRect(x * p / 3 - p / 3 + y % 2 * p / 6, y * p / 6, p / 3 - 3, p / 6 - 3)
        }
      noise(g, p, 18, 12)
    }, 1.8),
    roughness: .82
  }), SM.asphalt = M({
    map: T2(512, (g, p) => {
      g.fillStyle = "#545558", g.fillRect(0, 0, p, p), noise(g, p, 34, 13);
      let r = rnd(14);
      for (let i = 0; i < 500; i++) g.fillStyle = `rgba(${170+r()*40},${165+r()*40},${160+r()*40},.35)`, g.fillRect(r() * p, r() * p, 1.5, 1.5)
    }, 3),
    roughness: .92
  }), SM.stone = M({
    map: T2(512, (g, p) => {
      g.fillStyle = "#5d5b57", g.fillRect(0, 0, p, p);
      let r = rnd(21),
        y = 0;
      for (; y < p;) {
        let h = 34 + r() * 40,
          x = -r() * 60;
        for (; x < p;) {
          let w = 50 + r() * 80,
            v = 105 + r() * 70,
            t = r() * 14;
          g.fillStyle = `rgb(${v+t},${v+t*.6},${v-4})`, g.beginPath(), g.roundRect(x + 2, y + 2, w - 4, h - 4, 9), g.fill(), x += w
        }
        y += h
      }
      noise(g, p, 26, 22)
    }, 1.6),
    roughness: .95
  }), SM.render = M({
    map: T2(256, (g, p) => {
      g.fillStyle = "#a7a5a0", g.fillRect(0, 0, p, p), noise(g, p, 16, 31)
    }, 2),
    roughness: .93
  }), SM.concreteKerb = M({
    map: T2(256, (g, p) => {
      g.fillStyle = "#c9c6bf", g.fillRect(0, 0, p, p), noise(g, p, 20, 32)
    }, 1.5),
    roughness: .9
  }), SM.fence = M({
    map: T2(256, (g, p) => {
      g.fillStyle = "#26221f", g.fillRect(0, 0, p, p);
      for (let y = 0; y < p; y += p / 10) g.fillStyle = "#121010", g.fillRect(0, y, p, 4), g.fillStyle = "rgba(255,255,255,.04)", g.fillRect(0, y + 5, p, 2);
      noise(g, p, 14, 33)
    }, 1),
    roughness: .8
  }), SM.kerb = M({
    color: 10262931,
    roughness: .85
  }), SM.post = M({
    color: 3815994,
    roughness: .6,
    metalness: .3
  }), SM.water = M({
    color: 3099480,
    roughness: .08,
    metalness: .25,
    envMapIntensity: 1.4
  }), SM.hills = M({
    color: 4082495,
    roughness: 1,
    fog: !0
  });
  for (let [k, sc] of [
      ["paving", .9],
      ["stone", 2.2],
      ["render", .6],
      ["concreteKerb", .7],
      ["asphalt", .5],
      ["fence", .8]
    ]) SM[k].bumpMap = SM[k].map, SM[k].bumpScale = sc;
  if (SD.surf) {
    let L = new TextureLoader,
      ld = (k, rep, srgb) => {
        let t = L.load(SD.surf.tex[k]);
        return t.wrapS = t.wrapT = RepeatWrapping, t.repeat.set(1 / rep, 1 / rep), t.anisotropy = MAX_ANISO, srgb && (t.colorSpace = SRGBColorSpace), t
      };
    SM.asphalt = M({
      map: ld("asphalt", 3, !0),
      normalMap: ld("asphalt_n", 3),
      normalScale: new Vector2(.8, .8),
      color: 14211288,
      roughness: .86
    }), SM.gravel = M({
      map: ld("gravel", .8, !0),
      normalMap: ld("gravel_n", .8),
      normalScale: new Vector2(1.2, 1.2),
      roughness: .95
    }), SM.castConcrete = M({
      map: ld("concrete", 2.4, !0),
      normalMap: ld("concrete_n", 2.4),
      normalScale: new Vector2(.6, .6),
      roughness: .88
    }), SM.render.map = ld("concrete", 1.6, !0), SM.render.normalMap = ld("concrete_n", 1.6), SM.render.bumpMap = null
  }
}
var loadImg = src => new Promise(r => {
    if (!src) return r(null);
    let im = new Image;
    im.onload = () => r(im), im.onerror = () => r(null), im.src = src
  }),
  ORTHO_IMG = SD.ortho ? {
    fine: await loadImg(SD.ortho.fine),
    coarse: await loadImg(SD.ortho.coarse)
  } : {};
{
  let cr = document.createElement("div");
  cr.textContent = SD.ortho && SD.ortho.credit || "", cr.style.cssText = "position:fixed;left:10px;bottom:calc(6px + env(safe-area-inset-bottom,0px));font:10px system-ui,sans-serif;color:rgba(255,255,255,.75);text-shadow:0 1px 2px #000;pointer-events:none;z-index:4", document.body.append(cr)
}
var PAL = {
  lawn: "#5f7d3a",
  lawn2: "#6c8a41",
  rough: "#66683f",
  rock: "#7c7a73",
  rockD: "#5f5e59",
  wood: "#3d5030",
  yard: "#8a877f",
  asphalt: "#4a4b4e",
  gravel: "#9a958a",
  water: "#3b5664",
  path: "#8f8b84"
};

function paintGround(px2, E0, N0, size, detail) {
  let c = document.createElement("canvas");
  c.width = c.height = px2;
  let g = c.getContext("2d"),
    s = px2 / size,
    X = E => (E - E0) * s,
    Y = N => (1 - (N - N0) / size) * px2,
    P2 = ([x, z]) => {
      let [E, N] = GEO.toEN(x, z);
      return [X(E), Y(N)]
    },
    poly = (pts, close = !0) => {
      g.beginPath(), pts.forEach((p, i) => {
        let [a, b] = P2(p);
        i ? g.lineTo(a, b) : g.moveTo(a, b)
      }), close && g.closePath()
    };
  g.fillStyle = PAL.lawn, g.fillRect(0, 0, px2, px2);
  let r = rnd(px2),
    photo = detail ? ORTHO_IMG.fine : ORTHO_IMG.coarse;
  if (photo) {
    if (g.drawImage(photo, 0, 0, px2, px2), detail && SD.newlot) {
      g.save(), poly(SD.newlot), g.clip(), g.fillStyle = PAL.lawn, g.fillRect(0, 0, px2, px2);
      for (let i = 0; i < 9e3; i++) {
        let v = r();
        g.fillStyle = v < .4 ? "rgba(122,150,62,.2)" : v < .8 ? "rgba(62,86,40,.2)" : "rgba(140,128,78,.14)", g.beginPath(), g.arc(r() * px2, r() * px2, 2 + r() * 12, 0, 6.283), g.fill()
      }
      g.restore()
    }
    if (detail) {
      g.lineJoin = "round", g.lineCap = "round";
      for (let rd of SD.roads)
        if (rd.k === "service" && rd.p.some(([x, z]) => Math.hypot(x + 10, z - 30) < 12)) {
          g.strokeStyle = "rgba(150,140,122,.55)", g.lineWidth = (rd.w + .6) * s, poly(rd.p, !1), g.stroke(), g.strokeStyle = "rgba(176,166,146,.6)", g.lineWidth = (rd.w - .4) * s, poly(rd.p, !1), g.stroke();
          for (let i = 0; i < 2500; i++) {
            let k = Math.floor(r() * (rd.p.length - 1)),
              f = r(),
              [ax, az] = rd.p[k],
              [bx, bz] = rd.p[k + 1],
              x = ax + (bx - ax) * f + (r() - .5) * rd.w,
              z = az + (bz - az) * f + (r() - .5) * rd.w,
              [u, v] = P2([x, z]);
            g.fillStyle = r() < .5 ? "rgba(110,102,88,.35)" : "rgba(205,196,178,.35)", g.fillRect(u, v, 1.5, 1.5)
          }
        }
    }
    let t2 = new CanvasTexture(c);
    return t2.colorSpace = SRGBColorSpace, t2.anisotropy = MAX_ANISO, t2.wrapS = t2.wrapT = ClampToEdgeWrapping, t2
  }
  for (let i = 0; i < (detail ? 26e3 : 9e3); i++) {
    let v = r();
    g.fillStyle = v < .33 ? "rgba(122,140,62,.16)" : v < .66 ? "rgba(62,84,40,.18)" : "rgba(140,128,78,.12)", g.beginPath(), g.arc(r() * px2, r() * px2, (detail ? 3 : 1.5) + r() * (detail ? 18 : 7), 0, 6.283), g.fill()
  }
  let step2 = detail ? 1 : 6,
    n = Math.floor(size / step2);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      let E = E0 + i * step2,
        N = N0 + j * step2,
        h = detail ? GEO.fineAt(E, N) : GEO.coarseAt(E, N),
        hx = detail ? GEO.fineAt(E + step2, N) : GEO.coarseAt(E + step2, N),
        hy = detail ? GEO.fineAt(E, N + step2) : GEO.coarseAt(E, N + step2),
        sl = Math.hypot(hx - h, hy - h) / step2;
      if (sl > .42) {
        let k = Math.min(1, (sl - .42) / .5),
          rr = r();
        g.fillStyle = sl > .75 ? rr < .5 ? PAL.rock : PAL.rockD : PAL.rough, g.globalAlpha = .35 + .55 * k, g.beginPath(), g.ellipse(X(E + step2 / 2), Y(N + step2 / 2), step2 * s * (.6 + rr * .5), step2 * s * (.5 + r() * .5), r() * 3, 0, 6.283), g.fill()
      }
    }
  g.globalAlpha = 1;
  for (let a of SD.areas)(a.k === "wood" || a.k === "forest" || a.k === "scrub") && (g.fillStyle = PAL.wood, poly(a.p), g.fill()), a.k === "water" && (g.fillStyle = PAL.water, poly(a.p), g.fill()), a.k === "pitch" && (g.fillStyle = "#4f7a3a", poly(a.p), g.fill());
  g.lineJoin = "round", g.lineCap = "round";
  for (let b of SD.bld) g.fillStyle = PAL.yard, g.strokeStyle = PAL.yard, g.lineWidth = (b.k ? 3.2 : 1.6) * s, poly(b.p), g.fill(), g.stroke();
  for (let pass of [0, 1])
    for (let rd of SD.roads) g.strokeStyle = pass ? rd.k === "footway" || rd.k === "path" || rd.k === "steps" ? PAL.path : rd.k === "track" ? PAL.gravel : PAL.asphalt : PAL.gravel, g.lineWidth = (rd.w + (pass ? 0 : .9)) * s, poly(rd.p, !1), g.stroke();
  if (detail) {
    let lot = SD.parcels.find(p => p.id === "11/104");
    g.save(), poly(lot.p), g.clip();
    for (let i = 0; i < 2600; i++) g.fillStyle = r() < .5 ? "rgba(112,150,62,.22)" : "rgba(80,110,44,.18)", g.beginPath(), g.arc(r() * px2, r() * px2, 2 + r() * 10, 0, 6.283), g.fill();
    g.restore()
  }
  let t = new CanvasTexture(c);
  return t.colorSpace = SRGBColorSpace, t.anisotropy = MAX_ANISO, t.wrapS = t.wrapT = ClampToEdgeWrapping, t
}
var detailTex = makeTex(512, 1, (g, p) => {
    g.fillStyle = "#808080", g.fillRect(0, 0, p, p);
    let r = rnd(41);
    for (let i = 0; i < 9e3; i++) {
      let v = 70 + r() * 120;
      g.strokeStyle = `rgb(${v},${v},${v})`, g.lineWidth = 1;
      let x = r() * p,
        y = r() * p,
        a = -1.2 - r() * .7;
      g.beginPath(), g.moveTo(x, y), g.lineTo(x + Math.cos(a) * 6, y + Math.sin(a) * 9), g.stroke()
    }
    noise(g, p, 30, 42)
  }, {
    data: !0
  }),
  SURF = (() => {
    if (!SD.surf) return null;
    let L = new TextureLoader,
      T2 = {};
    for (let [k, v] of Object.entries(SD.surf.tex)) {
      let t = L.load(v);
      t.wrapS = t.wrapT = RepeatWrapping, t.anisotropy = MAX_ANISO, k.endsWith("_n") || (t.colorSpace = SRGBColorSpace), T2[k] = t
    }
    let mask = L.load(SD.surf.mask);
    return mask.anisotropy = 4, {
      T: T2,
      mask
    }
  })();

function terrainMat(map, detailScale, surf = !1) {
  // TSL port of the old onBeforeCompile detail shader (only used when site3d.glb is missing)
  let m = new MeshStandardNodeMaterial({
      roughness: .97
    }),
    w = positionWorld.xz,
    d1 = texture(detailTex, w.mul(detailScale)).r,
    d2 = texture(detailTex, w.mul(detailScale * .137)).r;
  return m.colorNode = texture(map).rgb.mul(d1.mul(.76).add(.62)).mul(d2.mul(.4).add(.8)), m
}

function boxW(L, h, t, mat, u0 = 0) {
  let g = new BoxGeometry(L, h, t),
    p = g.attributes.position,
    nn = g.attributes.normal,
    uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    let ax = Math.abs(nn.getX(i)),
      ay = Math.abs(nn.getY(i));
    uv.setXY(i, ay > .5 ? u0 + p.getX(i) + L / 2 : ax > .5 ? p.getZ(i) : u0 + p.getX(i) + L / 2, ay > .5 ? p.getZ(i) : p.getY(i) + h / 2)
  }
  return new Mesh(g, mat)
}

function gridMesh(nx, nz, posFn, uvFn, mat, skirt = 0, keep = null) {
  let verts = nx * nz,
    pos = new Float32Array((verts + (skirt ? 2 * (nx + nz) * 2 : 0)) * 3),
    uv = new Float32Array(pos.length / 3 * 2),
    idx = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      let k = j * nx + i,
        p = posFn(i, j),
        t = uvFn(i, j);
      pos.set(p, k * 3), uv.set(t, k * 2)
    }
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      let a = j * nx + i;
      keep && !keep(pos[a * 3], pos[a * 3 + 2]) || idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1)
    }
  if (skirt) {
    let k = verts,
      ring = [];
    for (let i = 0; i < nx; i++) ring.push(i);
    for (let j = 1; j < nz; j++) ring.push(j * nx + nx - 1);
    for (let i = nx - 2; i >= 0; i--) ring.push((nz - 1) * nx + i);
    for (let j = nz - 2; j > 0; j--) ring.push(j * nx);
    ring.push(0);
    let base = k;
    for (let v of ring) pos.set([pos[v * 3], pos[v * 3 + 1] - skirt, pos[v * 3 + 2]], k * 3), uv.set([uv[v * 2], uv[v * 2 + 1]], k * 2), k++;
    for (let q = 0; q < ring.length - 1; q++) {
      let a = ring[q],
        b = ring[q + 1],
        c = base + q,
        d = base + q + 1;
      idx.push(a, c, b, b, c, d)
    }
  }
  let g = new BufferGeometry;
  g.setAttribute("position", new BufferAttribute(pos, 3)), g.setAttribute("uv", new BufferAttribute(uv, 2)), g.setIndex(idx), g.computeVertexNormals();
  let nrm = g.attributes.normal,
    up = 0;
  for (let i = 0; i < Math.min(nrm.count, 5e3); i += 37) up += nrm.getY(i);
  if (up < 0) {
    let ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) {
      let t = ix[i + 1];
      ix[i + 1] = ix[i + 2], ix[i + 2] = t
    }
    g.computeVertexNormals()
  }
  let m = new Mesh(g, mat);
  return m.receiveShadow = !0, m.castShadow = !1, m.userData.kind = "terrain", siteW.add(m), m
}
var FS = SD.fine.S,
  FE0 = SD.fine.E0,
  FN0 = SD.fine.N0,
  Fh = dec16(SD.fine.h),
  fineMap = window.SITE3D ? detailTex : paintGround(MOBILE ? 1024 : 2048, FE0, FN0, FS - 1, !0),
  fineMat = terrainMat(fineMap, .55, !0),
  CS_ = SD.coarse.S,
  CST_ = SD.coarse.step,
  Ch = dec16(SD.coarse.h),
  coarseMat = terrainMat(window.SITE3D ? detailTex : paintGround(1024, SD.coarse.E0, SD.coarse.N0, (CS_ - 1) * CST_, !1), .12),
  SITE_R = 300;
gridMesh(CS_, CS_, (i, j) => {
  let E = SD.coarse.E0 + i * CST_,
    N = SD.coarse.N0 + j * CST_,
    [x, z] = GEO.toW(E, N);
  return [x, Ch[j * CS_ + i] * .1 - (GEO.inFine(E, N, 7) ? 3 : 0), z]
}, (i, j) => [i / (CS_ - 1), j / (CS_ - 1)], coarseMat, 0, (x, z) => Math.hypot(x - 4, z - 8) < SITE_R);
gridMesh(FS, FS, (i, j) => {
  let E = FE0 + i,
    N = FN0 + j,
    [x, z] = GEO.toW(E, N),
    h = Fh[j * FS + i] * .01;
  return [x, GEO.inPatch(x, z, 1.2) ? Math.min(h - .6, GEO.patchAt(x, z) - .35) : h, z]
}, (i, j) => [i / (FS - 1), j / (FS - 1)], fineMat, 2.5);
{
  let P2 = SD.patch;
  gridMesh(P2.nx, P2.nz, (i, j) => [P2.x0 + i * P2.dx, GEO.Ph[j * P2.nx + i] * .01, P2.z0 + j * P2.dz], (i, j) => {
    let [E, N] = GEO.toEN(P2.x0 + i * P2.dx, P2.z0 + j * P2.dz);
    return [(E - FE0) / (FS - 1), (N - FN0) / (FS - 1)]
  }, fineMat, .6)
} {
  let w = new Mesh(new CircleGeometry(SITE_R, 96), SM.water);
  w.rotation.x = -Math.PI / 2, w.position.set(4, -SD.FFL + .05, 8), w.userData.kind = "terrain", siteW.add(w)
}

function flatPoly(pts, y, mat, thick = .12) {
  let sh = new Shape(pts.map(([x, z]) => new Vector2(x, -z))),
    g = new ExtrudeGeometry(sh, {
      depth: thick,
      bevelEnabled: !1
    });
  g.rotateX(-Math.PI / 2), g.translate(0, y - thick, 0);
  let uv = g.attributes.uv,
    p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i), p.getZ(i));
  let m = new Mesh(g, mat);
  return m.receiveShadow = !0, siteW.add(m), m
}
var PV = SD.paved,
  LOT_NW_X = (() => {
    let P2 = SD.parcels.find(p => p.id === "11/104").p,
      best = null;
    for (let i = 0; i < P2.length - 1; i++) {
      let a2 = P2[i],
        b2 = P2[i + 1];
      if (Math.abs(b2[1] - a2[1]) < 5) continue;
      let mx = (a2[0] + b2[0]) / 2 + .3 * ((a2[1] + b2[1]) / 2);
      (!best || mx > best.mx) && (best = {
        a: a2,
        b: b2,
        mx
      })
    }
    let {
      a,
      b
    } = best;
    return z => a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
  })(),
  clipNW = (poly, m = .15) => {
    let out = [],
      inside = q => q[0] <= LOT_NW_X(q[1]) - m,
      n = poly.length;
    for (let i = 0; i < n; i++) {
      let A = poly[i],
        B = poly[(i + 1) % n],
        ia = inside(A),
        ib = inside(B);
      if (ia && out.push(A), ia !== ib) {
        let lo = 0,
          hi = 1;
        for (let k = 0; k < 30; k++) {
          let t = (lo + hi) / 2,
            q = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
          inside(q) === ia ? lo = t : hi = t
        }
        out.push([A[0] + (B[0] - A[0]) * lo, A[1] + (B[1] - A[1]) * lo])
      }
    }
    return out
  };
PV.apron = clipNW(PV.apron.slice(0, -1));
flatPoly(PV.se, 0, SM.paving, .25);
PV.sw.length && flatPoly(PV.sw, 0, SM.paving, .25);
flatPoly(PV.nw, 0, SM.paving, .25);
{
  let m = flatPoly(PV.apron, PV.apronY[0] + .02, SM.asphalt, .3),
    p = m.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let k = (p.getZ(i) - PV.apronY[2]) / (PV.apronY[3] - PV.apronY[2]);
    p.setY(i, p.getY(i) + (PV.apronY[1] - PV.apronY[0]) * Math.min(1, Math.max(0, k)))
  }
  m.geometry.computeVertexNormals()
} {
  let wp = [],
    zs = [];
  for (let z = 9; z <= 20.5; z += .25) {
    let xo = Math.min(9.5, LOT_NW_X(z) - .2);
    if (xo - 8.3 < .6) break;
    zs.push([z, xo])
  }
  for (let [z, xo] of zs) wp.push([xo, z]);
  let zEnd = zs[zs.length - 1][0];
  wp.push([8.3, zEnd], [8.3, 9]);
  let wk = flatPoly(wp, 0, SM.paving, .45);
  wk.userData.kind = "walkway";
  for (let i = 0; i < zs.length - 1; i++) {
    let [za, xa] = zs[i], [zb, xb] = zs[i + 1], L = Math.hypot(xb - xa, zb - za), ed = new Mesh(new BoxGeometry(.08, .1, L + .01), SM.kerb);
    ed.position.set((xa + xb) / 2 + .05, 0, (za + zb) / 2), ed.rotation.y = Math.atan2(xb - xa, zb - za), ed.castShadow = ed.receiveShadow = !0, siteW.add(ed)
  }
  let bolM = M({
    color: 1908256,
    roughness: .4,
    metalness: .6
  });
  for (let z of [10.6, 13.2]) {
    if (z > zEnd - .3) continue;
    let bx = Math.min(9.62, LOT_NW_X(z) - .15),
      bo = new Mesh(new CylinderGeometry(.06, .06, .6, 12), bolM);
    bo.position.set(bx, .3, z), bo.castShadow = !0, siteW.add(bo);
    let cap = new Mesh(new CylinderGeometry(.065, .065, .05, 12), M({
      color: 16773583,
      emissive: 16767392,
      emissiveIntensity: .4
    }));
    cap.position.set(bx, .57, z), siteW.add(cap), addAnchor(bx, .6, z, .5, 3.5, null)
  }
} {
  let ch = new Mesh(new BoxGeometry(7.6, .02, .16), M({
    color: 2763822,
    roughness: .4,
    metalness: .8
  }));
  ch.position.set(4, PV.apronY[0] + .012, PV.apronY[2] + .45), ch.receiveShadow = !0, siteW.add(ch)
} {
  let c = SD.drive.c.map(([x, z]) => new Vector3(x, 0, z)),
    curve = new CatmullRomCurve3(c, !1, "centripetal"),
    N = 60,
    w = SD.drive.w / 2,
    L = curve.getLength(),
    pos = [],
    uv = [],
    idx = [],
    kerbs = [
      [],
      []
    ];
  for (let i = 0; i <= N; i++) {
    let t = i / N,
      p = curve.getPointAt(t),
      tg = curve.getTangentAt(t),
      nx = -tg.z,
      nz = tg.x,
      s = t * L,
      y = Math.max(heightW(p.x, p.z) + .008, -.12);
    for (let sd of [-1, 1]) pos.push(p.x + nx * w * sd, y + .01, p.z + nz * w * sd), uv.push(sd * w, s), kerbs[sd < 0 ? 0 : 1].push(new Vector3(p.x + nx * (w + .06) * sd, y, p.z + nz * (w + .06) * sd));
    if (i < N) {
      let a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  let g = new BufferGeometry;
  if (g.setAttribute("position", new Float32BufferAttribute(pos, 3)), g.setAttribute("uv", new Float32BufferAttribute(uv, 2)), g.setIndex(idx), g.computeVertexNormals(), g.attributes.normal.getY(0) < 0) {
    let ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) {
      let t = ix[i + 1];
      ix[i + 1] = ix[i + 2], ix[i + 2] = t
    }
    g.computeVertexNormals()
  }
  let m = new Mesh(g, SM.asphalt);
  m.receiveShadow = !0, siteW.add(m);
  for (let k of kerbs)
    for (let i = 0; i < k.length - 1; i++) {
      let a = k[i],
        b = k[i + 1],
        L2 = a.distanceTo(b),
        mk = new Mesh(new BoxGeometry(.12, .16, L2 + .01), SM.kerb);
      mk.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + .06, (a.z + b.z) / 2), mk.lookAt(b.x, mk.position.y + (b.y - a.y) / 2, b.z), mk.receiveShadow = mk.castShadow = !0, siteW.add(mk)
    }
}
var siteSolids = [],
  railM = M({
    color: 1908256,
    roughness: .45,
    metalness: .6
  });
for (let [x0, z0, x1, z1, b, t, sx, sz, rail] of SD.walls) {
  let L = Math.hypot(x1 - x0, z1 - z0),
    cx = (x0 + x1) / 2 + sx * .16,
    cz = (z0 + z1) / 2 + sz * .16,
    ry = -Math.atan2(z1 - z0, x1 - x0),
    m = boxW(L + .02, t - b, .32, SM.stone);
  m.position.set(cx, (t + b) / 2, cz), m.rotation.y = ry, m.castShadow = m.receiveShadow = !0, siteW.add(m);
  let cp = new Mesh(new BoxGeometry(L + .02, .08, .38), SM.concreteKerb);
  cp.position.set(cx, t + .04, cz), cp.rotation.y = ry, cp.castShadow = cp.receiveShadow = !0, siteW.add(cp);
  let hw = .19,
    a2 = -ry,
    ca = Math.cos(a2),
    sa = Math.sin(a2),
    hl = (L + .02) / 2;
  if (siteSolids.push({
      poly: [
        [-hl, -hw],
        [hl, -hw],
        [hl, hw],
        [-hl, hw]
      ].map(([u, v]) => [cx + u * ca - v * sa, cz + u * sa + v * ca]),
      y0: b,
      y1: t + (rail ? 1.1 : .08)
    }), rail) {
    let tr = new Mesh(new BoxGeometry(L + .02, .05, .05), railM);
    tr.position.set(cx, t + 1, cz), tr.rotation.y = ry, tr.castShadow = !0, siteW.add(tr);
    let mr = new Mesh(new BoxGeometry(L + .02, .02, .02), railM);
    mr.position.set(cx, t + .55, cz), mr.rotation.y = ry, siteW.add(mr);
    let po = new Mesh(new BoxGeometry(.04, 1, .04), railM);
    po.position.set(x0 + sx * .16, t + .5, z0 + sz * .16), po.castShadow = !0, siteW.add(po)
  }
} {
  let pts = SD.plinth,
    pos = [],
    uv = [],
    idx = [],
    s = 0;
  for (let i = 0; i < pts.length; i++) {
    let [x, z, yb] = pts[i];
    if (i && (s += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1])), pos.push(x, yb, z, x, -.02, z), uv.push(s / 2, yb / 2, s / 2, 0), i) {
      let a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  let g = new BufferGeometry;
  g.setAttribute("position", new Float32BufferAttribute(pos, 3)), g.setAttribute("uv", new Float32BufferAttribute(uv, 2)), g.setIndex(idx), g.computeVertexNormals();
  let m = new Mesh(g, SM.render);
  m.material.side = DoubleSide, m.receiveShadow = m.castShadow = !0, siteW.add(m)
} {
  let lot = SD.parcels.find(p => p.id === "11/104").p,
    along = (a, b, fn, step2 = 1) => {
      let L = Math.hypot(b[0] - a[0], b[1] - a[1]),
        n = Math.max(1, Math.round(L / step2));
      for (let k = 0; k < n; k++) fn(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n)
    },
    nw = null,
    sw = null,
    best = 0;
  for (let i = 0; i < lot.length - 1; i++) {
    let a = lot[i],
      b = lot[i + 1],
      L = Math.hypot(b[0] - a[0], b[1] - a[1]),
      mx = (a[0] + b[0]) / 2,
      mz = (a[1] + b[1]) / 2;
    mx > 5 && L > best && (best = L, nw = [a, b]), mz < -1 && L > 20 && (sw = [a, b])
  }
  let inPoly = (P2, x, z) => {
    let ins = !1;
    for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) {
      let [ax, az] = P2[j], [bx, bz] = P2[i];
      bz > z != az > z && x < (ax - bx) * (z - bz) / (az - bz) + bx && (ins = !ins)
    }
    return ins
  };
  if (nw) {
    let [A, B] = nw[0][1] < nw[1][1] ? nw : [nw[1], nw[0]], Lw = Math.hypot(B[0] - A[0], B[1] - A[1]), k = Math.min(1, 16 / Lw), E = [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k], tx = (B[0] - A[0]) / Lw, nx = -((B[1] - A[1]) / Lw), nz = tx;
    (4 - A[0]) * nx + (8 - A[1]) * nz < 0 && (nx = -nx, nz = -nz);
    let formM = M({
      map: TX.concrete || null,
      color: 13223873,
      roughness: .85
    });
    along(A, E, (x0, z0, x1_, z1_) => {
      let L = Math.hypot(x1_ - x0, z1_ - z0),
        cx = (x0 + x1_) / 2 - nx * .12,
        cz = (z0 + z1_) / 2 - nz * .12,
        top = heightW(cx + nx * .6, cz + nz * .6) + .15,
        bot = Math.min(heightW(cx - nx * .5, cz - nz * .5), top - .4) - .3,
        m = boxW(L + .02, top - bot, .24, SM.castConcrete || SM.concreteKerb, Math.hypot(x0 - A[0], z0 - A[1]));
      m.position.set(cx, (top + bot) / 2, cz), m.rotation.y = -Math.atan2(z1_ - z0, x1_ - x0), m.castShadow = m.receiveShadow = !0, siteW.add(m), siteSolids.push({
        poly: [
          [x0, z0],
          [x1_, z1_],
          [x1_ - nx * .24, z1_ - nz * .24],
          [x0 - nx * .24, z0 - nz * .24]
        ],
        y0: bot,
        y1: top + .05
      })
    }, 1)
  }
} {
  let lot = SD.parcels.find(p => p.id === "11/104").p,
    se = null,
    bestx = 1e9;
  for (let i = 0; i < lot.length - 1; i++) {
    let a = lot[i],
      b = lot[i + 1],
      mx = (a[0] + b[0]) / 2;
    Math.hypot(b[0] - a[0], b[1] - a[1]) > 12 && mx < bestx && (bestx = mx, se = [a, b])
  }
  if (se) {
    let [A, B] = se, L = Math.hypot(B[0] - A[0], B[1] - A[1]), n = Math.round(L / 1), dc = SD.drive.c, gap = dc[dc.length - 2];
    for (let k = 0; k < n; k++) {
      let x0 = A[0] + (B[0] - A[0]) * k / n,
        z0 = A[1] + (B[1] - A[1]) * k / n,
        x1 = A[0] + (B[0] - A[0]) * (k + 1) / n,
        z1 = A[1] + (B[1] - A[1]) * (k + 1) / n,
        cx = (x0 + x1) / 2 + .35,
        cz = (z0 + z1) / 2;
      Math.hypot(cx - gap[0], cz - gap[1]) < 3 || cz < 4
    }
  }
} {
  let steel = M({
      color: 2303271,
      roughness: .4,
      metalness: .7
    }),
    oak = M({
      map: TX.oakFix || null,
      color: TX.oakFix ? 16777215 : 11568212,
      roughness: .6
    });
  for (let [a, b] of [
      [7.05, 7.85],
      [2.6, 3.5]
    ]) {
    let z0 = a - .45,
      z1 = b + .45,
      y = 2.42,
      pl = new Mesh(new BoxGeometry(1.25, .07, z1 - z0), steel);
    pl.position.set(8.3 + .625, y + .035, (z0 + z1) / 2), pl.castShadow = pl.receiveShadow = !0, siteW.add(pl);
    let so = new Mesh(new BoxGeometry(1.15, .02, z1 - z0 - .1), oak);
    so.position.set(8.3 + .6, y - .01, (z0 + z1) / 2), siteW.add(so);
    for (let zz of [z0 + .05, z1 - .05]) {
      let rod = new Mesh(new CylinderGeometry(.008, .008, 1.1, 6), steel);
      rod.position.set(8.3 + .55, y + .45, zz), rod.rotation.z = Math.atan2(1.1, .75), siteW.add(rod)
    }
  }
}
var cladTex = makeTex(512, 2, (g, p) => {
    g.fillStyle = "#e6e6e6", g.fillRect(0, 0, p, p);
    let r = rnd(78),
      bw = p / 10;
    for (let i = 0; i < 10; i++) {
      let v = 222 + (r() - .5) * 20;
      g.fillStyle = `rgb(${v},${v},${v})`, g.fillRect(i * bw, 0, bw, p), g.fillStyle = "rgba(0,0,0,.28)", g.fillRect(i * bw, 0, 3, p), g.fillStyle = "rgba(255,255,255,.35)", g.fillRect(i * bw + 3, 0, 2, p), g.fillStyle = "rgba(0,0,0,.07)", g.fillRect(i * bw + bw * .45, 0, bw * .12, p)
    }
    for (let i = 0; i < 6e3; i++) g.fillStyle = `rgba(0,0,0,${r()*.05})`, g.fillRect(r() * p, r() * p, 1.2, 6 + r() * 14)
  }),
  roofTex = makeTex(512, 1, (g, p) => {
    g.fillStyle = "#cfcfcf", g.fillRect(0, 0, p, p);
    let r = rnd(91),
      rh = p / 3,
      cw = p / 3;
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 4; x++) {
        let ox = y % 2 * cw / 2,
          v = 200 + (r() - .5) * 40,
          gr = g.createLinearGradient(0, y * rh, 0, y * rh + rh);
        gr.addColorStop(0, `rgb(${v-40},${v-40},${v-40})`), gr.addColorStop(.25, `rgb(${v},${v},${v})`), gr.addColorStop(1, `rgb(${v-18},${v-18},${v-18})`), g.fillStyle = gr, g.beginPath(), g.roundRect(x * cw - ox + 2, y * rh + 2, cw - 4, rh - 3, 10), g.fill()
      }
    noise(g, p, 14, 92)
  }),
  plinthTex = makeTex(256, 1.5, (g, p) => {
    g.fillStyle = "#9b9893", g.fillRect(0, 0, p, p), noise(g, p, 22, 93)
  }),
  bldMat = {
    wall: M({
      map: cladTex,
      bumpMap: cladTex,
      bumpScale: 1.2,
      vertexColors: !0,
      roughness: .82
    }),
    roof: M({
      map: roofTex,
      bumpMap: roofTex,
      bumpScale: 2,
      vertexColors: !0,
      roughness: .78
    }),
    plinth: M({
      map: plinthTex,
      color: 10657689,
      roughness: .92
    }),
    frame: M({
      color: 15921644,
      roughness: .5
    }),
    glass: M({
      color: 1778472,
      roughness: .06,
      metalness: .55,
      envMapIntensity: 1.5
    }),
    win: M({
      color: 1778472,
      roughness: .06,
      metalness: .55,
      envMapIntensity: 1.5,
      emissive: 16762250,
      emissiveIntensity: 0
    }),
    door: M({
      color: 16777215,
      roughness: .55
    }),
    fascia: M({
      color: 15658730,
      roughness: .6
    }),
    gutter: M({
      color: 2829615,
      roughness: .45,
      metalness: .5
    }),
    gdoor: M({
      map: makeTex(256, 2.4, (g, p) => {
        g.fillStyle = "#e8e8e8", g.fillRect(0, 0, p, p);
        for (let y = 0; y < p; y += p / 6) g.fillStyle = "rgba(0,0,0,.25)", g.fillRect(0, y, p, 3);
        noise(g, p, 10, 94)
      }),
      color: 14474460,
      roughness: .55
    })
  },
  nearSolids = [];
{
  let B = {
      pos: [],
      uv: [],
      col: []
    },
    R_ = {
      pos: [],
      uv: [],
      col: []
    },
    PL = {
      pos: [],
      uv: [],
      col: []
    },
    col = new Color,
    WHITE = new Color(1, 1, 1),
    quad = (A, a, b, c, d, ta, tb, tc, td, cc) => {
      for (let [p, t] of [
          [a, ta],
          [b, tb],
          [c, tc],
          [a, ta],
          [c, tc],
          [d, td]
        ]) A.pos.push(...p), A.uv.push(...t), A.col.push(cc.r, cc.g, cc.b)
    },
    tri = (A, a, b, c, ta, tb, tc, cc) => {
      for (let [p, t] of [
          [a, ta],
          [b, tb],
          [c, tc]
        ]) A.pos.push(...p), A.uv.push(...t), A.col.push(cc.r, cc.g, cc.b)
    },
    pip = (P2, x, z) => {
      let ins = !1;
      for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) {
        let [ax, az] = P2[j], [bx, bz] = P2[i];
        bz > z != az > z && x < (ax - bx) * (z - bz) / (az - bz) + bx && (ins = !ins)
      }
      return ins
    },
    PHOTO = {
      "Voielia 3": [9082785, 5913134],
      "Linnkjellveien 13": [2828841, 3026995],
      "Linnkjellveien 11": [3816767, 3619132]
    },
    PAINT = [15526628, 15263455, 14276303, 9409686, 6120038, 3422267, 2762790, 8138790, 13220239, 9280163, 7305325, 15855593],
    roadPts = [];
  for (let rd of SD.roads)
    if (rd.k !== "footway" && rd.k !== "path")
      for (let p of rd.p) roadPts.push(p);
  let WIN = [],
    DOOR = [],
    CAN = [],
    GD = [],
    FAS = [],
    GUT = [],
    CHM = [],
    r = rnd(321);
  for (let b of SD.bld) {
    let fc = col.setHex(PAINT[b.h % PAINT.length]).clone(),
      rc = b.rc ? new Color("#" + b.rc).multiplyScalar(.92) : new Color(4864563);
    for (let [t, x, z] of SD.labels) PHOTO[t] && pip(b.p, x, z) && !b.k && (fc = new Color(PHOTO[t][0]), b.rc || (rc = new Color(PHOTO[t][1])));
    {
      let cx0 = b.p.reduce((s2, p) => s2 + p[0], 0) / b.p.length,
        cz0 = b.p.reduce((s2, p) => s2 + p[1], 0) / b.p.length;
      Math.hypot(cx0 + 17.2, cz0 - 22.9) < 2 && (fc = new Color(3953734), rc = new Color(8205608)), Math.hypot(cx0 - 8.3, cz0 - 28.8) < 2 && (fc = new Color(10263446), rc = new Color(7224106)), (Math.hypot(cx0 - .1, cz0 + 16.6) < 2 || Math.hypot(cx0 + 9.2, cz0 + 10.3) < 2) && (fc = new Color(2894634))
    }
    let pts = b.p,
      area2 = 0;
    for (let i = 0; i < pts.length; i++) {
      let p = pts[i],
        q = pts[(i + 1) % pts.length];
      area2 += p[0] * q[1] - q[0] * p[1]
    }
    area2 > 0 && (pts = [...pts].reverse());
    let H = b.e - b.b,
      small = Math.abs(area2) / 2 < 30,
      storeys = Math.max(1, Math.round((H - .3) / 2.7)),
      cx = b.p.reduce((s2, p) => s2 + p[0], 0) / b.p.length,
      cz = b.p.reduce((s2, p) => s2 + p[1], 0) / b.p.length,
      near = Math.hypot(cx - 4, cz - 8),
      rp = null,
      rd2 = 1e9;
    for (let p of roadPts) {
      let d2 = (p[0] - cx) ** 2 + (p[1] - cz) ** 2;
      d2 < rd2 && (rd2 = d2, rp = p)
    }
    let best = -1,
      bestDot = -2,
      segs = [];
    for (let i = 0; i < pts.length; i++) {
      let p = pts[i],
        q = pts[(i + 1) % pts.length],
        L = Math.hypot(q[0] - p[0], q[1] - p[1]),
        tx = (q[0] - p[0]) / L,
        tz = (q[1] - p[1]) / L,
        nx = tz,
        nz = -tx;
      if (segs.push({
          p,
          q,
          L,
          tx,
          tz,
          nx,
          nz
        }), rp && L > 2.2) {
        let dx = rp[0] - (p[0] + q[0]) / 2,
          dz = rp[1] - (p[1] + q[1]) / 2,
          dl = Math.hypot(dx, dz) || 1,
          dt = (dx * nx + dz * nz) / dl;
        dt > bestDot && (bestDot = dt, best = i)
      }
    }
    let s = 0;
    for (let i = 0; i < segs.length; i++) {
      let {
        p,
        q,
        L,
        tx,
        tz,
        nx,
        nz
      } = segs[i];
      quad(B, [p[0], b.b, p[1]], [q[0], b.b, q[1]], [q[0], b.e, q[1]], [p[0], b.e, p[1]], [s, 0], [s + L, 0], [s + L, H], [s, H], fc);
      let gy = Math.min(heightW(p[0] + nx * .3, p[1] + nz * .3), heightW(q[0] + nx * .3, q[1] + nz * .3));
      if (quad(PL, [p[0] + nx * .03, gy - .6, p[1] + nz * .03], [q[0] + nx * .03, gy - .6, q[1] + nz * .03], [q[0] + nx * .03, b.b + .35, q[1] + nz * .03], [p[0] + nx * .03, b.b + .35, p[1] + nz * .03], [s, 0], [s + L, 0], [s + L, 1], [s, 1], WHITE), s += L, near > 300) continue;
      let ang = Math.atan2(nx, nz);
      if (b.k || small) {
        if (i === best && L > 2.8 && b.k) {
          let w = Math.min(2.6, L - .6);
          GD.push([p[0] + tx * L / 2 + nx * .04, b.b + 1.05, p[1] + tz * L / 2 + nz * .04, w, 2.1, ang])
        } else L > 2 && r() < .5 && WIN.push([p[0] + tx * L / 2 + nx * .05, b.b + 1.5, p[1] + tz * L / 2 + nz * .05, .8, .6, ang, r() < .15]);
        continue
      }
      if (L < 1.7) continue;
      let doorAt = -1;
      if (i === best) {
        doorAt = Math.min(Math.max(L * .3, .9), L - .9);
        let dx = p[0] + tx * doorAt + nx * .06,
          dz = p[1] + tz * doorAt + nz * .06;
        DOOR.push([dx, b.b + .08 + 1.05, dz, 1, 2.1, ang, r()]), CAN.push([dx + nx * .45, b.b + 2.5, dz + nz * .45, 1.6, .9, ang])
      }
      for (let k = 0; k < storeys; k++) {
        let n = Math.max(1, Math.floor((L - .6) / 2.4)),
          y = b.b + k * 2.7 + (k === 0 ? .95 : .85),
          hh = k === 0 ? 1.3 : 1.25;
        for (let j = 0; j < n; j++) {
          let at = (j + .5) * L / n;
          if (doorAt >= 0 && k === 0 && Math.abs(at - doorAt) < 1.2 || r() < .12) continue;
          let w = Math.min(L / n - .5, r() < .25 ? 2.2 : 1 + r() * .5);
          w < .6 || y + hh > b.e - .15 || WIN.push([p[0] + tx * at + nx * .05, y + hh / 2, p[1] + tz * at + nz * .05, w, hh, ang, r() < .4])
        }
      }
    }
    if (b.r === "gable") {
      let o = b.o,
        e1 = Math.hypot(o[1][0] - o[0][0], o[1][1] - o[0][1]),
        e2 = Math.hypot(o[2][0] - o[1][0], o[2][1] - o[1][1]),
        [A, Bc, C2, D] = e1 >= e2 ? [o[0], o[1], o[2], o[3]] : [o[1], o[2], o[3], o[0]],
        long = Math.max(e1, e2),
        short = Math.min(e1, e2),
        ov = small ? .25 : .45,
        tp = Math.tan(b.pt * Math.PI / 180),
        ux = (Bc[0] - A[0]) / long,
        uz = (Bc[1] - A[1]) / long,
        vx = (D[0] - A[0]) / short,
        vz = (D[1] - A[1]) / short,
        P2 = (a, c) => [A[0] + ux * a + vx * c, A[1] + uz * a + vz * c],
        rise = short / 2 * tp,
        yE = b.e,
        yR = b.e + rise,
        yO = b.e - ov * tp,
        a0 = -ov,
        a1 = long + ov,
        c0 = -ov,
        c1 = short + ov,
        cm = short / 2,
        p00 = P2(a0, c0),
        p10 = P2(a1, c0),
        p01 = P2(a0, c1),
        p11 = P2(a1, c1),
        r0 = P2(a0, cm),
        r1 = P2(a1, cm),
        sl = Math.hypot(cm + ov, rise + (yE - yO));
      quad(R_, [p00[0], yO, p00[1]], [p10[0], yO, p10[1]], [r1[0], yR, r1[1]], [r0[0], yR, r0[1]], [0, 0], [long + 2 * ov, 0], [long + 2 * ov, sl], [0, sl], rc), quad(R_, [p11[0], yO, p11[1]], [p01[0], yO, p01[1]], [r0[0], yR, r0[1]], [r1[0], yR, r1[1]], [0, 0], [long + 2 * ov, 0], [long + 2 * ov, sl], [0, sl], rc), quad(R_, [p10[0], yO - .18, p10[1]], [p00[0], yO - .18, p00[1]], [r0[0], yR - .18, r0[1]], [r1[0], yR - .18, r1[1]], [0, 0], [1, 0], [1, 1], [0, 1], fc.clone().multiplyScalar(.7)), quad(R_, [p01[0], yO - .18, p01[1]], [p11[0], yO - .18, p11[1]], [r1[0], yR - .18, r1[1]], [r0[0], yR - .18, r0[1]], [0, 0], [1, 0], [1, 1], [0, 1], fc.clone().multiplyScalar(.7));
      for (let [aa, flip] of [
          [0, !1],
          [long, !0]
        ]) {
        let g0 = P2(aa, 0),
          g1 = P2(aa, short),
          gr = P2(aa, cm),
          t = [
            [g0[0], yE, g0[1]],
            [g1[0], yE, g1[1]],
            [gr[0], yR, gr[1]]
          ];
        flip ? tri(B, t[0], t[1], t[2], [0, H], [short, H], [short / 2, H + rise], fc) : tri(B, t[1], t[0], t[2], [0, H], [short, H], [short / 2, H + rise], fc)
      }
      if (near < 300) {
        let ang = Math.atan2(-uz, ux);
        for (let [pa, pb] of [
            [p00, p10],
            [p01, p11]
          ]) {
          let mx = (pa[0] + pb[0]) / 2,
            mz = (pa[1] + pb[1]) / 2;
          FAS.push([mx, yO - .1, mz, long + 2 * ov, .2, ang]), GUT.push([mx + (pa === p00 ? -vx : vx) * .06, yO - .14, mz + (pa === p00 ? -vz : vz) * .06, long + 2 * ov, .12, ang])
        }
        for (let [pa, pb] of [
            [p00, r0],
            [p01, r0],
            [p10, r1],
            [p11, r1]
          ]) {
          let dx = pb[0] - pa[0],
            dz = pb[1] - pa[1],
            Lh = Math.hypot(dx, dz),
            Ls = Math.hypot(Lh, yR - yO);
          FAS.push([(pa[0] + pb[0]) / 2, (yO + yR) / 2 - .08, (pa[1] + pb[1]) / 2, Ls, .2, Math.atan2(-dz, dx), Math.atan2(yR - yO, Lh)])
        }
        if (!small && !b.k && r() < .65) {
          let c = P2(long * (.3 + r() * .4), cm + (r() < .5 ? -.6 : .6));
          CHM.push([c[0], yR - .4, c[1], .5, 1.5, Math.atan2(ux, uz)])
        }
      }
    } else {
      let sh = new Shape(pts.map(([x, z]) => new Vector2(x, -z))),
        g = new ShapeGeometry(sh);
      g.rotateX(-Math.PI / 2);
      let p = g.toNonIndexed().attributes.position,
        dark = rc.clone().multiplyScalar(.6);
      for (let i = 0; i < p.count; i++) R_.pos.push(p.getX(i), b.e + .12, p.getZ(i)), R_.uv.push(p.getX(i), p.getZ(i)), R_.col.push(dark.r, dark.g, dark.b);
      for (let sg of segs) {
        let mx = (sg.p[0] + sg.q[0]) / 2,
          mz = (sg.p[1] + sg.q[1]) / 2;
        FAS.push([mx + sg.nx * .03, b.e + .12, mz + sg.nz * .03, sg.L + .06, .3, Math.atan2(-sg.tz, sg.tx)])
      }
    }
    near < 110 && nearSolids.push({
      poly: b.p,
      y0: b.b,
      y1: b.e + 3
    })
  }
  for (let [A, mat] of [
      [B, bldMat.wall],
      [R_, bldMat.roof],
      [PL, bldMat.plinth]
    ]) {
    let g = new BufferGeometry;
    g.setAttribute("position", new Float32BufferAttribute(A.pos, 3)), g.setAttribute("uv", new Float32BufferAttribute(A.uv, 2)), g.setAttribute("color", new Float32BufferAttribute(A.col, 3)), g.computeVertexNormals();
    let m = new Mesh(g, mat);
    m.castShadow = !0, m.receiveShadow = !0, mat.side = DoubleSide, m.userData.kind = "bld", siteW.add(m)
  }
  let inst = (list, geo, mat, fn, shadow = !1) => {
      if (!list.length) return null;
      let im = new InstancedMesh(geo, mat, list.length),
        o = new Object3D;
      return list.forEach((e, i) => {
        fn(o, e), o.updateMatrix(), im.setMatrixAt(i, o.matrix)
      }), im.castShadow = shadow, im.receiveShadow = !0, siteW.add(im), im
    },
    unit = new BoxGeometry(1, 1, 1),
    place2 = (o, [x, y, z, w, h, a], d) => {
      o.position.set(x, y, z), o.rotation.set(0, a, 0), o.scale.set(w, h, d)
    };
  inst(WIN, unit, bldMat.frame, (o, e) => {
    place2(o, [e[0], e[1], e[2], e[3] + .16, e[4] + .16, e[5]], .05), o.position.x -= Math.sin(e[5]) * .025, o.position.z -= Math.cos(e[5]) * .025
  }), inst(WIN.filter(e => !e[6]), unit, bldMat.glass, (o, e) => {
    place2(o, e, .01), o.position.x += Math.sin(e[5]) * .006, o.position.z += Math.cos(e[5]) * .006
  }), inst(WIN.filter(e => e[6]), unit, bldMat.win, (o, e) => {
    place2(o, e, .01), o.position.x += Math.sin(e[5]) * .006, o.position.z += Math.cos(e[5]) * .006
  }), inst(WIN.filter(e => e[3] > 1.15), unit, bldMat.frame, (o, e) => {
    place2(o, [e[0], e[1], e[2], .06, e[4], e[5]], .03), o.position.x += Math.sin(e[5]) * .02, o.position.z += Math.cos(e[5]) * .02
  });
  let dm = inst(DOOR, unit, bldMat.door, (o, e) => place2(o, e, .08));
  if (dm) {
    let DC = [2763822, 15789800, 7024423, 4082258, 8088149];
    DOOR.forEach((e, i) => dm.setColorAt(i, new Color(DC[Math.floor(e[6] * DC.length)]))), dm.instanceColor.needsUpdate = !0
  }
  inst(CAN, unit, bldMat.fascia, (o, e) => place2(o, [e[0], e[1], e[2], e[3], .12, e[5]], e[4]), !0), inst(GD, unit, bldMat.gdoor, (o, e) => place2(o, e, .08)), inst(FAS, unit, bldMat.fascia, (o, e) => {
    place2(o, [e[0], e[1], e[2], e[3], e[4], e[5]], .04), e[6] && o.rotation.set(0, e[5], e[6], "YXZ")
  }), inst(GUT, new CylinderGeometry(.5, .5, 1, 8).rotateZ(Math.PI / 2), bldMat.gutter, (o, e) => place2(o, [e[0], e[1], e[2], e[3], e[4], e[5]], e[4])), inst(CHM, unit, SM.render, (o, e) => place2(o, e, .5), !0)
}
var addAnchorW = (x, y, z, I, dist) => addAnchor(x, y, z, I, dist, null);
{
  let V = SD.v1,
    xs = V.map(p => p[0]),
    zs = V.map(p => p[1]),
    x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    z0 = Math.min(...zs),
    z1 = Math.max(...zs),
    yL = 1.1,
    yU = 3.8,
    yE = 6.45,
    pitch = 30 * Math.PI / 180,
    g = new Group;
  siteW.add(g);
  let timber = M({
      map: TX.clad,
      color: 7304304,
      roughness: .85
    }),
    renderM = SM.render,
    ptw = M({
      map: makeTex(256, 1.5, (g2, p) => {
        g2.fillStyle = "#c8b086", g2.fillRect(0, 0, p, p);
        let r = rnd(55);
        for (let i = 0; i < 160; i++) {
          g2.strokeStyle = `rgba(${r()<.5?"120,90,50":"240,225,190"},${.08+r()*.12})`, g2.lineWidth = 1 + r() * 2;
          let y = r() * p;
          g2.beginPath(), g2.moveTo(0, y), g2.bezierCurveTo(p * .3, y + (r() - .5) * 8, p * .6, y + (r() - .5) * 8, p, y + (r() - .5) * 6), g2.stroke()
        }
        noise(g2, p, 16, 56)
      }),
      roughness: .75
    }),
    winDark = M({
      color: 1844008,
      roughness: .08,
      metalness: .4,
      envMapIntensity: 1.6
    }),
    shape = new Shape(V.map(([x, z]) => new Vector2(x, -z))),
    ext = (y0, y1, mat) => {
      let gg = new ExtrudeGeometry(shape, {
        depth: y1 - y0,
        bevelEnabled: !1
      });
      gg.rotateX(-Math.PI / 2), gg.translate(0, y0, 0);
      let uv = gg.attributes.uv,
        p = gg.attributes.position,
        nn = gg.attributes.normal;
      gg.computeVertexNormals();
      for (let i = 0; i < uv.count; i++) {
        let n2 = gg.attributes.normal;
        uv.setXY(i, Math.abs(n2.getX(i)) > .5 ? p.getZ(i) : p.getX(i), p.getY(i))
      }
      let m = new Mesh(gg, mat);
      return m.castShadow = m.receiveShadow = !0, g.add(m), m
    };
  ext(Math.min(...V.map(([x, z]) => heightW(x, z))) - .4, yU, renderM), ext(yU, yE, timber);
  let win = (x, z, w, h, y, face) => {
    let m = new Mesh(new BoxGeometry(face === "x" ? .06 : w, h, face === "x" ? w : .06), winDark);
    m.position.set(x, y + h / 2, z), g.add(m);
    let f = new Mesh(new BoxGeometry(face === "x" ? .05 : w + .12, h + .12, face === "x" ? w + .12 : .05), MAT.trim),
      sx = x > (x0 + x1) / 2 ? 1 : -1,
      sz = z > (z0 + z1) / 2 ? 1 : -1;
    f.position.set(x + (face === "x" ? -.015 * sx : 0), y + h / 2, z + (face === "x" ? 0 : -.015 * sz)), g.add(f)
  };
  for (let z of [8.6, 12.4]) win(x1 + .04, z, 2.6, 2.1, yU + .1, "x");
  win(x1 + .04, 16.4, 1.2, 1.3, yU + .75, "x");
  for (let z of [8.2, 11.4, 15.6]) win(x1 + .04, z, 1.1, 1, yL + 1, "x");
  for (let z of [9.5, 14.5]) win(x0 - .04, z, 1.2, 1.3, yU + .75, "x");
  for (let x of [(x0 + x1) / 2 + 2, (x0 + x1) / 2 - 2]) win(x, z0 - .04, 1, 1.2, yU + .8, "z"), win(x, z1 + .04, 1, 1.2, yU + .8, "z");
  let ov = .45,
    W = x1 - x0,
    rise = W / 2 * Math.tan(pitch),
    xm = (x0 + x1) / 2,
    roofM = M({
      map: roofTex,
      color: 7224374,
      roughness: .8
    });
  for (let sd of [-1, 1]) {
    let L = Math.hypot(W / 2 + ov, rise + ov * Math.tan(pitch)),
      pl = new Mesh(new BoxGeometry(.12, L, z1 - z0 + 2 * ov), roofM),
      ang = (Math.PI / 2 - pitch) * sd;
    if (pl.position.set(xm + sd * (W / 4 + ov / 2) - sd * 0, yE + rise / 2 - ov * Math.tan(pitch) / 2 + .06, (z0 + z1) / 2), pl.rotation.z = ang, pl.castShadow = pl.receiveShadow = !0, g.add(pl), sd < 0) {
      let pv = new Mesh(new BoxGeometry(.04, L * .62, (z1 - z0) * .55), M({
        color: 1711915,
        roughness: .25,
        metalness: .6
      }));
      pv.position.copy(pl.position).add(new Vector3(-Math.sin(pitch) * .09, Math.cos(pitch) * .09, -(z1 - z0) * .18)), pv.rotation.z = ang, g.add(pv)
    }
  }
  for (let z of [z0, z1]) {
    let sh = new Shape([new Vector2(x0, 0), new Vector2(x1, 0), new Vector2(xm, rise)]),
      gg = new ShapeGeometry(sh),
      m = new Mesh(gg, timber);
    m.material.side = DoubleSide, m.position.set(0, yE, z), g.add(m)
  }
  let chim = new Mesh(new BoxGeometry(.5, 1.4, .5), SM.render);
  chim.position.set(xm - 1, yE + rise - .2, (z0 + z1) / 2 + 2.2), chim.castShadow = !0, g.add(chim);
  let dx0 = x1,
    dx1 = x1 + 2,
    dz0 = z0 - 2,
    dz1 = z1 - .4,
    yD = yU - .05,
    deck = new Mesh(new BoxGeometry(dx1 - dx0, .22, dz1 - dz0), ptw);
  deck.position.set((dx0 + dx1) / 2, yD - .11, (dz0 + dz1) / 2), deck.castShadow = deck.receiveShadow = !0, g.add(deck);
  let deckTop = new Mesh(new PlaneGeometry(dx1 - dx0, dz1 - dz0), M({
    map: TX.deck,
    roughness: .8
  }));
  deckTop.rotation.x = -Math.PI / 2, deckTop.position.set((dx0 + dx1) / 2, yD + .002, (dz0 + dz1) / 2), deckTop.receiveShadow = !0, g.add(deckTop);
  for (let z = dz0 + .1; z <= dz1; z += (dz1 - dz0 - .2) / 4) {
    let yb = heightW(dx1 - .15, z) - .2,
      p = new Mesh(new BoxGeometry(.14, yD - yb, .14), ptw);
    p.position.set(dx1 - .15, (yD + yb) / 2, z), p.castShadow = !0, g.add(p), siteSolids.push({
      poly: [
        [dx1 - .24, z - .09],
        [dx1 - .06, z - .09],
        [dx1 - .06, z + .09],
        [dx1 - .24, z + .09]
      ],
      y0: yb,
      y1: yD
    })
  }
  let zS = dz1 - 1.4,
    blackM = M({
      color: 1316118,
      roughness: .5,
      metalness: .4
    }),
    slatRun = (ax, az, bx, bz) => {
      let L = Math.hypot(bx - ax, bz - az),
        along = Math.abs(bx - ax) > Math.abs(bz - az);
      for (let k = 0; k < 8; k++) {
        let sl = new Mesh(new BoxGeometry(along ? L : .03, .095, along ? .03 : L), ptw);
        sl.position.set((ax + bx) / 2, yD + .12 + k * .145, (az + bz) / 2), sl.castShadow = !0, g.add(sl)
      }
      let n = Math.max(1, Math.round(L / 1.6));
      for (let i = 0; i <= n; i++) {
        let po = new Mesh(new BoxGeometry(.07, 1.25, .07), ptw);
        po.position.set(ax + (bx - ax) * i / n, yD + .62, az + (bz - az) * i / n), g.add(po)
      }
      let cap = new Mesh(new BoxGeometry(along ? L : .12, .04, along ? .12 : L), ptw);
      cap.position.set((ax + bx) / 2, yD + 1.25, (az + bz) / 2), g.add(cap)
    },
    steelRun = (ax, az, bx, bz) => {
      let L = Math.hypot(bx - ax, bz - az),
        along = Math.abs(bx - ax) > Math.abs(bz - az),
        n = Math.round(L / .11);
      for (let i = 0; i <= n; i++) {
        let b = new Mesh(new BoxGeometry(.025, .95, .025), blackM);
        b.position.set(ax + (bx - ax) * i / n, yD + .5, az + (bz - az) * i / n), g.add(b)
      }
      for (let yy of [yD + .06, yD + 1]) {
        let r = new Mesh(new BoxGeometry(along ? L : .05, .05, along ? .05 : L), blackM);
        r.position.set((ax + bx) / 2, yy, (az + bz) / 2), g.add(r)
      }
    };
  slatRun(dx1 - .04, dz0, dx1 - .04, zS), steelRun(dx1 - .03, zS, dx1 - .03, dz1), steelRun(dx0 + .05, dz1, dx1, dz1);
  {
    let beam = new Mesh(new BoxGeometry(.1, .28, dz1 - dz0), ptw);
    beam.position.set(dx1 - .15, yD - .36, (dz0 + dz1) / 2), beam.castShadow = !0, g.add(beam)
  } {
    let lx0 = x0 + .3,
      lx1 = dx0,
      lz0 = z0 - 2,
      lz1 = z0,
      d2 = new Mesh(new BoxGeometry(lx1 - lx0, .22, lz1 - lz0), ptw);
    d2.position.set((lx0 + lx1) / 2, yD - .11, (lz0 + lz1) / 2), d2.castShadow = d2.receiveShadow = !0, g.add(d2);
    let t2 = new Mesh(new PlaneGeometry(lx1 - lx0, lz1 - lz0), M({
      map: TX.deck,
      roughness: .8
    }));
    t2.rotation.x = -Math.PI / 2, t2.position.set((lx0 + lx1) / 2, yD + .002, (lz0 + lz1) / 2), t2.receiveShadow = !0, g.add(t2);
    for (let x = lx0 + .1; x <= lx1 + .01; x += (lx1 - lx0 - .2) / 3) {
      let yb = heightW(x, lz0 + .15) - .2,
        p = new Mesh(new BoxGeometry(.14, yD - yb, .14), ptw);
      p.position.set(x, (yD + yb) / 2, lz0 + .15), p.castShadow = !0, g.add(p), siteSolids.push({
        poly: [
          [x - .09, lz0 + .06],
          [x + .09, lz0 + .06],
          [x + .09, lz0 + .24],
          [x - .09, lz0 + .24]
        ],
        y0: yb,
        y1: yD
      })
    }
    let beam2 = new Mesh(new BoxGeometry(lx1 - lx0, .28, .1), ptw);
    beam2.position.set((lx0 + lx1) / 2, yD - .36, lz0 + .15), g.add(beam2);
    let sx = lx0 + 1.2;
    slatRun(sx, lz0 + .04, dx1, lz0 + .04), slatRun(lx0 + .04, lz0, lx0 + .04, lz1), siteSolids.push({
      poly: [
        [lx0, lz0],
        [lx1, lz0],
        [lx1, lz1],
        [lx0, lz1]
      ],
      y0: yD - .25,
      y1: yD + 1
    });
    let yG = heightW(lx0 + .6, lz0 - 3.4),
      nSt = Math.max(4, Math.round((yD - yG) / .18)),
      run = .25;
    for (let i = 0; i < nSt; i++) {
      let y = yD - (yD - yG) * (i + 1) / (nSt + 1),
        st = new Mesh(new BoxGeometry(1, .04, .28), ptw);
      st.position.set(lx0 + .6, y, lz0 - .15 - i * run), st.castShadow = !0, g.add(st)
    }
    for (let sx2 of [lx0 + .08, lx0 + 1.12]) {
      let sl = new Mesh(new BoxGeometry(.05, .25, nSt * run + .2), ptw);
      sl.position.set(sx2, (yD + yG) / 2 - .05, lz0 - .1 - nSt * run / 2), sl.rotation.x = -Math.atan2(yD - yG, nSt * run), g.add(sl)
    }
  } {
    let cm = M({
        color: 3816768,
        roughness: .6,
        metalness: .3
      }),
      cx0 = x1 - 2.9,
      cx1 = x1 + .3,
      cz1 = z1 + 1.35,
      yc = Math.max(yL, heightW(x1 - 1.5, z1 + .6)) + 2.45,
      cn = new Mesh(new BoxGeometry(cx1 - cx0, .12, cz1 - z1), cm);
    cn.position.set((cx0 + cx1) / 2, yc, (z1 + cz1) / 2), cn.castShadow = cn.receiveShadow = !0, g.add(cn);
    for (let xx of [cx0 + .1, cx1 - .1]) {
      let yb = heightW(xx, cz1 - .1),
        po = new Mesh(new BoxGeometry(.09, yc - yb, .09), cm);
      po.position.set(xx, (yc + yb) / 2, cz1 - .1), po.castShadow = !0, g.add(po)
    }
    let dr = new Mesh(new BoxGeometry(.95, 2.1, .06), M({
      color: 2895665,
      roughness: .5
    }));
    dr.position.set(x1 - 1.5, yc - 2.45 + 1.05, z1 + .03), g.add(dr)
  }
  siteSolids.push({
    poly: V,
    y0: -5,
    y1: yE + rise
  }), siteSolids.push({
    poly: [
      [dx0, dz0],
      [dx1, dz0],
      [dx1, dz1],
      [dx0, dz1]
    ],
    y0: yD - .25,
    y1: yD + 1
  }), addAnchorW(dx1 - .3, yD + .6, (dz0 + dz1) / 2, 2.2, 7)
}
var SOLID_POLYS = [SD.v1, ...SD.bld.filter(b => b.p.some(([x, z]) => Math.hypot(x - 4, z - 8) < 50)).map(b => b.p)],
  leafTex = (() => {
    let c = document.createElement("canvas");
    c.width = c.height = 256;
    let g = c.getContext("2d"),
      r = rnd(91);
    g.strokeStyle = "rgba(70,60,50,.9)", g.lineWidth = 2;
    for (let i = 0; i < 7; i++) g.beginPath(), g.moveTo(128, 250), g.quadraticCurveTo(60 + r() * 136, 150, 20 + r() * 216, 10 + r() * 90), g.stroke();
    for (let i = 0; i < 330; i++) {
      let x = 18 + r() * 220,
        y = 10 + r() * 200,
        v = 150 + r() * 105,
        a = r() * 6.28,
        L = 7 + r() * 9;
      g.fillStyle = `rgb(${v},${v},${v})`, g.beginPath(), g.ellipse(x, y, L, L * .5, a, 0, 6.283), g.fill(), g.fillStyle = "rgba(0,0,0,.18)", g.beginPath(), g.ellipse(x + 1, y + 1, L * .7, L * .12, a, 0, 6.283), g.fill()
    }
    let t = new CanvasTexture(c);
    return t.colorSpace = SRGBColorSpace, t.anisotropy = MAX_ANISO, t
  })(),
  needleTex = (() => {
    let c = document.createElement("canvas");
    c.width = c.height = 256;
    let g = c.getContext("2d"),
      r = rnd(93);
    for (let k = 0; k < 9; k++) {
      let y0 = 20 + k * 26 + r() * 8;
      g.strokeStyle = "rgb(120,110,95)", g.lineWidth = 2, g.beginPath(), g.moveTo(128, y0 + 6), g.lineTo(10 + r() * 20, y0 + 30), g.moveTo(128, y0 + 6), g.lineTo(226 - r() * 20, y0 + 30), g.stroke();
      for (let i = 0; i < 90; i++) {
        let t2 = r(),
          side = r() < .5 ? -1 : 1,
          x = 128 + side * t2 * 110,
          y = y0 + 6 + t2 * 24 + (r() - .5) * 10,
          v = 120 + r() * 120;
        g.strokeStyle = `rgb(${v},${v},${v})`, g.lineWidth = 1.6, g.beginPath(), g.moveTo(x, y), g.lineTo(x + (r() - .5) * 8, y + 7 + r() * 6), g.stroke()
      }
    }
    let t = new CanvasTexture(c);
    return t.colorSpace = SRGBColorSpace, t.anisotropy = MAX_ANISO, t
  })();

function cardCanopy(n, rx, ry, cy, size, seed, droop = 0) {
  let r = rnd(seed),
    parts = [];
  for (let i = 0; i < n; i++) {
    let u = r() * 2 - 1,
      ph = r() * 6.283,
      rr = Math.cbrt(.35 + r() * .65),
      sq = Math.sqrt(1 - u * u),
      x = Math.cos(ph) * sq * rx * rr,
      z = Math.sin(ph) * sq * rx * rr,
      y = cy + u * ry * rr - droop * (x * x + z * z) / (rx * rx),
      s = size * (.75 + r() * .5),
      g = new PlaneGeometry(s, s);
    g.rotateX(-.6 + r() * 1.2), g.rotateY(ph + Math.PI / 2 + (r() - .5) * 1.4), g.rotateZ((r() - .5) * .8);
    let nn = g.attributes.normal,
      out = new Vector3(x, (y - cy) * .6 + ry * .4, z).normalize();
    for (let k = 0; k < nn.count; k++) nn.setXYZ(k, out.x, out.y, out.z);
    g.translate(x, y, z), parts.push(g)
  }
  return mergeGeometries(parts)
} {
  let trunk = (r0, r1, h, seg = 7) => new CylinderGeometry(r1, r0, h, seg).translate(0, h / 2, 0),
    birchBark = makeTex(256, 1, (g, p2) => {
      g.fillStyle = "#e8e4dc", g.fillRect(0, 0, p2, p2);
      let r2 = rnd(95);
      for (let i = 0; i < 70; i++) g.fillStyle = `rgba(30,28,26,${.5+r2()*.5})`, g.fillRect(r2() * p2, r2() * p2, 8 + r2() * 40, 2 + r2() * 5);
      noise(g, p2, 18, 96)
    }, {
      whole: !0
    }),
    barkTex = makeTex(256, 1, (g, p2) => {
      g.fillStyle = "#4b3d31", g.fillRect(0, 0, p2, p2);
      let r2 = rnd(97);
      for (let i = 0; i < 90; i++) g.fillStyle = "rgba(20,16,12,.6)", g.fillRect(r2() * p2, 0, 2 + r2() * 3, p2);
      noise(g, p2, 30, 98)
    }, {
      whole: !0
    }),
    leafMat = M({
      map: leafTex,
      alphaTest: .45,
      side: DoubleSide,
      roughness: .85,
      transparent: !1
    }),
    needleMat = M({
      map: needleTex,
      alphaTest: .4,
      side: DoubleSide,
      roughness: .9
    }),
    sprCards = (() => {
      let parts = [],
        r2 = rnd(7);
      for (let k2 = 0; k2 < 13; k2++) {
        let y = 1.6 + k2 * .62,
          rad = 2.3 * (1 - k2 / 14) + .25;
        for (let i = 0; i < 9; i++) {
          let a = i / 9 * 6.283 + r2() * .6,
            g = new PlaneGeometry(rad * 1.25, .95);
          g.translate(rad * .55, 0, 0), g.rotateZ(-.35), g.rotateY(-a), g.translate(0, y, 0);
          let nn = g.attributes.normal;
          for (let q2 = 0; q2 < nn.count; q2++) nn.setXYZ(q2, Math.cos(a) * .7, .7, Math.sin(a) * .7);
          parts.push(g)
        }
      }
      let top = new ConeGeometry(.35, 1.6, 6).translate(0, 10.1, 0).toNonIndexed();
      return top.deleteAttribute("uv"), top.setAttribute("uv", new Float32BufferAttribute(new Float32Array(top.attributes.position.count * 2).fill(.5), 2)), mergeGeometries([...parts.map(p2 => p2.toNonIndexed()), top])
    })(),
    sprTiers = (tiers, per, w) => {
      let parts = [],
        r2 = rnd(9);
      for (let k2 = 0; k2 < tiers; k2++) {
        let y = 1.6 + k2 * (8.1 / tiers),
          rad = 2.3 * (1 - k2 / (tiers + 1)) + .25;
        for (let i = 0; i < per; i++) {
          let a = i / per * 6.283 + r2() * .6,
            g = new PlaneGeometry(rad * 1.25, w);
          g.translate(rad * .55, 0, 0), g.rotateZ(-.35), g.rotateY(-a), g.translate(0, y, 0);
          let nn = g.attributes.normal;
          for (let q2 = 0; q2 < nn.count; q2++) nn.setXYZ(q2, Math.cos(a) * .7, .7, Math.sin(a) * .7);
          parts.push(g.toNonIndexed())
        }
      }
      return mergeGeometries(parts)
    },
    sprLite = sprTiers(7, 6, 1.4),
    sprFar = sprTiers(4, 4, 2.2),
    TYPES = [{
      trunk: trunk(.15, .07, 8.5),
      tMat: M({
        map: birchBark,
        roughness: .75
      }),
      can: cardCanopy(150, 1.9, 2.7, 6.6, 1.15, 3, .6),
      mat: leafMat,
      cols: [14202190, 13016386, 11841106, 14729818, 10463050]
    }, {
      trunk: trunk(.2, .08, 9),
      tMat: M({
        map: barkTex,
        roughness: .9
      }),
      can: sprCards,
      mat: needleMat,
      cols: [3955260, 4284218, 3493946]
    }, {
      trunk: trunk(.25, .12, 6.2),
      tMat: M({
        map: barkTex,
        roughness: .9
      }),
      can: cardCanopy(190, 2.6, 2.4, 5.6, 1.4, 5, .4),
      mat: leafMat,
      cols: [13203002, 11557424, 10129218, 13998664, 8161860]
    }],
    m4 = new Matrix4,
    q = new Quaternion,
    sc = new Vector3,
    p = new Vector3,
    up = new Vector3(0, 1, 0),
    c = new Color,
    LOD2 = [
      [cardCanopy(150, 1.9, 2.7, 6.6, 1.15, 3, .6), sprCards, cardCanopy(190, 2.6, 2.4, 5.6, 1.4, 5, .4)],
      [cardCanopy(55, 1.9, 2.7, 6.6, 1.6, 3, .6), sprLite, cardCanopy(65, 2.6, 2.4, 5.6, 1.9, 5, .4)],
      [cardCanopy(16, 1.8, 2.6, 6.6, 2.5, 3, .6), sprFar, cardCanopy(18, 2.4, 2.3, 5.6, 2.9, 5, .4)]
    ],
    band = t => {
      let d = Math.hypot(t[0] - 4, t[1] - 8);
      return d < 70 ? 0 : d < 200 ? 1 : 2
    };
  for (let lv of [0, 1, 2])
    for (let ty = 0; ty < 3; ty++) {
      let near = lv === 0,
        list = SD.trees.filter((t, k2) => t[3] === ty && band(t) === lv && !(MOBILE && lv === 2 && k2 % 2));
      if (!list.length) continue;
      let T2 = TYPES[ty],
        tr = new InstancedMesh(T2.trunk, T2.tMat, list.length),
        cn = new InstancedMesh(LOD2[lv][ty], T2.mat, list.length),
        r2 = rnd(ty * 13 + (near ? 1 : 2));
      list.forEach(([x, z, y, , s], i) => {
        q.setFromAxisAngle(up, r2() * 6.28), sc.set(s, s * (.9 + r2() * .25), s), p.set(x, y - .1, z), m4.compose(p, q, sc), tr.setMatrixAt(i, m4), cn.setMatrixAt(i, m4), cn.setColorAt(i, c.setHex(T2.cols[Math.floor(r2() * T2.cols.length)]).multiplyScalar(.8 + r2() * .3)), near && siteSolids.push({
          poly: [
            [x - .2, z - .2],
            [x + .2, z - .2],
            [x + .2, z + .2],
            [x - .2, z + .2]
          ],
          y0: y - 1,
          y1: y + 6
        })
      }), tr.castShadow = cn.castShadow = near, tr.receiveShadow = cn.receiveShadow = !0, siteW.add(tr, cn)
    }
  let gTex = (() => {
      let cv = document.createElement("canvas");
      cv.width = 128, cv.height = 128;
      let g = cv.getContext("2d"),
        r2 = rnd(99);
      for (let i = 0; i < 80; i++) {
        let x = 10 + r2() * 108,
          h = 50 + r2() * 75,
          v = 150 + r2() * 105,
          bend = (r2() - .5) * 30;
        g.strokeStyle = `rgb(${v},${v},${v*.92})`, g.lineWidth = 1.5 + r2() * 1.5, g.beginPath(), g.moveTo(x, 128), g.quadraticCurveTo(x + bend * .3, 128 - h * .6, x + bend, 128 - h), g.stroke()
      }
      let t = new CanvasTexture(cv);
      return t.colorSpace = SRGBColorSpace, t
    })(),
    tuft = mergeGeometries([0, 1, 2].map(k2 => new PlaneGeometry(.3, .13).translate(0, .065, 0).rotateY(k2 * Math.PI / 3)));
  {
    let nn = tuft.attributes.normal;
    for (let i = 0; i < nn.count; i++) nn.setXYZ(i, 0, 1, 0)
  }
  let N = MOBILE ? 7e3 : 22e3,
    gm = new InstancedMesh(tuft, M({
      map: gTex,
      alphaTest: .5,
      side: DoubleSide,
      roughness: .95
    }), N),
    PV2 = SD.paved,
    polys = [PV2.se, PV2.sw, PV2.nw, PV2.apron].filter(a => a && a.length),
    dc = SD.drive.c,
    inP = (P2, x, z) => {
      let ins = !1;
      for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) {
        let [ax, az] = P2[j], [bx, bz] = P2[i];
        bz > z != az > z && x < (ax - bx) * (z - bz) / (az - bz) + bx && (ins = !ins)
      }
      return ins
    },
    segD = (x, z, P2) => {
      let d = 1e9;
      for (let i = 0; i < P2.length - 1; i++) {
        let [ax, az] = P2[i], [bx, bz] = P2[i + 1], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
        d = Math.min(d, Math.hypot(ax + ex * t - x, az + ez * t - z))
      }
      return d
    },
    nearRoads = SD.roads.filter(rd => rd.p.some(([x, z]) => Math.hypot(x - 4, z - 8) < 60)),
    r = rnd(123),
    k = 0;
  for (let tries = 0; tries < N * 6 && k < N; tries++) {
    let ang = r() * 6.283,
      rad = Math.sqrt(r()) * 34,
      x = 4 + Math.cos(ang) * rad,
      z = 8 + Math.sin(ang) * rad * 1.3;
    if (x > -2.2 && x < 10.2 && z > -2.2 && z < 21.8 || SD.newlot && !inP(SD.newlot, x, z) || polys.some(P2 => inP(P2, x, z)) || segD(x, z, dc) < 2.3 || nearRoads.some(rd => segD(x, z, rd.p) < rd.w / 2 + .9) || SOLID_POLYS.some(P2 => inP(P2, x, z))) continue;
    let y = heightW(x, z);
    if (Math.hypot(heightW(x + .5, z) - y, heightW(x, z + .5) - y) / .5 > .55) continue;
    q.setFromAxisAngle(up, r() * 6.28);
    let s = .7 + r() * .5;
    sc.set(s, s * (.75 + r() * .5), s), p.set(x, y - .02, z), m4.compose(p, q, sc), gm.setMatrixAt(k, m4), gm.setColorAt(k, c.setHSL(.24 + r() * .05, .42 + r() * .15, .27 + r() * .08)), k++
  }
  gm.count = k, gm.receiveShadow = !0, gm.castShadow = !1, siteW.add(gm)
} {
  let granite = makeTex(512, .8, (g, p) => {
      g.fillStyle = "#76746f", g.fillRect(0, 0, p, p);
      let r2 = rnd(61);
      for (let i = 0; i < 26e3; i++) {
        let v2 = r2();
        g.fillStyle = v2 < .25 ? "rgba(40,40,42,.35)" : v2 < .5 ? "rgba(200,196,190,.3)" : v2 < .56 ? "rgba(140,115,95,.25)" : "rgba(95,95,95,.2)", g.fillRect(r2() * p, r2() * p, 1 + r2() * 1.5, 1 + r2() * 1.5)
      }
      for (let i = 0; i < 40; i++) g.strokeStyle = "rgba(40,40,40,.35)", g.lineWidth = 1 + r2() * 2, g.beginPath(), g.moveTo(r2() * p, r2() * p), g.lineTo(r2() * p, r2() * p), g.stroke();
      for (let i = 0; i < 25; i++) g.fillStyle = `rgba(${95+r2()*25},${102+r2()*25},${70+r2()*15},.14)`, g.beginPath(), g.arc(r2() * p, r2() * p, 4 + r2() * 18, 0, 6.28), g.fill()
    }),
    rockG = new IcosahedronGeometry(1, 3),
    rp = rockG.attributes.position,
    v = new Vector3;
  for (let i = 0; i < rp.count; i++) {
    v.fromBufferAttribute(rp, i);
    let n = 1 + .22 * Math.sin(v.x * 3.1 + v.y * 1.7) * Math.cos(v.z * 2.3) + .1 * Math.sin(v.x * 7 + v.z * 5);
    v.multiplyScalar(n), v.y *= .38, rp.setXYZ(i, v.x, v.y, v.z)
  }
  rockG.computeVertexNormals();
  let r = rnd(321),
    list = [];
  for (let x = -55; x < 60; x += 1.6)
    for (let z = -50; z < 70; z += 1.6) {
      let xx = x + (r() - .5) * 1.2,
        zz = z + (r() - .5) * 1.2;
      if (xx > -2.5 && xx < 10.5 && zz > -2.5 && zz < 22) continue;
      if (SD.newlot) {
        let ins = !1,
          P2 = SD.newlot;
        for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) {
          let [ax, az] = P2[j], [bx, bz] = P2[i];
          bz > zz != az > zz && xx < (ax - bx) * (zz - bz) / (az - bz) + bx && (ins = !ins)
        }
        if (!ins) continue
      }
      if (SOLID_POLYS.some(P2 => {
          let ins = !1;
          for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) {
            let [ax, az] = P2[j], [bx, bz] = P2[i];
            bz > zz != az > zz && xx < (ax - bx) * (zz - bz) / (az - bz) + bx && (ins = !ins)
          }
          return ins
        })) continue;
      let y = heightW(xx, zz);
      Math.hypot(heightW(xx + .8, zz) - y, heightW(xx, zz + .8) - y) / .8 < .7 || r() > .32 || SD.roads.some(rd => rd.p.some(([px2, pz2]) => Math.hypot(px2 - xx, pz2 - zz) < rd.w)) || list.push([xx, y, zz, .35 + r() * .65])
    }
  let rm = new InstancedMesh(rockG, M({
      map: granite,
      roughness: .88
    }), Math.max(1, list.length)),
    m4 = new Matrix4,
    q = new Quaternion,
    e = new Euler;
  list.forEach(([x, y, z, s], i) => {
    e.set((r() - .5) * .4, r() * 6.28, (r() - .5) * .4), q.setFromEuler(e), m4.compose(new Vector3(x, y - s * .16, z), q, new Vector3(s * (1 + r() * .6), s, s * (.8 + r() * .5))), rm.setMatrixAt(i, m4)
  }), rm.count = list.length, rm.castShadow = rm.receiveShadow = !0, siteW.add(rm)
}
var deckTex = makeTex(512, 1.4, (g, p) => {
  g.fillStyle = "#9c968c", g.fillRect(0, 0, p, p);
  let r = rnd(501),
    bw = p / 9.65;
  for (let i = 0; i < 10; i++) {
    let v = 140 + (r() - .5) * 30;
    g.fillStyle = `rgb(${v+6},${v+2},${v-6})`, g.fillRect(0, i * bw + 2, p, bw - 4);
    for (let k = 0; k < 40; k++) g.fillStyle = `rgba(${r()<.5?"70,64,56":"200,195,186"},${.05+r()*.08})`, g.fillRect(r() * p, i * bw + 2 + r() * (bw - 6), 30 + r() * 120, 1.2)
  }
  noise(g, p, 16, 502)
});
{
  let deckM = M({
      map: deckTex,
      bumpMap: deckTex,
      bumpScale: 1,
      roughness: .9
    }),
    darkTimber = M({
      map: cladTex,
      color: 2762790,
      roughness: .85
    }),
    alu = M({
      color: 13225168,
      roughness: .35,
      metalness: .8
    }),
    poly = M({
      color: 14674158,
      roughness: .08,
      metalness: 0,
      transparent: !0,
      opacity: .32,
      side: DoubleSide,
      depthWrite: !1,
      envMapIntensity: 1.2
    }),
    water = M({
      color: 3116966,
      roughness: .05,
      metalness: .1,
      envMapIntensity: 1.3
    }),
    g = new Group;
  siteW.add(g);
  let yD = heightW(4, -12.5) + .25,
    zF = x => -4.1 + (x + 1) * (1.5 / 13.3) - .05,
    deckPoly = [
      [-1.6, zF(-1.6)],
      [15.6, zF(15.6)],
      [15.6, -15],
      [4.6, -15],
      [4.6, -10.5],
      [-1.6, -10.5]
    ],
    dk = flatPoly(deckPoly, yD, deckM, .1);
  dk.castShadow = !0, siteW.remove(dk), g.add(dk), siteSolids.push({
    poly: deckPoly,
    y0: yD - 3,
    y1: yD
  });
  let slatM = M({
      color: 11901556,
      roughness: .85
    }),
    edge = (ax, az, bx, bz, fence) => {
      let L = Math.hypot(bx - ax, bz - az),
        ry = -Math.atan2(bz - az, bx - ax),
        n = Math.max(1, Math.round(L / 1.6));
      for (let i = 0; i <= n; i++) {
        let x = ax + (bx - ax) * i / n,
          z = az + (bz - az) * i / n,
          gy = heightW(x, z) - .1;
        if (yD - gy > .25) {
          let ps = new Mesh(new BoxGeometry(.12, yD - gy, .12), darkTimber);
          ps.position.set(x, (yD + gy) / 2, z), ps.castShadow = !0, g.add(ps)
        }
      }
      for (let k = 0; k < 40; k++) {
        let y = yD - .12 - k * .13,
          any = !1,
          m = 24;
        for (let j = 0; j < m; j++) {
          let x0 = ax + (bx - ax) * j / m,
            z0 = az + (bz - az) * j / m,
            x1 = ax + (bx - ax) * (j + 1) / m,
            z1 = az + (bz - az) * (j + 1) / m;
          if (Math.min(heightW(x0, z0), heightW(x1, z1)) < y - .02) {
            any = !0;
            let sl = new Mesh(new BoxGeometry(L / m + .01, .09, .025), slatM);
            sl.position.set((x0 + x1) / 2, y, (z0 + z1) / 2), sl.rotation.y = ry, g.add(sl)
          }
        }
        if (!any) break
      }
      if (fence) {
        let fn = new Mesh(new BoxGeometry(L, 1.8, .06), SM.fence);
        fn.position.set((ax + bx) / 2, yD + .9, (az + bz) / 2), fn.rotation.y = ry, fn.castShadow = fn.receiveShadow = !0, g.add(fn);
        let cap = new Mesh(new BoxGeometry(L, .05, .22), M({
          color: 5593179,
          roughness: .6
        }));
        cap.position.set((ax + bx) / 2, yD + 1.82, (az + bz) / 2), cap.rotation.y = ry, cap.rotation.x = .25, g.add(cap), siteSolids.push({
          poly: [
            [ax, az - .05],
            [bx, bz - .05],
            [bx, bz + .05],
            [ax, az + .05]
          ],
          y0: yD - 3,
          y1: yD + 1.8
        })
      }
    };
  edge(-1.6, zF(-1.6), 15.6, zF(15.6), !0), edge(15.6, zF(15.6), 15.6, -15, !0);
  let pw = 3.7,
    pl = 7.3,
    px0 = -.9,
    pz2 = -7.75,
    wat = new Mesh(new PlaneGeometry(pw, pl), water);
  wat.rotation.x = -Math.PI / 2, wat.rotation.z = Math.PI / 2, wat.position.set(px0 + pl / 2, yD - .18, pz2), g.add(wat);
  let coping = M({
    color: 14210768,
    roughness: .6
  });
  for (let [sx, sz, w, d] of [
      [px0 + pl / 2, pz2 - pw / 2 - .1, pl + .4, .2],
      [px0 + pl / 2, pz2 + pw / 2 + .1, pl + .4, .2],
      [px0 - .1, pz2, .2, pw],
      [px0 + pl + .1, pz2, .2, pw]
    ]) {
    let c = new Mesh(new BoxGeometry(w, .05, d), coping);
    c.position.set(sx, yD + .01, sz), c.receiveShadow = !0, g.add(c)
  }
  for (let k = 0; k < 5; k++) {
    let len = pl / 5 + .05,
      r0 = pw / 2 + .25 - k * .06,
      h = 1.15 - k * .05,
      xs = px0 + (k + .5) * pl / 5,
      arc = new CylinderGeometry(r0, r0, len, 24, 1, !0, -Math.PI / 2, Math.PI);
    arc.rotateZ(Math.PI / 2), arc.scale(1, h / r0, 1);
    let shell = new Mesh(arc, poly);
    shell.position.set(xs, yD, pz2), shell.renderOrder = 3, g.add(shell);
    for (let dx of [-len / 2, len / 2]) {
      let rib = new Mesh(new TorusGeometry(r0, .025, 6, 24, Math.PI), alu);
      rib.rotation.y = Math.PI / 2, rib.scale.set(1, h / r0, 1), rib.position.set(xs + dx, yD, pz2), g.add(rib)
    }
  }
  let V = SD.v1,
    xF = Math.min(...V.map(p => p[0])),
    yU = 3.8,
    land = boxW(1.6, .2, 1.4, SM.castConcrete || SM.render);
  land.position.set(xF - .8, yU - .12, 6.9), land.receiveShadow = land.castShadow = !0, g.add(land);
  for (let k = 1; k <= 4; k++) {
    let y = yU - .12 - k * .17,
      st = boxW(.3, .17, 1.4, SM.castConcrete || SM.render);
    st.position.set(xF - 1.6 - (k - .5) * .3, y, 6.9), st.receiveShadow = st.castShadow = !0, g.add(st)
  }
  let edgeM = SM.castConcrete || SM.concreteKerb,
    kerbL = (x0, z0, x1, z1) => {
      let L = Math.hypot(x1 - x0, z1 - z0),
        n = Math.max(1, Math.round(L / 1.2)),
        tx = (x1 - x0) / L,
        tz = (z1 - z0) / L,
        nx = -tz,
        nz = tx;
      for (let k = 0; k < n; k++) {
        let a = k / n,
          b = (k + 1) / n,
          ax = x0 + (x1 - x0) * a,
          az = z0 + (z1 - z0) * a,
          bx = x0 + (x1 - x0) * b,
          bz = z0 + (z1 - z0) * b,
          cx = (ax + bx) / 2,
          cz = (az + bz) / 2,
          lo = Math.min(heightW(cx + nx * .7, cz + nz * .7), heightW(cx - nx * .7, cz - nz * .7)) - .15,
          hi = Math.max(heightW(cx + nx * .7, cz + nz * .7), heightW(cx - nx * .7, cz - nz * .7), lo + .75) + .08,
          m = boxW(L / n + .01, hi - lo, .34, SM.stone);
        m.position.set(cx, (hi + lo) / 2, cz), m.rotation.y = -Math.atan2(z1 - z0, x1 - x0), m.castShadow = m.receiveShadow = !0, g.add(m);
        let cp = new Mesh(new BoxGeometry(L / n + .01, .08, .4), SM.concreteKerb);
        cp.position.set(cx, hi + .04, cz), cp.rotation.y = m.rotation.y, cp.castShadow = cp.receiveShadow = !0, g.add(cp), siteSolids.push({
          poly: [
            [ax + nx * .2, az + nz * .2],
            [bx + nx * .2, bz + nz * .2],
            [bx - nx * .2, bz - nz * .2],
            [ax - nx * .2, az - nz * .2]
          ],
          y0: lo,
          y1: hi + .08
        })
      }
    };
  kerbL(-19.4, 8, -19.4, 17.6), kerbL(-19.4, 8, -15.4, 8);
  {
    let y = heightW(-17.6, 13.6),
      slideM = M({
        color: 8176195,
        roughness: .5
      }),
      yel = M({
        color: 15909403,
        roughness: .5
      }),
      ch = new Mesh(new BoxGeometry(.45, .06, 1.5), slideM);
    ch.position.set(-17.6, y + .55, 13.6), ch.rotation.x = .55, g.add(ch);
    let ld = new Mesh(new BoxGeometry(.5, 1, .08), yel);
    ld.position.set(-17.6, y + .5, 13.6 - .75), g.add(ld)
  } {
    let x0s = xF - 1.6,
      x1s = xF - 1.6 - 4 * .3,
      yTop = yU - .12,
      yBot = yU - .12 - 4 * .17;
    for (let zz of [6.9 - .72, 6.9 + .72]) {
      let L = Math.hypot(x0s - x1s, yTop - yBot),
        hr = new Mesh(new BoxGeometry(L + .3, .045, .045), railM);
      hr.position.set((x0s + x1s) / 2, (yTop + yBot) / 2 + .9, zz), hr.rotation.z = Math.atan2(yTop - yBot, x0s - x1s), hr.castShadow = !0, g.add(hr);
      for (let [px2, py2] of [
          [x0s + .1, yTop],
          [x1s + .1, yBot + .17],
          [(x0s + x1s) / 2, (yTop + yBot) / 2]
        ]) {
        let po = new Mesh(new BoxGeometry(.04, .95, .04), railM);
        po.position.set(px2, py2 + .45, zz), g.add(po)
      }
    }
  } {
    let hpM = M({
        color: 15527662,
        roughness: .5
      }),
      gy = heightW(xF - .4, 5.6),
      hp = new Mesh(new BoxGeometry(.32, .6, .82), hpM);
    hp.position.set(xF - .25, gy + .55, 5.6), hp.castShadow = !0, g.add(hp);
    let grille = new Mesh(new CircleGeometry(.21, 24), M({
      color: 3816510,
      roughness: .7
    }));
    grille.rotation.y = -Math.PI / 2, grille.position.set(xF - .415, gy + .55, 5.45), g.add(grille);
    for (let dz of [-.3, .3]) {
      let br = new Mesh(new BoxGeometry(.4, .04, .04), railM);
      br.position.set(xF - .22, gy + .23, 5.6 + dz), g.add(br)
    }
  } {
    let pos = [],
      uv = [],
      idx = [];
    for (let j = 0; j <= 52; j++)
      for (let i = 0; i <= 24; i++) {
        let x = -19.3 + 5.9 * i / 24,
          z = -5.2 + (7.85 - -5.2) * j / 52;
        pos.push(x, heightW(x, z) + .03, z), uv.push(x, z)
      }
    for (let j = 0; j < 52; j++)
      for (let i = 0; i < 24; i++) {
        let a = j * 25 + i;
        idx.push(a, a + 24 + 1, a + 1, a + 1, a + 24 + 1, a + 24 + 2)
      }
    let gg = new BufferGeometry;
    if (gg.setAttribute("position", new Float32BufferAttribute(pos, 3)), gg.setAttribute("uv", new Float32BufferAttribute(uv, 2)), gg.setIndex(idx), gg.computeVertexNormals(), gg.attributes.normal.getY(0) < 0) {
      let ix = gg.index.array;
      for (let i = 0; i < ix.length; i += 3) {
        let t = ix[i + 1];
        ix[i + 1] = ix[i + 2], ix[i + 2] = t
      }
      gg.computeVertexNormals()
    }
    let pk = new Mesh(gg, SM.gravel || SM.asphalt);
    pk.receiveShadow = !0, pk.userData.kind = "parking", g.add(pk)
  } {
    let shed = SD.bld[41] && SD.bld[41].p;
    if (shed) {
      let best = null;
      for (let i = 0; i < shed.length; i++) {
        let a2 = shed[i],
          b2 = shed[(i + 1) % shed.length],
          mx = (a2[0] + b2[0]) / 2;
        (!best || mx < best.mx) && (best = {
          a: a2,
          b: b2,
          mx
        })
      }
      let {
        a,
        b
      } = best, L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, cols = [2829615, 2829615, 4860450, 3099180];
      for (let k = 0; k < 4; k++) {
        let t = .5 + k * .72,
          x = a[0] + tx * t - .55,
          z = a[1] + tz * t,
          y = heightW(x, z),
          bin = new Mesh(new BoxGeometry(.58, 1.05, .62), M({
            color: cols[k],
            roughness: .6
          }));
        bin.position.set(x, y + .53, z), bin.castShadow = !0, g.add(bin);
        let lid = new Mesh(new BoxGeometry(.64, .05, .68), M({
          color: 1842462,
          roughness: .5
        }));
        lid.position.set(x, y + 1.08, z), g.add(lid)
      }
    }
  }
}
var CAR = null;
if (SD.car) {
  CAR = await GLTF.loadAsync(SD.car).then(g => g.scene, () => null), CAR && CAR.traverse(o => {
    if (o.isMesh) {
      o.castShadow = !0, o.receiveShadow = !0;
      let m = o.material;
      m.name === "CAR_glass" && (o.material = new MeshPhysicalMaterial({
        color: 724754,
        roughness: .03,
        metalness: .3,
        transparent: !0,
        opacity: .86,
        envMapIntensity: 1.6,
        name: "CAR_glass"
      })), m.name === "CAR_paint" && (m.clearcoat = 1, m.clearcoatRoughness = .05, m.envMapIntensity = 1.4), (m.name === "CAR_headlight" || m.name === "CAR_taillight") && (m.emissiveIntensity = .4)
    }
  })
}

function placeCar(parent, x, y, z, yaw, paint) {
  if (!CAR) return null;
  let c = CAR.clone(!0);
  return c.traverse(o => {
    o.isMesh && o.material.name === "CAR_paint" && (o.material = o.material.clone(), o.material.color.setHex(paint))
  }), c.position.set(x, y, z), c.rotation.y = yaw, parent.add(c), c
}
var carYaw = (dx, dz) => Math.atan2(dz, -dx);
for (let [x, z, dx, dz, col] of [
    [-15.9, -3, 1, 0, 1053204],
    [-15.9, -.5, 1, 0, 2501683],
    [-15.9, 2, 1, 0, 9313311],
    [-16.1, 4.3, 1, 0, 15330026],
    [-5.9, -21.6, 1, 0, 10756895],
    [-6.2, -19.1, 1, 0, 1447962],
    [20.4, 27.9, .5, .87, 10470102],
    [-25.9, 9.6, -.245, .97, 15198181],
    [-28.1, 16.7, -.245, .97, 13224909]
  ]) placeCar(siteW, x, heightW(x, z), z, carYaw(dx, dz), col);
for (let [g, x, z, y] of CAR_SLOTS) placeCar(g, x, y, z, carYaw(0, -1), 4082261);
var S3 = window.SITE3D,
  SITE3D_READY = !1;
if (S3) {
  let MOBILE2 = matchMedia("(pointer: coarse)").matches || Math.min(innerWidth, innerHeight) < 600,
    _unused = 0;
  let gltf = await GLTF.loadAsync(S3.glb).catch(e => (console.warn("site3d", e), null));
  if (gltf) {
    siteW.traverse(o => {
      if (o !== siteW) {
        if (o.userData.kind === "terrain" || o.userData.kind === "bld") o.visible = !1;
        else if (o.isInstancedMesh) {
          let w = o.material && o.material.map && o.material.map.image ? o.material.map.image.width : 0;
          o.material.alphaTest > 0 && w === 128 || (o.visible = !1)
        }
      }
    });
    let imgTex = (url, srgb = !0, rep = null) => {
        let t = new TextureLoader().load(url);
        return srgb && (t.colorSpace = SRGBColorSpace), t.anisotropy = MAX_ANISO, rep && (t.wrapS = t.wrapT = RepeatWrapping, t.repeat.set(rep, rep)), t
      },
      maskT = imgTex(S3.mask, !1);
    maskT.colorSpace = NoColorSpace;
    let ground = new MeshStandardNodeMaterial({
      roughness: .96,
      name: "S3_ground",
      polygonOffset: !0,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 6
    });
    groundNodes(ground, {
      mask: maskT,
      grass: SURF ? SURF.T.grass : detailTex,
      gravel: SURF ? SURF.T.gravel : detailTex,
      asphalt: SURF ? SURF.T.asphalt : detailTex,
      detail: detailTex
    });
    let vc = o => Object.assign({
        vertexColors: !0
      }, o),
      deckS3 = M({
        map: deckTex,
        roughness: .85
      }),
      MATS = {
        GROUND: ground,
        BACKDROP: M({
          map: detailTex,
          color: 2371610,
          roughness: 1
        }),
        FARHAZE: M({
          color: 7307138,
          roughness: 1
        }),
        ROAD_asphalt: Object.assign(SM.asphalt.clone(), {
          polygonOffset: !0,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 3
        }),
        ROAD_kerb: SM.kerb || SM.concreteKerb,
        ROAD_gravel: Object.assign((SM.gravel || SM.asphalt).clone(), {
          polygonOffset: !0,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 3
        }),
        BLD_cladding: M(vc({
          map: cladTex,
          roughness: .8
        })),
        BLD_rooftiles: M(vc({
          map: roofTex,
          roughness: .75
        })),
        BLD_roof_metal: M(vc({
          roughness: .42,
          metalness: .45
        })),
        BLD_roof_shingle: M(vc({
          map: roofTex,
          roughness: .9
        })),
        BLD_gutter: M(vc({
          roughness: .6
        })),
        BLD_trim: M({
          color: 15329765,
          roughness: .5
        }),
        BLD_trim_dark: M({
          color: 789517,
          roughness: .5
        }),
        BLD_glass: new MeshPhysicalMaterial({
          color: 790548,
          roughness: .06,
          metalness: .25,
          envMapIntensity: 1.5
        }),
        BLD_interior: M({
          color: 1907223,
          roughness: .9
        }),
        BLD_door: M({
          color: 1382170,
          roughness: .45
        }),
        BLD_garagedoor: M({
          color: 13619147,
          roughness: .5
        }),
        BLD_plinth: SM.castConcrete || SM.render,
        BLD_deck: deckS3,
        FENCE_rail: M({
          color: 10129276,
          roughness: .85
        }),
        THUJA: M({
          map: detailTex,
          color: 1915671,
          roughness: .9
        })
      };
    for (let [k, m] of Object.entries(MATS)) /^(BLD_|FENCE|THUJA)/.test(k) && k !== "BLD_glass" && (MATS[k] = m.clone(), MATS[k].side = DoubleSide, MATS[k].shadowSide = DoubleSide);
    MATS.BLD_glass.side = DoubleSide;
    let GROUP = new Group;
    GROUP.name = "SITE3D", siteW.add(GROUP);
    let protos = {};
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      if (o.name.startsWith("PROTO_") || o.parent && o.parent.name.startsWith("PROTO_")) {
        let nm = (o.name.startsWith("PROTO_") ? o.name : o.parent.name).slice(6);
        (protos[nm] = protos[nm] || []).push(o);
        return
      }
      let mn = o.material && o.material.name;
      MATS[mn] && (o.material = MATS[mn]), o.receiveShadow = !0, o.castShadow = !/TERRAIN|BACKDROP|FARRING|ROAD/.test(o.name) && mn !== "GROUND", mn === "GROUND" && (o.userData.kind = "site3dGround")
    });
    let faceUp = o => {
      let g = o.geometry,
        n = g.attributes.normal;
      if (!n) return;
      let sy = 0;
      for (let i = 0; i < n.count; i += 97) sy += n.getY(i);
      if (!(sy >= 0)) {
        if (g.index) {
          let ix = g.index.array;
          for (let i = 0; i < ix.length; i += 3) {
            let t = ix[i + 1];
            ix[i + 1] = ix[i + 2], ix[i + 2] = t
          }
          g.index.needsUpdate = !0
        }
        for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
        n.needsUpdate = !0
      }
    };
    gltf.scene.traverse(o => {
      o.isMesh && /^(TERRAIN|BACKDROP|FARRING|M_ROAD)/.test(o.name) && faceUp(o)
    });
    let statics = [];
    gltf.scene.traverse(o => {
      o.isMesh && !(o.name.startsWith("PROTO_") || o.parent && o.parent.name.startsWith("PROTO_")) && statics.push(o)
    });
    for (let o of statics) {
      o.updateWorldMatrix(!0, !1);
      let w = o.matrixWorld.clone();
      GROUP.add(o), o.matrix.copy(w), o.matrix.decompose(o.position, o.quaternion, o.scale)
    }
    let leafMat = {};
    for (let k of ["broad", "birch", "spruce", "red"]) S3.leaves[k] && (leafMat[k] = M({
      map: imgTex(S3.leaves[k]),
      alphaTest: .45,
      alphaToCoverage: !0,
      side: DoubleSide,
      roughness: .75
    }));
    let barkMat = {
        broad: M({
          color: 2761241,
          roughness: .95
        }),
        birch: M({
          color: 11973288,
          roughness: .8
        }),
        spruce: M({
          color: 2365971,
          roughness: .95
        }),
        red: M({
          color: 2761241,
          roughness: .95
        })
      },
      kindOf = n => /birch/.test(n) ? "birch" : /spruce/.test(n) ? "spruce" : /red/.test(n) ? "red" : "broad",
      meta = S3.instMeta,
      buf = S3.instBuf,
      LOT = new Vector2(-5, 15),
      mtx = new Matrix4,
      q = new Quaternion,
      e = new Euler,
      p = new Vector3,
      s = new Vector3,
      col = new Color,
      thinLeaves = (g, keep) => {
        let ix = g.index.array,
          out = [];
        for (let i = 0; i < ix.length; i += 6)
          if (i / 6 % keep === 0)
            for (let k = 0; k < 6 && i + k < ix.length; k++) out.push(ix[i + k]);
        let ng = g.clone();
        return ng.setIndex(out), ng
      },
      trunkG = new CylinderGeometry(.12, .2, 5, 6);
    trunkG.translate(0, 2.5, 0);
    let crownG = {
      CROWN_oak: new IcosahedronGeometry(4, 1),
      CROWN_birch: new IcosahedronGeometry(3.6, 1),
      CROWN_green: new IcosahedronGeometry(4.2, 1),
      CROWN_spruce: new ConeGeometry(2.6, 11, 7)
    };
    let crownLo = {
      CROWN_oak: new IcosahedronGeometry(4, 0),
      CROWN_birch: new IcosahedronGeometry(3.6, 0),
      CROWN_green: new IcosahedronGeometry(4.2, 0),
      CROWN_spruce: new ConeGeometry(2.6, 11, 5)
    };
    crownG.CROWN_oak.translate(0, 6, 0), crownG.CROWN_birch.translate(0, 6.5, 0), crownG.CROWN_green.translate(0, 6, 0), crownG.CROWN_spruce.translate(0, 6.5, 0);
    crownLo.CROWN_oak.translate(0, 6, 0), crownLo.CROWN_birch.translate(0, 6.5, 0), crownLo.CROWN_green.translate(0, 6, 0), crownLo.CROWN_spruce.translate(0, 6.5, 0);
    for (let g of [...Object.values(crownG), ...Object.values(crownLo)]) {
      let pa = g.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        let y = pa.getY(i);
        pa.setXYZ(i, pa.getX(i) * (1 + .12 * Math.sin(i * 1.7)), y * (y > 6 ? .9 : 1), pa.getZ(i) * (1 + .12 * Math.cos(i * 2.3)))
      }
      g.computeVertexNormals()
    }
    let crownCol = {
        CROWN_oak: [6961692, 9394724],
        CROWN_birch: [9204772, 12097070],
        CROWN_green: [2899228, 4609834],
        CROWN_spruce: [1451546, 2242079]
      },
      crownMat = M({
        map: detailTex,
        roughness: .95
      }),
      nTris = 0,
      mkInst = (geo, mat, list, castShadow, colours, opt = {}) => {
        // v1 put every tree of a kind into ONE InstancedMesh with frustumCulled = false, so all
        // ~38k instances (5.1M triangles) were drawn in every pass. Now each kind is split into
        // spatial tiles with their own bounding sphere, so the camera frustum and a per-tile
        // draw distance can drop whole tiles.
        if (!list.length) return;
        let tile = opt.tile || 60,
          buckets = new Map;
        for (let m of list) {
          let k = Math.floor(m.elements[12] / tile) + "," + Math.floor(m.elements[14] / tile),
            b = buckets.get(k);
          b || buckets.set(k, b = []), b.push(m)
        }
        let per = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
        for (let arr of buckets.values()) {
          let im = new InstancedMesh(geo, mat, arr.length);
          arr.forEach((m, i) => {
            im.setMatrixAt(i, m), colours && (col.setHex(colours[0]).lerp(new Color(colours[1]), Math.random()), im.setColorAt(i, col))
          }), im.instanceMatrix.needsUpdate = !0, im.castShadow = castShadow, im.receiveShadow = !castShadow ? !1 : !0, im.computeBoundingSphere(), im.frustumCulled = !0, im.userData.maxDist = opt.maxDist || 1e9, im.userData.minDist = opt.minDist || 0, GROUP.add(im), VEG.push(im), nTris += per * arr.length
        }
      };
    for (let [name, [off, n]] of Object.entries(meta)) {
      let a = new Float32Array(buf, off, n * 7),
        near = [],
        far = [],
        crown = name.startsWith("CROWN_"),
        keepEvery = crown ? MOBILE2 ? 4 : 2 : 1;
      for (let i = 0; i < n; i++) {
        if (crown && i % keepEvery) continue;
        let x = a[i * 7],
          y = a[i * 7 + 1],
          z = a[i * 7 + 2];
        e.set(0, a[i * 7 + 3], 0), q.setFromEuler(e), p.set(x, y, z);
        let k = crown ? Math.sqrt(keepEvery) * .85 : 1;
        s.set(a[i * 7 + 4] * k, a[i * 7 + 5] * 1, a[i * 7 + 6] * k), mtx.compose(p, q, s), (Math.hypot(x - LOT.x, z - LOT.y) < (MOBILE2 ? 45 : 70) ? near : far).push(mtx.clone())
      }
      if (crown) {
        // crowns are the far forest: 80-triangle crowns close by, 20-triangle crowns far out
        let mid = [],
          out = [];
        for (let m of far) (Math.hypot(m.elements[12] - LOT.x, m.elements[14] - LOT.y) < 220 ? mid : out).push(m);
        mkInst(crownG[name], crownMat, [...near, ...mid], !1, crownCol[name], {
          tile: 120
        }), mkInst(crownLo[name], crownMat, out, !1, crownCol[name], {
          tile: 240
        });
        continue
      }
      let parts = protos[name];
      if (!parts) continue;
      let kind = kindOf(name),
        leaves = /^(leaves_|bush_)/.test(name);
      for (let part of parts) {
        let geo = part.geometry;
        if (name === "thuja") {
          mkInst(geo, MATS.THUJA, [...near, ...far], !0, null, {
            tile: 40,
            maxDist: 300
          });
          continue
        }
        if (leaves) {
          let mat = leafMat[kind] || leafMat.broad;
          mkInst(geo, mat, near, !0, null, {
            tile: 40,
            maxDist: 260
          }), far.length && mkInst(name.startsWith("bush_") ? geo : thinLeaves(geo, MOBILE2 ? 4 : 2), mat, far, !1, null, {
            tile: 90,
            maxDist: 650
          })
        } else mkInst(geo, barkMat[kind], near, !0, null, {
          tile: 40,
          maxDist: 260
        }), far.length && mkInst(trunkG, barkMat[kind], far, !1, null, {
          tile: 90,
          maxDist: 650
        })
      }
    }
    SITE3D_READY = !0, console.log("site3d: " + statics.length + " meshes, " + Math.round(nTris / 1e3) + "k instanced tris")
  }
} {
  for (let pc of SD.parcels) {
    let main = pc.id === "11/104",
      pts = [];
    for (let i = 0; i < pc.p.length - 1; i++) {
      let a = pc.p[i],
        b = pc.p[i + 1],
        L = Math.hypot(b[0] - a[0], b[1] - a[1]),
        n = Math.max(1, Math.ceil(L / .8));
      for (let k = 0; k <= n; k++) {
        let x = a[0] + (b[0] - a[0]) * k / n,
          z = a[1] + (b[1] - a[1]) * k / n;
        pts.push(new Vector3(x, Math.max(heightW(x, z), -.1) + .12, z))
      }
    }
    let g = new BufferGeometry().setFromPoints(pts),
      l = new Line(g, new LineBasicMaterial({
        color: main ? 16765773 : 16777215,
        transparent: !0,
        opacity: main ? .95 : .4,
        depthTest: !0,
        fog: !1
      }));
    siteOverlay.add(l)
  }
  let lab = (text, x, y, z, big) => {
    let c = document.createElement("canvas"),
      g = c.getContext("2d");
    g.font = `600 ${big?40:34}px system-ui, sans-serif`;
    let w = Math.ceil(g.measureText(text).width) + 36;
    c.width = w, c.height = 60, g.font = `600 ${big?40:34}px system-ui, sans-serif`, g.fillStyle = big ? "rgba(216,140,40,.92)" : "rgba(255,255,255,.88)", g.beginPath(), g.roundRect(0, 0, w, 60, 16), g.fill(), g.fillStyle = big ? "#fff" : "#222", g.textBaseline = "middle", g.fillText(text, 18, 32);
    let t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    let s = new Sprite(new SpriteMaterial({
      map: t,
      depthTest: !1,
      transparent: !0,
      fog: !1
    }));
    s.scale.set(w / 60 * .9, .9, 1), s.position.set(x, y, z), s.renderOrder = 11, siteOverlay.add(s)
  };
  for (let [t, x, z, y] of SD.labels) t !== "Voielia 1" && lab(t, x, y + 7.5, z, !1);
  lab("Voielia 1", SD.v1[0][0] - 4, 11, 12.5, !1), lab("Nytt hus \xB7 11/104", 4, 11.5, -5.5, !0)
}
var SOLIDS = [...siteSolids, ...nearSolids].map(s => {
  let xs = s.poly.map(p => p[0]),
    zs = s.poly.map(p => p[1]);
  return {
    ...s,
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    z0: Math.min(...zs),
    z1: Math.max(...zs)
  }
});

function solidHit(xw, zw, y0, y1, rad) {
  for (let s of SOLIDS) {
    if (xw < s.x0 - rad || xw > s.x1 + rad || zw < s.z0 - rad || zw > s.z1 + rad || y1 <= s.y0 || y0 >= s.y1) continue;
    let P2 = s.poly,
      inside = !1,
      dmin = 1e9;
    for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) {
      let [ax, az] = P2[j], [bx, bz] = P2[i];
      bz > zw != az > zw && xw < (ax - bx) * (zw - bz) / (az - bz) + bx && (inside = !inside);
      let ex = bx - ax,
        ez = bz - az,
        t = Math.max(0, Math.min(1, ((xw - ax) * ex + (zw - az) * ez) / (ex * ex + ez * ez || 1)));
      dmin = Math.min(dmin, Math.hypot(ax + ex * t - xw, az + ez * t - zw))
    }
    if (inside || dmin < rad) return !0
  }
  return !1
}
var W2P = x => x;

function mergeStatic() {
  let keep = new Set([...walkables, ...floorPick]),
    buckets = new Map,
    remove = [];
  scene.updateMatrixWorld(!0);
  let inv = new Matrix4,
    m4 = new Matrix4;
  for (let root of [...levelGroups, siteGroup]) root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || keep.has(o) || o.renderOrder !== 0 || !o.visible || (Array.isArray(o.material) ? o.material : [o.material]).some(m => m.transparent)) return;
    let target = root,
      p = o.parent;
    for (; p && p !== root;) {
      if (p.userData.style) {
        target = p;
        break
      }
      p = p.parent
    }
    inv.copy(target.matrixWorld).invert(), m4.multiplyMatrices(inv, o.matrixWorld);
    let geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (let k of Object.keys(geo.attributes))["position", "normal", "uv"].includes(k) || geo.deleteAttribute(k);
    if (!geo.attributes.uv || !geo.attributes.normal) return;
    geo.applyMatrix4(m4);
    let parts = [];
    if (Array.isArray(o.material))
      for (let gr of o.geometry.groups) {
        let sub = new BufferGeometry;
        for (let k of ["position", "normal", "uv"]) {
          let a = geo.attributes[k],
            s = a.itemSize;
          sub.setAttribute(k, new BufferAttribute(a.array.slice(gr.start * s, (gr.start + gr.count) * s), s))
        }
        parts.push([sub, o.material[gr.materialIndex]])
      } else geo.clearGroups(), parts.push([geo, o.material]);
    for (let [g2, mat] of parts) {
      let key = target.uuid + "|" + mat.uuid + "|" + (o.castShadow ? 1 : 0) + (o.receiveShadow ? 1 : 0);
      buckets.has(key) || buckets.set(key, {
        target,
        mat,
        cast: o.castShadow,
        recv: o.receiveShadow,
        geos: []
      }), buckets.get(key).geos.push(g2)
    }
    remove.push(o)
  });
  for (let o of remove) o.parent.remove(o);
  for (let b of buckets.values()) {
    let merged = mergeGeometries(b.geos, !1);
    if (!merged) continue;
    let m = new Mesh(merged, b.mat);
    m.castShadow = b.cast, m.receiveShadow = b.recv, b.target.add(m), b.geos.forEach(g => g.dispose())
  }
}
var SUNRISE = 8.33;
var clamp01 = v => Math.min(1, Math.max(0, v)),
  smooth = (a, b, x) => {
    let t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t)
  },
  col3 = (hexes, ws) => {
    let c = new Color(0, 0, 0),
      t = new Color;
    return hexes.forEach((h, i) => c.add(t.setHex(h).multiplyScalar(ws[i]))), c
  };
renderer.shadowMap.type = PCFShadowMap;
sun.shadow.autoUpdate = !1;
sun.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048);
sun.shadow.map?.dispose();
sun.shadow.map = null;
sun.shadow.radius = 3;
// v2: while the day slider or the dollhouse cut animates, the 2048x2048 sun shadow map was
// re-rendered every frame. Now at most ~10x per second; the last change is always flushed.
// v3: sun shadows are cascaded (SunShadows in look.js); this just flags a sun / cut-plane change
var markShadows = () => {
    SHADOWS && SHADOWS.markDirty()
  },
  flushShadows = () => {};
MAT.glass.envMapIntensity = 2.8;
MAT.glass.opacity = .2;
MAT.glass.roughness = .02;
var nightDome = new Mesh(new SphereGeometry(2900, 32, 16), new MeshBasicMaterial({
  color: 395798,
  transparent: !0,
  opacity: 0,
  side: BackSide,
  depthWrite: !1,
  fog: !1
}));
scene.add(nightDome);
var stars = (() => {
    let r = rnd(5),
      n = 1400,
      pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      let a = r() * Math.PI * 2,
        e = Math.asin(.05 + r() * .95);
      pos[i * 3] = Math.cos(a) * Math.cos(e) * 2800, pos[i * 3 + 1] = Math.sin(e) * 2800, pos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * 2800
    }
    let g = new BufferGeometry;
    g.setAttribute("position", new BufferAttribute(pos, 3));
    let p = new Points(g, new PointsMaterial({
      color: 16777215,
      size: 1.6,
      sizeAttenuation: !1,
      transparent: !0,
      opacity: 0,
      depthWrite: !1,
      fog: !1
    }));
    return scene.add(p), p
  })(),
  skyScene = new Scene,
  skyEnv = new SkyMesh;
skyEnv.scale.setScalar(450);
clampSky(skyEnv);
skyEnv.showSunDisc.value = 0; // the sun is the DirectionalLight; keep the disc out of the IBL
skyEnv.cloudCoverage.value = 0; // no cloud fbm in the 6 PMREM cube faces
skyScene.add(skyEnv);
var envGround = new Mesh(new CircleGeometry(400, 32), new MeshBasicMaterial({
  color: 5921352
}));
envGround.rotation.x = -Math.PI / 2;
envGround.position.y = -2;
skyScene.add(envGround);
var envDome = new Mesh(nightDome.geometry, nightDome.material);
skyScene.add(envDome);
var HDRI = await makeHdriBand(skyScene);
var skyEnvRT = null;

function rebuildSkyEnv() {
  for (let k of ["turbidity", "rayleigh", "mieCoefficient", "mieDirectionalG"]) skyEnv[k].value = su[k].value;
  skyEnv.sunPosition.value.copy(su.sunPosition.value);
  HDRI.update(su.sunPosition.value);
  // v1 allocated a new PMREM target every ~280 ms while the day slider moved and swapped
  // scene.environment. In WebGPURenderer a new environment texture invalidates every node
  // material (full shader rebuild), which made the slider crawl. Re-render into the same target.
  skyEnvRT = pmrem.fromScene(skyScene, 0, .1, 1e3, {
    renderTarget: skyEnvRT
  }), scene.environment !== skyEnvRT.texture && (scene.environment = skyEnvRT.texture);
  // v3: measure the new environment's up-facing irradiance and rescale it to the physical target
  ENVCAL.measure(skyEnvRT.texture).then(() => skyCalib())
}

function syncFloorMats() {
  for (let f of FLOOR_MATS) f.mat.copy(f.src), f.mat.needsUpdate = !0
}
var markEnv = () => {},
  env = {
    L: 0,
    pos: new Vector3(4, 0, 7)
  },
  POOL_N = 8,
  pool = Array.from({
    length: POOL_N
  }, () => {
    let l = new PointLight(16766624, 0, 5, 2);
    return l.castShadow = !1, scene.add(l), {
      light: l,
      anchor: null,
      cur: 0
    }
  }),
  SHADE_BASE = {
    ei: .45
  },
  exteriorAnchorsAdded = (() => {
    for (let [z, x] of [
        [3.05, 8.34],
        [7.55, 8.34]
      ]) fbox(siteGroup, x + .04, 2, z + .62, .08, .26, .12, MAT.blackMetal), fbox(siteGroup, x + .09, 2.03, z + .62, .02, .2, .08, MAT.bulb), addAnchor(x + .5, 2, z + .62, 3, 6);
    for (let x of [1.6, 7.9]) fbox(siteGroup, x, 2.3, 15.54, .12, .26, .08, MAT.blackMetal), fbox(siteGroup, x, 2.33, 15.59, .08, .2, .02, MAT.bulb), addAnchor(x, 2.2, 16.1, 2.5, 6);
    return !0
  })(),
  tmpV = new Vector3,
  poolTimer = 0;

function choosePool(focus, L) {
  let cand = lightAnchors.filter(a => a.L === L || a.L === -1);
  cand.forEach(a => {
    a.pw ??= a.p, a._s = a.pw.distanceToSquared(focus) / a.I
  }), cand.sort((a, b) => a._s - b._s);
  let lit = new Set(pool.map(s => s.anchor).filter(Boolean)),
    lim = cand[Math.min(cand.length, POOL_N) - 1]?._s ?? 0;
  for (let a of cand) lit.has(a) && (a._s *= .45);
  cand.sort((a, b) => a._s - b._s);
  let wanted = new Set(cand.slice(0, POOL_N)),
    free = [];
  for (let s of pool) s.anchor && wanted.has(s.anchor) ? (wanted.delete(s.anchor), s.next = s.anchor) : free.push(s);
  for (let s of free) s.next = wanted.size ? [...wanted][0] : null, s.next && wanted.delete(s.next)
}

function stepPool(dt, nightF) {
  for (let s of pool) {
    if (s.next !== void 0 && s.next !== s.anchor) s.cur += (0 - s.cur) * Math.min(1, dt * 4), s.cur < .03 && (s.anchor = s.next, s.cur = 0, s.anchor && (s.light.position.copy(s.anchor.pw || s.anchor.p), s.light.distance = s.anchor.dist));
    else {
      let a = s.anchor,
        lampF = a && a.L === -1 ? nightF : .28 + .72 * nightF,
        tgt = a ? a.I * Math.max(lampF, a.always || 0) * .85 : 0;
      s.cur += (tgt - s.cur) * Math.min(1, dt * 2.5)
    }
    s.light.intensity = s.cur, s.anchor && s.light.color.copy(s.anchor.color || LAMP_COLOR)
  }
}
var USE_AO = !MOBILE,
  POST = makePipeline(renderer, scene, camera, {
    ao: USE_AO,
    view: DEBUG_VIEW
  }),
  composer = POST.pipeline,
  gtao = POST.aoControl,
  bloom = POST.bloomControl,
  // v3 look rig: cascaded shadows (desktop 3 x 2048 to 200 m, phone 2 x 1024 to 90 m), metered exposure,
  // measured sky fill
  SHADOWS = new SunShadows(sun, camera, renderer, MOBILE ? {
    cascades: 2,
    size: 1024,
    maxFar: 90,
    minInterval: 150,
    radius: 1.5
  } : {
    cascades: 3,
    size: 2048,
    maxFar: 200,
    minInterval: 33,
    radius: 2
  }),
  EXPOSURE = new AutoExposure(renderer, POST.sceneColor, {
    anchor: 1.7
  }),
  ENVCAL = new EnvCalibrator(renderer),
  GI = null,
  SKYCAL = {
    S: 4.4,
    el: 20,
    target: .6,
    k: .3
  };
POST.uniforms.ao.value = TUNE.aoIntensity;
// v3 PBR: glass has ~no diffuse albedo; v2's white 20%-opaque panes added a milky veil and a 2.8x
// environment boost on top of Fresnel. Near-black albedo, 1x IBL, 18% coverage.
MAT.glass.color.setRGB(.03, .03, .03), MAT.glass.envMapIntensity = 1, MAT.glass.opacity = .18;
var SKY_K = uniform(.3);
sky.material.colorNode = sky.material.colorNode.mul(SKY_K); // visible sky scaled by the same measured factor as the IBL

/** Sky fill = sun irradiance x clear-sky diffuse/direct ratio, measured env scaled to it; the env's
 *  ground disc and horizon tree band are set from the same irradiance budget (albedo x E / pi). */
function skyCalib(el = SKYCAL.el, S = SKYCAL.S) {
  SKYCAL.el = el, SKYCAL.S = S;
  let tgt = skyTarget(el, S, 4.4) * TUNE.skyFill,
    per = ENVCAL.perUnit;
  SKYCAL.target = tgt;
  if (per) SKYCAL.k = Math.min(6, Math.max(.01, tgt / per));
  scene.environmentIntensity = SKYCAL.k, SKY_K && (SKY_K.value = SKYCAL.k); // one sky: what you see = what lights the scene
  let k = SKYCAL.k,
    sinE = Math.max(0, Math.sin(el * Math.PI / 180)),
    eGround = S * sinE * .85 + tgt, // direct (partly shadowed by trees/houses) + sky on the ground
    gR = eGround / Math.PI / k;
  envGround.material.color.setRGB(.10 * gR, .115 * gR, .085 * gR); // grass / gravel / asphalt mix, albedo ~0.11
  let eTrees = .5 * S * Math.cos(el * Math.PI / 180) * .4 + .6 * tgt; // forest edge: mostly self-shaded
  HDRI.gain.value = Math.min(4, .12 * eTrees / Math.PI / k / HDRI.bandMean); // foliage albedo 0.12
}
RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
var ZONE = {
    "1:Kj\xF8kken / spisestue": "1:open",
    "1:Spisestue": "1:open",
    "1:Stue": "1:open",
    "2:Gang": "2:open",
    "2:TV-stue": "2:open"
  },
  zoneOf = r => r ? ZONE[`${r.L}:${r.name}`] || `${r.L}:${r.name}` : null,
  // v3: on WebGPU the baked probe grid replaces the 'sky through the window' area-light fakes;
  // the WebGL2 fallback cannot bake (48-view capture batches), so it keeps v2's window fill
  USE_GI = renderer.backend.isWebGPUBackend === !0,
  WIN_N = USE_GI ? 0 : MOBILE ? 2 : 4,
  winPool = Array.from({
    length: WIN_N
  }, () => {
    let l = new RectAreaLight(16777215, 0, 1, 1);
    return scene.add(l), {
      light: l,
      a: null,
      next: null,
      cur: 0
    }
  }),
  SKYFILL = {
    color: new Color(14543093),
    I: 0
  },
  winTimer = 0;

function chooseWindows(focus, L, zone) {
  let cand = zone ? windowAnchors.filter(w => w.L === L && w.room && zoneOf(w.room) === zone) : [];
  cand.sort((a, b) => a.p.distanceToSquared(focus) / (a.w * a.h) - b.p.distanceToSquared(focus) / (b.w * b.h));
  let want = new Set(cand.slice(0, WIN_N)),
    free = [];
  for (let s of winPool) s.a && want.has(s.a) ? (want.delete(s.a), s.next = s.a) : free.push(s);
  for (let s of free) {
    let n = want.size ? [...want][0] : null;
    s.next = n, n && want.delete(n)
  }
}
var _sunFacing = new Vector3;

function stepWindows(dt) {
  for (let s of winPool) {
    if (s.next !== s.a) s.cur += -s.cur * Math.min(1, dt * 8), s.cur < .02 && (s.a = s.next, s.cur = 0, s.a && (s.light.width = s.a.w, s.light.height = s.a.h, s.light.position.copy(s.a.p), s.light.lookAt(_sunFacing.copy(s.a.p).add(s.a.n))));
    else {
      let tgt = 0;
      if (s.a) {
        let sunHit = Math.max(0, s.a.outward.dot(sunDirNow)) * sun.intensity / 4.4;
        tgt = SKYFILL.I * (1 + 1.6 * sunHit), s.light.color.copy(SKYFILL.color).lerp(sun.color, Math.min(1, sunHit * .8))
      }
      s.cur += (tgt - s.cur) * Math.min(1, dt * 4)
    }
    s.light.intensity = s.cur
  }
}
var T = {
    cur: 13,
    target: 13,
    playing: !1,
    envT: 0,
    envDirty: !0,
    nightF: 0
  },
  sunDirNow = new Vector3,
  moonDir = new Vector3(-.35, .62, .45).normalize();

function applyTime(t) {
  let SP = solar(t),
    el = SP.el;
  sunDirNow.copy(SP.dir), tuneSunDir(sunDirNow), el = Math.asin(Math.max(-1, Math.min(1, sunDirNow.y))) * 180 / Math.PI;
  let dayF = smooth(-8, 6, el),
    golden = smooth(13, 2, el) * smooth(-6, 1, el),
    deep = smooth(7, -1, el) * smooth(-6, 0, el),
    nightF = smooth(8, -4, el),
    darkF = smooth(-2, -12, el);
  T.nightF = nightF;
  let sunI = 4.4 * smooth(-1.5, 4, el) * (.85 + .15 * smooth(6, 25, el)) * (1 - .38 * golden),
    moonI = .4 * smooth(-4, -12, el),
    useSun = sunI >= moonI;
  sun.position.copy(houseC).addScaledVector(useSun ? sunDirNow : moonDir, 70), sun.intensity = useSun ? sunI : moonI, sun.color.copy(useSun ? col3([16773855, 16747054, 16734750], [1 - golden, golden - deep * .75, deep * .75]) : new Color(10466272)), sun.shadow.radius = 2.5 + 3 * golden, su.sunPosition.value.copy(sunDirNow), su.turbidity.value = 4 + 6 * golden, su.rayleigh.value = 1.3 + 1.7 * golden, su.mieCoefficient.value = .004 + .008 * golden, hemi.color.copy(col3([14543093, 15910560, 1845058], [dayF * (1 - golden), dayF * golden, 1 - dayF])), hemi.groundColor.copy(col3([12761256, 13802090, 1382172], [dayF * (1 - golden), dayF * golden, 1 - dayF])), hemi.intensity = .05 * (1 - dayF), amb.intensity = .015 * (1 - dayF), skyCalib(el, useSun ? sunI : 0),  SKYFILL.I = 2.2 * dayF * (1 - .35 * golden), SKYFILL.color.copy(col3([14674423, 16763034, 3162218], [dayF * (1 - golden), dayF * golden, 1 - dayF])), scene.fog.color.copy(col3([13621728, 14857358, 659229], [dayF * (1 - golden), dayF * golden, 1 - dayF])), nightDome.material.opacity = darkF * .93, stars.material.opacity = smooth(-6, -14, el), EXPO.night = nightF, MAT.bulb.emissiveIntensity = .8 + 1.6 * nightF, MAT.opal.emissiveIntensity = .35 + 1.1 * nightF, MAT.domeWhite.emissive.setHex(16767400), MAT.domeWhite.emissiveIntensity = .12 + .35 * nightF, SLOT.shade.emissiveIntensity = SHADE_BASE.ei * (.6 + 1.6 * nightF), bloom.strength = .16 * nightF, bldMat.win.emissiveIntensity = 1.4 * smooth(.2, .9, nightF), markShadows()
}

function phaseName(t) {
  let el = solar(t).el;
  return t < SUNRISE + .4 && el < 4 ? t < SUNRISE - .3 ? "F\xF8r soloppgang" : "Soloppgang" : t > 12 && el < -6 ? "Natt" : t > 12 && el < -.5 ? "Skumring" : t > 12 && el < 6 ? "Solnedgang" : t > 12 && el < 16 ? "Gyllen time" : t < 10.5 ? "Morgen" : t < 14 ? "Midt p\xE5 dagen" : "Ettermiddag"
}
var tSlider = document.getElementById("tod"),
  tLabel = document.getElementById("todlabel"),
  tPlay = document.getElementById("todplay"),
  fmt = t => `${String(Math.floor(t)).padStart(2,"0")}:${String(Math.floor(t%1*60)).padStart(2,"0")}`;
tSlider.value = T.target;
tSlider.addEventListener("input", () => {
  T.target = +tSlider.value, T.playing = !1, tPlay.textContent = "\u25B6"
});
tSlider.addEventListener("pointerdown", e => e.stopPropagation());
tPlay.addEventListener("click", e => {
  e.stopPropagation(), T.playing = !T.playing, T.playing && T.target >= 22.9 && (T.target = 6), tPlay.textContent = T.playing ? "\u275A\u275A" : "\u25B6"
});
for (let b of document.querySelectorAll("#timebar [data-t]")) b.addEventListener("click", e => {
  e.stopPropagation(), T.target = +b.dataset.t, T.playing = !1, tPlay.textContent = "\u25B6", tSlider.value = T.target
});
var PR_MAX = Math.min(devicePixelRatio, 1.5),
  pr = PR_MAX,
  perfFrames = 0,
  perfTime = 0,
  perfGood = 0,
  PR_MIN = Math.min(PR_MAX, MOBILE ? 1 : .85);

function setPR(v) {
  pr = v, renderer.setPixelRatio(pr), renderer.setSize(innerWidth, innerHeight)
}
setPR(pr);

function adaptPerf(dt) {
  if (perfFrames++, perfTime += dt, perfTime < 2.5) return;
  let fps = perfFrames / perfTime;
  if (perfFrames = 0, perfTime = 0, fps < 45 && gtao && gtao.enabled) {
    // v2: AO is the most expensive post effect, so it goes first (v1 only dropped it at pr <= 1)
    gtao.enabled = !1, perfGood = -6;
    return
  }
  perfGood = fps > 57 ? perfGood + 1 : 0, fps < 26 && pr > PR_MIN ? (setPR(Math.max(PR_MIN, pr - .25)), perfGood = -6) : perfGood >= 6 && pr < PR_MAX && (setPR(Math.min(PR_MAX, pr + .25)), perfGood = 0)
}
var lastLevel = -1;

function updateLighting(dt) {
  {
    let nz = mode === "doll" ? .35 : .08;
    camera.near !== nz && (camera.near = nz, camera.updateProjectionMatrix())
  }
  T.playing && (T.target = Math.min(23, T.target + dt * .6), tSlider.value = T.target, T.target >= 23 && (T.playing = !1, tPlay.textContent = "\u25B6"));
  let d = T.target - T.cur;
  Math.abs(d) > 1e-4 && (T.cur += d * Math.min(1, dt * 5), Math.abs(T.target - T.cur) < .002 && (T.cur = T.target), applyTime(T.cur), T.envDirty = !0, markEnv(), GI && GI.request()), tLabel.textContent = `${fmt(T.cur)} \xB7 ${phaseName(T.cur)}`;
  let now2 = performance.now();
  T.envDirty && now2 - T.envT > (MOBILE ? 900 : 400) && (rebuildSkyEnv(), T.envT = now2, T.envDirty = Math.abs(T.target - T.cur) > 1e-4);
  let L = mode === "doll" ? dhLevel : currentLevel(),
    focus = mode === "doll" ? orbit.target : camera.position;
  if (L !== lastLevel && (lastLevel = L, env.L = L, markEnv(), poolTimer = 0), poolTimer -= dt, poolTimer <= 0 && (choosePool(focus, L), poolTimer = .6), stepPool(dt, T.nightF), winTimer -= dt, winTimer <= 0) {
    winTimer = .3;
    let r = mode === "walk" ? roomAt(L, player.x, player.z) : null;
    chooseWindows(camera.position, L, r && !r.outdoor ? zoneOf(r) : null)
  }
  stepWindows(dt);
  // v3: metered exposure (64x36 log-average, centre-weighted), eyes adapt slowly to dark, fast to bright
  EXPOSURE.step(dt, {
    ev: TUNE.exposureEV,
    extraMax: 1 - .7 * T.nightF // nights stay dark: adaptation capped at ~4x instead of 14x
  }), DEBUG_VIEW === "gi" && (sun.intensity = 0)
}
var EXPO = {
  cur: 1.05,
  night: 0
};

function renderFrame() {
  vegCull(camera), GI && GI.step(), POST.render()
}
mergeStatic();
{
  // v2: batch the ~1,500 static site meshes that v1 drew one by one (main + shadow pass)
  let keep = new Set([...walkables, ...floorPick]),
    st = batchStatic(siteW, { tile: 80, skip: o => keep.has(o) });
  console.log(`site batching: ${st.before} meshes -> ${st.after}`);
  // v2: the surroundings only get sun/moon, sky and ambient light, not the house's lamps
  let lr = restrictLights(scene, siteW, lights);
  console.log(`lamp lights excluded from ${lr.materials} site materials`);
}
var currentStyle = "scandi";

function applySpec(m, s) {
  m.color.setHex(s.c ?? 16777215), m.map = TEX[s.map] || TEX.white, m.bumpMap = s.nm ? null : TEX[s.bump] || null, m.normalMap = TEX[s.nm] || null, m.normalMap && m.normalScale.set(s.ns ?? .7, s.ns ?? .7), m.bumpScale = s.bs ?? 1, m.roughness = s.r ?? .8, m.metalness = s.m ?? 0, m.sheen = m.userData.fab ? Math.max(.01, s.sheen ?? .01) : 0, m.sheenColor.setHex(s.sheenC ?? s.c ?? 16777215), m.sheenRoughness = .55, m.clearcoat = s.cc ?? 0, m.clearcoatRoughness = .12, m.emissive.setHex(s.e ?? 0), m.emissiveIntensity = s.ei ?? 1, m.needsUpdate = !0
}

function applyStyle(key) {
  let S = STYLES[key];
  currentStyle = key;
  for (let n of SLOT_NAMES) {
    let s = S[n];
    s && (s.rug !== void 0 ? (applySpec(SLOT[n], {
      c: 16777215,
      r: 1,
      sheen: .25,
      sheenC: 16777215
    }), SLOT[n].map = TEX.rug[key][s.rug]) : applySpec(SLOT[n], s))
  }
  SLOT.art.forEach((m, i) => {
    m.map = TEX.art[key][i], m.needsUpdate = !0
  });
  for (let v of VARIANTS) v.visible = v.userData.style === key;
  LAMP_COLOR.setHex(S.light), SHADE_BASE.ei = S.shade.ei ?? .45, syncFloorMats(), markShadows(), markEnv(), typeof T < "u" && applyTime(T.cur), document.querySelectorAll("#styles button").forEach(b => b.classList.toggle("on", b.dataset.s === key))
}
document.querySelectorAll("#styles button").forEach(b => b.addEventListener("click", e => {
  e.stopPropagation(), applyStyle(b.dataset.s)
}));
addEventListener("keydown", e => {
  let k = {
    Digit1: "scandi",
    Digit2: "modern",
    Digit3: "luxury"
  } [e.code];
  k && !welcome && applyStyle(k)
});
applyStyle("scandi");
var player = {
    x: 11.6,
    z: 7.55,
    feet: 0,
    vy: 0,
    yaw: Math.PI / 2,
    pitch: -.04
  },
  EYE = 1.62,
  RAD = .24,
  BODY0 = .3,
  BODY1 = 1.75,
  LOOK = {
    yaw: 0,
    pitch: 0
  },
  VEL = {
    x: 0,
    z: 0,
    bob: 0
  },
  keys = {},
  ray = new Raycaster,
  DOWN = new Vector3(0, -1, 0);

function groundAt(x, z, fromY) {
  let xw = W2P(x),
    t = heightW(xw, z);
  if (xw > -.6 && xw < 8.6 && z > -.6 && z < 16.6) {
    ray.set(new Vector3(xw, fromY, z), DOWN), ray.far = 30;
    let hits = ray.intersectObjects(walkables, !1);
    for (let h of hits)
      if (h.object.visible !== !1) return Math.max(h.point.y, t <= fromY ? t : -99);
    if (xw > -.3 && xw < 8.3 && z > -.3 && z < 15.5) return Math.max(t, 0)
  }
  return t
}

function blocked(x, z, feet) {
  let y0 = feet + BODY0,
    y1 = feet + BODY1,
    xw = W2P(x);
  if (xw < -90 || xw > 90 || z < -85 || z > 95 || solidHit(xw, z, y0, y1, RAD)) return !0;
  for (let c of colliders) {
    if (c.maxY <= y0 || c.minY >= y1) continue;
    let px2 = Math.max(c.minX, Math.min(x, c.maxX)),
      pz2 = Math.max(c.minZ, Math.min(z, c.maxZ));
    if ((px2 - x) ** 2 + (pz2 - z) ** 2 < RAD * RAD) return !0
  }
  return !1
}

function tryMove(nx, nz) {
  return blocked(nx, nz, player.feet) || groundAt(nx, nz, player.feet + .42) > player.feet + .34 ? !1 : (player.x = nx, player.z = nz, !0)
}

function teleport(x, z, L, yaw) {
  player.x = x, player.z = z, player.feet = FL[L], player.vy = 0, yaw !== void 0 && (player.yaw = yaw), player.pitch = -.05
}
var startEl = document.getElementById("start"),
  canvas = renderer.domElement,
  mode = "walk",
  dragLook = !1,
  lastMX = 0,
  lastMY = 0,
  welcome = !0,
  welcomeAng = .45,
  LOCK = {
    failed: !1,
    lastExit: 0
  },
  SENS = .0022;

function lockPointer() {
  if (MOBILE || welcome || LOCK.failed || document.pointerLockElement === canvas || performance.now() - LOCK.lastExit < 1100) return;
  let fallback = () => {
    try {
      let p = canvas.requestPointerLock();
      p && p.catch && p.catch(() => {
        LOCK.failed = !0
      })
    } catch {
      LOCK.failed = !0
    }
  };
  try {
    let p = canvas.requestPointerLock({
      unadjustedMovement: !0
    });
    p && p.catch && p.catch(fallback)
  } catch {
    fallback()
  }
}
document.addEventListener("pointerlockchange", () => {
  document.pointerLockElement !== canvas && (LOCK.lastExit = performance.now(), dragLook = !1), LOOK.yaw = LOOK.pitch = 0
});
document.addEventListener("pointerlockerror", () => {
  LOCK.failed = !0
});

function leaveWelcome() {
  welcome && (welcome = !1, startEl.classList.add("hide"), document.body.classList.remove("welcome"))
}
document.getElementById("w-start").addEventListener("click", e => {
  e.stopPropagation(), teleport(9.6, 7.45, 0, Math.PI / 2), player.feet = groundAt(9.6, 7.45, 3), player.pitch = .02;
  let [ep, eq] = eyePose();
  leaveWelcome(), mode = "flying", flyTo(ep, eq, 2.6, () => {
    mode = "walk"
  }, new Vector3(4, 2.6, 8)), lockPointer()
});
canvas.addEventListener("click", () => {
  mode === "walk" && !tour.active && document.pointerLockElement !== canvas && lockPointer()
});
document.addEventListener("mousemove", e => {
  if (mode !== "walk" || tour.active || welcome) return;
  let dx = 0,
    dy = 0;
  if (document.pointerLockElement === canvas) {
    if (dx = e.movementX || 0, dy = e.movementY || 0, Math.abs(dx) > 250 || Math.abs(dy) > 250) return
  } else if (dragLook) dx = e.clientX - lastMX, dy = e.clientY - lastMY, lastMX = e.clientX, lastMY = e.clientY;
  else return;
  LOOK.yaw -= dx * SENS, LOOK.pitch -= dy * SENS
});
canvas.addEventListener("mousedown", e => {
  mode === "walk" && !MOBILE && !tour.active && !welcome && document.pointerLockElement !== canvas && (dragLook = !0, lastMX = e.clientX, lastMY = e.clientY)
});
addEventListener("mouseup", () => {
  dragLook = !1
});
addEventListener("keydown", e => {
  keys[e.code] = !0, ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code) && mode === "walk" && !welcome && e.preventDefault(), e.code === "Tab" && (e.preventDefault(), !tour.active && !welcome && toggleDollhouse())
});
addEventListener("keyup", e => {
  keys[e.code] = !1
});
addEventListener("blur", () => {
  for (let k in keys) keys[k] = !1
});
var orbit = new OrbitControls(camera, canvas);
orbit.enabled = !1;
orbit.enableDamping = !0;
orbit.maxPolarAngle = Math.PI * .47;
orbit.minDistance = 6;
orbit.maxDistance = 160;
var dhBtn = document.getElementById("dh"),
  lvlBar = document.getElementById("levels"),
  dhLevel = 1,
  marker = new Mesh(new ConeGeometry(.25, .6, 16), M({
    color: 14702138,
    emissive: 8396816
  }));
marker.rotation.x = Math.PI;
marker.visible = !1;
scene.add(marker);

function showLevel(k) {
  dhLevel = k, siteOverlay.visible = !0, levelGroups.forEach(g => g.visible = !0), CLIP.target = CUT(k), labels.forEach((arr, i) => arr.forEach(s => s.visible = i === k)), lvlBar.querySelectorAll("button").forEach(b => b.classList.toggle("on", +b.dataset.l === k)), orbit.target.set(4, FL[k] + .5, 7.5), markShadows(), markEnv()
}

function currentLevel() {
  let L = 0;
  for (let i = 0; i < 3; i++) player.feet > FL[i] - .6 && (L = i);
  return L
}

function toggleDollhouse() {
  if (!(FLY.active || tour.anim)) {
    if (mode === "walk") {
      enterOrbit("doll");
      return
    }
    if (mode === "walk") {
      mode = "doll", document.exitPointerLock?.(), leaveWelcome(), showLevel(currentLevel());
      let tgt = new Vector3(4, FL[dhLevel] + .5, 7.5);
      orbit.target.copy(tgt), orbit.enabled = !1, flyTo(new Vector3(4 + 8.5, FL[dhLevel] + 14.5, 8 + 11.5), tgt, 1.8, () => {
        orbit.enabled = !0, orbit.update()
      }), dhBtn.querySelector(".lbl").textContent = "G\xE5", dhBtn.querySelector(".ic").textContent = "\u{1F6B6}", dhBtn.classList.add("on"), document.getElementById("cross").style.display = "none", document.querySelectorAll("[id^=go-]").forEach(b => b.style.display = "none"), marker.visible = !0
    } else {
      orbit.enabled = !1, CLIP.target = 100, siteOverlay.visible = !1, levelGroups.forEach(g => g.visible = !0), roofGroup.visible = !0, labels.flat().forEach(s => s.visible = !1);
      let [ep, eq] = eyePose();
      mode = "flying", flyTo(ep, eq, 1.7, () => {
        mode = "walk"
      }, orbit.target.clone()), dhBtn.querySelector(".lbl").textContent = "Dukkehus", dhBtn.querySelector(".ic").textContent = "\u2302", dhBtn.classList.remove("on"), lvlBar.style.display = "none", document.getElementById("cross").style.display = "", document.querySelectorAll("[id^=go-]").forEach(b => b.style.display = ""), marker.visible = !1, VIEW = "fp", orbit.maxPolarAngle = Math.PI * .47, markViews(), markShadows(), markEnv(), lockPointer()
    }
  }
}
dhBtn.addEventListener("click", e => {
  e.stopPropagation(), toggleDollhouse()
});
var VIEW = "fp",
  viewBtns = document.querySelectorAll("#views button");

function markViews() {
  viewBtns.forEach(b => b.classList.toggle("on", b.dataset.v === (mode === "doll" ? VIEW : "fp")))
}

function enterOrbit(kind) {
  if (FLY.active || tour.anim) return;
  let fromWalk = mode !== "doll";
  mode = "doll", VIEW = kind, document.exitPointerLock?.(), leaveWelcome(), fromWalk && (dhLevel = currentLevel()), orbit.enabled = !1, document.getElementById("cross").style.display = "none", document.querySelectorAll("[id^=go-]").forEach(b => b.style.display = "none"), dhBtn.querySelector(".lbl").textContent = "G\xE5", dhBtn.querySelector(".ic").textContent = "\u{1F6B6}", dhBtn.classList.add("on");
  let pos, tgt;
  kind === "ext" ? (CLIP.target = 100, siteOverlay.visible = !0, levelGroups.forEach(g => g.visible = !0), roofGroup.visible = !0, labels.flat().forEach(s => s.visible = !1), marker.visible = !1, orbit.maxPolarAngle = Math.PI * .49, tgt = new Vector3(-2, 2.5, 10), pos = new Vector3(-14, 21, 47)) : (showLevel(dhLevel), marker.visible = !0, orbit.maxPolarAngle = Math.PI * .47, kind === "cut" ? (tgt = new Vector3(4, FL[dhLevel], 7.6), pos = new Vector3(4.02, FL[dhLevel] + 26, 7.75)) : (tgt = new Vector3(4, FL[dhLevel] + .5, 7.5), pos = new Vector3(12.5, FL[dhLevel] + 14.5, 19.5))), orbit.target.copy(tgt), flyTo(pos, tgt, 1.6, () => {
    orbit.enabled = !0, orbit.update()
  }), markShadows(), markEnv(), markViews()
}

function setView(kind) {
  if (!(tour.active || FLY.active || tour.anim)) {
    if (kind === "fp") {
      mode === "doll" ? toggleDollhouse() : welcome && document.getElementById("w-start").click();
      return
    }
    enterOrbit(kind)
  }
}
viewBtns.forEach(b => b.addEventListener("click", e => {
  e.stopPropagation(), setView(b.dataset.v)
}));
lvlBar.querySelectorAll("button").forEach(b => b.addEventListener("click", e => {
  e.stopPropagation(), showLevel(+b.dataset.l)
}));
var downXY = null;
canvas.addEventListener("pointerdown", e => {
  downXY = [e.clientX, e.clientY]
});
canvas.addEventListener("pointerup", e => {
  if (mode !== "doll" || VIEW === "ext" || tour.active || !downXY || Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]) > 5) return;
  let ndc = new Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1),
    rc = new Raycaster;
  rc.setFromCamera(ndc, camera);
  let hits = rc.intersectObjects(floorPick.filter(m => m.userData.level <= dhLevel), !1),
    h = hits.find(h2 => h2.object.userData.level === dhLevel) || hits[0];
  if (!h) return;
  let r = h.object.userData.room,
    x = W2P(h.point.x),
    z = h.point.z;
  blocked(x, z, FL[r.L]) && (x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2), teleport(x, z, r.L, Math.atan2(-(4 - x), -(8 - z))), toggleDollhouse()
});
var FLOOR_START = [
  [5.6, 7.55, Math.PI / 2],
  [1.6, 8.3, Math.PI * .9],
  [2, 8.6, Math.PI * .85]
];
document.querySelectorAll("#floors button").forEach(b => b.addEventListener("click", e => {
  e.stopPropagation();
  let f = +b.dataset.f;
  if (mode === "doll") {
    VIEW === "ext" ? (dhLevel = f, enterOrbit("doll")) : showLevel(f);
    return
  }
  let [x, z, yaw] = FLOOR_START[f];
  fadeThrough(() => {
    teleport(x, z, f, yaw), player.pitch = -.05, VEL.x = VEL.z = 0
  }), lockPointer()
}));
var contactEl = document.getElementById("contact"),
  openContact = e => {
    e?.stopPropagation(), document.exitPointerLock?.(), contactEl.classList.add("show")
  };
document.getElementById("contactbtn").addEventListener("click", openContact);
document.getElementById("tourcontact").addEventListener("click", openContact);
document.getElementById("c-close").addEventListener("click", e => {
  e.stopPropagation(), contactEl.classList.remove("show")
});
contactEl.addEventListener("click", e => {
  e.target === contactEl && contactEl.classList.remove("show")
});
document.getElementById("lightbtn").addEventListener("click", e => {
  e.stopPropagation(), document.body.classList.toggle("sheet")
});
var joy = {
    x: 0,
    y: 0,
    id: null
  },
  joyEl = document.getElementById("joy"),
  knob = document.getElementById("joyknob"),
  joyMove = e => {
    let r = joyEl.getBoundingClientRect(),
      R = r.width / 2,
      dx = e.clientX - (r.left + R),
      dy = e.clientY - (r.top + R),
      d = Math.hypot(dx, dy),
      max = R * .62;
    d > max && (dx *= max / d, dy *= max / d), knob.style.transform = `translate(${dx}px, ${dy}px)`, joy.x = dx / max, joy.y = dy / max
  };
joyEl.addEventListener("pointerdown", e => {
  e.preventDefault(), e.stopPropagation(), joy.id = e.pointerId;
  try {
    joyEl.setPointerCapture(e.pointerId)
  } catch {}
  joyMove(e)
});
joyEl.addEventListener("pointermove", e => {
  e.pointerId === joy.id && joyMove(e)
});
var joyEnd = e => {
  e.pointerId === joy.id && (joy.id = null, joy.x = joy.y = 0, knob.style.transform = "")
};
joyEl.addEventListener("pointerup", joyEnd);
joyEl.addEventListener("pointercancel", joyEnd);
var look = {
  id: null,
  x: 0,
  y: 0
};
canvas.addEventListener("pointerdown", e => {
  e.pointerType !== "mouse" && mode === "walk" && !tour.active && !welcome && look.id === null && (look.id = e.pointerId, look.x = e.clientX, look.y = e.clientY)
});
canvas.addEventListener("pointermove", e => {
  e.pointerId === look.id && (LOOK.yaw -= (e.clientX - look.x) * .0045, LOOK.pitch -= (e.clientY - look.y) * .0045, look.x = e.clientX, look.y = e.clientY)
});
var lookEnd = e => {
  e.pointerId === look.id && (look.id = null)
};
canvas.addEventListener("pointerup", lookEnd);
canvas.addEventListener("pointercancel", lookEnd);
var roomEl = document.getElementById("room"),
  hintEl = document.getElementById("hint"),
  LN = ["1. etasje", "2. etasje", "3. etasje"],
  floorBtns = document.querySelectorAll("#floors button");

function updateHud() {
  document.body.classList.toggle("walking", mode === "walk" && !tour.active && !welcome);
  let Lc = mode === "doll" ? dhLevel : currentLevel();
  if (floorBtns.forEach(b => b.classList.toggle("on", +b.dataset.f === Lc)), mode === "doll") {
    roomEl.textContent = VIEW === "ext" ? "Utsiden \xB7 hele eiendommen" : `${VIEW==="cut"?"Snitt":"Dukkehus"} \xB7 ${LN[dhLevel]}`, hintEl.textContent = MOBILE ? "Dra for \xE5 snu, knip for \xE5 zoome, trykk p\xE5 et rom for \xE5 g\xE5 dit." : "Dra for \xE5 rotere, rull for \xE5 zoome, klikk p\xE5 et rom for \xE5 g\xE5 dit.";
    return
  }
  let L = Lc,
    r = roomAt(L, player.x, player.z),
    inside = player.x > -.3 && player.x < 8.3 && player.z > -.3 && player.z < 15.5,
    unit = r && r.name.startsWith("Hybel") ? "Hybel \xB7 " : "",
    ft = r && !r.outdoor ? ` \xB7 ${nf(roomArea(L,r.name))} m\xB2` : "";
  roomEl.textContent = r ? `${LN[L]} \xB7 ${unit}${enName(r.name)}${ft}` : inside ? `${LN[L]} \xB7 Trapp` : `Ute \xB7 ${nf(window.SITE_DATA.FFL+player.feet)} moh.`, hintEl.textContent = MOBILE ? "" : document.pointerLockElement === canvas ? "WASD: g\xE5 \xB7 mus: se \xB7 Shift: l\xF8p \xB7 Esc: slipp musen \xB7 Tab: dukkehus" : LOCK.failed ? "Dra for \xE5 se \xB7 WASD: g\xE5 \xB7 Q/E eller \u2190/\u2192: snu" : "Klikk for \xE5 se deg rundt (eller dra) \xB7 WASD: g\xE5"
}

function roomArea(L, name) {
  let a = 0;
  for (let r of ROOMS[L]) r.name === name && (a += Math.max(0, Math.min(r.x1, 8) - Math.max(r.x0, 0)) * Math.max(0, Math.min(r.z1, 15.2) - Math.max(r.z0, 0)));
  return a
}
var ENTRY_PATH = [
    [-26.4, 23.1],
    [-24.5, 23.4],
    [-18.5, 26.4],
    [-12.3, 30.4],
    [-9, 31.9],
    [-6.8, 29.4],
    [-1, 28.3],
    [2.5, 25],
    [3.6, 21.6],
    [1.6, 19.4],
    [-.66, 17],
    [-.66, 15],
    [-.66, 8],
    [-.66, .2],
    [-.4, -.95],
    [4, -.95],
    [8.9, -.95],
    [9.2, .5],
    [9.2, 4.5],
    [9.2, 7.45],
    [8.8, 7.45],
    [7.4, 7.45]
  ],
  UP_FROM_HALL = [
    [2.4, 6.9],
    [1.5, 6.9],
    [.65, 6.85],
    [.45, 6.4],
    [.65, 5.95],
    [1.5, 5.9],
    [2.4, 5.9],
    [2.7, 5.9]
  ],
  DOWN_TO_FLOOR = [...UP_FROM_HALL].reverse(),
  TOUR_STOPS = [{
    L: 0,
    room: "Entr\xE9 / garderobe",
    title: "Entr\xE9",
    path: [...ENTRY_PATH, [6.6, 7.5]],
    look: [2.2, 1.2, 6.9],
    sell: "Entreen leder rett inn i trappen, med garderobevegg fra gulv til tak for jakker og sko."
  }, {
    L: 1,
    room: "Kj\xF8kken / spisestue",
    title: "Kj\xF8kken og spisestue",
    path: [
      [5.2, 7.4],
      [4.1, 7.25],
      [3.1, 6.95], ...UP_FROM_HALL, [3.3, 6.2],
      [4.35, 6]
    ],
    look: [5.3, 1, 1.6],
    sell: "\xC5pent kj\xF8kken med to meter lang \xF8y og spiseplass til seks."
  }, {
    L: 1,
    room: "Stue",
    title: "Stue",
    path: [
      [4.6, 7.6],
      [6, 8.4]
    ],
    look: [3.4, .8, 11.2],
    sell: "Skyved\xF8rer fra gulv til tak \xE5pner stuen mot verandaen."
  }, {
    L: 1,
    room: "Veranda",
    title: "Veranda",
    path: [
      [6, 9.3],
      [6, 10.5],
      [6, 11.3],
      [5, 11.6],
      [4, 11.65],
      [4, 12.6],
      [4.4, 13.1]
    ],
    look: [6.3, .45, 14.4],
    sell: "Veranda mot nord\xF8st p\xE5 garasjetaket: morgensol og plass til b\xE5de spisebord og loungesofa."
  }, {
    L: 1,
    room: "WC",
    title: "Gjeste-WC",
    path: [
      [4, 12.6],
      [4, 11.65],
      [5, 11.6],
      [6, 11.3],
      [6, 10.5],
      [6, 9.3],
      [6, 8.4],
      [4.6, 7.6],
      [4.35, 6],
      [3.65, 4.6],
      [2.6, 4.6]
    ],
    look: [1, .95, 4.2],
    sell: "Gjeste-WC i stueetasjen."
  }, {
    L: 1,
    room: "Soverom",
    title: "Soverom",
    path: [
      [3.65, 4.6],
      [3.6, 2.55],
      [2.55, 2.55]
    ],
    look: [1.5, .6, .9],
    sell: "Soverom i stueetasjen, fint som gjesterom eller hjemmekontor."
  }, {
    L: 2,
    room: "TV-stue",
    title: "TV-stue",
    path: [
      [3.6, 2.55],
      [3.65, 4.4],
      [4, 6.2],
      [4, 7.6],
      [3.4, 7],
      [3.1, 6.9], ...UP_FROM_HALL, [3.4, 6.6],
      [3.6, 8.1],
      [2.2, 8.55]
    ],
    look: [6, .6, 11],
    sell: "En ekstra stue med seks meter vindusvegg."
  }, {
    L: 2,
    room: "Gang",
    title: "Gang",
    path: [
      [3.2, 8.2],
      [4.1, 7.75]
    ],
    look: [4.1, 1.3, 3],
    sell: "Lys gang som binder sammen alle rommene i toppetasjen."
  }, {
    L: 2,
    room: "Bad",
    title: "Bad",
    path: [
      [4.35, 6.45],
      [5.65, 6.45]
    ],
    look: [6.8, .75, 8.3],
    sell: "Frittst\xE5ende badekar, dobbel servant og innl\xF8psdusj."
  }, {
    L: 2,
    room: "Hovedsoverom",
    title: "Hovedsoverom",
    path: [
      [4.35, 6.4],
      [4.3, 4.95],
      [5.55, 4.95]
    ],
    look: [7.2, .65, 4],
    sell: "Hovedsoverommet har direkte utgang til den private takterrassen."
  }, {
    L: 2,
    room: "Soverom",
    title: "Soverom",
    path: [
      [4.3, 4.9],
      [2.65, 4.85]
    ],
    look: [1, .7, 3.9],
    sell: "Et soverom til i toppetasjen, med innebygd garderobe."
  }, {
    L: 2,
    room: "Takterrasse",
    title: "Takterrasse",
    path: [
      [4.1, 4.8],
      [4.1, 3],
      [4.1, 1.9],
      [4.6, 1.4]
    ],
    look: [2, .5, -1.6],
    sell: "Privat takterrasse mot s\xF8rvest med ettermiddags- og kveldssol."
  }, {
    L: 0,
    room: "Hybel \u2013 stue / kj\xF8kken",
    title: "Hybel",
    unit: !0,
    path: [
      [4.1, 1.9],
      [4.1, 3],
      [4.1, 4.8],
      [4, 6],
      [3, 5.9], ...DOWN_TO_FLOOR, [2.85, 6.9],
      [2.85, 5.9], ...DOWN_TO_FLOOR, [3.1, 6.9],
      [4.5, 7.4],
      [7.4, 7.45],
      [9, 7.4],
      [9, 3.05],
      [7.6, 3.05],
      [6.4, 3.1],
      [5.6, 3.25]
    ],
    look: [3.2, 1, 5.2],
    sell: "Selvstendig hybel med egen inngang: leieinntekt fra f\xF8rste dag."
  }, {
    L: 0,
    room: "Hybel \u2013 bad",
    title: "Bad",
    unit: !0,
    path: [
      [4.2, 2.6],
      [2.55, 2.5],
      [2.55, 1.75],
      [2.1, 1.35]
    ],
    look: [.5, .9, .4],
    sell: "Innl\xF8psdusj og vegghengt sanit\xE6rutstyr gj\xF8r badet lett \xE5 holde rent."
  }, {
    L: 0,
    room: "Hybel \u2013 sov 1",
    title: "Soverom 1",
    unit: !0,
    path: [
      [2.55, 1.75],
      [2.6, 2.45],
      [3.45, 2.45],
      [3.45, 1.7],
      [3.7, 1.5]
    ],
    look: [4.7, .55, .6],
    sell: "Stille soverom i den skjermede s\xF8rvestenden av huset."
  }, {
    L: 0,
    room: "Hybel \u2013 sov 2",
    title: "Soverom 2",
    unit: !0,
    path: [
      [3.45, 1.7],
      [3.45, 2.45],
      [5.98, 2.45],
      [5.98, 1.8],
      [6.5, 1.55]
    ],
    look: [6.8, .55, .6],
    sell: "Soverom nummer to: lei ut til to, eller bruk det som hjemmekontor."
  }, {
    L: 0,
    room: "Garasje",
    title: "Garasje og innkj\xF8rsel",
    path: [
      [5.98, 1.8],
      [5.98, 2.45],
      [7, 3],
      [7.6, 3.05],
      [9, 3.05],
      [9.2, .5],
      [8.9, -.95],
      [-.4, -.95],
      [-.66, .2],
      [-.66, 15],
      [-.66, 17],
      [1.6, 19.4],
      [3.6, 22]
    ],
    look: [4.6, 2.2, 12],
    sell: "Garasje p\xE5 6,5 m med oppstillingsplass foran; innkj\xF8rselen svinger inn fra grusveien bak boden til Voielia 1."
  }],
  TOTAL_M2 = ROOMS.flat().filter(r => !r.outdoor).reduce((a, r) => a + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
var Music = (() => {
    let ctx = null,
      master, bus, echo, timer = null,
      nextChord = 0,
      chordIdx = 0,
      nextNote = 0,
      muted = !1,
      on = !1,
      LEVEL = .42,
      CHORDS = [
        [50, 57, 61, 64, 66],
        [47, 54, 57, 61, 62],
        [43, 50, 54, 57, 59],
        [45, 52, 57, 59, 64]
      ],
      hz = m => 440 * Math.pow(2, (m - 69) / 12);

    function impulse(sec, decay) {
      let len = Math.floor(ctx.sampleRate * sec),
        b = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        let d = b.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay)
      }
      return b
    }

    function init() {
      ctx = new(window.AudioContext || window.webkitAudioContext), master = ctx.createGain(), master.gain.value = 0, master.connect(ctx.destination);
      let comp = ctx.createDynamicsCompressor();
      comp.connect(master);
      let lp = ctx.createBiquadFilter();
      lp.type = "lowpass", lp.frequency.value = 1700, lp.Q.value = .4, bus = ctx.createGain(), bus.connect(lp);
      let dry = ctx.createGain();
      dry.gain.value = .6, lp.connect(dry), dry.connect(comp);
      let rev = ctx.createConvolver();
      rev.buffer = impulse(4.5, 2.6);
      let wet = ctx.createGain();
      wet.gain.value = .65, lp.connect(rev), rev.connect(wet), wet.connect(comp), echo = ctx.createDelay(2), echo.delayTime.value = .45;
      let fb = ctx.createGain();
      fb.gain.value = .35, echo.connect(fb), fb.connect(echo);
      let eo = ctx.createGain();
      eo.gain.value = .45, echo.connect(eo), eo.connect(bus)
    }

    function pad(t, notes, dur) {
      notes.forEach((m, i) => {
        for (let det of [-6, 6]) {
          let o2 = ctx.createOscillator();
          o2.type = i === 0 ? "sine" : "triangle", o2.frequency.value = hz(m), o2.detune.value = det;
          let g2 = ctx.createGain(),
            peak = i === 0 ? .05 : .022;
          g2.gain.setValueAtTime(0, t), g2.gain.linearRampToValueAtTime(peak, t + 2.8), g2.gain.setValueAtTime(peak, t + dur - .4), g2.gain.linearRampToValueAtTime(0, t + dur + 3), o2.connect(g2), g2.connect(bus), o2.start(t), o2.stop(t + dur + 3.1)
        }
      });
      let o = ctx.createOscillator();
      o.type = "sine", o.frequency.value = hz(notes[0] - 12);
      let g = ctx.createGain();
      g.gain.setValueAtTime(0, t), g.gain.linearRampToValueAtTime(.06, t + 1.8), g.gain.linearRampToValueAtTime(0, t + dur + 1.2), o.connect(g), g.connect(bus), o.start(t), o.stop(t + dur + 1.3)
    }

    function pluck(t, m) {
      let o = ctx.createOscillator();
      o.type = "sine", o.frequency.value = hz(m);
      let o2 = ctx.createOscillator();
      o2.type = "sine", o2.frequency.value = hz(m) * 3;
      let g = ctx.createGain();
      g.gain.setValueAtTime(0, t), g.gain.linearRampToValueAtTime(.035, t + .015), g.gain.exponentialRampToValueAtTime(6e-4, t + 2.4);
      let g2 = ctx.createGain();
      g2.gain.value = .12, o2.connect(g2), g2.connect(g), o.connect(g), g.connect(bus), g.connect(echo), o.start(t), o2.start(t), o.stop(t + 2.5), o2.stop(t + 2.5)
    }

    function tick() {
      let now2 = ctx.currentTime;
      for (; nextChord < now2 + .6;) pad(nextChord, CHORDS[chordIdx % 4], 8), chordIdx++, nextChord += 8;
      for (; nextNote < now2 + .6;) {
        let ch = CHORDS[(chordIdx + 3) % 4];
        if (Math.random() < .5) {
          let pool2 = [ch[2] + 12, ch[3] + 12, ch[4] + 12, ch[1] + 24];
          pluck(nextNote, pool2[Math.floor(Math.random() * pool2.length)])
        }
        nextNote += [.75, 1.5, 1.5, 2.25][Math.floor(Math.random() * 4)]
      }
    }
    return {
      start() {
        try {
          ctx || init()
        } catch {
          return
        }
        ctx.resume(), on || (on = !0, nextChord = nextNote = ctx.currentTime + .1, chordIdx = 0, clearInterval(timer), timer = setInterval(tick, 100), tick()), master.gain.cancelScheduledValues(ctx.currentTime), master.gain.setValueAtTime(master.gain.value, ctx.currentTime), master.gain.linearRampToValueAtTime(muted ? 0 : LEVEL, ctx.currentTime + 3)
      },
      stop() {
        !ctx || !on || (master.gain.cancelScheduledValues(ctx.currentTime), master.gain.setValueAtTime(master.gain.value, ctx.currentTime), master.gain.linearRampToValueAtTime(0, ctx.currentTime + 2), on = !1, setTimeout(() => {
          on || clearInterval(timer)
        }, 2200))
      },
      setMuted(v) {
        muted = v, !(!ctx || !on) && (master.gain.cancelScheduledValues(ctx.currentTime), master.gain.setValueAtTime(master.gain.value, ctx.currentTime), master.gain.linearRampToValueAtTime(v ? 0 : LEVEL, ctx.currentTime + .5))
      },
      get muted() {
        return muted
      }
    }
  })(),
  tour = {
    active: !1,
    i: -1,
    phase: "",
    t: 0,
    curve: null,
    len: 0,
    dist: 0,
    anim: !1,
    fin: null,
    lookYaw: 0,
    lookPitch: 0,
    speed: 1,
    hold: 4.6,
    hx: 0,
    hz: 0
  },
  cardEl = document.getElementById("tourcard"),
  endEl = document.getElementById("tourend"),
  tbar = document.getElementById("tourbar"),
  progEl = document.getElementById("tourprog"),
  lerpAngle = (a, b, t) => {
    let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    return a + d * t
  };

function showCard(eyebrow, title, area2, sell) {
  cardEl.querySelector(".eyebrow").textContent = eyebrow, cardEl.querySelector(".title").textContent = title, cardEl.querySelector(".area").textContent = area2, cardEl.querySelector(".sell").textContent = sell, cardEl.classList.add("show")
}
var hideCard = () => cardEl.classList.remove("show");

function aimAt(L, look2) {
  let ex = player.x,
    ey = player.feet + EYE,
    ez = player.z,
    dx = look2[0] - ex,
    dy = FL[L] + look2[1] - ey,
    dz = look2[2] - ez;
  tour.lookYaw = Math.atan2(-dx, -dz), tour.lookPitch = Math.atan2(dy, Math.hypot(dx, dz))
}

function beginLeg(i) {
  tour.i = i;
  let s = TOUR_STOPS[i],
    pts = [
      [player.x, player.z], ...s.path
    ].filter((p, k, a) => k === 0 || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > .05);
  tour.curve = new CatmullRomCurve3(pts.map(([x, z]) => new Vector3(x, 0, z)), !1, "centripetal"), tour.len = tour.curve.getLength(), tour.dist = 0, tour.phase = "walk", tour.t = 0;
  let end = s.path[s.path.length - 1],
    dx = s.look[0] - end[0],
    dz = s.look[2] - end[1];
  tour.endYaw = Math.atan2(-dx, -dz), tour.endPitch = Math.atan2(FL[s.L] + s.look[1] - (FL[s.L] + EYE), Math.hypot(dx, dz)), hideCard(), progEl.style.width = `${i/TOUR_STOPS.length*100}%`
}
var tmpT = new Vector3,
  tmpP = new Vector3;

function tourUpdate(dt) {
  if (tour.active) {
    if (tour.t += dt, tour.phase === "intro") player.yaw = lerpAngle(player.yaw, -1.07 + Math.sin(tour.t * .35) * .06, Math.min(1, dt * 2)), player.pitch += (.07 - player.pitch) * Math.min(1, dt * 2), tour.t > 5.5 && beginLeg(0);
    else if (tour.phase === "walk") {
      let vEase = Math.max(.3, Math.min(1, .3 + Math.sin(Math.min(1, tour.dist / .9) * Math.PI / 2)) * Math.min(1, .25 + Math.sin(Math.min(1, (tour.len - tour.dist) / 1.2) * Math.PI / 2)));
      tour.dist += tour.speed * vEase * dt;
      let u = Math.min(1, tour.dist / tour.len);
      tour.curve.getPointAt(u, tmpP), tour.curve.getTangentAt(Math.min((tour.dist + .9) / tour.len, .999), tmpT), player.x = tmpP.x, player.z = tmpP.z;
      let g = groundAt(player.x, player.z, player.feet + .45);
      player.feet += (g - player.feet) * Math.min(1, dt * 9);
      let w = smooth(tour.len - 1.4, tour.len, tour.dist),
        travel = Math.atan2(-tmpT.x, -tmpT.z),
        climbing = Math.abs(g - player.feet) > .02 ? -.12 : -.05;
      if (player.yaw = lerpAngle(player.yaw, lerpAngle(travel, tour.endYaw, w), Math.min(1, dt * 2.6)), player.pitch += (climbing * (1 - w) + tour.endPitch * w - player.pitch) * Math.min(1, dt * 2.5), u >= 1) {
        tour.phase = "hold", tour.t = 0, tour.hx = player.x, tour.hz = player.z;
        let s = TOUR_STOPS[tour.i],
          m2 = roomArea(s.L, s.room);
        showCard(`${s.unit?"Hybel \xB7 ":""}${LN[s.L]} \xB7 ${tour.i+1} / ${TOUR_STOPS.length}`, s.title, `${nf(m2)} m\xB2`, s.sell)
      }
    } else if (tour.phase === "hold") {
      let s = TOUR_STOPS[tour.i];
      {
        let dx = s.look[0] - tour.hx,
          dz = s.look[2] - tour.hz,
          d = Math.hypot(dx, dz) || 1,
          push = Math.min(.3, d * .12) * ease(Math.min(1, tour.t / tour.hold)),
          nx = tour.hx + dx / d * push,
          nz = tour.hz + dz / d * push;
        blocked(nx, nz, player.feet) || (player.x = nx, player.z = nz)
      }
      aimAt(s.L, s.look), player.yaw = lerpAngle(player.yaw, tour.lookYaw + Math.sin(tour.t * .55) * .09, Math.min(1, dt * 2.2)), player.pitch += (tour.lookPitch - player.pitch) * Math.min(1, dt * 2.2), player.feet += (groundAt(player.x, player.z, player.feet + .45) - player.feet) * Math.min(1, dt * 9), tour.t > tour.hold && (tour.i < TOUR_STOPS.length - 1 ? beginLeg(tour.i + 1) : startFinale())
    } else if (tour.phase === "finale") {
      let f = tour.fin,
        k = Math.min(1, tour.t / f.dur),
        e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2,
        lift = Math.sin(Math.PI * Math.min(1, k * 1.1)) * 3;
      camera.position.lerpVectors(f.p0, f.p1, e), camera.position.y += lift * (1 - e), tmpP.lerpVectors(f.q0, f.q1, e), camera.lookAt(tmpP), k >= 1 && (tour.phase = "end", tour.anim = !1, orbit.target.copy(f.q1), orbit.enabled = !0, orbit.autoRotate = !0, orbit.autoRotateSpeed = .6, orbit.update(), endEl.classList.add("show"))
    }
  }
}

function startFinale() {
  hideCard(), progEl.style.width = "100%", tour.phase = "finale", tour.t = 0, tour.anim = !0;
  let fwd2 = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  tour.fin = {
    dur: 8,
    p0: camera.position.clone(),
    q0: camera.position.clone().addScaledVector(fwd2, 3),
    p1: new Vector3(15.5, 17, 21.5),
    q1: new Vector3(3.2, 3.6, 8.5)
  }, mode = "doll", orbit.enabled = !1, levelGroups.forEach(g => g.visible = !0), dhLevel = 2, CLIP.target = CUT(2), labels.flat().forEach(s => s.visible = !1), marker.visible = !1, markShadows(), document.getElementById("endsum").textContent = `3 etasjer \xB7 5 soverom (2 i hybelen) \xB7 2 bad + gjeste-WC \xB7 ${Math.round(TOTAL_M2)} m\xB2 inkl. garasje`
}

function setTourUI(on) {
  for (let id of ["bar", "hud", "cross"]) document.getElementById(id).style.display = on ? "none" : "";
  tbar.style.display = on ? "flex" : "none", document.getElementById("tourprogwrap").style.display = on ? "block" : "none", on || (hideCard(), endEl.classList.remove("show"))
}

function startTour() {
  welcome ? beginTour() : fadeThrough(beginTour)
}

function beginTour() {
  mode !== "walk" && (FLY.active = !1, mode = "walk", orbit.enabled = !1, orbit.autoRotate = !1, CLIP.target = CLIP.cur = 100, labels.flat().forEach(s => s.visible = !1), marker.visible = !1, dhBtn.querySelector(".lbl").textContent = "Dukkehus", dhBtn.querySelector(".ic").textContent = "\u2302", dhBtn.classList.remove("on"), orbit.maxPolarAngle = Math.PI * .47), VIEW = "fp", markViews(), document.exitPointerLock?.(), leaveWelcome(), endEl.classList.remove("show"), contactEl.classList.remove("show"), document.body.classList.remove("sheet"), orbit.autoRotate = !1, teleport(-27.6, 22.8, 0, -1.85), player.feet = groundAt(-27.6, 22.8, 5), player.pitch = .02, VEL.x = VEL.z = 0, tour.active = !0, tour.phase = "intro", tour.t = 0, tour.i = -1, tour.anim = !1, setTourUI(!0), progEl.style.width = "0%", showCard(`Velkommen \xB7 ${TOUR_STOPS.length} rom`, C.projectName, `${Math.round(TOTAL_M2)} m\xB2 inkl. garasje`, "Tre etasjer med egen hybel, to terrasser og plass til hele familien."), Music.start()
}

function endTour(walk = !0) {
  tour.active = !1, tour.anim = !1, orbit.autoRotate = !1, setTourUI(!1), Music.stop(), mode === "doll" ? toggleDollhouse() : walk && lockPointer()
}
document.getElementById("tourbtn").addEventListener("click", e => {
  e.stopPropagation(), startTour()
});
document.getElementById("tourbtn2").addEventListener("click", e => {
  e.stopPropagation(), startTour()
});
document.getElementById("tourstop").addEventListener("click", e => {
  e.stopPropagation(), endTour()
});
document.getElementById("tourwalk").addEventListener("click", e => {
  e.stopPropagation(), endTour()
});
document.getElementById("tourreplay").addEventListener("click", e => {
  e.stopPropagation(), endTour(!1), startTour()
});
var muteBtn = document.getElementById("mute");
muteBtn.addEventListener("click", e => {
  e.stopPropagation(), Music.setMuted(!Music.muted), muteBtn.textContent = Music.muted ? "\u{1F507} Lyd av" : "\u{1F50A} Lyd p\xE5"
});
addEventListener("keydown", e => {
  e.code === "Escape" && tour.active && endTour(!1)
});
var clock = new Clock,
  fwd = new Vector3,
  right = new Vector3,
  hudT = 0;
var clipPlane = new Plane(new Vector3(0, -1, 0), 100),
  CLIP = {
    cur: 100,
    target: 100
  };
{
  // WebGPURenderer ignores material.clippingPlanes / renderer.localClippingEnabled: clipping is
  // done per subtree with a ClippingGroup. The floors and roof move under one, so the dollhouse /
  // section cut-away works again; the plane object is shared, so stepClip() still just moves it.
  let CG = new ClippingGroup;
  CG.clippingPlanes = [clipPlane], CG.clipShadows = !0, CG.name = "dollhouseClip", HM.add(CG);
  for (let g of [...levelGroups, roofGroup]) CG.add(g)
}
var ease = k => k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2,
  FLY = {
    active: !1
  },
  _q2 = new Vector3;

function flyTo(p1, q1, dur, onDone, q0 = null) {
  let fwd2 = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  Object.assign(FLY, {
    active: !0,
    t: 0,
    dur,
    p0: camera.position.clone(),
    q0: q0 || camera.position.clone().addScaledVector(fwd2, 3),
    p1: p1.clone(),
    q1: q1.clone(),
    onDone
  })
}
var eyePose = () => {
    let p = new Vector3(W2P(player.x), player.feet + EYE, player.z),
      f = new Vector3(-Math.sin(player.yaw) * Math.cos(player.pitch), Math.sin(player.pitch), -Math.cos(player.yaw) * Math.cos(player.pitch));
    return [p, p.clone().addScaledVector(f, 3)]
  },
  fadeEl = document.getElementById("fade");

function fadeThrough(fn) {
  fadeEl.classList.add("on"), setTimeout(() => {
    fn(), setTimeout(() => fadeEl.classList.remove("on"), 120)
  }, 380)
}

function stepClip(dt) {
  CLIP.cur += (CLIP.target - CLIP.cur) * Math.min(1, dt * 3.2), Math.abs(CLIP.target - CLIP.cur) < .01 && (CLIP.cur = CLIP.target);
  let prev = clipPlane.constant;
  clipPlane.constant = Math.min(CLIP.cur, 100), Math.abs(prev - clipPlane.constant) > 1e-4 && markShadows(), capGroups.forEach((g, i) => g.visible = mode === "doll" && i === dhLevel && Math.abs(CLIP.cur - CUT(i)) < .06)
}

function step(dt) {
  if (stepClip(FLY.raw || dt), FLY.active) {
    FLY.t += FLY.raw || dt;
    let k = Math.min(1, FLY.t / FLY.dur),
      e = ease(k);
    if (camera.position.lerpVectors(FLY.p0, FLY.p1, e), _q2.lerpVectors(FLY.q0, FLY.q1, e), camera.lookAt(_q2), k >= 1) {
      FLY.active = !1;
      let cb = FLY.onDone;
      FLY.onDone = null, cb && cb()
    }
    return
  }
  if (welcome) {
    welcomeAng += dt * .045, camera.position.set(4 + Math.cos(welcomeAng) * 34, 15, 8 + Math.sin(welcomeAng) * 34), camera.lookAt(4, 3.2, 8);
    return
  }
  if (mode === "walk" && tour.active) camera.position.set(W2P(player.x), player.feet + EYE, player.z), camera.rotation.set(player.pitch, player.yaw, 0);
  else if (mode === "walk") {
    (keys.ArrowLeft || keys.KeyQ) && (LOOK.yaw += 1.9 * dt), (keys.ArrowRight || keys.KeyE) && (LOOK.yaw -= 1.9 * dt);
    let kl = 1 - Math.exp(-dt * 45);
    player.yaw += LOOK.yaw * kl, player.pitch += LOOK.pitch * kl, LOOK.yaw *= 1 - kl, LOOK.pitch *= 1 - kl, player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
    let vmax = keys.ShiftLeft || keys.ShiftRight ? 2.4 : 1.35,
      mx = 0,
      mz = 0;
    (keys.KeyW || keys.ArrowUp) && (mz += 1), (keys.KeyS || keys.ArrowDown) && (mz -= 1), keys.KeyD && (mx += 1), keys.KeyA && (mx -= 1), mx += joy.x, mz -= joy.y;
    let len = Math.hypot(mx, mz);
    len > 1 && (mx /= len, mz /= len);
    let s = Math.sin(player.yaw),
      c = Math.cos(player.yaw),
      ka = 1 - Math.exp(-dt * (len > .05 ? 6 : 9));
    VEL.x += ((-s * mz + c * mx) * vmax - VEL.x) * ka, VEL.z += ((-c * mz - s * mx) * vmax - VEL.z) * ka;
    let dx = VEL.x * dt,
      dz = VEL.z * dt,
      spd = Math.hypot(VEL.x, VEL.z);
    if (spd > .01) {
      let n = Math.ceil(Math.hypot(dx, dz) / .06);
      for (let i = 0; i < n; i++) tryMove(player.x + dx / n, player.z) || (VEL.x *= .5), tryMove(player.x, player.z + dz / n) || (VEL.z *= .5)
    }
    VEL.bob += spd * dt * 5.2;
    let gy = groundAt(player.x, player.z, player.feet + .42);
    gy >= player.feet - .02 ? (player.feet += (gy - player.feet) * Math.min(1, dt * 14), player.vy = 0) : gy > player.feet - .25 ? (player.feet += (gy - player.feet) * Math.min(1, dt * 12), player.vy = 0) : (player.vy -= 9.8 * dt, player.feet = Math.max(gy, player.feet + player.vy * dt));
    let bob = Math.sin(VEL.bob) * .011 * Math.min(1, Math.hypot(VEL.x, VEL.z) / 1.35);
    camera.position.set(W2P(player.x), player.feet + EYE + bob, player.z), camera.rotation.set(player.pitch, player.yaw, 0)
  } else {
    if (tour.anim || orbit.update(), tour.active) {
      marker.visible = !1;
      return
    }
    marker.position.set(W2P(player.x), player.feet + 2.2 + Math.sin(performance.now() / 300) * .1, player.z), marker.visible = currentLevel() <= dhLevel
  }
}

function loop() {
  let rawDt = clock.getDelta();
  FLY.raw = Math.min(rawDt, .25);
  let dt = Math.min(rawDt, .1);
  tourUpdate(dt), step(dt), hudT -= dt, hudT <= 0 && (updateHud(), hudT = .2), updateLighting(dt), renderFrame(), adaptPerf(dt)
}
var fitFov = () => {
  camera.fov = innerWidth < innerHeight ? 80 : 63
};
fitFov();
addEventListener("resize", () => {
  fitFov(), camera.aspect = innerWidth / innerHeight, camera.updateProjectionMatrix(), renderer.setSize(innerWidth, innerHeight)
});
applyTime(T.cur);
rebuildSkyEnv();
{
  // ---- v3 look setup, behind the loading card
  // 1. PBR range audit (dielectric albedo 0.025..0.85, no half-metals) before anything is baked
  let rep = auditMaterials([...levelGroups, roofGroup, siteGroup, siteW]);
  window.__pbrAudit = rep, console.log(`PBR audit: ${rep.length} materials brought into physical range`);
  // 2. sky fill: measure, set ground/band from k, rebuild once more, measure again
  await ENVCAL.measure(skyEnvRT.texture), skyCalib(), rebuildSkyEnv(), await ENVCAL.measure(skyEnvRT.texture), skyCalib();
  // 3. probe-grid GI over the house (WebGPU): baked from a merged, simplified GI proxy of the house
  //    (1 draw per cube face instead of ~490). 1.25 m cells desktop, 2 m phones; direct pass now,
  //    bounce pass progressively over the next frames.
  if (USE_GI) {
    let box = new Box3;
    [...levelGroups, roofGroup].forEach(g => box.expandByObject(g)), box.min.add(new Vector3(-1.2, -.6, -1.2)), box.max.add(new Vector3(1.2, .6, 1.2));
    let texMean = await fetch("assets/texmean.json").then(r => r.json()).catch(() => ({})),
      center = box.getCenter(new Vector3),
      t0 = performance.now(),
      PX = await buildGIProxy([...levelGroups, roofGroup, siteGroup], {
        groundAt: (x, z) => groundAt(x, z, 50),
        center,
        texMean,
        targetTris: MOBILE ? 30000 : 60000
      });
    console.log(`GI proxy: ${PX.tris.before} -> ${PX.tris.after} triangles in ${Math.round(performance.now() - t0)} ms`);
    let _d = new Vector3;
    GI = new ProbeGI(renderer, scene, PX.scene, box, {
      spacing: +new URLSearchParams(location.search).get("gis") || (MOBILE ? 2 : 1.25),
      passes: MOBILE ? 2 : 3, // direct + 1 bounce (phone) / 2 bounces (desktop)
      perFrame: MOBILE ? 16 : 64,
      sync: () => {
        // one sun: the proxy's light copies the live sun (or moon) direction, colour and intensity
        _d.copy(sun.position).sub(sun.target.position).normalize(), PX.sun.position.copy(center).addScaledVector(_d, 60), PX.sun.target.position.copy(center), PX.sun.target.updateMatrixWorld(), PX.sun.color.copy(sun.color), PX.sun.intensity = DEBUG_VIEW === "gi" ? 0 : sun.intensity;
        let S = PX.scene;
        S.environment = scene.environment, S.environmentIntensity = scene.environmentIntensity, PX.setSky(scene.environment, scene.environmentIntensity)
      }
    });
    GI.intensity = TUNE.gi;
    let t1 = performance.now();
    GI.bakeDirect(), console.log(`probe GI: ${GI.total} probes, direct pass in ${Math.round(performance.now() - t1)} ms`)
  }
  // 4. debug captures
  if (DEBUG_VIEW === "clay" || DEBUG_VIEW === "gi") {
    let clay = new MeshStandardNodeMaterial({
      roughness: .9,
      metalness: 0
    });
    clay.color.setRGB(.18, .18, .18), scene.overrideMaterial = clay
  }
  // 5. tuning panel (?tune=1 or press L)
  let _applyStyle = applyStyle;
  applyStyle = function(k) {
    _applyStyle(k), auditMaterials([...levelGroups, roofGroup, siteGroup]), GI && GI.request()
  };
  tuningPanel(k => {
    (k === "aoIntensity" || k === "all") && (POST.uniforms.ao.value = TUNE.aoIntensity), (k === "gi" || k === "all") && GI && (GI.intensity = TUNE.gi), (k === "skyFill" || k === "all") && skyCalib(), (k === "sunAzimuth" || k === "sunElevation" || k === "all") && (applyTime(T.cur), T.envDirty = !0, GI && GI.request())
  });
}
POST.warmup(); // compile all post-processing variants while the loading card is still up
{
  let f = document.getElementById("w-facts");
  for (let t of ["3 etasjer", "5 soverom", "2 bad + WC", `${Math.round(TOTAL_M2)} m\xB2`, "Hybel", "2 terrasser", "Garasje"]) {
    let sp = document.createElement("span");
    sp.textContent = t, f.append(sp)
  }
}
startEl.classList.add("ready");
document.getElementById("w-start").disabled = !1;
document.getElementById("tourbtn2").disabled = !1;
window.__hus = {
  TUNE,
  GI,
  SHADOWS,
  EXPOSURE,
  ENVCAL,
  SKYCAL,
  skyCalib,
  clipPlane,
  PX: () => GI && GI.bakeScene,
  LPG,
  beginTour,
  CLIP,
  FLY,
  leaveWelcome,
  get welcome() {
    return welcome
  },
  tour,
  TOUR_STOPS,
  tourUpdate,
  startTour,
  endTour,
  blocked,
  groundAt,
  SLOT,
  MAT,
  THREE,
  POST,
  VEG,
  rebuildSkyEnv,
  sun,
  levelGroups,
  roofGroup,
  siteGroup,
  siteW,
  hemi,
  amb,
  FLOOR_MATS,
  composer,
  bloom,
  T,
  applyTime,
  renderer,
  lightAnchors,
  pool,
  applyStyle,
  VARIANTS,
  player,
  teleport,
  toggleDollhouse,
  showLevel,
  camera,
  scene,
  colliders,
  walkables,
  step,
  setKey: (k, v) => keys[k] = v
};
renderer.setAnimationLoop(loop);