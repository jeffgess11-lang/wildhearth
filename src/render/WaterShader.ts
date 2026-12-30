import * as THREE from 'three';

const MAX_RIPPLES = 8;

/**
 * Custom HD-2D Water Shader with:
 * - Animated layered normal ripples + sparkling specular sun/moon glints
 * - Depth-based absorption (crystal turquoise shallows -> rich sapphire depths)
 * - Shoreline foam band
 * - Sky/horizon Fresnel reflection approximation
 * - Dynamic expanding ripple rings from fishing bobber splashes & player wading!
 */
export class WaterShaderController {
  readonly material: THREE.ShaderMaterial;
  private rippleData: THREE.Vector4[];
  private rippleCursor = 0;

  constructor() {
    this.rippleData = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -999, 0));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.4).normalize() },
        uSunColor: { value: new THREE.Color('#fff2d6') },
        uSkyColor: { value: new THREE.Color('#8ad3ff') },
        uShallowColor: { value: new THREE.Color('#47c9c2') },
        uDeepColor: { value: new THREE.Color('#194d6e') },
        uFogColor: { value: new THREE.Color('#b8dcff') },
        uFogDensity: { value: 0.011 },
        uRainIntensity: { value: 0 },
        uRipples: { value: this.rippleData },
      },
      vertexShader: /* glsl */ `
        attribute float aDepth;
        varying vec3 vWorldPos;
        varying float vDepth;
        uniform float uTime;

        void main() {
          vDepth = aDepth;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          // Subtle physical wave swell in deeper water
          float wave = sin(worldPos.x * 1.45 + uTime * 1.9) * cos(worldPos.z * 1.3 + uTime * 1.4) * 0.025;
          worldPos.y += wave * clamp(aDepth * 2.0, 0.15, 1.0);
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying float vDepth;

        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uRainIntensity;
        uniform vec4 uRipples[${MAX_RIPPLES}];

        float hash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x),
            mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec2 p = vWorldPos.xz;
          // Subtle pixel-snapped coordinate blend for crisp HD-2D charm
          vec2 pPix = mix(p, floor(p * 12.0) / 12.0, 0.35);

          float w1 = vnoise(pPix * 1.85 + vec2(uTime * 0.42, uTime * 0.28));
          float w2 = vnoise(pPix * 3.4 - vec2(uTime * 0.31, -uTime * 0.47));
          float waveVal = w1 * 0.6 + w2 * 0.4;

          // Perturbed water surface normal
          vec3 N = normalize(vec3((w1 - 0.5) * 0.42, 1.0, (w2 - 0.5) * 0.42));

          // Dynamic expanding ripple rings (bobber, fish bites, wading!)
          float rippleFoam = 0.0;
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rp = uRipples[i];
            float age = uTime - rp.z;
            if (age > 0.0 && age < 2.4 && rp.w > 0.01) {
              float dist = length(p - rp.xy);
              float radius = age * 2.1;
              float ring = exp(-pow((dist - radius) * 6.5, 2.0));
              float ring2 = exp(-pow((dist - radius * 0.62) * 8.0, 2.0)) * 0.6;
              float fade = (1.0 - age / 2.4) * rp.w;
              rippleFoam += (ring + ring2) * fade;
              if (dist > 0.01) {
                vec2 dir = (p - rp.xy) / dist;
                N.xz += dir * (ring - ring2) * fade * 0.55;
              }
            }
          }

          // Subtle raindrop micro-rings during rainstorms
          if (uRainIntensity > 0.02) {
            vec2 cell = floor(p * 1.7);
            vec2 local = fract(p * 1.7) - 0.5;
            float rnd = hash2(cell);
            float t = fract(uTime * 1.35 + rnd);
            float d = length(local);
            float rRing = exp(-pow((d - t * 0.42) * 26.0, 2.0)) * (1.0 - t);
            rippleFoam += rRing * uRainIntensity * 0.55;
          }

          N = normalize(N);

          // Depth absorption
          float depthT = clamp(vDepth * 1.25, 0.0, 1.0);
          vec3 waterCol = mix(uShallowColor, uDeepColor, smoothstep(0.05, 0.9, depthT));

          // Caustic shimmer in shallow sunlit water
          float caustic = smoothstep(0.62, 0.88, waveVal) * (1.0 - depthT * 0.65);
          waterCol += uSunColor * caustic * 0.22;

          // Sky reflection via Fresnel
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          waterCol = mix(waterCol, uSkyColor * 0.95, clamp(fresnel * 0.68 + 0.12, 0.0, 0.78));

          // Sparkling HDR specular sun/moon glints (triggers subtle bloom!)
          vec3 H = normalize(normalize(uSunDir) + V);
          float spec = pow(max(dot(N, H), 0.0), 72.0);
          float sparkle = step(0.68, w2) * pow(max(dot(N, H), 0.0), 22.0) * 0.45;
          waterCol += uSunColor * (spec * 1.6 + sparkle);

          // Crisp shoreline foam + interactive ripple rings
          float shoreEdge = 1.0 - smoothstep(0.0, 0.22 + sin(uTime * 2.1 + p.x * 2.0) * 0.04, vDepth);
          float foam = clamp(shoreEdge * 0.72 + rippleFoam * 0.85, 0.0, 1.0);
          vec3 foamCol = mix(vec3(0.88, 0.96, 1.0), uSunColor * 1.1, 0.25);
          waterCol = mix(waterCol, foamCol, foam * 0.82);

          // Exponential distance fog matching scene fog
          float distCam = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(distCam * uFogDensity, 2.0));
          waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

          float alpha = clamp(0.66 + depthT * 0.28 + foam * 0.25, 0.0, 0.96);
          gl_FragColor = vec4(waterCol, alpha);
        }
      `,
    });
  }

  addRipple(wx: number, wz: number, intensity = 1.0): void {
    const time = this.material.uniforms.uTime.value as number;
    this.rippleData[this.rippleCursor].set(wx, wz, time, intensity);
    this.rippleCursor = (this.rippleCursor + 1) % MAX_RIPPLES;
  }

  update(
    elapsed: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    skyColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    rainIntensity: number
  ): void {
    const u = this.material.uniforms;
    u.uTime.value = elapsed;
    (u.uSunDir.value as THREE.Vector3).copy(sunDir);
    (u.uSunColor.value as THREE.Color).copy(sunColor);
    (u.uSkyColor.value as THREE.Color).copy(skyColor);
    (u.uFogColor.value as THREE.Color).copy(fogColor);
    u.uFogDensity.value = fogDensity;
    u.uRainIntensity.value = rainIntensity;
  }
}
