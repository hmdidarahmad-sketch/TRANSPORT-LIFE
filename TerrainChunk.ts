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

export function sampleHeight(noise: Noise2D, roads: RoadNetwork, worldX: number, worldZ: number): TerrainSample {
  const macro = noise.fbm(worldX * 0.0022, worldZ * 0.0022, 5, 2.1, 0.5) * 42; // mountains/valleys
  const detail = noise.fbm(worldX * 0.02, worldZ * 0.02, 3, 2.0, 0.5) * 2.2; // small bumps
  let h = macro + detail;

  const { dist, width } = roads.distanceTo(worldX, worldZ);
  const halfRoad = width / 2;
  const blend = THREE.MathUtils.clamp(1 - (dist - halfRoad) / 10, 0, 1); // smooth 10m shoulder blend
  if (blend > 0) {
    const roadHeight = 0; // roads run near the valley floor
    h = THREE.MathUtils.lerp(h, roadHeight, blend);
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
