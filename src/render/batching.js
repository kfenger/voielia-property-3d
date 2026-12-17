// Static batching for the surrounding site (neighbour houses, fences, posts, stairs, roads, cars …).
//
// v1 merged the new house (levelGroups + siteGroup) but left `siteW` alone: ~1,500 separate small
// meshes, each one a draw call in the main pass AND in the shadow pass. Here every static, opaque,
// non-instanced mesh under `root` is baked into one geometry per (material, shadow flags, vertex
// layout, spatial tile). Tiles keep frustum culling useful; one giant mesh would always be drawn.

import { Matrix4, Mesh, Box3, Vector3 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _inv = new Matrix4(), _m = new Matrix4(), _box = new Box3(), _c = new Vector3();

export function batchStatic( root, { tile = 80, skip = () => false } = {} ) {

	root.updateMatrixWorld( true );
	_inv.copy( root.matrixWorld ).invert();

	const buckets = new Map();
	const remove = [];
	let before = 0;

	const visible = ( o ) => {

		for ( let p = o; p && p !== root; p = p.parent ) if ( ! p.visible ) return false;
		return true;

	};

	root.traverse( ( o ) => {

		if ( ! o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.morphTargetInfluences ) return;
		if ( Array.isArray( o.material ) || o.material.transparent || o.renderOrder !== 0 ) return;
		if ( ! visible( o ) || skip( o ) || o.onBeforeRender !== Mesh.prototype.onBeforeRender ) return;

		const geo = o.geometry;
		if ( ! geo.attributes.position ) return;
		const layout = Object.keys( geo.attributes ).sort().map( ( k ) => k + geo.attributes[ k ].itemSize ).join( ',' );

		geo.boundingBox || geo.computeBoundingBox();
		_box.copy( geo.boundingBox ).applyMatrix4( o.matrixWorld ).getCenter( _c );
		const tk = Math.floor( _c.x / tile ) + ',' + Math.floor( _c.z / tile );

		const key = `${ o.material.uuid }|${ +o.castShadow }${ +o.receiveShadow }|${ layout }|${ !! geo.index }|${ tk }`;
		let b = buckets.get( key );
		if ( ! b ) buckets.set( key, b = { mat: o.material, cast: o.castShadow, recv: o.receiveShadow, items: [] } );
		b.items.push( o );
		before ++;

	} );

	let after = 0;

	for ( const b of buckets.values() ) {

		if ( b.items.length < 2 ) { after += b.items.length; continue; }

		const geos = b.items.map( ( o ) => {

			_m.multiplyMatrices( _inv, o.matrixWorld );
			const g = o.geometry.clone().applyMatrix4( _m );
			g.clearGroups();
			return g;

		} );

		const merged = mergeGeometries( geos, false );
		geos.forEach( ( g ) => g.dispose() );
		if ( ! merged ) { after += b.items.length; continue; }

		merged.computeBoundingSphere();
		const m = new Mesh( merged, b.mat );
		m.castShadow = b.cast;
		m.receiveShadow = b.recv;
		m.name = 'batched';
		m.matrixAutoUpdate = false;
		root.add( m );
		remove.push( ...b.items );
		after ++;

	}

	for ( const o of remove ) o.parent.remove( o );
	root.updateMatrixWorld( true );

	return { before, after };

}

/**
 * Give everything under `root` (the surroundings: trees, neighbour houses, terrain) a fixed light
 * set of only the global lights (sun/moon, sky, ambient). WebGPURenderer otherwise evaluates every
 * lamp of the new house (point + LTC area lights) on every pixel of the whole neighbourhood, even
 * in daylight at intensity 0; the profile showed that as ~half the frame. The assignment is static,
 * so moving the day slider never recompiles. Materials also used by the house are left alone.
 */
export function restrictLights( scene, root, lightsFn, keepMaterial = () => false ) {

	const global = [];
	scene.traverse( ( o ) => { if ( o.isDirectionalLight || o.isHemisphereLight || o.isAmbientLight ) global.push( o ); } );

	const outside = new Set();
	scene.traverse( ( o ) => {

		if ( ! o.material ) return;
		for ( let p = o; p; p = p.parent ) if ( p === root ) return;
		[].concat( o.material ).forEach( ( m ) => outside.add( m ) );

	} );

	const node = lightsFn( global );
	let n = 0;
	root.traverse( ( o ) => {

		if ( ! o.material ) return;
		for ( const m of [].concat( o.material ) ) {

			if ( outside.has( m ) || keepMaterial( m ) || m.lightsNode === node || m.isMeshBasicMaterial || m.lights === false || ! ( m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isNodeMaterial ) ) continue;
			m.lightsNode = node;
			m.needsUpdate = true;
			n ++;

		}

	} );

	return { materials: n, globalLights: global.length };

}
