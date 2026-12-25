import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, UnsignedByteType } from 'three/webgpu';

/**
 * Copies RGBA pixel rows from a top-down buffer (`ImageData.data`) into a bottom-up
 * `Uint8Array` for `DataTexture` (with `flipY = false`), matching `CanvasTexture`'s
 * orientation identically on both WebGPU and WebGL2 while uploading via `queue.writeTexture`
 * instead of `copyExternalImageToTexture` (which stalls Dawn/Mesa on Intel UHD for 2+ s).
 */
export function flipRowsInto(src: Uint8ClampedArray | Uint8Array, width: number, height: number, dst: Uint8Array): Uint8Array {
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcOff = (height - 1 - y) * rowBytes;
    const dstOff = y * rowBytes;
    dst.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return dst;
}

/** Creates a CPU-backed 2D canvas (`willReadFrequently: true`) so `getImageData` never stalls the GPU. */
export function makeCpuCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

/** Builds a mipmapped `DataTexture` from a 2D canvas's current pixels. */
export function canvasToDataTexture(canvas: HTMLCanvasElement): DataTexture {
  const w = Math.max(1, canvas.width);
  const h = Math.max(1, canvas.height);
  const data = new Uint8Array(w * h * 4);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) flipRowsInto(ctx.getImageData(0, 0, w, h).data, w, h, data);
  const tex = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/** Updates an existing `DataTexture` in place from `canvas` without allocating a new buffer. */
export function updateDataTextureFromCanvas(canvas: HTMLCanvasElement, texture: DataTexture): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, w, h).data;
  const dst = texture.image.data as Uint8Array;
  flipRowsInto(img, w, h, dst);
  texture.needsUpdate = true;
}

/** Builds a mipmapped `DataTexture` directly from top-down RGBA bytes (no canvas needed). */
export function bytesToDataTexture(rgba: Uint8ClampedArray | Uint8Array | null, width: number, height: number): DataTexture {
  const data = new Uint8Array(width * height * 4);
  if (rgba) flipRowsInto(rgba, width, height, data);
  const tex = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}
