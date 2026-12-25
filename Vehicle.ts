import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { VehicleConfig } from './VehicleConfig';
import { RaycastVehicle, VehicleInput } from '../vehiclePhysics/RaycastVehicle';

/** Builds a simple but proportioned procedural truck mesh (no external model needed for Phase 1). */
function buildTruckMesh(cfg: VehicleConfig): { group: THREE.Group; wheelMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  const [w, h, l] = cfg.bodySize;

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xb23b2e, roughness: 0.4, metalness: 0.3 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.1, metalness: 0.6 });
  const bedMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.7 });

  const bed = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.55, l * 0.45), bedMat);
  bed.position.set(0, 0, -l * 0.22);
  bed.castShadow = true;
  group.add(bed);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, h * 0.9, l * 0.42), bodyMat);
  cabin.position.set(0, h * 0.2, l * 0.2);
  cabin.castShadow = true;
  group.add(cabin);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 0.4, 0.05), glassMat);
  windshield.position.set(0, h * 0.42, l * 0.42);
  windshield.rotation.x = -0.25;
  group.add(windshield);

  const wheelGeo = new THREE.CylinderGeometry(cfg.wheelRadius, cfg.wheelRadius, 0.3, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const wheelMeshes: THREE.Mesh[] = [];
  const hx = cfg.track / 2;
  const hz = cfg.wheelbase / 2;
  const positions: [number, number, number][] = [
    [-hx, -(h / 2) + 0.15, hz], [hx, -(h / 2) + 0.15, hz],
    [-hx, -(h / 2) + 0.15, -hz], [hx, -(h / 2) + 0.15, -hz]
  ];
  for (const p of positions) {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.position.set(...p);
    wheel.castShadow = true;
    group.add(wheel);
    wheelMeshes.push(wheel);
  }

  const headlight = new THREE.PointLight(0xfff2cc, 0, 12, 2);
  headlight.position.set(0, 0, l / 2);
  group.add(headlight);

  return { group, wheelMeshes };
}

export class Vehicle {
  readonly physics: RaycastVehicle;
  readonly mesh: THREE.Group;
  private wheelMeshes: THREE.Mesh[];
  private prevPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();

  constructor(world: RAPIER.World, scene: THREE.Scene, readonly config: VehicleConfig, startPos: THREE.Vector3, startYaw = 0) {
    this.physics = new RaycastVehicle(world, config, startPos, startYaw);
    const built = buildTruckMesh(config);
    this.mesh = built.group;
    this.wheelMeshes = built.wheelMeshes;
    scene.add(this.mesh);
    this.prevPos.copy(this.physics.position());
    this.prevQuat.copy(this.physics.quaternion());
  }

  fixedUpdate(dt: number, input: VehicleInput): void {
    this.prevPos.copy(this.physics.position());
    this.prevQuat.copy(this.physics.quaternion());
    this.physics.step(dt, input);
  }

  /** Interpolates render transform between the last two physics steps for smooth visuals at any framerate. */
  render(alpha: number): void {
    const pos = this.physics.position();
    const quat = this.physics.quaternion();
    this.mesh.position.lerpVectors(this.prevPos, pos, alpha);
    this.mesh.quaternion.copy(this.prevQuat).slerp(quat, alpha);

    for (let i = 0; i < this.wheelMeshes.length; i++) {
      const wheel = this.physics.wheels[i];
      const mesh = this.wheelMeshes[i];
      mesh.position.y = wheel.localPos.y - (this.config.suspensionRestLength - wheel.suspensionLength);
      mesh.rotation.y = wheel.steerAngle;
      mesh.rotation.x = wheel.spinAngle;
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.physics.dispose();
  }
}
