import { clamp, dot, exp, float, max, mix, pow, smoothstep, time, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { cloudCover, horizonColor, skyZenith, sunColor, sunDir } from './surface-materials';
import { cloudAt } from './surface-tiles';

type N = Node<'float'>;
type N2 = Node<'vec2'>;
type N3 = Node<'vec3'>;

/** How fast the clouds drift (sky units a second). */
const DRIFT = 0.00022;
/** How far toward the sun (sky units) a cloud is asked what lies between it and the light. */
const LIGHT_STEP = 0.022;

/** How much cloud stands at a sky point, 0 to 1: the heaps, gathered where the weather has them, by how much of the sky is cloud. */
function heaped(c: { r: N; g: N }): N {
  const floor = mix(float(0.86), float(0.3), cloudCover);
  return smoothstep(floor, floor.add(0.34), c.r.mul(0.72).add(c.g.mul(0.42))) as N;
}

/**
 * The sky as it is drawn. Behind: the air, deep overhead and pale toward the
 * horizon, bright round the sun, with the sun's own disc. In front: cloud in
 * soft heaps, each lit by what stands between it and the sun (so a bank is
 * bright on its sunward side and grey underneath), thinning to a lit fringe at
 * its edge and sinking into the haze toward the horizon. Three reads of the
 * cloud picture on pixels with nothing else to do; the bake and the
 * reflections keep the plain sky.
 */
export function cloudySky(d: N3): N3 {
  const up = max(d.y, float(0.012));
  const facing = max(dot(d, sunDir), float(0));

  // The air: deep overhead zenith transitioning into a warm Rayleigh/Mie horizon scatter belt and multi-lobe sun corona.
  const deep = mix(horizonColor, skyZenith, pow(up, float(0.45)));
  const warmHorizon = mix(horizonColor, sunColor.mul(0.5).add(horizonColor.mul(0.55)), pow(facing, float(2)).mul(0.55));
  const band = warmHorizon.mul(exp(up.mul(-7.5)).mul(0.28).add(exp(up.mul(-22)).mul(0.16)));
  // Multi-lobe Mie forward-scattering aureole + solar corona (zero extra passes).
  const mie = pow(facing, float(3)).mul(0.085)
    .add(pow(facing, float(14)).mul(0.17))
    .add(pow(facing, float(80)).mul(0.36))
    .add(pow(facing, float(650)).mul(1.9));
  const glow = sunColor.mul(mie);
  const disc = sunColor.mul(smoothstep(float(0.99962), float(0.99986), facing).mul(26));
  const air = deep.add(band).add(glow);

  // The cloud deck: a flat ceiling seen from below, so it crowds toward the horizon.
  const drift = vec2(time.mul(DRIFT), time.mul(DRIFT * 0.4));
  const sky = vec2(d.x, d.z).div(up.add(0.3)).mul(0.5).add(drift) as N2;
  const here = cloudAt(sky);
  const fine = cloudAt(sky.mul(3.3).add(drift.mul(1.7)) as N2) as unknown as { b: N };
  const body = heaped(here);
  // Fine billows eat the edge and leave the middle.
  const shape = clamp(body.sub(fine.b.mul(float(1).sub(body)).mul(0.55)).mul(1.25), float(0), float(1)) as N;
  const low = smoothstep(float(0.0), float(0.11), d.y);
  const cover = smoothstep(float(0.02), float(0.5), shape).mul(low) as N;

  // Light: stronger sunlit-rim vs cool-belly contrast from the same 3 cloud samples.
  const between = heaped(cloudAt(sky.add(vec2(sunDir.x, sunDir.z).mul(LIGHT_STEP)) as N2));
  const reached = exp(between.mul(-1.95).sub(shape.mul(1.05)));
  const lit = sunColor.mul(0.64).add(horizonColor.mul(0.28));
  const shade = skyZenith.mul(0.36).add(horizonColor.mul(0.14)).add(vec3(0.02, 0.032, 0.058));
  // Silver/gold sunlit rim where thin cloud edges catch forward-scattered light near the sun.
  const rimScatter = pow(facing, float(6)).mul(0.32).add(pow(facing, float(24)).mul(0.85));
  const fringe = sunColor.mul(rimScatter.mul(float(1).sub(shape.mul(0.85))));
  const far = exp(up.mul(-7));
  const cloud = mix(mix(shade, lit, reached).add(fringe), warmHorizon.mul(1.04), far.mul(0.75)) as N3;

  // The sun burns through thin cloud and is hidden by thick.
  return mix(air.add(disc.mul(float(1).sub(cover).mul(float(1).sub(cover)))), cloud, cover.mul(0.96)) as N3;
}
