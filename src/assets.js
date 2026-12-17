// Asset loading for v2.
//
// v1 inlined everything (GLB, Draco decoder, 30+ images, terrain data) as base64 inside a 16 MB
// index.html: +33 % download size, no browser caching per file, main-thread atob() loops, and nothing
// could stream or be compressed on the GPU. v2 serves real files and shares one Draco + KTX2 setup.

import { Vector3, TextureLoader, CompressedTexture, LinearFilter, LinearMipmapLinearFilter } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const params = new URLSearchParams( location.search );
export const FORCE_WEBGL = params.has( 'webgl' );

export let GLTF = null;
export let KTX2 = null;
let KTX_SET = new Set();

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

	const [ sd, s3, ktx ] = await Promise.all( [ getJSON( 'assets/site.json' ), getJSON( 'assets/site3d/site3d.json' ), getJSON( 'assets/ktx2.json' ).catch( () => [] ) ] );
	KTX_SET = new Set( ktx );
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

/**
 * Drop-in replacement for TextureLoader used by the app. If a GPU-compressed .ktx2 twin of the
 * image exists (listed in assets/ktx2.json) it is loaded instead: Basis ETC1S for colour maps,
 * UASTC for masks / cut-out leaves / fine normal maps, transcoded to BC7 / ASTC / ETC2 on the GPU.
 * The texture object is returned synchronously (the app sets wrap, repeat, colour space on it) and
 * filled in when the transcode finishes. The .ktx2 files are stored Y-flipped to match
 * TextureLoader's flipY = true UV convention. Falls back to the original JPG/PNG on any error.
 */
export class AssetTextureLoader {

	load( url, onLoad ) {

		if ( ! KTX2 || ! KTX_SET.has( url ) ) { const tl = new TextureLoader().load( url, onLoad ); tl.userData.src = url; return tl; }

		const t = new CompressedTexture( [], 4, 4 );
		t.flipY = false;
		t.userData.src = url;
		KTX2.load( url.replace( /\.(jpe?g|png)$/i, '.ktx2' ), ( c ) => {

			t.image = c.image;
			t.mipmaps = c.mipmaps;
			t.format = c.format;
			t.type = c.type;
			t.generateMipmaps = false;
			t.minFilter = c.mipmaps.length > 1 ? LinearMipmapLinearFilter : LinearFilter;
			t.magFilter = LinearFilter;
			t.needsUpdate = true;
			onLoad && onLoad( t );

		}, undefined, ( e ) => {

			console.warn( 'KTX2 failed, using original image', url, e );
			new TextureLoader().load( url, ( img ) => {

				// swap the compressed placeholder for the decoded image in-place
				Object.setPrototypeOf( t, Object.getPrototypeOf( img ) );
				t.isCompressedTexture = false;
				t.image = img.image; t.mipmaps = []; t.flipY = true; t.generateMipmaps = true;
				t.minFilter = LinearMipmapLinearFilter; t.needsUpdate = true;
				onLoad && onLoad( t );

			} );

		} );
		return t;

	}

}
