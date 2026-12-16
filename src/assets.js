// Asset loading for v2.
//
// v1 inlined everything (GLB, Draco decoder, 30+ images, terrain data) as base64 inside a 16 MB
// index.html: +33 % download size, no browser caching per file, main-thread atob() loops, and nothing
// could stream or be compressed on the GPU. v2 serves real files and shares one Draco + KTX2 setup.

import { Vector3 } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const params = new URLSearchParams( location.search );
export const FORCE_WEBGL = params.has( 'webgl' );

export let GLTF = null;
export let KTX2 = null;

/** Call once after `await renderer.init()` (KTX2 needs to know which GPU formats exist). */
export function initLoaders( renderer ) {

	const draco = new DRACOLoader().setDecoderPath( 'assets/draco/' );
	draco.preload();
	KTX2 = new KTX2Loader().setTranscoderPath( 'assets/basis/' ).detectSupport( renderer );
	GLTF = new GLTFLoader().setDRACOLoader( draco ).setKTX2Loader( KTX2 );

}

const getJSON = ( u ) => fetch( u ).then( ( r ) => r.json() );

/** Loads the site data the app expects on window.SITE_DATA / window.SITE3D. */
export async function preloadData() {

	const [ sd, s3 ] = await Promise.all( [ getJSON( 'assets/site.json' ), getJSON( 'assets/site3d/site3d.json' ) ] );
	s3.instBuf = await fetch( s3.inst ).then( ( r ) => r.arrayBuffer() );
	window.SITE_DATA = sd;
	window.SITE3D = s3;

}

// ---- vegetation tiles: per-tile draw distance on top of frustum culling
export const VEG = [];
const _c = new Vector3();
let _last = -1;

export function vegCull( camera ) {

	const now = performance.now();
	if ( now - _last < 120 ) return; // ~8 Hz is plenty
	_last = now;
	const p = camera.position;
	for ( const im of VEG ) {

		const bs = im.boundingSphere;
		if ( ! bs ) continue;
		_c.copy( bs.center ).applyMatrix4( im.matrixWorld );
		const d = Math.hypot( _c.x - p.x, _c.z - p.z ) - bs.radius;
		im.visible = d < im.userData.maxDist;

	}

}
