import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { DEPTH_FIRST_MIN_INDICES, shouldUseDepthFirst } from '../src/map-models';
import { hideGlassSlices, isGroundFlushGeometry, showGlassSlices, type GlassIndexSlice } from '../src/world-view';

describe('render batching and culling helpers', () => {
  it('batches breakable glass panes by zeroing and restoring only the targeted index slice', () => {
    const raw = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    const attr = new BufferAttribute(raw, 1);
    const paneA: GlassIndexSlice = { attr, array: raw, start: 0, count: 6, saved: raw.slice(0, 6) };
    const paneB: GlassIndexSlice = { attr, array: raw, start: 6, count: 6, saved: raw.slice(6, 12) };

    hideGlassSlices([paneA]);
    expect(Array.from(raw.slice(0, 6))).toEqual([0, 0, 0, 0, 0, 0]);
    // Sibling pane in the same merged draw call stays intact.
    expect(Array.from(raw.slice(6, 12))).toEqual([4, 5, 6, 4, 6, 7]);

    showGlassSlices([paneA]);
    expect(Array.from(raw)).toEqual([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);

    hideGlassSlices([paneB]);
    expect(Array.from(raw.slice(0, 6))).toEqual([0, 1, 2, 0, 2, 3]);
    expect(Array.from(raw.slice(6, 12))).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('skips depth-prepass twins on small trim/stripe meshes and keeps them on large occluders', () => {
    const small = new BufferGeometry();
    small.setIndex(new BufferAttribute(new Uint32Array(DEPTH_FIRST_MIN_INDICES - 6), 1));
    expect(shouldUseDepthFirst(small)).toBe(false);

    const large = new BufferGeometry();
    large.setIndex(new BufferAttribute(new Uint32Array(DEPTH_FIRST_MIN_INDICES), 1));
    expect(shouldUseDepthFirst(large)).toBe(true);
  });

  it('detects ground-flush surface markings so they skip shadow casting while raised geometry keeps casting', () => {
    const stripe = new BufferGeometry();
    stripe.setAttribute('position', new BufferAttribute(new Float32Array([0, 0.002, 0, 2, 0.002, 0, 2, 0.014, 1]), 3));
    expect(isGroundFlushGeometry(stripe)).toBe(true);

    const wall = new BufferGeometry();
    wall.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 2, 0, 0, 2, 2.5, 0]), 3));
    expect(isGroundFlushGeometry(wall)).toBe(false);
  });
});
