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

  private setQualityForDevice(): void {
    const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
    const mem = (navigator as any).deviceMemory ?? 4;
    if (isMobile && mem <= 4) this.renderer.setQuality('LOW');
    else if (isMobile) this.renderer.setQuality('MEDIUM');
    else this.renderer.setQuality('HIGH');
  }

  private spawnPlayerVehicle(pos: THREE.Vector3, yaw = 0): void {
    this.vehicle = new Vehicle(this.physics, this.renderer.scene, PICKUP_TRUCK, pos, yaw);
    this.settleVehicle();
  }

  /**
   * Runs the suspension physics silently for a few fixed steps right after spawn (with no
   * input, handbrake held) so the chassis settles onto the terrain BEFORE the player ever sees
   * or controls it, then hard-resets velocity to zero. This absorbs any first-frame transient
   * (a cold Rapier broadphase, a long asset-load pause before the first real frame on a phone,
   * suspension finding its rest length) so the player never sees or feels it.
   */
  private settleVehicle(): void {
    const neutralInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
    for (let i = 0; i < 40; i++) {
      this.vehicle.physics.step(this.clock.fixedStep, neutralInput);
      this.physics.step();
    }
    this.vehicle.physics.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.vehicle.physics.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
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
