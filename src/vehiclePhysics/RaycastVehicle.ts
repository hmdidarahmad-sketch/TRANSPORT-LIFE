import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { VehicleConfig } from '../vehicles/VehicleConfig';

export interface WheelState {
  localPos: THREE.Vector3;
  isFront: boolean;
  suspensionLength: number;
  grounded: boolean;
  steerAngle: number;
  spinAngle: number;
  contactPoint: THREE.Vector3;
  contactNormal: THREE.Vector3;
}

export interface VehicleInput {
  throttle: number; // -1..1 (negative = reverse)
  brake: number; // 0..1
  steer: number; // -1..1
  handbrake: boolean;
}

/**
 * A real raycast vehicle: one dynamic rigid body plus four suspension raycasts.
 * Each wheel casts down from the chassis, applies a spring+damper suspension force at the
 * contact point, then engine/brake/steering forces are resolved against tire friction.
 * This is the standard arcade-leaning-toward-sim technique used because Rapier's JS bindings
 * do not expose a built-in vehicle controller; it still drives the actual rigid body via forces,
 * never by setting position directly.
 */
export class RaycastVehicle {
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[];
  speedKmh = 0;
  engineRpmFraction = 0; // 0..1, for audio/UI
  fuel: number;
  odometerKm = 0;
  damage = 0; // 0..1

