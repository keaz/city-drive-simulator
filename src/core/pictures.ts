import * as THREE from 'three';

// Pictures are fetched and unpacked beside the main thread, all at once, while the city is built.

const waiting: Promise<void>[] = [];
let done = 0;

export interface PictureOptions {
  /** Holds colours for the eye (not slopes or other numbers). */
  colour?: boolean;
  wrap?: THREE.Wrapping;
  anisotropy?: number;
  mips?: boolean;
}

/** Returns at once; the picture itself follows. Row 0 of the file is at v = 0. */
export function picture(file: string, o: PictureOptions = {}): THREE.Texture {
  const t = new THREE.Texture();
  t.flipY = false;
  t.wrapS = t.wrapT = o.wrap ?? THREE.RepeatWrapping;
  t.anisotropy = o.anisotropy ?? 1;
  if (o.colour) t.colorSpace = THREE.SRGBColorSpace;
  if (o.mips === false) {
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
  }
  const ready = fetch(`${import.meta.env.BASE_URL}assets/${file}`)
    .then((r) => {
      if (!r.ok) throw new Error(`${file}: ${String(r.status)}`);
      return r.blob();
    })
    .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
    .then((b) => {
      t.image = b;
      t.needsUpdate = true;
      done++;
    });
  waiting.push(ready);
  t.userData['ready'] = ready;
  return t;
}

const late: (() => Promise<void>)[] = [];
/** Fetches what the game can start without, one after the other. */
export async function loadLate(): Promise<void> {
  for (const load of late.splice(0)) await load();
}

/** A tall picture with squares one below the other, as the layers of one texture. It comes after the start; until then every layer is one plain tone from `tones`. */
export function layered(file: string, tones: readonly (readonly [number, number, number])[], colour: boolean, anisotropy: number): THREE.DataArrayTexture {
  const count = tones.length;
  const t = new THREE.DataArrayTexture(Uint8Array.from(tones.flatMap((v) => [...v, 255])), 1, 1, count);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  late.push(async () => {
    const r = await fetch(`${import.meta.env.BASE_URL}assets/${file}`);
    if (!r.ok) throw new Error(`${file}: ${String(r.status)}`);
    // Phones get half the size: less to keep in memory.
    const small = matchMedia('(pointer: coarse)').matches ? 2 : 1;
    const whole = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const size = whole.width / small;
    const data = new Uint8Array(size * size * 4 * count);
    const c = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })!;
    for (let i = 0; i < count; i++) {
      c.drawImage(whole, 0, i * whole.width, whole.width, whole.width, 0, 0, size, size);
      data.set(c.getImageData(0, 0, size, size).data, i * size * size * 4);
      await new Promise((go) => setTimeout(go, 12));
    }
    whole.close();
    t.dispose();
    t.image = { data, width: size, height: size, depth: count };
    t.needsUpdate = true;
  });
  return t;
}

/** Resolves when this picture can be drawn with. */
export const pictureReady = (t: THREE.Texture): Promise<void> => t.userData['ready'] as Promise<void>;
export const picturesLoaded = (): Promise<unknown> => Promise.all(waiting);
export const pictureProgress = (): number => done / Math.max(1, waiting.length);
