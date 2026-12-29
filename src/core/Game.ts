import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Renderer } from '../engine/Renderer';
import { World } from '../world/World';
import { Vehicle } from '../vehicles/Vehicle';
import { PICKUP_TRUCK } from '../vehicles/VehicleConfig';
import { ChaseCamera } from '../camera/ChaseCamera';
import { InputManager } from '../controls/InputManager';
import { TouchControls } from '../controls/TouchControls';
import { MissionManager } from '../missions/MissionManager';
import { Economy } from '../economy/Economy';
import { SaveManager, SAVE_SLOTS, SaveData } from '../save/SaveManager';
import { UIManager } from '../ui/UIManager';
import { Clock } from './Clock';
import { bus } from './EventBus';

type GameState = 'menu' | 'playing' | 'paused';

/** Top-level orchestrator: owns the loop and wires every system together. No system reaches into another directly except through here or the EventBus. */
export class Game {
  private renderer!: Renderer;
  private world!: World;
  private vehicle!: Vehicle;
  private camera!: ChaseCamera;
  private input!: InputManager;
  private touch!: TouchControls;
  private missions!: MissionManager;
  private economy!: Economy;
  private saves = new SaveManager();
  private ui!: UIManager;
  private physics!: RAPIER.World;
  private clock = new Clock();
  private state: GameState = 'menu';
  private autosaveTimer = 0;
  private stuckAirborneTimer = 0;

  constructor(private canvas: HTMLCanvasElement) {}

  async init(): Promise<void> {
    await RAPIER.init();
    this.physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

    this.renderer = new Renderer(this.canvas);
    this.world = new World(this.physics, this.renderer.scene);
    this.missions = new MissionManager(this.world);
    this.economy = new Economy(undefined, this.missions);
    this.ui = new UIManager(this.economy, this.missions, this.world);
    this.input = new InputManager();
    this.touch = new TouchControls(this.input, document.getElementById('ui-root')!);
    this.camera = new ChaseCamera(this.renderer.camera);

    this.input.onCameraToggle = () => this.camera.toggleMode();
    this.input.onPause = () => this.togglePause();

    this.bindCameraLook();
    this.setQualityForDevice();

    const hasSave = await this.saves.hasSave(SAVE_SLOTS.AUTOSAVE);
    this.ui.showMainMenu({
      hasSave: () => hasSave,
      onNewGame: () => this.startNewGame(),
      onContinue: () => this.continueGame(),
      onPlay: () => {},
      onResume: () => this.resume(),
      onQuitToMenu: () => this.returnToMenu()
    });

    requestAnimationFrame(() => this.loop());
  }

  /**
   * Drag anywhere on the game view (not on a HUD/touch-control button) to look around the
   * vehicle while driving; release and the camera eases back to facing forward. Works with
   * touch, mouse and pen via the Pointer Events API so it needs no separate mobile/desktop path.
   */
  private bindCameraLook(): void {
    let activePointerId: number | null = null;
    let lastX = 0;
    const yawPerPixel = 0.0045;

    this.canvas.style.touchAction = 'none';

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.state !== 'playing') return;
      activePointerId = e.pointerId;
      lastX = e.clientX;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      this.camera.addYaw(-dx * yawPerPixel);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      this.camera.releaseDrag();
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  private setQualityForDevice(): void {
    const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
    const mem = (navigator as any).deviceMemory ?? 4;
    if (isMobile && mem <= 4) this.renderer.setQuality('LOW');
    else if (isMobile) this.renderer.setQuality('MEDIUM');
    else this.renderer.setQuality('HIGH');
  }

  /**
   * Casts a real physics ray straight down through the ALREADY-LOADED terrain colliders at
   * (x, z) to find the true collider surface height. We deliberately do not trust the smooth
   * analytic noise function for this (that's only used to place gameplay markers and build the
   * visual mesh) -- the actual Rapier heightfield collider is a faceted, discretized version of
   * that same function, and on a steep slope the two can disagree by more than a meter at any
   * single exact point. Spawning from the analytic height was the root cause of the vehicle
   * ending up stuck floating well above (or, in principle, below) the real ground: physics ran
   * against a surface that silently wasn't where the gameplay code thought it was. Grounding the
   * spawn in a real raycast against the real collider removes that whole class of mismatch.
   * Returns null if the ray finds nothing (e.g. terrain not streamed in yet at this x,z).
   */
  private findGroundY(x: number, z: number, excludeBody?: RAPIER.RigidBody, searchFromY = 400): number | null {
    const origin = { x, y: searchFromY, z };
    const dir = { x: 0, y: -1, z: 0 };
    const ray = new RAPIER.Ray(origin, dir);
    // Must exclude the vehicle's own body once it exists, or a ray cast down through it hits its
    // own roof first and "finds" the car instead of the terrain under it.
    const hit = this.physics.castRay(ray, searchFromY * 2, true, undefined, undefined, undefined, excludeBody);
    if (!hit) return null;
    return origin.y - hit.timeOfImpact;
  }

