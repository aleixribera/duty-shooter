import { STATS, heldRow, type ChargeState, type MatchStatus, type ModeId, type PlayerOutput, type RoundReason, type Score, type WeaponId, type World } from '@duty-shooter/fps-core';
import { ALLY_TAGS_CSS, AllyTagsView, type AllyTag } from './ally-tags';
import { MINIMAP_CSS, MinimapView, type MinimapState } from './minimap';
import { SPECTATOR_PANEL_CSS, SpectatorPanel, type SpectatorPanelState } from './spectator-panel';
import type { CornerPanel } from './markers';
import { MATCH_CARD_CSS, MatchCardView, type MatchCardState } from './match-card';
import { MATCH_GAIN_CSS, matchGainHtml } from './match-gain';
import { SCORE_FEED_CSS, ScoreFeed, type ScoreFeedEntry } from './score-feed';
import { MATCH_CLOCK_CSS, MatchClockView, matchClockHtml } from './match-clock';
import { GRENADE_WARNINGS_CSS, GrenadeWarningsView, type GrenadeWarning } from './grenade-warnings';
import { KIT_PLATES_CSS, KitPlatesView, type KitPlatesState } from './loadout-plates';
import { HUD_TOUCH_CSS } from './touch-layout';
import { HINT_LINE_CSS, hintLineHtml } from './hint-line';
import type { HintLine } from '../hints';
import { figure, medalName, type MatchGain } from '../profile/model';
import { RECAP_CSS, recapHtml, type Recap } from '../ui/recap';
import { END_REASONS, MODE_NAMES, TEAMS, endSummary, goalLine, matchBar, mvpOf, ordinal, scoreboard, type BoardRow, type Rival, type RosterCard } from '../ui/model';
import { escapeHtml as escape, icon, installTheme, patchHtml } from '../ui/theme';
import { placement, type VictoryCard } from '../ui/royale';
import { RoyaleHud, type IslandMapSource, type RoyaleHudState } from './royale-hud';
import { PingMarks, placePings, type PingScreenMark } from './ping-marks';
import { CAPTIONS_CSS, CaptionView } from './captions';
import { CrosshairView, type CrosshairOptions } from './crosshair';
import { HUD_SCALE_CSS, HUD_SCALE_LIMITS } from './scale';
import { colourVision, teamColours } from '../team-colours';
import type { EngagementReadout } from '../range-stats';
import type { PingKind } from '@duty-shooter/fps-core';

