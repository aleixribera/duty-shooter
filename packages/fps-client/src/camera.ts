import { STATS, angleDelta, heldRow, mantleDuration, type MantleBand, type PlayerOutput, type Vec3 } from '@duty-shooter/fps-core';
import { PerspectiveCamera } from 'three/webgpu';
import { Stride, fallSpeed, gaitOf, onFoot, strafeSpeed } from './motion';
import { adsFovDeg, verticalFov, type Settings } from './settings';
import { Spring } from './spring';
export { shotPose } from './surfaces/ending';

const DEG = Math.PI / 180;

/** Duration (s) of the killer-focus death cam in arena modes. */
export const DEATH_CAM_DURATION = 2.5;

/**
 * Smoothly turns and eases the death camera from the victim's death eye pose toward the killer's live position.
 * Pure helper so unit tests can verify angle convergence and wall-safe slight drop/pullback.
 */
export function deathCamPose(
  deathEye: Vec3,
  currentYaw: number,
  currentPitch: number,
  killerTarget: Vec3 | null,
  elapsed: number,
  dt: number,
): { readonly position: Vec3; readonly yaw: number; readonly pitch: number } {
  const drop = Math.min(1, Math.max(0, elapsed / 0.45));
  const easeDrop = drop * drop * (3 - 2 * drop);
  // Gentle 0.35 m drop toward the ground so the view feels like falling without clipping into the floor.
  const position: Vec3 = [deathEye[0], deathEye[1] - 0.35 * easeDrop, deathEye[2]];
  if (!killerTarget) return { position, yaw: currentYaw, pitch: currentPitch };
  const dx = killerTarget[0] - position[0];
  const dy = killerTarget[1] - position[1];
  const dz = killerTarget[2] - position[2];
  const horiz = Math.hypot(dx, dz);
  if (horiz < 1e-4 && Math.abs(dy) < 1e-4) return { position, yaw: currentYaw, pitch: currentPitch };
  const targetYaw = Math.atan2(-dx, -dz);
  const targetPitch = Math.max(-75 * DEG, Math.min(75 * DEG, Math.atan2(dy, Math.max(1e-4, horiz))));
  const k = 1 - Math.exp(-Math.max(0, dt) * 6.5);
  return {
    position,
    yaw: currentYaw + angleDelta(currentYaw, targetYaw) * k,
    pitch: currentPitch + (targetPitch - currentPitch) * k,
  };
}

/** Final-kill / round-win slow-mo climax duration (s) and visual time dilation factor. */
export const SLOW_MO_DURATION = 1.8;
export const SLOW_MO_SCALE = 0.25;

/**
 * Visual time scale during the final-kill / round-win slow-mo climax: 0.25x through the climax,
 * easing smoothly back to 1.0x in the final 0.25 s; always 1.0x when `reducedMotion` is true
 * or once `elapsed >= duration` (hard timeout guarantee so match end / results never stall).
 */
export function slowMoTimeScale(elapsed: number, duration: number = SLOW_MO_DURATION, reducedMotion = false): number {
  if (reducedMotion || !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= duration || duration <= 0) return 1;
  const rampOut = 0.25;
  if (elapsed <= duration - rampOut) return SLOW_MO_SCALE;
  const t = Math.min(1, (elapsed - (duration - rampOut)) / rampOut);
  return SLOW_MO_SCALE + (1 - SLOW_MO_SCALE) * (t * t * (3 - 2 * t));
}

/** Movement FOV, as a multiplier: punchy kick at sprint and slide speed, eased crisply in and out, and never while aiming. */
export const MOVE_FOV: Partial<Record<PlayerOutput['movement'], number>> = { sprint: 1.06, slide: 1.09 };
/** Ease-in / ease-out time constants (s) for movement FOV momentum. */
const MOVE_FOV_IN = 0.09;
const MOVE_FOV_OUT = 0.13;

/**
 * Subtle incoming near-miss micro-camera-flinch (degrees), purely visual
 * shake with zero impairment to aim control. Returns zeros when the round
 * passed too far away (`intensity < 0.3`).
 */
export function nearMissFlinch(intensity: number, side: number): { readonly pitch: number; readonly yaw: number; readonly roll: number } {
  const k = Math.min(1, Math.max(0, (intensity - 0.3) / 0.7));
  if (k <= 0) return { pitch: 0, yaw: 0, roll: 0 };
  const dir = side >= 0 ? 1 : -1;
  return { pitch: 0.18 * k, yaw: 0.12 * k * dir, roll: 0.45 * k * dir };
}

