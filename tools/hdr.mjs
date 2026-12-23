import { readFile } from 'node:fs/promises';

/** Reads a Radiance .hdr picture into linear red, green, blue. */
export async function readHdr(file) {
  const b = await readFile(file);
  let at = 0;
  const line = () => {
    const from = at;
    while (b[at] !== 10) at++;
    return b.toString('latin1', from, at++);
  };
  while (line() !== '');
  const [, h, , w] = line().split(' ');
  const width = Number(w);
  const height = Number(h);
  const data = new Float32Array(width * height * 3);
  const row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    at += 4; // marks a packed row and repeats its width
    for (let c = 0; c < 4; c++)
      for (let x = 0; x < width; ) {
        const n = b[at++];
        if (n > 128) {
          row.fill(b[at++], c * width + x, c * width + x + n - 128);
          x += n - 128;
        } else {
          for (let i = 0; i < n; i++) row[c * width + x + i] = b[at++];
          x += n;
        }
      }
    for (let x = 0; x < width; x++) {
      const e = row[3 * width + x];
      const k = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) data[(y * width + x) * 3 + c] = row[c * width + x] * k;
    }
  }
  return { width, height, data };
}
