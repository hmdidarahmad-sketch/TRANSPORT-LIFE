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
 * A real dynamic-rigid-body vehicle, driven by real forces/torques -- but unlike a classic
 * four-wheel raycast suspension, "staying on the ground" is handled by Rapier's own, battle
 * tested contact/friction solver (the chassis collider directly touches the terrain), not by a
 * hand-rolled spring-damper. An earlier version used four independent raycast suspensions with
 * custom spring/damper forces; across repeated real-device testing it kept finding ways to
 * destabilize (launching into the air, floating and spinning) because four uncoordinated
 * explicit springs integrated at a fixed 60Hz timestep are a genuinely hard thing to keep stable
 * across every device's frame timing. Handing "resting on the ground" to Rapier's own solver
 * removes that whole failure class; engine/steering/braking are still applied as real forces and
 * torques on a real dynamic body, so this is still simulated, not scripted, movement. The wheel
 * meshes are still driven from real contact/grounded state for their rotation and steer angle --
 * they're just no longer separate physics springs.
 */
export class RaycastVehicle {
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[];
  speedKmh = 0;
  engineRpmFraction = 0; // 0..1, for audio/UI
  fuel: number;
  odometerKm = 0;
  damage = 0; // 0..1
  grounded = false;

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
      .setLinearDamping(0.3)
      .setAngularDamping(2.0)
      .setCcdEnabled(true)
      // Lock pitch/roll (keep yaw free): a box resting on an uneven heightfield with full
      // rotation can rock/tip, which is its own source of instability for an arcade vehicle.
      // Yaw-only is the standard stabilization used by arcade-leaning vehicle physics.
      .enabledRotations(false, true, false);
    this.body = world.createRigidBody(bodyDesc);

    const [w, h, l] = config.bodySize;
    // Friction here is chassis-vs-ground contact friction, not tire grip (engine/brake/steer are
    // all applied directly as forces/torques on the body, independent of this). A high value
    // (the original 1.4, combined with the terrain's 0.9) raises max static friction (mu * normal
    // force) above the engine's forward force entirely -- Rapier's own contact solver then holds
    // the chassis perfectly still against the applied engine force, exactly as if the handbrake
    // were welded on, regardless of how much throttle force is applied. A lower value still keeps
    // the vehicle from endlessly sliding at rest on a slope, without fighting propulsion.
    const colDesc = RAPIER.ColliderDesc.cuboid(w / 2, h / 2, l / 2)
      .setDensity(1)
      .setMass(config.mass)
      .setFriction(0.1)
      .setRestitution(0);
    world.createCollider(colDesc, this.body);

    // Wheels are now visual-only (position/spin/steer for the mesh); Rapier's contact solver on
    // the chassis collider itself is what keeps the vehicle on the ground.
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
    // CRITICAL: Rapier accumulates forces/torques added via addForce/addTorque across steps --
    // it does not clear them automatically after world.step() the way some physics engines do.
    // Without resetting them here, every call below adds ON TOP OF whatever was already queued,
    // so the *applied* force grows by one engine-force's worth every single frame: frame 1 applies
    // F, frame 2 applies 2F, frame 3 applies 3F, and so on, giving quadratic (not linear) velocity
    // growth. That single missing reset is what was behind the vehicle rocketing to top speed
    // within a fraction of a second regardless of how low enginePower was tuned, and very likely
    // explains a good share of the explosive/unstable behavior seen in earlier iterations of this
    // vehicle's physics too. Clearing both at the start of every step makes this frame's forces
    // exactly this frame's forces, nothing carried over.
    this.body.resetForces(true);
    this.body.resetTorques(true);

