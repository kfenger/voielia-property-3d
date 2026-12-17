// HDRI image-based lighting that still follows the time-of-day sun.
//
// A single fixed HDRI cannot be used as-is: the viewer animates the sun from morning to night, and a
// photographed sky would contradict the DirectionalLight. So the environment map is still baked
// (PMREM) from a small "environment scene", but that scene now contains:
//   * the TSL SkyMesh (physically-based sky, synced to the sun)        -> upper hemisphere
//   * a real HDRI (CC0 Poly Haven "forest", via @pmndrs/assets)         -> horizon band / treeline
//   * a ground disc tinted by the time-of-day code                      -> lower hemisphere
// The HDRI band gives glass, lacquer and floors believable reflections of trees and terrain instead
// of an empty gradient, and its brightness/colour is driven from the sun elevation.

import { Mesh, SphereGeometry, MeshBasicNodeMaterial, BackSide, Color, LinearFilter } from 'three/webgpu';
import { texture, equirectUV, positionWorld, cameraPosition, normalize, smoothstep, float, uniform, vec3, vec4, min } from 'three/tsl';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

export async function makeHdriBand( envScene, url = 'assets/hdri/forest.exr' ) {

	const tint = uniform( new Color( 1, 1, 1 ) );
	const gain = uniform( 1 );
	const fade = uniform( 1 ); // band opacity: 0 at night so v1's moonlit night dome lights the scene
	let mesh = null;

	try {

		const hdr = await new EXRLoader().loadAsync( url );
		hdr.minFilter = hdr.magFilter = LinearFilter;
		hdr.generateMipmaps = false;

		const dir = normalize( positionWorld.sub( cameraPosition ) );
		const mat = new MeshBasicNodeMaterial( { side: BackSide, transparent: true, depthWrite: false, fog: false } );
		// keep only a band from just below the horizon up to ~14 deg: trees, hills, buildings
		// v3: above the horizon only (the calibrated ground disc fills below), and sky gaps between the
		// trees clipped at 1.5 so no HDRI hot spot is smeared into a second, shadowless light source
		const alpha = float( 1 ).sub( smoothstep( 0.06, 0.24, dir.y ) ).mul( smoothstep( - 0.03, 0.0, dir.y ) ).mul( fade );
		mat.colorNode = vec4( min( texture( hdr, equirectUV( dir ) ).rgb, vec3( 1.5 ) ).mul( tint ).mul( gain ), alpha );
		mesh = new Mesh( new SphereGeometry( 200, 64, 32 ), mat );
		mesh.renderOrder = 2;
		envScene.add( mesh );

	} catch ( e ) {

		console.warn( 'HDRI not loaded, sky-only environment', e );

	}

	const warm = new Color( 1.0, 0.62, 0.40 ), white = new Color( 1, 1, 1 );
	const s = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

	return {
		mesh,
		tint,
		gain,
		bandMean: 0.1186, // alpha-weighted mean luminance of the clipped band at gain 1 (measured offline)
		update( sunPos ) {

			if ( ! mesh ) return;
			const el = Math.asin( Math.max( - 1, Math.min( 1, sunPos.y / ( sunPos.length() || 1 ) ) ) ) * 180 / Math.PI;
			const day = s( - 6, 10, el );
			const golden = ( 1 - s( 2, 18, el ) ) * day;
			tint.value.copy( white ).lerp( warm, golden );
			fade.value = day; // gain is set by the v3 sky calibration (look.js / skyCalib)

		}
	};

}
