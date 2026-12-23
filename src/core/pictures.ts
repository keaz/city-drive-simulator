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
  waiting.push(
    fetch(`${import.meta.env.BASE_URL}assets/${file}`)
      .then((r) => {
        if (!r.ok) throw new Error(`${file}: ${String(r.status)}`);
        return r.blob();
      })
      .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then((b) => {
        t.image = b;
        t.needsUpdate = true;
        done++;
      }),
  );
  return t;
}

export const picturesLoaded = (): Promise<unknown> => Promise.all(waiting);
export const pictureProgress = (): number => done / Math.max(1, waiting.length);
