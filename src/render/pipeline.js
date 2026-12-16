// WebGPU post-processing for the house viewer (three r187, TSL).
//
// v1 used EffectComposer: RenderPass -> GTAOPass -> UnrealBloomPass -> ShaderPass(vignette/grain)
// -> OutputPass. GTAOPass rendered the WHOLE scene a second time just to get normals, and the
// bloom pass ran even in daylight when its strength was 0.
//
// Here the scene is rendered ONCE into an MRT target (colour + packed view-space normal + depth),
// GTAO and its denoise read those textures, bloom is only part of the graph while it is visible,
// and ACES Filmic tone mapping + sRGB output happen in the final node (outputColorTransform).

import { RenderPipeline, UnsignedByteType } from 'three/webgpu';
import {
	pass, mrt, output, normalView, packNormalToRGB, unpackRGBToNormal, sample,
	vec2, vec3, vec4, float, uniform, mix, smoothstep, screenUV, rand, fract, time, Fn, renderOutput
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export function makePipeline( renderer, scene, camera, { ao: useAO = true, samples = 4 } = {} ) {

	const pipeline = new RenderPipeline( renderer );

	// ---- single scene pass (MSAA inside the pass; the canvas itself is not antialiased)
	const scenePass = pass( scene, camera, { samples } );
	let aoTexNode = null;

	if ( useAO ) {

		scenePass.setMRT( mrt( { output, normal: packNormalToRGB( normalView ) } ) );
		scenePass.getTexture( 'normal' ).type = UnsignedByteType; // 4 bytes/px instead of 8

		const depth = scenePass.getTextureNode( 'depth' );
		const normalTex = scenePass.getTextureNode( 'normal' );
		const normal = sample( ( uv ) => unpackRGBToNormal( normalTex.sample( uv ) ) );

		const gtao = ao( depth, normal, camera );
		gtao.resolutionScale = 0.5; // half-res AO, then edge-aware denoise
		gtao.radius.value = 0.45;
		gtao.distanceExponent.value = 1.4;
		gtao.thickness.value = 1;
		gtao.scale.value = 1.1;
		gtao.samples.value = 12;

		const den = denoise( gtao.getTextureNode(), depth, normal, camera );
		den.radius.value = 6;
		den.lumaPhi.value = 10;
		den.depthPhi.value = 2;
		aoTexNode = den;

	}

	const sceneColor = scenePass.getTextureNode( 'output' );

	// ---- live controls (the app writes these from its time-of-day code)
	const uAO = uniform( 0.9 ); // blend strength, as v1's gtao.blendIntensity
	const uVig = uniform( 0.32 );
	const state = { ao: useAO, bloom: false };

	const finish = Fn( ( [ c ] ) => {

		// v1's FINISH ShaderPass: vignette + film grain, in linear HDR before tone mapping
		const d = screenUV.sub( 0.5 );
		const v = float( 1 ).sub( uVig.mul( smoothstep( 0.25, 0.85, d.mul( vec2( 1.15, 1.0 ) ).length() ) ) );
		const n = rand( screenUV.mul( 1000.0 ).add( fract( time ) ) );
		const rgb = c.rgb.mul( v ).add( n.sub( 0.5 ).mul( 0.012 ).mul( c.rgb.add( 0.05 ) ) );
		return vec4( rgb, 1.0 );

	} );

	let bloomNode = null;
	const cache = new Map();

	function build( withAO, withBloom ) {

		const key = `${ withAO }|${ withBloom }`;
		if ( cache.has( key ) ) return cache.get( key );

		let lit = sceneColor;
		if ( withAO && aoTexNode ) lit = vec4( sceneColor.rgb.mul( mix( float( 1 ), aoTexNode.r, uAO ) ), sceneColor.a );

		if ( withBloom ) {

			bloomNode ??= bloom( lit, 0, 0.35, 1.6 );
			lit = lit.add( bloomNode );

		}

		let out = finish( lit );

		if ( samples === 0 ) {

			// no MSAA (phones): tone-map first, then FXAA on display-referred colour
			out = fxaa( renderOutput( out ) );

		}

		cache.set( key, out );
		return out;

	}

	pipeline.outputColorTransform = samples !== 0;

	function apply() {

		pipeline.outputNode = build( state.ao, state.bloom );
		pipeline.needsUpdate = true;

	}

	apply();

	let bloomStrength = 0;

	const bloomControl = {
		get strength() { return bloomStrength; },
		set strength( v ) {

			bloomStrength = v;
			const want = v > 0.004;
			if ( want !== state.bloom ) { state.bloom = want; apply(); }
			if ( bloomNode ) bloomNode.strength.value = v;

		}
	};

	const aoControl = useAO ? {
		get enabled() { return state.ao; },
		set enabled( v ) { if ( v !== state.ao ) { state.ao = v; apply(); } },
		get blendIntensity() { return uAO.value; },
		set blendIntensity( v ) { uAO.value = v; }
	} : null;

	return {
		pipeline,
		scenePass,
		aoControl,
		bloomControl,
		uniforms: { ao: uAO, vignette: uVig },
		render: () => pipeline.render()
	};

}
