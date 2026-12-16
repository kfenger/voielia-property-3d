// TSL ports of v1's GLSL `onBeforeCompile` patches. WebGPURenderer has no onBeforeCompile:
// custom shading is expressed as node graphs on MeshStandardNodeMaterial instead.

import {
	texture, uv, positionWorld, positionView, normalView, faceDirection,
	vec2, vec3, float, mix, dot, smoothstep, dFdx, dFdy, cross, normalize, sign, abs
} from 'three/tsl';

const rot = ( p ) => vec2( p.x.mul( 0.8 ).sub( p.y.mul( 0.6 ) ), p.x.mul( 0.6 ).add( p.y.mul( 0.8 ) ) );

// Bump from a scalar height via screen-space derivatives (Mikkelsen "bump mapping unparametrized
// surfaces"), the same maths as v1's `normal = normalize(abs(fDet) * normal - grad)` block.
export function derivativeBump( height, strength = 1.2 ) {

	const vSX = dFdx( positionView ), vSY = dFdy( positionView );
	const N = normalView;
	const R1 = cross( vSY, N ), R2 = cross( N, vSX );
	const fDet = dot( vSX, R1 ).mul( faceDirection );
	const dH = vec2( dFdx( height ), dFdy( height ) ).mul( strength );
	const grad = sign( fDet ).mul( R1.mul( dH.x ).add( R2.mul( dH.y ) ) );
	return normalize( abs( fDet ).mul( N ).sub( grad ) );

}

/**
 * Photogrammetry-site ground: a painted RGBA mask (R grass, G gravel, B asphalt, A yard gravel)
 * blends tiled photo textures in world space, with two rotated scales per layer to hide tiling.
 */
export function groundNodes( material, { mask, grass, gravel, asphalt, detail } ) {

	const w = positionWorld.xz;
	const mk = texture( mask, uv() );

	let g = mix( texture( grass, w.div( 1.3 ) ).rgb, texture( grass, rot( w ).div( 4.1 ) ).rgb, 0.4 );
	const mac = texture( detail, w.mul( 0.013 ) ).r;
	g = g.mul( mix( vec3( 0.78, 0.86, 0.66 ), vec3( 1.12, 1.05, 0.92 ), mac ) );
	const v = texture( gravel, w.div( 0.9 ) ).rgb.mul( vec3( 0.72, 0.70, 0.66 ) );
	const a = mix( texture( asphalt, w.div( 3.2 ) ).rgb, texture( asphalt, rot( w ).div( 7.3 ) ).rgb, 0.3 );
	const yard = texture( gravel, w.div( 0.7 ) ).rgb.mul( vec3( 0.84, 0.82, 0.78 ) );

	let col = vec3( 0.11, 0.09, 0.065 );
	col = mix( col, g, mk.r );
	col = mix( col, v, mk.g );
	col = mix( col, a, mk.b );
	col = mix( col, yard, mk.a );

	const h = dot( col, vec3( 0.33 ) ).mul( float( 1 ).sub( smoothstep( 10.0, 40.0, positionView.length() ) ) );

	material.colorNode = col;
	material.normalNode = derivativeBump( h, 1.2 );
	return material;

}
