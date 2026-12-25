import { describe, expect, it } from 'vitest';
import { bytesToDataTexture, flipRowsInto } from '../src/canvas-texture';

describe('canvas-texture', () => {
  it('flips top-down RGBA rows into bottom-up DataTexture order without mutating source', () => {
    // 2x2 image: top row red/green, bottom row blue/white
    const src = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 255, 255, 255, 255,
    ]);
    const dst = new Uint8Array(src.length);
    flipRowsInto(src, 2, 2, dst);
    expect([...dst]).toEqual([
      0, 0, 255, 255, 255, 255, 255, 255,
      255, 0, 0, 255, 0, 255, 0, 255,
    ]);
  });

  it('builds a mipmapped DataTexture with flipY false directly from bytes', () => {
    const src = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]);
    const tex = bytesToDataTexture(src, 1, 2);
    expect(tex.flipY).toBe(false);
    expect(tex.generateMipmaps).toBe(true);
    expect([...(tex.image.data as Uint8Array)]).toEqual([40, 50, 60, 255, 10, 20, 30, 255]);
    tex.dispose();
  });
});
