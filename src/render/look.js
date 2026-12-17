// v3 look rig: physically calibrated daylight, probe-grid GI for the house, cascaded sun shadows,
// PBR range audit, metered exposure, and the perceptual tuning parameters.
//
// Every system here is driven by measurable targets rather than hand-picked intensities:
//  * sky fill  = sun irradiance x clear-sky diffuse/direct ratio (Kasten-Young air mass, Meinel DNI,
//                Haurwitz GHI), with the environment's up-facing irradiance MEASURED after each
//                rebuild and scaled to that target;
//  * ground    = ground albedo x ground irradiance / pi (no photo floor from the HDRI);
//  * GI        = LightProbeGrid (L2 SH) baked over the house, replacing env diffuse inside it;
//  * shadows   = CSMShadowNode cascades, zero depth bias, normal bias = 1.2 texels per cascade;
//  * exposure  = AgX, anchored for a sun-lit 18 % wall, then adapted to a metered log-average.

import {
	Scene, Mesh, PlaneGeometry, MeshStandardNodeMaterial, NodeMaterial, OrthographicCamera, PerspectiveCamera,
	RenderTarget, HalfFloatType, Vector3, Color, QuadMesh, LightsNode, Box3, BufferGeometry, BufferAttribute,
	DirectionalLight, Matrix3, MeshBasicNodeMaterial, SphereGeometry, BackSide
} from 'three/webgpu';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { float, vec2, vec4, uniform, smoothstep, min as tslMin, max as tslMax, luminance, log2, mix, clamp, positionWorld, Fn, screenUV, pmremTexture, cameraPosition, normalize } from 'three/tsl';
import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';
import { LightProbeGridNode } from 'three/addons/tsl/lighting/LightProbeGridNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';

// ------------------------------------------------------------------------------------------------
// Perceptual parameters (URL ?ev=0.5&ao=1.2&sky=1&gi=1&sunaz=0, saved in localStorage by the panel)
// ------------------------------------------------------------------------------------------------

const KEY = 'voielia.look.v3';
const DEFAULTS = { exposureEV: 0, aoIntensity: 1, skyFill: 1, gi: 1, sunAzimuth: 0, sunElevation: 0 };
export const LOOK = { ...DEFAULTS };
const Q = new URLSearchParams( location.search );
try { Object.assign( LOOK, JSON.parse( localStorage.getItem( KEY ) || '{}' ) ); } catch ( e ) { /* private mode */ }
const num = ( k, f ) => Q.has( k ) && ( LOOK[ f ] = + Q.get( k ) );
num( 'ev', 'exposureEV' ); num( 'ao', 'aoIntensity' ); num( 'sky', 'skyFill' ); num( 'gi', 'gi' ); num( 'sunaz', 'sunAzimuth' ); num( 'sunel', 'sunElevation' );
export const VIEW = Q.get( 'view' ) || ''; // clay | gi | ao | nopost  (debug captures)
export const saveLook = () => { try { localStorage.setItem( KEY, JSON.stringify( LOOK ) ); } catch ( e ) { /* ignore */ } };

/** Apply the sun-angle parameters to the clock-driven sun direction (one shared vector). */
export function tuneSunDir( dir ) {

	if ( LOOK.sunAzimuth ) dir.applyAxisAngle( _up, LOOK.sunAzimuth * Math.PI / 180 );
	if ( LOOK.sunElevation ) {

		const h = Math.hypot( dir.x, dir.z ), el = Math.atan2( dir.y, h ) + LOOK.sunElevation * Math.PI / 180;
		const c = Math.cos( Math.max( - 0.2, Math.min( 1.5, el ) ) ) / ( h || 1 );
		dir.set( dir.x * c, Math.sin( Math.max( - 0.2, Math.min( 1.5, el ) ) ), dir.z * c ).normalize();

	}
	return dir;

}

const _up = new Vector3( 0, 1, 0 );