/** Mechanical handling cues that trigger subtle visual camera micro-roll/pitch impulses (explicitly never on kill). */
export type HandlingCue = 'magIn' | 'boltRelease' | 'pumpRack' | 'meleeHit' | 'draw';

const HANDLING_IMPULSE: Readonly<Record<HandlingCue, { readonly pitch: number; readonly yaw: number; readonly roll: number }>> = {
  magIn: { pitch: 0.32, yaw: -0.06, roll: -0.45 },
  boltRelease: { pitch: -0.26, yaw: 0.08, roll: 0.55 },
  pumpRack: { pitch: 0.36, yaw: 0.1, roll: 0.65 },
  meleeHit: { pitch: -0.55, yaw: -0.4, roll: 1.15 },
  draw: { pitch: -0.18, yaw: 0.04, roll: -0.28 },
};

/** Subtle micro-camera-roll/pitch impulse (degrees) for weapon mechanical actions (purely visual; zero aim impairment). */
export function handlingImpulse(cue: HandlingCue): { readonly pitch: number; readonly yaw: number; readonly roll: number } {
  return HANDLING_IMPULSE[cue];
}
/** Downed, the view lies this far over (degrees), head on the ground. */
const DOWNED_ROLL = 12;
/** A strafe leans the view into it by this much (degrees) at `FULL_STRAFE` m/s and past it. */
const STRAFE_ROLL = 1;
const FULL_STRAFE = 5;
/** Subtle velocity-coupled cadence camera roll during tactical sprint (degrees, zeroed while aimed or when cameraMotion is 0). */
export const SPRINT_STRIDE_ROLL = 0.65;
const FULL_SPRINT_SPEED = 7.2;
const FULL_SLIDE_SPEED = 9.5;
/** The walk's bob (m, top to bottom, at a sprint's pace): the eyes lowest as each foot lands. Up and down only, so the aim stays put. */
const BOB = 0.016;
/** What the landing spring is worth in metres, its kick per m/s of fall, and the most a fall kicks it. */
const DIP = 0.45;
const DIP_KICK = 0.2;
const DIP_MOST = 4;

/** The view's nod down at the ledge and lean as the body goes over (degrees), at the highest band; the lower bands do less. */
const MANTLE_NOD = 6;
const MANTLE_LEAN = 3.5;
/** Past a mantle's length by this much (s), a body still mantling is on its next one. */
export const MANTLE_AGAIN = 0.05;
const MANTLE_SIZE: Readonly<Record<MantleBand, number>> = { lowVault: 0.45, waist: 0.75, highClimb: 1 };

/**
 * The view through a mantle (ticket 67), `t` seconds into a `band` one: the
 * eyes go down to the ledge as the hands find it and come up as the body goes
 * over, leaning a little to the side the weight goes. Pitch and roll in
 * radians, nothing at either end.
 */
export function mantleView(band: MantleBand, t: number): { pitch: number; roll: number } {
  const f = Math.min(1, Math.max(0, t / mantleDuration(band)));
  const size = MANTLE_SIZE[band];
  return { pitch: -MANTLE_NOD * DEG * size * Math.sin(Math.PI * f) ** 2, roll: MANTLE_LEAN * DEG * size * Math.sin(2 * Math.PI * f) * (1 - f) };
}

export interface CameraFrame {
  /** The local player's outputs at the previous and latest tick. */
  readonly prev: PlayerOutput;
  readonly cur: PlayerOutput;
  /** How far the frame is between them, in [0, 1). */
  readonly alpha: number;
  /** View angles from the mouse right now (applied every frame). */
  readonly look: { readonly yaw: number; readonly pitch: number };
  /** The usercmd angles that produced `cur`; the difference to cur's angles is recoil and flinch. */
  readonly cmd: { readonly yaw: number; readonly pitch: number };
  /** Prediction-correction offset still being smoothed out (networked play). */
  readonly correction?: Vec3;
  /** Frame time in seconds. */
  readonly dt: number;
}

/**
 * The first-person camera: eye position interpolated between ticks, mouse
 * look applied every frame on top of the simulation's recoil and flinch,
 * smooth step-ups, a landing dip, slide and Downed tilt, ADS zoom, a slightly
 * wider view at speed and shot shake.
 *
 * Two settings scale what is only for feel (tickets 22 and 10). Camera motion
 * takes the bob, every roll, the landing dip and a mantle's nod: at 0 the view
 * moves only as the body and the mouse move it. FOV effects takes the wider
 * view at speed and the shake from shots, hits and blasts.
 */