const CSS = `
/* Where the match bar ends (its top, the score's display figure and the side label under it): the zones' and Charge's strips stand under it. */
.ds-hud { --ds-match-foot: calc(55px + var(--ds-type-display) + var(--ds-safe-t)); position: fixed; inset: 0; pointer-events: none; font: 400 var(--ds-type-body)/1.2 var(--ds-font); color: var(--ds-text); font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px var(--ds-shadow); user-select: none; z-index: 5; }
.ds-hit { position: absolute; left: 50%; top: 50%; width: 0; height: 0; opacity: 0; }
.ds-hit i { position: absolute; width: 11px; height: 2.4px; background: var(--ds-reticle); left: -5.5px; top: -1.2px; box-shadow: 0 0 2px var(--ds-shadow); }
/* A kill's marker is the hit's for 90 ms, then turns the kill colour with a small glow and pops an outer double-X tick (DESIGN.md, Motion: the kill's beats). */
.ds-hit.kill i { animation: ds-hit-kill 90ms step-end both; }
.ds-hit.kill i::after { content: ''; position: absolute; left: calc(100% + 4px); top: 0; width: 6px; height: 100%; background: var(--ds-alert); box-shadow: 0 0 6px color-mix(in srgb, var(--ds-alert) 70%, transparent); opacity: 0; animation: ds-hit-double 90ms step-end both; }
@keyframes ds-hit-kill { from { background: var(--ds-reticle); } to { background: var(--ds-alert); box-shadow: 0 0 6px color-mix(in srgb, var(--ds-alert) 70%, transparent); } }
@keyframes ds-hit-head-kill { from { background: var(--ds-gold); box-shadow: 0 0 6px color-mix(in srgb, var(--ds-gold) 70%, transparent); } to { background: var(--ds-alert); box-shadow: 0 0 8px color-mix(in srgb, var(--ds-alert) 80%, transparent); } }
@keyframes ds-hit-double { from { opacity: 0; } to { opacity: 1; } }
/* Headshots wear a crisp gold/amber accent so they read apart from body shots at a glance. */
.ds-hit.head i { width: 16px; left: -8px; height: 3px; top: -1.5px; background: var(--ds-gold); box-shadow: 0 0 6px color-mix(in srgb, var(--ds-gold) 70%, transparent); }
.ds-hit.kill.head i { animation: ds-hit-head-kill 90ms step-end both; }
.ds-hit.kill.head i::after { background: var(--ds-gold); box-shadow: 0 0 6px color-mix(in srgb, var(--ds-gold) 75%, transparent); }
.ds-hit.shielded i { width: 6px; left: -3px; height: 1.6px; top: -0.8px; background: var(--ds-text-2); }
.ds-dmg { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
.ds-dmg div { position: absolute; left: calc(var(--ds-arc-w, 140px) * -0.5); top: -230px; width: var(--ds-arc-w, 140px); height: 42px; border-radius: 50% 50% 0 0 / 100% 100% 0 0; border-top: var(--ds-arc-t, 6px) solid var(--ds-alert); box-shadow: inset 0 4px 10px -4px color-mix(in srgb, var(--ds-alert) 85%, transparent); filter: drop-shadow(0 0 var(--ds-arc-g, 8px) color-mix(in srgb, var(--ds-alert) 70%, transparent)); transform-origin: calc(var(--ds-arc-w, 140px) * 0.5) 230px; }
/* Flashbang overexposed white-gold radial highlight layer (paired with HDR bloom burn-in in pipeline.ts). */
.ds-blind { position: absolute; inset: 0; background: radial-gradient(ellipse at center, var(--ds-text) 0%, color-mix(in srgb, var(--ds-light) 90%, var(--ds-text)) 45%, var(--ds-light) 100%); opacity: 0; }
.ds-vignette { position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 45%, var(--ds-blood) 100%); opacity: 0; }
.ds-concuss { position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 36%, color-mix(in srgb, var(--ds-ink) 78%, var(--ds-light)) 100%); opacity: 0; }
/* A plate is one flat surface over the world: no outline, no rounding. */
.ds-plate { border: 0; border-radius: 0; text-shadow: none; }
/* Health and ammo rest on unlit plates at the bottom corners (DESIGN.md, HUD: low light). Their figures are display type. */
.ds-ammo { position: absolute; right: calc(var(--ds-gutter) + var(--ds-safe-r)); bottom: calc(24px + var(--ds-safe-b)); min-width: 220px; padding: 12px 20px 14px; text-align: right; }
.ds-health .hp, .ds-ammo .mag, .ds-ammo .res, .ds-ammo .nade, .ds-match .score, .ds-match .clock, .ds-match .name { font-family: var(--ds-font-display); }
/* Chakra Petch has no tabular digits (a 1 is narrower than a 0), so each figure that changes in place holds a fixed width in ch, the widest digit's: the plates and the gauge beside them never move as it counts. */
.ds-ammo .mag { display: inline-block; min-width: 2ch; }
.ds-match .score { min-width: 2ch; text-align: center; }
/* The clock holds the width of its longest face ("10:00", 4.1 zeros wide with its letter spacing), so the bar never re-centres as it counts. */
.ds-match .clock { min-width: 4.3ch; text-align: center; }
.ds-ammo .mag { font-family: var(--ds-font-display); font-size: var(--ds-type-display); font-weight: 700; line-height: 0.9; letter-spacing: 0.01em; }
.ds-ammo .mag.low { color: var(--ds-alert); }
.ds-ammo .res { font-size: var(--ds-type-heading); color: var(--ds-text-2); margin-left: 8px; }
.ds-ammo .res.low { color: var(--ds-alert); }
.ds-ammo .gun { display: flex; justify-content: flex-end; align-items: baseline; gap: 10px; margin-bottom: 4px; font-size: var(--ds-type-body); font-weight: 600; color: var(--ds-text-2); }
.ds-ammo .gun small { font-size: var(--ds-type-small); font-weight: 600; color: var(--ds-text); }
/* The grenade and tactical counts scale with the magazine's figure, about half of it, so they read as part of the plate
   rather than small marks beside it (review 2026-11-12f, 04-08: "small glyphs beside a '1'"). The glyph stands a quarter taller than its count. */
.ds-ammo .nade { display: inline-flex; align-items: center; gap: 0.3em; margin-right: 0.9em; font-size: clamp(19px, calc(var(--ds-type-display) * 0.45), 24px); line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--ds-text); vertical-align: 0.4em; }
.ds-ammo .nade .ds-icon { width: 1.25em; height: 1.25em; stroke-width: 1.9; }
.ds-ammo .nade.none { color: var(--ds-text-3); opacity: 0.45; }
.ds-ammo .nade.cook { color: var(--ds-alert); }
.ds-ammo .nade.tac.cook { color: var(--ds-light); }
.ds-scope { position: absolute; inset: 0; display: none; background: radial-gradient(circle at center, transparent 0, transparent 31vmin, rgba(0, 0, 0, 0.14) 35.6vmin, rgba(160, 196, 214, 0.08) 37.3vmin, rgba(0, 0, 0, 0.56) 37.9vmin, var(--ds-shadow) 38.5vmin, var(--ds-black) 39.2vmin); }
.ds-scope i { position: absolute; background: var(--ds-black); }
.ds-scope i.h { left: calc(50% - 38vmin); right: calc(50% - 38vmin); top: calc(50% - 0.5px); height: 1px; opacity: 0.9; }
.ds-scope i.v { top: calc(50% - 38vmin); bottom: calc(50% - 38vmin); left: calc(50% - 0.5px); width: 1px; opacity: 0.9; }
.ds-scope i.h.thick { left: calc(50% - 38vmin); right: calc(50% + 9vmin); height: 4px; top: calc(50% - 2px); opacity: 1; }
.ds-scope i.h.thick.r { left: calc(50% + 9vmin); right: calc(50% - 38vmin); }
.ds-scope i.v.thick { top: calc(50% + 9vmin); bottom: calc(50% - 38vmin); width: 4px; left: calc(50% - 2px); opacity: 1; }
.ds-scope i.tick-v { left: calc(50% - 0.9vmin); width: 1.8vmin; height: 1px; opacity: 0.85; }
.ds-scope i.tick-v.t1 { top: calc(50% + 2.8vmin); }
.ds-scope i.tick-v.t2 { top: calc(50% + 5.6vmin); width: 2.6vmin; left: calc(50% - 1.3vmin); }
.ds-scope i.tick-v.t3 { top: calc(50% + 8.4vmin); width: 1.6vmin; left: calc(50% - 0.8vmin); }
.ds-scope i.tick-h { top: calc(50% - 0.75vmin); height: 1.5vmin; width: 1px; opacity: 0.85; }
.ds-scope i.tick-h.l1 { left: calc(50% - 3.6vmin); }
.ds-scope i.tick-h.l2 { left: calc(50% - 6.6vmin); top: calc(50% - 0.55vmin); height: 1.1vmin; }
.ds-scope i.tick-h.r1 { left: calc(50% + 3.6vmin); }
.ds-scope i.tick-h.r2 { left: calc(50% + 6.6vmin); top: calc(50% - 0.55vmin); height: 1.1vmin; }
/* Illuminated precision centre dot so the Ridgeline .308 aiming point stays unmistakable against shadowed rooms and dark steel. */
.ds-scope i.dot { left: calc(50% - 1.5px); top: calc(50% - 1.5px); width: 3px; height: 3px; border-radius: 50%; background: var(--ds-alert); box-shadow: 0 0 5px color-mix(in srgb, var(--ds-alert) 85%, transparent); }
.ds-ammo .bar, .ds-health .bar { position: relative; height: 5px; background: var(--ds-track); margin-top: 10px; overflow: hidden; }
.ds-health .bar::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(90deg, transparent 0 calc(10% - 2px), var(--ds-scrim) calc(10% - 2px) 10%); }
.ds-ammo .bar { width: 180px; margin-left: auto; }
.ds-ammo .bar i, .ds-health .bar i { display: block; height: 100%; width: 100%; background: var(--ds-text); transform-origin: 0 50%; transition: transform 120ms linear; }
.ds-ammo .mag.low ~ .bar i { background: var(--ds-alert); }
.ds-health { position: absolute; left: calc(var(--ds-gutter) + var(--ds-safe-l)); bottom: calc(24px + var(--ds-safe-b)); padding: 12px 20px 14px; }
.ds-health .ds-label { color: var(--ds-text-2); text-transform: uppercase; letter-spacing: 0.1em; }
.ds-health.low .ds-label { color: var(--ds-alert); }
.ds-health .bar { width: 220px; }
.ds-health .hp { font-family: var(--ds-font-display); font-size: var(--ds-type-display); font-weight: 700; line-height: 0.9; margin-top: 6px; }
.ds-health.low .hp { color: var(--ds-alert); }
.ds-health.low .bar i { background: var(--ds-alert); }
.ds-feed { position: absolute; right: calc(var(--ds-gutter) + var(--ds-safe-r)); top: calc(24px + var(--ds-safe-t)); display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.ds-feed div { --ds-ch: 9px; display: flex; align-items: center; padding: 5px 12px; text-shadow: none; font-size: var(--ds-type-body); transition: opacity 400ms linear; animation: ds-slide 160ms ease-out; }
.ds-hud.rostered .ds-feed { top: calc(84px + var(--ds-safe-t)); }
/* A phone's Battle Royale: the feed starts under the compass and keeps its newest three, clear of the ammo. */
@media (max-width: 1000px) { .ds-hud.royale .ds-feed { top: calc(var(--ds-brstack-foot, 150px) + 10px); } .ds-hud.royale .ds-feed div:nth-last-child(n+4) { display: none; } }
/* A phone: a feed line stays one line; a long one gives up the middle of its names, never its end (ticket 69's "Squad wiped" lines). */
@media (max-width: 640px) {
  .ds-feed { right: calc(var(--ds-gutter) + var(--ds-safe-r)); }
  .ds-feed div { max-width: calc(100vw - 24px); box-sizing: border-box; white-space: nowrap; font-size: var(--ds-type-small); padding: 5px 10px; }
  .ds-feed div > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .ds-feed div > span.tail, .ds-feed div > span.gun { flex: none; }
}
@media (max-width: 1000px) { .ds-feed { top: calc(96px + var(--ds-safe-t)); } }
/* A phone: health and ammo each keep to their half of the screen, so the bars never cross (ticket 41). */
@media (max-width: 640px) {
  .ds-health, .ds-ammo { min-width: 0; max-width: calc(50vw - var(--ds-gutter) - 4px); box-sizing: border-box; bottom: calc(12px + var(--ds-safe-b)); padding: 8px 12px 10px; }
  .ds-health .bar, .ds-ammo .bar { width: calc(50vw - var(--ds-gutter) - 28px); }
}
/* Narrow screens put the ping and frame rate over the health, out from under the top bars (ticket 45). */
@media (max-width: 960px) { .ds-hud .ds-stats { top: auto; bottom: calc(118px + var(--ds-safe-b)); left: calc(var(--ds-gutter) + var(--ds-safe-l)); } }
/* Each line is a small unlit plate; your own lines are lit plates (DESIGN.md, Kill feed). */
/* A bot is said in words after the name, not boxed in a tag. */
.ds-bot { margin-left: 6px; color: var(--ds-text-2); font-size: var(--ds-type-small); font-weight: 400; }
.ds-zones { position: absolute; left: 50%; top: calc(var(--ds-match-foot) + 8px); transform: translateX(-50%); display: flex; gap: 6px; }
.ds-zones .zone { position: relative; width: 40px; height: 40px; border: 2px solid currentColor; background: var(--ds-plate-thin); display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; color: var(--ds-text-3); }
.ds-zones .zone.ds-t1 { color: var(--ds-blue); background: rgb(var(--ds-blue-rgb) / 0.28); }
.ds-zones .zone.ds-t2 { color: var(--ds-orange); background: rgb(var(--ds-orange-rgb) / 0.28); }
.ds-zones .zone b { font-size: var(--ds-type-body); line-height: 1; color: var(--ds-text); }
.ds-zones .zone .mark { font-size: var(--ds-type-small); line-height: 1; margin-top: 2px; }
.ds-zones .zone i { position: absolute; left: 0; bottom: 0; height: 4px; background: currentColor; }
.ds-zones .zone.here { box-shadow: 0 0 0 2px var(--ds-line-3); }
.ds-zones .zone.contested { animation: ds-blink 0.6s steps(2) infinite; }
@keyframes ds-blink { 50% { border-color: var(--ds-alert); } }
.ds-marker { position: absolute; left: 0; top: 0; will-change: transform; display: flex; flex-direction: column; align-items: center; color: var(--ds-text-3); }
.ds-marker b { width: 26px; height: 26px; border: 2px solid currentColor; display: flex; align-items: center; justify-content: center; font-size: var(--ds-type-small); color: var(--ds-text); background: var(--ds-plate-thin); }
.ds-marker.ds-t1 { color: var(--ds-blue); }
.ds-marker.ds-t2 { color: var(--ds-orange); }
.ds-marker.ds-t1 b { background: rgb(var(--ds-blue-rgb) / 0.4); }
.ds-marker.ds-t2 b { background: rgb(var(--ds-orange-rgb) / 0.4); }
.ds-marker small { margin-top: 2px; padding: 1px 6px 2px; background: var(--ds-ink); font-size: var(--ds-type-small); color: var(--ds-text); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ds-marker.contested b { border-color: var(--ds-alert); }
.ds-marker.target b { border-color: var(--ds-light); }
.ds-marker.charge b { border-color: var(--ds-alert); color: var(--ds-alert); }
.ds-marker.planted b { border-color: var(--ds-alert); color: var(--ds-alert); animation: ds-blink 0.5s steps(2) infinite; }
.ds-charge { position: absolute; left: 50%; top: calc(var(--ds-match-foot) + 8px); transform: translateX(-50%); padding: 6px 14px; text-align: center; white-space: nowrap; }
.ds-charge .side { font-size: var(--ds-type-small); color: var(--ds-text-2); }
.ds-charge .what { font-size: var(--ds-type-body); font-weight: 700; margin-top: 3px; }
.ds-charge .what.alert { color: var(--ds-alert); }
.ds-action { position: absolute; left: 50%; top: calc(50% + 48px); transform: translateX(-50%); width: 240px; padding: 8px 12px; text-align: center; font-size: var(--ds-type-small); }
.ds-action .bar { height: 5px; margin-top: 6px; background: var(--ds-track); overflow: hidden; }
.ds-action .bar i { display: block; height: 100%; background: var(--ds-light); }
.ds-action .bar i.bleed { background: var(--ds-alert); }
.ds-action div { font-variant-numeric: tabular-nums; }
.ds-action .shield { margin-bottom: 4px; font-weight: 700; color: var(--ds-text); }
.ds-action .bar + div { margin-top: 8px; }
.ds-round { position: absolute; left: 50%; top: 30%; width: max-content; max-width: calc(100vw - 32px); transform: translate(-50%, -50%); padding: 12px 22px 14px; text-align: center; white-space: nowrap; animation: ds-in 160ms ease-out; }
.ds-round .sub { font-size: var(--ds-type-body); font-weight: 700; color: var(--ds-text); text-shadow: 0 1px 8px var(--ds-shadow-hi), 0 0 2px var(--ds-shadow-hi); }
.ds-round .goal { margin-top: 8px; font-size: var(--ds-type-body); text-shadow: none; white-space: normal; text-wrap: balance; max-width: min(560px, calc(100vw - 32px)); box-sizing: border-box; }
.ds-round .use { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--ds-line); font-size: var(--ds-type-body); letter-spacing: 0.14em; text-transform: uppercase; white-space: pre; }
.ds-round h2 { margin: 6px 0 0; font-family: var(--ds-font-display); font-size: var(--ds-type-title); line-height: 1; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; text-shadow: 0 2px 12px var(--ds-shadow); }
/* A mode's name in the count's place (joined under way) is long: it wraps on a narrow screen. */
.ds-round h2.mode { white-space: normal; }
.ds-feed .gun { color: var(--ds-text-2); margin: 0 8px; font-size: var(--ds-type-small); }
.ds-feed .gun b { color: var(--ds-alert); margin-left: 6px; font-weight: 700; }
.ds-stats { position: absolute; left: calc(var(--ds-gutter) + var(--ds-safe-l)); top: calc(20px + var(--ds-safe-t)); padding: 3px 8px; background: var(--ds-scrim-thin); font-size: var(--ds-type-small); font-weight: 700; color: var(--ds-text-2); letter-spacing: 0.08em; text-shadow: none; }
.ds-stats:empty { display: none; }
/* The match bar: the scores and the clock on their own plates, the clock in the light (DESIGN.md, HUD). */
.ds-match { position: absolute; left: 50%; top: calc(24px + var(--ds-safe-t)); transform: translateX(-50%); width: max-content; display: flex; align-items: stretch; gap: 6px; padding: 0; }
.ds-match > .ds-plate { --ds-ch: 10px; }
.ds-match > div { padding: 6px 14px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.ds-match .score { font-family: var(--ds-font-display); font-size: var(--ds-type-display); font-weight: 700; line-height: 1; }
.ds-match .team { min-width: 92px; }
.ds-match .team.mine { --ds-edge: var(--ds-text-2); --ds-fill: var(--ds-raised); }
.ds-match .team { position: relative; }
.ds-match .team .prog { position: absolute; left: 10px; right: 10px; bottom: 4px; height: 3px; background: var(--ds-line); }
.ds-match .team .prog i { display: block; height: 100%; background: currentColor; }
.ds-match .team.r .prog i { margin-left: auto; }
.ds-match .mid { min-width: 132px; }
.ds-match .clock { font-family: var(--ds-font-display); font-size: var(--ds-type-display); line-height: 1; font-weight: 700; letter-spacing: 0.02em; color: var(--ds-light); text-shadow: 0 0 22px var(--ds-light-glow); }
.ds-match .clock.low { color: var(--ds-alert); text-shadow: none; }
/* While the opening countdown runs, its number is the lit figure and the clock rests; the clock lighting is the "go". */
.ds-match.counting .clock { color: var(--ds-text); text-shadow: none; }
.ds-round.counting { --ds-edge: var(--ds-light-half); }
.ds-round h2.count { color: var(--ds-light); text-shadow: 0 0 22px var(--ds-light-glow); animation: ds-lit-tick 340ms var(--ds-ease); }
@keyframes ds-lit-tick { from { filter: brightness(2.2); } to { filter: brightness(1); } }
@keyframes ds-lit-reveal { from { opacity: 0; filter: brightness(2.4); } to { opacity: 1; filter: brightness(1); } }
/* Final-kill / clutch / streak climax banner: one Backlit plate clear of the crosshair, returns to low light after 2.2 s. */
.ds-climax { position: absolute; left: 50%; top: calc(114px + var(--ds-safe-t)); transform: translateX(-50%); --ds-ch: 10px; padding: 10px 24px 11px; text-align: center; pointer-events: none; display: none; }
.ds-climax.on { display: block; }
.ds-climax b { display: block; font-family: var(--ds-font-display); font-size: var(--ds-type-heading); line-height: 1.05; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ds-light); text-shadow: 0 0 22px var(--ds-light-glow); }
.ds-climax small { display: block; margin-top: 2px; font-size: var(--ds-type-small); color: var(--ds-text-2); letter-spacing: 0.04em; }
.ds-hud.boarded .ds-climax { visibility: hidden; }
/* Killer-focus death cam card: compact Backlit graphite plate in upper-middle band, keeping the 3 bottom loadout plates 100% unobstructed at desktop & phone widths. */
.ds-killcard { position: absolute; left: 50%; top: calc(120px + var(--ds-safe-t)); transform: translateX(-50%); --ds-ch: 10px; --ds-fill: var(--ds-plate-solid); padding: 9px 18px 10px 18px; min-width: min(320px, calc(100vw - 32px)); max-width: calc(100vw - 32px); box-sizing: border-box; pointer-events: none; text-shadow: none; display: none; box-shadow: inset 3px 0 0 var(--ds-alert); }
.ds-killcard.on { display: block; }
.ds-killcard .kc-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.ds-killcard .kc-who { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.ds-killcard .kc-k { font-size: var(--ds-type-small); color: var(--ds-text-3); text-transform: uppercase; letter-spacing: 0.08em; flex: none; }
.ds-killcard .kc-name { font-family: var(--ds-font-display); font-size: var(--ds-type-heading); font-weight: 700; line-height: 1.1; color: var(--ds-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-killcard .kc-hs { font-family: var(--ds-font-display); font-size: var(--ds-type-small); font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ds-alert); flex: none; }
.ds-killcard .kc-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; margin-top: 4px; font-size: var(--ds-type-small); color: var(--ds-text-2); font-variant-numeric: tabular-nums; }
.ds-killcard .kc-meta b { font-family: var(--ds-font-display); font-weight: 600; color: var(--ds-text); }
.ds-killcard .kc-meta .kc-hp { color: var(--ds-alert); font-weight: 700; }
.ds-killcard .kc-respawn { margin-left: auto; color: var(--ds-text-2); font-family: var(--ds-font-display); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
.ds-hud.boarded .ds-killcard { visibility: hidden; }
@media (max-width: 640px) { .ds-killcard { top: calc(96px + var(--ds-safe-t)); padding: 7px 12px 8px 14px; } .ds-killcard .kc-name { font-size: var(--ds-type-body); } .ds-killcard .kc-meta { gap: 2px 8px; } .ds-hud:has(.ds-killcard.on) .ds-feed { visibility: hidden; } }
@media (max-height: 520px) { .ds-killcard { top: calc(74px + var(--ds-safe-t)); padding: 6px 12px 7px 14px; } .ds-killcard .kc-name { font-size: var(--ds-type-body); } }
/* Final-Kill / Round-Win slow-mo Backlit plate: lit cut-corner graphite plate showing killer, weapon, and distance. */
.ds-finalkill { position: absolute; left: 50%; top: calc(124px + var(--ds-safe-t)); transform: translateX(-50%); --ds-ch: 10px; padding: 11px 24px 12px; max-width: calc(100vw - 32px); box-sizing: border-box; text-align: center; pointer-events: none; display: none; text-shadow: none; }
.ds-finalkill.on { display: block; animation: ds-lit-reveal 360ms var(--ds-ease); }
.ds-finalkill b { display: block; font-family: var(--ds-font-display); font-size: var(--ds-type-heading); line-height: 1.05; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ds-light); text-shadow: 0 0 22px var(--ds-light-glow); }
.ds-finalkill .fk-sub { display: flex; align-items: baseline; justify-content: center; flex-wrap: wrap; gap: 4px 10px; margin-top: 4px; font-size: var(--ds-type-body); color: var(--ds-text); font-variant-numeric: tabular-nums; }
.ds-finalkill .fk-sub .fk-dim { color: var(--ds-text-2); font-size: var(--ds-type-small); }
.ds-finalkill .fk-sub .fk-hs { color: var(--ds-alert); font-family: var(--ds-font-display); font-size: var(--ds-type-small); font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.ds-hud.boarded .ds-finalkill { visibility: hidden; }
@media (max-width: 640px) { .ds-finalkill { top: calc(92px + var(--ds-safe-t)); padding: 9px 16px 10px; } .ds-finalkill .fk-sub { font-size: var(--ds-type-small); } }
@media (prefers-reduced-motion: reduce) {
  .ds-round h2.count, .ds-end h2, .ds-finalkill.on { animation: none; }
}
.ds-match .sub { font-size: var(--ds-type-small); color: var(--ds-text-2); margin-top: 3px; white-space: nowrap; text-transform: uppercase; letter-spacing: 0.08em; }
.ds-match > .roster { flex-direction: row; gap: 4px; padding: 6px 8px; }
.ds-match > .roster.l { flex-direction: row-reverse; }
.ds-pc { position: relative; width: 34px; height: 38px; overflow: hidden; box-shadow: inset 0 -2px 0 currentColor; }
.ds-pc.ds-t1 { background: var(--ds-t1-shade); }
.ds-pc.ds-t2 { background: var(--ds-t2-shade); }
.ds-pc svg { position: absolute; left: 0; bottom: 0; width: 34px; height: 34px; }
.ds-pc.you { box-shadow: inset 0 -2px 0 currentColor, inset 0 0 0 1px var(--ds-light); }
.ds-pc.dead { box-shadow: none; background: var(--ds-raised); }
.ds-pc.dead svg { filter: grayscale(1) brightness(0.45); opacity: 0.8; }
.ds-pc.dead::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to top right, transparent calc(50% - 1.2px), var(--ds-alert) calc(50% - 1.2px), var(--ds-alert) calc(50% + 1.2px), transparent calc(50% + 1.2px)); opacity: 0.9; }
.ds-pc .carry { position: absolute; right: 2px; top: 1px; font-size: var(--ds-type-small); line-height: 1; color: var(--ds-alert); text-shadow: 0 0 2px var(--ds-black); }
.ds-pc .hp { position: absolute; left: 3px; right: 3px; bottom: 4px; height: 2px; background: var(--ds-shadow); }
.ds-pc .hp span { display: block; height: 100%; background: var(--ds-text); }
.ds-pc .hp.low span { background: var(--ds-alert); }
.ds-match .name { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--ds-type-body); }
.ds-prompt { position: absolute; left: 50%; top: 62%; transform: translateX(-50%); padding: 6px 12px; font-size: var(--ds-type-body); letter-spacing: 0.14em; text-transform: uppercase; }
.ds-prompt[hidden] { display: none; }
.ds-hud.out .ds-score { visibility: hidden; }
.ds-dmgnum { --ds-ch: 8px; --ds-fill: var(--ds-plate-solid); position: absolute; transform: translate(0, -50%); padding: 5px 10px 6px; text-align: left; white-space: nowrap; pointer-events: none; text-shadow: none; animation: ds-dmgnum 1.4s ease-out forwards; }
.ds-dmgnum b { font-family: var(--ds-font-display); display: block; font-size: var(--ds-type-heading); line-height: 1.05; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--ds-text); }
.ds-dmgnum.head b { color: var(--ds-alert); }
.ds-dmgnum.flip { text-align: right; }
.ds-dmgnum small { display: block; margin-top: 2px; font-size: var(--ds-type-small); letter-spacing: 0.08em; color: var(--ds-text-2); }
@keyframes ds-dmgnum { 0% { opacity: 0; margin-top: 6px; } 10% { opacity: 1; margin-top: 0; } 70% { opacity: 1; } 100% { opacity: 0; margin-top: -34px; } }
/* Death / centre status message on a Backlit cut-corner plate, high enough to leave the killcam and the bottom loadout plates clear. */
.ds-center { --ds-ch: 10px; --ds-fill: var(--ds-plate-solid); font-family: var(--ds-font-display); position: absolute; left: 50%; top: 26%; transform: translate(-50%, -50%); padding: 12px 24px 14px; max-width: calc(100vw - 32px); box-sizing: border-box; font-size: var(--ds-type-heading); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; text-align: center; white-space: pre-line; line-height: 1.45; text-shadow: none; }
.ds-center:empty { display: none; }
@media (max-width: 640px) { .ds-center { top: 28%; padding: 10px 18px 12px; font-size: var(--ds-type-body); } }
@media (max-height: 520px) { .ds-center { top: 32%; padding: 8px 16px 10px; font-size: var(--ds-type-body); line-height: 1.3; } }
.ds-overlay { --ds-ch: 10px; position: absolute; left: calc(var(--ds-gutter) + var(--ds-safe-l)); bottom: calc(172px + var(--ds-safe-b)); padding: 12px 14px; font-size: var(--ds-type-small); display: grid; grid-template-columns: auto minmax(64px, auto); gap: 4px 16px; align-items: center; }
.ds-overlay span:not(.k) { text-align: right; color: var(--ds-text); font-weight: 600; font-variant-numeric: tabular-nums; }
.ds-overlay canvas { grid-column: 1 / 3; margin-top: 4px; background: var(--ds-shadow-lo); border: 1px solid var(--ds-line); }
/* The empty box under the readouts says what will be drawn in it. */
.ds-overlay .k.trace { grid-column: 1 / 3; margin-top: 6px; }
.ds-overlay .k { color: var(--ds-text-2); font-size: var(--ds-type-small); }
@media (max-width: 720px) { .ds-overlay { top: calc(16px + var(--ds-safe-t)); bottom: auto; padding: 6px 10px; gap: 1px 10px; } .ds-overlay .k.trace, .ds-overlay canvas { display: none; } }
.ds-board { position: absolute; z-index: 2; left: 50%; top: calc(142px + var(--ds-safe-t)); max-height: calc(100vh - 332px); overflow: hidden; transform: translateX(-50%); width: min(920px, calc(100vw - 64px)); padding: 0; display: none; --ds-fill: var(--ds-plate-solid); text-shadow: none; animation: ds-fade 100ms ease-out; }
.ds-hud.boarded .ds-feed, .ds-hud.boarded .ds-round, .ds-hud.boarded .ds-center, .ds-hud.boarded .ds-prompt { visibility: hidden; }
.ds-board > header { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 16px; padding: 14px 20px 12px; border-bottom: 1px solid var(--ds-line); }
.ds-board > header .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; min-width: 0; }
.ds-board > header b { font-family: var(--ds-font-display); font-size: var(--ds-type-heading); letter-spacing: 0.04em; text-transform: uppercase; }
.ds-board > header .goal { font-size: var(--ds-type-small); color: var(--ds-text-2); }
.ds-board > header span { font-size: var(--ds-type-small); color: var(--ds-text-2); }
.ds-board > header b, .ds-board > header .ds-label { flex: none; }
.ds-board .cols { padding: 14px 20px 18px; }
/* At a match's end the board stands under the end panel, in the room that panel leaves it. */
.ds-board.end { top: auto; bottom: 56px; max-height: max(120px, calc(100vh - var(--ds-end-foot, 360px) - 68px)); }
.ds-board .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
.ds-board .cols.one { grid-template-columns: 1fr; }
/* A phone: the board starts under the Battle Royale stack and runs to just over the health and ammo. One column. */
@media (max-width: 640px) { .ds-board { width: calc(100vw - 24px); max-height: calc(100vh - var(--ds-brstack-foot, 150px) - 170px); } .ds-board.end { bottom: calc(16px + var(--ds-safe-b)); max-height: max(120px, calc(100vh - var(--ds-end-foot, 360px) - 28px - var(--ds-safe-b))); } .ds-board .cols { grid-template-columns: minmax(0, 1fr); padding: 12px 14px 14px; gap: 14px; } .ds-board > header { padding: 12px 14px 10px; } .ds-hud.royale .ds-board { top: calc(var(--ds-brstack-foot, 150px) + 8px); } }
/* A side: its name and total over its rows, a bar in the team's colour at its left edge. */
.ds-board h3 { font-family: var(--ds-font-display); margin: 0 0 6px; padding: 6px 10px 6px 14px; display: flex; justify-content: space-between; align-items: center; font-size: var(--ds-type-heading); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; box-shadow: inset 4px 0 0 currentColor; }
.ds-board h3 > span:first-child { color: var(--ds-text); }
.ds-board h3 .total { font-size: var(--ds-type-heading); line-height: 1; }
.ds-board table { width: 100%; border-collapse: collapse; }
.ds-board th { text-align: right; font-size: var(--ds-type-small); font-weight: 400; color: var(--ds-text-2); padding: 4px 8px; }
.ds-board th:nth-child(-n+2), .ds-board td:nth-child(-n+2) { text-align: left; }
.ds-board td { padding: 7px 8px; border-top: 1px solid var(--ds-line); text-align: right; font-size: var(--ds-type-body); }
.ds-board td:nth-child(2) { font-weight: 700; width: 100%; max-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-board td.place { color: var(--ds-text-2); width: 36px; }
.ds-board td.lead { font-weight: 700; }
/* Column heads in full, or their initials where the table is narrow. */
.ds-board th .n { display: none; }
@media (max-width: 1100px) { .ds-board th .w { display: none; } .ds-board th .n { display: inline; } .ds-board th, .ds-board td { padding-left: 6px; padding-right: 6px; } }
/* Your row: raised, its edge in the second text colour (DESIGN.md, Scoreboard). */
.ds-board tr.you td { background: var(--ds-raised); box-shadow: inset 0 1px 0 var(--ds-text-2), inset 0 -1px 0 var(--ds-text-2); }
.ds-board tr.you td:first-child { box-shadow: inset 1px 1px 0 var(--ds-text-2), inset 0 -1px 0 var(--ds-text-2); }
.ds-board tr.you td:last-child { box-shadow: inset -1px 1px 0 var(--ds-text-2), inset 0 -1px 0 var(--ds-text-2); }
.ds-board .ping { color: var(--ds-text-2); }
.ds-end { position: absolute; left: 50%; top: calc(56px + var(--ds-safe-t)); transform: translateX(-50%); width: min(880px, calc(100vw - 112px)); text-align: center; display: none; animation: ds-in 320ms var(--ds-ease); }
/* The result heads the panel on its plate: Victory lights the plate with --ds-plate-lit; Defeat stays restrained graphite. */
.ds-end .head { margin: 0 auto 6px; width: min(840px, 100%); padding-top: 12px; }
.ds-end .head .mvp.ds-plate { --ds-edge: transparent; --ds-fill: transparent; margin-bottom: 0; border-top: 1px solid var(--ds-line); }
.ds-end h2 { margin: 4px 0 14px; font-family: var(--ds-font-display); font-size: var(--ds-type-title); line-height: 1; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ds-light); text-shadow: 0 0 22px var(--ds-light-glow); animation: ds-lit-reveal 420ms var(--ds-ease); }
/* The result is lit whoever won: a team's win says its name and mark in the light (DESIGN.md, Match end panel). */
.ds-end h2 [class^='ds-t'] { color: inherit; }
/* The MVP: one line on its own plate, set on top of yours. */
.ds-end .mvp { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 16px; margin: 0 auto 1px; width: min(840px, 100%); padding: 9px 14px; text-align: left; font-size: var(--ds-type-body); color: var(--ds-text-2); font-variant-numeric: tabular-nums; }
.ds-end .mvp b { color: var(--ds-text); font-weight: 700; }
.ds-end .mvp .who { font-family: var(--ds-font-display); font-size: var(--ds-type-heading); line-height: 1; text-transform: uppercase; letter-spacing: 0.03em; }
/* Your match: your numbers, the XP they paid and the Rank bar, as one plate. */
.ds-end .mine { margin: 0 auto 6px; width: min(840px, 100%); padding: 12px 14px; }
.ds-end .mine:empty { display: none; }
.ds-end .mine > .ds-label { display: block; margin-bottom: -2px; text-align: left; }
@media (max-width: 640px) { .ds-end { top: calc(16px + var(--ds-safe-t)); width: calc(100vw - 24px); } .ds-end h2 { font-size: var(--ds-type-title); margin-bottom: 10px; } .ds-end .mvp { padding: 8px 10px; gap: 2px 12px; font-size: var(--ds-type-body); } .ds-end .mvp .who { font-size: var(--ds-type-body); } .ds-end .mine { padding: 10px; margin-bottom: 10px; } }
/* A phone on its side (ticket 26): the result on one line, the numbers in one row and the vote beside nothing it hides. The board
   comes when it is asked for, over the panel and not under it: there is no room for both. */
@media (max-height: 520px) and (min-width: 641px) {
  /* The match bar rises to the top edge and the opening card stands under it, clear of the crosshair, as with touch controls. */
  .ds-match { top: calc(8px + var(--ds-safe-t)); }
  .ds-hud { --ds-match-foot: calc(39px + var(--ds-type-display) + var(--ds-safe-t)); }
  .ds-round { top: calc(84px + var(--ds-safe-t)); transform: translateX(-50%); padding: 6px 14px 8px; }
  .ds-round h2 { margin-top: 2px; }
  .ds-round .goal { margin-top: 4px; }
  /* The zones' strip and Charge's stand under the bar too: the card goes below them. */
  .ds-hud:has(.ds-zones[style*="flex"]) .ds-round, .ds-hud:has(.ds-charge:not([style*="none"])) .ds-round { top: calc(132px + var(--ds-safe-t)); }
  /* Health and ammo shrink to what they hold: the ground at the bottom of a short screen is where enemies come from. */
  .ds-health, .ds-ammo { bottom: calc(12px + var(--ds-safe-b)); padding: 8px 12px 10px; }
  .ds-ammo { min-width: 0; }
  .ds-health .bar { width: 140px; }
  .ds-end { top: calc(6px + var(--ds-safe-t)); width: min(880px, calc(100vw - 136px - var(--ds-safe-l) - var(--ds-safe-r))); }
  .ds-end .head { display: flex; flex-wrap: wrap; justify-content: center; align-items: baseline; gap: 0 14px; padding-top: 6px; }
  .ds-end h2 { margin: 0 0 6px; font-size: var(--ds-type-title); }
  .ds-end .mvp { flex: 1 1 100%; padding: 6px 12px; }
  .ds-end .mine { padding: 8px 12px; margin-bottom: 6px; }
  .ds-hud .ds-end .mine .ds-readouts { grid-template-columns: repeat(var(--n, 4), minmax(0, 1fr)); }
  .ds-hud .ds-end .mine .ds-readouts > div { grid-column: auto; padding: 5px 10px; }
  .ds-end .mine.ds-gain { gap: 6px; }
  .ds-end .vote { padding: 8px 12px; }
  .ds-end .vote header { margin-bottom: 4px; }
  .ds-end .vote .next, .ds-end .next { margin-top: 4px; }
  .ds-board.end:not(.held) { display: none !important; }
  .ds-end .next.board { display: none; }
  .ds-board.end.held { z-index: 3; top: calc(8px + var(--ds-safe-t)); bottom: auto; width: min(920px, calc(100vw - 136px - var(--ds-safe-l) - var(--ds-safe-r))); max-height: calc(100vh - 16px - var(--ds-safe-t) - var(--ds-safe-b)); overflow-y: auto; }
  .ds-hud:has(.ds-board.end.held) .ds-end { visibility: hidden; }
  /* The panel has the width of the screen here: the kill feed would lie on it. */
  .ds-hud:has(.ds-end[style*="block"]) .ds-feed { visibility: hidden; }
}
.ds-end .vote { margin: 0 auto; width: min(560px, 100%); padding: 12px 14px; text-align: left; }
.ds-end .vote header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; }
.ds-end .vote .clock { font-family: var(--ds-font-display); font-size: var(--ds-type-heading); font-weight: 700; color: var(--ds-text); }
.ds-votes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; pointer-events: auto; }
.ds-votes button { position: relative; overflow: hidden; font: inherit; color: inherit; text-align: left; background: var(--ds-raised); border: 1px solid var(--ds-plate-edge); border-radius: 0; padding: 10px 12px; cursor: pointer; }
.ds-votes button:hover { border-color: var(--ds-light-half); }
.ds-votes button.mine { border-color: var(--ds-light-edge); box-shadow: inset 0 0 0 1px var(--ds-light-edge); background: var(--ds-plate-lit); }
.ds-votes button > span { display: block; }
.ds-votes button .key { font-size: var(--ds-type-small); color: var(--ds-text-2); }
.ds-votes button .mode { display: block; font-family: var(--ds-font-display); font-size: var(--ds-type-body); font-weight: 700; text-transform: uppercase; margin: 2px 0 6px; }
.ds-votes button .tally { height: 4px; background: var(--ds-line); overflow: hidden; }
.ds-votes button .tally i { display: block; height: 100%; background: var(--ds-light); transition: width 200ms ease-out; }
.ds-votes button .n { font-family: var(--ds-font-display); position: absolute; right: 12px; top: 10px; font-size: var(--ds-type-heading); font-weight: 700; }
.ds-end .next { display: inline-block; margin-top: 8px; padding: 4px 10px; background: var(--ds-scrim-soft); font-size: var(--ds-type-small); color: var(--ds-text); }
.ds-end .vote .next { display: block; padding: 0; background: none; color: var(--ds-text-2); }
.ds-end .random { margin-top: 8px; pointer-events: auto; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.ds-end .random:empty { display: none; }
.ds-recap { position: absolute; left: calc(var(--ds-gutter) + var(--ds-safe-l)); bottom: calc(156px + var(--ds-safe-b)); min-width: 260px; max-width: min(380px, calc(100vw - 32px)); padding: 12px 16px; --ds-edge: var(--ds-alert); animation: ds-in var(--ds-slow) var(--ds-ease); }
@media (max-width: 640px) { .ds-recap { left: calc(var(--ds-gutter) + var(--ds-safe-l)); bottom: calc(206px + var(--ds-safe-b)); min-width: 0; padding: 8px 12px; } .ds-recap .who b { font-size: var(--ds-type-body); } .ds-recap .nums b { font-size: var(--ds-type-body); } }
.ds-toast { position: absolute; left: 50%; bottom: calc(128px + var(--ds-safe-b)); transform: translateX(-50%); width: max-content; max-width: min(560px, calc(100vw - 32px)); box-sizing: border-box; --ds-ch: 10px; --ds-fill: var(--ds-plate-solid); padding: 10px 18px; font-size: var(--ds-type-body); line-height: 1.4; opacity: 0; transition: opacity 300ms; text-shadow: none; }
/* A phone: the toast runs the width, two lines at most, and the recap stands above it rather than under it. */
@media (max-width: 640px) { .ds-toast { bottom: calc(164px + var(--ds-safe-b)); width: calc(100vw - 24px); padding: 8px 12px 8px 16px; font-size: var(--ds-type-body); } }
`;

