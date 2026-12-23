import * as THREE from 'three';
import { GameEngine } from './GameEngine';
import { createDemoRecorder, DemoRecorderSink, DemoRecording } from './DemoRecorder';
import { DemoFrameHooks } from './types';

export const DEMO_DURATION = 20.0;
export const DEMO_WIDTH = 1280;
export const DEMO_HEIGHT = 720;
const DEMO_FPS = 60;
const LETTERBOX_H = 43; // ~6% top & bottom cinemascope bars

interface ActCaption {
  start: number;
  end: number;
  text: string;
}

const CAPTIONS: ActCaption[] = [
  { start: 0.4, end: 2.4, text: 'IGNITION // LAUNCH BAY 07' },
  { start: 3.0, end: 5.6, text: 'LOW-ALTITUDE INTERCEPT' },
  { start: 6.1, end: 9.6, text: 'MICRO-MISSILE SALVO' },
  { start: 10.1, end: 14.4, text: 'MK-XII OVERDRIVE // UNIBEAM' },
];

type ShotId = 1 | 2 | 3 | 4 | 5 | 6;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function getShotId(t: number): ShotId {
  if (t < 2.6) return 1;
  if (t < 5.8) return 2;
  if (t < 9.8) return 3;
  if (t < 14.6) return 4;
  if (t < 17.5) return 5;
  return 6;
}

export interface DemoOptions {
  record: boolean;
}

export class DemoDirector {
  private readonly engine: GameEngine;
  private readonly autoRecord: boolean;
  private readonly compositeCanvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly titleCanvas: HTMLCanvasElement;
  private readonly titleCtx: CanvasRenderingContext2D | null;
  private readonly uiRoot: HTMLDivElement;
  private readonly statusEl: HTMLSpanElement;
  private readonly downloadBtn: HTMLButtonElement;
  private readonly actionBtn: HTMLButtonElement;

  private elapsed = 0;
  private frameIndex = 0;
  private finished = false;
  private recording = false;
  private lastRecording: DemoRecording | null = null;
  private lastObjectUrl: string | null = null;
  private sink: DemoRecorderSink | null = null;
  private disposed = false;

  // One-shot cue flags per run
  private lastShot: ShotId = 1;
  private spawnedShot2Drones = false;
  private rolledShot2 = false;
  private spawnedShot3Cluster = false;
  private firedShot3Salvo = false;
  private startedShot4 = false;
  private firedUnibeam = false;
  private clearedShot5 = false;