export class FirstPersonCamera {
  readonly camera: PerspectiveCamera;
  #smoothY: number | null = null;
  #offsetYaw = 0;
  #offsetPitch = 0;
  #roll = 0;
  readonly #dip = new Spring(140, 16);
  readonly #shakePitch = new Spring(260, 22);
  readonly #shakeYaw = new Spring(260, 22);
  readonly #shakeRoll = new Spring(200, 18);
  /** The lean into a strafe, -1 to 1, on a spring. */
  readonly #strafe = new Spring(60, 13);
  readonly #stride = new Stride();
  #lastFeet: Vec3 | null = null;
  /** The two settings as of the last frame, for what arrives between frames (a landing, a shake). */
  #motion = 1;
  #effects = 1;
  #fovScale = 1;
  /** Seconds into the mantle under way, or null. */
  #mantleTime: number | null = null;

  constructor() {
    this.camera = new PerspectiveCamera(70, 16 / 9, 0.03, 2500);
    this.camera.rotation.order = 'YXZ';
  }

  /** Landing: dips the view by how fast the body came down (from the height it fell). */
  land(fallHeight: number): void {
    this.#dip.velocity -= Math.min(DIP_MOST, fallSpeed(fallHeight) * DIP_KICK);
  }

  /** The player's own footstep sounded: the bob lands with it. */
  footfall(): void {
    this.#stride.footfall();
  }

  /** Visual shake (degrees) from a shot, a hit or a blast, separate from the simulation's recoil. The FOV-effects setting scales it. */
  kick(pitch: number, yaw: number, roll: number): void {
    const by = DEG * 30 * this.#effects;
    this.#shakePitch.velocity += pitch * by;
    this.#shakeYaw.velocity += yaw * by;
    this.#shakeRoll.velocity += roll * by;
  }

  /** Subtle micro-camera-flinch from a close supersonic near-miss (purely visual; zero aim impairment). */
  nearMiss(intensity: number, side: number): void {
    const f = nearMissFlinch(intensity, side);
    if (f.pitch === 0 && f.yaw === 0 && f.roll === 0) return;
    this.kick(f.pitch, f.yaw, f.roll);
  }

