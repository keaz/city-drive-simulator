import * as THREE from 'three';
import { shared } from '../core/light.ts';
import { OVERLAY, plain } from '../core/lit.ts';

const DROPS = 6500;

/** Falling rain in a box round the viewer. Drops that leave it on one side come in again on the other. */
export function buildRain(): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aDrop', new THREE.InstancedBufferAttribute(Float32Array.from({ length: DROPS * 4 }, () => Math.random()), 4));
  g.instanceCount = DROPS;
  const m = plain(
    'rain',
    /* glsl */ `attribute vec4 aDrop; uniform vec3 uEye; uniform float uTime; varying float vK, vAcross;
    const vec3 BOX = vec3(26.0, 15.0, 26.0);
    void main(){
      float fall = 8.5 + 2.5 * aDrop.w; vec3 wind = vec3(0.9, -fall, 0.5);
      vec3 p = mod(aDrop.xyz * BOX + wind * uTime - uEye, BOX) - 0.5 * BOX + uEye;
      vec3 way = normalize(wind), to = p - uEye; float d = length(to);
      vec3 side = normalize(cross(way, to));
      // Never thinner than about a pixel, but paler instead.
      float wide = max(0.0035, d * 0.0011);
      p += side * position.x * wide - way * position.y * (0.28 + 0.2 * aDrop.w);
      vAcross = position.x;
      vK = smoothstep(1.2, 2.5, d) * smoothstep(13.0, 8.0, d) * 0.0035 / wide * step(0.2, p.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`,
    'varying float vK, vAcross; uniform vec3 uSkyOn[4]; uniform float uLamps; void main(){ gl_FragColor = vec4(uSkyOn[0] * 2.6 + vec3(0.1, 0.09, 0.08) * uLamps, 0.95 * vK * (1.0 - vAcross * vAcross)); }',
    { ...OVERLAY, uniforms: { uEye: shared.uEye, uSkyOn: shared.uSkyOn } },
  );
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  mesh.name = 'rain';
  return mesh;
}
