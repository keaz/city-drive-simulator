import * as THREE from 'three';

/** Live picture of the surroundings for the car's paint and glass, one side per frame. */
export class Reflections {
  private readonly target: THREE.WebGLCubeRenderTarget;
  private readonly cube: THREE.CubeCamera;
  private readonly pmrem: THREE.PMREMGenerator;
  private out: THREE.WebGLRenderTarget | null = null;
  private face = 0;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size: number) {
    this.renderer = renderer;
    this.scene = scene;
    this.target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
    this.cube = new THREE.CubeCamera(0.3, 3500, this.target);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    scene.add(this.cube);
  }

  get texture(): THREE.Texture | null {
    return this.out?.texture ?? null;
  }

  /** `all` redraws every side at once, for the start and after jumps. */
  update(at: THREE.Vector3, hide: readonly THREE.Object3D[], all = false): void {
    const shown = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    this.cube.position.copy(at);
    this.cube.updateMatrixWorld();
    if (all || !this.out) {
      this.cube.update(this.renderer, this.scene);
      this.face = 0;
      this.filter();
    } else {
      this.renderer.setRenderTarget(this.target, this.face);
      this.renderer.render(this.scene, this.cube.children[this.face] as THREE.Camera);
      this.face = (this.face + 1) % 6;
      if (this.face % 2 === 0) this.filter();
      this.renderer.setRenderTarget(null);
    }
    hide.forEach((o, i) => (o.visible = shown[i] ?? true));
  }

  private filter(): void {
    this.out = this.pmrem.fromCubemap(this.target.texture, this.out as THREE.WebGLCubeRenderTarget | null);
  }
}
