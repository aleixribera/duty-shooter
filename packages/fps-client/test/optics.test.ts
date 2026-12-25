import { readFile } from 'node:fs/promises';
import { WEAPON_IDS, slotsOf, type OpticId } from '@duty-shooter/fps-core';
import { Box3, Group, Mesh, Object3D, Quaternion, Raycaster, Vector3, type Material } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { buildM4A1 } from '../src/viewmodel/m4a1';
import { OPTICS, OPTIC_MOUNTS, SIGHT_WINDOW, VANTAGE_WINDOW, addSightWindow, mountOptic, type SightWindowSpec } from '../src/viewmodel/optics';
import { RETICLE_SHAPES } from '../src/customize';

/** A GLB with its textures left out: Node has no image decoder, and only the shapes and material names matter here. */
function untextured(bytes: Buffer): ArrayBuffer {
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as Record<string, unknown> & { materials?: Record<string, unknown>[] };
  delete json['images'];
  delete json['textures'];
  delete json['samplers'];
  for (const m of json.materials ?? []) {
    delete m['normalTexture'];
    delete m['occlusionTexture'];
    delete m['emissiveTexture'];
    const pbr = m['pbrMetallicRoughness'] as Record<string, unknown> | undefined;
    if (pbr) {
      delete pbr['baseColorTexture'];
      delete pbr['metallicRoughnessTexture'];
    }
  }
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const head = Buffer.alloc(20);
  const rest = bytes.subarray(20 + jsonLength);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Uint8Array.from(Buffer.concat([head, Buffer.from(text, 'utf8'), rest])).buffer;
}

async function load(name: string): Promise<Object3D> {
  const bytes = await readFile(new URL(`../src/viewmodel/assets/${name}.glb`, import.meta.url));
  const scene = (await new GLTFLoader().parseAsync(untextured(bytes), '')).scene;
  scene.updateMatrixWorld(true);
  return scene;
}

/** What a ray from behind the optic, down gun -Z at (x, y), meets: each hit's finish (`lens.001` reads `lens`). */
function along(scene: Object3D, x: number, y: number, from = 0.3): string[] {
  const ray = new Raycaster(new Vector3(x, y, from), new Vector3(0, 0, -1), 0, 0.6);
  return ray.intersectObject(scene, true).map((h) => ((h.object as Mesh).material as Material).name.replace(/\.\d+$/, ''));
}

