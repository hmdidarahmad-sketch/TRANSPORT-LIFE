export interface VehicleConfig {
  id: string;
  name: string;
  category: 'pickup' | 'cargo_truck' | 'bus' | 'suv' | 'sedan' | 'motorcycle';
  price: number;
  mass: number;
  bodySize: [number, number, number]; // x width, y height, z length
  enginePower: number; // forward force, Newtons at full throttle
  brakeForce: number;
  maxSpeedKmh: number;
  steerAngleMax: number; // radians
  wheelRadius: number;
  wheelbase: number; // front axle to rear axle, meters
  track: number; // left wheel to right wheel, meters
  suspensionRestLength: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  tireGripFront: number;
  tireGripRear: number;
  fuelCapacity: number;
  fuelConsumptionPerKm: number;
}

export const PICKUP_TRUCK: VehicleConfig = {
  id: 'pickup_truck',
  name: 'Pickup Truck',
  category: 'pickup',
  price: 0,
  mass: 1800,
  bodySize: [1.9, 1.5, 4.8],
  enginePower: 15000,
  brakeForce: 14000,
  maxSpeedKmh: 140,
  steerAngleMax: 0.55,
  wheelRadius: 0.38,
  wheelbase: 3.1,
  track: 1.6,
  suspensionRestLength: 0.36,
  suspensionStiffness: 16000,
  suspensionDamping: 1300,
  tireGripFront: 3.2,
  tireGripRear: 3.4,
  fuelCapacity: 70,
  fuelConsumptionPerKm: 0.11
};

export const VEHICLES: VehicleConfig[] = [PICKUP_TRUCK];