  private spawnPlayerVehicle(pos: THREE.Vector3, yaw = 0): void {
    // Ground-truth the spawn height against the real collider before the vehicle ever exists,
    // so it can never be created already overlapping (or hovering far above) the terrain.
    const groundY = this.findGroundY(pos.x, pos.z);
    const halfHeight = PICKUP_TRUCK.bodySize[1] / 2;
    const spawnClearance = 0.35; // small gap so it visibly, gently settles rather than spawning already touching
    const correctedPos = pos.clone();
    if (groundY !== null) {
      correctedPos.y = groundY + halfHeight + spawnClearance;
    }
    this.vehicle = new Vehicle(this.physics, this.renderer.scene, PICKUP_TRUCK, correctedPos, yaw);
    this.settleVehicle(groundY, halfHeight);
  }

  /**
   * Runs the vehicle physics silently for a few fixed steps right after spawn (handbrake held,
   * no throttle/steer) so the chassis settles onto the terrain BEFORE the player ever sees or
   * controls it. As a hard safety net -- since a single bad contact-resolution step on spawn can
   * still, in principle, fling the body away from the real ground before it has a chance to
   * settle -- we re-measure the real ground under the vehicle afterwards and, if it isn't
   * resting within tolerance of it, snap it directly onto the measured surface and zero all
   * velocity. This makes "car ends up floating/sunk away from the ground" structurally
   * impossible: whatever happened during the settle steps, the car is placed on real ground
   * before the player ever sees it.
   */
  private settleVehicle(groundYAtSpawn: number | null, halfHeight: number): void {
    const neutralInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
    for (let i = 0; i < 40; i++) {
      this.vehicle.physics.step(this.clock.fixedStep, neutralInput);
      this.physics.step();
      this.vehicle.physics.clampVelocity();
    }
    this.vehicle.physics.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.vehicle.physics.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

    // Safety net: re-measure the ground directly under wherever the vehicle ended up (it may
    // have drifted a little horizontally during settling), and if it isn't resting within a
    // small tolerance of that real surface, snap it there outright.
    const pos = this.vehicle.physics.body.translation();
    const groundNow = this.findGroundY(pos.x, pos.z, this.vehicle.physics.body) ?? groundYAtSpawn;
    if (groundNow !== null) {
      const expectedY = groundNow + halfHeight;
      if (Math.abs(pos.y - expectedY) > 0.15) {
        this.vehicle.physics.body.setTranslation({ x: pos.x, y: expectedY + 0.02, z: pos.z }, true);
        this.vehicle.physics.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.vehicle.physics.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
  }

  /**
   * Generalizes the spawn safety net to the whole map, not just the garage: anywhere the terrain
   * generator's analytic function and the real discretized collider disagree enough (steep,
   * unflattened terrain far from a gameplay location), the vehicle can come to rest -- at very
   * low or zero velocity, exactly like a vehicle resting normally -- without actually being within
   * reach of the real ground, i.e. visibly floating. Rather than try to eliminate every possible
   * terrain mismatch everywhere on an open, procedurally generated map, this watches for that
   * specific signature (resting, but not grounded, for more than a moment) during ordinary play
   * and corrects it the same way the spawn code does: measure the real ground with a physics
   * raycast and place the vehicle on it. This makes "stuck floating" structurally impossible
   * anywhere on the map, not just at spawn.
   */
  private watchForStuckInAir(dt: number): void {
    const body = this.vehicle.physics.body;
    const v = body.linvel();
    const speedSq = v.x * v.x + v.y * v.y + v.z * v.z;
    const resting = speedSq < 0.3 * 0.3; // under ~1 km/h
    if (!this.vehicle.physics.grounded && resting) {
      this.stuckAirborneTimer += dt;
    } else {
      this.stuckAirborneTimer = 0;
    }
    if (this.stuckAirborneTimer > 1.5) {
      const pos = body.translation();
      const groundY = this.findGroundY(pos.x, pos.z, body);
      if (groundY !== null) {
        const halfHeight = this.vehicle.config.bodySize[1] / 2;
        body.setTranslation({ x: pos.x, y: groundY + halfHeight + 0.02, z: pos.z }, true);
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
      this.stuckAirborneTimer = 0;
    }
  }

  private startNewGame(): void {
    const garage = this.world.locations.find((l) => l.id === 'garage_1')!;
    const spawnPos = garage.position.clone().add(new THREE.Vector3(0, 1, 0));
    this.world.update(spawnPos); // stream in the ground chunk BEFORE the vehicle starts simulating
    this.spawnPlayerVehicle(spawnPos);
    this.missions.start('cargo_001');
    this.enterPlayState();
  }

  private async continueGame(): Promise<void> {
    const data = await this.saves.load(SAVE_SLOTS.AUTOSAVE);
    if (!data) { this.startNewGame(); return; }
    this.economy.state = data.economy;
    const pos = new THREE.Vector3(data.playerPosition.x, data.playerPosition.y + 0.5, data.playerPosition.z);
    this.world.update(pos); // stream in the ground chunk BEFORE the vehicle starts simulating
    this.spawnPlayerVehicle(pos, data.playerYaw);
    for (const id of data.completedMissionIds) this.missions.completedIds.add(id);
    const nextMission = this.missions.missions.find((m) => !this.missions.completedIds.has(m.id));
    if (nextMission) this.missions.start(nextMission.id);
    this.enterPlayState();
  }

  private enterPlayState(): void {
    this.state = 'playing';
    this.ui.showHud();
    this.ui.bindHudButtons(() => this.camera.toggleMode(), () => this.togglePause());
    this.clock.reset();
  }

  private togglePause(): void {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.ui.showPause(() => this.resume(), () => this.returnToMenu());
    } else if (this.state === 'paused') {
      this.resume();
    }
  }

  private resume(): void {
    this.state = 'playing';
    this.clock.reset();
  }

  private async returnToMenu(): Promise<void> {
    await this.persist(SAVE_SLOTS.MANUAL_1);
    location.reload(); // simplest reliable way to fully reset world/physics/UI for Phase 1
  }

  private async persist(slot: string): Promise<void> {
    if (!this.vehicle) return;
    const pos = this.vehicle.physics.position();
    const quat = this.vehicle.physics.quaternion();
    const yaw = new THREE.Euler().setFromQuaternion(quat, 'YXZ').y;
    const data: Omit<SaveData, 'version' | 'savedAt'> = {
      playerPosition: { x: pos.x, y: pos.y, z: pos.z },
      playerYaw: yaw,
      selectedVehicleId: this.vehicle.config.id,
      economy: this.economy.state,
      completedMissionIds: Array.from(this.missions.completedIds),
      settings: { quality: this.renderer.quality, cameraMode: this.camera.mode }
    };
    await this.saves.save(slot, data);
  }

  private loop(): void {
    requestAnimationFrame(() => this.loop());

    if (this.state !== 'playing' || !this.vehicle) {
      this.renderer.render();
      return;
    }

    this.clock.tick(
      (dt) => {
        const speed = this.vehicle.physics.speedKmh;
        const vInput = this.input.getVehicleInput(speed);
        this.vehicle.fixedUpdate(dt, vInput);
        this.physics.step();
        this.vehicle.physics.clampVelocity(); // catch a violent contact impulse from this step immediately, not a frame late
        this.watchForStuckInAir(dt);

        this.missions.update(this.vehicle.physics.position());
        this.world.update(this.vehicle.physics.position());

        this.autosaveTimer += dt;
        if (this.autosaveTimer > 20) {
          this.autosaveTimer = 0;
          this.persist(SAVE_SLOTS.AUTOSAVE);
        }
      },
      (alpha) => {
        this.vehicle.render(alpha);
        this.camera.update(this.vehicle.mesh, [this.world.group], 1 / 60);
        this.ui.updateVehicleHud(this.vehicle);
        this.ui.updateObjective();
        const yaw = new THREE.Euler().setFromQuaternion(this.vehicle.mesh.quaternion, 'YXZ').y;
        this.ui.drawMinimap(this.vehicle.mesh.position, yaw);
        this.renderer.render();
      }
    );
  }
}
