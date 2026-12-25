import * as THREE from 'three';

export type QualityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA';

const QUALITY_PRESETS: Record<QualityLevel, { pixelRatioCap: number; shadows: boolean; shadowMapSize: number; fog: boolean }> = {
  LOW: { pixelRatioCap: 1, shadows: false, shadowMapSize: 512, fog: false },
  MEDIUM: { pixelRatioCap: 1.25, shadows: true, shadowMapSize: 1024, fog: true },
  HIGH: { pixelRatioCap: 1.75, shadows: true, shadowMapSize: 2048, fog: true },
  ULTRA: { pixelRatioCap: 2, shadows: true, shadowMapSize: 4096, fog: true }
};

/** Owns the WebGL renderer, scene and main camera. Isolated from game/UI logic. */
export class Renderer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly webgl: THREE.WebGLRenderer;
  readonly sunLight: THREE.DirectionalLight;
  quality: QualityLevel = 'HIGH';

  constructor(canvas: HTMLCanvasElement) {
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.05;

    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 4000);

    this.sunLight = new THREE.DirectionalLight(0xfff2d9, 2.2);
    this.sunLight.position.set(120, 180, 60);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.left = -140;
    this.sunLight.shadow.camera.right = 140;
    this.sunLight.shadow.camera.top = 140;
    this.sunLight.shadow.camera.bottom = -140;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 500;
    this.sunLight.shadow.bias = -0.0015;
    this.scene.add(this.sunLight);
    this.scene.add(new THREE.AmbientLight(0x9fb3c8, 0.6));
    this.scene.add(new THREE.HemisphereLight(0xaecdf2, 0x3a3224, 0.5));

    this.setQuality('HIGH');
    window.addEventListener('resize', () => this.onResize());
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
    const preset = QUALITY_PRESETS[level];
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio, preset.pixelRatioCap));
    this.webgl.shadowMap.enabled = preset.shadows;
    this.webgl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sunLight.castShadow = preset.shadows;
    this.sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    this.sunLight.shadow.map?.dispose();
    (this.sunLight.shadow as any).map = null;
    if (preset.fog) {
      this.scene.fog = new THREE.FogExp2(0xbfd4e8, 0.0016);
    } else {
      this.scene.fog = null;
    }
    this.onResize();
  }

  onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.webgl.setSize(w, h, false);
  }

  render(): void {
    this.webgl.render(this.scene, this.camera);
  }
}