  constructor(
    private world: RAPIER.World,
    readonly config: VehicleConfig,
    startPos: THREE.Vector3,
    startYaw = 0
  ) {
    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), startYaw);
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(startPos.x, startPos.y, startPos.z)
      .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
      .setLinearDamping(0.04)
      .setAngularDamping(0.9)
      .setCcdEnabled(true)
      // Lock pitch/roll (keep yaw free): four independent raycast-suspension springs with no
      // real contact manifold between them are prone to feeding pitch/roll oscillation back into
      // runaway energy gain at a fixed 60Hz timestep. Constraining the chassis to yaw-only is the
      // standard stabilization used by arcade-leaning vehicle physics for exactly this failure
      // mode -- the body is still a real dynamic rigid body driven by real forces, just with two
      // rotational degrees of freedom removed on purpose.
      .enabledRotations(false, true, false);
    this.body = world.createRigidBody(bodyDesc);

    const [w, h, l] = config.bodySize;
    const colDesc = RAPIER.ColliderDesc.cuboid(w / 2, h / 2, l / 2)
      .setDensity(1)
      .setMass(config.mass)
      .setFriction(0.3)
      .setRestitution(0.05);
    world.createCollider(colDesc, this.body);

    const hx = config.track / 2;
    const hz = config.wheelbase / 2;
    const dropY = -(h / 2) + 0.15;
    this.wheels = [
      { localPos: new THREE.Vector3(-hx, dropY, hz), isFront: true, suspensionLength: config.suspensionRestLength, grounded: false, steerAngle: 0, spinAngle: 0, contactPoint: new THREE.Vector3(), contactNormal: new THREE.Vector3(0, 1, 0) },
      { localPos: new THREE.Vector3(hx, dropY, hz), isFront: true, suspensionLength: config.suspensionRestLength, grounded: false, steerAngle: 0, spinAngle: 0, contactPoint: new THREE.Vector3(), contactNormal: new THREE.Vector3(0, 1, 0) },
      { localPos: new THREE.Vector3(-hx, dropY, -hz), isFront: false, suspensionLength: config.suspensionRestLength, grounded: false, steerAngle: 0, spinAngle: 0, contactPoint: new THREE.Vector3(), contactNormal: new THREE.Vector3(0, 1, 0) },
      { localPos: new THREE.Vector3(hx, dropY, -hz), isFront: false, suspensionLength: config.suspensionRestLength, grounded: false, steerAngle: 0, spinAngle: 0, contactPoint: new THREE.Vector3(), contactNormal: new THREE.Vector3(0, 1, 0) }
    ];
    this.fuel = config.fuelCapacity;
  }

  private tmpOrigin = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();

  step(dt: number, input: VehicleInput): void {
    const cfg = this.config;
    const bodyPos = this.body.translation();
    const bodyRot = this.body.rotation();
    const quat = new THREE.Quaternion(bodyRot.x, bodyRot.y, bodyRot.z, bodyRot.w);
    const chassisPos = new THREE.Vector3(bodyPos.x, bodyPos.y, bodyPos.z);

    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);

    const linVel = this.body.linvel();
    const velocity = new THREE.Vector3(linVel.x, linVel.y, linVel.z);
    this.speedKmh = velocity.dot(forward) * 3.6;

    const maxSteer = cfg.steerAngleMax;
    let groundedCount = 0;

    for (const wheel of this.wheels) {
      wheel.steerAngle = wheel.isFront ? input.steer * maxSteer : 0;

      const worldLocal = wheel.localPos.clone().applyQuaternion(quat);
      this.tmpOrigin.copy(chassisPos).add(worldLocal);
      this.tmpDir.set(0, -1, 0).applyQuaternion(quat);

      const maxLen = cfg.suspensionRestLength + cfg.wheelRadius + 0.15;
      const ray = new RAPIER.Ray(this.tmpOrigin, this.tmpDir);
      const hit = this.world.castRay(ray, maxLen, true, undefined, undefined, undefined, this.body);

      if (hit) {
        groundedCount++;
        wheel.grounded = true;
        const hitDist = hit.timeOfImpact;
        const compressed = maxLen - hitDist - cfg.wheelRadius;
        const springLen = THREE.MathUtils.clamp(cfg.suspensionRestLength - compressed, 0, cfg.suspensionRestLength);
        wheel.suspensionLength = springLen;
        wheel.contactPoint.copy(this.tmpOrigin).addScaledVector(this.tmpDir, hitDist);
        wheel.contactNormal.set(0, 1, 0);

        const compressionRatio = (cfg.suspensionRestLength - springLen) / cfg.suspensionRestLength;
        const springForce = compressionRatio * cfg.suspensionStiffness;

        const pointVel = this.pointVelocity(wheel.contactPoint, chassisPos);
        const dampingForce = -pointVel.dot(up) * cfg.suspensionDamping;
        // Hard safety cap: an explicit (non-implicit) spring-damper integrated at a fixed 60Hz
        // timestep can otherwise gain energy on a hard landing and "explode". Capping per-wheel
        // suspension force to a generous multiple of the vehicle's static per-wheel load keeps
        // the stiffness/damping tunable without ever letting one bad frame launch the chassis.
        const maxSuspensionForce = (cfg.mass * 9.81 * 1.8) / 4;
        const suspensionForceMag = THREE.MathUtils.clamp(springForce + dampingForce, 0, maxSuspensionForce);
        const suspensionForce = up.clone().multiplyScalar(suspensionForceMag);
        this.body.addForceAtPoint(suspensionForce, wheel.contactPoint, true);

        // Tire plane basis, accounting for steering on front wheels.
        const wheelForward = forward.clone().applyAxisAngle(up, wheel.steerAngle);
        const wheelRight = right.clone().applyAxisAngle(up, wheel.steerAngle);

        const normalLoad = suspensionForceMag;
        const grip = wheel.isFront ? cfg.tireGripFront : cfg.tireGripRear;

        // Lateral friction: a bounded velocity-proportional damper (NOT a full per-step slip
        // cancellation -- applying F = -m*v/dt to fully zero lateral velocity in one step reacts
        // at the same timescale as the suspension spring and the other three wheels' own
        // corrections, and the off-center application point turns each "correction" partly into
        // extra yaw, feeding a runaway spin/launch loop). A gentle linear damper clamped by the
        // friction circle resists sliding over several frames instead, which is stable at 60Hz.
        const lateralSpeed = pointVel.dot(wheelRight);
        const wheelMassShare = cfg.mass / 4;
        const lateralDampingCoeff = wheelMassShare * 9; // tune grip "feel" via this multiplier
        const maxLateral = normalLoad * grip;
        const lateralForceMag = THREE.MathUtils.clamp(-lateralSpeed * lateralDampingCoeff, -maxLateral, maxLateral);
        const lateralForce = wheelRight.clone().multiplyScalar(lateralForceMag * (input.handbrake && !wheel.isFront ? 0.15 : 1));
        this.body.addForceAtPoint(lateralForce, wheel.contactPoint, true);

        // Longitudinal: engine drive (rear-biased) and braking.
        let longForce = 0;
        const isDriveWheel = true; // all-wheel assist keeps Phase 1 controls forgiving
        if (isDriveWheel && Math.abs(input.throttle) > 0.01 && this.fuel > 0) {
          const speedFrac = THREE.MathUtils.clamp(Math.abs(this.speedKmh) / cfg.maxSpeedKmh, 0, 1);
          const powerCurve = Math.max(0, 1 - Math.pow(speedFrac, 1.6)); // tapers to ~0 at top speed
          longForce += input.throttle * cfg.enginePower * powerCurve * 0.25;
        }
        if (input.brake > 0.01) {
          const brakeDir = -Math.sign(pointVel.dot(wheelForward));
          longForce += brakeDir * cfg.brakeForce * input.brake * 0.25;
        }
        if (input.handbrake && !wheel.isFront) {
          longForce -= pointVel.dot(wheelForward) * cfg.brakeForce * 0.02;
        }
        const longitudinalForce = wheelForward.clone().multiplyScalar(longForce);
        this.body.addForceAtPoint(longitudinalForce, wheel.contactPoint, true);

        wheel.spinAngle += (pointVel.dot(wheelForward) / cfg.wheelRadius) * dt;
      } else {
        wheel.grounded = false;
        wheel.suspensionLength = cfg.suspensionRestLength;
      }
    }

    if (groundedCount > 0 && Math.abs(input.throttle) > 0.01) {
      const distanceKm = (Math.abs(this.speedKmh) * dt) / 3600;
      this.odometerKm += distanceKm;
      this.fuel = Math.max(0, this.fuel - distanceKm * cfg.fuelConsumptionPerKm);
    }
    this.engineRpmFraction = THREE.MathUtils.clamp(Math.abs(this.speedKmh) / cfg.maxSpeedKmh, 0, 1);

    // Safety clamp: a raycast vehicle can spike for one frame if it spawns slightly embedded in
    // terrain or straddles a chunk boundary during streaming. Cap speed rather than let a single
    // bad frame turn into a flung, unrecoverable vehicle.
    const capSpeed = (cfg.maxSpeedKmh / 3.6) * 1.2;
    const v = this.body.linvel();
    const speedSq = v.x * v.x + v.y * v.y + v.z * v.z;
    if (speedSq > capSpeed * capSpeed) {
      const scale = capSpeed / Math.sqrt(speedSq);
      this.body.setLinvel({ x: v.x * scale, y: v.y * scale, z: v.z * scale }, true);
    }
    const av = this.body.angvel();
    const angSpeedSq = av.x * av.x + av.y * av.y + av.z * av.z;
    const capAng = 2.5; // rad/s
    if (angSpeedSq > capAng * capAng) {
      const scale = capAng / Math.sqrt(angSpeedSq);
      this.body.setAngvel({ x: av.x * scale, y: av.y * scale, z: av.z * scale }, true);
    }
  }

  private pointVelocity(point: THREE.Vector3, center: THREE.Vector3): THREE.Vector3 {
    const lin = this.body.linvel();
    const ang = this.body.angvel();
    const r = point.clone().sub(center);
    const angVec = new THREE.Vector3(ang.x, ang.y, ang.z);
    const tangential = angVec.clone().cross(r);
    return new THREE.Vector3(lin.x, lin.y, lin.z).add(tangential);
  }

  position(): THREE.Vector3 {
    const t = this.body.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  quaternion(): THREE.Quaternion {
    const r = this.body.rotation();
    return new THREE.Quaternion(r.x, r.y, r.z, r.w);
  }

  dispose(): void {
    this.world.removeRigidBody(this.body);
  }
}