// ------------------------------------------------------------------------------------------------
// Clear-sky ratios (same model as the lighting skill's sun-sky.mjs)
// ------------------------------------------------------------------------------------------------

export function clearSky( elDeg ) {

	const el = Math.max( 2, Math.min( 90, elDeg ) );
	const zen = 90 - el, cz = Math.cos( zen * Math.PI / 180 );
	const am = 1 / ( cz + 0.50572 * Math.pow( 96.07995 - zen, - 1.6364 ) );
	const dni = 1361 * Math.pow( 0.7, Math.pow( am, 0.678 ) );
	const ghi = 1098 * cz * Math.exp( - 0.057 / cz );
	const dhi = Math.max( ghi - dni * cz, 1 );
	return { dni, dhi, ghi, ratio: dhi / dni };

}

/** Up-facing sky irradiance target, in DirectionalLight intensity units. */
export function skyTarget( elDeg, sunIntensity, sunRef = 4.4 ) {

	if ( elDeg >= 3 ) return Math.max( sunIntensity, 0.15 * sunRef ) * clearSky( elDeg ).ratio;
	// twilight: illuminance falls ~10x per 4.5 deg below +3 deg, floored at moonlight
	const e3 = 0.85 * sunRef * clearSky( 3 ).ratio;
	return Math.max( 0.004, e3 * Math.pow( 10, ( elDeg - 3 ) / 4.5 ) );

}

// ------------------------------------------------------------------------------------------------
// Environment calibration: measure the PMREM's up-facing irradiance per unit intensity
// ------------------------------------------------------------------------------------------------

export class EnvCalibrator {

	constructor( renderer ) {

		this.renderer = renderer;
		this.scene = new Scene();
		const m = new MeshStandardNodeMaterial( { roughness: 1, metalness: 0 } );
		m.color.setRGB( 1, 1, 1 );
		const card = new Mesh( new PlaneGeometry( 1, 1 ).rotateX( - Math.PI / 2 ), m );
		this.scene.add( card );
		this.cam = new OrthographicCamera( - 0.4, 0.4, 0.4, - 0.4, 0.1, 5 );
		this.cam.position.set( 0, 2, 0 );
		this.cam.lookAt( 0, 0, 0 );
		this.rt = new RenderTarget( 4, 4, { type: HalfFloatType, depthBuffer: false } );
		this.busy = false;
		this.perUnit = null; // pi * L of a white card at environmentIntensity 1

	}

	async measure( envTexture ) {

		if ( this.busy ) return this.perUnit;
		this.busy = true;
		const r = this.renderer, keep = r.getRenderTarget();
		try {

			this.scene.environment = envTexture;
			this.scene.environmentIntensity = 1;
			r.setRenderTarget( this.rt );
			r.render( this.scene, this.cam );
			r.setRenderTarget( keep );
			const px = await r.readRenderTargetPixelsAsync( this.rt, 0, 0, 4, 4 );
			let s = 0, n = 0;
			for ( let i = 0; i < px.length; i += 4 ) { s += 0.2126 * h2f( px, i ) + 0.7152 * h2f( px, i + 1 ) + 0.0722 * h2f( px, i + 2 ); n ++; }
			const v = Math.PI * s / n;
			if ( v > 1e-6 && isFinite( v ) ) this.perUnit = v;

		} catch ( e ) { console.warn( 'env calibration failed', e ); }
		this.busy = false;
		return this.perUnit;

	}

}

function h2f( a, i ) {

	const v = a[ i ];
	if ( ! ( a instanceof Uint16Array ) ) return v;
	const s = ( v & 0x8000 ) ? - 1 : 1, e = ( v >> 10 ) & 0x1f, f = v & 0x3ff;
	return e === 0 ? s * 6.103515625e-5 * ( f / 1024 ) : e === 31 ? 0 : s * Math.pow( 2, e - 15 ) * ( 1 + f / 1024 );

}