  // Reusable scratch objects (zero per-frame allocations)
  private readonly aimScratch = new THREE.Vector3();
  private readonly bossScratch = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredCamLook = new THREE.Vector3();
  private readonly projScratch = new THREE.Vector3();
  private readonly enemyPositions: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());
  private readonly lockCount = 6;

  private readonly hooks: DemoFrameHooks;

  constructor(engine: GameEngine, options: DemoOptions) {
    this.engine = engine;
    this.autoRecord = options.record;

    this.compositeCanvas = document.createElement('canvas');
    this.compositeCanvas.width = DEMO_WIDTH;
    this.compositeCanvas.height = DEMO_HEIGHT;
    this.compositeCanvas.className = 'demo-canvas';
    const ctx = this.compositeCanvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not create 2D compositor canvas for demo mode.');
    }
    this.ctx = ctx;

    this.titleCanvas = document.createElement('canvas');
    this.titleCanvas.width = 720;
    this.titleCanvas.height = 160;
    this.titleCtx = this.titleCanvas.getContext('2d');

    // Minimal floating control bar (outside the recorded canvas)
    this.uiRoot = document.createElement('div');
    this.uiRoot.className = 'demo-bar';

    this.statusEl = document.createElement('span');
    this.statusEl.className = 'demo-status tabular';
    this.statusEl.textContent = 'DEMO 00.0 / 20.0s';

    this.downloadBtn = document.createElement('button');
    this.downloadBtn.type = 'button';
    this.downloadBtn.className = 'demo-btn demo-btn-primary';
    this.downloadBtn.textContent = 'Download MP4';
    this.downloadBtn.disabled = true;
    this.downloadBtn.addEventListener('click', () => this.triggerDownload());

    this.actionBtn = document.createElement('button');
    this.actionBtn.type = 'button';
    this.actionBtn.className = 'demo-btn';
    this.actionBtn.textContent = this.autoRecord ? 'Record Again' : 'Replay';
    this.actionBtn.addEventListener('click', () => {
      void this.restart(this.autoRecord || !this.lastRecording ? this.autoRecord : false);
    });

    const recordBtn = document.createElement('button');
    recordBtn.type = 'button';
    recordBtn.className = 'demo-btn';
    recordBtn.textContent = 'Record MP4';
    recordBtn.addEventListener('click', () => {
      void this.restart(true);
    });

    const exitLink = document.createElement('a');
    exitLink.className = 'demo-btn demo-link';
    exitLink.href = window.location.pathname;
    exitLink.textContent = 'Exit';

    this.uiRoot.append(this.statusEl, this.downloadBtn);
    if (!this.autoRecord) this.uiRoot.appendChild(recordBtn);
    this.uiRoot.append(this.actionBtn, exitLink);

    document.body.classList.add('demo-active');
    document.body.append(this.compositeCanvas, this.uiRoot);

    this.hooks = {
      beginFrame: (realDt: number): number => this.beginFrame(realDt),
      afterUpdate: (): void => this.afterUpdate(),
      afterRender: (): void => this.afterRender(),
    };
  }

  public async start(): Promise<void> {
    this.engine.setDemoHooks(this.hooks);
    await this.restart(this.autoRecord);
  }

  private resetCues(): void {
    this.elapsed = 0;
    this.frameIndex = 0;
    this.finished = false;
    this.lastShot = 1;
    this.spawnedShot2Drones = false;
    this.rolledShot2 = false;
    this.spawnedShot3Cluster = false;
    this.firedShot3Salvo = false;
    this.startedShot4 = false;
    this.firedUnibeam = false;
    this.clearedShot5 = false;
  }

  private async restart(shouldRecord: boolean): Promise<void> {
    if (this.disposed) return;

    this.disposeSink();
    this.resetCues();
    this.recording = false;

    if (shouldRecord) {
      this.downloadBtn.disabled = true;
      try {
        const audioStream = this.engine.getAudio().getCaptureStream();
        this.sink = await createDemoRecorder(this.compositeCanvas, DEMO_FPS, audioStream);
        this.sink.start();
        this.recording = true;
      } catch (err) {
        console.warn('Demo recording unavailable:', err);
        this.statusEl.textContent = 'REC UNAVAILABLE';
      }
    }

    this.engine.demoRestart();
    const view = this.engine.getDemoView();
    this.camPos.set(0, view.playerPos.y + 0.9, view.playerPos.z + 11.8);
    this.camLook.set(0, view.playerPos.y + 0.5, view.playerPos.z - 60);
    this.updateStatusText();
  }

  private beginFrame(realDt: number): number {
    if (this.finished) {
      return 0.0001;
    }

    const frameDt = this.sink?.fixedStep ? 1 / DEMO_FPS : Math.min(Math.max(realDt, 0.001), 0.05);
    this.elapsed += frameDt;
    const t = this.elapsed;

    // Bullet-time & impact hit-stop timebase (works identically in live preview AND 60fps MP4)
    let timeScale = 1.0;
    if (t >= 7.6 && t < 8.6) {
      const enter = smoothstep(7.6, 7.78, t);
      const exit = 1 - smoothstep(8.46, 8.6, t);
      timeScale = THREE.MathUtils.lerp(1.0, 0.35, Math.min(enter, exit));
    } else if (t >= 8.6 && t < 8.645) {
      timeScale = 0.05;
    }

    const simDt = Math.max(0.0001, frameDt * timeScale);

    // Choreographed controls
    let targetX: number | undefined;
    let targetY: number | undefined;
    let hoverPose = 0;
    let pitchOffset = 0;
    let speedOverride: number | undefined;
    let boost = false;
    let fire = false;
    let aim: THREE.Vector3 | null = null;

    const view = this.engine.getDemoView();
    const p = view.playerPos;

    // SHOT 1 (0.0 – 2.6s): SYMMETRICAL TUNNEL LAUNCH & SKYLINE BURST
    if (t < 2.6) {
      targetX = 0;
      targetY = 26.5;
      boost = t > 1.8;
    }
    // SHOT 2 (2.6 – 5.8s): VERTICAL DIVE & UNDER-BRIDGE RIVER SKIM
    else if (t < 5.8) {
      if (t < 3.8) {
        const u = easeInOutCubic((t - 2.6) / 1.2);
        targetX = THREE.MathUtils.lerp(0, -4.0, u);
        targetY = THREE.MathUtils.lerp(26.5, 7.4, u);
        pitchOffset = -0.34 * Math.sin(u * Math.PI);
        boost = true;
      } else if (t < 5.2) {
        const u = (t - 3.8) / 1.4;
        targetX = -4.0 + Math.sin(u * Math.PI * 1.15) * 9.0;
        targetY = 7.4;
        boost = true;
      } else {
        const u = easeOutCubic((t - 5.2) / 0.6);
        targetX = THREE.MathUtils.lerp(4.0, 0, u);
        targetY = THREE.MathUtils.lerp(7.4, 22.0, u);
        pitchOffset = 0.28 * Math.sin(u * Math.PI);
        boost = true;
      }

      if (t >= 3.9 && !this.spawnedShot2Drones) {
        this.spawnedShot2Drones = true;
        this.engine.demoSpawnEnemy('drone', -6, 12.0, -52, -52, true);
        this.engine.demoSpawnEnemy('drone', 0, 14.0, -64, -64, true);
        this.engine.demoSpawnEnemy('drone', 7, 12.5, -76, -76, true);
      }

      if (t >= 4.95 && !this.rolledShot2) {
        this.rolledShot2 = true;
        this.engine.demoBarrelRoll(1);
      }

      fire = t >= 4.05 && t <= 5.55;
      if (this.engine.demoGetNearestEnemy(this.aimScratch)) {
        aim = this.aimScratch;
      } else {
        this.aimScratch.set(p.x * 0.4, Math.max(8, p.y + 1), p.z - 80);
        aim = this.aimScratch;
      }
    }
    // SHOT 3 (5.8 – 9.8s): SUPERSONIC CANYON WHIP & BULLET-TIME MISSILE SALVO
    else if (t < 9.8) {
      if (!this.spawnedShot3Cluster && t >= 5.85) {
        this.spawnedShot3Cluster = true;
        const cluster: [number, number, number][] = [
          [-13, 28, -62],
          [-8, 33, -74],
          [-2, 26, -56],
          [3, 32, -80],
          [9, 25, -66],
          [13, 30, -76],
        ];
        for (let i = 0; i < cluster.length; i++) {
          const [x, y, z] = cluster[i];
          this.engine.demoSpawnEnemy('drone', x, y, z, z, true);
        }
      }

      if (t >= 6.9 && !this.firedShot3Salvo) {
        this.firedShot3Salvo = true;
        this.engine.demoFireSalvoAtActive(this.lockCount);
      }

      const u = (t - 5.8) / 4.0;
      targetX = Math.sin(u * Math.PI * 2.0) * 11.0;
      targetY = THREE.MathUtils.lerp(22.0, 29.0, easeOutCubic(Math.min(1, (t - 5.8) / 1.4)));
      boost = t < 7.5 || t > 8.6;
      fire = false;

      if (this.engine.demoGetNearestEnemy(this.aimScratch)) {
        aim = this.aimScratch;
      } else {
        this.aimScratch.set(0, 28, p.z - 80);
        aim = this.aimScratch;
      }
    }
    // SHOT 4 (9.8 – 14.6s): MK-XII EVOLUTION & UNIBEAM VS. CARRIER
    else if (t < 14.6) {
      if (!this.startedShot4) {
        this.startedShot4 = true;
        this.engine.demoClearEnemies();
        this.engine.demoSpawnBoss(0.86);
        this.engine.demoEvolve(3);
      }

      if (t >= 11.2 && t < 12.0) {
        this.engine.demoSetReactorChargeVisual((t - 11.2) / 0.8);
      }

      if (t >= 12.0 && !this.firedUnibeam) {
        this.firedUnibeam = true;
        this.engine.demoFireUltimate(2.65);
      }

      targetX = 0;
      targetY = 26;
      boost = false;
      speedOverride = 38;

      if (this.engine.demoGetBossPosition(this.bossScratch)) {
        this.aimScratch.set(this.bossScratch.x, this.bossScratch.y + 3.0, this.bossScratch.z);
        aim = this.aimScratch;
      } else {
        this.aimScratch.set(0, 38, -108);
        aim = this.aimScratch;
      }
    }
    // SHOT 5 (14.6 – 17.5s): VERTICAL CLIMB & ICONIC SKYLINE HOVER
    else if (t < 17.5) {
      if (!this.clearedShot5) {
        this.clearedShot5 = true;
        this.engine.demoClearEnemies();
      }

      if (t < 15.6) {
        const u = easeInOutCubic((t - 14.6) / 1.0);
        targetX = 0;
        targetY = THREE.MathUtils.lerp(26, 58, u);
        pitchOffset = 0.72 * Math.sin(u * Math.PI * 0.85);
        hoverPose = 0;
        boost = true;
        speedOverride = THREE.MathUtils.lerp(56, 36, u);
      } else {
        const u = smoothstep(15.6, 16.25, t);
        targetX = 0;
        targetY = 60;
        pitchOffset = 0;
        hoverPose = u;
        boost = false;
        speedOverride = THREE.MathUtils.lerp(36, 14, u);
      }
    }
    // SHOT 6 (17.5 – 20.0s): HARD-CUT TITLE SLAM
    else {
      targetX = 0;
      targetY = 60;
      hoverPose = 1;
      boost = false;
      speedOverride = 10;
    }

    this.engine.demoSetInput({
      moveX: 0,
      moveY: 0,
      boost,
      fire,
      salvo: false,
      aim,
      targetX,
      targetY,
      hoverPose,
      pitchOffset,
      speedOverride,
    });

    return simDt;
  }

  private afterUpdate(): void {
    const view = this.engine.getDemoView();
    const cam = view.camera;
    const p = view.playerPos;
    const t = this.elapsed;
    const shot = getShotId(t);
    const isCut = shot !== this.lastShot;
    this.lastShot = shot;

    let camRoll = 0;
    let fov = 64;
    let shakeMult = 1.0;

    // SHOT 1 (0.0 – 2.6s): Symmetrical dead-center tunnel launch & skyline burst
    if (shot === 1) {
      if (t < 0.4) {
        const u = easeInOutCubic(t / 0.4);
        this.desiredCamPos.set(0, p.y + 0.9, p.z + THREE.MathUtils.lerp(11.8, 10.4, u));
        fov = 54;
      } else {
        const u = easeOutCubic((t - 0.4) / 2.2);
        this.desiredCamPos.set(0, p.y + THREE.MathUtils.lerp(0.9, 1.55, u), p.z + THREE.MathUtils.lerp(10.4, 11.8, u));
        fov = THREE.MathUtils.lerp(54, 78, u);
      }
      this.desiredCamLook.set(0, p.y + 0.55, p.z - 80);
      shakeMult = 0.5;
    }
    // SHOT 2 (2.6 – 5.8s): Steep dive & under-bridge river skim with dutch banking
    else if (shot === 2) {
      if (t < 3.8) {
        const u = easeInOutCubic((t - 2.6) / 1.2);
        this.desiredCamPos.set(
          p.x + THREE.MathUtils.lerp(1.4, -2.4, u),
          p.y + THREE.MathUtils.lerp(3.6, 2.2, u),
          p.z + THREE.MathUtils.lerp(11.8, 10.8, u)
        );
        this.desiredCamLook.set(p.x * 0.7, p.y - 0.6, p.z - 34);
        camRoll = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(0, -11, u));
        fov = THREE.MathUtils.lerp(72, 76, u);
      } else if (t < 5.2) {
        const u = (t - 3.8) / 1.4;
        const offsetX = Math.sin(u * Math.PI * 1.15) * -2.6;
        this.desiredCamPos.set(p.x + offsetX, Math.max(9.2, p.y + 2.2), p.z + 10.6);
        this.desiredCamLook.set(p.x * 0.65, p.y + 1.0, p.z - 40);
        camRoll = THREE.MathUtils.degToRad(Math.cos(u * Math.PI * 1.25) * 12);
        fov = 78;
      } else {
        const u = easeOutCubic((t - 5.2) / 0.6);
        this.desiredCamPos.set(
          p.x + THREE.MathUtils.lerp(-2.2, 2.0, u),
          p.y + THREE.MathUtils.lerp(2.2, 2.8, u),
          p.z + THREE.MathUtils.lerp(10.6, 11.8, u)
        );
        this.desiredCamLook.set(p.x * 0.6, p.y + 1.8, p.z - 44);
        camRoll = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(-8, 4, u));
        fov = THREE.MathUtils.lerp(78, 70, u);
      }
    }
    // SHOT 3 (5.8 – 9.8s): Canyon whip & 3/4 side-whip bullet-time missile salvo
    else if (shot === 3) {
      if (t < 7.6) {
        const u = (t - 5.8) / 1.8;
        this.desiredCamPos.set(
          p.x + THREE.MathUtils.lerp(4.2, 7.2, smoothstep(0, 1, u)),
          p.y + 2.2,
          p.z + 11.2
        );
        this.desiredCamLook.set(p.x * 0.35, p.y + 0.8, p.z - 48);
        camRoll = THREE.MathUtils.degToRad(Math.sin(u * Math.PI) * -6);
        fov = 68;
      } else if (t < 8.6) {
        // Bullet-time 3/4 side-whip sweep framing BOTH banking suit & missile arcs/explosions
        const u = easeInOutCubic((t - 7.6) / 1.0);
        const sideX = THREE.MathUtils.lerp(8.4, -7.8, u);
        this.desiredCamPos.set(p.x + sideX, p.y + 2.4 - u * 0.7, p.z + THREE.MathUtils.lerp(9.6, 11.6, u));
        this.desiredCamLook.set(p.x * 0.25, p.y + 1.4, p.z - 50);
        camRoll = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(-5, 5, u));
        fov = 64;
      } else {
        const u = smoothstep(8.6, 9.8, t);
        const impactPunch = Math.exp(-Math.pow((t - 8.68) / 0.14, 2)) * 10;
        this.desiredCamPos.set(p.x - 5.2 + u * 2.4, p.y + 1.9, p.z + 11.8);
        this.desiredCamLook.set(p.x * 0.35, p.y + 1.2, p.z - 54);
        camRoll = THREE.MathUtils.degToRad((1 - u) * 4);
        fov = 64 + impactPunch;
      }
    }
    // SHOT 4 (9.8 – 14.6s): 120° whip-orbit into MK-XII + over-the-shoulder Unibeam climax
    else if (shot === 4) {
      if (t < 11.2) {
        const u = easeInOutCubic((t - 9.8) / 1.4);
        // Fast heroic 120° whip-orbit from front-left around to rear-right
        const angle = THREE.MathUtils.lerp(Math.PI * 0.68, -0.30, u);
        const radius = THREE.MathUtils.lerp(8.2, 9.2, u);
        this.desiredCamPos.set(
          p.x + Math.sin(angle) * radius,
          p.y + THREE.MathUtils.lerp(1.4, 1.2, u),
          p.z + Math.cos(angle) * radius
        );
        this.desiredCamLook.set(p.x, p.y + 0.55, p.z - 1.5);
        fov = THREE.MathUtils.lerp(60, 66, u);
      } else if (t < 12.0) {
        // Iconic over-the-right-shoulder anticipation push-in
        const u = easeInOutCubic((t - 11.2) / 0.8);
        this.desiredCamPos.set(p.x + 2.7, p.y + 1.1, p.z + THREE.MathUtils.lerp(8.8, 7.6, u));
        if (this.engine.demoGetBossPosition(this.bossScratch)) {
          this.desiredCamLook.set(
            THREE.MathUtils.lerp(p.x - 0.5, this.bossScratch.x, 0.58),
            THREE.MathUtils.lerp(p.y + 0.7, this.bossScratch.y + 3.0, 0.55),
            THREE.MathUtils.lerp(p.z - 20, this.bossScratch.z, 0.6)
          );
        } else {
          this.desiredCamLook.set(0, p.y + 3, p.z - 90);
        }
        fov = THREE.MathUtils.lerp(66, 56, u);
      } else {
        // Unibeam climax: 3-point hero composition (MK-XII left-center -> beam lane -> Carrier core)
        const u = smoothstep(12.0, 14.6, t);
        const rumbleX = Math.sin(t * 48) * 0.08;
        const rumbleY = Math.cos(t * 59) * 0.07;
        this.desiredCamPos.set(
          p.x + 2.9 + u * 0.65 + rumbleX,
          p.y + 0.85 - u * 0.25 + rumbleY,
          p.z + 8.6 + u * 1.1
        );
        if (this.engine.demoGetBossPosition(this.bossScratch)) {
          this.desiredCamLook.set(
            THREE.MathUtils.lerp(p.x - 0.7, this.bossScratch.x, 0.56),
            THREE.MathUtils.lerp(p.y + 0.6, this.bossScratch.y + 3.0, 0.54),
            THREE.MathUtils.lerp(p.z - 22, this.bossScratch.z, 0.58)
          );
        } else {
          this.desiredCamLook.set(0, p.y + 4, p.z - 100);
        }
        fov = THREE.MathUtils.lerp(56, 62, easeOutCubic(Math.min(1, (t - 12.0) / 0.5)));
        shakeMult = 0.65;
      }
    }
    // SHOT 5 (14.6 – 17.5s): Vertical rocket climb & iconic skyline hover (the money shot)
    else if (shot === 5) {
      if (t < 15.6) {
        const u = easeOutCubic((t - 14.6) / 1.0);
        this.desiredCamPos.set(
          p.x + THREE.MathUtils.lerp(2.4, 2.8, u),
          p.y - THREE.MathUtils.lerp(3.2, 1.4, u),
          p.z + THREE.MathUtils.lerp(10.5, 8.8, u)
        );
        this.desiredCamLook.set(p.x, p.y + 1.8, p.z - 16);
        fov = THREE.MathUtils.lerp(66, 70, u);
      } else {
        const u = easeInOutCubic((t - 15.6) / 1.9);
        this.desiredCamPos.set(
          p.x + THREE.MathUtils.lerp(2.8, 2.4, u),
          p.y + THREE.MathUtils.lerp(0.6, 0.85, u),
          p.z + THREE.MathUtils.lerp(7.6, 6.4, u)
        );
        // Aim slightly right of suit so the hovering silhouette anchors the left-center third
        this.desiredCamLook.set(p.x + 1.5, p.y + 0.15, p.z - 42);
        fov = THREE.MathUtils.lerp(66, 56, u);
      }
      shakeMult = 0.15;
    }
    // SHOT 6 (17.5 – 20.0s): Hard cut handled on compositor backdrop
    else {
      this.desiredCamPos.set(p.x + 2.4, p.y + 0.85, p.z + 6.4);
      this.desiredCamLook.set(p.x + 1.5, p.y + 0.15, p.z - 42);
      fov = 56;
      shakeMult = 0;
    }

    const lerpAmt = isCut || t < 0.15 ? 1.0 : shot === 4 && t >= 12.0 ? 0.22 : 0.18;
    this.camPos.lerp(this.desiredCamPos, lerpAmt);
    this.camLook.lerp(this.desiredCamLook, lerpAmt);

    // Bridge-safety camera guard: zero deck/truss intersection in the lens
    const bridges = this.engine.demoGetBridges();
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      if (br.z > this.camPos.z - 28 && br.z < this.camPos.z + 18) {
        if (this.camPos.y >= br.deckY - 4.2 && this.camPos.y <= br.deckY + 3.8) {
          this.camPos.y = p.y < br.deckY ? Math.max(6.0, br.deckY - 4.8) : br.deckY + 4.4;
        }
        if (Math.abs(this.camPos.x) > 16) {
          this.camPos.x = THREE.MathUtils.clamp(this.camPos.x, -16, 16);
        }
      }
    }

    const shake = view.shakeTrauma * view.shakeTrauma * 0.48 * shakeMult;
    cam.position.set(
      this.camPos.x + (shake > 0.002 ? (Math.random() - 0.5) * shake : 0),
      this.camPos.y + (shake > 0.002 ? (Math.random() - 0.5) * shake : 0),
      this.camPos.z
    );
    cam.fov = fov;
    cam.lookAt(this.camLook);
    if (Math.abs(camRoll) > 0.0001) {
      cam.rotateZ(camRoll);
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  private afterRender(): void {
    this.compositeFrame();

    if (this.recording && this.sink) {
      this.sink.captureFrame(this.frameIndex);
      this.frameIndex += 1;
    }

    this.updateStatusText();

    if (!this.finished && this.elapsed >= DEMO_DURATION) {
      this.finished = true;
      void this.onTimelineComplete();
    }
  }

  private drawSpeedLines(alpha: number): void {
    if (alpha <= 0.01) return;
    const ctx = this.ctx;
    const cx = DEMO_WIDTH * 0.5;
    const cy = DEMO_HEIGHT * 0.5;
    const count = 26;

    ctx.save();
    ctx.globalAlpha = alpha * 0.34;
    ctx.strokeStyle = 'rgba(240, 248, 255, 0.85)';
    ctx.lineWidth = 1.5;

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.sin(this.elapsed * 9 + i * 2.3) * 0.04;
      const rIn = 340 + ((i * 53 + this.elapsed * 420) % 140);
      const rOut = 760;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn * 0.62);
      ctx.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut * 0.62);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSalvoLockBrackets(t: number): void {
    if (t < 6.2 || t > 7.25) return;
    const count = this.engine.demoGetActiveEnemies(this.enemyPositions, this.lockCount);
    if (count === 0) return;

    const ctx = this.ctx;
    const cam = this.engine.getDemoView().camera;
    const fadeOut = t > 6.92 ? 1 - smoothstep(6.92, 7.22, t) : 1;

    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    for (let i = 0; i < count; i++) {
      const snapTime = 6.2 + i * 0.1;
      if (t < snapTime) continue;
      const local = t - snapTime;
      const snap = easeOutCubic(Math.min(1, local / 0.14));

      this.projScratch.copy(this.enemyPositions[i]).project(cam);
      if (this.projScratch.z < -1 || this.projScratch.z > 1) continue;

      const sx = (this.projScratch.x * 0.5 + 0.5) * DEMO_WIDTH;
      const sy = (-this.projScratch.y * 0.5 + 0.5) * DEMO_HEIGHT;
      if (sx < 40 || sx > DEMO_WIDTH - 40 || sy < LETTERBOX_H + 20 || sy > DEMO_HEIGHT - LETTERBOX_H - 20) continue;

      const size = THREE.MathUtils.lerp(42, 20, snap);
      const half = size * 0.5;
      const corner = 7;

      ctx.save();
      ctx.globalAlpha = fadeOut * Math.min(1, local / 0.08);
      ctx.translate(sx, sy);
      ctx.rotate((1 - snap) * 0.55 + Math.PI * 0.25);

      ctx.strokeStyle = local < 0.16 ? '#fff2cf' : '#e3a95a';
      ctx.lineWidth = 2;

      // 4 crisp corner ticks forming a diamond lock bracket
      ctx.beginPath();
      ctx.moveTo(-half, -half + corner); ctx.lineTo(-half, -half); ctx.lineTo(-half + corner, -half);
      ctx.moveTo(half - corner, -half); ctx.lineTo(half, -half); ctx.lineTo(half, -half + corner);
      ctx.moveTo(half, half - corner); ctx.lineTo(half, half); ctx.lineTo(half - corner, half);
      ctx.moveTo(-half + corner, half); ctx.lineTo(-half, half); ctx.lineTo(-half, half - corner);
      ctx.stroke();

      ctx.restore();

      ctx.save();
      ctx.globalAlpha = fadeOut * snap;
      ctx.fillStyle = '#e3a95a';
      ctx.fillText(String(i + 1).padStart(2, '0'), sx, sy - half - 9);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawTitleSlam(t: number): void {
    const ctx = this.ctx;
    const w = DEMO_WIDTH;
    const h = DEMO_HEIGHT;
    const lt = t - 17.5;

    // Deep obsidian-to-amber radial backdrop (crisp hard cut, zero mud)
    ctx.fillStyle = '#0c0a12';
    ctx.fillRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(w * 0.5, h * 0.48, 20, w * 0.5, h * 0.48, 520);
    glow.addColorStop(0, 'rgba(227, 152, 68, 0.22)');
    glow.addColorStop(0.45, 'rgba(138, 72, 36, 0.10)');
    glow.addColorStop(1, 'rgba(12, 10, 18, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Hairline amber rule zipping outward from center
    const ruleP = easeOutCubic(Math.min(1, lt / 0.36));
    const ruleHalfW = ruleP * 240;
    ctx.fillStyle = 'rgba(227, 169, 90, 0.85)';
    ctx.fillRect(w * 0.5 - ruleHalfW, h * 0.5 + 24, ruleHalfW * 2, 1.5);

    // SOLARIS slam: 1.12x -> 1.0x (metallic light-sweep strictly clipped to text on offscreen canvas)
    const slamP = easeOutCubic(Math.min(1, lt / 0.38));
    const scale = THREE.MathUtils.lerp(1.12, 1.0, slamP);

    if (this.titleCtx) {
      const tc = this.titleCtx;
      tc.save();
      tc.globalCompositeOperation = 'source-over';
      tc.clearRect(0, 0, 720, 160);
      tc.textAlign = 'center';
      tc.textBaseline = 'middle';
      tc.font = '700 108px "Chakra Petch", system-ui, sans-serif';
      tc.fillStyle = '#f5efe6';
      tc.fillText('SOLARIS', 360, 80);

      if (lt >= 0.25 && lt <= 1.25) {
        const sweepU = (lt - 0.25) / 1.0;
        const sx = THREE.MathUtils.lerp(40, 680, easeInOutCubic(sweepU));
        const glint = tc.createLinearGradient(sx - 85, 25, sx + 85, 135);
        glint.addColorStop(0, 'rgba(255, 232, 188, 0)');
        glint.addColorStop(0.5, 'rgba(255, 238, 200, 0.72)');
        glint.addColorStop(1, 'rgba(255, 232, 188, 0)');
        tc.globalCompositeOperation = 'source-atop';
        tc.fillStyle = glint;
        tc.fillRect(0, 0, 720, 160);
      }
      tc.restore();

      ctx.save();
      ctx.translate(w * 0.5, h * 0.5 - 26);
      ctx.scale(scale, scale);
      ctx.drawImage(this.titleCanvas, -360, -80);
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5 - 26);
      ctx.scale(scale, scale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 108px "Chakra Petch", system-ui, sans-serif';
      ctx.fillStyle = '#f5efe6';
      ctx.fillText('SOLARIS', 0, 0);
      ctx.restore();
    }

    // Subtitle & URL slide up cleanly underneath
    if (lt >= 0.45) {
      const subU = easeOutCubic(Math.min(1, (lt - 0.45) / 0.42));
      const subY = (1 - subU) * 14;
      ctx.save();
      ctx.globalAlpha = subU;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.font = '500 19px "Chakra Petch", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(245, 239, 230, 0.82)';
      ctx.fillText('PLAY IN BROWSER  ·  NO INSTALL', w * 0.5, h * 0.5 + 58 + subY);

      ctx.font = '500 18px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = '#e3a95a';
      ctx.fillText('solaris-mk7.vercel.app', w * 0.5, h * 0.5 + 92 + subY);
      ctx.restore();
    }

    // Final clean fade to black (19.6s–20.0s)
    if (t >= 19.6) {
      const black = smoothstep(19.6, 20.0, t);
      ctx.fillStyle = `rgba(0, 0, 0, ${black.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  private compositeFrame(): void {
    const ctx = this.ctx;
    const w = DEMO_WIDTH;
    const h = DEMO_HEIGHT;
    const t = Math.min(this.elapsed, DEMO_DURATION);

    // Shot 6: crisp hard cut onto title slam backdrop
    if (t >= 17.5) {
      this.drawTitleSlam(t);
      return;
    }

    // 1. Copy WebGL frame (tone down launch-bay exit glare during 0.0–1.9s to prevent whiteout)
    if (t < 1.9) {
      const tunnelDim = 1 - smoothstep(1.35, 1.9, t);
      const brightness = (1 - tunnelDim * 0.34).toFixed(3);
      const contrast = (1 + tunnelDim * 0.16).toFixed(3);
      ctx.save();
      ctx.filter = `brightness(${brightness}) contrast(${contrast})`;
      ctx.drawImage(this.engine.getCanvas(), 0, 0, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(this.engine.getCanvas(), 0, 0, w, h);
    }

    // 2. Subtle edge radial speed lines during launch burst
    if (t >= 1.2 && t <= 2.65) {
      const alpha = smoothstep(1.2, 1.65, t) * (1 - smoothstep(2.25, 2.65, t));
      this.drawSpeedLines(alpha);
    }

    // 3. Projected live 3D lock-on brackets in Shot 3
    this.drawSalvoLockBrackets(t);

    // 4. Subtle bottom gradient scrim above lower letterbox bar for crisp caption contrast
    const botGrad = ctx.createLinearGradient(0, h - LETTERBOX_H - 130, 0, h - LETTERBOX_H);
    botGrad.addColorStop(0, 'rgba(10, 9, 14, 0)');
    botGrad.addColorStop(1, 'rgba(10, 9, 14, 0.48)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, h - LETTERBOX_H - 130, w, 130);

    // 5. Opening fade-in (0.0 – 0.38s)
    if (t < 0.38) {
      const a = 1 - t / 0.38;
      ctx.fillStyle = `rgba(10, 9, 14, ${a.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 6. Razor-clean cinemascope letterbox bars (~6% top & bottom)
    ctx.fillStyle = '#07060a';
    ctx.fillRect(0, 0, w, LETTERBOX_H);
    ctx.fillRect(0, h - LETTERBOX_H, w, LETTERBOX_H);

    // 7. Minimal micro-captions tucked above lower letterbox (none during Shot 5)
    for (let i = 0; i < CAPTIONS.length; i++) {
      const c = CAPTIONS[i];
      if (t < c.start || t > c.end) continue;
      const fadeIn = smoothstep(c.start, c.start + 0.22, t);
      const fadeOut = 1 - smoothstep(c.end - 0.22, c.end, t);
      const alpha = fadeIn * fadeOut;
      const slide = (1 - fadeIn) * 10;

      ctx.save();
      ctx.globalAlpha = alpha;
      const x = 44;
      const y = h - LETTERBOX_H - 22 + slide;

      ctx.fillStyle = '#e3a95a';
      ctx.fillRect(x, y - 16, 2.5, 17);

      ctx.font = '600 16px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = 'rgba(245, 239, 230, 0.94)';
      ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      ctx.shadowBlur = 8;
      ctx.fillText(c.text, x + 13, y - 1);
      ctx.restore();
    }
  }

  private async onTimelineComplete(): Promise<void> {
    if (this.recording && this.sink) {
      this.recording = false;
      this.statusEl.textContent = 'FINALIZING...';
      try {
        const result = await this.sink.stop();
        this.lastRecording = result;
        if (this.lastObjectUrl) URL.revokeObjectURL(this.lastObjectUrl);
        this.lastObjectUrl = URL.createObjectURL(result.blob);
        const label = result.format.toUpperCase();
        this.downloadBtn.textContent = `Download ${label}`;
        this.downloadBtn.disabled = false;
        this.statusEl.textContent = `READY · ${label}${result.hasAudio ? ' + AUDIO' : ''}`;
        this.triggerDownload();
      } catch (err) {
        console.error('Demo finalize failed:', err);
        this.statusEl.textContent = 'EXPORT FAILED';
      } finally {
        this.disposeSink();
      }
      return;
    }

    // Plain ?demo=1 loops automatically
    if (!this.autoRecord) {
      await this.restart(false);
    }
  }

  private triggerDownload(): void {
    if (!this.lastObjectUrl || !this.lastRecording) return;
    const a = document.createElement('a');
    a.href = this.lastObjectUrl;
    a.download = `solaris-demo.${this.lastRecording.format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  private updateStatusText(): void {
    if (this.finished) return;
    const sec = Math.min(this.elapsed, DEMO_DURATION).toFixed(1).padStart(4, '0');
    this.statusEl.textContent = this.recording ? `REC ${sec} / 20.0s` : `DEMO ${sec} / 20.0s`;
  }

  private disposeSink(): void {
    if (this.sink) {
      this.sink.dispose();
      this.sink = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.recording = false;
    this.disposeSink();
    this.engine.setDemoHooks(null);
    if (this.lastObjectUrl) {
      URL.revokeObjectURL(this.lastObjectUrl);
      this.lastObjectUrl = null;
    }
    this.compositeCanvas.remove();
    this.uiRoot.remove();
    document.body.classList.remove('demo-active');
  }
}
