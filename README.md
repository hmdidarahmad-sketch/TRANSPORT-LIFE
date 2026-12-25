# Transport Life 3D — Phase 1 (Playable Foundation)

A realistic open-world transport simulator built with **Three.js + TypeScript + Vite + Rapier
physics**, targeting desktop and Android browsers with a clear path to a packaged Android app.

This is **Phase 1** of the project brief: a genuinely playable foundation, not a tech demo.
Later phases (more terrain, more vehicles, traffic, weather/day-night, deeper economy) build on
top of this architecture without rewriting it.

## Run it

```bash
npm install
npm run dev       # local dev server with hot reload
npm run build     # production build -> dist/
npm run preview   # serve the production build locally
```

Open the dev server URL in a desktop browser, or on an Android phone's browser on the same
network (use your machine's LAN IP, e.g. `http://192.168.x.x:5173`). The game auto-detects touch
devices and switches to on-screen controls (virtual steering wheel, gas/brake, handbrake, camera,
pause).

## What's implemented (Phase 1 checklist from the brief)

- **Engine**: Three.js renderer with PBR materials, shadows, ACES tone mapping, quality presets
  (LOW/MEDIUM/HIGH/ULTRA) auto-selected by device.
- **World**: procedurally generated open-world terrain (fBm noise, real elevation), streamed in
  128m chunks around the player (chunks outside a radius are disposed — not one giant mesh), a
  data-driven road network that flattens/blends the terrain under it, and named gameplay
  locations (warehouse, city depot, fuel station, garage).
- **Vehicle physics**: a real raycast vehicle on a dynamic Rapier rigid body — four suspension
  raycasts with spring/damper forces, engine/brake/handbrake forces, and a friction-circle tire
  model. Not a kinematic/position-hack vehicle. (Rapier's JS bindings don't expose a built-in
  vehicle controller, so this is the standard technique used in production raycast-vehicle
  implementations elsewhere.) Pitch/roll are constrained (yaw-free) for stability — a common
  arcade-vehicle stabilization choice; see "Known limitations" below.
- **Camera**: smooth third-person chase camera with obstacle-aware pull-in, and a first-person
  cockpit mode (toggle with `C`).
- **Controls**: full desktop keyboard mapping from the brief (WASD/arrows, Space handbrake, C
  camera, Escape pause) and Android touch controls (virtual steering, gas/brake, handbrake,
  reverse, camera, pause) — landscape-oriented.
- **Missions**: a data-driven mission system (`src/missions/missions.json`) with a real state
  machine — completion is driven by actual proximity to the real pickup/destination world
  locations each frame, not a UI button.
- **Economy**: wallet, mission rewards paid exactly once (guarded against double payment),
  vehicle ownership scaffold for future purchases/upgrades.
- **Save/Load**: IndexedDB persistence (not just localStorage) with autosave (every 20s),
  continue-from-menu, and basic save validation.
- **HUD/Menu**: main menu (New Game / Continue), speedometer, fuel and damage bars, mission
  objective readout, mini-map, pause menu.
- **PWA**: installable on Android (manifest + service worker via `vite-plugin-pwa`).

## Project structure

```
src/
  core/        Game orchestrator, event bus, fixed-timestep clock
  engine/      Renderer (Three.js scene/camera/lighting/quality)
  world/       Noise, road network, terrain chunk streaming
  vehicles/    Vehicle config data + mesh/visual wrapper
  vehiclePhysics/  Raycast vehicle physics (Rapier)
  camera/      Chase/cockpit camera
  controls/    Keyboard input + Android touch controls
  missions/    Mission data + state machine
  economy/     Wallet, rewards, vehicle ownership
  save/        IndexedDB save manager
  ui/          DOM-based menu/HUD/styles
```

Each system only talks to others through `Game.ts` or the `EventBus` — no system reaches directly
into another's internals, so new vehicles, missions, or UI screens can be added without touching
the engine/physics/world code.

## Testing performed

- `npx tsc -b` — zero type errors.
- `npx vite build` — clean production build (see bundle sizes above; `three` and
  `@dimforge/rapier3d-compat` are split into their own chunks).
- Headless Chrome smoke tests (software WebGL via SwiftShader/ANGLE): app boots, main menu
  renders, "New Game" spawns the vehicle and HUD, mission objective updates, throttle/steer input
  reaches the physics layer, and the vehicle drives under its own (real, force-based) physics for
  20+ seconds with zero console errors and no instability.
- Found and fixed a real suspension/tire-model instability during testing (an overly aggressive
  "cancel all slip in one step" friction model was feeding energy back into the chassis through
  the suspension forces and could launch the vehicle). Replaced with a bounded, velocity-
  proportional friction model plus hard safety caps on suspension force and velocity — see
  `src/vehiclePhysics/RaycastVehicle.ts` for the reasoning in comments.

## Known limitations / honest status (per the brief's "completed vs incomplete" requirement)

**Completed and working:**
- Core loop: menu → drive → mission → reward → save, round-trip.
- Real physics-driven vehicle (not animation/position tricks).
- Chunked terrain streaming, road-aware terrain flattening.
- Desktop + Android touch controls.
- IndexedDB save/load + autosave.

**Incomplete (intentionally deferred to later phases, per the brief's own phase plan):**
- Only one vehicle (Pickup Truck) and one mission are wired up; the mission/vehicle *systems* are
  data-driven and ready for more entries in `missions.json` / `VehicleConfig.ts`.
- No traffic AI, no day/night or weather yet (Phases 2–5 in the brief).
- Garage/world-map screens are referenced in the UI architecture but not yet built out as full
  screens (only the main menu, HUD and pause screen are implemented).
- Vehicle chassis pitch/roll is locked for stability (see above) — a deliberate trade-off for a
  stable Phase 1; revisiting this (e.g. with sub-stepped physics or a softer, re-tuned
  spring/damper) is a good Phase 2/6 task if full body roll becomes a priority.
- No audio yet.
- Procedural low-poly vehicle/prop models (no imported 3D assets) — swapping in real models later
  doesn't require changing any engine/physics code.

## Path to a standalone Android APK (per the brief's requirement to document this, not claim it)

This build is a PWA today (installable from the browser, works offline for cached assets). It is
**not** a native APK. To get a real APK:

1. `npm install @capacitor/core @capacitor/android`
2. `npx cap init "Transport Life 3D" com.yourstudio.transportlife3d`
3. `npm run build` (produces `dist/`)
4. `npx cap add android` then `npx cap copy android`
5. Open the generated `android/` project in Android Studio to build/sign the APK.

The project is already structured for this (`src/mobile/` is reserved for any Capacitor-specific
glue code, and all rendering/input code is framework-agnostic WebGL/DOM, not reliant on any
browser-only API).
