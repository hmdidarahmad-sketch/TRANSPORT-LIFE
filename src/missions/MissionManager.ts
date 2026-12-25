import * as THREE from 'three';
import { bus } from '../core/EventBus';
import { World, WorldLocation } from '../world/World';
import { MissionDef, MissionProgress } from './Mission';
import missionsData from './missions.json';

const PICKUP_RADIUS = 9;

/**
 * Data-driven mission state machine. Completion is driven by actual proximity to the real
 * pickup/destination world locations each frame -- never by a UI button alone -- so a
 * mission only finishes once the vehicle has genuinely been there.
 */
export class MissionManager {
  readonly missions: MissionDef[] = missionsData as MissionDef[];
  active: MissionProgress | null = null;
  completedIds = new Set<string>();

  constructor(private world: World) {}

  start(missionId: string): boolean {
    const def = this.missions.find((m) => m.id === missionId);
    if (!def || this.active) return false;
    this.active = { missionId, stage: 'to_pickup', startedAt: performance.now(), rewardPaid: false };
    bus.emit('mission:started', def);
    return true;
  }

  getActiveDef(): MissionDef | null {
    if (!this.active) return null;
    return this.missions.find((m) => m.id === this.active!.missionId) ?? null;
  }

  private findLocation(id: string): WorldLocation | undefined {
    return this.world.locations.find((l) => l.id === id);
  }

  update(vehiclePosition: THREE.Vector3): void {
    if (!this.active) return;
    const def = this.getActiveDef();
    if (!def) return;

    if (this.active.stage === 'to_pickup') {
      const pickup = this.findLocation(def.pickupLocationId);
      if (pickup && vehiclePosition.distanceTo(pickup.position) < PICKUP_RADIUS) {
        this.active.stage = 'to_destination';
        bus.emit('mission:pickup', def);
      }
    } else if (this.active.stage === 'to_destination') {
      const dest = this.findLocation(def.destinationLocationId);
      if (dest && vehiclePosition.distanceTo(dest.position) < PICKUP_RADIUS) {
        this.active.stage = 'completed';
        bus.emit('mission:completed', { def, progress: this.active });
      }
    }
  }

  /** Called by the economy system once a reward has actually been paid, to prevent double payouts. */
  markRewardPaid(): void {
    if (this.active && this.active.stage === 'completed') {
      this.active.rewardPaid = true;
      this.completedIds.add(this.active.missionId);
      this.active = null;
    }
  }

  currentObjectiveLocation(): WorldLocation | null {
    if (!this.active) return null;
    const def = this.getActiveDef();
    if (!def) return null;
    const id = this.active.stage === 'to_pickup' ? def.pickupLocationId : def.destinationLocationId;
    return this.findLocation(id) ?? null;
  }
}