    const cfg = this.config;
    const bodyPos = this.body.translation();
    const bodyRot = this.body.rotation();
    const quat = new THREE.Quaternion(bodyRot.x, bodyRot.y, bodyRot.z, bodyRot.w);
    const chassisPos = new THREE.Vector3(bodyPos.x, bodyPos.y, bodyPos.z);

    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);

    const linVel = this.body.linvel();
    const velocity = new THREE.Vector3(linVel.x, linVel.y, linVel.z);
    this.speedKmh = velocity.dot(forward) * 3.6;

    // Single ground-check raycast from the chassis center, just to gate engine/steering input
    // (no throttle while airborne) and to drive the visual wheel spin/steer -- not to hold the
    // vehicle up; that job belongs to Rapier's own contact solver on the chassis collider.
    this.tmpOrigin.copy(chassisPos);
    this.tmpDir.set(0, -1, 0);
    const groundCheckLen = cfg.bodySize[1] / 2 + 0.25;
    const ray = new RAPIER.Ray(this.tmpOrigin, this.tmpDir);
    const hit = this.world.castRay(ray, groundCheckLen, true, undefined, undefined, undefined, this.body);
    this.grounded = hit !== null;
    for (const wheel of this.wheels) {
      wheel.grounded = this.grounded;
      wheel.steerAngle = wheel.isFront ? input.steer * cfg.steerAngleMax : 0;
    }

    const maxSteer = cfg.steerAngleMax;

    // Engine: forward force along the chassis's own forward axis, applied at the center of mass
    // (no off-center application point, so it can't inject unwanted torque on its own).
    if (this.grounded && Math.abs(input.throttle) > 0.01 && this.fuel > 0) {
      const speedFrac = THREE.MathUtils.clamp(Math.abs(this.speedKmh) / cfg.maxSpeedKmh, 0, 1);
      const powerCurve = Math.max(0, 1 - Math.pow(speedFrac, 1.6)); // tapers to ~0 at top speed
      const engineForce = forward.clone().multiplyScalar(input.throttle * cfg.enginePower * powerCurve);
      this.body.addForce(engineForce, true);

      const distanceKm = (Math.abs(this.speedKmh) * dt) / 3600;
      this.odometerKm += distanceKm;
      this.fuel = Math.max(0, this.fuel - distanceKm * cfg.fuelConsumptionPerKm);
    }

    // Braking: oppose the current forward velocity component.
    if (this.grounded && input.brake > 0.01) {
      const forwardSpeed = velocity.dot(forward);
      const brakeDir = -Math.sign(forwardSpeed);
      const brakeForce = forward.clone().multiplyScalar(brakeDir * cfg.brakeForce * input.brake);
      this.body.addForce(brakeForce, true);
    }

    // Handbrake: a strong, speed-proportional drag (simple "locked rear wheels" approximation).
    if (this.grounded && input.handbrake) {
      const dragForce = velocity.clone().multiplyScalar(-cfg.brakeForce * 0.08);
      this.body.addForce(dragForce, true);
    }

    // Steering: yaw torque, scaled by how fast the car is actually moving (no spinning in place,
    // and a gentle cap so a full steering input at speed can't itself cause a wild spin).
    if (this.grounded && Math.abs(input.steer) > 0.01) {
      const speedForSteer = THREE.MathUtils.clamp(Math.abs(this.speedKmh) / 25, 0, 1); // ramps in over ~0-25km/h
      const steerTorqueGain = 3200;
      const yawTorque = -input.steer * steerTorqueGain * speedForSteer * Math.sign(this.speedKmh || 1);
      this.body.addTorque({ x: 0, y: yawTorque, z: 0 }, true);
    }

    // Visual-only wheel spin, derived from real forward speed (not itself a physics input).
    for (const wheel of this.wheels) {
      wheel.spinAngle += (velocity.dot(forward) / cfg.wheelRadius) * dt;
      wheel.suspensionLength = cfg.suspensionRestLength;
    }

    this.engineRpmFraction = THREE.MathUtils.clamp(Math.abs(this.speedKmh) / cfg.maxSpeedKmh, 0, 1);

    this.clampVelocity();
    void maxSteer; // steerAngle above already applies the max-angle scaling for the wheel visuals
  }

  /**
   * Safety clamp: defense-in-depth against any single bad frame (a hard landing at speed on
   * steep terrain, a chunk-boundary streaming hiccup, a contact-resolution impulse from Rapier's
   * own solver) turning into an unrecoverable launch. Called both before AND after Rapier's own
   * world.step() each frame -- a violent single-step contact impulse is produced INSIDE
   * world.step() itself, so a clamp that only runs before it would not catch that frame's launch
   * until a full frame late (by which point the chassis may already have moved a meaningful
   * distance). Running it again immediately after the physics step closes that gap. Vertical
   * speed is capped more tightly than horizontal: ordinary driving rarely needs much vertical
   * velocity, so a large vy is almost always a bad contact resolving violently, not legitimate
   * play, and is worth clamping hard.
   */
  clampVelocity(): void {
    const cfg = this.config;
    const capSpeed = (cfg.maxSpeedKmh / 3.6) * 1.2;
    const capVy = 4; // m/s -- generous for a jump/bump, far below a launch
    const v = this.body.linvel();
    let { x, y, z } = v;
    if (Math.abs(y) > capVy) y = Math.sign(y) * capVy;
    const horizSpeedSq = x * x + z * z;
    const capHoriz = capSpeed;
    if (horizSpeedSq > capHoriz * capHoriz) {
      const scale = capHoriz / Math.sqrt(horizSpeedSq);
      x *= scale;
      z *= scale;
    }
    if (x !== v.x || y !== v.y || z !== v.z) {
      this.body.setLinvel({ x, y, z }, true);
    }
    const av = this.body.angvel();
    const angSpeedSq = av.x * av.x + av.y * av.y + av.z * av.z;
    const capAng = 2.0; // rad/s
    if (angSpeedSq > capAng * capAng) {
      const scale = capAng / Math.sqrt(angSpeedSq);
      this.body.setAngvel({ x: av.x * scale, y: av.y * scale, z: av.z * scale }, true);
    }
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
