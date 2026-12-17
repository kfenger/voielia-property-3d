// WebGPU post-processing for the house viewer, v3 (three r187, TSL).
//
// v2 multiplied a screen-space AO texture into the FINAL colour, so contact occlusion also darkened
// direct sun, lamps and emissive windows. v3 follows the GTAO + builtinAOContext contract:
//
//   depth/normal pre-pass (opaque) -> GTAO (half res) -> edge-aware denoise -> AO texture
//   scene pass with contextNode = builtinAOContext(AO)   (AO scales INDIRECT light only, inside the
//   lighting model; faded to 1 between 60 and 140 m so far depth never quantises into stripes)
//   -> bloom (gated, dusk/night only) -> gentle vignette + shadow-weighted grain (scene-referred)
//   -> ONE tone map: AgX via renderOutput -> FXAA
//
// Debug captures: ?view=ao (AO buffer), ?view=nopost (tone map only), ?view=clay|gi (set in look.js).

import { RenderPipeline, UnsignedByteType } from 'three/webgpu';
import {
	pass, mrt, normalView, packNormalToRGB, unpackRGBToNormal, sample, positionView, builtinAOContext,
	convertToTexture, vec2, vec3, vec4, float, uniform, mix, smoothstep, screenUV, rand, fract, time, Fn,
	renderOutput, luminance
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export function makePipeline( renderer, scene, camera, { ao: useAO = true, view = '' } = {} ) {

	const pipeline = new RenderPipeline( renderer );
	const state = { ao: useAO, bloom: false };

	const U = {
		ao: uniform( 1 ), // perceptual AO intensity: AO^intensity (0 = off, 1 = physical, 2 = strong)
		aoOn: uniform( useAO ? 1 : 0 ),
		aoNear: uniform( 60 ),
		aoFar: uniform( 140 ),
		vignette: uniform( 0.16 ),
		grain: uniform( 0.008 )
	};

	// Skip a node's GPU pass while its feature is off (keeps ONE compiled graph, no rebuilds).
	const gate = ( node, isOn ) => {

		if ( ! node || ! node.updateBefore ) return;
		const run = node.updateBefore.bind( node );
		node.updateBefore = ( frame ) => { if ( isOn() ) return run( frame ); };

	};

	const scenePass = pass( scene, camera );
	let aoTex = null;

	if ( useAO ) {

		// opaque depth + packed view normal pre-pass (sky/glass/water are transparent or unlit)
		const prePass = pass( scene, camera );
		prePass.transparent = false;
		prePass.setMRT( mrt( { output: packNormalToRGB( normalView ) } ) );
		prePass.getTexture( 'output' ).type = UnsignedByteType;

		const depth = prePass.getTextureNode( 'depth' );
		const nTex = prePass.getTextureNode( 'output' );
		const normal = sample( ( uv ) => unpackRGBToNormal( nTex.sample( uv ) ) );

		const gtao = ao( depth, normal, camera );
		gtao.resolutionScale = 0.5;
		gtao.radius.value = 0.9; //    metres: door frames, skirting, furniture-to-floor, wall corners
		gtao.thickness.value = 0.6; // metres: rejects halos behind posts and railings
		gtao.distanceExponent.value = 1.2;
		gtao.scale.value = 1;
		gtao.samples.value = 12;

		const den = denoise( gtao.getTextureNode(), depth, normal, camera );
		den.radius.value = 6;
		den.lumaPhi.value = 10;
		den.depthPhi.value = 2;

		aoTex = convertToTexture( den );
		gate( prePass, () => state.ao );
		gate( gtao, () => state.ao );
		gate( aoTex, () => state.ao );

		const far = smoothstep( U.aoNear, U.aoFar, positionView.z.negate() );
		const aoV = mix( aoTex.sample( screenUV ).r, float( 1 ), far ).clamp( 0, 1 ).pow( U.ao );
		scenePass.contextNode = builtinAOContext( mix( float( 1 ), aoV, U.aoOn ) );

	}

	const sceneColor = scenePass.getTextureNode( 'output' );

	const finish = Fn( ( [ c ] ) => {

		// subtle lens/sensor traits, scene-referred: elliptical cos^4-like falloff, grain mostly in shadows
		const d = screenUV.sub( 0.5 );
		const v = float( 1 ).sub( U.vignette.mul( smoothstep( 0.3, 0.9, d.mul( vec2( 1.15, 1.0 ) ).length() ) ) );
		const n = rand( screenUV.mul( 1000.0 ).add( fract( time ) ) ).sub( 0.5 );
		const shadowW = float( 1 ).sub( smoothstep( 0.02, 0.4, luminance( c.rgb ) ) ).mul( 0.7 ).add( 0.3 );
		const rgb = c.rgb.mul( v ).add( n.mul( U.grain ).mul( shadowW ).mul( c.rgb.add( 0.03 ) ) );
		return vec4( rgb, 1.0 );

	} );

	const uBloomOn = uniform( 0 );
	const bloomNode = bloom( sceneColor, 0, 0.35, 1.6 );
	gate( bloomNode, () => state.bloom );
	const lit = sceneColor.add( bloomNode.mul( uBloomOn ) );

	let out;
	if ( view === 'ao' && aoTex ) out = vec4( vec3( aoTex.sample( screenUV ).r ), 1 );
	else if ( view === 'nopost' ) out = fxaa( renderOutput( sceneColor ) );
	else out = fxaa( renderOutput( finish( lit ) ) ); // the ONLY tone map (renderer.toneMapping = AgX)

	pipeline.outputColorTransform = false;
	pipeline.outputNode = out;

	let bloomStrength = 0;
	const bloomControl = {
		get strength() { return bloomStrength; },
		set strength( v ) {

			bloomStrength = v;
			state.bloom = v > 0.004;
			uBloomOn.value = state.bloom ? 1 : 0;
			bloomNode.strength.value = v;

		}
	};

	const aoControl = useAO ? {
		get enabled() { return state.ao; },
		set enabled( v ) { state.ao = !! v; U.aoOn.value = v ? 1 : 0; },
		get blendIntensity() { return U.ao.value; },
		set blendIntensity( v ) { U.ao.value = v; }
	} : null;

	/** Compile every variant (bloom passes only render while bloom is on) behind the loading card. */
	function warmup() {

		const keep = { ...state }, ks = bloomNode.strength.value;
		state.bloom = true; bloomNode.strength.value = 0.01;
		pipeline.render();
		Object.assign( state, keep ); bloomNode.strength.value = ks;

	}

	return {
		pipeline,
		warmup,
		scenePass,
		sceneColor,
		aoControl,
		bloomControl,
		uniforms: U,
		render: () => pipeline.render()
	};

}