// ------------------------------------------------------------------------------------------------
// Probe-grid GI: inside the grid the probes REPLACE environment diffuse (no double-counted, unoccluded
// sky in rooms) and scale environment specular by the probe's sky visibility. Soft 0.75-cell edge.
// ------------------------------------------------------------------------------------------------

let _patched = false;

function patchProbeNodes() {

	if ( _patched ) return;
	_patched = true;

	const setup = LightProbeGridNode.prototype.setup;
	LightProbeGridNode.prototype.setup = function ( builder ) {

		setup.call( this, builder );
		const min = this._min, max = this._max;
		const fade = max.sub( min ).div( this._resolution ).mul( 0.75 );
		const p = positionWorld;
		const w3 = smoothstep( min, min.add( fade ), p ).mul( float( 1 ).sub( smoothstep( max.sub( fade ), max, p ) ) );
		const w = w3.x.mul( w3.y ).mul( w3.z );
		builder.context.lightProbeWeight ||= float( 0 ).toVar( 'lightProbeWeight' );
		builder.context.lightProbeWeight.assign( tslMax( builder.context.lightProbeWeight, w ) );
		builder.context.lightProbeIrradiance.mulAssign( w );

	};

	const setupLights = LightsNode.prototype.setupLights;
	LightsNode.prototype.setupLights = function ( builder, lightNodes ) {

		setupLights.call( this, builder, lightNodes );
		const ctx = builder.context;
		if ( ctx.lightProbeIrradiance !== undefined && ctx.lightProbeWeight !== undefined && ctx.iblIrradiance ) {

			const w = ctx.lightProbeWeight;
			// sky visibility estimate = occluded (probe) / unoccluded (env) irradiance
			const vis = clamp( luminance( ctx.lightProbeIrradiance ).div( tslMax( luminance( ctx.iblIrradiance ).mul( w ), 1e-4 ) ), 0, 1 );
			if ( ctx.radiance ) ctx.radiance.mulAssign( mix( float( 1 ), vis, w ) );
			ctx.iblIrradiance.mulAssign( float( 1 ).sub( w ) );

		}

	};

}

/**
 * GI proxy for baking: the real house is ~490 meshes / ~500k triangles, and every probe batch renders
 * 48 cube faces, so baking the real scene would cost millions of draws. The proxy is ONE merged,
 * vertex-coloured mesh (each surface's albedo; textures reduced to their mean colour), simplified to
 * ~60k triangles, plus a terrain patch, a copy of the sun with a tight shadow map, and the calibrated
 * sky as background. Glass is left out, so daylight enters through the real window openings.
 */
