import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { NOISE, shared, SKY } from './light.ts';
import { plain } from './lit.ts';
import { picture } from './pictures.ts';

// The sky is a photo of clouds. It is unpacked once for day or night into a bright-light picture
// that is both the background and the light from above.

const TURN = 2.87; // turns the photo so the sun comes in across the street grid
/** Towards the sun, where it stands in the photo. */
export const SUN = new THREE.Vector3(-0.4334, 0.742, -0.5116).normalize();
const DAYLIGHT = new THREE.Vector3(1, 0.905, 0.775).multiplyScalar(9.2);
const MOONLIGHT = new THREE.Vector3(0.6, 0.76, 1).multiplyScalar(0.045);
/** Light of the whole sky picture by the way a surface faces, fitted to the picture below (see uSkyOn). */
const SKYLIGHT = {
  day: [0.3336, 0.4595, 0.6452, -0.0959, -0.1455, -0.2047, 0.0189, 0.0168, 0.0248, -0.1094, -0.1581, -0.2161],
  night: [0.0306, 0.0271, 0.0343, -0.0016, -0.0014, -0.0015, -0.0124, -0.0083, -0.0053, -0.0017, -0.0015, -0.0016],
};

export class Sky {
  readonly dome: THREE.Mesh;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly quad: FullScreenQuad;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(2048, 1024, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      wrapS: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
    });
    shared.tSky.value = this.target.texture;
    shared.uSunDir.value.copy(SUN);
    this.quad = new FullScreenQuad(
      plain(
        'sky-picture',
        'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        /* glsl */ `varying vec2 vUv; uniform sampler2D tBase, tDetail; uniform float uNight;
        vec3 photo(float u, float lat){
          vec2 q = vec2(u + ${(TURN / (Math.PI * 2)).toFixed(5)}, clamp((0.5 - lat / 3.14159265) * ${(1024 / 528).toFixed(5)}, 0.0, 0.998));
          return exp2(texture2D(tBase, q).rgb * 10.0 - 6.0 + (texture2D(tDetail, q).rgb - 0.5) * 5.0);
        }
        void main(){
          float lat = (vUv.y - 0.5) * 3.14159265, up = max(sin(lat), 0.0);
          vec3 day = photo(vUv.x, abs(lat));
          // Haze along the horizon, and a plain hazy tone below it.
          vec3 haze = vec3(0.56, 0.68, 0.82);
          day = mix(day, haze, max(exp(-up * 9.0) * 0.55, smoothstep(0.02, -0.12, lat)));
          float lum = dot(day, vec3(0.3, 0.5, 0.2));
          vec3 night = vec3(0.006, 0.0095, 0.021) + vec3(0.075, 0.05, 0.032) * exp(-up * 5.0) + vec3(0.022, 0.019, 0.02) * min(lum, 1.4) * 0.6;
          // How clear the sky is here: stars show only where there are no clouds.
          gl_FragColor = vec4(mix(day, night, uNight), 1.0 - smoothstep(0.35, 0.8, lum));
        }`,
        {
          depthTest: false,
          depthWrite: false,
          uniforms: { tBase: { value: picture('sky-base.png', { mips: false }) }, tDetail: { value: picture('sky.webp', { mips: false }) } },
        },
      ),
    );
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(3000, 32, 16),
      plain(
        'sky',
        'varying vec3 vDir; void main(){ vDir = position; gl_Position = (projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0)).xyww; }',
        /* glsl */ `varying vec3 vDir; uniform float uNight, uPlain; uniform vec3 uSunDir;
        ${NOISE}${SKY}
        float h(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        void main(){
          vec3 d = normalize(vDir), c = skyAt(d, 0.0);
          float s = dot(d, uSunDir);
          if (uPlain < 0.5) {
            float disc = smoothstep(0.999975, 0.99999, s) * 420.0 + 14.0 * exp((s - 1.0) * 9000.0) + 1.4 * exp((s - 1.0) * 700.0);
            c += (1.0 - uNight) * vec3(1.0, 0.93, 0.8) * disc;
          }
          if (uNight > 0.01) {
            vec3 sp = d * 420.0, sc = floor(sp);
            float clear = textureLod(tSky, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5), 0.0).a;
            c += uNight * step(0.9993, h(sc)) * (0.25 + 0.75 * h(sc + 9.0)) * smoothstep(0.45, 0.1, length(fract(sp) - 0.5)) * smoothstep(0.1, 0.4, d.y) * clear * vec3(0.5, 0.55, 0.65);
          }
          gl_FragColor = vec4(c, 0.0);
        }`,
        { side: THREE.BackSide, depthWrite: false, uniforms: { tSky: shared.tSky, uPlain: shared.uPlain, uSunDir: shared.uSunDir } },
      ),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 4; // after solid things, so hidden sky costs nothing
  }

  setNight(renderer: THREE.WebGLRenderer, night: boolean): void {
    shared.uNight.value = night ? 1 : 0;
    shared.uSunCol.value.copy(night ? MOONLIGHT : DAYLIGHT);
    shared.uSkyOn.value.forEach((v, i) => v.fromArray(SKYLIGHT[night ? 'night' : 'day'], i * 3));
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
  }

  get material(): THREE.Material {
    return this.quad.material as THREE.Material;
  }
}
