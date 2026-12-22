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
  CANYON_HALF_WIDTH,
  GamePhase,
  HudState,
  MAX_ALT_Y,
  MIN_ALT_Y,
  TUNNEL_CENTER_Y,
} from './types';

const LAUNCH_DURATION = 2.0;
const ULT_DURATION = 1.5;
const MISSILE_REACTOR_COST = 9;
const BEST_SCORE_KEY = 'solaris_mk7_best';

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly renderTarget: THREE.WebGLRenderTarget;

  private readonly env: Environment;
  private readonly tunnel: LaunchTunnel;
  private readonly suit: ExoSuit;
  private readonly combat: CombatSystem;
  private readonly audio: AudioEngine;
  private readonly hud: HudController;

  private phase: GamePhase = 'start';
  private launchTime = 0;

  // Player physics state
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

  // Homing Multi-Missile state
  private missileScanning = false;
  private missileScanTimer = 0;
  private readonly missileLocks: LockTargetRef[] = [];

  // Dual-Laser Sweep Ultimate state
  private ultCharge = 0;
  private ultActive = false;
  private ultTime = 0;

  // Combat / scoring state
  private score = 0;
  private bestScore = 0;
  private combo = 1;
  private comboTimer = 0;
  private maxCombo = 1;
  private kills = 0;
  private wave = 1;
  private fireCooldown = 0;
  private nextPalm: 'left' | 'right' = 'left';

  // Camera & juice
  private currentFov = 58;
  private shakeTrauma = 0;
  private damageFlash = 0;
  private hitMarker = 0;
  private bannerText = '';
  private bannerTimer = 0;
  private elapsed = 0;
  private sprayTimer = 0;

  // Input state
  private readonly keys = new Set<string>();
  private mouseNdcX = 0;
  private mouseNdcY = 0;
  private mouseDown = false;
  private rightMouseDown = false;
  private width = window.innerWidth;
  private height = window.innerHeight;

  // Scratch vectors (zero per-frame allocations)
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
  private readonly hudState: HudState;

  private rafId = 0;
  private lastTimestamp = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    try {
      const saved = localStorage.getItem(BEST_SCORE_KEY);
      if (saved) this.bestScore = parseInt(saved, 10) || 0;
    } catch {
      this.bestScore = 0;
    }

    // 1. Strict WebGLRenderer configuration
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // 2. Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, this.width / this.height, 0.5, 2200);
    this.camera.position.set(0, TUNNEL_CENTER_Y + 0.6, 12.2);
    this.camera.lookAt(0, TUNNEL_CENTER_Y - 0.5, -120);

    // 3. PMREM Environment Map generated from the golden-hour sunset sky
    const envMap = generateEnvironmentMap(this.renderer);
    this.scene.environment = envMap;
    this.scene.environmentIntensity = 1.15;

    // 4. Post-processing: EffectComposer + HalfFloat MSAA + RenderPass + restrained UnrealBloomPass + OutputPass
    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(this.width * dpr)),
      Math.max(1, Math.floor(this.height * dpr)),
      {
        type: THREE.HalfFloatType,
        samples: 4,
      }
    );
    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(this.width, this.height);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.42, // strength
      0.3,  // radius
      0.88  // threshold — only high-emissive core/flames/bolts/explosions/beams bloom
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    // 5. Subsystems
    this.audio = new AudioEngine();
    this.env = new Environment(this.scene);
    this.tunnel = new LaunchTunnel(this.scene);
    this.suit = new ExoSuit(this.scene);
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
      },
      onUltCharge: (amount) => {
        if (!this.ultActive) {
          const prev = this.ultCharge;
          this.ultCharge = Math.min(100, this.ultCharge + amount);
          if (prev < 100 && this.ultCharge >= 100) {
            this.showBanner('DUAL LASER READY // PRESS Q', 1.8);
          }
        }
      },
      onPlayerHit: (damage) => this.applyDamage(damage),
      onWaveChange: (wave) => {
        this.wave = wave;
        this.showBanner(`WAVE ${String(wave).padStart(2, '0')}`, 2.1);
      },
      onBanner: (text, duration) => this.showBanner(text, duration),
      onBossAlertAudio: () => this.audio.playBossAlert(),
      onShake: (amount) => {
        this.shakeTrauma = Math.min(1, this.shakeTrauma + amount);
      },
      onHitMarker: () => {
        this.hitMarker = 1.0;
        this.audio.playHit();
      },
      onExplosionAudio: (distanceScale) => this.audio.playExplosion(distanceScale),
      onEnemyLaserAudio: () => this.audio.playEnemyLaser(),
    });

    this.hud = new HudController({
      onPlay: () => this.startLaunchSequence(),
      onRestart: () => this.restartInstant(),
      onToggleMute: () => this.audio.toggleMute(),
    });

    this.hudState = {
      phase: 'start',
      speedKmh: 0,
      altitudeM: TUNNEL_CENTER_Y,
      armor: 100,
      reactor: 100,
      ultCharge: 0,
      ultActive: false,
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
      ],
      bossActive: false,
      bossTurbinesAlive: 0,
      bossHpRatio: 0,
      reticleX: this.width * 0.5,
      reticleY: this.height * 0.5,
      lockedTarget: false,
      lockX: 0,
      lockY: 0,
      hitMarker: 0,
      damageFlash: 0,
      bannerText: '',
      bannerAlpha: 0,
    };

    this.bindEvents();
    this.hud.update(this.hudState);

    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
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
  }

  private handleResize = (): void => {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio, 2);

    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height);

    this.composer.setPixelRatio(dpr);
    this.composer.setSize(this.width, this.height);
    this.bloomPass.resolution.set(this.width, this.height);
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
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

    if (this.phase === 'start' && (code === 'Enter' || code === 'Space')) {
      this.startLaunchSequence();
    } else if (this.phase === 'gameover' && (code === 'KeyR' || code === 'Enter' || code === 'Space')) {
      this.restartInstant();
    } else if (this.phase === 'playing' && code === 'KeyQ') {
      this.tryActivateUltimate();
    } else if (code === 'KeyM') {
      const muted = this.audio.toggleMute();
      const icon = document.getElementById('mute-icon');
      if (icon) icon.textContent = muted ? 'OFF' : 'SND';
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    this.mouseNdcX = (e.clientX / Math.max(1, this.width)) * 2 - 1;
    this.mouseNdcY = -((e.clientY / Math.max(1, this.height)) * 2 - 1);
  };

  private handleMouseDown = (e: MouseEvent): void => {
    this.audio.unlock();
    if (e.button === 0) {
      this.mouseDown = true;
    } else if (e.button === 2) {
      this.rightMouseDown = true;
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseDown = false;
    } else if (e.button === 2) {
      this.rightMouseDown = false;
    }
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.mouseDown = false;
    this.rightMouseDown = false;
  };

  public startLaunchSequence(): void {
    if (this.phase !== 'start') return;
    this.audio.unlock();
    this.audio.playLaunchIgnition();

    this.phase = 'launching';
    this.launchTime = 0;
    this.playerPos.set(0, TUNNEL_CENTER_Y - 1.3, 2);
    this.vx = 0;
    this.vy = 0;
    this.forwardSpeed = 0;
    this.suit.root.position.copy(this.playerPos);
    this.suit.resetContrails();
    this.tunnel.reset();
    this.env.resetBridgesPassed();
    this.resetStats();
  }

  public restartInstant(): void {
    this.audio.unlock();
    this.phase = 'playing';
    this.tunnel.group.visible = false;
    this.playerPos.set(0, 28, 0);
    this.vx = 0;
    this.vy = 0;
    this.forwardSpeed = 105;
    this.currentFov = 72;
    this.suit.root.position.copy(this.playerPos);
    this.suit.resetContrails();
    this.env.resetBridgesPassed();
    this.resetStats();
    this.combat.reset();
    this.showBanner('WAVE 01', 1.9);
  }

  private resetStats(): void {
    this.armor = 100;
    this.reactor = 100;
    this.overheated = false;
    this.afterburnerActive = false;
    this.prevAfterburner = false;
    this.sonicBoomCooldown = 0;
    this.missileScanning = false;
    this.missileScanTimer = 0;
    this.missileLocks.length = 0;
    this.ultCharge = 0;
    this.ultActive = false;
    this.ultTime = 0;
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

  private tryActivateUltimate(): void {
    if (this.ultActive || this.ultCharge < 100) return;
    this.audio.unlock();
    this.ultActive = true;
    this.ultTime = 0;
    this.ultCharge = 0;
    this.missileScanning = false;
    this.missileLocks.length = 0;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.45);
    this.audio.playUltimateSweep();
    this.showBanner('DUAL-LASER SWEEP ENGAGED', 1.5);
  }

  private releaseMissileSalvo(): void {
    if (this.missileLocks.length === 0) return;

    const maxAffordable = Math.max(1, Math.floor(this.reactor / MISSILE_REACTOR_COST));
    const count = Math.min(this.missileLocks.length, maxAffordable);

    for (let i = 0; i < count; i++) {
      const target = this.missileLocks[i];
      const side: 'left' | 'right' = i % 2 === 0 ? 'left' : 'right';
      const sideSign = side === 'left' ? -1 : 1;
      const tier = Math.floor(i / 2);

      this.suit.getShoulderPodWorldPosition(side, this.podOrigin);
      this.missileLaunchVel.set(
        sideSign * (24 + tier * 14),
        18 + tier * 11,
        -52
      );
      this.combat.fireHomingMissile(this.podOrigin, this.missileLaunchVel, target);
    }

    this.reactor = Math.max(0, this.reactor - count * MISSILE_REACTOR_COST);
    this.audio.playMissileLaunch(count);
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.16);
    this.missileLocks.length = 0;
  }

  private showBanner(text: string, duration: number): void {
    this.bannerText = text;
    this.bannerTimer = duration;
  }

  private applyDamage(amount: number): void {
    if (this.phase !== 'playing' || this.ultActive) return;
    this.armor = Math.max(0, this.armor - amount);
    this.damageFlash = 0.85;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.52);
    this.combo = Math.max(1, this.combo - 1);
    this.audio.playDamage();

    if (this.armor <= 0) {
      this.triggerGameOver();
    }
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.afterburnerActive = false;
    this.ultActive = false;
    this.missileScanning = false;
    this.missileLocks.length = 0;
    this.combat.spawnExplosion(this.playerPos.x, this.playerPos.y, this.playerPos.z, 1.8);
    this.audio.playExplosion(1.0);
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(Math.floor(this.bestScore)));
    } catch {
      // ignore storage errors
    }
  }

  private loop = (timestamp: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (timestamp - this.lastTimestamp) * 0.001;
    this.lastTimestamp = timestamp;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    // Decay HUD/juice timers
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.9);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 4.8);
    this.sonicBoomCooldown = Math.max(0, this.sonicBoomCooldown - dt);
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    }

    let lockedTarget = false;
    let lockX = 0;
    let lockY = 0;

    if (this.phase === 'start') {
      this.updateStartPhase(dt);
    } else if (this.phase === 'launching') {
      this.updateLaunchPhase(dt);
    } else if (this.phase === 'playing') {
      const lockInfo = this.updatePlayingPhase(dt);
      lockedTarget = lockInfo.locked;
      lockX = lockInfo.screenX;
      lockY = lockInfo.screenY;
    } else {
      this.forwardSpeed = THREE.MathUtils.lerp(this.forwardSpeed, 22, dt * 1.8);
      this.env.update(dt, this.forwardSpeed);
      this.combat.update(dt, this.playerPos, false);
      this.camTargetPos.set(Math.sin(this.elapsed * 0.35) * 14, 24, 22);
      this.camera.position.lerp(this.camTargetPos, dt * 2.2);
      this.camLookAt.set(0, 14, -90);
      this.camera.lookAt(this.camLookAt);
      this.audio.updateEngine(0.1, false, false);
    }

    // Render with selective bloom
    this.composer.render();

    // Update HUD state
    const bannerAlpha =
      this.bannerTimer <= 0
        ? 0
        : this.bannerTimer > 0.4
          ? Math.min(1, this.bannerTimer)
          : this.bannerTimer / 0.4;

    const bossStatus = this.combat.getBossStatus();

    this.hudState.phase = this.phase;
    this.hudState.speedKmh = this.forwardSpeed * 5.2 + (this.afterburnerActive ? 460 : 0);
    this.hudState.altitudeM = Math.max(0, this.playerPos.y);
    this.hudState.armor = this.armor;
    this.hudState.reactor = this.reactor;
    this.hudState.ultCharge = this.ultActive ? (1 - this.ultTime / ULT_DURATION) * 100 : this.ultCharge;
    this.hudState.ultActive = this.ultActive;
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
    this.hudState.lockedTarget = lockedTarget;
    this.hudState.lockX = lockX;
    this.hudState.lockY = lockY;
    this.hudState.hitMarker = this.hitMarker;
    this.hudState.damageFlash = this.damageFlash;
    this.hudState.bannerText = this.bannerText;
    this.hudState.bannerAlpha = bannerAlpha;

    this.hud.update(this.hudState);
  };

  private updateStartPhase(dt: number): void {
    this.forwardSpeed = 16;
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

    let tunnelScroll = 0;
    let targetFov = 58;

    if (p < 0.32) {
      const k = p / 0.32;
      this.forwardSpeed = 18 + k * 25;
      tunnelScroll = 0;
      targetFov = 56 - k * 4;
      this.shakeTrauma = Math.max(this.shakeTrauma, 0.14 + k * 0.24);
      this.combat.spawnLaunchExhaust(this.playerPos.x, this.playerPos.y - 0.8, this.playerPos.z, 2);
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
      this.combat.spawnLaunchExhaust(this.playerPos.x, this.playerPos.y, this.playerPos.z, 3);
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
    this.combat.update(dt, this.playerPos, false);
    this.audio.updateEngine(Math.min(1, this.forwardSpeed / 180), p >= 0.32 && p < 0.78, true);

    if (p >= 1) {
      this.phase = 'playing';
      this.playerPos.set(0, TUNNEL_CENTER_Y - 1.3, 0);
      this.combat.reset();
      this.combat.startWave1();
    }
  }

  private updatePlayingPhase(dt: number): { locked: boolean; screenX: number; screenY: number } {
    // Advance Dual-Laser Sweep Ultimate timer & cinematic slow-mo time scale
    let ultProgress = 0;
    let timeScale = 1.0;
    if (this.ultActive) {
      this.ultTime += dt;
      ultProgress = Math.min(1, this.ultTime / ULT_DURATION);
      timeScale = 0.32; // Cinematic slow-mo during the 1.5s hover spin sweep
      this.shakeTrauma = Math.max(this.shakeTrauma, 0.28);
      if (this.ultTime >= ULT_DURATION) {
        this.ultActive = false;
        ultProgress = 0;
      }
    }

    const worldDt = dt * timeScale;

    // Combo decay timer
    if (this.combo > 1) {
      this.comboTimer -= worldDt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
      }
    }

    // 1. Flight Controls (W/S altitude/pitch, A/D strafe/bank, Shift supersonic afterburner)
    let moveX = 0;
    let moveY = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY -= 1;

    const shiftHeld = !this.ultActive && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    if (shiftHeld && !this.overheated && this.reactor > 1) {
      this.afterburnerActive = true;
      this.reactor = Math.max(0, this.reactor - 28 * dt);
      if (this.reactor <= 0) {
        this.overheated = true;
        this.afterburnerActive = false;
      }
    } else {
      this.afterburnerActive = false;
      this.reactor = Math.min(100, this.reactor + 22 * dt);
      if (this.overheated && this.reactor >= 24) {
        this.overheated = false;
      }
    }

    // Sonic boom thump on Shift boost ignition
    if (this.afterburnerActive && !this.prevAfterburner && this.sonicBoomCooldown <= 0) {
      this.audio.playSonicBoom();
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.22);
      this.sonicBoomCooldown = 0.7;
    }
    this.prevAfterburner = this.afterburnerActive;

    const agility = this.afterburnerActive ? 1.24 : this.ultActive ? 0.45 : 1.0;
    const targetVx = moveX * 52 * agility;
    const targetVy = moveY * 42 * agility;
    const accel = Math.min(1, dt * 8.5);
    this.vx += (targetVx - this.vx) * accel;
    this.vy += (targetVy - this.vy) * accel;

    this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x + this.vx * dt, -CANYON_HALF_WIDTH, CANYON_HALF_WIDTH);
    this.playerPos.y = THREE.MathUtils.clamp(this.playerPos.y + this.vy * dt, MIN_ALT_Y, MAX_ALT_Y);
    this.playerPos.z = THREE.MathUtils.lerp(this.playerPos.z, this.afterburnerActive ? -2.2 : 0, dt * 5);

    const targetForward = this.ultActive ? 30 : this.afterburnerActive ? 196 : 74;
    this.forwardSpeed = THREE.MathUtils.lerp(this.forwardSpeed, targetForward, Math.min(1, dt * 4.8));

    // Smooth FOV surge (65 -> 86 on Shift, cinematic 76 during Dual-Laser Sweep)
    const targetFov = this.ultActive ? 76 : this.afterburnerActive ? 86 : 65;
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 5.8));
    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();

    // Update suit & world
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
      ultProgress
    );
    this.env.update(worldDt, this.forwardSpeed);
    if (this.tunnel.group.visible) {
      this.tunnel.update(worldDt, 1, false, this.forwardSpeed * 1.15);
    }

    // Water skim spray when flying low over the river
    if (this.playerPos.y < 8.5) {
      this.sprayTimer -= dt;
      if (this.sprayTimer <= 0) {
        this.combat.spawnWaterSpray(this.playerPos.x, this.playerPos.z, this.forwardSpeed);
        this.sprayTimer = this.afterburnerActive ? 0.03 : 0.06;
      }
    }

    // Bridge underpass bonus & deck collision check
    const bridges = this.env.getBridges();
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      if (br.z > -br.halfDepth - 1.5 && br.z < br.halfDepth + 1.5) {
        if (Math.abs(this.playerPos.y - br.deckY) < 2.2) {
          this.playerPos.y = this.playerPos.y < br.deckY ? br.deckY - 2.6 : br.deckY + 2.6;
          this.applyDamage(12);
        }
      }
      if (!br.passed && br.z > 2) {
        br.passed = true;
        if (this.playerPos.y < br.deckY - 1.8) {
          this.score += 150 * this.combo;
          if (this.score > this.bestScore) this.bestScore = this.score;
          this.showBanner(`LOW PASS +${150 * this.combo}`, 1.25);
          this.audio.playUnderpass();
        }
      }
    }

    // Smooth follow camera (widens cinematically during Dual-Laser Ultimate)
    const ultCamOffsetX = this.ultActive ? Math.sin(ultProgress * Math.PI) * 3.2 : 0;
    const desiredCamX = this.playerPos.x * 0.72 + this.mouseNdcX * 1.8 + ultCamOffsetX;
    const desiredCamY = this.playerPos.y + (this.ultActive ? 3.4 : 2.65) + this.mouseNdcY * 1.1;
    const desiredCamZ = this.ultActive ? 14.4 : this.afterburnerActive ? 10.6 : 11.4;

    this.camTargetPos.set(desiredCamX, Math.max(3.4, desiredCamY), desiredCamZ);
    this.camera.position.lerp(this.camTargetPos, Math.min(1, dt * 7.8));

    const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.72 + (this.afterburnerActive ? 0.055 : 0);
    if (shakeMag > 0.002) {
      this.camera.position.x += (Math.random() - 0.5) * shakeMag;
      this.camera.position.y += (Math.random() - 0.5) * shakeMag;
    }

    this.camLookAt.set(
      this.playerPos.x * 0.65 + this.mouseNdcX * 26,
      this.playerPos.y + 1.0 + this.mouseNdcY * 16,
      -120
    );
    this.camera.lookAt(this.camLookAt);
    this.camera.rotation.z += THREE.MathUtils.clamp(-this.vx * 0.0024, -0.13, 0.13);

    // 2. Shoulder Homing Multi-Missile Pod (Hold Right-Click or E)
    const wantMissileScan = !this.ultActive && (this.rightMouseDown || this.keys.has('KeyE'));
    if (wantMissileScan && this.reactor >= MISSILE_REACTOR_COST) {
      if (!this.missileScanning) {
        this.missileScanning = true;
        this.missileScanTimer = 0;
      }
      this.missileScanTimer -= dt;
      const maxLocks = Math.min(4, Math.floor(this.reactor / MISSILE_REACTOR_COST));
      if (this.missileScanTimer <= 0 && this.missileLocks.length < maxLocks) {
        const nextLock = this.combat.acquireNextMissileLock(this.camera, this.missileLocks);
        if (nextLock) {
          this.missileLocks.push(nextLock);
          this.audio.playMissileLock(this.missileLocks.length - 1);
          this.missileScanTimer = 0.15;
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

    // 3. Dual-Laser Sweep Hit Detection
    if (this.ultActive) {
      this.suit.root.updateMatrixWorld(true);
      this.suit.getUltBeamRays(this.beamOriginL, this.beamDirL, this.beamOriginR, this.beamDirR);
      this.combat.applyUltimateSweep(dt, this.beamOriginL, this.beamDirL, this.beamOriginR, this.beamDirR);
    }

    // 4. Dynamic 3D Aim Reticle & Forgiving Target Lock
    this.pointerVec.set(this.mouseNdcX, this.mouseNdcY);
    this.raycaster.setFromCamera(this.pointerVec, this.camera);
    const lockInfo = this.combat.findAimLock(
      this.raycaster.ray.origin,
      this.raycaster.ray.direction,
      this.camera,
      this.width,
      this.height,
      this.aimPoint
    );

    // 5. Primary Repulsor Firing (Left-Click or Space)
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    const firing = !this.ultActive && (this.mouseDown || this.keys.has('Space'));
    if (firing && this.fireCooldown <= 0) {
      const side = this.nextPalm;
      this.nextPalm = side === 'left' ? 'right' : 'left';
      this.suit.getPalmWorldPosition(side, this.palmOrigin);
      this.suit.triggerFireRecoil(side);
      this.combat.firePlayerBolt(this.palmOrigin, this.aimPoint);
      this.audio.playRepulsor();
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.045);
      this.fireCooldown = 0.115;
    }

    this.combat.update(worldDt, this.playerPos, true);
    this.audio.updateEngine(Math.min(1, this.forwardSpeed / 180), this.afterburnerActive, true);

    return lockInfo;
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
    this.audio.dispose();
    this.renderTarget.dispose();
    this.renderer.dispose();
  }
}
