export type MissionType = 'cargo_delivery' | 'passenger_transport' | 'mountain_transport' | 'city_transport' | 'rural_delivery' | 'free_roam';

export interface MissionDef {
  id: string;
  name: string;
  description: string;
  type: MissionType;
  startLocationId: string;
  pickupLocationId: string;
  destinationLocationId: string;
  requiredVehicleCategory: string[] | 'any';
  reward: number;
  rewardXp: number;
  timeLimitSeconds: number | null;
}

export type MissionStage = 'to_pickup' | 'picking_up' | 'to_destination' | 'completed' | 'failed';

export interface MissionProgress {
  missionId: string;
  stage: MissionStage;
  startedAt: number;
  rewardPaid: boolean;
}
