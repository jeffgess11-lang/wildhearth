import * as THREE from 'three';
import { clamp01 } from '../core/rng';
import type { BiomeId, TimePhase, WeatherKind, WorldTimeState } from '../core/types';

interface AtmospherePreset {
  sky: THREE.Color;
  fog: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fogDensity: number;
  warmth: number; // passed to post-processing color grading
}

const PRESETS: Record<TimePhase, AtmospherePreset> = {
  dawn: {
    sky: new THREE.Color('#f7b594'),
    fog: new THREE.Color('#f0c2a8'),
    sunColor: new THREE.Color('#ffbe88'),
    sunIntensity: 2.1,
    hemiSky: new THREE.Color('#ffd3bd'),
    hemiGround: new THREE.Color('#4a5468'),
    hemiIntensity: 1.05,
    fogDensity: 0.0145,
    warmth: 0.35,
  },
  day: {
    sky: new THREE.Color('#9cd9ff'),
    fog: new THREE.Color('#cbe7fa'),
    sunColor: new THREE.Color('#fff5e0'),
    sunIntensity: 2.65,
    hemiSky: new THREE.Color('#c2e8ff'),
    hemiGround: new THREE.Color('#5a6b4e'),
    hemiIntensity: 1.15,
    fogDensity: 0.0095,
    warmth: 0.08,
  },
  golden: {
    sky: new THREE.Color('#f5aa6e'),
    fog: new THREE.Color('#f2ba88'),
    sunColor: new THREE.Color('#ff9d47'),
    sunIntensity: 2.55,
    hemiSky: new THREE.Color('#ffc996'),
    hemiGround: new THREE.Color('#4f424a'),
    hemiIntensity: 1.0,
    fogDensity: 0.0135,
    warmth: 0.65,
  },
  dusk: {
    sky: new THREE.Color('#58548c'),
    fog: new THREE.Color('#4d4b7d'),
    sunColor: new THREE.Color('#c882ff'),
    sunIntensity: 1.15,
    hemiSky: new THREE.Color('#807ac2'),
    hemiGround: new THREE.Color('#272c40'),
    hemiIntensity: 0.85,
    fogDensity: 0.016,
    warmth: -0.25,
  },
  night: {
    sky: new THREE.Color('#18233d'),
    fog: new THREE.Color('#1c2a45'),
    sunColor: new THREE.Color('#8bb8ff'),
    sunIntensity: 0.95,
    hemiSky: new THREE.Color('#48689e'),
    hemiGround: new THREE.Color('#172233'),
    hemiIntensity: 0.72,
    fogDensity: 0.0175,
    warmth: -0.45,
  },
};

/**
 * Full dynamic Day/Night cycle, PMREM HDRI procedural IBL sky environment,
 * soft PCF player-tracked directional shadows, warm lantern/campfire lights,
 * and localized biome/weather fog blending.
 */
export class SkyAndLighting {
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly playerLantern: THREE.PointLight;
  readonly campfireLight: THREE.PointLight;
  readonly waystoneLight: THREE.PointLight;
  readonly fog: THREE.FogExp2;

  readonly currentSkyColor = new THREE.Color('#9cd9ff');
  readonly currentFogColor = new THREE.Color('#cbe7fa');
  readonly currentSunColor = new THREE.Color('#fff5e0');
  readonly currentSunDir = new THREE.Vector3(0.5, 0.8, 0.3).normalize();
  currentWarmth = 0.08;
  currentFogDensity = 0.0095;

  readonly state: WorldTimeState = {
    day: 1,
    timeOfDay: 0.36, // Start at bright, inviting mid-morning!
    phase: 'day',
    weather: 'clear',
    weatherIntensity: 0,
    timeScale: 1,
  };

  private biomeTint = new THREE.Color('#cbe7fa');
  private biomeFogBoost = 0;
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;

