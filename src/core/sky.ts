import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { NOISE, shared, SKY } from './light.ts';
import { plain } from './lit.ts';
import { moodOf, type Mood, type Time, type Weather } from './moods.ts';
import { picture, pictureReady } from './pictures.ts';

// The sky is a photo of clouds. It is unpacked once for each time of day and weather into a bright-light
// picture that is both the background and the light from above.

export class Sky {
  readonly dome: THREE.Mesh;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly quad: FullScreenQuad;
  /** Photos that are loaded or on their way: rough brightness and fine detail. */
  private readonly photos = new Map<string, readonly [THREE.Texture, THREE.Texture]>();
  /** Colour of the sun itself; black behind clouds and at night. */
  private readonly disc = { value: new THREE.Vector3() };
  private wanted: Mood | null = null;
  private readonly own = {
    tBase: { value: null as THREE.Texture | null },
    tDetail: { value: null as THREE.Texture | null },
    uTurn: { value: 0 },
    /** How far the glow along the horizon is stretched up to meet the sun. */
    uLow: { value: 1 },
    uTint: { value: new THREE.Vector3() },
    uFog: { value: new THREE.Vector4() },
  };

  constructor() {
    this.target = new THREE.WebGLRenderTarget(2048, 1024, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      wrapS: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
    });
    shared.tSky.value = this.target.texture;
    this.quad = new FullScreenQuad(
      plain(
        'sky-picture',
        'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        /* glsl */ `varying vec2 vUv; uniform sampler2D tBase, tDetail; uniform float uNight, uTurn, uLow; uniform vec3 uTint; uniform vec4 uFog;
        vec3 photo(float u, float lat){
          lat *= mix(uLow, 1.0, smoothstep(0.0, 1.0, lat));
          vec2 q = vec2(u + uTurn, clamp((0.5 - lat / 3.14159265) * ${(1024 / 528).toFixed(5)}, 0.0, 0.998));
          return exp2(texture2D(tBase, q).rgb * 10.0 - 6.0 + (texture2D(tDetail, q).rgb - 0.5) * 5.0);
        }
        void main(){
          float lat = (vUv.y - 0.5) * 3.14159265, up = max(sin(lat), 0.0);
          vec3 day = photo(vUv.x, abs(lat)) * uTint;
          // Haze along the horizon, and a plain hazy tone below it.
          day = mix(day, uFog.rgb, max(exp(-up * 9.0) * uFog.a, smoothstep(0.02, -0.12, lat)));
          float lum = dot(day, vec3(0.3, 0.5, 0.2));
          vec3 night = vec3(0.007, 0.016, 0.044) + vec3(0.06, 0.05, 0.05) * exp(-up * 5.0) + vec3(0.022, 0.019, 0.02) * min(lum, 1.4) * 0.6;
          // How clear the sky is here: stars show only where there are no clouds.
          gl_FragColor = vec4(mix(day, night, uNight), 1.0 - smoothstep(0.35, 0.8, lum));
        }`,
        {
          depthTest: false,
          depthWrite: false,
          uniforms: this.own,
        },
      ),
    );
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(3000, 32, 16),
      plain(
        'sky',
        'varying vec3 vDir; void main(){ vDir = position; gl_Position = (projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0)).xyww; }',
        /* glsl */ `varying vec3 vDir; uniform float uNight, uPlain; uniform vec3 uSunDir, uDisc;
        ${NOISE}${SKY}
        float h(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        void main(){
          vec3 d = normalize(vDir), c = skyAt(d, 0.0);
          float s = dot(d, uSunDir);
          if (uPlain < 0.5) {
            float disc = smoothstep(0.999975, 0.99999, s) * 420.0 + 14.0 * exp((s - 1.0) * 9000.0) + 1.4 * exp((s - 1.0) * 700.0);
            c += uDisc * disc;
          }
          if (uNight > 0.01) {
            vec3 sp = d * 420.0, sc = floor(sp);
            float clear = textureLod(tSky, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5), 0.0).a;
            c += uNight * step(0.9993, h(sc)) * (0.25 + 0.75 * h(sc + 9.0)) * smoothstep(0.45, 0.1, length(fract(sp) - 0.5)) * smoothstep(0.1, 0.4, d.y) * clear * vec3(0.5, 0.55, 0.65);
          }
          gl_FragColor = vec4(c, 0.0);
        }`,
        { side: THREE.BackSide, depthWrite: false, uniforms: { tSky: shared.tSky, uPlain: shared.uPlain, uSunDir: shared.uSunDir, uDisc: this.disc } },
      ),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 4; // after solid things, so hidden sky costs nothing
  }

  private load(name: string): readonly [THREE.Texture, THREE.Texture] {
    let p = this.photos.get(name);
    if (!p) {
      p = [picture(`${name}-base.png`, { mips: false }), picture(`${name}.webp`, { mips: false })];
      this.photos.set(name, p);
    }
    return p;
  }
  /** Fetches the sky for this time and weather. True if it is still the one that is wanted when it has arrived. */
  async prepare(time: Time, weather: Weather): Promise<boolean> {
    const mood = (this.wanted = moodOf(time, weather));
    await Promise.all(this.load(mood.photo).map(pictureReady));
    return this.wanted === mood;
  }

  /** Changes sky, sun and lamps. The photo must have been prepared. */
  set(renderer: THREE.WebGLRenderer, time: Time, weather: Weather): void {
    const m = moodOf(time, weather);
    const sun = shared.uSunDir.value.set(...m.sun).normalize();
    shared.uNight.value = m.night;
    shared.uLamps.value = m.lamps;
    shared.uWet.value = weather === 'dry' ? 0 : 1;
    shared.uRain.value = weather === 'rain' ? 1 : 0;
    shared.uSunCol.value.set(...m.light);
    shared.uAir.value.set(...m.air);
    shared.uGlow.value.set(...m.glow);
    shared.uClouds.value = weather === 'rain' || time === 'night' ? 0 : time === 'day' ? 0.6 : 0.4;
    shared.uMood.value.set(m.thick, m.key);
    shared.uSkyOn.value.forEach((v, i) => v.fromArray(m.sky as number[], i * 3));
    this.disc.value.set(...m.light).multiplyScalar(m.night || weather === 'rain' ? 0 : 1 / 9.2);
    const { own } = this;
    [own.tBase.value, own.tDetail.value] = this.load(m.photo);
    own.uTint.value.set(...m.tint);
    own.uFog.value.set(...m.fog);
    // Turn the photo so that its sun stands where ours does; the first photo was turned by eye.
    own.uTurn.value = m.inPhoto ? m.inPhoto[0] - (Math.atan2(sun.z, sun.x) / (Math.PI * 2) + 0.5) : 0.45678;
    const high = Math.asin(sun.y);
    const k = high * high * (3 - 2 * high);
    own.uLow.value = m.inPhoto ? Math.max(0.02, (m.inPhoto[1] / high - k) / (1 - k)) : 1;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
  }

  get material(): THREE.Material {
    return this.quad.material as THREE.Material;
  }
}