export async function buildGIProxy( roots, { groundAt, center, texMean = {}, targetTris = 60000, isGlass = () => false } = {} ) {

	await MeshoptSimplifier.ready;
	const pos = [], nor = [], col = [];
	const p = new Vector3(), n = new Vector3(), nm = new Matrix3(), c = new Color();
	const vis = ( o ) => { for ( let q = o; q; q = q.parent ) if ( ! q.visible ) return false; return true; };
	const albedo = ( m ) => {

		c.copy( m.color || c.setRGB( 0.5, 0.5, 0.5 ) );
		const src = m.map && m.map.userData && m.map.userData.src;
		const mean = src && texMean[ src ];
		if ( mean ) c.multiply( new Color().setRGB( mean[ 0 ], mean[ 1 ], mean[ 2 ] ) );
		else if ( m.map ) c.multiplyScalar( 0.45 ); // unknown texture: typical interior texture mean
		if ( m.metalness > 0.5 ) c.multiplyScalar( 0.35 ); // metals reflect specularly, little diffuse bounce
		const Y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
		if ( Y > 0.85 ) c.multiplyScalar( 0.85 / Y );
		return c;

	};
	for ( const r of roots ) r.updateMatrixWorld( true );
	for ( const r of roots ) r.traverse( ( o ) => {

		if ( ! o.isMesh || o.isInstancedMesh || ! vis( o ) || ! o.geometry.attributes.position ) return;
		const m = Array.isArray( o.material ) ? o.material[ 0 ] : o.material;
		if ( ! m || m.transparent || isGlass( m ) || m.isMeshBasicMaterial ) return;
		const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, I = g.index;
		g.boundingSphere || g.computeBoundingSphere();
		if ( g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() < 0.3 ) return; // cups, books, handles
		nm.getNormalMatrix( o.matrixWorld );
		const a = albedo( m ), cnt = I ? I.count : P.count;
		for ( let k = 0; k < cnt; k ++ ) {

			const v = I ? I.getX( k ) : k;
			p.fromBufferAttribute( P, v ).applyMatrix4( o.matrixWorld ); pos.push( p.x, p.y, p.z );
			if ( N ) n.fromBufferAttribute( N, v ).applyMatrix3( nm ).normalize(); else n.set( 0, 1, 0 );
			nor.push( n.x, n.y, n.z ); col.push( a.r, a.g, a.b );

		}

	} );
	let P = new Float32Array( pos ), N = new Float32Array( nor ), C = new Float32Array( col );
	const tris0 = P.length / 9;
	let idx = new Uint32Array( P.length / 3 ).map( ( _, i ) => i );
	if ( tris0 > targetTris ) [ idx ] = MeshoptSimplifier.simplifySloppy( idx, P, 3, null, targetTris * 3, 0.004 );
	const geo = new BufferGeometry();
	geo.setAttribute( 'position', new BufferAttribute( P, 3 ) );
	geo.setAttribute( 'normal', new BufferAttribute( N, 3 ) );
	geo.setAttribute( 'color', new BufferAttribute( C, 3 ) );
	geo.setIndex( new BufferAttribute( idx, 1 ) );
	const mat = new MeshStandardNodeMaterial( { vertexColors: true, roughness: 0.9, metalness: 0 } );
	const house = new Mesh( geo, mat );
	house.castShadow = house.receiveShadow = true;

	// terrain patch, 100 x 100 m around the house, 2.5 m cells, albedo ~0.11
	const S = 40, step = 2.5, gp = [], gi = [];
	for ( let j = 0; j <= S; j ++ ) for ( let i = 0; i <= S; i ++ ) {

		const x = center.x + ( i - S / 2 ) * step, z = center.z + ( j - S / 2 ) * step;
		gp.push( x, groundAt( x, z ), z );

	}
	for ( let j = 0; j < S; j ++ ) for ( let i = 0; i < S; i ++ ) { const a = j * ( S + 1 ) + i; gi.push( a, a + S + 1, a + 1, a + 1, a + S + 1, a + S + 2 ); }
	const gg = new BufferGeometry();
	gg.setAttribute( 'position', new BufferAttribute( new Float32Array( gp ), 3 ) );
	gg.setIndex( gi ); gg.computeVertexNormals();
	const gm = new MeshStandardNodeMaterial( { roughness: 1, metalness: 0 } );
	gm.color.setRGB( 0.10, 0.115, 0.085 );
	const ground = new Mesh( gg, gm ); ground.receiveShadow = true; ground.castShadow = true;

	const scene = new Scene();
	const sun = new DirectionalLight();
	sun.castShadow = true;
	sun.shadow.mapSize.set( 1024, 1024 );
	Object.assign( sun.shadow.camera, { left: - 16, right: 16, top: 16, bottom: - 16, near: 1, far: 120 } );
	sun.shadow.bias = 0; sun.shadow.normalBias = 0.05; sun.shadow.autoUpdate = false;
	sun.target.position.copy( center );
	scene.add( house, ground, sun, sun.target );

	// sky shell: the probe capture's multi-view pass does not draw scene.background, so the sky the
	// probes must see through the windows is real geometry showing the calibrated environment
	const skyK = uniform( 1 );
	let shell = null;
	const setSky = ( envTexture, k ) => {

		skyK.value = k;
		if ( shell || ! envTexture ) return;
		const sm = new MeshBasicNodeMaterial( { side: BackSide, depthWrite: false, fog: false } );
		sm.colorNode = pmremTexture( envTexture, normalize( positionWorld.sub( cameraPosition ) ), float( 0 ) ).mul( skyK );
		shell = new Mesh( new SphereGeometry( 100, 32, 16 ), sm );
		shell.position.copy( center ); shell.renderOrder = - 1; shell.frustumCulled = false;
		scene.add( shell );

	};
	return { scene, sun, house, ground, setSky, tris: { before: tris0, after: idx.length / 3 } };

}