  /** Subtle visual camera micro-roll/pitch impulse on mag-seat, bolt-release, pump-rack, draw, or melee impact (scaled by cameraMotion; zero aim impairment). */
  handling(cue: HandlingCue): void {
    if (this.#motion <= 0) return;
    const h = handlingImpulse(cue);
    const by = DEG * 30 * this.#motion;
    this.#shakePitch.velocity += h.pitch * by;
    this.#shakeYaw.velocity += h.yaw * by;
    this.#shakeRoll.velocity += h.roll * by;
  }

  update(frame: CameraFrame, settings: Settings): { position: Vec3; yaw: number; pitch: number } {
    const { prev, cur, alpha, dt } = frame;
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    const c = frame.correction ?? [0, 0, 0];
    const feet: Vec3 = [lerp(prev.position[0], cur.position[0]) + c[0], lerp(prev.position[1], cur.position[1]) + c[1], lerp(prev.position[2], cur.position[2]) + c[2]];
    const eyeY = feet[1] + lerp(prev.eyeHeight, cur.eyeHeight);
    const motion = (this.#motion = Math.min(1, Math.max(0, settings.cameraMotion)));
    this.#effects = Math.min(1, Math.max(0, settings.fovEffects));
    const ads = cur.weapon.ads;
    const eased = ads * ads * (3 - 2 * ads);

    // Step-ups: on the ground, ease the eye up instead of snapping.
    const grounded = cur.movement !== 'airborne' && cur.movement !== 'mantle' && cur.movement !== 'ladder';
    if (this.#smoothY === null || !grounded || eyeY < this.#smoothY || eyeY - this.#smoothY > STATS.movement.stepHeight.value * 1.5) {
      this.#smoothY = eyeY;
    } else {
      this.#smoothY += (eyeY - this.#smoothY) * (1 - Math.exp(-dt / 0.045));
    }

    this.#dip.update(dt);
    this.#shakePitch.update(dt);
    this.#shakeYaw.update(dt);
    this.#shakeRoll.update(dt);
    // The walk: the stride goes by the ground covered, and the view leans a little into a strafe.
    const last = this.#lastFeet ?? feet;
    this.#lastFeet = feet;
    const walking = cur.alive !== false && !cur.downed;
    this.#stride.advance(Math.hypot(feet[0] - last[0], feet[2] - last[2]), dt, gaitOf(cur.stance, cur.movement), walking && onFoot(cur.movement));
    this.#strafe.update(dt, walking ? Math.max(-1, Math.min(1, strafeSpeed(cur.velocity, frame.look.yaw) / FULL_STRAFE)) : 0);

    // Recoil and flinch from the simulation, eased over a couple of frames so kicks are not single-frame pops.
    const targetYaw = cur.yaw - frame.cmd.yaw;
    const targetPitch = cur.pitch - frame.cmd.pitch;
    const k = 1 - Math.exp(-dt / 0.025);
    this.#offsetYaw += (targetYaw - this.#offsetYaw) * k;
    this.#offsetPitch += (targetPitch - this.#offsetPitch) * k;

    // A mantle: time from its start, and a small settle on the top once it's over. Still mantling past its
    // length is the next one, started on the tick the last arrived.
    if (cur.movement === 'mantle') {
      this.#mantleTime = (this.#mantleTime ?? 0) + dt;
      if (cur.mantle && this.#mantleTime > mantleDuration(cur.mantle) + MANTLE_AGAIN) this.#mantleTime -= mantleDuration(cur.mantle);
    } else if (this.#mantleTime !== null) {
      this.#mantleTime = null;
      this.#dip.velocity -= 0.3;
    }
    const mantle = cur.mantle && this.#mantleTime !== null ? mantleView(cur.mantle, this.#mantleTime) : null;

    const horizSpeed = Math.hypot(cur.velocity[0], cur.velocity[2]);
    const slideSpeedRatio = Math.min(1, horizSpeed / FULL_SLIDE_SPEED);
    const sprintSpeedRatio = cur.movement === 'sprint' ? Math.min(1, horizSpeed / FULL_SPRINT_SPEED) : 0;
    const rollTarget = cur.downed
      ? DOWNED_ROLL * DEG
      : cur.movement === 'slide'
        ? STATS.slide.cameraRoll.value * (0.72 + 0.36 * slideSpeedRatio) * DEG
        : 0;
    this.#roll += (rollTarget - this.#roll) * (1 - Math.exp(-dt / 0.08));

    // A scope's sway moves the round off the aim: the view drifts with it, so the reticle shows where it goes.
    const swayYaw = lerp(prev.weapon.sway[0], cur.weapon.sway[0]);
    const swayPitch = lerp(prev.weapon.sway[1], cur.weapon.sway[1]);
    const yaw = frame.look.yaw + this.#offsetYaw + swayYaw;
    const pitch = Math.max(-89 * DEG, Math.min(89 * DEG, frame.look.pitch + this.#offsetPitch + swayPitch + (mantle?.pitch ?? 0) * motion));
    const cam = this.camera;
    // Feel only, and none of it turns the view: the dip and the bob move the eyes up and down, the rolls turn about the line of sight.
    const steady = 1 - eased;
    const bob = (this.#stride.lift - 0.5) * BOB * this.#stride.amount * steady;
    const dip = this.#dip.value * DIP * (1 - 0.6 * eased);
    const lean = -this.#strafe.value * STRAFE_ROLL * DEG * steady;
    const sprintRoll = this.#stride.side * SPRINT_STRIDE_ROLL * DEG * sprintSpeedRatio * this.#stride.amount * steady;
    cam.position.set(feet[0], this.#smoothY + (dip + bob) * motion, feet[2]);
    cam.rotation.set(pitch + this.#shakePitch.value, yaw + this.#shakeYaw.value, (this.#roll + lean + sprintRoll + (mantle?.roll ?? 0)) * motion + this.#shakeRoll.value);

    const hip = verticalFov(settings.fov);
    const aimed = verticalFov(adsFovDeg(settings, heldRow(cur).handling.zoom.value));
    const moveTarget = 1 + ((MOVE_FOV[cur.movement] ?? 1) - 1) * (1 - eased) * this.#effects;
    const fovTau = moveTarget > this.#fovScale ? MOVE_FOV_IN : MOVE_FOV_OUT;
    this.#fovScale += (moveTarget - this.#fovScale) * (1 - Math.exp(-dt / fovTau));
    const fov = (hip + (aimed - hip) * eased) * this.#fovScale;
    if (Math.abs(cam.fov - fov / DEG) > 1e-4) {
      cam.fov = fov / DEG;
      cam.updateProjectionMatrix();
    }
    return { position: [cam.position.x, cam.position.y, cam.position.z], yaw, pitch };
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
