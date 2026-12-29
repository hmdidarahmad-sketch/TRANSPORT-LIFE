import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Noise2D } from './Noise';
import { RoadNetwork } from './RoadNetwork';

export const CHUNK_SIZE = 128;
export const CHUNK_SEGMENTS = 32; // resolution per chunk edge

export interface TerrainSample {
  height: number;
  onRoad: boolean;
}

/**
 * Gameplay locations (garage, warehouse, depot, fuel station) must sit on genuinely flat ground:
 * a vehicle spawning or parking on even a moderate slope can slide, or rest tilted against the
 * incline rather than flat on its underside, which is exactly what was causing the vehicle to
 * end up stuck away from where the game expected the ground to be. The road network already
 * flattens a corridor along roads, but a location a little off that corridor (as some of these
 * are) can still sit on a raw, unflattened slope. Each pad below carves an explicit flat disc,
 * independent of roads, centered on that exact location.
 */
const LOCATION_PADS: { x: number; z: number; radius: number }[] = [
  { x: 10, z: 10, radius: 30 }, // warehouse_1
  { x: 190, z: 130, radius: 30 }, // city_depot
  { x: 150, z: -30, radius: 30 }, // fuel_1
  { x: 0, z: 40, radius: 30 } // garage_1 (moved onto the road)
];

function rawTerrainHeight(noise: Noise2D, worldX: number, worldZ: number): number {
  const macro = noise.fbm(worldX * 0.0022, worldZ * 0.0022, 5, 2.1, 0.5) * 42; // mountains/valleys
  const detail = noise.fbm(worldX * 0.02, worldZ * 0.02, 3, 2.0, 0.5) * 2.2; // small bumps
  return macro + detail;
}

export function sampleHeight(noise: Noise2D, roads: RoadNetwork, worldX: number, worldZ: number): TerrainSample {
  let h = rawTerrainHeight(noise, worldX, worldZ);

  const { dist, width } = roads.distanceTo(worldX, worldZ);
  const halfRoad = width / 2;
  const blend = THREE.MathUtils.clamp(1 - (dist - halfRoad) / 18, 0, 1); // smooth, wide shoulder blend
  if (blend > 0) {
    const roadHeight = 0; // roads run near the valley floor
    h = THREE.MathUtils.lerp(h, roadHeight, blend);
  }

  // Flatten a disc around each gameplay location, on top of any road blending, so a vehicle can
  // always spawn or park resting flat instead of on a slope.
  for (const pad of LOCATION_PADS) {
    const dx = worldX - pad.x;
    const dz = worldZ - pad.z;
    const padDist = Math.sqrt(dx * dx + dz * dz);
    if (padDist < pad.radius) {
      const anchorHeight = rawTerrainHeight(noise, pad.x, pad.z);
      const padBlend = 1 - THREE.MathUtils.smoothstep(padDist, pad.radius * 0.5, pad.radius);
      h = THREE.MathUtils.lerp(h, anchorHeight, padBlend);
    }
  }

  return { height: h, onRoad: dist <= halfRoad };
}

/**
 * One streamed terrain tile: builds its own geometry + a Rapier heightfield collider.
 * Chunks are created when the player gets near and disposed (geometry, material, collider,
 * rigid body) when they leave range, so the world never becomes a single giant mesh.
 */
export class TerrainChunk {
  readonly mesh: THREE.Mesh;
  private rigidBody: RAPIER.RigidBody | null = null;
  private collider: RAPIER.Collider | null = null;

  constructor(
    readonly cx: number,
    readonly cz: number,
    noise: Noise2D,
    roads: RoadNetwork,
    world: RAPIER.World,
    material: THREE.Material
  ) {
    const originX = cx * CHUNK_SIZE;
    const originZ = cz * CHUNK_SIZE;
    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SEGMENTS, CHUNK_SEGMENTS);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const heights = new Float32Array((CHUNK_SEGMENTS + 1) * (CHUNK_SEGMENTS + 1));
    let onRoadCount = 0;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = originX + lx;
      const wz = originZ + lz;
      const s = sampleHeight(noise, roads, wx, wz);
      pos.setY(i, s.height);
      heights[i] = s.height;
      if (s.onRoad) onRoadCount++;
    }
    geo.computeVertexNormals();

    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.position.set(originX, 0, originZ);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.userData.isRoadHeavy = onRoadCount > 4;
    this.mesh.frustumCulled = true;

    // Rapier heightfield: rows/cols are vertex counts, matrix is column-major height data.
    const nrows = CHUNK_SEGMENTS;
    const ncols = CHUNK_SEGMENTS;
    const heightMatrix = new Float32Array((nrows + 1) * (ncols + 1));
    for (let col = 0; col <= ncols; col++) {
      for (let row = 0; row <= nrows; row++) {
        // source `pos` is row-major (x fastest); rapier wants column-major here
        const srcIndex = row * (CHUNK_SEGMENTS + 1) + col;
        heightMatrix[col * (nrows + 1) + row] = heights[srcIndex];
      }
    }
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(originX, 0, originZ);
    this.rigidBody = world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.heightfield(
      nrows,
      ncols,
      heightMatrix,
      new RAPIER.Vector3(CHUNK_SIZE, 1, CHUNK_SIZE)
    ).setFriction(0.9);
    this.collider = world.createCollider(colDesc, this.rigidBody);
  }

  dispose(world: RAPIER.World): void {
    this.mesh.geometry.dispose();
    if (this.rigidBody) world.removeRigidBody(this.rigidBody);
    this.rigidBody = null;
    this.collider = null;
  }
}