export class ProbeGI {

	/**
	 * @param {Box3} box   world-space volume to cover (house + margin)
	 * @param {Scene} bakeScene  proxy scene (buildGIProxy); sync() copies sun/sky into it before a bake
	 */
	constructor( renderer, scene, bakeScene, box, { spacing = 1.25, cubemapSize = 8, passes = 2, perFrame = 64, sync = () => {} } = {} ) {

		patchProbeNodes();
		const size = box.getSize( new Vector3() ), c = box.getCenter( new Vector3() );
		const n = size.clone().divideScalar( spacing ).ceil().max( new Vector3( 2, 2, 2 ) );
		this.grid = new LightProbeGrid( size.x, size.y, size.z, n.x, n.y, n.z );
		this.grid.position.copy( c );
		scene.add( this.grid );
		Object.assign( this, { renderer, bakeScene, cubemapSize, passes, perFrame, sync } );
		this.total = n.x * n.y * n.z;
		this.job = null; // { pass, start }
		this.dirty = false;
		this.dirtyAt = 0;
		this.ok = true;
		this.baked = 0;
		this.ms = 0;

	}

	request() { this.dirty = true; this.dirtyAt = performance.now(); }

	set intensity( v ) { this.grid.intensity = v; }

	_run( start, count, pass ) {

		const t = performance.now();
		this.sync();
		// the grid lives in the main scene; the bake reads its own volume/resolution, not its parent
		try {

			this.grid.bake( this.renderer, this.bakeScene, { cubemapSize: this.cubemapSize, near: 0.05, far: 120, start, count, pass } );

		} catch ( e ) {

			console.warn( 'probe bake failed, GI disabled', e );
			this.ok = false;
			this.grid.intensity = 0;

		}
		this.ms += performance.now() - t;

	}

	/** Direct pass now (behind the loading card); bounce pass(es) continue progressively. */
	bakeDirect() {

		this._run( 0, this.total, 0 );
		this.job = this.passes > 1 ? { pass: 1, start: 0 } : null;

	}

	/** Progressive re-bake, a few probes per frame, once the request has been idle for idleMs. */
	step( idleMs = 450 ) {

		if ( ! this.ok ) return;
		const now = performance.now();
		if ( this.dirty && now - this.dirtyAt > idleMs ) { this.job = { pass: 0, start: 0 }; this.dirty = false; }
		if ( ! this.job ) return;
		const j = this.job, count = Math.min( this.perFrame, this.total - j.start );
		this._run( j.start, count, j.pass );
		j.start += count;
		if ( j.start >= this.total ) {

			if ( j.pass + 1 < this.passes ) { j.pass ++; j.start = 0; } else { this.job = null; this.baked ++; }

		}

	}

}

// ------------------------------------------------------------------------------------------------
// Cascaded sun shadows with an update budget: cascades re-render only when the camera or sun moved;
// cascade 0 every refit, 1 every 2nd, 2 every 4th. Zero depth bias, normal bias = 1.2 texels.
// ------------------------------------------------------------------------------------------------

export class SunShadows {

