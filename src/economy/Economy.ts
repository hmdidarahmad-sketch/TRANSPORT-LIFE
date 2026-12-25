import { bus } from '../core/EventBus';
import { MissionManager } from '../missions/MissionManager';
import { VEHICLES, VehicleConfig } from '../vehicles/VehicleConfig';

export interface EconomyState {
  currency: number;
  ownedVehicleIds: string[];
  xp: number;
}

/** Player wallet, vehicle ownership and upgrade purchases. Pays mission rewards exactly once. */
export class Economy {
  state: EconomyState;

  constructor(initial?: EconomyState, private missions?: MissionManager) {
    this.state = initial ?? { currency: 2500, ownedVehicleIds: ['pickup_truck'], xp: 0 };
    bus.on('mission:completed', (payload: any) => this.onMissionCompleted(payload));
  }

  private onMissionCompleted(payload: { def: any; progress: any }): void {
    if (payload.progress.rewardPaid) return; // guard: never pay the same completion twice
    this.state.currency += payload.def.reward;
    this.state.xp += payload.def.rewardXp;
    this.missions?.markRewardPaid();
    bus.emit('economy:changed', this.state);
  }

  ownsVehicle(id: string): boolean {
    return this.state.ownedVehicleIds.includes(id);
  }

  purchaseVehicle(cfg: VehicleConfig): boolean {
    if (this.ownsVehicle(cfg.id) || this.state.currency < cfg.price) return false;
    this.state.currency -= cfg.price;
    this.state.ownedVehicleIds.push(cfg.id);
    bus.emit('economy:changed', this.state);
    return true;
  }

  refuel(cost: number): boolean {
    if (this.state.currency < cost) return false;
    this.state.currency -= cost;
    bus.emit('economy:changed', this.state);
    return true;
  }

  ownedVehicleConfigs(): VehicleConfig[] {
    return VEHICLES.filter((v) => this.ownsVehicle(v.id));
  }
}
