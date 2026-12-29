import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Noise2D } from './Noise';
import { RoadNetwork, buildStarterRoads } from './RoadNetwork';
import { CHUNK_SIZE, TerrainChunk, sampleHeight } from './TerrainChunk';

export interface WorldLocation {
  id: string;
  name: string;
  position: THREE.Vector3;
  kind: 'warehouse' | 'destination' | 'fuel' | 'garage' | 'terminal';
}

const STREAM_RADIUS_CHUNKS = 3; // chunks loaded around the player in each direction

/**
 * Owns the streamed open world: terrain chunks, roads, static landmark props and named
 * gameplay locations (pickup/drop points). Only terrain near the player is ever resident.
 */
export class World {
  readonly group = new THREE.Group();
  readonly roads: RoadNetwork;
  readonly locations: WorldLocation[] = [];
  private noise = new Noise2D(20261224);
  private chunks = new Map<string, TerrainChunk>();
  private terrainMaterial: THREE.MeshStandardMaterial;
  private roadMaterial: THREE.MeshStandardMaterial;
  private lastPlayerChunk = { cx: Infinity, cz: Infinity };

  constructor(private physics: RAPIER.World, scene: THREE.Scene) {
    this.roads = buildStarterRoads();

    this.terrainMaterial = new THREE.MeshStandardMaterial({ color: 0x5c7a3f, roughness: 1, metalness: 0 });
    this.roadMaterial = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.95 });

    this.buildSky(scene);
    this.buildRoadDecals();
    this.defineLocations();

    scene.add(this.group);
  }

  private buildSky(scene: THREE.Scene): void {
    const skyGeo = new THREE.SphereGeometry(1800, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        top: { value: new THREE.Color(0x4a90d9) },
        bottom: { value: new THREE.Color(0xdcefff) }
      },
      vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec3 vPos; uniform vec3 top; uniform vec3 bottom;
        void main() {
          float h = normalize(vPos).y * 0.5 + 0.5;
          gl_FragColor = vec4(mix(bottom, top, pow(h, 0.7)), 1.0);
        }`
    });
    scene.add(new THREE.Mesh(skyGeo, skyMat));
  }

  /** Thin raised strip following the road centerlines so roads read clearly against the terrain. */
  private buildRoadDecals(): void {
    for (const seg of this.roads.segments) {
      const dir = new THREE.Vector2().subVectors(seg.to, seg.from);
      const len = dir.length();
      if (len < 0.01) continue;
      const angle = Math.atan2(dir.y, dir.x);
      const geo = new THREE.PlaneGeometry(len, seg.width, 1, 1);
      geo.rotateX(-Math.PI / 2);
      geo.rotateY(-angle);
      const mid = new THREE.Vector2().addVectors(seg.from, seg.to).multiplyScalar(0.5);
      const s = sampleHeight(this.noise, this.roads, mid.x, mid.y);
      const mesh = new THREE.Mesh(geo, this.roadMaterial);
      mesh.position.set(mid.x, s.height + 0.05, mid.y);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  private defineLocations(): void {
    const at = (x: number, z: number) => {
      const s = sampleHeight(this.noise, this.roads, x, z);
      return new THREE.Vector3(x, s.height, z);
    };
    this.locations.push(
      { id: 'warehouse_1', name: 'Riverside Warehouse', position: at(10, 10), kind: 'warehouse' },
      { id: 'city_depot', name: 'City Depot', position: at(190, 130), kind: 'destination' },
      { id: 'fuel_1', name: 'Hillside Fuel Station', position: at(150, -30), kind: 'fuel' },
      // On the loop road's west edge (x=0, road runs z=0..120, half-width 4.5m) rather than
      // 10m off into the rough terrain, so the player spawns on the road, not beside it.
      { id: 'garage_1', name: 'Main Garage', position: at(0, 40), kind: 'garage' }
    );
  }

  heightAt(x: number, z: number): number {
    return sampleHeight(this.noise, this.roads, x, z).height;
  }

  /** Streams terrain chunks around the player, loading nearby ones and freeing distant ones. */
  update(playerPosition: THREE.Vector3): void {
    const cx = Math.floor(playerPosition.x / CHUNK_SIZE);
    const cz = Math.floor(playerPosition.z / CHUNK_SIZE);
    if (cx === this.lastPlayerChunk.cx && cz === this.lastPlayerChunk.cz) return;
    this.lastPlayerChunk = { cx, cz };

    const wanted = new Set<string>();
    for (let dx = -STREAM_RADIUS_CHUNKS; dx <= STREAM_RADIUS_CHUNKS; dx++) {
      for (let dz = -STREAM_RADIUS_CHUNKS; dz <= STREAM_RADIUS_CHUNKS; dz++) {
        const key = `${cx + dx}_${cz + dz}`;
        wanted.add(key);
        if (!this.chunks.has(key)) {
          const chunk = new TerrainChunk(cx + dx, cz + dz, this.noise, this.roads, this.physics, this.terrainMaterial);
          this.chunks.set(key, chunk);
          this.group.add(chunk.mesh);
        }
      }
    }
    for (const [key, chunk] of this.chunks) {
      if (!wanted.has(key)) {
        this.group.remove(chunk.mesh);
        chunk.dispose(this.physics);
        this.chunks.delete(key);
      }
    }
  }

  get loadedChunkCount(): number {
    return this.chunks.size;
  }
}
