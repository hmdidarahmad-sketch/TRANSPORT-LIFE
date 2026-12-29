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
    // Cap how many fixed steps we'll run back-to-back to catch up after a stall (a slow/blocked
    // render, a GPU readback stall, a backgrounded tab resuming). Without this, a long real-world
    // gap can replay a burst of physics steps in one go -- each individually correct, but their
    // cumulative effect (several engine-force ticks landing before a single render/clamp check)
    // can look like a sudden launch. Dropping the excess instead of simulating it is the standard
    // fixed-timestep safeguard; losing a fraction of a second of simulated time after a real stall
    // is unnoticeable and far safer than replaying it all at once.
    const maxStepsPerTick = 6;
    let steps = 0;
    while (this.accumulator >= this.fixedStep && steps < maxStepsPerTick) {
      onFixedUpdate(this.fixedStep);
      this.accumulator -= this.fixedStep;
      steps++;
    }
    if (this.accumulator >= this.fixedStep) this.accumulator = 0; // drop any remaining backlog
    const alpha = this.accumulator / this.fixedStep;
    onRender(alpha, frameTime);
  }

  reset(): void {
    this.last = performance.now();
    this.accumulator = 0;
  }
}
