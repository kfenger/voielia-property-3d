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
	let aoTexNode = null, gtaoPass = null;

	if ( useAO ) {

		scenePass.setMRT( mrt( { output, normal: packNormalToRGB( normalView ) } ) );
		scenePass.getTexture( 'normal' ).type = UnsignedByteType; // 4 bytes/px instead of 8

		const depth = scenePass.getTextureNode( 'depth' );
		const normalTex = scenePass.getTextureNode( 'normal' );
		const normal = sample( ( uv ) => unpackRGBToNormal( normalTex.sample( uv ) ) );

		const gtao = ao( depth, normal, camera );
		gtaoPass = gtao;
		gtao.resolutionScale = 0.5; // half-res AO, then edge-aware denoise
		gtao.radius.value = 0.45;
		gtao.distanceExponent.value = 1.4;
		gtao.thickness.value = 1;
		gtao.scale.value = 1.1;
		gtao.samples.value = 8;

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
	const finish = Fn( ( [ c ] ) => {

		// v1's FINISH ShaderPass: vignette + film grain, in linear HDR before tone mapping
		const d = screenUV.sub( 0.5 );
		const v = float( 1 ).sub( uVig.mul( smoothstep( 0.25, 0.85, d.mul( vec2( 1.15, 1.0 ) ).length() ) ) );
		const n = rand( screenUV.mul( 1000.0 ).add( fract( time ) ) );
		const rgb = c.rgb.mul( v ).add( n.sub( 0.5 ).mul( 0.012 ).mul( c.rgb.add( 0.05 ) ) );
		return vec4( rgb, 1.0 );

	} );

	// ---- ONE fixed graph. v2.0 switched between four cached output graphs when bloom/AO turned on
	// or off, but every graph switch re-runs the nodes' setup() and three's GTAONode recompiles its
	// shader there: a visible hitch at every dusk / dawn crossing of the day slider. Now bloom and AO
	// are always in the graph, blended in by uniforms, and their GPU passes are simply skipped
	// (updateBefore not called) while switched off, so they still cost nothing in daylight.
	const uAOOn = uniform( useAO ? 1 : 0 );
	const uBloomOn = uniform( 0 );
	const state = { ao: useAO, bloom: false };

	const gate = ( node, isOn ) => {

		if ( ! node || ! node.updateBefore ) return;
		const run = node.updateBefore.bind( node );
		node.updateBefore = ( frame ) => { if ( isOn() ) return run( frame ); };

	};

	let lit = sceneColor;
	if ( aoTexNode ) {

		lit = vec4( sceneColor.rgb.mul( mix( float( 1 ), aoTexNode.r, uAO.mul( uAOOn ) ) ), sceneColor.a );
		gate( gtaoPass, () => state.ao );
		gate( aoTexNode, () => state.ao );

	}

	const bloomNode = bloom( lit, 0, 0.35, 1.6 );
	gate( bloomNode, () => state.bloom );
	lit = lit.add( bloomNode.mul( uBloomOn ) );

	let out = finish( lit );
	if ( samples === 0 ) out = fxaa( renderOutput( out ) ); // phones / high-DPI: tone-map, then FXAA

	pipeline.outputColorTransform = samples !== 0;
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
		set enabled( v ) { state.ao = !! v; uAOOn.value = v ? 1 : 0; },
		get blendIntensity() { return uAO.value; },
		set blendIntensity( v ) { uAO.value = v; }
	} : null;

	/** Compile the graph (incl. the bloom passes, which only render while bloom is on) behind the
	 *  loading screen, so turning the night lights on later never stalls a frame. */
	function warmup() {

		const keep = { ...state }, ks = bloomNode.strength.value;
		state.bloom = true; state.ao = useAO; bloomNode.strength.value = 0.01;
		pipeline.render();
		Object.assign( state, keep ); bloomNode.strength.value = ks;

	}

	return {
		pipeline,
		warmup,
		scenePass,
		aoControl,
		bloomControl,
		uniforms: { ao: uAO, vignette: uVig },
		render: () => pipeline.render()
	};

}