describe('rail optics (ticket 19)', () => {
  it('has a mount on every gun that takes an optic, and on no other', () => {
    const takes = WEAPON_IDS.filter((id) => slotsOf(id).includes('optic')).sort();
    expect(Object.keys(OPTIC_MOUNTS).sort()).toEqual(takes);
  });

  it.each(['reflex', 'prism'] as OpticId[])('the %s: the eye on its axis looks through open glass onto the reticle', async (optic) => {
    const scene = await load(optic);
    const axis = OPTICS[optic].axis;
    // Dead on the axis, the reticle's centre is the first thing in the way (through the glass, if it has one).
    const centre = along(scene, 0, axis).filter((f) => f !== 'lens');
    expect(centre[0]).toBe('red_insert');
    // Beside it, inside the window, nothing but glass: the view through is open.
    for (const [dx, dy] of [[0.006, 0], [-0.006, 0], [0, 0.005]]) {
      expect(along(scene, dx!, axis + dy!).filter((f) => f !== 'lens')).toEqual([]);
    }
  });

  it.each(['reflex', 'prism'] as OpticId[])('the %s: each reticle a player may pick is its own part, lit on the axis (PLAN item 7)', async (optic) => {
    const scene = await load(optic);
    const axis = OPTICS[optic].axis;
    for (const shape of RETICLE_SHAPES) {
      const alone = scene.clone();
      alone.updateMatrixWorld(true);
      expect(alone.getObjectByName(`reticle_${shape}`), shape).toBeTruthy();
      // The others taken out: this one alone holds the aim point.
      for (const other of RETICLE_SHAPES) if (other !== shape) alone.getObjectByName(`reticle_${other}`)?.removeFromParent();
      expect(along(alone, 0, axis).filter((f) => f !== 'lens')[0], shape).toBe('red_insert');
    }
  });

  // Review 2026-11-14a: the gun's own front post and barrel, and the far end of the tube, sat in the magnified sight
  // picture, and the reticle's post ran on past the glass. The window clears all of it to the world.
  it.each([
    ['prism', 'prism', OPTICS.prism.window!, 0.1],
    // The Vantage's optic is part of the gun; the ray starts just behind its eyecup, clear of the stock.
    ['dmr', 'the Vantage', VANTAGE_WINDOW, 0.045],
  ] as [string, string, SightWindowSpec, number][])('%s: past the reticle, the eye down the bore meets the sight window before anything of the gun', async (name, _label, spec, from) => {
    const scene = await load(name);
    addSightWindow(scene, spec);
    scene.updateMatrixWorld(true);
    const [x, y, z] = spec.at;
    // The reticle stands nearer the eye (gun +Z) than the window, which would hide it otherwise.
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || (mesh.material as Material).name.replace(/\.\d+$/, '') !== 'red_insert') return;
      expect(new Box3().setFromObject(mesh).min.z, mesh.name).toBeGreaterThan(z);
    });
    // Out to the bore's edge all round (off the axis, where the disc's triangles all meet): nothing of the gun before the window, so its edge is the bore's circle.
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      for (const r of [0.5, 0.9, 0.97]) {
        const hits = along(scene, x + Math.cos(a) * spec.radius * r, y + Math.sin(a) * spec.radius * r, from).filter((f) => f !== 'red_insert' && f !== 'lens');
        expect(hits[0], `${name} at ${k}/16, ${r} of the radius`).toBe(SIGHT_WINDOW);
      }
    }
  });

  // Review 2026-11-14b, "the Prism tunnel": aimed, the eyecup filled the view and the picture was a small circle at
  // the end of a dark tube (the window 0.40 of the eyecup's width). Its picture now fills most of the eyepiece.
  it('the prism, aimed: the clear picture fills most of the eyecup round it', async () => {
    const scene = await load('prism');
    const { axis, rear, eyeRelief, window } = OPTICS.prism;
    let rim = 0;
    const p = new Vector3();
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || (mesh.material as Material).name.replace(/\.\d+$/, '') !== 'rubber') return;
      const at = mesh.geometry.getAttribute('position');
      for (let i = 0; i < at.count; i++) {
        p.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
        rim = Math.max(rim, Math.hypot(p.x, p.y - axis));
      }
    });
    expect(rim).toBeGreaterThan(0.01);
    const eye = rear + eyeRelief;
    const picture = window!.radius / (eye - window!.at[2]);
    expect(picture / (rim / eyeRelief)).toBeGreaterThan(0.7);
    // And big on screen: the first-person view aimed is about 47 degrees tall at the default field of view (`viewmodel.ts`;
    // the old picture measured 480 of 1080 rows), and the picture now takes over two thirds of its height.
    expect(picture / Math.tan((47 / 2) * (Math.PI / 180))).toBeGreaterThan(0.66);
  });

  it('an optic on a moving part sits at its mount while the part is at rest, and turns with it', () => {
    const gun = new Group();
    const cover = new Object3D();
    cover.name = 'cover';
    cover.position.set(0, 0.056, -0.128);
    cover.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), 0.3);
    gun.add(cover);
    const rest = { position: cover.position.clone(), quaternion: cover.quaternion.clone() };
    const node = mountOptic(gun, new Object3D(), 'reflex', { reflex: [0, 0.08, -0.01], prism: [0, 0.08, -0.01], on: 'cover' }, rest);
    gun.updateMatrixWorld(true);
    expect(node.parent).toBe(cover);
    const at = node.getWorldPosition(new Vector3());
    expect(at.distanceTo(new Vector3(0, 0.08, -0.01))).toBeLessThan(1e-9);
    expect(node.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion())).toBeLessThan(1e-9);
    // The cover lifts: the optic leaves the rail with it.
    cover.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.4));
    gun.updateMatrixWorld(true);
    expect(node.getWorldPosition(new Vector3()).y).toBeGreaterThan(0.12);
  });

  // The Breacher has no irons to fold: its bead sits below the optic's sight line.
  it('the guns whose sights stand in the optic view fold them', async () => {
    for (const name of ['smg', 'lmg', 'burst']) expect((await load(name)).getObjectByName('irons'), name).toBeTruthy();
    const m4 = buildM4A1({ detail: 'high' });
    expect(m4.root.getObjectByName('frontSightPost')).toBeTruthy();
    m4.dispose();
  });

  // Review 2026-11-14h: the reflex housing filled ~51% of screen height at 7 cm eye relief and overlapped damage text.
  it('the reflex, aimed: its housing stays compact and open on screen without crowding the centre', async () => {
    const scene = await load('reflex');
    const { axis, rear, eyeRelief } = OPTICS.reflex;
    const box = new Box3().setFromObject(scene);
    const halfWidth = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
    const topAboveAxis = box.max.y - axis;
    const halfFovTan = Math.tan((44 / 2) * (Math.PI / 180));
    // At default aimed viewmodel FOV (44 deg), the hood's top stays well inside the middle third of the screen.
    expect((topAboveAxis / eyeRelief) / halfFovTan).toBeLessThan(0.32);
    // Horizontal half-footprint (including the right-side clamp bolt) stays well clear of the right-side damage numbers.
    expect((halfWidth / eyeRelief) / (halfFovTan * (16 / 9))).toBeLessThan(0.22);
    expect(rear + eyeRelief).toBeGreaterThan(0.12);
  });
});
