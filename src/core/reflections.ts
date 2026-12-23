import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { shared } from './light.ts';
import { plain } from './lit.ts';

/** Live picture of the surroundings for the car's paint and glass, drawn one side at a time. */
export class Reflections {
  readonly target: THREE.WebGLCubeRenderTarget;
  readonly uniform: { value: THREE.Texture };
  private readonly cube: THREE.CubeCamera;
  /**
   * Every side is drawn here first and then copied. Because this has the format of the main picture,
   * the graphics card prepares each material once and not twice, which makes the first start shorter.
   */
  private readonly sheet: THREE.WebGLRenderTarget;
  private readonly copy: FullScreenQuad;
  private side = 0;
  private wait = 0;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size: number) {
    this.renderer = renderer;
    this.scene = scene;
    this.target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.sheet = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.copy = new FullScreenQuad(
      plain(
        'mirror-side',
        'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
        'uniform sampler2D tMap; void main(){ gl_FragColor = texelFetch(tMap, ivec2(gl_FragCoord.xy), 0); }',
        { depthTest: false, depthWrite: false, uniforms: { tMap: { value: this.sheet.texture } } },
      ),
    );
    this.cube = new THREE.CubeCamera(0.3, 3500, this.target);
    this.cube.coordinateSystem = renderer.coordinateSystem;
    this.cube.updateCoordinateSystem();
    this.uniform = { value: this.target.texture };
    scene.add(this.cube);
  }

  get material(): THREE.Material {
    return this.copy.material as THREE.Material;
  }

  /** Edge samples per pixel, the same number as in the main picture. */
  set samples(n: number) {
    if (this.sheet.samples === n) return;
    this.sheet.dispose();
    this.sheet.samples = n;
  }

  private draw(side: number): void {
    this.renderer.setRenderTarget(this.sheet);
    this.renderer.render(this.scene, this.cube.children[side] as THREE.Camera);
    this.renderer.setRenderTarget(this.target, side);
    this.copy.render(this.renderer);
  }

  /** Draws one side every `pace` frames, or all six at once at the start and after jumps. */
  update(at: THREE.Vector3, hide: readonly THREE.Object3D[], pace: number, all = false): void {
    if (!all && ++this.wait < pace) return;
    this.wait = 0;
    const shown = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    shared.uPlain.value = 1;
    this.cube.position.copy(at);
    this.cube.updateMatrixWorld();
    if (all) {
      // The smaller copies of the picture are only needed once, after the last side.
      for (let i = 0; i < 6; i++) {
        this.target.texture.generateMipmaps = i === 5;
        this.draw(i);
      }
    } else {
      this.draw(this.side);
      this.side = (this.side + 1) % 6;
    }
    this.renderer.setRenderTarget(null);
    shared.uPlain.value = 0;
    hide.forEach((o, i) => (o.visible = shown[i] ?? true));
  }
}
