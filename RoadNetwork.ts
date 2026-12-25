import * as THREE from 'three';

export interface RoadSegment {
  from: THREE.Vector2;
  to: THREE.Vector2;
  width: number;
}

/**
 * A data-driven set of road polylines. Terrain generation flattens height near roads;
 * traffic and navigation both read the same polylines, so the road is one source of truth.
 */
export class RoadNetwork {
  readonly segments: RoadSegment[] = [];

  addPolyline(points: THREE.Vector2[], width: number): void {
    for (let i = 0; i < points.length - 1; i++) {
      this.segments.push({ from: points[i], to: points[i + 1], width });
    }
  }

  /** Distance from a world XZ point to the nearest road centerline, and that road's width. */
  distanceTo(x: number, z: number): { dist: number; width: number } {
    let best = Infinity;
    let width = 8;
    const p = new THREE.Vector2(x, z);
    for (const seg of this.segments) {
      const d = this.pointToSegmentDistance(p, seg.from, seg.to);
      if (d < best) { best = d; width = seg.width; }
    }
    return { dist: best, width };
  }

  private pointToSegmentDistance(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
    const ab = new THREE.Vector2().subVectors(b, a);
    const t = THREE.MathUtils.clamp(new THREE.Vector2().subVectors(p, a).dot(ab) / ab.lengthSq(), 0, 1);
    const closest = new THREE.Vector2().copy(a).addScaledVector(ab, t);
    return p.distanceTo(closest);
  }
}

/** Builds the Phase 1 road layout: a loop connecting the warehouse, the city block and the hill pass. */
export function buildStarterRoads(): RoadNetwork {
  const net = new RoadNetwork();
  const v = (x: number, z: number) => new THREE.Vector2(x, z);
  net.addPolyline([
    v(0, 0), v(0, 120), v(60, 180), v(160, 180), v(220, 120), v(220, 20),
    v(160, -40), v(60, -40), v(0, 0)
  ], 9);
  net.addPolyline([v(110, 180), v(110, 260), v(80, 320)], 6); // mountain spur road
  return net;
}
