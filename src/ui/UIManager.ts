import { bus } from '../core/EventBus';
import { Economy } from '../economy/Economy';
import { MissionManager } from '../missions/MissionManager';
import { Vehicle } from '../vehicles/Vehicle';
import { World } from '../world/World';
import * as THREE from 'three';

export interface UICallbacks {
  onNewGame: () => void;
  onContinue: () => void;
  onPlay: () => void;
  onResume: () => void;
  onQuitToMenu: () => void;
  hasSave: () => boolean;
}

/** All DOM-based UI: main menu, HUD, pause overlay, toasts. Kept separate from render/game loop. */
export class UIManager {
  private root = document.getElementById('ui-root')!;
  private menuEl: HTMLDivElement | null = null;
  private hudEl: HTMLDivElement | null = null;
  private pauseEl: HTMLDivElement | null = null;
  private minimapCtx: CanvasRenderingContext2D | null = null;

  constructor(private economy: Economy, private missions: MissionManager, private world: World) {
    bus.on('economy:changed', () => this.refreshHudStats());
    bus.on('mission:completed', (payload: any) => this.showToast(`Mission complete: +$${payload.def.reward}`));
    bus.on('mission:pickup', (def: any) => this.showToast(`Picked up cargo for ${def.name}`));
  }

  showMainMenu(cb: UICallbacks): void {
    this.hideAll();
    const el = document.createElement('div');
    el.className = 'menu-screen';
    el.innerHTML = `
      <div class="menu-title">TRANSPORT LIFE 3D</div>
      <div class="menu-subtitle">Open-World Transport Simulator — Phase 1</div>
      <div class="menu-buttons">
        ${cb.hasSave() ? '<button class="menu-btn primary" id="btnContinue">Continue</button>' : ''}
        <button class="menu-btn" id="btnNewGame">New Game</button>
        <button class="menu-btn" id="btnSettings">Settings</button>
      </div>
    `;
    this.root.appendChild(el);
    this.menuEl = el;
    el.querySelector('#btnContinue')?.addEventListener('click', cb.onContinue);
    el.querySelector('#btnNewGame')?.addEventListener('click', cb.onNewGame);
    el.querySelector('#btnSettings')?.addEventListener('click', () => this.showToast('Settings: graphics quality auto-selected for this device.'));
  }

  showHud(): void {
    this.hideAll();
    const el = document.createElement('div');
    el.className = 'hud';
    el.innerHTML = `
      <div class="hud-top-left" id="hudStats"></div>
      <div class="hud-top-right">
        <button class="hud-icon-btn" id="hudCamera">📷</button>
        <button class="hud-icon-btn" id="hudPause">⏸</button>
      </div>
      <div class="hud-objective" id="hudObjective">Free roam</div>
      <div class="hud-speedo">
        <div class="value" id="hudSpeed">0</div>
        <div class="unit">km/h</div>
        <div class="hud-fuel-bar"><div class="hud-fuel-fill" id="hudFuel" style="width:100%"></div></div>
        <div class="hud-damage-bar"><div class="hud-damage-fill" id="hudDamage" style="width:0%"></div></div>
      </div>
      <div class="hud-minimap"><canvas id="hudMinimap" width="110" height="110"></canvas></div>
    `;
    this.root.appendChild(el);
    this.hudEl = el;
    this.minimapCtx = (el.querySelector('#hudMinimap') as HTMLCanvasElement).getContext('2d');
    this.refreshHudStats();
  }

  bindHudButtons(onCamera: () => void, onPause: () => void): void {
    this.hudEl?.querySelector('#hudCamera')?.addEventListener('click', onCamera);
    this.hudEl?.querySelector('#hudPause')?.addEventListener('click', onPause);
  }

  private refreshHudStats(): void {
    const stats = this.hudEl?.querySelector('#hudStats');
    if (stats) stats.innerHTML = `💰 $${Math.floor(this.economy.state.currency)}<br/>XP ${this.economy.state.xp}`;
  }

  updateVehicleHud(vehicle: Vehicle): void {
    if (!this.hudEl) return;
    const speedEl = this.hudEl.querySelector('#hudSpeed');
    if (speedEl) speedEl.textContent = Math.abs(Math.round(vehicle.physics.speedKmh)).toString();
    const fuelEl = this.hudEl.querySelector('#hudFuel') as HTMLDivElement;
    if (fuelEl) fuelEl.style.width = `${(vehicle.physics.fuel / vehicle.config.fuelCapacity) * 100}%`;
    const dmgEl = this.hudEl.querySelector('#hudDamage') as HTMLDivElement;
    if (dmgEl) dmgEl.style.width = `${vehicle.physics.damage * 100}%`;
  }

  updateObjective(): void {
    const objEl = this.hudEl?.querySelector('#hudObjective');
    if (!objEl) return;
    const def = this.missions.getActiveDef();
    if (!def) { objEl.textContent = 'Free roam — no active mission'; return; }
    const stage = this.missions.active?.stage;
    objEl.textContent = stage === 'to_pickup' ? `${def.name}: head to pickup` : `${def.name}: deliver to destination`;
  }

  drawMinimap(vehiclePos: THREE.Vector3, vehicleYaw: number): void {
    if (!this.minimapCtx) return;
    const ctx = this.minimapCtx;
    const size = 110;
    const scale = 0.35;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(-vehicleYaw);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    for (const seg of this.world.roads.segments) {
      ctx.beginPath();
      ctx.moveTo((seg.from.x - vehiclePos.x) * scale, (seg.from.y - vehiclePos.z) * scale);
      ctx.lineTo((seg.to.x - vehiclePos.x) * scale, (seg.to.y - vehiclePos.z) * scale);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffd27a';
    for (const loc of this.world.locations) {
      ctx.beginPath();
      ctx.arc((loc.position.x - vehiclePos.x) * scale, (loc.position.z - vehiclePos.z) * scale, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#4fd1ff';
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2 - 6);
    ctx.lineTo(size / 2 - 5, size / 2 + 5);
    ctx.lineTo(size / 2 + 5, size / 2 + 5);
    ctx.fill();
  }

  showPause(onResume: () => void, onQuit: () => void): void {
    const el = document.createElement('div');
    el.className = 'pause-overlay';
    el.innerHTML = `
      <div class="menu-buttons">
        <div class="menu-title" style="font-size:1.6rem">Paused</div>
        <button class="menu-btn primary" id="btnResume">Resume</button>
        <button class="menu-btn" id="btnQuit">Quit to Menu</button>
      </div>
    `;
    this.root.appendChild(el);
    this.pauseEl = el;
    el.querySelector('#btnResume')?.addEventListener('click', () => { this.hidePause(); onResume(); });
    el.querySelector('#btnQuit')?.addEventListener('click', () => { this.hidePause(); onQuit(); });
  }

  hidePause(): void {
    this.pauseEl?.remove();
    this.pauseEl = null;
  }

  showToast(message: string): void {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    this.root.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  private hideAll(): void {
    this.menuEl?.remove(); this.menuEl = null;
    this.hudEl?.remove(); this.hudEl = null;
  }
}
