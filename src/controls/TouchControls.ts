import { InputManager } from './InputManager';

/** Virtual steering wheel + accelerator/brake/handbrake/camera buttons for Android/touch play. */
export class TouchControls {
  readonly root: HTMLDivElement;
  private steerValue = 0;
  private steerActive = false;
  private steerKnob: HTMLDivElement;
  private steerBase: HTMLDivElement;

  constructor(private input: InputManager, container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch-controls';
    this.root.innerHTML = `
      <div class="touch-steer-base" id="steerBase">
        <div class="touch-steer-knob" id="steerKnob"></div>
      </div>
      <div class="touch-pedals">
        <button class="touch-btn brake" id="btnBrake">BRAKE</button>
        <button class="touch-btn gas" id="btnGas">GAS</button>
      </div>
      <div class="touch-aux">
        <button class="touch-btn small" id="btnHandbrake">HB</button>
        <button class="touch-btn small" id="btnReverse">R</button>
        <button class="touch-btn small" id="btnCamera">CAM</button>
        <button class="touch-btn small" id="btnPause">⏸</button>
      </div>
    `;
    container.appendChild(this.root);

    this.steerBase = this.root.querySelector('#steerBase')!;
    this.steerKnob = this.root.querySelector('#steerKnob')!;
    this.bindSteering();
    this.bindButton('#btnGas', (held) => (input.touchThrottle = held ? 1 : (input.touchThrottle < 0 ? input.touchThrottle : 0)));
    this.bindButton('#btnBrake', (held) => (input.touchBrake = held ? 1 : 0));
    this.bindButton('#btnReverse', (held) => (input.touchThrottle = held ? -1 : (input.touchThrottle > 0 ? input.touchThrottle : 0)));
    this.bindButton('#btnHandbrake', (held) => (input.touchHandbrake = held));
    this.bindButton('#btnCamera', (held) => held && input.onCameraToggle?.());
    this.bindButton('#btnPause', (held) => held && input.onPause?.());

    input.setTouchActive(this.isTouchDevice());
    if (!this.isTouchDevice()) this.root.style.display = 'none';
  }

  private isTouchDevice(): boolean {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  }

  private bindButton(selector: string, onChange: (held: boolean) => void): void {
    const el = this.root.querySelector(selector) as HTMLButtonElement;
    const down = (e: Event) => { e.preventDefault(); onChange(true); };
    const up = (e: Event) => { e.preventDefault(); onChange(false); };
    el.addEventListener('touchstart', down, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    el.addEventListener('mousedown', down);
    window.addEventListener('mouseup', up);
  }

  private bindSteering(): void {
    const baseRect = () => this.steerBase.getBoundingClientRect();
    const setKnob = (dx: number) => {
      const clamped = Math.max(-1, Math.min(1, dx));
      this.steerValue = clamped;
      this.input.touchSteer = clamped;
      this.steerKnob.style.transform = `translateX(${clamped * 38}px)`;
    };
    const reset = () => { this.steerActive = false; setKnob(0); };

    const onMove = (clientX: number) => {
      if (!this.steerActive) return;
      const rect = baseRect();
      const center = rect.left + rect.width / 2;
      setKnob((clientX - center) / (rect.width / 2));
    };

    this.steerBase.addEventListener('touchstart', (e) => { e.preventDefault(); this.steerActive = true; onMove(e.touches[0].clientX); }, { passive: false });
    this.steerBase.addEventListener('touchmove', (e) => { e.preventDefault(); onMove(e.touches[0].clientX); }, { passive: false });
    this.steerBase.addEventListener('touchend', reset);
    this.steerBase.addEventListener('touchcancel', reset);

    this.steerBase.addEventListener('mousedown', (e) => { this.steerActive = true; onMove(e.clientX); });
    window.addEventListener('mousemove', (e) => onMove(e.clientX));
    window.addEventListener('mouseup', reset);
  }
}