	constructor( sun, camera, renderer, { cascades = 3, size = 2048, maxFar = 200, minInterval = 33, radius = 2 } = {} ) {

		sun.castShadow = true;
		sun.shadow.mapSize.set( size, size );
		sun.shadow.bias = 0;
		sun.shadow.normalBias = 0;
		sun.shadow.radius = radius;
		sun.shadow.autoUpdate = false;
		sun.shadow.map?.dispose(); sun.shadow.map = null;
		const csm = new CSMShadowNode( sun, { cascades, maxFar, mode: 'practical', lightMargin: 90 } );
		csm.fade = true;
		sun.shadow.shadowNode = csm;
		csm._init( { camera, renderer } ); // fit to the main camera, not whichever camera renders first
		for ( const l of csm.lights ) { l.shadow.autoUpdate = false; l.shadow.bias = 0; l.shadow.radius = radius; }
		Object.assign( this, { sun, camera, csm, size, minInterval } );
		this.lastPos = new Vector3( 1e9, 0, 0 ); this.lastQ = camera.quaternion.clone();
		this.lastProj = '';
		this.lastT = 0; this.k = 0; this.sunDirty = true;
		const fit = csm.updateBefore.bind( csm );
		csm.updateBefore = ( frame ) => this._update( fit, frame );

	}

	markDirty() { this.sunDirty = true; }

	_update( fit, frame ) {

		const cam = this.camera, now = performance.now();
		const proj = `${ cam.near }|${ cam.far }|${ cam.fov }|${ cam.aspect.toFixed( 3 ) }`;
		if ( proj !== this.lastProj ) { this.lastProj = proj; this.csm.updateFrustums(); this.sunDirty = true; }
		const moved = cam.position.distanceToSquared( this.lastPos ) > 0.0009 || cam.quaternion.angleTo( this.lastQ ) > 0.005;
		fit( frame ); // re-fits cascade cameras (cheap); maps + matrices only change on re-render
		if ( ! ( moved || this.sunDirty ) || now - this.lastT < this.minInterval ) return;
		const k = this.k ++, all = this.sunDirty;
		this.csm.lights.forEach( ( l, i ) => {

			if ( ! ( all || i === 0 || ( i === 1 && k % 2 === 0 ) || ( i >= 2 && k % 4 === 0 ) ) ) return;
			const sc = l.shadow.camera;
			l.shadow.normalBias = 1.2 * ( sc.right - sc.left ) / this.size;
			l.shadow.needsUpdate = true;

		} );
		this.lastPos.copy( cam.position ); this.lastQ.copy( cam.quaternion ); this.lastT = now; this.sunDirty = false;

	}

}

// ------------------------------------------------------------------------------------------------
// PBR range audit: dielectric albedo 0.025..0.85 (linear), no half-metals, roughness >= 0.03
// ------------------------------------------------------------------------------------------------

const SKIP = /glass|water|bulb|opal|led|screen|emiss|mirror|chrome|steel|car_paint|car_head|car_tail/i;

export function auditMaterials( roots, report = [] ) {

	const seen = new Set();
	const fix = ( m, owner ) => {

		if ( ! m || seen.has( m ) || ! ( m.isMeshStandardMaterial || m.isMeshPhysicalMaterial ) ) return;
		seen.add( m );
		if ( SKIP.test( m.name || '' ) || m.transmission > 0 || ( m.transparent && m.opacity < 0.6 ) ) return;
		const c = m.color, Y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
		const row = { name: m.name || owner || '(unnamed)', Y0: + Y.toFixed( 3 ), metal0: m.metalness, rough0: m.roughness };
		let changed = false;
		if ( m.metalness > 0.15 && m.metalness < 0.85 ) { m.metalness = Y < 0.25 ? 0 : 1; changed = true; } // no half-metals
		if ( m.metalness < 0.5 ) {

			if ( Y > 0.85 ) { c.multiplyScalar( 0.85 / Y ); changed = true; }
			else if ( Y < 0.025 && ! m.map ) { if ( Y < 1e-4 ) c.setRGB( 0.025, 0.025, 0.025 ); else c.multiplyScalar( 0.025 / Y ); changed = true; }

		}
		if ( m.roughness < 0.03 ) { m.roughness = 0.03; changed = true; }
		if ( changed ) report.push( { ...row, Y1: + ( 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b ).toFixed( 3 ), metal1: m.metalness, rough1: m.roughness } );

	};
	for ( const r of roots ) r.traverse( ( o ) => { if ( o.material ) [].concat( o.material ).forEach( ( m ) => fix( m, o.name ) ); } );
	return report;

}