/** Compact Backlit killer card shown during the 2.5 s killer-focus death cam in arena modes. */
export interface KillerCardState {
  readonly name: string;
  readonly bot?: boolean;
  readonly weapon: string;
  readonly distance: number;
  readonly hp: number;
  readonly headshot?: boolean;
}

/** Backlit climax plate shown during the 1.8 s Final-Kill / Round-Win slow-mo beat. */
export interface FinalKillState {
  readonly label: string;
  readonly killer: string;
  readonly victim: string;
  readonly weapon: string;
  readonly distance: number;
  readonly headshot?: boolean;
}

/** Renders the compact Backlit killer card inner HTML (pure helper for unit tests). */
export function killerCardHtml(card: KillerCardState, waiting: string): string {
  const hp = Math.max(0, Math.round(card.hp));
  const dist = Math.max(0, Math.round(card.distance));
  const hs = card.headshot ? '<span class="kc-hs">Headshot</span>' : '';
  const resp = waiting ? `<span class="kc-respawn">${escape(waiting)}</span>` : '';
  return (
    `<div class="kc-top"><span class="kc-who"><span class="kc-k">Eliminated by</span><span class="kc-name">${playerName(card.name, card.bot === true)}</span></span>${hs}</div>` +
    `<div class="kc-meta"><b>${escape(card.weapon)}</b><span>${dist} m</span><span class="kc-hp">${hp} HP left</span>${resp}</div>`
  );
}

/** Renders the Backlit Final-Kill slow-mo plate inner HTML (pure helper for unit tests). */
export function finalKillHtml(fk: FinalKillState): string {
  const dist = Math.max(0, Math.round(fk.distance));
  const hs = fk.headshot ? '<span class="fk-hs">Headshot</span>' : '';
  return (
    `<b>${escape(fk.label)}</b>` +
    `<div class="fk-sub"><span>${escape(fk.killer)}</span><span class="fk-dim">▸ ${escape(fk.victim)}</span><span class="fk-dim">·</span><span>${escape(fk.weapon)}</span><span class="fk-dim">${dist} m</span>${hs}</div>`
  );
}

/** Backlit climax banner copy for streak milestones, clutch rounds, and final-kill / match-point moments. */
export type ClimaxReason = 'streak5' | 'streak10' | 'clutch' | 'finalKill';

export function climaxBannerFor(reason: ClimaxReason): { readonly title: string; readonly detail: string } {
  switch (reason) {
    case 'streak5':
      return { title: '5 Kill Streak', detail: 'Unstoppable' };
    case 'streak10':
      return { title: '10 Kill Streak', detail: 'Relentless' };
    case 'clutch':
      return { title: 'Clutch Victory', detail: 'Last standing' };
    case 'finalKill':
      return { title: 'Match Point', detail: 'One kill to win' };
  }
}

