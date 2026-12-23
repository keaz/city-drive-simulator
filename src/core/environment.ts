import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { shared } from './materials.ts';

// Sky, sun and the light they give. The sky photo lights the city; a picture of the finished city
// taken at street level then becomes the light for everything in it, so streets are shaded by
// their buildings and glass mirrors a skyline instead of empty sky.

const SKY_ROTATION = 2.87; // turns the photo so the sun comes in across the street grid

export class Environment {
  readonly sun: SunLight;
  readonly sky: THREE.Mesh;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly skyUniforms: Record<string, { value: unknown }>;
  private readonly probeTarget: THREE.WebGLCubeRenderTarget;
  private readonly probe: THREE.CubeCamera;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  readonly sunDirection = new THREE.Vector3(0.4, 0.7, 0.3);
  night = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  private constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    texture: THREE.DataTexture,
    shadowSize: number,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.readSun(texture);
    this.skyUniforms = {
      uSky: { value: texture },
      uNight: shared.uNight,
      uSun: { value: this.sunDirection },
      uClamp: { value: 60 },
    };
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(3000, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: this.skyUniforms,
        vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); gl_Position = p.xyww; }`,
        fragmentShader: /* glsl */ `
          varying vec3 vDir; uniform sampler2D uSky; uniform float uNight, uClamp; uniform vec3 uSun;
          float h(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
          void main(){
            vec3 d = normalize(vDir);
            float a = atan(d.z, d.x) + ${SKY_ROTATION.toFixed(3)};
            vec2 uv = vec2(a * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
            vec3 day = min(textureLod(uSky, uv, 0.0).rgb, vec3(uClamp));
            // Haze along the horizon.
            float hz = exp(-max(d.y, 0.0) * 9.0);
            day = mix(day, vec3(0.62, 0.7, 0.8), hz * 0.55);
            float lum = dot(day, vec3(0.3, 0.5, 0.2));
            vec3 night = vec3(0.006, 0.0095, 0.021) + vec3(0.075, 0.05, 0.032) * exp(-max(d.y, 0.0) * 5.0) + vec3(0.022, 0.019, 0.02) * min(lum, 1.4) * 0.6;
            vec3 sp = d * 190.0; vec3 sc = floor(sp);
            float s = step(0.9975, h(sc)) * smoothstep(0.42, 0.05, length(fract(sp) - 0.5)) * smoothstep(0.1, 0.4, d.y);
            night += s * vec3(0.5, 0.55, 0.65) * (1.0 - smoothstep(0.35, 0.8, lum));
            gl_FragColor = vec4(mix(day, night, uNight), 1.0);
          }`,
      }),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.sun = new SunLight(0xfff1de, 1);
    this.sun.position.copy(this.sunDirection);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(shadowSize, shadowSize);
    s.camera.far = 340;
    s.bias = -0.00012;
    s.normalBias = 0.045;
    s.radius = 1.6;
    scene.add(this.sun);

    this.probeTarget = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.probe = new THREE.CubeCamera(0.5, 4000, this.probeTarget);
    scene.add(this.probe);
  }

  static async load(renderer: THREE.WebGLRenderer, scene: THREE.Scene, shadowSize: number): Promise<Environment> {
    const t = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}assets/sky.hdr`);
    t.wrapS = THREE.RepeatWrapping;
    return new Environment(renderer, scene, t, shadowSize);
  }

  /** Finds the sun in the photo, so shadows fall away from where it really is. */
  private readSun(t: THREE.DataTexture): void {
    const { data, width, height } = t.image as unknown as { data: Uint16Array; width: number; height: number };
    let best = -1;
    let at = 0;
    for (let i = 0; i < data.length; i += 4) {
      const v = THREE.DataUtils.fromHalfFloat(data[i + 1] as number);
      if (v > best) {
        best = v;
        at = i / 4;
      }
    }
    const u = ((at % width) + 0.5) / width;
    const v = (Math.floor(at / width) + 0.5) / height;
    const lon = (u - 0.5) * Math.PI * 2 - SKY_ROTATION;
    // Rows in the file run from the top of the sky down when the texture is flipped.
    const lat = (t.flipY ? 0.5 - v : v - 0.5) * Math.PI;
    this.sunDirection.set(Math.cos(lat) * Math.cos(lon), Math.abs(Math.sin(lat)), Math.cos(lat) * Math.sin(lon)).normalize();
  }

  setNight(k: number): void {
    this.night = k;
    shared.uNight.value = k;
    const day = 1 - k;
    this.sun.color.setRGB(1, 0.91 - 0.18 * k, 0.78 + 0.22 * k);
    this.sun.intensity = 8.6 * day + 0.035 * k;
    this.sun.castShadow = true;
  }

  /** Photographs the city from street level and uses the picture as its light. */
  capture(at: THREE.Vector3, hide: readonly THREE.Object3D[], passes = 2): void {
    const shown = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    (this.skyUniforms['uClamp'] as { value: number }).value = 2.6; // the sun itself is a separate light
    this.probe.position.copy(at);
    const shadows = this.renderer.shadowMap;
    const auto = shadows.autoUpdate;
    shadows.autoUpdate = true; // each side of the picture needs shadows for where it looks
    if (!this.scene.environment) {
      const only = new THREE.Scene();
      only.add(this.sky);
      this.envTarget = this.pmrem.fromScene(only, 0, 1, 4000);
      this.scene.add(this.sky);
      this.scene.environment = this.envTarget.texture;
    }
    for (let i = 0; i < passes; i++) {
      this.probe.update(this.renderer, this.scene);
      const next = this.pmrem.fromCubemap(this.probeTarget.texture);
      this.envTarget?.dispose();
      this.envTarget = next;
      this.scene.environment = next.texture;
    }
    shadows.autoUpdate = auto;
    (this.skyUniforms['uClamp'] as { value: number }).value = 60;
    hide.forEach((o, i) => (o.visible = shown[i] ?? true));
  }
}