// ------------------------------------------------------------------------------------------------
// Metered exposure: 64x36 log-luminance meter, centre-weighted, asymmetric adaptation
// ------------------------------------------------------------------------------------------------

export class AutoExposure {

	constructor( renderer, sceneColorNode, { anchor = 1.7, lRef = 0.04, strength = 0.95, minF = 0.6, maxF = 14 } = {} ) {

		this.renderer = renderer;
		this.rt = new RenderTarget( 64, 36, { type: HalfFloatType, depthBuffer: false } );
		const mat = new NodeMaterial();
		mat.fragmentNode = Fn( () => {

			let acc = float( 0 );
			for ( let i = 0; i < 4; i ++ ) for ( let j = 0; j < 4; j ++ ) {

				const uv = screenUV.add( vec2( ( i + 0.5 ) / 4 - 0.5, ( j + 0.5 ) / 4 - 0.5 ).mul( vec2( 1 / 64, 1 / 36 ) ) );
				acc = acc.add( log2( tslMax( luminance( sceneColorNode.sample( uv ).rgb ), 1e-5 ) ) );

			}
			return vec4( acc.div( 16 ), 0, 0, 1 );

		} )();
		this.quad = new QuadMesh( mat );
		Object.assign( this, { anchor, lRef, strength, minF, maxF } );
		this.clipLog = Math.log2( lRef * 2 );
		this.cur = anchor; this.target = anchor; this.t = 0; this.busy = false; this.lAvg = lRef;

	}

	async _meter() {

		this.busy = true;
		const r = this.renderer, keep = r.getRenderTarget();
		try {

			r.setRenderTarget( this.rt ); this.quad.render( r ); r.setRenderTarget( keep );
			const px = await r.readRenderTargetPixelsAsync( this.rt, 0, 0, 64, 36 );
			// centre-weighted MEDIAN of log2 luminance: what most of the frame is. A room with big windows
			// is exposed for the room (AgX keeps the windows); outdoors the median sits at the reference.
			const v = [], w = [];
			let ws = 0;
			for ( let y = 0; y < 36; y ++ ) for ( let x = 0; x < 64; x ++ ) {

				const dx = ( x + 0.5 ) / 64 - 0.5, dy = ( y + 0.5 ) / 36 - 0.5, wt = Math.exp( - ( dx * dx + dy * dy ) / 0.08 );
				const l = Math.min( h2f( px, ( y * 64 + x ) * 4 ), this.clipLog );
				if ( isFinite( l ) ) { v.push( l ); w.push( wt ); ws += wt; }

			}
			const order = v.map( ( _, i ) => i ).sort( ( a, b ) => v[ a ] - v[ b ] );
			let acc = 0, med = v.length ? v[ order[ order.length >> 1 ] ] : Math.log2( this.lRef );
			for ( const i of order ) { acc += w[ i ]; if ( acc >= ws * 0.5 ) { med = v[ i ]; break; } }
			this.lAvg = Math.pow( 2, med );

		} catch ( e ) { /* keep last */ }
		this.busy = false;

	}

	step( dt, { ev = 0, extraMax = 1 } = {} ) {

		this.t -= dt;
		if ( this.t <= 0 && ! this.busy ) { this.t = 0.25; this._meter(); }
		const f = Math.min( this.maxF * extraMax, Math.max( this.minF, Math.pow( this.lRef / Math.max( this.lAvg, 1e-5 ), this.strength ) ) );
		this.target = this.anchor * f * Math.pow( 2, ev );
		const tau = this.target > this.cur ? 1.4 : 0.45; // eyes open up slowly, close fast
		this.cur += ( this.target - this.cur ) * ( 1 - Math.exp( - dt / tau ) );
		this.renderer.toneMappingExposure = this.cur;

	}

}