export interface HudState {
  readonly self: PlayerOutput | null;
  /** What the match just played gave your Profile, once it is banked: the end panel's XP, Rank bar and Challenges. Null before then, and where nothing is kept. */
  readonly gain?: MatchGain | null;
  /** A tag over each ally (ticket 52): teammates, or your Squad in a Battle Royale. */
  readonly allies?: readonly AllyTag[];
  /** Out of the fight: the spectator's panel (ticket 32), or null. */
  readonly spectator?: SpectatorPanelState | null;
  /** Watching through someone's eyes: whose aim the crosshair shows. */
  readonly spectatorAim?: PlayerOutput | null;
  /** Out of the fight: the one you watch, whose weapon and ammo the bottom right shows (ticket 110), or null. */
  readonly watched?: PlayerOutput | null;
  /** Pixels per degree at the screen centre, for sizing the crosshair to the spread. */
  readonly pixelsPerDegree: number;
  readonly fps: number;
  /** Round-trip time in ms, or null offline. */
  readonly ping: number | null;
  readonly showFps: boolean;
  readonly showPing: boolean;
  readonly showOverlay: boolean;
  /** Range overlay: distance to whatever the crosshair is on. */
  readonly targetDistance: number | null;
  readonly scores: readonly Score[];
  /** Each player's round trip (ms), online. */
  readonly pings: Readonly<Record<string, number>>;
  readonly selfId: string | null;
  readonly showScoreboard: boolean;
  /** The online match: mode, phase, time left, team scores and the vote. Null offline. */
  readonly match: MatchView | null;
  /** Seconds until you respawn while dead, or null while alive. */
  readonly respawnIn: number | null;
  /** A button prompt under the centre (the loadout screen's), or null. */
  readonly prompt?: string | null;
  /** The first-match hint to show (ticket 26), or null. A toast stands in its place while one is up. */
  readonly hint?: HintLine | null;
  /** A centred message (e.g. "connecting"), or null. */
  readonly message: string | null;
  /** The Outposts zones, or none. */
  readonly zones?: readonly ZoneMarker[];
  /** The Charge round, or null outside Charge. */
  readonly charge?: ChargeHud | null;
  /** The Battle Royale in play, or null. */
  readonly royale?: RoyaleHudState | null;
  /** A Battle Royale's victory beat, between its result and the nuke (ticket 69), or null. */
  readonly victory?: VictoryCard | null;
  /** A Battle Royale's match card, at its end in place of the end panel (ticket 73), or null. */
  readonly matchCard?: MatchCardState | null;
  /** Who put you Downed, while you are (ticket 73); out, the spectator's panel says it. */
  readonly recap?: Recap | null;
  /** Something you are holding use for that takes a while (opening a Supply Drop, a Reboot), and how far along it is. */
  readonly action?: { readonly label: string; readonly share: number } | null;
  /** The pings standing, where they show on the screen, and the ping wheel while it is open (ticket 66). */
  readonly pingMarks?: { readonly marks: readonly PingScreenMark[]; readonly wheel: { readonly pick: PingKind | null } | null };
  /** How white a flash has turned the view, 0 to 1 (ticket 20). */
  readonly blinded?: number;
  /** The tactical this life's loadout carries (ticket 20); none hides its slot. */
  readonly tactical?: 'smoke' | 'flash' | null;
  /** The live grenades near enough to warn you of (ticket 12). */
  readonly grenades?: readonly GrenadeWarning[];
  /** Dead with a next life to come: the three kept loadouts to pick the next life's from (PLAN item 9d), or null. */
  readonly kits?: KitPlatesState | null;
  /** Compact Backlit killer card during the 2.5 s killer-focus death cam, or null. */
  readonly killerCard?: KillerCardState | null;
  /** Backlit FINAL KILL plate during the 1.8 s slow-mo climax, or null. */
  readonly finalKill?: FinalKillState | null;
  /** Backlit Tactical Minimap / Radar for arena modes; null in Battle Royale, Practice Range, or while out. */
  readonly minimap?: MinimapState | null;
  readonly dt: number;
}

/** A Charge round as the HUD shows it. */
export interface ChargeHud {
  readonly state: ChargeState;
  /** Whether the local player is on the attacking side. */
  readonly attacking: boolean;
  /** Names of the carrier and of whoever is planting or defusing, if anyone. */
  readonly carrier: string | null;
  readonly actor: string | null;
  /** The local player is the carrier, or the one planting or defusing. */
  readonly carrying: boolean;
  readonly acting: boolean;
  /** The teammate a dead player watches, or null. */
  readonly spectating: string | null;
  /** The sites and the charge, each projected to where its marker goes on screen. */
  readonly markers: readonly ObjectiveMarker[];
  /** Everyone's portrait by side, for the match bar: who is still alive this round. */
  readonly roster: readonly { readonly team: number; readonly cards: readonly RosterCard[] }[];
}

/** A marker over something in the world: a Charge site, the dropped or planted charge. */
export interface ObjectiveMarker {
  readonly key: string;
  readonly label: string;
  readonly kind: 'site' | 'target' | 'charge' | 'planted';
  readonly x: number;
  readonly y: number;
  /** Metres away. */
  readonly distance: number;
}

/** How a Charge round was won, as the round banner says it. */
const ROUND_REASONS: Readonly<Record<RoundReason, string>> = { detonated: 'Charge detonated', defused: 'Charge defused', eliminated: 'Team eliminated', time: 'Time ran out' };

export type HitKind = 'hit' | 'kill' | 'headshot' | 'headshotKill' | 'shielded';

/** The marker for a hit you made: `shielded` when it took nothing, a seat in its first second Downed (ticket 54). */
export function hitKind(killed: boolean, head: boolean, damage: number): HitKind {
  if (killed) return head ? 'headshotKill' : 'kill';
  if (damage <= 0) return 'shielded';
  return head ? 'headshot' : 'hit';
}

/** Seconds a Downed seat has left of the grace in which nothing damages it; 0 once it is over. */
export function protectedFor(downed: { readonly bleedOut: number } | null): number {
  if (!downed) return 0;
  return Math.max(0, downed.bleedOut - (STATS.royale.bleedOut.value - STATS.royale.downedGrace.value));
}

/** An Outposts zone as the HUD shows it: its state, and where its marker goes on screen. */
export interface ZoneMarker {
  readonly id: string;
  /** Teams: the holder (0 while neutral) and the one taking it (0 for none), and how far, 0 to 1. */
  readonly owner: number;
  readonly capturing: number;
  readonly progress: number;
  readonly contested: boolean;
  /** Where the marker goes (px), kept on screen when the zone is behind or off to the side. */
  readonly x: number;
  readonly y: number;
  /** Metres away. */
  readonly distance: number;
  /** Whether the local player stands in it. */
  readonly inside: boolean;
}

/** The match as the HUD shows it. */
export interface MatchView {
  readonly status: MatchStatus;
  /** Seconds left in the phase, or null with no time limit. */
  readonly secondsLeft: number | null;
  /** The local player's team (team modes), or null. */
  readonly team: number | null;
  /** The mode the local player voted for this intermission, if any. */
  readonly myVote: ModeId | null;
  /** Seconds left in the match's opening countdown, or null once play is on. */
  readonly countdown?: number | null;
  /** Joined this match under way, these first seconds: the goal plate stands without a count (ticket 103). */
  readonly joined?: boolean;
  /** At the match's end, the same match can start again at once (a Bot Match): its Play again button shows. */
  readonly playAgain?: boolean;
  /** A Bot Match: after its scoreboard you go back to the Bot Match page, which names no lobby. */
  readonly botMatch?: boolean;
}


/** The mode as the match bar names it, short. */
const MODE_SHORT: Readonly<Record<string, string>> = { tdm: 'TDM', ffa: 'FFA', outposts: 'Outposts', charge: 'Charge', gungame: 'Gun game' };

/** How long (s) "You died" holds the middle of the screen before a spectator's view gets it back. */
const OUT_LINE_S = 3;

/** A number for a style, to three places, so values that barely move are not written again. */
/** Health and ammo show only while you are in play: alive, or Downed; out, or waiting to respawn, they go (ticket 46). */
export function barsShown(self: Pick<PlayerOutput, 'alive'> | null): boolean {
  return self !== null && self.alive;
}