    // Stage 3: Procedural HDRI Environment Map for natural IBL sky/horizon bounce
    this.setupProceduralIBL(renderer);

    // Fog
    this.fog = new THREE.FogExp2(this.currentFogColor, this.currentFogDensity);
    scene.fog = this.fog;
    scene.background = this.currentSkyColor;

    // Hemisphere skylight + warm earth bounce
    this.hemiLight = new THREE.HemisphereLight('#c2e8ff', '#5a6b4e', 1.15);
    scene.add(this.hemiLight);

    // Directional Sun/Moon with tight soft-PCF shadow map that follows the player
    this.sunLight = new THREE.DirectionalLight('#fff5e0', 2.65);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 70;
    const frustum = 20;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.00055;
    this.sunLight.shadow.normalBias = 0.03;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Cozy Player Lantern (turns up warm at dusk/night or when toggled)
    this.playerLantern = new THREE.PointLight('#ffbe63', 0, 11, 1.5);
    scene.add(this.playerLantern);

    // Starter Campfire Warm Light at (2.0, -0.6)
    this.campfireLight = new THREE.PointLight('#ff8438', 2.8, 12, 1.6);
    this.campfireLight.position.set(2.0, 1.4, -0.6);
    scene.add(this.campfireLight);

    // Starter Waystone Arcane Glow at (4.5, 0.6)
    this.waystoneLight = new THREE.PointLight('#52e5ff', 1.8, 10, 1.7);
    this.waystoneLight.position.set(4.5, 2.0, 0.6);
    scene.add(this.waystoneLight);
  }

  private setupProceduralIBL(renderer: THREE.WebGLRenderer): void {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const skyGeo = new THREE.SphereGeometry(20, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vPos;
        void main() {
          float y = vPos.y * 0.5 + 0.5;
          vec3 ground = vec3(0.24, 0.31, 0.25);
          vec3 horizon = vec3(1.05, 0.88, 0.72);
          vec3 zenith = vec3(0.45, 0.75, 1.15);
          vec3 col = y < 0.5
            ? mix(ground, horizon, smoothstep(0.15, 0.5, y))
            : mix(horizon, zenith, smoothstep(0.5, 0.95, y));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(skyGeo, skyMat));
    const envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = envRT.texture;
    skyGeo.dispose();
    skyMat.dispose();
    pmrem.dispose();
  }

  setWeather(weather: WeatherKind): void {
    this.state.weather = weather;
  }

  cycleWeather(): WeatherKind {
    const order: WeatherKind[] = ['clear', 'rain', 'mist'];
    const next = order[(order.indexOf(this.state.weather) + 1) % order.length];
    this.state.weather = next;
    return next;
  }

  advanceToNextPhase(): TimePhase {
    const targets: Record<TimePhase, number> = {
      dawn: 0.36,
      day: 0.68,
      golden: 0.78,
      dusk: 0.89,
      night: 0.24,
    };
    this.state.timeOfDay = targets[this.state.phase];
    if (this.state.phase === 'night') this.state.day += 1;
    this.state.phase = this.computePhase(this.state.timeOfDay);
    return this.state.phase;
  }

  private computePhase(t: number): TimePhase {
    if (t >= 0.21 && t < 0.30) return 'dawn';
    if (t >= 0.30 && t < 0.64) return 'day';
    if (t >= 0.64 && t < 0.75) return 'golden';
    if (t >= 0.75 && t < 0.84) return 'dusk';
    return 'night';
  }

  update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    biome: BiomeId,
    lanternOn: boolean,
    hasBioGlow: boolean,
    biomeFreezeActive = false
  ): { phaseChanged: boolean } {
    // Full day takes ~6 minutes real time at 1x so players see cozy transitions naturally
    const prevPhase = this.state.phase;
    this.state.timeOfDay += (dt * this.state.timeScale) / 360;
    if (this.state.timeOfDay >= 1) {
      this.state.timeOfDay -= 1;
      this.state.day += 1;
    }
    this.state.phase = this.computePhase(this.state.timeOfDay);

    // Smooth weather intensity blend
    const targetWeatherInt = this.state.weather === 'clear' ? 0 : 1;
    this.state.weatherIntensity += (targetWeatherInt - this.state.weatherIntensity) * Math.min(1, dt * 1.4);

    // Smooth 6-biome atmospheric tint & fog blend
    const biomeConfigs: Record<BiomeId, { tint: string; fogAdd: number; weight: number }> = {
      sunmeadow: { tint: '#cbe7fa', fogAdd: 0.0, weight: 0.0 },
      mistwood: { tint: '#2c4b59', fogAdd: 0.008, weight: 0.35 },
      amber_dunes: { tint: '#f0b978', fogAdd: 0.005, weight: 0.32 },
      frostpeak: { tint: '#b8dcf5', fogAdd: 0.006, weight: 0.30 },
      bogwhisper: { tint: '#244a42', fogAdd: 0.010, weight: 0.38 },
      astral_hollow: { tint: '#3d286b', fogAdd: 0.009, weight: 0.48 },
    };
    const bCfg = biomeConfigs[biome] ?? biomeConfigs.sunmeadow;
    this.biomeTint.lerp(new THREE.Color(bCfg.tint), Math.min(1, dt * 1.8));
    this.biomeFogBoost += (bCfg.fogAdd - this.biomeFogBoost) * Math.min(1, dt * 1.8);

    // Interpolate atmosphere across timeline keyframes
    const { a, b, f } = this.sampleTimeline(this.state.timeOfDay);
    this.currentSkyColor.copy(a.sky).lerp(b.sky, f);
    this.currentFogColor.copy(a.fog).lerp(b.fog, f);
    this.currentSunColor.copy(a.sunColor).lerp(b.sunColor, f);
    let sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * f;
    const hemiSky = a.hemiSky.clone().lerp(b.hemiSky, f);
    const hemiGround = a.hemiGround.clone().lerp(b.hemiGround, f);
    let hemiIntensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * f;
    let fogDensity = a.fogDensity + (b.fogDensity - a.fogDensity) * f + this.biomeFogBoost;
    this.currentWarmth = a.warmth + (b.warmth - a.warmth) * f;

    if (bCfg.weight > 0.01) {
      this.currentFogColor.lerp(this.biomeTint, bCfg.weight);
      this.currentSkyColor.lerp(this.biomeTint, bCfg.weight * 0.8);
    }

    // ULTIMATE: Freeze Entire Biome crystalline aurora atmosphere!
    if (biomeFreezeActive) {
      const iceSky = new THREE.Color('#7de4ff');
      this.currentFogColor.lerp(iceSky, 0.55);
      this.currentSkyColor.lerp(iceSky, 0.52);
      this.currentSunColor.lerp(new THREE.Color('#d6f8ff'), 0.6);
      this.currentWarmth = -0.65;
    }

    // Weather adjustments (rain overcast / rolling mist)
    if (this.state.weather === 'rain' && this.state.weatherIntensity > 0.01) {
      const rainTint = new THREE.Color('#5a728c');
      this.currentSkyColor.lerp(rainTint, this.state.weatherIntensity * 0.52);
      this.currentFogColor.lerp(rainTint, this.state.weatherIntensity * 0.45);
      sunIntensity *= 1 - this.state.weatherIntensity * 0.42;
      fogDensity += this.state.weatherIntensity * 0.007;
      this.currentWarmth -= this.state.weatherIntensity * 0.22;
    } else if (this.state.weather === 'mist' && this.state.weatherIntensity > 0.01) {
      const mistCol = new THREE.Color('#a8c9d9');
      this.currentFogColor.lerp(mistCol, this.state.weatherIntensity * 0.42);
      fogDensity += this.state.weatherIntensity * 0.012;
    }

    this.currentFogDensity = fogDensity;
    this.scene.background = this.currentSkyColor;
    this.fog.color.copy(this.currentFogColor);
    this.fog.density = fogDensity;

    // Sun/Moon directional arc
    const isNight = this.state.timeOfDay < 0.22 || this.state.timeOfDay > 0.80;
    const sunAngle = isNight
      ? Math.PI * 0.35
      : ((this.state.timeOfDay - 0.2) / 0.62) * Math.PI;
    const sunX = Math.cos(sunAngle) * 24;
    const sunY = Math.max(10, Math.sin(sunAngle) * 26);
    const sunZ = 13;

    // Snap shadow anchor to 0.25-unit grid to keep soft shadows rock-steady while walking
    const snapX = Math.round(playerX * 4) / 4;
    const snapZ = Math.round(playerZ * 4) / 4;
    this.sunLight.position.set(snapX + sunX, sunY, snapZ + sunZ);
    this.sunLight.target.position.set(snapX, 0, snapZ);
    this.sunLight.target.updateMatrixWorld();
    this.sunLight.color.copy(this.currentSunColor);
    this.sunLight.intensity = sunIntensity;

    this.currentSunDir.set(sunX, sunY, sunZ).normalize();

    this.hemiLight.color.copy(hemiSky);
    this.hemiLight.groundColor.copy(hemiGround);
    this.hemiLight.intensity = hemiIntensity;

    // Cozy dynamic point lights
    const nightWeight = this.state.phase === 'night' ? 1 : this.state.phase === 'dusk' ? 0.72 : this.state.phase === 'golden' ? 0.3 : 0.1;
    const flicker = 0.92 + Math.sin(elapsed * 9.5) * 0.05 + Math.sin(elapsed * 16.3) * 0.03;

    this.playerLantern.position.set(playerX, playerY + 1.35, playerZ + 0.35);
    const lanternTarget = lanternOn
      ? (3.6 + nightWeight * 3.2) * flicker
      : hasBioGlow
        ? (0.9 + nightWeight * 1.4)
        : nightWeight * 1.2;
    this.playerLantern.color.set(lanternOn ? '#ffba5e' : '#6af5e0');
    this.playerLantern.intensity += (lanternTarget - this.playerLantern.intensity) * Math.min(1, dt * 7);

    this.campfireLight.intensity = (2.4 + nightWeight * 4.5) * flicker;
    this.waystoneLight.intensity = (1.5 + nightWeight * 3.0) * (0.9 + Math.sin(elapsed * 2.6) * 0.12);

    return { phaseChanged: prevPhase !== this.state.phase };
  }

  private sampleTimeline(t: number): { a: AtmospherePreset; b: AtmospherePreset; f: number } {
    const stops: [number, TimePhase][] = [
      [0.0, 'night'],
      [0.21, 'night'],
      [0.26, 'dawn'],
      [0.34, 'day'],
      [0.62, 'day'],
      [0.70, 'golden'],
      [0.78, 'dusk'],
      [0.86, 'night'],
      [1.0, 'night'],
    ];
    for (let i = 0; i < stops.length - 1; i++) {
      const [t0, p0] = stops[i];
      const [t1, p1] = stops[i + 1];
      if (t >= t0 && t <= t1) {
        const span = Math.max(0.0001, t1 - t0);
        const f = clamp01((t - t0) / span);
        return { a: PRESETS[p0], b: PRESETS[p1], f: f * f * (3 - 2 * f) };
      }
    }
    return { a: PRESETS.day, b: PRESETS.day, f: 0 };
  }

  getFormattedClock(): string {
    const totalMinutes = Math.floor(this.state.timeOfDay * 24 * 60);
    const h24 = Math.floor(totalMinutes / 60) % 24;
    const mins = Math.floor((totalMinutes % 60) / 5) * 5;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${mins.toString().padStart(2, '0')} ${ampm}`;
  }
}