// ------------------------------------------------------------------------------------------------
// Tuning panel (?tune=1, or press L): perceptual sliders, persisted
// ------------------------------------------------------------------------------------------------

export function tuningPanel( onChange ) {

	const el = document.createElement( 'div' );
	el.id = 'lookpanel';
	el.style.cssText = 'position:fixed;right:10px;bottom:calc(52px + env(safe-area-inset-bottom));z-index:60;background:rgba(20,22,26,.86);color:#fff;font:12px system-ui,sans-serif;padding:10px 12px;border-radius:12px;width:230px;display:none;backdrop-filter:blur(8px)';
	const rows = [
		[ 'exposureEV', 'Eksponering (EV)', - 2, 2, 0.1 ],
		[ 'aoIntensity', 'Kontaktskygge (AO)', 0, 2, 0.05 ],
		[ 'skyFill', 'Himmellys (x fysisk)', 0.5, 2, 0.05 ],
		[ 'gi', 'Indirekte lys (GI)', 0, 2, 0.05 ],
		[ 'sunAzimuth', 'Solretning (grader)', - 180, 180, 1 ],
		[ 'sunElevation', 'Solhøyde (+/- grader)', - 15, 30, 0.5 ]
	];
	el.innerHTML = '<b style="display:block;margin-bottom:6px">Lys og eksponering</b>' + rows.map( ( [ k, t, a, b, s ] ) =>
		`<label style="display:block;margin:6px 0 2px">${ t } <span id="lv_${ k }" style="float:right;opacity:.75"></span></label><input data-k="${ k }" type="range" min="${ a }" max="${ b }" step="${ s }" style="width:100%">` ).join( '' ) +
		'<button id="lookreset" style="margin-top:8px;width:100%;padding:5px;border-radius:8px;border:0">Tilbakestill</button>';
	document.body.appendChild( el );
	const sync = () => el.querySelectorAll( 'input' ).forEach( ( i ) => { i.value = LOOK[ i.dataset.k ]; el.querySelector( `#lv_${ i.dataset.k }` ).textContent = ( + LOOK[ i.dataset.k ] ).toFixed( i.step < 1 ? 2 : 0 ); } );
	el.addEventListener( 'input', ( e ) => { const k = e.target.dataset.k; if ( ! k ) return; LOOK[ k ] = + e.target.value; sync(); saveLook(); onChange( k ); } );
	el.querySelector( '#lookreset' ).onclick = () => { Object.assign( LOOK, DEFAULTS ); sync(); saveLook(); onChange( 'all' ); };
	[ 'pointerdown', 'wheel', 'touchstart', 'keydown' ].forEach( ( t ) => el.addEventListener( t, ( e ) => e.stopPropagation() ) );
	sync();
	const toggle = () => { el.style.display = el.style.display === 'none' ? 'block' : 'none'; };
	const btn = document.createElement( 'button' );
	btn.id = 'lookbtn'; btn.title = 'Lys og eksponering (L)'; btn.textContent = '◐';
	btn.style.cssText = 'position:fixed;right:8px;bottom:calc(22px + env(safe-area-inset-bottom));z-index:61;width:24px;height:24px;border-radius:12px;border:0;background:rgba(20,22,26,.55);color:#fff;font:14px system-ui;line-height:24px;padding:0;opacity:.7';
	btn.addEventListener( 'click', ( e ) => { e.stopPropagation(); toggle(); } );
	[ 'pointerdown', 'touchstart' ].forEach( ( t ) => btn.addEventListener( t, ( e ) => e.stopPropagation() ) );
	document.body.appendChild( btn );
	if ( Q.has( 'tune' ) ) toggle();
	addEventListener( 'keydown', ( e ) => { if ( e.code === 'KeyL' && ! e.repeat && document.activeElement?.tagName !== 'INPUT' ) toggle(); } );
	return { el, toggle };

}

export { Box3, Color, PerspectiveCamera };

export { LightProbeGrid };
