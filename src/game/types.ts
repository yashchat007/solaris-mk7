import * as THREE from 'three';

export type GamePhase = 'start' | 'launching' | 'playing' | 'gameover';

export interface MissileLockScreen {
  active: boolean;
  x: number;
  y: number;
}

export interface HudState {
  phase: GamePhase;
  speedKmh: number;
  altitudeM: number;
  armor: number;
  reactor: number;
  ultCharge: number; // 0..100
  ultActive: boolean;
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
  lockedTarget: boolean;
  lockX: number;
  lockY: number;
  hitMarker: number;
  damageFlash: number;
  bannerText: string;
  bannerAlpha: number;
}

export interface BridgeObstacle {
  z: number;
  deckY: number;
  halfDepth: number;
  halfWidth: number;
  passed: boolean;
}

export const WORLD_SPAN = 1400;
export const WORLD_RECYCLE_Z = 170;
export const CANYON_HALF_WIDTH = 42;
export const MIN_ALT_Y = 4.5;
export const MAX_ALT_Y = 86;
export const TUNNEL_CENTER_Y = 28;
export const SUN_DIRECTION = new THREE.Vector3(0.08, 0.145, -0.986).normalize();
