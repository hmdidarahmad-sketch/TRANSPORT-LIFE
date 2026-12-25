import { VehicleInput } from '../vehiclePhysics/RaycastVehicle';

/** Reads keyboard state and exposes it as a normalized VehicleInput, plus discrete action keys. */
export class InputManager {
  private keys = new Set<string>();
  onCameraToggle: (() => void) | null = null;
  onPause: (() => void) | null = null;

  // Touch overrides: when set (by TouchControls), these take priority over keyboard axes.
  touchThrottle = 0;
  touchBrake = 0;
  touchSteer = 0;
  touchHandbrake = false;
  private touchActive = false;

  constructor() {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.keys.add(e.code);
    if (e.code === 'KeyC') this.onCameraToggle?.();
    if (e.code === 'Escape') this.onPause?.();
  }

  setTouchActive(active: boolean): void {
    this.touchActive = active;
  }

  /**
   * `currentSpeedKmh` (signed, +forward) lets S/ArrowDown double as brake-while-moving-forward
   * and reverse-once-stopped, matching the spec's "S = Brake / Reverse" control.
   */
  getVehicleInput(currentSpeedKmh = 0): VehicleInput {
    if (this.touchActive) {
      return {
        throttle: this.touchThrottle,
        brake: this.touchBrake,
        steer: this.touchSteer,
        handbrake: this.touchHandbrake
      };
    }
    const accelerate = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const decelerate = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    let throttle = 0;
    let brake = 0;
    if (accelerate) throttle += 1;
    if (decelerate) {
      if (currentSpeedKmh > 1.5) brake = 1;
      else throttle -= 1;
    }
    let steer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    const handbrake = this.keys.has('Space');
    return { throttle, brake, steer, handbrake };
  }
}
