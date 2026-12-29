import * as THREE from 'three';

export type CameraMode = 'chase' | 'cockpit';

/**
 * Smooth third-person chase camera with a first-person fallback. Keeps a simple
 * ray-based collision check so the camera doesn't clip through terrain/vehicle.
 */
export class ChaseCamera {
  mode: CameraMode = 'chase';
  private currentPos = new THREE.Vector3();
  private currentLookAt = new THREE.Vector3();
  private initialized = false;
  distance = 8;
  height = 3.2;
  private raycaster = new THREE.Raycaster();

  /** Free-look yaw the player drags in, in radians, relative to the vehicle's own heading. */
  private yawOffset = 0;
  private dragging = false;

  constructor(private camera: THREE.PerspectiveCamera) {}

  toggleMode(): void {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
  }

  /** Called continuously while the player drags on the screen to look around the vehicle. */
  addYaw(deltaRadians: number): void {
    this.dragging = true;
    this.yawOffset += deltaRadians;
    const maxYaw = Math.PI * 0.85; // allow nearly looking backward, but keep forward dominant
    this.yawOffset = THREE.MathUtils.clamp(this.yawOffset, -maxYaw, maxYaw);
  }

  /** Called when the player lifts their finger/mouse so the look drifts back to facing forward. */
  releaseDrag(): void {
    this.dragging = false;
  }

  update(target: THREE.Object3D, obstacles: THREE.Object3D[], dt: number): void {
    const targetPos = new THREE.Vector3();
    target.getWorldPosition(targetPos);

    if (!this.dragging && Math.abs(this.yawOffset) > 0.0005) {
      const recenterLerp = 1 - Math.pow(0.0005, dt);
      this.yawOffset = THREE.MathUtils.lerp(this.yawOffset, 0, recenterLerp);
    } else if (!this.dragging) {
      this.yawOffset = 0;
    }

    const lookQuat = this.yawOffset !== 0
      ? target.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yawOffset))
      : target.quaternion;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(lookQuat);

    if (this.mode === 'cockpit') {
      const headPos = targetPos.clone().add(new THREE.Vector3(0, 1.3, 0.4).applyQuaternion(target.quaternion));
      this.camera.position.copy(headPos);
      const lookTarget = headPos.clone().add(forward.multiplyScalar(-1));
      this.camera.lookAt(lookTarget);
      return;
    }

    let desiredPos = targetPos.clone()
      .add(forward.clone().multiplyScalar(this.distance))
      .add(new THREE.Vector3(0, this.height, 0));

    // Pull the camera closer if something solid is between it and the car.
    const toCam = desiredPos.clone().sub(targetPos);
    const dist = toCam.length();
    if (dist > 0.01 && obstacles.length) {
      this.raycaster.set(targetPos.clone().add(new THREE.Vector3(0, 1, 0)), toCam.clone().normalize());
      this.raycaster.far = dist;
      const hits = this.raycaster.intersectObjects(obstacles, true);
      if (hits.length > 0 && hits[0].distance < dist) {
        desiredPos = targetPos.clone().add(toCam.normalize().multiplyScalar(Math.max(hits[0].distance - 0.5, 2)));
      }
    }

    if (!this.initialized) {
      this.currentPos.copy(desiredPos);
      this.currentLookAt.copy(targetPos);
      this.initialized = true;
    }

    const posLerp = 1 - Math.pow(0.001, dt);
    this.currentPos.lerp(desiredPos, posLerp);
    this.currentLookAt.lerp(targetPos.clone().add(new THREE.Vector3(0, 1, 0)), posLerp);

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
  }
}
