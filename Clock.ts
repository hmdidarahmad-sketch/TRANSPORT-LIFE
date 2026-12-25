/** Fixed-timestep clock so physics stays stable independent of render framerate, and survives tab suspension. */
export class Clock {
  private last = performance.now();
  private accumulator = 0;
  readonly fixedStep = 1 / 60;
  private readonly maxFrameTime = 0.25; // clamp huge deltas after tab was backgrounded

  tick(onFixedUpdate: (dt: number) => void, onRender: (alpha: number, dt: number) => void): void {
    const now = performance.now();
    let frameTime = (now - this.last) / 1000;
    this.last = now;
    if (frameTime > this.maxFrameTime) frameTime = this.maxFrameTime;

    this.accumulator += frameTime;
    while (this.accumulator >= this.fixedStep) {
      onFixedUpdate(this.fixedStep);
      this.accumulator -= this.fixedStep;
    }
    const alpha = this.accumulator / this.fixedStep;
    onRender(alpha, frameTime);
  }

  reset(): void {
    this.last = performance.now();
    this.accumulator = 0;
  }
}
