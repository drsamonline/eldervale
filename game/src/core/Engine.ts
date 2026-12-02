import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type Quality = 'low' | 'medium' | 'high';

/** Cheap radial darkening applied before tone mapping. */
const VignetteShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    darkness: { value: 0.55 },
    softness: { value: 0.55 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float darkness;
    uniform float softness;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      // Distance from centre, normalised so corners are ~0.7.
      float d = length(vUv - vec2(0.5)) * 1.42;
      float vig = smoothstep(0.95, softness, d);
      texel.rgb *= mix(1.0 - darkness, 1.0, vig);
      gl_FragColor = texel;
    }
  `,
};

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly smaa: SMAAPass;
  readonly canvas: HTMLCanvasElement;

  quality: Quality = 'medium';
  /** 1 = native, lower renders fewer pixels and upscales. */
  private renderScale = 1;
  private basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  private readonly container: HTMLElement;
  private readonly vignettePass: ShaderPass;
  private readonly resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const parent = canvas.parentElement;
    if (!parent) throw new Error('Canvas must live inside a positioned container');
    this.container = parent;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // SMAA in the composer handles AA
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    // The composer does not exist yet — set the initial ratio directly.
    this.renderer.setPixelRatio(Math.min(this.basePixelRatio, 1.5));
    // The composer renders several passes per frame; auto-reset would leave the
    // F3 overlay reporting only the last fullscreen pass. Reset manually instead.
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x9fc4c8, 45, 190);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500);
    this.camera.position.set(0, 6, 10);

    // Environment lighting from a procedural room instead of an HDR file: the
    // same idea (one small IBL) without shipping a 1K HDR. The sky is a shader,
    // so the environment never leaks into the background.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new RoomEnvironment();
    const envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = envRT.texture;
    envScene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
    pmrem.dispose();

    const size = this.getSize();
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(size.width, size.height);

    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.width, size.height), 0.42, 0.7, 0.85);
    this.composer.addPass(this.bloom);

    this.vignettePass = new ShaderPass(VignetteShader);
    this.composer.addPass(this.vignettePass);

    // OutputPass applies tone mapping + sRGB at the end of the chain.
    this.composer.addPass(new OutputPass());

    this.smaa = new SMAAPass(
      size.width * this.renderer.getPixelRatio(),
      size.height * this.renderer.getPixelRatio(),
    );
    this.composer.addPass(this.smaa);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    window.addEventListener('orientationchange', this.resize);
    this.resize();
  }

  private getSize(): { width: number; height: number } {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    return { width, height };
  }

  private readonly resize = (): void => {
    if (this.disposed) return;
    const { width, height } = this.getSize();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    const pr = this.renderer.getPixelRatio();
    this.smaa.setSize(width * pr, height * pr);
    this.bloom.resolution.set(width, height);
  };

  private applyPixelRatio(): void {
    const cap = this.quality === 'low' ? 1 : this.quality === 'medium' ? 1.5 : 2;
    const ratio = Math.max(0.5, Math.min(cap, this.basePixelRatio) * this.renderScale);
    this.renderer.setPixelRatio(ratio);
    if (this.composer) this.composer.setPixelRatio?.(ratio);
    this.resize();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const pr =
      q === 'low'
        ? 1
        : q === 'medium'
          ? Math.min(window.devicePixelRatio || 1, 1.35)
          : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.bloom.enabled = q !== 'low';
    this.bloom.strength = q === 'high' ? 0.5 : 0.4;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.resize();
    // Force a recompile so shadow state matches the new setting.
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        const mat = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => (m.needsUpdate = true));
        else if (mat) mat.needsUpdate = true;
      }
    });
  }

  /**
   * Dynamic resolution. This is the cheapest lever on a weak GPU: dropping to
   * 0.7 scale removes half the pixels before any preset change is needed.
   */
  setRenderScale(scale: number): void {
    const clamped = Math.max(0.5, Math.min(1, scale));
    if (Math.abs(clamped - this.renderScale) < 0.001) return;
    this.renderScale = clamped;
    this.applyPixelRatio();
  }

  get currentRenderScale(): number {
    return this.renderScale;
  }

  render(): void {
    this.composer.render();
  }

  /** Clears the render stats so one frame's draw calls and triangles accumulate. */
  resetInfo(): void {
    this.renderer.info.reset();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    window.removeEventListener('orientationchange', this.resize);
    this.composer.dispose();
    this.renderer.dispose();
  }
}
