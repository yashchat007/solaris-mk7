import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { AudioEngine } from './AudioEngine';
import { CombatSystem, LockTargetRef } from './CombatSystem';
import { Environment, generateEnvironmentMap } from './Environment';
import { ExoSuit } from './ExoSuit';
import { HudController } from './HudController';
import { LaunchTunnel } from './LaunchTunnel';
import {
  BridgeObstacle,
  CANYON_HALF_WIDTH,
  GamePhase,
  GameSettings,
  GraphicsQuality,
  HudState,
  LeaderboardEntry,
  MAX_ALT_Y,
  MIN_ALT_Y,
  PilotGrade,
  SUIT_TIER_NAMES,
  SUIT_ULT_NAMES,
  SuitTier,
  ThreatDirections,
  TUNNEL_CENTER_Y,
  DemoFrameHooks,
  DemoInput,
} from './types';

const LAUNCH_DURATION = 2.0;
const MISSILE_REACTOR_COST = 8;
const DAMAGE_IFRAMES = 0.45;
const BARREL_ROLL_DURATION = 0.38;
const BARREL_ROLL_IFRAMES = 0.35;
const BARREL_ROLL_COOLDOWN_BASE = 1.6;
const BARREL_ROLL_COOLDOWN_MK9 = 1.15;
const DOUBLE_TAP_WINDOW_MS = 260;
const GAMEOVER_INPUT_GRACE = 0.55;
const BAY_ENV_INTENSITY = 0.16;
const SUNSET_ENV_INTENSITY = 1.15;
const BASE_EXPOSURE = 1.05;
const BEST_SCORE_KEY = 'solaris_mk7_best';
const SETTINGS_KEY = 'solaris_mk7_settings';
const LEADERBOARD_KEY = 'solaris_mk7_leaderboard';

const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.45,
  sfxVolume: 0.85,
  mouseSensitivity: 1.0,
  invertY: false,
  graphicsQuality: 'high',
};

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    const q = parsed.graphicsQuality;
    const graphicsQuality: GraphicsQuality = q === 'low' || q === 'medium' || q === 'high' ? q : 'high';
    return {
      masterVolume: typeof parsed.masterVolume === 'number' ? THREE.MathUtils.clamp(parsed.masterVolume, 0, 1) : DEFAULT_SETTINGS.masterVolume,
      sfxVolume: typeof parsed.sfxVolume === 'number' ? THREE.MathUtils.clamp(parsed.sfxVolume, 0, 1) : DEFAULT_SETTINGS.sfxVolume,
      mouseSensitivity: typeof parsed.mouseSensitivity === 'number' ? THREE.MathUtils.clamp(parsed.mouseSensitivity, 0.4, 2.0) : DEFAULT_SETTINGS.mouseSensitivity,
      invertY: Boolean(parsed.invertY),
      graphicsQuality,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function loadLeaderboard(): LeaderboardEntry[] {
  try {
    const raw = localStorage.getItem(LEADERBOARD_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LeaderboardEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 5);
  } catch {
    return [];
  }
}

function saveLeaderboard(entries: LeaderboardEntry[]): void {
  try {
    localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(entries.slice(0, 5)));
  } catch {
    // ignore storage errors
  }
}

