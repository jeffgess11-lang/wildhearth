import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Custom HD-2D Diorama Post-Processing Shader:
 * - Subtle Octopath-style Tilt-Shift Depth-of-Field (softly blurs top & bottom horizon bands)
 * - Golden-hour / twilight warm-cool color grading
 * - Gentle cozy vignette
 */
const HD2DTiltShiftShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uWarmth: { value: 0.1 },
    uBlurAmount: { value: 1.0 },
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
    uniform vec2 uResolution;
    uniform float uWarmth;
    uniform float uBlurAmount;
    varying vec2 vUv;

    void main() {
      // Distance from horizontal focal band (center ~0.48)
      float focusDist = abs(vUv.y - 0.48);
      float blur = smoothstep(0.24, 0.52, focusDist) * 2.2 * uBlurAmount;

      vec2 texel = blur / uResolution;
      vec4 col = texture2D(tDiffuse, vUv) * 0.40;
      col += texture2D(tDiffuse, vUv + vec2(texel.x, texel.y)) * 0.15;
      col += texture2D(tDiffuse, vUv + vec2(-texel.x, texel.y)) * 0.15;
      col += texture2D(tDiffuse, vUv + vec2(texel.x, -texel.y)) * 0.15;
      col += texture2D(tDiffuse, vUv + vec2(-texel.x, -texel.y)) * 0.15;

      // Golden hour / twilight subtle filmic tint
      vec3 warmGrade = vec3(1.0 + uWarmth * 0.08, 1.0 + uWarmth * 0.02, 1.0 - uWarmth * 0.09);
      col.rgb *= warmGrade;

      // Soft cozy diorama vignette
      vec2 centered = vUv - 0.5;
      float vig = 1.0 - dot(centered, centered) * 0.42;
      col.rgb *= clamp(vig, 0.72, 1.0);

      gl_FragColor = col;
    }
  `,
};

/**
 * Three.js Orthographic HD-2D Renderer with:
 * - ~38 degree classic 2.5D tilt angle + spring follow + smooth mouse-wheel zoom + camera shake
 * - Soft PCF shadow mapping + ACES Filmic tone mapping
 * - Stage 5 Post-Processing: RenderPass -> UnrealBloomPass -> HD2DTiltShiftPass -> OutputPass
 */
export class HD2DRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;
  readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly tiltShiftPass: ShaderPass;

  private zoom = 1.0;
  private targetZoom = 1.0;
  private readonly baseFrustum = 11.5;
  private readonly camTarget = new THREE.Vector3(0, 0, 0);
  private shakeMag = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);
    this.camera = new THREE.OrthographicCamera(
      -this.baseFrustum * aspect,
      this.baseFrustum * aspect,
      this.baseFrustum,
      -this.baseFrustum,
      0.5,
      140
    );

    // Classic HD-2D 38° pitch offset
    this.camera.position.set(0, 20, 25);
    this.camera.lookAt(0, 0, 0);

    // Post-processing pipeline
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.38, 0.55, 0.85);
    this.composer.addPass(this.bloomPass);

    this.tiltShiftPass = new ShaderPass(HD2DTiltShiftShader);
    this.composer.addPass(this.tiltShiftPass);

    this.composer.addPass(new OutputPass());

    this.resize(w, h);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    (this.tiltShiftPass.uniforms.uResolution.value as THREE.Vector2).set(w, h);
    this.updateCameraFrustum(w / h);
  }

  private updateCameraFrustum(aspect: number): void {
    const halfH = this.baseFrustum / this.zoom;
    const halfW = halfH * aspect;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }

  adjustZoom(deltaY: number): void {
    this.targetZoom = Math.max(0.68, Math.min(1.65, this.targetZoom - Math.sign(deltaY) * 0.1));
  }

  addShake(amount: number): void {
    this.shakeMag = Math.min(0.45, this.shakeMag + amount);
  }

  /** Converts a screen pointer position to a point on the horizontal ground plane y = planeY */
  screenToWorld(clientX: number, clientY: number, planeY = 0): THREE.Vector3 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
    const hit = new THREE.Vector3();
    raycaster.ray.intersectPlane(plane, hit);
    return hit;
  }

  updateCamera(dt: number, targetX: number, targetY: number, targetZ: number, warmth: number): void {
    // Smooth zoom
    if (Math.abs(this.targetZoom - this.zoom) > 0.001) {
      this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 8);
      this.updateCameraFrustum(window.innerWidth / Math.max(1, window.innerHeight));
    }

    // Spring-follow player
    const follow = Math.min(1, dt * 7.5);
    this.camTarget.x += (targetX - this.camTarget.x) * follow;
    this.camTarget.y += (targetY - this.camTarget.y) * follow;
    this.camTarget.z += (targetZ - this.camTarget.z) * follow;

    // Gentle camera shake decay
    let sx = 0;
    let sy = 0;
    if (this.shakeMag > 0.002) {
      sx = (Math.random() - 0.5) * this.shakeMag;
      sy = (Math.random() - 0.5) * this.shakeMag;
      this.shakeMag *= Math.exp(-dt * 12);
    } else {
      this.shakeMag = 0;
    }

    // Classic 38-degree HD-2D offset (y = 20, z = 25.5 -> atan2(20, 25.5) ≈ 38.1 deg)
    this.camera.position.set(this.camTarget.x + sx, this.camTarget.y + 20 + sy, this.camTarget.z + 25.5);
    this.camera.lookAt(this.camTarget.x + sx * 0.5, this.camTarget.y + 0.4, this.camTarget.z);

    this.tiltShiftPass.uniforms.uWarmth.value = warmth;
  }

  render(): void {
    this.composer.render();
  }
}