function fixed(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

interface Indicator {
  readonly el: HTMLDivElement;
  /** World yaw from the player toward the attacker. */
  readonly worldYaw: number;
  /** Incoming hit damage (HP), used to scale arc thickness, glow and opacity. */
  readonly damage: number;
  age: number;
}

/** Directional damage arc timing: crisp 60 ms pop-in + 700 ms exponential decay. */
export const DAMAGE_ARC_POP_S = 0.06;
export const DAMAGE_ARC_DECAY_S = 0.7;
export const DAMAGE_ARC_LIFE_S = DAMAGE_ARC_POP_S + DAMAGE_ARC_DECAY_S;

/**
 * Severity-scaled directional damage arc presentation: scales thickness (4..11 px),
 * width (120..176 px), Backlit alert glow (6..20 px), and peak opacity (0.62..1) by
 * incoming damage (light graze vs heavy chunk), with crisp 60 ms pop-in and 700 ms
 * exponential decay.
 */
export function damageArcStyle(damage: number, age: number): {
  readonly severity: number;
  readonly thicknessPx: number;
  readonly widthPx: number;
  readonly glowPx: number;
  readonly opacity: number;
  readonly scale: number;
} {
  const severity = Math.min(1, Math.max(0, (damage - 10) / 55));
  const thicknessPx = 4 + 7 * severity;
  const widthPx = 120 + 56 * severity;
  const glowPx = 6 + 14 * severity;
  const peakOpacity = 0.62 + 0.38 * severity;
  if (age < 0 || age >= DAMAGE_ARC_LIFE_S) {
    return { severity, thicknessPx, widthPx, glowPx, opacity: 0, scale: 1 };
  }
  if (age < DAMAGE_ARC_POP_S) {
    const f = age / DAMAGE_ARC_POP_S;
    const ease = 1 - (1 - f) * (1 - f);
    return { severity, thicknessPx, widthPx, glowPx, opacity: peakOpacity * (0.2 + 0.8 * ease), scale: 1.12 - 0.12 * ease };
  }
  const decay = (age - DAMAGE_ARC_POP_S) / DAMAGE_ARC_DECAY_S;
  const env = Math.exp(-3.4 * decay) * (1 - decay * decay);
  return { severity, thicknessPx, widthPx, glowPx, opacity: Math.max(0, peakOpacity * env), scale: 1 };
}

/**
 * Smooth exponential flashbang burn-in & recovery envelope (0..1): holds high peak
 * overexposure briefly, then decays smoothly along an exponential curve with no flat cut.
 */
export function blindRecovery(elapsed: number, duration: number, strength: number): number {
  if (elapsed < 0 || elapsed >= duration || duration <= 0 || strength <= 0) return 0;
  const peak = Math.min(1, 0.55 + 0.6 * strength);
  const hold = duration * 0.28;
  if (elapsed <= hold) return peak;
  const u = (elapsed - hold) / Math.max(1e-4, duration - hold);
  return Math.max(0, peak * Math.exp(-2.8 * u) * (1 - u * u));
}

/**
 * The HUD: hipfire crosshair (hidden on ADS), hit, kill and headshot markers,
 * directional damage indicators, the ammo counter, the kill feed, fps and
 * ping counters, the range overlay (TTK, distance, recoil trace) and the
 * scoreboard. Plain DOM over the canvas.
 */
/** Whether the round card is up: a match's opening countdown, or a Charge round's freeze. */
export function roundCardUp(state: HudState): boolean {
  const view = state.match;
  if (view?.status.phase !== 'playing') return false;
  if (state.charge) return state.charge.state.phase === 'freeze';
  return view.status.mode !== 'battle-royale' && (view.countdown ?? 0) > 0;
}

/**
 * The goal on a Charge freeze's card, the one place it is said while the card is up: the carrier learns there that the
 * charge is theirs, in the words the plate under the bar keeps once the round is live.
 */
export function freezeGoal(attacking: boolean, carrying: boolean): string {
  return attacking && carrying ? 'You carry the charge · plant it at A or B' : goalLine({ mode: 'charge', killLimit: null }, attacking);
}

/** How long a toast stands before Range Control's caption may take its place (s). */
const TOAST_READ = 2;
/** A dummy's next hit within this long adds to its damage number still standing (ms; about as long as it holds full). */
const DAMAGE_STACK_MS = 900;

/**
 * Whether a notice can speak now: not over the round card, which has the screen while it is up (review 2026-11-12f, 04:
 * "Controller connected" on the gun under the opening card), not over a toast already speaking, and not while the
 * toast's place is hidden (the held scoreboard, the island map), where it would count down unseen.
 */
export function noticeDue(state: HudState, toastLeft: number, toastHidden = false, captioned = false): boolean {
  return toastLeft <= 0 && !captioned && !toastHidden && !roundCardUp(state);
}

/**
 * The slot under the crosshair has one speaker at a time (review 2026-11-13b: Range Control's caption stood over the
 * hint, two lines in one place). A toast or a caption has it while it lasts: a caption cuts a toast that has been read,
 * and waits under a fresh one. The first-match hint stands there the rest of the time, its clock held meanwhile.
 */
export function slotHint(hint: HintLine | null, toastLeft: number, captioned: boolean): HintLine | null {
  return toastLeft > 0 || captioned ? null : hint;
}

/** The button prompt as the round card's last line, or nothing. */
export function cardPrompt(state: HudState): string {
  const prompt = state.message ? null : (state.prompt ?? null);
  return prompt === null ? '' : `<div class="use">${escape(prompt)}</div>`;
}

export class Hud {
  readonly root: HTMLDivElement;
  readonly #cross: CrosshairView;
  readonly #captions: CaptionView;
  readonly #hit: HTMLDivElement;
  #hitAge = 1;
  /** Seconds the local player has been out of the fight (0 while alive). */
  #outFor = 0;
  /** Whether you were out of the fight at the last update. */
  #out = false;
  #hitLife = 0.28;
  readonly #score: ScoreFeed;
  readonly #dmg: HTMLDivElement;
  readonly #indicators: Indicator[] = [];
  readonly #vignette: HTMLDivElement;
  /** A flash's white-out over the world (the HUD stays over it). */
  readonly #blind: HTMLDivElement;
  readonly #mag: HTMLSpanElement;
  /** The spare rounds: infinite, except a weapon given with a limited reserve (none in play since PLAN 9g). */
  readonly #res: HTMLSpanElement;
  readonly #gun: HTMLElement;
  readonly #nade: HTMLElement;
  readonly #nadeCount: HTMLElement;
  readonly #tac: HTMLElement;
  #tacKind: string | null = 'smoke';
  readonly #hint: HTMLElement;
  readonly #scope: HTMLDivElement;
  readonly #health: HTMLDivElement;
  readonly #healthLabel: HTMLElement;
  readonly #ammo: HTMLDivElement;
  readonly #hp: HTMLElement;
  readonly #hpBar: HTMLElement;
  readonly #bar: HTMLElement;
  readonly #feed: HTMLDivElement;
  readonly #stats: HTMLDivElement;
  readonly #center: HTMLDivElement;
  readonly #prompt: HTMLDivElement;
  readonly #overlay: HTMLDivElement;
  readonly #ttk: HTMLSpanElement;
  readonly #dist: HTMLSpanElement;
  readonly #shots: HTMLSpanElement;
  readonly #lastHit: HTMLSpanElement;
  /** Each range dummy's damage number still on screen, which its next hit adds to. */
  readonly #dmgNums = new Map<string, { div: HTMLDivElement; at: number; total: number; hits: number; head: boolean; killed: boolean }>();
  readonly #trace: HTMLCanvasElement;
  readonly #board: HTMLDivElement;
  readonly #match: HTMLDivElement;
  readonly #end: HTMLDivElement;
  /** The end panel's three parts: who won, your match (drawn once, so its Rank bar fills once), and what comes next with its clock. */
  readonly #endHead: HTMLDivElement;
  readonly #endMine: HTMLDivElement;
  /** The host's Random next match button: apart from the line under it, so the clock's tick doesn't rebuild it under a press. */
  readonly #endRandom: HTMLDivElement;
  readonly #endNext: HTMLDivElement;
  #endFoot = -1;
  #endSize = '';
  readonly #zones: HTMLDivElement;
  readonly #markers = new Map<string, HTMLDivElement>();
  readonly #charge: HTMLDivElement;
  readonly #action: HTMLDivElement;
  readonly #revive: HTMLDivElement;
  readonly #round: HTMLDivElement;
  readonly #climax: HTMLDivElement;
  readonly #chargeMarkers = new Map<string, HTMLDivElement>();
  /** Called when a vote button is pressed. */
  onVote: ((mode: ModeId) => void) | null = null;
  /** The host's Random next match button at a match's end, clicked or tapped. */
  onRandom: (() => void) | null = null;
  /** A gun the match opened, put in the loadout from its Equip button at the match's end (PLAN item 7). */
  onEquip: ((id: WeaponId) => void) | null = null;
  /** Play again at a match's end, clicked or tapped (PLAN item 7). */
  onPlayAgain: (() => void) | null = null;
  /** A loadout plate on the death screen clicked or tapped: the kept loadout's index, or `new` for the new gun's plate (PLAN item 9d). */
  onPickLoadout: ((index: number | 'new') => void) | null = null;
  readonly #kits: KitPlatesView;
  readonly #equipped = new Set<WeaponId>();
  readonly #toast: HTMLDivElement;
  #toastTime = 0;
  /** How long the toast up now has been (s). */
  #toastAge = 0;
  #climaxTime = 0;
  #slotTaken = false;
  /** A notice waiting for the toast's place (`notice`). */
  #notice: { readonly text: string; readonly seconds: number } | null = null;
  readonly #royale: RoyaleHud;
  readonly #minimap: MinimapView;
  readonly #pings: PingMarks;
  readonly #allies: AllyTagsView;
  /** The ping markers lifted clear of an ally's tag or another marker last frame (see placePings). */
  #pingsLifted: ReadonlySet<number> = new Set();
  readonly #grenades: GrenadeWarningsView;
  readonly #clock = new MatchClockView();
  readonly #spectator: SpectatorPanel;
  readonly #card: MatchCardView;
  readonly #recap: HTMLDivElement;
  readonly #concuss: HTMLDivElement;
  readonly #killCard: HTMLDivElement;
  readonly #finalKill: HTMLDivElement;
  #traceShots: { yaw: number; pitch: number }[] = [];
  #flash = 0;
  #concussion = 0;
  readonly #html = new WeakMap<HTMLElement, string>();
  /** What each element was last given, so a frame writes to the page only what changed. */
  readonly #texts = new WeakMap<HTMLElement, string>();
  readonly #styles = new WeakMap<HTMLElement, Map<string, string>>();

  constructor(parent: HTMLElement) {
    installTheme();
    if (!document.getElementById('ds-hud-css')) {
      const style = document.createElement('style');
      style.id = 'ds-hud-css';
      style.textContent = CSS + ALLY_TAGS_CSS + SPECTATOR_PANEL_CSS + RECAP_CSS + MATCH_CARD_CSS + MATCH_GAIN_CSS + SCORE_FEED_CSS + MATCH_CLOCK_CSS + GRENADE_WARNINGS_CSS + KIT_PLATES_CSS + CAPTIONS_CSS + HUD_SCALE_CSS + HINT_LINE_CSS + HUD_TOUCH_CSS + MINIMAP_CSS;
      document.head.append(style);
    }
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parentEl: HTMLElement, html = '') => {
      const e = document.createElement(tag);
      e.className = cls;
      e.innerHTML = html;
      parentEl.append(e);
      return e;
    };
    this.root = el('div', 'ds-hud ds-ui', parent);
    this.#scope = el('div', 'ds-scope', this.root, '<i class="h"></i><i class="v"></i><i class="h thick"></i><i class="h thick r"></i><i class="v thick"></i><i class="tick-v t1"></i><i class="tick-v t2"></i><i class="tick-v t3"></i><i class="tick-h l1"></i><i class="tick-h l2"></i><i class="tick-h r1"></i><i class="tick-h r2"></i><i class="dot"></i>');
    this.#vignette = el('div', 'ds-vignette', this.root);
    this.#concuss = el('div', 'ds-concuss', this.root);
    this.#blind = el('div', 'ds-blind', this.root);
    this.#allies = new AllyTagsView(this.root);
    this.#grenades = new GrenadeWarningsView(this.root);
    this.#spectator = new SpectatorPanel(this.root);
    this.#kits = new KitPlatesView(parent);
    this.#kits.onPick = (index) => this.onPickLoadout?.(index);
    this.#cross = new CrosshairView(this.root);
    this.#captions = new CaptionView(this.root);
    this.#hit = el('div', 'ds-hit', this.root, '<i></i><i></i><i></i><i></i>');
    [...this.#hit.querySelectorAll('i')].forEach((i, n) => {
      const a = 45 + n * 90;
      (i as HTMLElement).style.transform = `rotate(${a}deg) translateX(17px)`;
    });
    this.#score = new ScoreFeed(this.root);
    this.#dmg = el('div', 'ds-dmg', this.root);
    this.#health = el('div', 'ds-health ds-plate', this.root, '<div class="ds-label">Health</div><div class="hp">100</div><div class="bar"><i></i></div>');
    this.#healthLabel = this.#health.querySelector('.ds-label') as HTMLElement;
    this.#hp = this.#health.querySelector('.hp') as HTMLElement;
    this.#hpBar = this.#health.querySelector('.bar i') as HTMLElement;
    const ammo = (this.#ammo = el('div', 'ds-ammo ds-plate', this.root, `<div class="gun">M4A1</div><span class="nade tac" aria-label="Tactical">${icon('smoke')}<b>1</b></span><span class="nade frag" aria-label="Grenades">${icon('grenade')}<b>1</b></span><span class="mag">30</span>` + '<span class="res">/ ∞</span><div class="bar"><i></i></div>'));
    this.#mag = ammo.querySelector('.mag') as HTMLSpanElement;
    this.#res = ammo.querySelector('.res') as HTMLSpanElement;
    this.#gun = ammo.querySelector('.gun') as HTMLElement;
    this.#nade = ammo.querySelector('.nade.frag') as HTMLElement;
    this.#nadeCount = ammo.querySelector('.nade.frag b') as HTMLElement;
    this.#tac = ammo.querySelector('.nade.tac') as HTMLElement;
    this.#bar = ammo.querySelector('.bar i') as HTMLElement;
    this.#feed = el('div', 'ds-feed', this.root);
    this.#stats = el('div', 'ds-stats', this.root);
    this.#center = el('div', 'ds-center ds-plate', this.root);
    this.#prompt = el('div', 'ds-prompt ds-plate', this.root);
    this.#overlay = el(
      'div',
      'ds-overlay ds-plate',
      this.root,
      '<span class="k">Time to kill</span><span class="ttk">–</span><span class="k">Distance</span><span class="dist">–</span><span class="k">Shots / hits</span><span class="shots">–</span><span class="k">Last hit</span><span class="last-hit">–</span><span class="k trace">Recoil of the last burst</span><canvas width="180" height="150"></canvas>',
    );
    this.#ttk = this.#overlay.querySelector('.ttk') as HTMLSpanElement;
    this.#dist = this.#overlay.querySelector('.dist') as HTMLSpanElement;
    this.#shots = this.#overlay.querySelector('.shots') as HTMLSpanElement;
    this.#lastHit = this.#overlay.querySelector('.last-hit') as HTMLSpanElement;
    this.#trace = this.#overlay.querySelector('canvas') as HTMLCanvasElement;
    this.#board = el('div', 'ds-board ds-plate is-scroll', this.root);
    this.#match = el('div', 'ds-match', this.root);
    this.#zones = el('div', 'ds-zones', this.root);
    this.#charge = el('div', 'ds-charge ds-plate', this.root);
    this.#action = el('div', 'ds-action ds-plate', this.root);
    this.#revive = el('div', 'ds-action ds-plate', this.root);
    this.#round = el('div', 'ds-round ds-plate', this.root);
    this.#climax = el('div', 'ds-climax ds-plate is-lit', this.root);
    this.#killCard = el('div', 'ds-killcard ds-plate', this.root);
    this.#finalKill = el('div', 'ds-finalkill ds-plate is-lit', this.root);
    this.#end = el('div', 'ds-end', this.root);
    this.#endHead = el('div', 'head ds-plate', this.#end);
    this.#endMine = el('div', 'mine ds-plate ds-gain', this.#end);
    this.#endRandom = el('div', 'random', this.#end);
    this.#endNext = el('div', 'after', this.#end);
    this.#end.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-random]')) return this.onRandom?.();
      if (target.closest('[data-again]')) return this.onPlayAgain?.();
      const equip = target.closest<HTMLElement>('[data-equip]')?.dataset['equip'] as WeaponId | undefined;
      if (equip) return void this.equip(equip);
      const mode = target.closest<HTMLElement>('[data-mode]')?.dataset['mode'];
      if (mode === 'tdm' || mode === 'ffa') this.onVote?.(mode);
    });
    this.#toast = el('div', 'ds-toast ds-plate', this.root);
    this.#hint = el('div', 'ds-hintline', this.root);
    this.#hint.hidden = true;
    this.#royale = new RoyaleHud(this.root, null);
    this.#minimap = new MinimapView(this.root);
    this.#recap = el('div', 'ds-recap ds-plate', this.root);
    this.#card = new MatchCardView(this.root, () => this.#royale.picture(), (id) => void this.equip(id));
    this.#pings = new PingMarks(this.root);
  }

  /** The island the Battle Royale map draws (Zero Island), painted ahead of the map's first opening. */
  setIsland(source: IslandMapSource): void {
    this.#royale.island = source;
  }

  /** Registers the arena map's World so the tactical minimap can bake its static floorplan once. */
  setMinimapWorld(mapId: string, world: World): void {
    this.#minimap.setWorld(mapId, world);
  }

  /** Read back too: a page that moves to another map's game carries it over (without the getter it read undefined, and hid the HUD). */
  get visible(): boolean {
    return this.root.style.display !== 'none';
  }

  set visible(on: boolean) {
    this.root.style.display = on ? '' : 'none';
    this.#kits.visible = on;
  }

  hitMarker(kind: HitKind): void {
    const kill = kind === 'kill' || kind === 'headshotKill';
    // A kill right after another restarts the turn to the kill colour.
    if (kill && this.#hit.classList.contains('kill')) {
      this.#hit.className = 'ds-hit';
      void this.#hit.offsetWidth;
    }
    this.#hit.className = `ds-hit${kill ? ' kill' : ''}${kind === 'headshot' || kind === 'headshotKill' ? ' head' : ''}${kind === 'shielded' ? ' shielded' : ''}`;
    this.#hitAge = 0;
    this.#hitLife = kill ? 0.5 : 0.28;
  }

  /** A kill where nothing is scored (the Practice Range's dummies): the score stack's line, without points. */
  eliminated(victim: string, headshot: boolean): void {
    this.#score.add({ lines: [{ points: 0, label: headshot ? 'Headshot' : 'Eliminated', note: victim }], medal: null, points: 0 });
  }

  /** Score you just earned: its lines, the running total and any Medal, beside the crosshair. */
  score(entry: ScoreFeedEntry): void {
    this.#score.add(entry);
  }

  /** The spectator's panel in the lower left corner of `frame` (the canvas's box), which markers keep off; null while it's hidden. */
  spectatorPanel(frame: DOMRect): CornerPanel | null {
    return this.#spectator.box(frame);
  }

  /** A new match: the score lines of the last one go. */
  clearScore(): void {
    this.#score.clear();
    this.#equipped.clear();
  }

  /** Puts a gun the match opened into the loadout, as its Equip button does (PLAN item 7); false when it already is, or nothing takes it. */
  equip(id: WeaponId): boolean {
    if (this.#equipped.has(id) || !this.onEquip) return false;
    this.#equipped.add(id);
    this.onEquip(id);
    return true;
  }

  /** A hit taken from an attacker at world yaw `worldYaw` (the direction from you to them), scaled by incoming damage severity. */
  damage(worldYaw: number, damage = 25): void {
    const div = document.createElement('div');
    const style = damageArcStyle(damage, 0);
    div.style.setProperty('--ds-arc-t', `${style.thicknessPx.toFixed(1)}px`);
    div.style.setProperty('--ds-arc-w', `${Math.round(style.widthPx)}px`);
    div.style.setProperty('--ds-arc-g', `${style.glowPx.toFixed(1)}px`);
    this.#dmg.append(div);
    this.#indicators.push({ el: div, worldYaw, damage, age: 0 });
    this.#flash = Math.min(1, Math.max(this.#flash, 0.55 + 0.45 * style.severity));
  }

  /** Radial concussive vignette impulse from a close frag blast (0..1). */
  concussion(strength: number): void {
    const s = Math.min(1, Math.max(0, strength));
    if (s > this.#concussion) this.#concussion = s;
  }

  /** A kill feed line; `bots` marks which side of it is a bot, `gun` names what did it, `teams` colours each name by its team (team modes), and `down` says the victim went Downed rather than out. */
  killFeed(
    killer: string | null,
    victim: string,
    headshot: boolean,
    involvesYou: boolean,
    bots: { readonly killer?: boolean; readonly victim?: boolean } = {},
    gun = 'M4A1',
    teams: { readonly killer?: number | undefined; readonly victim?: number | undefined } = {},
    down = false,
  ): void {
    const row = document.createElement('div');
    row.className = involvesYou ? 'ds-plate is-lit you' : 'ds-plate';
    const k = killer === null ? '' : playerName(killer, bots.killer === true, teams.killer);
    row.innerHTML = `${k}<span class="gun">${killer ? escape(headshot ? `✛ ${gun}` : gun) : '☠'}${down ? '<b>Downed</b>' : ''}</span>${playerName(victim, bots.victim === true, teams.victim)}`;
    this.#feed.append(row);
    while (this.#feed.children.length > 6) this.#feed.firstElementChild?.remove();
    setTimeout(() => (row.style.opacity = '0'), 5000);
    setTimeout(() => row.remove(), 5500);
  }

  /** A line in the kill feed about the objectives (a zone taken), in `team`'s colour. */
  objectiveFeed(text: string, team: number, involvesYou: boolean, tail = ''): void {
    const row = document.createElement('div');
    row.className = involvesYou ? 'ds-plate is-lit you' : 'ds-plate';
    // `tail` is the line's end, kept whole when a narrow screen shortens the rest.
    row.innerHTML = `<span class="ds-t${team}">${TEAMS[team]?.mark ?? ''} ${escape(text)}</span>${tail ? `<span class="tail">&nbsp;${escape(tail)}</span>` : ''}`;
    this.#feed.append(row);
    while (this.#feed.children.length > 6) this.#feed.firstElementChild?.remove();
    setTimeout(() => (row.style.opacity = '0'), 5000);
    setTimeout(() => row.remove(), 5500);
  }

  /** A shot for the range overlay's recoil trace: its direction as yaw/pitch, and whether it starts a burst. */
  recordShot(yaw: number, pitch: number, first: boolean): void {
    if (first) this.#traceShots = [];
    this.#traceShots.push({ yaw, pitch });
    this.#drawTrace();
  }

  /** Range overlay readouts after one of your hits: a kill's time and hits stay up until the next kill. */
  setRangeStats(r: EngagementReadout): void {
    if (r.ttk !== null) this.#ttk.textContent = `${Math.round(r.ttk * 1000)} ms · ${r.hits} ${r.hits === 1 ? 'hit' : 'hits'}`;
    this.setRangeTally(r.fired, r.landed);
  }

  /** Range overlay: the gun's shots and hits since it was drawn, kept current shot by shot, misses included. */
  setRangeTally(fired: number, landed: number): void {
    this.#shots.textContent = `${fired} / ${landed}`;
  }

  /** Range overlay: a gun drawn (a switch or a new loadout) starts it blank, so no readout is the last gun's. */
  clearRangeStats(): void {
    this.#ttk.textContent = '–';
    this.#shots.textContent = '–';
    this.#lastHit.textContent = '–';
    this.#traceShots = [];
    this.#drawTrace();
  }

  /** Range overlay: the damage of your latest hit (and where and how far), to check against the stats tables. */
  setLastHit(damage: number, zone?: string, distance?: number): void {
    const where = [zone?.replace(/([A-Z])/g, ' $1').toLowerCase(), distance === undefined ? undefined : `${distance.toFixed(0)} m`].filter(Boolean).join(' · ');
    this.#lastHit.textContent = `${damage.toFixed(1)} HP${where ? ` · ${where}` : ''}`;
  }

  /**
   * A damage number rising beside a range dummy's hit at screen point (x, y), with a smaller line under it. It stands
   * off to the side of the hit, so aimed through a sight it never covers the reticle or the target under it, and hits
   * on the same dummy close together add up in one number (as stacking damage numbers do in Apex Legends) instead of
   * printing over each other. A kill closes the number: the dummy's next life starts a new one.
   */
  damageNumber(target: string, x: number, y: number, damage: number, head: boolean, killed: boolean, detail: string): void {
    const now = performance.now();
    // The window, not the HUD's box: (x, y) is on the canvas, which fills it, and a hidden HUD measures 0.
    const gap = Math.max(48, (96 * innerHeight) / 1080);
    const left = x + gap + 240 <= innerWidth;
    const live = this.#dmgNums.get(target);
    const stack = live && !live.killed && live.div.isConnected && now - live.at <= DAMAGE_STACK_MS ? live : undefined;
    const total = (stack?.total ?? 0) + damage;
    const hits = (stack?.hits ?? 0) + 1;
    const div = stack?.div ?? document.createElement('div');
    div.className = `ds-dmgnum ds-plate${head || stack?.head ? ' head' : ''}${left ? '' : ' flip'}`;
    div.innerHTML = `<b>${total}</b><small>${escape(hits > 1 ? `${hits} hits · ${detail}` : detail)}</small>`;
    div.style.left = left ? `${x + gap}px` : '';
    div.style.right = left ? '' : `${innerWidth - x + gap}px`;
    div.style.top = `${y}px`;
    if (stack) {
      // Start the rise again, already faded in (the keyframes' 10%), so a burst's total never blinks out between hits.
      div.style.animation = 'none';
      void div.offsetWidth;
      div.style.animation = '';
      div.style.animationDelay = '-140ms';
    } else {
      this.root.append(div);
      div.addEventListener('animationend', () => {
        div.remove();
        if (this.#dmgNums.get(target)?.div === div) this.#dmgNums.delete(target);
      });
    }
    this.#dmgNums.set(target, { div, at: now, total, hits, head: head || !!stack?.head, killed });
  }

  /**
   * A toast about the machine rather than the match (a controller plugged in): it waits for the round card and any
   * toast speaking to go, then takes the toast's place. A newer notice replaces one still waiting.
   */
  notice(text: string, seconds = 4): void {
    this.#notice = { text, seconds };
  }

  /** The notice still waiting, if any: a game handing over to another map's passes it on. */
  get pendingNotice(): { readonly text: string; readonly seconds: number } | null {
    return this.#notice;
  }

  /** Shows a brief Backlit climax banner (killstreak, clutch, or match point) with a 400 ms brightness-fall reveal. */
  climax(title: string, detail = '', seconds = 2.2): void {
    this.#climax.innerHTML = `<b>${escape(title)}</b>${detail ? `<small>${escape(detail)}</small>` : ''}`;
    this.#climax.classList.remove('on', 'light-on');
    void this.#climax.offsetWidth;
    this.#climax.classList.add('on', 'light-on');
    this.#climaxTime = seconds;
  }

  /** A written line in the slot under the crosshair: the newest speaker has it, so a caption still up gives way. */
  toast(text: string, seconds = 8): void {
    this.#captions.show(null);
    this.#toast.textContent = text;
    this.#toast.style.opacity = '1';
    this.#toastTime = seconds;
    this.#toastAge = 0;
  }

  #drawTrace(): void {
    const ctx = this.#trace.getContext('2d');
    if (!ctx) return;
    const { width, height } = this.#trace;
    ctx.clearRect(0, 0, width, height);
    const theme = getComputedStyle(this.root);
    ctx.strokeStyle = theme.getPropertyValue('--ds-line-2').trim();
    ctx.beginPath();
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
    ctx.stroke();
    const first = this.#traceShots[0];
    if (!first) return;
    // 1 degree = 9 px; the first shot sits near the bottom, the climb goes up.
    const k = 9 * (180 / Math.PI);
    ctx.fillStyle = ctx.strokeStyle = theme.getPropertyValue('--ds-gold').trim();
    // The line between the shots at half the dots' weight.
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    this.#traceShots.forEach((s, i) => {
      let dy = s.yaw - first.yaw;
      if (dy > Math.PI) dy -= Math.PI * 2;
      if (dy < -Math.PI) dy += Math.PI * 2;
      const x = width / 2 - dy * k;
      const y = height - 12 - (s.pitch - first.pitch) * k;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
    this.#traceShots.forEach((s, i) => {
      let dy = s.yaw - first.yaw;
      if (dy > Math.PI) dy -= Math.PI * 2;
      if (dy < -Math.PI) dy += Math.PI * 2;
      ctx.beginPath();
      ctx.arc(width / 2 - dy * k, height - 12 - (s.pitch - first.pitch) * k, i === 0 ? 3 : 2, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  update(state: HudState): void {
    const self = state.self;
    const dt = state.dt;
    // Crosshair: spread-sized, hidden on ADS and while sprinting, as in MW2019; a spectator through someone's eyes sees theirs.
    const aimer = self?.alive ? self : (state.spectatorAim ?? self);
    const w = self?.weapon;
    const aw = aimer?.weapon;
    const sprinting = aimer?.movement === 'sprint';
    const hide = !aimer || !aimer.alive || aimer.downed !== null || aimer.reviving !== null || (aw?.ads ?? 0) > 0.35 || sprinting || aw?.action === 'inspect';
    this.#style(this.#cross.root, 'opacity', hide ? '0' : '1');
    this.#allies.update(state.allies ?? []);
    this.#minimap.update(state.minimap ?? null, dt);
    if (this.root.classList.contains('has-minimap') !== this.#minimap.shown) this.root.classList.toggle('has-minimap', this.#minimap.shown);
    this.#grenades.update(self ? (state.grenades ?? []) : [], self?.yaw ?? 0);
    this.#spectator.update(state.spectator ?? null);
    // The held scoreboard has the screen.
    const kits = state.showScoreboard ? null : (state.kits ?? null);
    this.#kits.update(kits);
    // While the plates stand, the toast and the hint line stand over them instead of behind.
    const kitsUp = kits !== null && kits.leaving !== true;
    if (this.root.classList.contains('kits') !== kitsUp) this.root.classList.toggle('kits', kitsUp);
    const freshUp = kitsUp && !!kits.fresh;
    if (this.root.classList.contains('kits-new') !== freshUp) this.root.classList.toggle('kits-new', freshUp);
    this.#cross.update((aw?.spread ?? 2) * state.pixelsPerDegree);
    this.#captions.update(dt);

    this.#hitAge += dt;
    this.#style(this.#hit, 'opacity', fixed(Math.max(0, 1 - this.#hitAge / this.#hitLife)));
    // The marker pops out and settles over its first moments; a kill pops again at 90 ms, as it turns the kill colour (DESIGN.md, Motion).
    const pop = Math.max(0, 0.12 - this.#hitAge) * 2.5 + (this.#hitLife > 0.3 && this.#hitAge >= 0.09 ? Math.max(0, 0.21 - this.#hitAge) * 3.5 : 0);
    this.#style(this.#hit, 'transform', `scale(${fixed(1 + pop)})`);
    // Out of the fight, the death screen has the middle: the life's score lines go at the death, and none stand while
    // you're out (review 2026-11-14a: a "+150" ran into the loadout plate under "You died"). The kill feed keeps them.
    const out = Boolean(self && !self.alive);
    if (out && !this.#out) this.#score.clear();
    if (out !== this.#out) this.root.classList.toggle('out', out);
    this.#out = out;
    this.#score.update(dt);
    if (this.#climaxTime > 0) {
      this.#climaxTime = Math.max(0, this.#climaxTime - dt);
      if (this.#climaxTime === 0) this.#climax.classList.remove('on', 'light-on');
    }

    // Damage indicators point at the attacker relative to where you are looking now, scaled by incoming severity.
    for (const ind of this.#indicators) {
      ind.age += dt;
      const rel = ind.worldYaw - (self?.yaw ?? 0);
      const arc = damageArcStyle(ind.damage, ind.age);
      ind.el.style.transform = `rotate(${(-rel * 180) / Math.PI}deg) scale(${fixed(arc.scale)})`;
      ind.el.style.opacity = fixed(arc.opacity);
    }
    while (this.#indicators[0] && this.#indicators[0].age >= DAMAGE_ARC_LIFE_S) this.#indicators.shift()?.el.remove();
    this.#flash = Math.max(0, this.#flash - dt * 2.5);
    this.#concussion = Math.max(0, this.#concussion * Math.exp(-dt / 0.32));
    if (this.#concussion < 0.005) this.#concussion = 0;
    const hurt = self ? 1 - self.health / 100 : 0;
    // The HUD radial highlight complements the HDR bloom burn-in in pipeline.ts without flattening the scene into an opaque white card.
    const blind = state.blinded ?? 0;
    this.#style(this.#blind, 'opacity', fixed(blind * 0.72));
    this.#style(this.#concuss, 'opacity', fixed(this.#concussion * 0.65));
    this.#style(this.#vignette, 'opacity', fixed(Math.min(1, hurt * 0.9 + this.#flash * 0.35 + this.#concussion * 0.25)));

    const health = self ? Math.max(0, Math.round(self.health)) : 0;
    const bars = barsShown(self);
    this.#style(this.#health, 'display', bars ? '' : 'none');
    this.#text(this.#hp, String(health));
    // Downed, the number is the Downed pool, and the bar fills against that.
    this.#style(this.#hpBar, 'transform', `scaleX(${fixed(health / (self?.downed ? STATS.royale.downedHealth.value : 100))})`);
    this.#health.classList.toggle('low', health <= 35 || Boolean(self?.downed));
    this.#text(this.#healthLabel, self?.downed ? 'Downed' : 'Health');

    // Spectating, the bottom right is the watched player's, as a spectator sees the player's own HUD in CS2 or Apex (ticket 110).
    const gunner = bars ? self : (state.watched ?? null);
    this.#style(this.#ammo, 'display', gunner ? '' : 'none');
    if (gunner) {
      const gw = gunner.weapon;
      const row = heldRow(gunner);
      const size = row.handling.magazineSize.value;
      this.#set(this.#gun, `${escape(row.traits.name)}<small>${row.traits.sight === 'scope' ? 'scoped' : row.traits.fireMode}</small>`);
      this.#text(this.#mag, String(gw.ammo));
      this.#text(this.#res, gw.reserve === undefined ? '/ ∞' : `/ ${gw.reserve}`);
      this.#res.classList.toggle('low', gw.reserve === 0);
      this.#mag.classList.toggle('low', gw.ammo <= Math.max(1, Math.floor(size / 5)));
      this.#style(this.#bar, 'transform', `scaleX(${fixed(gw.ammo / size)})`);
      // A frag in the hand counts its fuse down; a tactical's isn't lit until it leaves the hand.
      const kind = gunner.grenade?.kind;
      const cooking = gunner.grenade?.phase === 'cook' && kind === undefined;
      const hasGrenadeSlot = gunner.loadout?.grenade !== null || gunner.grenades > 0 || cooking;
      this.#style(this.#nade, 'display', hasGrenadeSlot ? '' : 'none');
      if (hasGrenadeSlot) {
        this.#text(this.#nadeCount, cooking ? Math.max(0, STATS.grenade.fuse.value - (gunner.grenade?.time ?? 0)).toFixed(1) : String(gunner.grenades));
        const nade = `nade frag${cooking ? ' cook' : gunner.grenades === 0 ? ' none' : ''}`;
        if (this.#nade.className !== nade) this.#nade.className = nade;
      }
      const tactical = gunner === self ? (state.tactical ?? null) : (gunner.loadout.tactical ?? null);
      if (tactical !== this.#tacKind) {
        this.#tacKind = tactical;
        if (tactical) this.#set(this.#tac, `${icon(tactical)}<b>${gunner.tacticals}</b>`);
        this.#tac.setAttribute('aria-label', tactical === 'flash' ? 'Flash' : 'Smoke');
      }
      this.#style(this.#tac, 'display', tactical ? '' : 'none');
      if (tactical) {
        const count = this.#tac.querySelector('b') as HTMLElement;
        this.#text(count, String(gunner.tacticals));
        const tac = `nade tac${gunner.grenade?.phase === 'cook' && kind !== undefined ? ' cook' : gunner.tacticals === 0 ? ' none' : ''}`;
        if (this.#tac.className !== tac) this.#tac.className = tac;
      }
    }
    // The scope: the view through the glass once aimed (the viewmodel steps aside at the same point).
    this.#style(this.#scope, 'display', self?.alive && w && STATS.weapons[w.id].traits.sight === 'scope' && w.ads >= 0.9 ? 'block' : 'none');

    const stats: string[] = [];
    if (state.showFps) stats.push(`${Math.round(state.fps)} FPS`);
    if (state.showPing && state.ping !== null) stats.push(`${Math.round(state.ping)} ms`);
    this.#text(this.#stats, stats.join('  ·  '));
    const respawn = state.respawnIn === null ? '' : state.respawnIn > 0.05 ? `\nRespawning in ${Math.ceil(state.respawnIn)}` : '\nRespawning';
    // In Charge the dead wait for the next round, watching a teammate.
    const charge = state.charge ?? null;
    // Who they watch is on the spectator's panel.
    const waiting = charge ? '\nBack next round' : respawn;
    const banner = charge && (charge.state.phase === 'over' || charge.state.phase === 'freeze');
    // Out of a Battle Royale (or at its end), the placement and the spectator's bar say it instead.
    const royale = state.royale ?? null;
    const quiet = royale !== null || state.match?.status.mode === 'battle-royale';
    // Watching someone, the line leaves the middle of their view after a moment: the panel says when you're back (ticket 110).
    this.#outFor = self && !self.alive ? this.#outFor + dt : 0;
    const watching = state.spectator != null && this.#outFor > OUT_LINE_S;
    const killerCard = !state.message && !banner && !quiet && self && !self.alive ? (state.killerCard ?? null) : null;
    this.#killCard.classList.toggle('on', killerCard !== null);
    if (killerCard) {
      const waitText = charge ? 'Back next round' : state.respawnIn === null ? '' : state.respawnIn > 0.05 ? `Respawning in ${Math.ceil(state.respawnIn)}` : 'Respawning';
      this.#set(this.#killCard, killerCardHtml(killerCard, waitText));
    }
    const finalKill = state.finalKill ?? null;
    this.#finalKill.classList.toggle('on', finalKill !== null);
    if (finalKill) this.#set(this.#finalKill, finalKillHtml(finalKill));
    this.#text(this.#center, state.message ?? (self && !self.alive && !banner && !quiet && !watching && !killerCard && !finalKill ? `You died${waiting}` : ''));
    const prompt = state.message ? null : (state.prompt ?? null);
    if (prompt !== null) this.#text(this.#prompt, prompt);

    this.#style(this.#overlay, 'display', state.showOverlay ? '' : 'none');
    if (state.showOverlay) this.#text(this.#dist, state.targetDistance === null ? '–' : `${state.targetDistance.toFixed(1)} m`);

    this.#updateMatch(state);
    this.#updateZones(state);
    this.#updateCharge(state);
    this.#updateRevive(self, state.action ?? null);
    this.#royale.update(royale);
    this.#royale.victory(state.victory ?? null);
    this.#card.update(state.matchCard ?? null, this.onEquip ? { equipped: this.#equipped } : undefined);
    const recap = state.recap ?? null;
    this.#style(this.#recap, 'display', recap ? '' : 'none');
    if (recap) this.#set(this.#recap, recapHtml(recap));
    const pings = royale?.mapOpen ? [] : (state.pingMarks?.marks ?? []);
    const placed = placePings(pings, state.allies ?? [], this.#pingsLifted);
    this.#pingsLifted = new Set(placed.filter((m, i) => m !== pings[i]).map((m) => m.id));
    this.#pings.update(placed, state.pingMarks?.wheel ?? null);
    this.root.classList.toggle('royale', royale !== null);
    // The Outposts strip or Charge's round stands under the match bar; on a narrow screen the caption moves down past it.
    const playing = state.match?.status.phase === 'playing';
    this.root.classList.toggle('objective', playing && ((Boolean(state.self) && (state.zones?.length ?? 0) > 0) || Boolean(state.charge)));
    this.#updateCountdown(state);
    // The scoreboard is held open on Tab, and stays up for the vote after a match.
    const voting = state.match?.status.phase === 'vote';
    // A Battle Royale's card stands in the scoreboard's place at the end; Tab still opens the board.
    const board = (state.showScoreboard || (voting && !state.matchCard)) && state.scores.length > 0;
    this.#style(this.#board, 'display', board ? 'block' : 'none');
    this.#board.classList.toggle('end', voting);
    this.#board.classList.toggle('held', Boolean(state.showScoreboard));
    // The held board has the screen, and so does a Battle Royale's card: the feed steps back rather than show through or under it.
    this.root.classList.toggle('boarded', (board && !voting) || Boolean(state.matchCard));
    // The island map or the held board open, nothing else speaks over it.
    const toastHidden = Boolean(royale?.mapOpen || (board && !voting));
    this.#style(this.#toast, 'visibility', toastHidden ? 'hidden' : 'visible');
    if (board) this.#set(this.#board, boardHtml(state));

    const cardUp = roundCardUp(state);
    // The round card says what the round is and what wins: Range Control's words for it wait under the card.
    this.#style(this.#captions.root, 'visibility', toastHidden || cardUp || this.#toastTime > 0 ? 'hidden' : 'visible');
    if (this.#notice && noticeDue(state, this.#toastTime, toastHidden, this.#captions.speaking)) {
      this.toast(this.#notice.text, this.#notice.seconds);
      this.#notice = null;
    }
    this.#slotTaken = this.#toastTime > 0 || (this.#captions.speaking && !cardUp);
    const hint = slotHint(state.hint ?? null, this.#toastTime, this.#captions.speaking && !cardUp);
    if (this.#hint.hidden !== (hint === null)) this.#hint.hidden = hint === null;
    if (hint) this.#set(this.#hint, hintLineHtml(hint));
    // While the countdown's card is up, the prompt is its last line instead of a second plate under the crosshair.
    const promptHidden = prompt === null || cardUp;
    if (this.#prompt.hidden !== promptHidden) this.#prompt.hidden = promptHidden;
    if (this.#toastTime > 0) {
      this.#toastAge += dt;
      this.#toastTime -= dt;
      if (this.#toastTime <= 0) this.#toast.style.opacity = '0';
    }
  }

  /** Sets an element's text only when it changed: rewriting it every frame would lay the HUD out again every frame. */
  #text(el: HTMLElement, text: string): void {
    if (this.#texts.get(el) === text) return;
    this.#texts.set(el, text);
    el.textContent = text;
  }

  /** Sets one inline style only when it changed, for the same reason. */
  #style(el: HTMLElement, prop: string, value: string): void {
    let styles = this.#styles.get(el);
    if (!styles) this.#styles.set(el, (styles = new Map()));
    if (styles.get(prop) === value) return;
    styles.set(prop, value);
    el.style.setProperty(prop, value);
  }

  /** The Outposts strip under the match bar (each zone's holder and capture), and a marker over each zone in the world. */
  #updateZones(state: HudState): void {
    const zones = state.match?.status.phase === 'playing' && state.self ? (state.zones ?? []) : [];
    this.#style(this.#zones, 'display', zones.length > 0 ? 'flex' : 'none');
    this.#set(
      this.#zones,
      zones
        .map(
          (z) =>
            `<div class="zone ds-t${z.owner}${z.contested ? ' contested' : ''}${z.inside ? ' here' : ''}"><b>${escape(z.id)}</b><span class="mark">${TEAMS[z.owner]?.mark ?? '·'}</span>${z.capturing ? `<i class="ds-t${z.capturing}" style="width:${Math.round(z.progress * 100)}%"></i>` : ''}</div>`,
        )
        .join(''),
    );
    for (const [id, marker] of this.#markers) {
      if (!zones.some((z) => z.id === id)) {
        marker.remove();
        this.#markers.delete(id);
      }
    }
    for (const z of zones) {
      let marker = this.#markers.get(z.id);
      if (!marker) {
        marker = document.createElement('div');
        this.root.append(marker);
        this.#markers.set(z.id, marker);
      }
      const cls = `ds-marker ds-t${z.owner}${z.contested ? ' contested' : ''}`;
      if (marker.className !== cls) marker.className = cls;
      this.#style(marker, 'display', z.inside ? 'none' : '');
      this.#style(marker, 'transform', `translate(${Math.round(z.x)}px, ${Math.round(z.y)}px) translate(-50%, -100%)`);
      this.#set(marker, `<b>${escape(z.id)}</b><small>${Math.round(z.distance)} m</small>`);
    }
  }

  /** Under the crosshair: Downed, the Bleed-out running out and any Revive coming; Reviving, how far along it is. */
  #updateRevive(self: PlayerOutput | null, action: { readonly label: string; readonly share: number } | null): void {
    const downed = self?.alive ? self.downed : null;
    const reviving = self?.alive ? self.reviving : null;
    this.#style(this.#revive, 'display', downed || (reviving !== null && reviving !== undefined) || action ? '' : 'none');
    const bar = (share: number, cls = '') => `<div class="bar"><i class="${cls}" style="width:${Math.round(share * 100)}%"></i></div>`;
    if (downed) {
      const left = bar(downed.bleedOut / STATS.royale.bleedOut.value, 'bleed');
      const shield = protectedFor(downed) > 0 ? '<div class="shield">Protected</div>' : '';
      this.#set(this.#revive, `${shield}<div>Bleed-out ${Math.ceil(downed.bleedOut)}</div>${left}${downed.revive > 0 ? `<div>Being Revived</div>${bar(downed.revive)}` : ''}`);
    } else if (reviving !== null && reviving !== undefined) this.#set(this.#revive, `<div>Reviving</div>${bar(reviving)}`);
    else if (action) this.#set(this.#revive, `<div>${escape(action.label)}</div>${bar(Math.max(0, Math.min(1, action.share)))}`);
  }

  /**
   * Charge: the round and what to do under the match bar, the plant or
   * defuse under way, the round-start countdown and the round's result, and
   * markers over the sites and the charge.
   */
  #updateCharge(state: HudState): void {
    const c = state.match?.status.phase === 'playing' ? (state.charge ?? null) : null;
    // The freeze's card says the goal; the plate under the bar would say it again (review 2026-11-14a, 23-a).
    this.#style(this.#charge, 'display', c && !roundCardUp(state) ? '' : 'none');
    this.#style(this.#action, 'display', c?.state.action && c.acting ? '' : 'none');
    this.#style(this.#round, 'display', c && (c.state.phase === 'freeze' || c.state.phase === 'over') ? '' : 'none');
    const markers = c ? c.markers : [];
    for (const [key, marker] of this.#chargeMarkers) {
      if (!markers.some((m) => m.key === key)) {
        marker.remove();
        this.#chargeMarkers.delete(key);
      }
    }
    if (!c) return;
    for (const m of markers) {
      let marker = this.#chargeMarkers.get(m.key);
      if (!marker) {
        marker = document.createElement('div');
        this.root.append(marker);
        this.#chargeMarkers.set(m.key, marker);
      }
      const cls = `ds-marker ${m.kind === 'target' ? 'site target' : m.kind}`;
      if (marker.className !== cls) marker.className = cls;
      this.#style(marker, 'transform', `translate(${Math.round(m.x)}px, ${Math.round(m.y)}px) translate(-50%, -100%)`);
      this.#set(marker, `<b>${escape(m.label)}</b><small>${Math.round(m.distance)} m</small>`);
    }
    const s = c.state;
    const sites = c.attacking ? 'A or B' : 'A and B';
    const planted = s.planted ? `Charge planted at ${s.planted.site}` : null;
    let what: string;
    let alert = false;
    if (s.action && !c.acting && c.actor) what = `${c.actor} is ${s.action.kind === 'plant' ? 'planting' : 'defusing'}`;
    else if (planted) {
      what = `${planted} · ${c.attacking ? 'guard it' : 'defuse it'}`;
      alert = !c.attacking;
    } else if (c.attacking) what = c.carrying ? `You carry the charge · plant it at ${sites}` : c.carrier ? `Escort ${c.carrier}` : s.dropped ? 'The charge is down · pick it up' : 'Attack';
    else what = s.dropped ? `The charge is down · defend ${sites}` : `Defend ${sites}`;
    this.#set(
      this.#charge,
      `<div class="side">Round ${s.round} · ${c.attacking ? 'Attacking' : 'Defending'}</div><div class="what${alert ? ' alert' : ''}">${escape(what)}</div>`,
    );
    if (s.action && c.acting) {
      this.#set(this.#action, `${s.action.kind === 'plant' ? 'Planting' : 'Defusing'}<div class="bar"><i style="width:${Math.round(s.action.progress * 100)}%"></i></div>`);
    }
    if (s.phase === 'freeze') {
      this.#set(this.#round, `<div class="sub">Round ${s.round} · ${c.attacking ? 'Attack' : 'Defend'}</div><h2 class="count">${Math.max(1, Math.ceil(s.remaining))}</h2><div class="goal">${escape(freezeGoal(c.attacking, c.carrying))}</div>${cardPrompt(state)}`);
    } else if (s.phase === 'over' && s.outcome) {
      const won = TEAMS[s.outcome.winner];
      this.#set(this.#round, `<div class="sub">${ROUND_REASONS[s.outcome.reason]}</div><h2 class="ds-t${s.outcome.winner}">${won?.mark ?? ''} ${won?.name ?? 'Team'} wins the round</h2>`);
    }
  }

  /** The match's opening countdown, big in the middle as Charge's freeze is (Charge has no countdown of its own). */
  #updateCountdown(state: HudState): void {
    const view = state.match;
    // A Battle Royale opens with its Preparation instead, which the page shows.
    const left = view?.status.phase === 'playing' && view.status.mode !== 'battle-royale' ? (view.countdown ?? null) : null;
    if (left === null || left <= 0) {
      this.#round.classList.remove('counting');
      // Joined under way: no count to give, but what wins is still news.
      if (view?.joined && !state.charge && !state.royale) {
        this.#style(this.#round, 'display', '');
        this.#set(this.#round, `<h2 class="mode">${escape(MODE_NAMES[view.status.mode] ?? view.status.mode)}</h2><div class="goal">${escape(goalLine(view.status))}</div>`);
      } else if (!state.charge) this.#style(this.#round, 'display', 'none');
      return;
    }
    this.#round.classList.add('counting');
    this.#style(this.#round, 'display', '');
    this.#set(this.#round, `<div class="sub">${escape(MODE_NAMES[view!.status.mode] ?? view!.status.mode)}</div><h2 class="count">${Math.max(1, Math.ceil(left))}</h2><div class="goal">${escape(goalLine(view!.status))}</div>${cardPrompt(state)}`);
  }

  /** The match bar (team scores or the leader, the clock, the mode) and, after a match, the result, your line and the vote. */
  #updateMatch(state: HudState): void {
    const view = state.match;
    // A Battle Royale has its own bar: the compass, the count and the Ring.
    this.#style(this.#match, 'display', view && view.status.phase === 'playing' && !state.royale ? 'flex' : 'none');
    const counting = view?.status.phase === 'playing' && view.status.mode !== 'battle-royale' && ((view.countdown ?? 0) > 0 || state.charge?.state.phase === 'freeze');
    this.#match.classList.toggle('counting', counting);
    this.#style(this.#end, 'display', view && !state.victory && !state.matchCard && (view.status.phase === 'nuke' || view.status.phase === 'vote') ? 'block' : 'none');
    // The Charge portraits widen the bar into the kill feed's corner, so the feed steps down under it.
    this.root.classList.toggle('rostered', view?.status.phase === 'playing' && (state.charge?.roster.length ?? 0) > 0);
    if (!view) return;
    const s = view.status;
    const left = view.secondsLeft === null ? '' : clock(view.secondsLeft);
    if (s.phase === 'playing') {
      const bar = matchBar(s, state.scores, state.selfId, view.team);
      // A Charge round's clock is a round's: its last half minute in red, but not the countdown to it. Every other
      // match's clock runs out on the bomb and counts down to it, its last minute in the alert colour (ticket 24).
      const round = s.mode === 'charge';
      const low = round && state.charge?.state.phase !== 'freeze' && view.secondsLeft !== null && view.secondsLeft <= 30;
      const bomb = round ? null : view.secondsLeft;
      const face = bomb !== null ? matchClockHtml(bomb, s.timeLimit ?? null) : `<span class="clock${low ? ' low' : ''}">${left || '–'}</span>`;
      const mid = `<div class="mid ds-plate">${face}<span class="sub">${MODE_SHORT[s.mode] ?? s.mode.toUpperCase()}${bar.limit === null ? '' : ` · ${bar.limit}`}</span></div>`;
      if (bar.kind === 'tdm') {
        // Each side's way to the limit, under its score.
        const [a, b] = bar.teams.map(
          (t, i) =>
            `<div class="team ds-plate ${i === 0 ? 'l' : 'r'} ds-t${t.team}${t.mine ? ' mine' : ''}"><span class="score">${t.score}</span><span class="sub">${TEAMS[t.team]!.mark} ${TEAMS[t.team]!.name}${t.mine ? ' · you' : ''}</span>${bar.limit ? `<span class="prog"><i style="width:${Math.min(100, Math.round((t.score / bar.limit) * 100))}%"></i></span>` : ''}</div>`,
        );
        // Charge: each side's portraits outside its score, greyed and struck through once dead.
        const roster = state.charge?.roster;
        const side = (team: number | undefined, end: 'l' | 'r') => {
          const cards = roster?.find((r) => r.team === team)?.cards ?? [];
          return cards.length > 0 ? `<div class="roster ds-plate ${end}">${cards.map(rosterCard).join('')}</div>` : '';
        };
        this.#set(this.#match, `${side(bar.teams[0]?.team, 'l')}${a}${mid}${b}${side(bar.teams[1]?.team, 'r')}`);
      } else if (bar.kind === 'gungame') {
        const leader = bar.leader ? `<span class="name">${escape(bar.leader.name)}</span><span class="sub">${rivalLabel(bar.leader)} · gun ${bar.leader.level}/${bar.limit}</span>` : '<span class="name">–</span><span class="sub">Leader</span>';
        const y = bar.you;
        const next = y ? ` · ${y.toNext} to ${y.next ? escape(STATS.weapons[y.next].traits.name) : 'win'}` : '';
        const you = y ? `<span class="score">${y.level}/${bar.limit}</span><span class="sub">You · ${ordinal(y.place)}${next}</span>` : '<span class="score">–</span><span class="sub">You</span>';
        this.#set(this.#match, `<div class="team ds-plate">${leader}</div>${mid}<div class="team ds-plate">${you}</div>`);
      } else {
        const leader = bar.leader ? `<span class="name">${escape(bar.leader.name)}</span><span class="sub">${rivalLabel(bar.leader)} · ${bar.leader.kills}</span>` : '<span class="name">–</span><span class="sub">Leader</span>';
        const you = bar.you ? `<span class="score">${bar.you.kills}</span><span class="sub">You · ${ordinal(bar.you.place)}</span>` : '<span class="score">–</span><span class="sub">You</span>';
        this.#set(this.#match, `<div class="team ds-plate">${leader}</div>${mid}<div class="team ds-plate">${you}</div>`);
      }
      // The last minute's clock and fuse move many times a second: painted into the bar, not written with it.
      this.#clock.paint(this.#match, bomb);
      return;
    }
    const end = endSummary(s.result, s.mode, state.scores, state.selfId);
    const h = end.headline;
    // One line: your result where you had a side, else who won; how it ended only when that isn't the usual limit. The scoreboard under it names the mode.
    const reason = s.result ? END_REASONS[s.result.reason] : '';
    const result =
      h.kind === 'draw'
        ? 'Draw'
        : h.kind === 'team'
          ? view.team !== null
            ? h.won ? `<span class="ds-t${h.team}">Victory</span>` : 'Defeat'
            : `<span class="ds-t${h.team}">${TEAMS[h.team]?.mark ?? ''} ${TEAMS[h.team]?.name ?? 'Team'} wins</span>`
          : h.kind === 'player'
            ? h.you
              ? 'You win'
              : `${escape(h.name)} ${h.verb}`
            : reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : 'Match over';
    const headline = h.kind !== 'unknown' && s.result?.reason === 'forfeit' ? `${result} by forfeit` : result;
    const victory = (h.kind === 'team' && view.team !== null && h.won) || (h.kind === 'player' && h.you);
    this.#endHead.classList.toggle('is-lit', victory);
    this.#endHead.classList.toggle('light-on', victory);
    let head = `<h2>${headline}</h2>`;
    // The MVP: the highest Score of the match, with their kills and best Medal.
    const mvp = mvpOf(state.scores, state.selfId);
    if (mvp) {
      head += `<div class="mvp ds-plate"><span>MVP</span><b class="who">${mvp.you ? 'You' : playerName(mvp.name, mvp.bot)}</b><span><b>${figure(mvp.score)}</b> score</span><span><b>${mvp.kills}</b> ${mvp.kills === 1 ? 'kill' : 'kills'}</span>${mvp.medal ? `<span>Best Medal <b>${escape(medalName(mvp.medal))}</b></span>` : ''}</div>`;
    }
    let changed = this.#set(this.#endHead, head);
    // Your match: your numbers and, once the match is banked, what it paid.
    const place = s.mode === 'battle-royale' ? placement(state.scores, state.selfId) : null;
    const y = end.you;
    const cells: (readonly [string, string])[] = !y
      ? []
      : place
        ? // A Battle Royale's result is the place: it leads.
          [['Place', `${ordinal(place.place)}<small> / ${place.of} Squads</small>`], ['Score', figure(y.score)], ['Kills', String(y.kills)]]
        : [['Score', figure(y.score)], ['Kills', String(y.kills)], ['Deaths', String(y.deaths)], ['Assists', String(y.assists)], ['Place', `${ordinal(y.place)}<small> / ${y.of}</small>`]];
    changed = this.#patch(this.#endMine, cells.length > 0 ? `<span class="ds-label">Your match</span>${matchGainHtml(cells, state.gain ?? null, this.onEquip ? { equipped: this.#equipped } : undefined)}` : '') || changed;
    // A random next match comes in place of the lobby at every match's end, lit, until the host's press turns it off
    // (ticket 115, PLAN item 9b); everyone sees whether it is on. Play again stays, unlit while the random match is on.
    const random = s.lobby?.random === true;
    const host = s.lobby != null && s.lobby.host !== null && s.lobby.host === state.selfId;
    const again = view.playAgain ? `<button type="button" class="ds-btn${random ? '' : ' primary'}" data-again><i class="ds-kbd key">P</i><i class="ds-kbd pad">◀</i>Play again</button>` : '';
    const button = again + (host && s.mode !== 'battle-royale' ? `<button type="button" class="ds-btn${random ? ' primary' : ''}" data-random aria-pressed="${random}"><i class="ds-kbd key">N</i><i class="ds-kbd pad">▶</i>Random next match</button>` : '');
    changed = this.#set(this.#endRandom, button) || changed;
    let html = '';
    if (s.phase === 'nuke') {
      html += `<div class="next board">Scoreboard in ${left}</div>`;
      if (random && !host) html += `<div class="next">Random next match: on</div>`;
    } else if (s.lobby) {
      html += `<div class="next">${random ? `Random match in ${left}` : view.botMatch ? `Match setup in ${left}` : `Back to the lobby in ${left}`}</div>`;
    } else if (s.phase === 'vote') {
      const total = Math.max(1, s.votes.tdm + s.votes.ffa);
      html += `<div class="vote ds-plate"><header><span class="ds-label">Vote for the next mode</span><span class="clock">${left}</span></header><div class="ds-votes">`;
      for (const [i, mode] of (['tdm', 'ffa'] as const).entries()) {
        html += `<button data-mode="${mode}" class="${view.myVote === mode ? 'mine' : ''}"><span class="key"><span class="kb">[${i + 1}] · D-pad ${i === 0 ? '◀' : '▶'}</span><span class="tp">Tap to vote</span></span><span class="mode">${MODE_NAMES[mode]}</span><span class="n">${s.votes[mode]}</span><span class="tally"><i style="width:${(s.votes[mode] / total) * 100}%"></i></span></button>`;
      }
      html += `</div><div class="next">Next match: ${MODE_NAMES[s.next]}${s.votes.tdm + s.votes.ffa === 0 ? ' (no votes: the mode stays)' : ''}</div></div>`;
    }
    changed = this.#set(this.#endNext, html) || changed;
    // How far down the end panel comes, for the board that stands under it: measured when the panel changed (its
    // countdown, once a second), when the viewport resized, and until it has a size at all.
    const size = `${this.root.clientWidth}x${this.root.clientHeight}`;
    if (!changed && this.#endFoot > 0 && size === this.#endSize) return;
    this.#endSize = size;
    const foot = Math.round(this.#end.getBoundingClientRect().bottom);
    if (foot > 0 && foot !== this.#endFoot) this.root.style.setProperty('--ds-end-foot', `${(this.#endFoot = foot)}px`);
  }

  /**
   * Replaces an element's markup only when it changed: rebuilt every frame,
   * the vote buttons would be swapped out between a mouse press and its release.
   */
  #set(el: HTMLElement, html: string): boolean {
    if (this.#html.get(el) === html) return false;
    this.#html.set(el, html);
    el.innerHTML = html;
    return true;
  }

  /**
   * Patches an element's DOM in place only when its markup changed: clicking Equip
   * swaps the button for "Equipped" without recreating the Rank/Mastery bars or
   * restarting their fill animations.
   */
  #patch(el: HTMLElement, html: string): boolean {
    if (this.#html.get(el) === html) return false;
    this.#html.set(el, html);
    patchHtml(el, html);
    return true;
  }

  /** The crosshair as the player set it (shape, size, gap, thickness, colour, dot, and whether it opens with the spread). */
  set crosshair(options: CrosshairOptions) {
    this.#cross.options = options;
  }

  /** The HUD-scale setting, 0.8 to 1.3: the readouts at the corners and edges, each from its own corner (see hud/scale.ts). */
  set scale(scale: number) {
    this.root.style.setProperty('--ds-hud-scale', String(Math.min(HUD_SCALE_LIMITS[1], Math.max(HUD_SCALE_LIMITS[0], scale))));
  }

  /**
   * A caption for a line the announcer says, taking `speech` seconds to say; null clears it. It speaks in the toast's
   * slot, and as the newest speaker it cuts a toast still up there.
   */
  caption(line: string | null, speech = 0): void {
    this.#captions.show(line, speech);
    // A toast up long enough to be read gives way; a fresh one (often the same moment's facts) keeps the slot, and the
    // caption shows after it if it is still being said.
    if (line !== null && this.#toastTime > 0 && this.#toastAge >= TOAST_READ) {
      this.#toastTime = 0;
      this.#toast.style.opacity = '0';
    }
  }

  /** Whether a toast or Range Control's caption has the slot the first-match hint stands in. */
  get slotTaken(): boolean {
    return this.#slotTaken;
  }

  dispose(): void {
    this.root.remove();
    this.#kits.dispose();
  }
}
const SKINS = ['#e3b994', '#c99a74', '#b07c58', '#8a5a3c', '#5e3c28'];
const HAIR = ['#231c17', '#4a3222', '#8c6a3c', '#2e2e33'];
const portraits = new Map<string, string>();

/** A small hash of a name, so the same player always gets the same face. */
function nameHash(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A player's profile picture: a soldier's head and shoulders in their team's
 * kit, with the skin, hair, beard and headgear (helmet, cap, beanie or
 * headset) picked from their name.
 */
function portrait(name: string, team: number): string {
  // The kit is the team's colours as they are drawn now (the colour-vision setting swaps them).
  const key = `${colourVision()}:${team}:${name}`;
  const cached = portraits.get(key);
  if (cached) return cached;
  const h = nameHash(name);
  const colours = teamColours(team) ?? teamColours(1)!;
  const look = { ...colours, accent: colours.colour };
  const skin = SKINS[h % SKINS.length]!;
  const hair = HAIR[(h >>> 4) % HAIR.length]!;
  const gear = (h >>> 8) % 4;
  const beard = (h >>> 12) % 3 === 0;
  const goggles = (h >>> 14) % 2 === 0;
  const dark = '#1d1f24';
  const headgear = [
    `<path d="M12.2 17Q11.4 6.8 20 6.8Q28.6 6.8 27.8 17L26.7 14.3Q20 12.4 13.3 14.3Z" fill="${look.helmet}"/><path d="M12.2 17L13.3 14.3Q20 12.4 26.7 14.3L27.8 17" fill="none" stroke="#0006" stroke-width=".7"/>${goggles ? `<rect x="14" y="9.6" width="12" height="3" rx="1.4" fill="${look.accent}" opacity=".85"/>` : ''}`,
    `<path d="M13.4 17Q12.8 12 14 11L26 11Q27.2 12 26.6 17Z" fill="${hair}"/><path d="M13.2 14Q13 7.8 20 7.8Q27 7.8 26.8 14Z" fill="${look.helmet}"/><path d="M12.4 14.3Q20 12.2 27.6 14.3L27.1 15.5Q20 13.7 12.9 15.5Z" fill="${look.vest}"/>`,
    `<path d="M13 14.6Q12.6 6.6 20 6.6Q27.4 6.6 27 14.6Z" fill="${look.vest}"/><rect x="12.6" y="12.2" width="14.8" height="3" rx="1.2" fill="${look.uniform}"/>`,
    `<path d="M13.3 15Q12.6 8.6 20 8.6Q27.4 8.6 26.7 15Q25 11.6 20 11.4Q15 11.6 13.3 15Z" fill="${hair}"/><path d="M12.6 17Q12 6.4 20 6.4Q28 6.4 27.4 17" fill="none" stroke="${dark}" stroke-width="1.3"/><rect x="11" y="15" width="3.2" height="5.4" rx="1.2" fill="${dark}"/><rect x="25.8" y="15" width="3.2" height="5.4" rx="1.2" fill="${dark}"/><path d="M12.6 20Q13.4 23.6 17 23.2" fill="none" stroke="${dark}" stroke-width=".8"/>`,
  ][gear];
  const svg =
    `<svg viewBox="0 0 40 40" aria-hidden="true">` +
    `<path d="M3 40C4 31 10 27.5 20 27.5S36 31 37 40Z" fill="${look.uniform}"/>` +
    `<path d="M10.5 40L11.5 30.5Q20 33.5 28.5 30.5L29.5 40Z" fill="${look.vest}"/>` +
    `<path d="M4.5 34Q6 29 11 28.2L11.6 31Q7 32 5.5 35Z" fill="${look.accent}"/><path d="M35.5 34Q34 29 29 28.2L28.4 31Q33 32 34.5 35Z" fill="${look.accent}"/>` +
    `<rect x="16.5" y="21" width="7" height="8" rx="2" fill="${skin}"/><rect x="16.5" y="24" width="7" height="5" fill="#000" opacity=".18"/>` +
    `<circle cx="13.4" cy="18" r="1.5" fill="${skin}"/><circle cx="26.6" cy="18" r="1.5" fill="${skin}"/>` +
    `<ellipse cx="20" cy="17" rx="6.6" ry="7.8" fill="${skin}"/>` +
    `<rect x="16.2" y="16.6" width="2.2" height="1.3" rx=".6" fill="#1a1512"/><rect x="21.6" y="16.6" width="2.2" height="1.3" rx=".6" fill="#1a1512"/>` +
    (beard ? `<path d="M13.6 18.5Q14 25.6 20 25.6Q26 25.6 26.4 18.5Q25 23.2 20 23.2Q15 23.2 13.6 18.5Z" fill="${hair}"/>` : `<path d="M18.3 21.8H21.7" stroke="#0005" stroke-width=".8"/>`) +
    headgear +
    `</svg>`;
  portraits.set(key, svg);
  return svg;
}

/** The free-for-all bar's other box says who it holds: the Leader, someone level with you at the top, or the place of the one chasing you. */
function rivalLabel(r: Rival<unknown>): string {
  return r.stands === 'leads' ? 'Leader' : r.stands === 'tied' ? 'Tied' : ordinal(r.place);
}

/** One portrait on the Charge bar: dead struck through, your own outlined, with your side's health and carrier. */
function rosterCard(c: RosterCard): string {
  const hp = c.health === null ? '' : `<span class="hp${c.health <= 35 ? ' low' : ''}"><span style="width:${c.health}%"></span></span>`;
  return `<div class="ds-pc ds-t${c.team}${c.alive ? '' : ' dead'}${c.you ? ' you' : ''}">${portrait(c.name, c.team)}${c.carrier ? '<b class="carry">◆</b>' : ''}${hp}</div>`;
}

/** A player's name as HTML, with a BOT tag on bots, in their team's colour when given one. */
function playerName(name: string, bot: boolean, team?: number): string {
  const html = `${escape(name)}${bot ? '<span class="ds-bot">bot</span>' : ''}`;
  return team === undefined || !TEAMS[team] ? html : `<span class="ds-t${team}">${html}</span>`;
}

/** A column's head: the word, and the initial a narrow board shows in its place. */
const colHead = (word: string) => `<th><span class="w">${word}</span><span class="n" title="${word}">${word[0]}</span></th>`;

/**
 * The held scoreboard: both teams side by side, or the free-for-all ranking; each row its Score, kills, deaths,
 * assists and ping. The column the board ranks by comes first and in bold: Score in a team mode, Kills in a
 * free-for-all, the Gun in gun game, so the order reads down the bold column (review 2026-11-14c: a free-for-all
 * ranked by kills under a bold Score column put Rook's 1,225 sixth under Briar's 1,000).
 */
export function boardHtml(state: HudState): string {
  const mode: ModeId = state.match?.status.mode ?? 'ffa';
  const board = scoreboard(state.scores, mode, state.pings, state.match?.status.teamScores ?? null);
  const levels = board.kind === 'ffa' && board.levels;
  // The races `ranked` orders by kills or the ladder; Battle Royale's rows (an 'ffa' board too) go by Score.
  const race = mode === 'ffa' || levels;
  // Against bots nobody has a ping: a column of dashes says nothing, so it goes.
  const pinged = (board.kind === 'ffa' ? board.rows : board.teams.flatMap((t) => t.rows)).some((r) => r.ping !== null);
  const lead = (on: boolean) => (on ? ' class="lead"' : '');
  const heads = race ? `${levels ? '<th>Gun</th>' : ''}${colHead('Kills')}<th>Score</th>` : `<th>Score</th>${colHead('Kills')}`;
  const cells = (r: BoardRow) =>
    race
      ? `${levels ? `<td class="lead">${r.level}</td>` : ''}<td${lead(!levels)}>${r.kills}</td><td>${figure(r.score)}</td>`
      : `<td class="lead">${figure(r.score)}</td><td>${r.kills}</td>`;
  const table = (rows: readonly BoardRow[]) =>
    `<table><tr><th>#</th><th>Player</th>${heads}${colHead('Deaths')}${colHead('Assists')}${pinged ? '<th>Ping</th>' : ''}</tr>${rows
      .map(
        (r) =>
          `<tr class="${r.id === state.selfId ? 'you' : ''}"><td class="place">${r.place}</td><td>${playerName(r.name, r.bot)}</td>${cells(r)}<td>${r.deaths}</td><td>${r.assists}</td>${pinged ? `<td class="ping">${r.ping === null ? '–' : r.ping}</td>` : ''}</tr>`,
      )
      .join('')}</table>`;
  // DESIGN.md (Scoreboard): header names the mode and, beside it, the match's goal in one line.
  const goal = state.match?.status ? goalLine(state.match.status) : '';
  const header = `<header><div class="head"><b>${escape(MODE_NAMES[mode] ?? mode)}</b>${goal ? `<span class="goal">${escape(goal)}</span>` : ''}</div><span class="ds-label">${state.scores.length} players</span></header>`;
  if (board.kind === 'ffa') return `${header}<div class="cols one"><div>${table(board.rows)}</div></div>`;
  return `${header}<div class="cols">${board.teams
    .map((t) => `<div><h3 class="ds-t${t.team}"><span>${TEAMS[t.team]!.mark} ${TEAMS[t.team]!.name}</span><span class="total">${t.score}</span></h3>${table(t.rows)}</div>`)
    .join('')}</div>`;
}