function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly audio: AudioEngine;
  private readonly hud: HudController;
  private settings: GameSettings;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private renderTarget: THREE.WebGLRenderTarget | null = null;
  private useComposer = false;

  private env!: Environment;
  private tunnel!: LaunchTunnel;
  private suit!: ExoSuit;
  private combat!: CombatSystem;

  private phase: GamePhase = 'start';
  private launchTime = 0;

  private readonly playerPos = new THREE.Vector3(0, TUNNEL_CENTER_Y - 1.3, 2);
  private vx = 0;
  private vy = 0;
  private forwardSpeed = 0;
  private armor = 100;
  private reactor = 100;
  private overheated = false;
  private afterburnerActive = false;
  private prevAfterburner = false;
  private sonicBoomCooldown = 0;
  private damageInvulnTimer = 0;

  private missileScanning = false;
  private missileScanTimer = 0;
  private readonly missileLocks: LockTargetRef[] = [];
  private readonly pendingMissiles: { target: LockTargetRef; side: 'left' | 'right'; tier: number }[] = [];
  private pendingMissileTimer = 0;

  private prevVy = 0;
  private boostKickZ = 0;
  private smoothCamRoll = 0;

  // Barrel roll & low-hull state
  private barrelRollTimer = 0;
  private barrelRollCooldown = 0;
  private barrelRollDir = 1;
  private lastTapLeftMs = 0;
  private lastTapRightMs = 0;
  private lowHullBeepTimer = 0;

  // Production lifecycle, pause GPU idle, and post-run telemetry
  private pauseRenderDirty = false;
  private contextLost = false;
  private gameOverInputGrace = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private lowPasses = 0;
  private pilotGrade: PilotGrade = 'C';
  private leaderboard: LeaderboardEntry[] = [];
  private readonly threatsScratch: ThreatDirections = { left: 0, right: 0, top: 0, bottom: 0 };

  private ultCharge = 0;
  private ultActive = false;
  private ultTime = 0;
  private ultDuration = 1.5;
  private ultTier: SuitTier = 1;
  private empNovaDetonated = false;

  // In-run suit evolution state (never persisted to localStorage)
  private suitTier: SuitTier = 1;
  private bossKills = 0;

  private score = 0;
  private bestScore = 0;
  private combo = 1;
  private comboTimer = 0;
  private maxCombo = 1;
  private kills = 0;
  private wave = 1;
  private fireCooldown = 0;
  private nextPalm: 'left' | 'right' = 'left';

  private currentFov = 58;
  private shakeTrauma = 0;
  private damageFlash = 0;
  private hitMarker = 0;
  private bannerText = '';
  private bannerTimer = 0;
  private elapsed = 0;
  private sprayTimer = 0;

  private readonly keys = new Set<string>();
  private rawMouseX = 0;
  private rawMouseY = 0;
  private mouseNdcX = 0;
  private mouseNdcY = 0;
  private mouseDown = false;
  private rightMouseDown = false;
  private width = window.innerWidth;
  private height = window.innerHeight;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerVec = new THREE.Vector2();
  private readonly aimPoint = new THREE.Vector3();
  private readonly palmOrigin = new THREE.Vector3();
  private readonly podOrigin = new THREE.Vector3();
  private readonly missileLaunchVel = new THREE.Vector3();
  private readonly beamOriginL = new THREE.Vector3();
  private readonly beamDirL = new THREE.Vector3();
  private readonly beamOriginR = new THREE.Vector3();
  private readonly beamDirR = new THREE.Vector3();
  private readonly camTargetPos = new THREE.Vector3();
  private readonly camLookAt = new THREE.Vector3();
  private hudState!: HudState;

  private rafId = 0;
  private lastTimestamp = 0;
  private fatalFailed = false;

  // Scripted demo mode (only active with ?demo=1)
  private readonly demoSize: { width: number; height: number } | null;
  private demoHooks: DemoFrameHooks | null = null;
  private demoAim: THREE.Vector3 | null = null;
  private demoMoveX = 0;
  private demoMoveY = 0;
  private demoTargetX: number | null = null;
  private demoTargetY: number | null = null;
  private demoHoverPose = 0;
  private demoPitchOffset = 0;
  private demoSpeedOverride: number | null = null;

  constructor(canvas: HTMLCanvasElement, options: { demo?: { width: number; height: number } } = {}) {
    this.canvas = canvas;
    this.demoSize = options.demo ?? null;
    this.width = this.demoSize ? this.demoSize.width : window.innerWidth;
    this.height = this.demoSize ? this.demoSize.height : window.innerHeight;
    this.settings = loadSettings();
    if (this.demoSize) {
      this.settings = { ...this.settings, graphicsQuality: 'high' };
    }
    this.leaderboard = loadLeaderboard();

    try {
      const saved = localStorage.getItem(BEST_SCORE_KEY);
      if (saved) this.bestScore = parseInt(saved, 10) || 0;
    } catch {
      this.bestScore = 0;
    }

    this.audio = new AudioEngine();
    this.audio.setMasterVolume(this.settings.masterVolume);
    this.audio.setSfxVolume(this.settings.sfxVolume);

    this.hud = new HudController({
      onPlay: () => this.startLaunchSequence(),
      onRestart: () => this.restartInstant(),
      onResume: () => this.resumeGame(),
      onToggleMute: () => this.audio.toggleMute(),
      onSettingsChange: (next) => this.applySettings(next),
    });
    this.hud.syncSettings(this.settings);

    const renderer = this.createRendererWithFallback(canvas);
    if (!renderer) {
      this.fatalFailed = true;
      this.hud.showFatalError(
        'WebGL could not be initialized on this browser or device. Enable hardware acceleration or switch to a WebGL-capable browser, then reload the page.'
      );
      return;
    }
    this.renderer = renderer;

    const dpr = this.getTargetDpr();
    renderer.setPixelRatio(dpr);
    renderer.setSize(this.width, this.height, !this.demoSize);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = BASE_EXPOSURE;
    renderer.shadowMap.enabled = this.settings.graphicsQuality !== 'low';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, this.width / this.height, 0.5, 2200);
    this.camera.position.set(0, TUNNEL_CENTER_Y + 0.6, 12.2);
    this.camera.lookAt(0, TUNNEL_CENTER_Y - 0.5, -120);

    try {
      const envMap = generateEnvironmentMap(renderer);
      this.scene.environment = envMap;
      // Start muted inside the dark cyan launch bay, ramping up on exit into the sunset.
      this.scene.environmentIntensity = BAY_ENV_INTENSITY;
    } catch {
      this.scene.environmentIntensity = BAY_ENV_INTENSITY;
    }

    if (this.settings.graphicsQuality !== 'low') {
      this.initComposerWithFallback(renderer, dpr);
      if (this.demoSize && this.bloomPass) {
        this.bloomPass.threshold = 0.96;
        this.bloomPass.strength = 0.24;
        this.bloomPass.radius = 0.24;
      }
    }

    this.env = new Environment(this.scene);
    this.env.sunLight.castShadow = this.settings.graphicsQuality !== 'low';
    this.tunnel = new LaunchTunnel(this.scene);
    this.suit = new ExoSuit(this.scene);
    if (this.demoSize) {
      this.suit.setDemoBloomSafe(true);
    }
    this.suit.root.position.copy(this.playerPos);

    this.combat = new CombatSystem(this.scene, {
      onScore: (points, isKill) => {
        if (isKill) {
          this.kills++;
          this.combo = Math.min(12, this.combo + 1);
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          this.comboTimer = 4.5;
          this.score += points * this.combo;
          this.combat.checkBossTrigger(this.kills);
        } else {
          this.score += points;
          this.comboTimer = Math.max(this.comboTimer, 2.2);
        }
        if (this.score > this.bestScore) {
          this.bestScore = this.score;
        }
        this.checkSuitEvolution();
      },
      onUltCharge: (amount) => {
        if (!this.ultActive) {
          const prev = this.ultCharge;
          this.ultCharge = Math.min(100, this.ultCharge + amount);
          if (prev < 100 && this.ultCharge >= 100) {
            this.showBanner(`${SUIT_ULT_NAMES[this.suitTier]} READY — PRESS Q`, 1.8);
          }
        }
      },
      onPlayerHit: (damage) => this.applyDamage(damage),
      onPickup: (armorRestore, reactorRestore) => {
        this.armor = Math.min(100, this.armor + armorRestore);
        this.reactor = Math.min(100, this.reactor + reactorRestore);
        this.audio.playPickup();
        this.showBanner(`NANITE REPAIR +${armorRestore}`, 1.4);
      },
      onWaveChange: (wave) => {
        this.wave = wave;
        this.showBanner(`WAVE ${String(wave).padStart(2, '0')}`, 2.1);
      },
      onBanner: (text, duration) => this.showBanner(text, duration),
      onBossAlertAudio: () => this.audio.playBossAlert(),
      onBossBeamAudio: () => this.audio.playBossBeam(),
      onBossKill: () => {
        this.bossKills++;
        this.checkSuitEvolution();
      },
      onShake: (amount) => {
        this.shakeTrauma = Math.min(1, this.shakeTrauma + amount);
      },
      onHitMarker: (countedShot = false) => {
        if (countedShot) this.shotsHit++;
        this.hitMarker = 1.0;
        this.audio.playHit();
      },
      onExplosionAudio: (distanceScale) => this.audio.playExplosion(distanceScale),
      onEnemyLaserAudio: () => this.audio.playEnemyLaser(),
    });

    this.hudState = {
      phase: 'start',
      suitTier: 1,
      suitTierLabel: SUIT_TIER_NAMES[1],
      ultName: SUIT_ULT_NAMES[1],
      speedKmh: 0,
      altitudeM: TUNNEL_CENTER_Y,
      armor: 100,
      reactor: 100,
      ultCharge: 0,
      ultActive: false,
      unibeamActive: false,
      score: 0,
      bestScore: this.bestScore,
      combo: 1,
      comboTimer: 0,
      wave: 1,
      kills: 0,
      maxCombo: 1,
      afterburnerActive: false,
      overheated: false,
      missileScanning: false,
      missileLocks: [
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
        { active: false, x: 0, y: 0 },
      ],
      bossActive: false,
      bossTurbinesAlive: 0,
      bossHpRatio: 0,
      reticleX: this.width * 0.5,
      reticleY: this.height * 0.5,
      reticleHover: false,
      lockedTarget: false,
      lockX: 0,
      lockY: 0,
      hitMarker: 0,
      damageFlash: 0,
      bannerText: '',
      bannerAlpha: 0,
      muted: this.audio.isMuted(),
      rollReady: true,
      rollCooldownRatio: 0,
      threatLeft: 0,
      threatRight: 0,
      threatTop: 0,
      threatBottom: 0,
      lowHullWarning: false,
      accuracyPct: 0,
      lowPasses: 0,
      pilotGrade: 'C',
      leaderboard: this.leaderboard,
    };

    this.bindEvents();
    this.hud.update(this.hudState);

    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private createRendererWithFallback(canvas: HTMLCanvasElement): THREE.WebGLRenderer | null {
    const attempts: THREE.WebGLRendererParameters[] = [
      { canvas, antialias: true, powerPreference: 'high-performance' },
      { canvas, antialias: true, powerPreference: 'default' },
      { canvas, antialias: false },
    ];
    for (let i = 0; i < attempts.length; i++) {
      try {
        return new THREE.WebGLRenderer(attempts[i]);
      } catch {
        // try next fallback configuration
      }
    }
    return null;
  }

  private initComposerWithFallback(renderer: THREE.WebGLRenderer, dpr: number): void {
    const rtWidth = Math.max(1, Math.floor(this.width * dpr));
    const rtHeight = Math.max(1, Math.floor(this.height * dpr));
    const configs: THREE.RenderTargetOptions[] = [
      { type: THREE.HalfFloatType, samples: 4 },
      { type: THREE.HalfFloatType, samples: 0 },
      { type: THREE.UnsignedByteType, samples: 0 },
    ];

    for (let i = 0; i < configs.length; i++) {
      let rt: THREE.WebGLRenderTarget | null = null;
      try {
        rt = new THREE.WebGLRenderTarget(rtWidth, rtHeight, configs[i]);
        const composer = new EffectComposer(renderer, rt);
        composer.setPixelRatio(dpr);
        composer.setSize(this.width, this.height);
        composer.addPass(new RenderPass(this.scene, this.camera));

        const bloomPass = new UnrealBloomPass(
          new THREE.Vector2(this.width, this.height),
          0.42,
          0.3,
          0.88
        );
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());

        this.renderTarget = rt;
        this.composer = composer;
        this.bloomPass = bloomPass;
        this.useComposer = true;
        return;
      } catch {
        rt?.dispose();
        this.composer = null;
        this.bloomPass = null;
        this.renderTarget = null;
      }
    }

    this.useComposer = false;
  }

  private getTargetDpr(): number {
    if (this.demoSize) return 1;
    const nativeDpr = window.devicePixelRatio || 1;
    if (this.settings.graphicsQuality === 'low') return 1;
    if (this.settings.graphicsQuality === 'medium') return Math.min(nativeDpr, 1.5);
    return Math.min(nativeDpr, 2);
  }

  private applyGraphicsQuality(): void {
    if (!this.renderer) return;
    const dpr = this.getTargetDpr();
    const isLow = this.settings.graphicsQuality === 'low';

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, !this.demoSize);
    this.renderer.shadowMap.enabled = !isLow;
    if (this.env) {
      this.env.sunLight.castShadow = !isLow;
    }

    if (isLow) {
      this.useComposer = false;
    } else if (!this.composer) {
      this.initComposerWithFallback(this.renderer, dpr);
    } else {
      this.useComposer = true;
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(this.width, this.height);
      this.bloomPass?.resolution.set(this.width, this.height);
    }
    this.pauseRenderDirty = true;
  }

  private applySettings(next: GameSettings): void {
    const prevQuality = this.settings.graphicsQuality;
    this.settings = {
      masterVolume: THREE.MathUtils.clamp(next.masterVolume, 0, 1),
      sfxVolume: THREE.MathUtils.clamp(next.sfxVolume, 0, 1),
      mouseSensitivity: THREE.MathUtils.clamp(next.mouseSensitivity, 0.4, 2.0),
      invertY: Boolean(next.invertY),
      graphicsQuality: next.graphicsQuality,
    };
    this.audio.setMasterVolume(this.settings.masterVolume);
    this.audio.setSfxVolume(this.settings.sfxVolume);
    this.updateAimFromRawMouse();
    if (prevQuality !== this.settings.graphicsQuality) {
      this.applyGraphicsQuality();
    }
    saveSettings(this.settings);
  }

  private updateAimFromRawMouse(): void {
    const exp = 1 / this.settings.mouseSensitivity;
    this.mouseNdcX = Math.sign(this.rawMouseX) * Math.pow(Math.abs(this.rawMouseX), exp);
    const yRaw = this.settings.invertY ? -this.rawMouseY : this.rawMouseY;
    this.mouseNdcY = Math.sign(yRaw) * Math.pow(Math.abs(yRaw), exp);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.rafId);
    this.audio.setPaused(true);
    this.hud.showFatalError(
      'WebGL graphics context was interrupted by the system. Waiting for automatic recovery — or reload if this persists.'
    );
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.hud.hideFatalError();
    if (this.renderer) {
      this.renderTarget?.dispose();
      this.renderTarget = null;
      this.composer = null;
      this.bloomPass = null;
      this.applyGraphicsQuality();
    }
    if (this.phase === 'playing') {
      this.pauseGame();
    }
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  };

  private handleResize = (): void => {
    if (!this.renderer || this.demoSize) return;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const dpr = this.getTargetDpr();

    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height);

    if (this.composer && this.bloomPass) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(this.width, this.height);
      this.bloomPass.resolution.set(this.width, this.height);
    }
    this.pauseRenderDirty = true;
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.demoSize) return;
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    this.keys.add(code);

    if (code === 'KeyM') {
      this.audio.toggleMute();
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'playing') {
        this.pauseGame();
      } else if (this.phase === 'paused') {
        this.resumeGame();
      }
      return;
    }

    if (this.phase === 'start' && (code === 'Enter' || code === 'Space')) {
      this.startLaunchSequence();
    } else if (
      this.phase === 'gameover' &&
      this.gameOverInputGrace <= 0 &&
      (code === 'KeyR' || code === 'Enter' || code === 'Space')
    ) {
      this.restartInstant();
    } else if (this.phase === 'playing') {
      if (code === 'KeyQ') {
        this.tryActivateUltimate();
      } else if (code === 'KeyC' && !e.repeat) {
        const dir = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? -1 : 1;
        this.tryBarrelRoll(dir);
      } else if (!e.repeat && (code === 'KeyA' || code === 'ArrowLeft')) {
        const now = performance.now();
        if (now - this.lastTapLeftMs <= DOUBLE_TAP_WINDOW_MS) {
          this.tryBarrelRoll(-1);
          this.lastTapLeftMs = 0;
        } else {
          this.lastTapLeftMs = now;
        }
      } else if (!e.repeat && (code === 'KeyD' || code === 'ArrowRight')) {
        const now = performance.now();
        if (now - this.lastTapRightMs <= DOUBLE_TAP_WINDOW_MS) {
          this.tryBarrelRoll(1);
          this.lastTapRightMs = 0;
        } else {
          this.lastTapRightMs = now;
        }
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (this.demoSize) return;
    this.keys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.demoSize) return;
    this.rawMouseX = THREE.MathUtils.clamp((e.clientX / Math.max(1, this.width)) * 2 - 1, -1, 1);
    this.rawMouseY = THREE.MathUtils.clamp(-((e.clientY / Math.max(1, this.height)) * 2 - 1), -1, 1);
    this.updateAimFromRawMouse();
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (this.demoSize) return;
    if (this.phase === 'paused') return;
    if ((e.target as HTMLElement | null)?.closest('button, input, select, label')) {
      return;
    }
    this.audio.unlock();
    if (e.button === 0) {
      this.mouseDown = true;
    } else if (e.button === 2) {
      this.rightMouseDown = true;
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (this.demoSize) return;
    if (e.button === 0) {
      this.mouseDown = false;
    } else if (e.button === 2) {
      this.rightMouseDown = false;
    }
  };

  private handleBlur = (): void => {
    if (this.demoSize) return;
    this.keys.clear();
    this.mouseDown = false;
    this.rightMouseDown = false;
    if (this.phase === 'playing') {
      this.pauseGame();
    }
  };

  private handleVisibilityChange = (): void => {
    if (this.demoSize) return;
    if (document.hidden && this.phase === 'playing') {
      this.keys.clear();
      this.mouseDown = false;
      this.rightMouseDown = false;
      this.pauseGame();
    }
  };

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.pauseRenderDirty = true;
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.missileScanning = false;
    this.missileLocks.length = 0;
    if (this.pendingMissiles.length > 0) {
      this.reactor = Math.min(100, this.reactor + this.pendingMissiles.length * MISSILE_REACTOR_COST);
      this.pendingMissiles.length = 0;
    }
    this.keys.clear();
    this.audio.setPaused(true);
  }

  public resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'playing';
    this.lastTimestamp = performance.now();
    this.audio.setPaused(false);
  }

  public startLaunchSequence(): void {
    if (this.fatalFailed || this.phase !== 'start') return;
    this.audio.unlock();
    this.audio.setPaused(false);
    this.audio.playLaunchIgnition();

    this.phase = 'launching';
    this.launchTime = 0;
    this.playerPos.set(0, TUNNEL_CENTER_Y - 1.3, 2);
    this.vx = 0;
    this.vy = 0;
    this.forwardSpeed = 0;
    this.scene.environmentIntensity = BAY_ENV_INTENSITY;
    if (this.renderer) {
      this.renderer.toneMappingExposure = BASE_EXPOSURE;
    }
    this.suit.root.position.copy(this.playerPos);
    this.suit.resetContrails();
    this.tunnel.reset();
    this.env.resetBridgesPassed();
    this.resetStats();
  }

  public restartInstant(): void {
    if (this.fatalFailed) return;
    this.audio.unlock();
    this.audio.setPaused(false);
    this.phase = 'playing';
    this.tunnel.group.visible = false;
    this.playerPos.set(0, 28, 0);
    this.vx = 0;
    this.vy = 0;
    this.forwardSpeed = 105;
    this.currentFov = 72;
    this.scene.environmentIntensity = SUNSET_ENV_INTENSITY;
    if (this.renderer) {
      this.renderer.toneMappingExposure = BASE_EXPOSURE;
    }
    this.suit.root.position.copy(this.playerPos);
    this.suit.resetContrails();
    this.env.resetBridgesPassed();
    this.resetStats();
    this.combat.reset(true);
  }

  private resetStats(): void {
    this.armor = 100;
    this.reactor = 100;
    this.overheated = false;
    this.afterburnerActive = false;
    this.prevAfterburner = false;
    this.sonicBoomCooldown = 0;
    this.damageInvulnTimer = 0;
    this.nextPalm = 'left';
    this.missileScanning = false;
    this.missileScanTimer = 0;
    this.missileLocks.length = 0;
    this.pendingMissiles.length = 0;
    this.pendingMissileTimer = 0;
    this.prevVy = 0;
    this.boostKickZ = 0;
    this.smoothCamRoll = 0;
    this.barrelRollTimer = 0;
    this.barrelRollCooldown = 0;
    this.lowHullBeepTimer = 0;
    this.gameOverInputGrace = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.lowPasses = 0;
    this.pilotGrade = 'C';
    this.ultCharge = 0;
    this.ultActive = false;
    this.ultTime = 0;
    this.ultDuration = 1.5;
    this.ultTier = 1;
    this.empNovaDetonated = false;
    this.suitTier = 1;
    this.bossKills = 0;
    this.suit?.setTier(1);
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.maxCombo = 1;
    this.kills = 0;
    this.wave = 1;
    this.fireCooldown = 0;
    this.shakeTrauma = 0;
    this.damageFlash = 0;
    this.hitMarker = 0;
    this.bannerTimer = 0;
  }

  private checkSuitEvolution(): void {
    if (this.phase !== 'playing') return;
    let nextTier: SuitTier = this.suitTier;
    if (this.suitTier === 1 && (this.score >= 15000 || this.bossKills >= 1)) {
      nextTier = 2;
    } else if (this.suitTier === 2 && (this.score >= 45000 || this.bossKills >= 2)) {
      nextTier = 3;
    }

    if (nextTier !== this.suitTier) {
      this.suitTier = nextTier;
      this.suit.setTier(nextTier);
      this.suit.triggerEvolutionFlash();
      this.armor = Math.min(100, this.armor + 25);
      this.audio.playSuitEvolution();
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.36);
      this.showBanner(`SUIT UPGRADE: ${SUIT_TIER_NAMES[nextTier]}`, 2.4);
    }
  }

  private tryActivateUltimate(): void {
    if (this.ultActive || this.ultCharge < 100) return;
    this.audio.unlock();
    this.ultActive = true;
    this.ultTime = 0;
    this.ultTier = this.suitTier;
    this.ultDuration = this.ultTier === 3 ? 2.0 : this.ultTier === 2 ? 1.35 : 1.5;
    this.empNovaDetonated = false;
    this.ultCharge = 0;
    this.missileScanning = false;
    this.missileLocks.length = 0;
    this.pendingMissiles.length = 0;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.45);

    if (this.ultTier === 3) {
      this.audio.playUnibeam();
      this.showBanner('UNIBEAM OVERDRIVE', 2.0);
    } else if (this.ultTier === 2) {
      this.audio.playEmpNova();
      this.showBanner('EMP ORBITAL NOVA', 1.5);
    } else {
      this.audio.playUltimateSweep();
      this.showBanner('TWIN SWEEP ENGAGED', 1.5);
    }
  }

  private releaseMissileSalvo(): void {
    if (this.missileLocks.length === 0) return;

    const maxAffordable = Math.floor(this.reactor / MISSILE_REACTOR_COST);
    if (maxAffordable < 1) {
      this.missileLocks.length = 0;
      return;
    }

    const count = Math.min(this.missileLocks.length, maxAffordable);
    for (let i = 0; i < count; i++) {
      this.pendingMissiles.push({
        target: this.missileLocks[i],
        side: i % 2 === 0 ? 'left' : 'right',
        tier: Math.floor(i / 2),
      });
    }

    this.reactor = Math.max(0, this.reactor - count * MISSILE_REACTOR_COST);
    this.pendingMissileTimer = 0;
    this.missileLocks.length = 0;
  }

  private processPendingMissiles(dt: number): void {
    if (this.pendingMissiles.length === 0) return;
    this.pendingMissileTimer -= dt;
    if (this.pendingMissileTimer > 0) return;

    const next = this.pendingMissiles.shift();
    if (!next) return;

    const sideSign = next.side === 'left' ? -1 : 1;
    this.suit.root.updateMatrixWorld(true);
    this.suit.getShoulderPodWorldPosition(next.side, this.podOrigin);
    this.suit.triggerPodRecoil(next.side);

    // Stage-1 softer outward/upward pod ejection coast before motor ignition
    const arcBoost = this.suitTier === 3 ? 1.35 : 1.0;
    this.missileLaunchVel.set(
      sideSign * (15 + next.tier * 6) * arcBoost,
      (12 + next.tier * 5) * arcBoost,
      -34
    );
    this.combat.fireHomingMissile(this.podOrigin, this.missileLaunchVel, next.target, this.suitTier);
    this.shotsFired++;
    this.audio.playMissileLaunch(1);
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.085);
    this.pendingMissileTimer = this.suitTier === 3 ? 0.055 : 0.07;
  }

  private showBanner(text: string, duration: number): void {
    this.bannerText = text;
    this.bannerTimer = duration;
  }

  private applyDamage(amount: number): void {
    if (this.demoSize) return;
    if (this.phase !== 'playing' || this.ultActive || this.damageInvulnTimer > 0) return;
    this.damageInvulnTimer = DAMAGE_IFRAMES;
    this.armor = Math.max(0, this.armor - amount);
    this.damageFlash = 0.85;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.52);
    this.combo = Math.max(1, this.combo - 1);
    this.audio.playDamage();

    if (this.armor <= 0) {
      this.triggerGameOver();
    }
  }

  private tryBarrelRoll(dir: number): void {
    if (this.ultActive || this.barrelRollTimer > 0 || this.barrelRollCooldown > 0) return;
    this.barrelRollDir = dir >= 0 ? 1 : -1;
    this.barrelRollTimer = BARREL_ROLL_DURATION;
    this.barrelRollCooldown = this.suitTier >= 2 ? BARREL_ROLL_COOLDOWN_MK9 : BARREL_ROLL_COOLDOWN_BASE;
    this.damageInvulnTimer = Math.max(this.damageInvulnTimer, BARREL_ROLL_IFRAMES);
    this.vx = this.barrelRollDir * 82;
    this.audio.playBarrelRoll();
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.14);
  }

  private getAccuracyPct(): number {
    if (this.shotsFired <= 0) return -1;
    return Math.min(100, Math.round((this.shotsHit / this.shotsFired) * 100));
  }

  private computePilotGrade(accuracyPct: number): PilotGrade {
    const accBonus = accuracyPct >= 0 ? accuracyPct * 40 : 0;
    const metric = this.score + this.wave * 2500 + this.lowPasses * 600 + accBonus;
    if (metric >= 85000) return 'S';
    if (metric >= 40000) return 'A';
    if (metric >= 15000) return 'B';
    return 'C';
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.gameOverInputGrace = GAMEOVER_INPUT_GRACE;
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.afterburnerActive = false;
    this.ultActive = false;
    this.missileScanning = false;
    this.missileLocks.length = 0;
    this.pendingMissiles.length = 0;

    const accuracyPct = this.getAccuracyPct();
    this.pilotGrade = this.computePilotGrade(accuracyPct);
    this.leaderboard = [
      ...this.leaderboard,
      { score: Math.floor(this.score), wave: this.wave, grade: this.pilotGrade, accuracy: accuracyPct },
    ]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    saveLeaderboard(this.leaderboard);

    this.combat.spawnExplosion(this.playerPos.x, this.playerPos.y, this.playerPos.z, 1.8);
    this.audio.playExplosion(1.0);
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(Math.floor(this.bestScore)));
    } catch {
      // ignore storage errors
    }
  }

  private renderFrame(): void {
    if (!this.renderer) return;
    if (this.useComposer && this.composer) {
      try {
        this.composer.render();
        return;
      } catch {
        this.useComposer = false;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  private loop = (timestamp: number): void => {
    if (this.contextLost) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (timestamp - this.lastTimestamp) * 0.001;
    this.lastTimestamp = timestamp;
    let dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    if (this.demoHooks) {
      dt = this.demoHooks.beginFrame(dt);
    }

    let lockedTarget = false;
    let reticleHover = false;
    let lockX = 0;
    let lockY = 0;

    if (this.phase === 'paused') {
      // Idle GPU while paused: render only once on entering pause or on resize/quality change
      if (this.pauseRenderDirty) {
        this.pauseRenderDirty = false;
        this.renderFrame();
      }
      this.syncHudState(false, false, 0, 0);
      this.hud.update(this.hudState);
      return;
    }

    this.elapsed += dt;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.9);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 4.8);
    this.sonicBoomCooldown = Math.max(0, this.sonicBoomCooldown - dt);
    this.damageInvulnTimer = Math.max(0, this.damageInvulnTimer - dt);
    this.gameOverInputGrace = Math.max(0, this.gameOverInputGrace - dt);
    this.barrelRollCooldown = Math.max(0, this.barrelRollCooldown - dt);
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    }

    if (this.phase === 'start') {
      this.updateStartPhase(dt);
    } else if (this.phase === 'launching') {
      this.updateLaunchPhase(dt);
    } else if (this.phase === 'playing') {
      const lockInfo = this.updatePlayingPhase(dt);
      lockedTarget = lockInfo.locked;
      reticleHover = lockInfo.reticleHover;
      lockX = lockInfo.screenX;
      lockY = lockInfo.screenY;
    } else {
      this.forwardSpeed = THREE.MathUtils.lerp(this.forwardSpeed, 22, dt * 1.8);
      this.env.update(dt, this.forwardSpeed);
      this.combat.update(dt, this.playerPos, false, this.camera.quaternion);
      this.camTargetPos.set(Math.sin(this.elapsed * 0.35) * 14, 24, 22);
      this.camera.position.lerp(this.camTargetPos, dt * 2.2);
      this.camLookAt.set(0, 14, -90);
      this.camera.lookAt(this.camLookAt);
      this.audio.updateEngine(0.1, false, false);
    }

    if (this.demoHooks) {
      this.demoHooks.afterUpdate();
      this.renderFrame();
      this.demoHooks.afterRender();
      return;
    }

    this.renderFrame();
    this.syncHudState(lockedTarget, reticleHover, lockX, lockY);
    this.hud.update(this.hudState);
  };

  private syncHudState(lockedTarget: boolean, reticleHover: boolean, lockX: number, lockY: number): void {
    const bannerAlpha =
      this.bannerTimer <= 0
        ? 0
        : this.bannerTimer > 0.4
          ? Math.min(1, this.bannerTimer)
          : this.bannerTimer / 0.4;

    const bossStatus = this.combat.getBossStatus();

    this.hudState.phase = this.phase;
    this.hudState.suitTier = this.suitTier;
    this.hudState.suitTierLabel = SUIT_TIER_NAMES[this.suitTier];
    this.hudState.ultName = SUIT_ULT_NAMES[this.suitTier];
    this.hudState.speedKmh = this.forwardSpeed * 5.2 + (this.afterburnerActive ? 140 : 0);
    this.hudState.altitudeM = Math.max(0, this.playerPos.y);
    this.hudState.armor = this.armor;
    this.hudState.reactor = this.reactor;
    this.hudState.ultCharge = this.ultActive ? (1 - this.ultTime / Math.max(0.1, this.ultDuration)) * 100 : this.ultCharge;
    this.hudState.ultActive = this.ultActive;
    this.hudState.unibeamActive = this.ultActive && this.ultTier === 3;
    this.hudState.score = this.score;
    this.hudState.bestScore = this.bestScore;
    this.hudState.combo = this.combo;
    this.hudState.comboTimer = this.combo > 1 ? this.comboTimer / 4.5 : 0;
    this.hudState.wave = this.wave;
    this.hudState.kills = this.kills;
    this.hudState.maxCombo = this.maxCombo;
    this.hudState.afterburnerActive = this.afterburnerActive;
    this.hudState.overheated = this.overheated;
    this.hudState.missileScanning = this.missileScanning;
    this.hudState.bossActive = bossStatus.active;
    this.hudState.bossTurbinesAlive = bossStatus.turbinesAlive;
    this.hudState.bossHpRatio = bossStatus.hpRatio;
    this.hudState.reticleX = (this.mouseNdcX * 0.5 + 0.5) * this.width;
    this.hudState.reticleY = (-this.mouseNdcY * 0.5 + 0.5) * this.height;
    this.hudState.reticleHover = reticleHover;
    this.hudState.lockedTarget = lockedTarget;
    this.hudState.lockX = lockX;
    this.hudState.lockY = lockY;
    this.hudState.hitMarker = this.hitMarker;
    this.hudState.damageFlash = this.damageFlash;
    this.hudState.bannerText = this.bannerText;
    this.hudState.bannerAlpha = bannerAlpha;
    this.hudState.muted = this.audio.isMuted();
    const rollCdMax = this.suitTier >= 2 ? BARREL_ROLL_COOLDOWN_MK9 : BARREL_ROLL_COOLDOWN_BASE;
    this.hudState.rollReady = this.barrelRollCooldown <= 0 && this.barrelRollTimer <= 0;
    this.hudState.rollCooldownRatio = THREE.MathUtils.clamp(this.barrelRollCooldown / rollCdMax, 0, 1);

    this.combat.getThreats(this.threatsScratch);
    this.hudState.threatLeft = this.threatsScratch.left;
    this.hudState.threatRight = this.threatsScratch.right;
    this.hudState.threatTop = this.threatsScratch.top;
    this.hudState.threatBottom = this.threatsScratch.bottom;
    this.hudState.lowHullWarning = this.phase === 'playing' && this.armor > 0 && this.armor < 30;
    this.hudState.accuracyPct = this.getAccuracyPct();
    this.hudState.lowPasses = this.lowPasses;
    this.hudState.pilotGrade = this.pilotGrade;
    this.hudState.leaderboard = this.leaderboard;
  }

  private updateStartPhase(dt: number): void {
    this.forwardSpeed = 16;
    this.scene.environmentIntensity = BAY_ENV_INTENSITY;
    if (this.renderer) {
      this.renderer.toneMappingExposure = BASE_EXPOSURE;
    }

    this.env.update(dt, this.forwardSpeed);
    this.tunnel.update(dt, 0, false, 0);

    this.playerPos.set(0, TUNNEL_CENTER_Y - 1.3, 2);
    this.suit.root.position.copy(this.playerPos);
    this.suit.update(dt, 'start', 0, 0, 0, 0, false, this.camera);

    const swayX = Math.sin(this.elapsed * 0.55) * 0.55 + this.mouseNdcX * 0.65;
    const swayY = Math.cos(this.elapsed * 0.42) * 0.25 + this.mouseNdcY * 0.35;
    this.camera.position.set(swayX, TUNNEL_CENTER_Y + 0.6 + swayY, 12.1);
    this.camera.lookAt(0, TUNNEL_CENTER_Y - 0.8, -140);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, 58, dt * 4);
    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();
  }

  private updateLaunchPhase(dt: number): void {
    this.launchTime += dt;
    const p = Math.min(1, this.launchTime / LAUNCH_DURATION);

    // Ramp environment reflection smoothly from dark launch bay into golden-hour sky.
    const envBlend = THREE.MathUtils.smoothstep(p, 0.66, 0.86);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(
      this.demoSize ? 0.18 : BAY_ENV_INTENSITY,
      this.demoSize ? 1.12 : SUNSET_ENV_INTENSITY,
      envBlend
    );

    // Subtle iris exposure flash as the suit breaks through the tunnel exit into sunlight (disabled in demo to prevent whiteout).
    if (this.renderer) {
      if (this.demoSize) {
        this.renderer.toneMappingExposure = 1.02;
        if (this.bloomPass) {
          this.bloomPass.strength = THREE.MathUtils.lerp(0.08, 0.24, THREE.MathUtils.smoothstep(p, 0.72, 1.0));
        }
      } else {
        const flash = Math.exp(-Math.pow((p - 0.74) / 0.085, 2));
        this.renderer.toneMappingExposure = BASE_EXPOSURE + flash * 0.33;
      }
    }

    let tunnelScroll = 0;
    let targetFov = 58;

    if (p < 0.32) {
      const k = p / 0.32;
      this.forwardSpeed = 18 + k * 25;
      tunnelScroll = 0;
      targetFov = 56 - k * 4;
      this.shakeTrauma = Math.max(this.shakeTrauma, 0.14 + k * 0.24);
      if (!this.demoSize) {
        this.combat.spawnLaunchExhaust(this.playerPos.x, this.playerPos.y - 0.8, this.playerPos.z, 2);
      }
      this.camera.position.set(
        (Math.random() - 0.5) * 0.08 * k,
        TUNNEL_CENTER_Y + 0.55 - k * 0.3,
        12.1 + k * 1.4
      );
      this.camera.lookAt(0, TUNNEL_CENTER_Y - 0.8, -160);
    } else if (p < 0.78) {
      const k = (p - 0.32) / 0.46;
      const easeOut = 1 - Math.pow(1 - k, 2.6);
      this.forwardSpeed = THREE.MathUtils.lerp(180, 290, Math.sin(k * Math.PI));
      tunnelScroll = this.forwardSpeed * 0.82;
      targetFov = THREE.MathUtils.lerp(66, 88, easeOut);
      this.shakeTrauma = Math.max(this.shakeTrauma, 0.38 * (1 - k * 0.45));
      if (!this.demoSize) {
        this.combat.spawnLaunchExhaust(this.playerPos.x, this.playerPos.y, this.playerPos.z, 3);
      }
      this.camera.position.set(
        (Math.random() - 0.5) * 0.18,
        TUNNEL_CENTER_Y + 0.65 + easeOut * 1.2,
        13.5 - easeOut * 2.2
      );
      this.camera.lookAt(0, TUNNEL_CENTER_Y - 0.5, -180);
    } else {
      const k = (p - 0.78) / 0.22;
      this.forwardSpeed = THREE.MathUtils.lerp(165, 74, k);
      tunnelScroll = this.forwardSpeed * 0.9;
      targetFov = THREE.MathUtils.lerp(86, 65, k);
      this.camera.position.set(0, TUNNEL_CENTER_Y + 2.1, 11.4);
      this.camera.lookAt(0, TUNNEL_CENTER_Y - 0.2, -160);
    }

    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 10));
    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();

    this.env.update(dt, this.forwardSpeed);
    this.tunnel.update(dt, p, true, tunnelScroll);
    this.suit.root.position.copy(this.playerPos);
    this.suit.update(dt, 'launching', p, 0, 0, this.forwardSpeed, p >= 0.32 && p < 0.78, this.camera);
    this.combat.update(dt, this.playerPos, false, this.camera.quaternion);
    this.audio.updateEngine(Math.min(1, this.forwardSpeed / 180), p >= 0.32 && p < 0.78, true);

    if (p >= 1) {
      this.phase = 'playing';
      this.scene.environmentIntensity = this.demoSize ? 1.12 : SUNSET_ENV_INTENSITY;
      if (this.renderer) {
        this.renderer.toneMappingExposure = this.demoSize ? 1.02 : BASE_EXPOSURE;
      }
      if (this.demoSize && this.bloomPass) {
        this.bloomPass.strength = 0.24;
      }
      this.playerPos.set(0, TUNNEL_CENTER_Y - 1.3, 0);
      this.combat.reset(!this.demoSize);
    }
  }

  private updatePlayingPhase(dt: number): { locked: boolean; reticleHover: boolean; screenX: number; screenY: number } {
    let ultProgress = 0;
    let timeScale = 1.0;
    this.processPendingMissiles(dt);

    if (this.ultActive) {
      this.ultTime += dt;
      ultProgress = Math.min(1, this.ultTime / Math.max(0.1, this.ultDuration));
      if (this.ultTier === 1) {
        timeScale = 0.32;
        this.shakeTrauma = Math.max(this.shakeTrauma, 0.28);
      } else if (this.ultTier === 2) {
        timeScale = 0.45;
        if (!this.empNovaDetonated && ultProgress >= 0.3) {
          this.empNovaDetonated = true;
          this.combat.triggerEmpNova(this.playerPos);
        }
      } else {
        timeScale = 0.55;
        this.shakeTrauma = Math.max(this.shakeTrauma, 0.42);
      }
      if (this.ultTime >= this.ultDuration) {
        this.ultActive = false;
        ultProgress = 0;
      }
    }

    const worldDt = dt * timeScale;

    if (this.combo > 1) {
      this.comboTimer -= worldDt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
      }
    }

    let moveX = 0;
    let moveY = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY -= 1;
    if (this.settings.invertY) moveY = -moveY;
    if (this.demoSize) {
      moveX = this.demoMoveX;
      moveY = this.demoMoveY;
      this.armor = 100;
      this.reactor = Math.max(this.reactor, 60);
      this.overheated = false;
    }

    const shiftHeld = !this.ultActive && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const rechargeRate = this.suitTier === 3 ? 32 : 22;
    if (shiftHeld && !this.overheated && this.reactor > 1) {
      this.afterburnerActive = true;
      this.reactor = Math.max(0, this.reactor - 24 * dt);
      if (this.reactor <= 0) {
        this.overheated = true;
        this.afterburnerActive = false;
      }
    } else {
      this.afterburnerActive = false;
      this.reactor = Math.min(100, this.reactor + rechargeRate * dt);
      if (this.overheated && this.reactor >= 24) {
        this.overheated = false;
      }
    }

    if (this.afterburnerActive && !this.prevAfterburner && this.sonicBoomCooldown <= 0) {
      this.audio.playSonicBoom();
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.16);
      this.boostKickZ = 1.15;
      this.sonicBoomCooldown = 0.7;
    }
    this.prevAfterburner = this.afterburnerActive;
    this.boostKickZ = THREE.MathUtils.lerp(this.boostKickZ, 0, Math.min(1, dt * 4.5));

    // Low-hull restrained warning chime (< 30% armor)
    if (this.armor > 0 && this.armor < 30) {
      this.lowHullBeepTimer -= dt;
      if (this.lowHullBeepTimer <= 0) {
        this.audio.playLowHullBeep();
        this.lowHullBeepTimer = 2.4;
      }
    } else {
      this.lowHullBeepTimer = 0;
    }

    // Evasive 360-degree barrel roll state
    let barrelRollAngle = 0;
    if (this.barrelRollTimer > 0) {
      this.barrelRollTimer = Math.max(0, this.barrelRollTimer - dt);
      const rollP = 1 - this.barrelRollTimer / BARREL_ROLL_DURATION;
      barrelRollAngle = -this.barrelRollDir * rollP * Math.PI * 2;
    }

    const agility = this.afterburnerActive ? 1.24 : this.ultActive ? 0.45 : 1.0;
    let targetVx = this.barrelRollTimer > 0 ? this.barrelRollDir * 82 : moveX * 52 * agility;
    let targetVy = moveY * 42 * agility;
    if (this.demoSize && this.barrelRollTimer <= 0) {
      if (this.demoTargetX !== null) {
        targetVx = THREE.MathUtils.clamp((this.demoTargetX - this.playerPos.x) * 4.2, -58, 58);
      }
      if (this.demoTargetY !== null) {
        targetVy = THREE.MathUtils.clamp((this.demoTargetY - this.playerPos.y) * 4.0, -48, 48);
      }
    }
    const accel = Math.min(1, dt * (this.barrelRollTimer > 0 ? 14 : 8.5));
    this.vx += (targetVx - this.vx) * accel;
    this.vy += (targetVy - this.vy) * accel;
    const ay = (this.vy - this.prevVy) / Math.max(dt, 0.001);
    this.prevVy = this.vy;

    const maxAlt = this.demoSize ? 72 : MAX_ALT_Y;
    this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x + this.vx * dt, -CANYON_HALF_WIDTH, CANYON_HALF_WIDTH);
    this.playerPos.y = THREE.MathUtils.clamp(this.playerPos.y + this.vy * dt, MIN_ALT_Y, maxAlt);
    this.playerPos.z = THREE.MathUtils.lerp(this.playerPos.z, this.afterburnerActive ? -2.2 : 0, dt * 5);

    // Balanced cruise & controllable Shift boost (~1.58x cruise, FOV 65 -> 76, smooth ramp)
    const tierSpeedMult = this.suitTier >= 2 ? 1.1 : 1.0;
    const cruiseSpeed = 82 * tierSpeedMult;
    const boostSpeed = cruiseSpeed * 1.58;
    const targetForward =
      this.demoSize && this.demoSpeedOverride !== null
        ? this.demoSpeedOverride
        : this.ultActive
          ? 34
          : this.afterburnerActive
            ? boostSpeed
            : cruiseSpeed;
    this.forwardSpeed = THREE.MathUtils.lerp(this.forwardSpeed, targetForward, Math.min(1, dt * 3.4));

    const targetFov = this.ultActive
      ? this.ultTier === 3
        ? 74
        : this.ultTier === 2
          ? 80
          : 76
      : this.afterburnerActive
        ? 76
        : 65;
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 4.2));
    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();

    this.suit.root.position.copy(this.playerPos);
    this.suit.update(
      dt,
      'playing',
      1,
      this.vx,
      this.vy,
      this.forwardSpeed,
      this.afterburnerActive,
      this.camera,
      this.missileScanning,
      ultProgress,
      this.mouseNdcX,
      this.mouseNdcY,
      ay,
      barrelRollAngle,
      this.ultTier,
      this.demoSize ? this.demoHoverPose : 0,
      this.demoSize ? this.demoPitchOffset : 0
    );
    this.env.update(worldDt, this.forwardSpeed);
    if (this.tunnel.group.visible) {
      this.tunnel.update(worldDt, 1, false, this.forwardSpeed * 1.15);
    }

    if (this.playerPos.y < 8.5) {
      this.sprayTimer -= dt;
      if (this.sprayTimer <= 0) {
        this.combat.spawnWaterSpray(this.playerPos.x, this.playerPos.z, this.forwardSpeed);
        this.sprayTimer = this.afterburnerActive ? 0.03 : 0.06;
      }
    }

    // Bridge deck, pylon, and diagonal stay collisions plus strict underpass bonus check.
    const bridges = this.env.getBridges();
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      const inBridgeSpan =
        br.z > this.playerPos.z - br.halfDepth - 1.5 &&
        br.z < this.playerPos.z + br.halfDepth + 1.5;

      if (inBridgeSpan && !this.demoSize) {
        if (this.playerPos.y < br.deckY - 1.6) {
          br.underpassEligible = true;
        }

        // Deck graze / collision
        if (Math.abs(this.playerPos.y - br.deckY) < 2.2) {
          this.playerPos.y = this.playerPos.y < br.deckY ? br.deckY - 2.6 : br.deckY + 2.6;
          this.applyDamage(12);
        }

        // Twin pylon collision (x = ±br.pylonX)
        const absX = Math.abs(this.playerPos.x);
        if (
          this.playerPos.y < br.pylonTopY &&
          absX > br.pylonX - br.pylonHalfW - 1.2 &&
          absX < br.pylonX + br.pylonHalfW + 1.2
        ) {
          const sign = this.playerPos.x >= 0 ? 1 : -1;
          this.playerPos.x = sign * (br.pylonX - br.pylonHalfW - 1.8);
          this.vx = -sign * 14;
          this.applyDamage(16);
        }

        // Diagonal suspension stay envelope near pylons
        if (this.playerPos.y > br.deckY + 1.2 && this.playerPos.y < br.deckY + 24 && absX > 18 && absX < 41) {
          const slopeY = br.deckY + ((absX - 18) / 23) * 20;
          const dy = this.playerPos.y - slopeY;
          if (Math.abs(dy) < 1.8) {
            const pushSignY = dy >= 0 ? 1 : -1;
            const signX = this.playerPos.x >= 0 ? 1 : -1;
            this.playerPos.y = THREE.MathUtils.clamp(slopeY + pushSignY * 2.3, MIN_ALT_Y, MAX_ALT_Y);
            this.playerPos.x = THREE.MathUtils.clamp(
              this.playerPos.x - signX * 1.4,
              -CANYON_HALF_WIDTH,
              CANYON_HALF_WIDTH
            );
            this.vy += pushSignY * 12;
            this.vx -= signX * 10;
            this.applyDamage(8);
          }
        }
      }

      if (!br.passed && br.z > this.playerPos.z + br.halfDepth + 2) {
        br.passed = true;
        if (br.underpassEligible) {
          this.lowPasses++;
          this.score += 150 * this.combo;
          if (this.score > this.bestScore) this.bestScore = this.score;
          this.showBanner(`LOW PASS +${150 * this.combo}`, 1.25);
          this.audio.playUnderpass();
          this.checkSuitEvolution();
        }
        br.underpassEligible = false;
      }
    }

    // Dynamic G-force camera + cinematic ultimate framing (smoothly eases in/out)
    const ultCurve = this.ultActive ? Math.sin(ultProgress * Math.PI) : 0;
    const ultCamOffsetX =
      ultCurve * (this.ultTier === 1 ? 4.4 : this.ultTier === 2 ? -3.8 : 0.75);
    const ultCamOffsetY =
      ultCurve * (this.ultTier === 1 ? -0.95 : this.ultTier === 2 ? 1.75 : -0.75);
    const ultCamOffsetZ =
      ultCurve * (this.ultTier === 1 ? 4.8 : this.ultTier === 2 ? 6.6 : 1.8);

    const speedNorm = THREE.MathUtils.clamp(this.forwardSpeed / 196, 0, 1);
    const buffetAmp = (0.012 + speedNorm * 0.022 + (this.afterburnerActive ? 0.018 : 0));
    const camBuffetX = Math.sin(this.elapsed * 19.7) * buffetAmp;
    const camBuffetY = Math.cos(this.elapsed * 24.3) * buffetAmp * 0.8;

    const desiredCamX = this.playerPos.x * 0.72 + this.mouseNdcX * 1.8 + ultCamOffsetX + camBuffetX;
    const desiredCamY = this.playerPos.y + 2.65 + ultCamOffsetY + this.mouseNdcY * 1.1 - this.vy * 0.016 + camBuffetY;
    const desiredCamZ = (this.afterburnerActive ? 10.6 : 11.4) + ultCamOffsetZ + this.boostKickZ;

    this.camTargetPos.set(desiredCamX, Math.max(3.4, desiredCamY), desiredCamZ);
    this.camera.position.lerp(this.camTargetPos, Math.min(1, dt * 7.8));

    const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.72;
    if (shakeMag > 0.002) {
      this.camera.position.x += (Math.random() - 0.5) * shakeMag;
      this.camera.position.y += (Math.random() - 0.5) * shakeMag;
    }

    this.camLookAt.set(
      this.playerPos.x * 0.65 + this.mouseNdcX * 26,
      this.playerPos.y + 1.0 + this.mouseNdcY * 16 + this.vy * 0.22,
      -120
    );
    this.camera.lookAt(this.camLookAt);
    const targetCamRoll = THREE.MathUtils.clamp(-this.vx * 0.0024, -0.13, 0.13);
    this.smoothCamRoll += (targetCamRoll - this.smoothCamRoll) * Math.min(1, dt * 7.5);
    this.camera.rotateZ(this.smoothCamRoll);

    // Automatic lock-on targeting for E or Right-Click
    const wantMissileScan = !this.ultActive && (this.keys.has('KeyE') || this.rightMouseDown);
    const tierMaxLocks = this.suitTier === 3 ? 8 : this.suitTier === 2 ? 6 : 4;
    if (wantMissileScan && this.reactor >= MISSILE_REACTOR_COST) {
      if (!this.missileScanning) {
        this.missileScanning = true;
        this.missileScanTimer = 0;
      }
      this.missileScanTimer -= dt;
      const maxLocks = Math.min(tierMaxLocks, Math.floor(this.reactor / MISSILE_REACTOR_COST));
      if (this.missileScanTimer <= 0 && this.missileLocks.length < maxLocks) {
        const nextLock = this.combat.acquireNextMissileLock(
          this.camera,
          this.missileLocks,
          tierMaxLocks,
          this.suitTier === 3
        );
        if (nextLock) {
          this.missileLocks.push(nextLock);
          this.audio.playMissileLock(Math.min(3, this.missileLocks.length - 1));
          this.missileScanTimer = this.suitTier === 3 ? 0.11 : 0.14;
        } else {
          this.missileScanTimer = 0.08;
        }
      }
      this.combat.projectMissileLocks(this.missileLocks, this.camera, this.width, this.height, this.hudState.missileLocks);
    } else {
      if (this.missileScanning) {
        this.missileScanning = false;
        this.releaseMissileSalvo();
      }
      for (let i = 0; i < this.hudState.missileLocks.length; i++) {
        this.hudState.missileLocks[i].active = false;
      }
    }

    // Manual 3D mouse crosshair ray (zero auto-aim snap for Left-Click / Space blasters)
    this.pointerVec.set(this.mouseNdcX, this.mouseNdcY);
    this.raycaster.setFromCamera(this.pointerVec, this.camera);
    this.combat.getCrosshairAimPoint(this.raycaster.ray.origin, this.raycaster.ray.direction, this.aimPoint);
    if (this.demoAim) {
      this.aimPoint.copy(this.demoAim);
      this.raycaster.ray.origin.copy(this.camera.position);
      this.raycaster.ray.direction.subVectors(this.aimPoint, this.camera.position).normalize();
    }
    const reticleHover = this.combat.isCrosshairOverTarget(this.raycaster.ray.origin, this.raycaster.ray.direction);

    if (this.ultActive) {
      this.suit.root.updateMatrixWorld(true);
      if (this.ultTier === 1) {
        this.suit.getUltBeamRays(this.beamOriginL, this.beamDirL, this.beamOriginR, this.beamDirR);
        this.combat.applyUltimateSweep(dt, this.beamOriginL, this.beamDirL, this.beamOriginR, this.beamDirR);
      } else if (this.ultTier === 3) {
        this.suit.aimUnibeamAt(this.aimPoint);
        this.suit.getUnibeamRay(this.beamOriginL, this.beamDirL);
        this.combat.applyUnibeam(
          dt,
          this.beamOriginL,
          this.beamDirL,
          this.raycaster.ray.origin,
          this.raycaster.ray.direction
        );
      }
    }

    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    const firing = !this.ultActive && (this.mouseDown || this.keys.has('Space'));
    if (firing && this.fireCooldown <= 0) {
      const side = this.nextPalm;
      this.nextPalm = side === 'left' ? 'right' : 'left';
      this.suit.getPalmWorldPosition(side, this.palmOrigin);
      this.suit.triggerFireRecoil(side);
      const pierceCount = this.suitTier === 3 ? 2 : 0;
      this.combat.firePlayerBolt(this.palmOrigin, this.aimPoint, pierceCount);
      this.shotsFired++;
      this.audio.playRepulsor();
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.045);
      this.fireCooldown = 0.115;
    }

    this.combat.update(
      worldDt,
      this.playerPos,
      true,
      this.camera.quaternion,
      this.vx,
      this.vy,
      Boolean(this.demoSize)
    );
    this.audio.updateEngine(Math.min(1, this.forwardSpeed / 150), this.afterburnerActive, true);

    return { locked: false, reticleHover, screenX: 0, screenY: 0 };
  }

  // ---------------------------------------------------------------------------
  // Scripted demo API (used only by DemoMode when ?demo=1 is present)
  // ---------------------------------------------------------------------------

  public isDemoReady(): boolean {
    return !!this.demoSize && !this.fatalFailed && !!this.renderer;
  }

  public setDemoHooks(hooks: DemoFrameHooks | null): void {
    this.demoHooks = this.demoSize ? hooks : null;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public getAudio(): AudioEngine {
    return this.audio;
  }

  public getDemoView(): {
    camera: THREE.PerspectiveCamera;
    playerPos: THREE.Vector3;
    phase: GamePhase;
    shakeTrauma: number;
    currentFov: number;
  } {
    return {
      camera: this.camera,
      playerPos: this.playerPos,
      phase: this.phase,
      shakeTrauma: this.shakeTrauma,
      currentFov: this.currentFov,
    };
  }

  /** Soft-resets the run back into the launch bay and fires the ignition sequence. */
  public demoRestart(): void {
    if (!this.demoSize || this.fatalFailed) return;
    this.phase = 'start';
    this.keys.clear();
    this.demoMoveX = 0;
    this.demoMoveY = 0;
    this.demoTargetX = null;
    this.demoTargetY = null;
    this.demoHoverPose = 0;
    this.demoPitchOffset = 0;
    this.demoSpeedOverride = null;
    this.demoAim = null;
    this.combat.reset(false);
    this.resetStats();
    this.env.demoConfigureBridges();
    this.currentFov = 54;
    if (this.renderer) {
      this.renderer.toneMappingExposure = 1.02;
    }
    this.startLaunchSequence();
    if (this.renderer) {
      this.renderer.toneMappingExposure = 1.02;
    }
  }

  public demoSetInput(input: DemoInput): void {
    this.demoMoveX = THREE.MathUtils.clamp(input.moveX, -1, 1);
    this.demoMoveY = THREE.MathUtils.clamp(input.moveY, -1, 1);
    this.demoTargetX = input.targetX ?? null;
    this.demoTargetY = input.targetY ?? null;
    this.demoHoverPose = input.hoverPose ?? 0;
    this.demoPitchOffset = input.pitchOffset ?? 0;
    this.demoSpeedOverride = input.speedOverride ?? null;
    const setKey = (code: string, on: boolean): void => {
      if (on) this.keys.add(code);
      else this.keys.delete(code);
    };
    setKey('ShiftLeft', input.boost);
    setKey('Space', input.fire);
    setKey('KeyE', input.salvo);
    this.demoAim = input.aim;
  }

  public demoBarrelRoll(dir: number): void {
    if (this.phase === 'playing') this.tryBarrelRoll(dir);
  }

  public demoEvolve(tier: SuitTier): void {
    if (this.phase !== 'playing' || tier === this.suitTier) return;
    this.suitTier = tier;
    this.suit.setTier(tier);
    this.suit.triggerEvolutionFlash();
    this.audio.playSuitEvolution();
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.24);
  }

  public demoFireUltimate(durationOverride?: number): void {
    if (this.phase !== 'playing') return;
    this.ultCharge = 100;
    this.tryActivateUltimate();
    if (durationOverride !== undefined && this.ultActive) {
      this.ultDuration = durationOverride;
    }
  }

  public demoFireSalvoAtActive(count: number): void {
    if (this.phase !== 'playing') return;
    const targets = this.combat.demoAcquireSalvoTargets(count);
    if (targets.length === 0) return;
    for (let i = 0; i < targets.length; i++) {
      this.pendingMissiles.push({
        target: targets[i],
        side: i % 2 === 0 ? 'left' : 'right',
        tier: Math.floor(i / 2),
      });
    }
    this.pendingMissileTimer = 0;
  }

  public demoClearEnemies(): void {
    this.combat.demoClearEnemies();
  }

  public demoGetBridges(): readonly BridgeObstacle[] {
    return this.env.getBridges();
  }

  public demoGetActiveEnemies(out: THREE.Vector3[], maxCount: number): number {
    return this.combat.demoGetActiveEnemies(out, maxCount);
  }

  public demoSetReactorChargeVisual(charge01: number): void {
    const c = THREE.MathUtils.clamp(charge01, 0, 1);
    this.shakeTrauma = Math.max(this.shakeTrauma, c * 0.16);
  }

  public demoSpawnEnemy(kind: 'drone' | 'turret', x: number, y: number, z: number, zTarget: number, calm = false): void {
    this.combat.spawnDemoEnemy(kind, x, y, z, zTarget, calm);
  }

  public demoSpawnBoss(entryProgress: number): void {
    this.combat.spawnDemoBoss(entryProgress);
  }

  public demoGetNearestEnemy(out: THREE.Vector3): boolean {
    return this.combat.getNearestEnemyAhead(this.playerPos, out);
  }

  public demoGetBossPosition(out: THREE.Vector3): boolean {
    return this.combat.getBossWorldPosition(out);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.audio.dispose();
    this.renderTarget?.dispose();
    this.composer?.dispose();
    if (this.scene?.environment) {
      this.scene.environment.dispose();
      this.scene.environment = null;
    }
    this.renderer?.dispose();
  }
}
