import * as THREE from 'three';

export type GamePhase = 'start' | 'launching' | 'playing' | 'paused' | 'gameover';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type PilotGrade = 'S' | 'A' | 'B' | 'C';

export type SuitTier = 1 | 2 | 3;

export const SUIT_TIER_NAMES: Record<SuitTier, string> = {
  1: 'MK-VII',
  2: 'MK-IX',
  3: 'MK-XII',
};

export const SUIT_ULT_NAMES: Record<SuitTier, string> = {
  1: 'TWIN SWEEP',
  2: 'EMP NOVA',
  3: 'UNIBEAM',
};

export interface GameSettings {
  masterVolume: number;
  sfxVolume: number;
  mouseSensitivity: number;
  invertY: boolean;
  graphicsQuality: GraphicsQuality;
}

export interface LeaderboardEntry {
  score: number;
  wave: number;
  grade: PilotGrade;
  accuracy: number;
}

export interface MissileLockScreen {
  active: boolean;
  x: number;
  y: number;
}

export interface ThreatDirections {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface HudState {
  phase: GamePhase;
  suitTier: SuitTier;
  suitTierLabel: string;
  ultName: string;
  speedKmh: number;
  altitudeM: number;
  armor: number;
  reactor: number;
  ultCharge: number; // 0..100
  ultActive: boolean;
  unibeamActive: boolean;
  score: number;
  bestScore: number;
  combo: number;
  comboTimer: number;
  wave: number;
  kills: number;
  maxCombo: number;
  afterburnerActive: boolean;
  overheated: boolean;
  missileScanning: boolean;
  missileLocks: MissileLockScreen[];
  bossActive: boolean;
  bossTurbinesAlive: number;
  bossHpRatio: number; // 0..1
  reticleX: number;
  reticleY: number;
  reticleHover: boolean;
  lockedTarget: boolean;
  lockX: number;
  lockY: number;
  hitMarker: number;
  damageFlash: number;
  bannerText: string;
  bannerAlpha: number;
  muted: boolean;
  rollReady: boolean;
  rollCooldownRatio: number;
  threatLeft: number;
  threatRight: number;
  threatTop: number;
  threatBottom: number;
  lowHullWarning: boolean;
  accuracyPct: number;
  lowPasses: number;
  pilotGrade: PilotGrade;
  leaderboard: LeaderboardEntry[];
}

export interface BridgeObstacle {
  z: number;
  deckY: number;
  halfDepth: number;
  halfWidth: number;
  pylonX: number;
  pylonHalfW: number;
  pylonTopY: number;
  underpassEligible: boolean;
  passed: boolean;
}

export interface DemoFrameHooks {
  /** Runs the timeline before simulation; returns the simulation dt for this frame. */
  beginFrame(realDt: number): number;
  /** Runs after simulation and before render (camera override). */
  afterUpdate(): void;
  /** Runs right after the frame is rendered (compositing / encoding). */
  afterRender(): void;
}

export interface DemoInput {
  moveX: number;
  moveY: number;
  boost: boolean;
  fire: boolean;
  salvo: boolean;
  aim: THREE.Vector3 | null;
  targetX?: number;
  targetY?: number;
  hoverPose?: number;
  pitchOffset?: number;
  speedOverride?: number;
}

export const WORLD_SPAN = 1400;
export const WORLD_RECYCLE_Z = 170;
export const CANYON_HALF_WIDTH = 42;
export const MIN_ALT_Y = 4.5;
export const MAX_ALT_Y = 46;
export const TUNNEL_CENTER_Y = 28;
export const SUN_DIRECTION = new THREE.Vector3(0.08, 0.145, -0.986).normalize();
