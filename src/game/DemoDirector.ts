import * as THREE from 'three';
import { GameEngine } from './GameEngine';
import { createDemoRecorder, DemoRecorderSink, DemoRecording } from './DemoRecorder';
import { DemoFrameHooks } from './types';

export const DEMO_DURATION = 20.0;
export const DEMO_WIDTH = 1280;
export const DEMO_HEIGHT = 720;
const DEMO_FPS = 60;

interface ActCaption {
  start: number;
  end: number;
  text: string;
}

const CAPTIONS: ActCaption[] = [
  { start: 0.35, end: 2.85, text: 'LAUNCH SEQUENCE ACTIVE' },
  { start: 3.15, end: 7.3, text: 'LOW-ALTITUDE INTERCEPT' },
  { start: 7.65, end: 11.35, text: 'MICRO-MISSILE SALVO' },
  { start: 11.65, end: 15.85, text: 'MK-XII OVERDRIVE // UNIBEAM' },
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

export interface DemoOptions {
  record: boolean;
}

export class DemoDirector {
  private readonly engine: GameEngine;
  private readonly autoRecord: boolean;
  private readonly compositeCanvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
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
  private spawnedSkirmish = false;
  private rolledSkirmish = false;
  private spawnedSalvo = false;
  private firedSalvo = false;
  private evolved = false;
  private spawnedBoss = false;
  private firedUnibeam = false;
  private spawnedExtra = false;

  // Reusable scratch vectors
  private readonly aimScratch = new THREE.Vector3();
  private readonly bossScratch = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredCamLook = new THREE.Vector3();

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

    // Build minimal floating control bar (outside the recorded canvas)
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
    this.spawnedSkirmish = false;
    this.rolledSkirmish = false;
    this.spawnedSalvo = false;
    this.firedSalvo = false;
    this.evolved = false;
    this.spawnedBoss = false;
    this.firedUnibeam = false;
    this.spawnedExtra = false;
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
    this.camPos.copy(view.camera.position);
    this.camLook.copy(view.playerPos);
    this.updateStatusText();
  }

  private beginFrame(realDt: number): number {
    if (this.finished) {
      return 0.0001;
    }

    let dt = this.sink?.fixedStep ? 1 / DEMO_FPS : Math.min(realDt, 0.05);

    // Subtle slow-motion impact window right as the missile salvo lands
    if (this.elapsed >= 9.65 && this.elapsed <= 10.35 && !this.sink?.fixedStep) {
      dt *= 0.45;
    }

    this.elapsed += dt;
    const t = this.elapsed;

    // Scripted gameplay cues across the 5 acts
    let moveX = 0;
    let moveY = 0;
    let boost = false;
    let fire = false;
    let salvo = false;
    let aim: THREE.Vector3 | null = null;

    const view = this.engine.getDemoView();
    const p = view.playerPos;

    // ACT 1 (0.0 – 3.0s): IGNITION
    if (t < 3.0) {
      boost = t > 1.8;
      moveY = t > 2.2 ? 0.2 : 0;
    }
    // ACT 2 (3.0 – 7.5s): SKIRMISH
    else if (t < 7.5) {
      if (!this.spawnedSkirmish) {
        this.spawnedSkirmish = true;
        this.engine.demoSpawnEnemy('drone', -14, 24, -145, -72, true);
        this.engine.demoSpawnEnemy('drone', 8, 28, -160, -82, true);
        this.engine.demoSpawnEnemy('drone', 22, 22, -175, -90, true);
        this.engine.demoSpawnEnemy('drone', -4, 32, -185, -96, true);
      }
      if (t >= 4.2 && !this.rolledSkirmish) {
        this.rolledSkirmish = true;
        this.engine.demoBarrelRoll(1);
      }
      if (t >= 5.5 && !this.spawnedExtra) {
        this.spawnedExtra = true;
        this.engine.demoSpawnEnemy('drone', -18, 26, -155, -78, true);
        this.engine.demoSpawnEnemy('drone', 14, 30, -165, -84, true);
      }
      const local = t - 3.0;
      moveX = Math.sin(local * 1.45) * 0.85;
      moveY = Math.cos(local * 1.15) * 0.45 - 0.15;
      boost = true;
      fire = t >= 3.35 && t <= 7.2;
      if (this.engine.demoGetNearestEnemy(this.aimScratch)) {
        aim = this.aimScratch;
      } else {
        this.aimScratch.set(p.x, p.y - 2, p.z - 120);
        aim = this.aimScratch;
      }
    }
    // ACT 3 (7.5 – 11.5s): MISSILE SALVO
    else if (t < 11.5) {
      if (!this.spawnedSalvo) {
        this.spawnedSalvo = true;
        const cluster = [
          [-18, 26, -135, -78],
          [-6, 30, -142, -82],
          [8, 28, -138, -80],
          [19, 25, -145, -85],
          [0, 22, -150, -88],
          [-12, 34, -155, -90],
        ];
        for (let i = 0; i < cluster.length; i++) {
          const [x, y, z, zt] = cluster[i];
          this.engine.demoSpawnEnemy('drone', x, y, z, zt, true);
        }
      }
      const local = t - 7.5;
      moveX = Math.sin(local * 0.9) * 0.55;
      moveY = 0.25 + Math.sin(local * 1.3) * 0.25;
      boost = local < 1.2 || local > 2.4;

      // Hold E briefly to lock, then release to fire staggered salvo
      if (t >= 7.8 && t < 8.75) {
        salvo = true;
      } else if (t >= 8.75 && !this.firedSalvo) {
        this.firedSalvo = true;
        salvo = false;
      }

      fire = t >= 9.0 && t <= 11.0;
      if (this.engine.demoGetNearestEnemy(this.aimScratch)) {
        aim = this.aimScratch;
      } else {
        this.aimScratch.set(p.x * 0.5, p.y + 1, p.z - 120);
        aim = this.aimScratch;
      }
    }
    // ACT 4 (11.5 – 16.0s): EVOLUTION & CARRIER
    else if (t < 16.0) {
      if (!this.evolved) {
        this.evolved = true;
        this.engine.demoEvolve(3);
      }
      if (!this.spawnedBoss) {
        this.spawnedBoss = true;
        this.engine.demoSpawnBoss(0.78);
      }
      if (t >= 12.6 && !this.firedUnibeam) {
        this.firedUnibeam = true;
        this.engine.demoFireUltimate();
      }
      moveX = Math.sin((t - 11.5) * 0.7) * 0.22;
      moveY = 0.12;
      boost = t < 12.5;
      if (this.engine.demoGetBossPosition(this.bossScratch)) {
        this.aimScratch.set(this.bossScratch.x, this.bossScratch.y + 4, this.bossScratch.z);
        aim = this.aimScratch;
      } else {
        this.aimScratch.set(0, 32, -135);
        aim = this.aimScratch;
      }
    }
    // ACT 5 (16.0 – 20.0s): TITLE CARD
    else {
      moveX = 0;
      moveY = 0.1;
      boost = false;
      fire = false;
      salvo = false;
      aim = null;
    }

    this.engine.demoSetInput({ moveX, moveY, boost, fire, salvo, aim });
    return dt;
  }

  private afterUpdate(): void {
    const view = this.engine.getDemoView();
    const cam = view.camera;
    const p = view.playerPos;
    const t = this.elapsed;

    // Choreographed camera rails per act
    if (t < 3.0) {
      // Dramatic rear-to-low-angle hero reveal emerging from launch bay
      const u = easeOutCubic(t / 3.0);
      this.desiredCamPos.set(
        p.x + THREE.MathUtils.lerp(4.2, -5.8, u),
        p.y + THREE.MathUtils.lerp(1.4, 2.2, u),
        p.z + THREE.MathUtils.lerp(11.5, 13.8, u)
      );
      this.desiredCamLook.set(p.x, p.y + 0.8, p.z - 22);
      cam.fov = THREE.MathUtils.lerp(62, 68, u);
    } else if (t < 7.5) {
      // Dynamic chase / orbit sweep over river & skyline
      const u = (t - 3.0) / 4.5;
      const angle = THREE.MathUtils.lerp(-0.45, 0.42, smoothstep(0, 1, u));
      const dist = 12.2 + Math.sin(u * Math.PI) * 2.2;
      this.desiredCamPos.set(
        p.x + Math.sin(angle) * dist,
        p.y + 2.4 + Math.cos(u * Math.PI * 2) * 1.1,
        p.z + Math.cos(angle) * dist
      );
      this.desiredCamLook.set(p.x * 0.85, p.y + 0.6, p.z - 28);
      cam.fov = 70 + Math.sin(u * Math.PI) * 5;
    } else if (t < 11.5) {
      // Sweeping 3/4 side-to-rear tracking shot showing missile arcs
      const u = (t - 7.5) / 4.0;
      const side = THREE.MathUtils.lerp(9.5, -7.0, smoothstep(0, 1, u));
      this.desiredCamPos.set(p.x + side, p.y + 3.2 - u * 0.8, p.z + 11.2);
      this.desiredCamLook.set(p.x * 0.4, p.y + 1.2, p.z - 46);
      const impactPunch = t >= 9.6 && t <= 10.4 ? Math.sin(((t - 9.6) / 0.8) * Math.PI) * 7 : 0;
      cam.fov = 66 + impactPunch;
    } else if (t < 16.0) {
      // Low hero angle framing MK-XII silhouette, Unibeam lane, and boss carrier
      const u = smoothstep(0, 1, (t - 11.5) / 4.5);
      this.desiredCamPos.set(
        p.x + THREE.MathUtils.lerp(-4.8, 5.2, u),
        p.y - THREE.MathUtils.lerp(1.0, 0.3, u),
        p.z + THREE.MathUtils.lerp(11.0, 13.4, u)
      );
      if (this.engine.demoGetBossPosition(this.bossScratch)) {
        this.desiredCamLook.set(
          THREE.MathUtils.lerp(p.x, this.bossScratch.x, 0.55),
          THREE.MathUtils.lerp(p.y + 1, this.bossScratch.y + 4, 0.5),
          THREE.MathUtils.lerp(p.z - 25, this.bossScratch.z, 0.55)
        );
      } else {
        this.desiredCamLook.set(0, p.y + 4, p.z - 90);
      }
      cam.fov = t >= 12.6 && t <= 15.2 ? 62 : 66;
    } else {
      // Smooth pull-back over the golden-hour skyline for the end card
      const u = easeOutCubic((t - 16.0) / 4.0);
      this.desiredCamPos.set(p.x + u * 6, p.y + 3 + u * 16, p.z + 15 + u * 26);
      this.desiredCamLook.set(0, p.y + 2, p.z - 70);
      cam.fov = THREE.MathUtils.lerp(62, 54, u);
    }

    const lerpAmt = t < 0.2 ? 1 : 0.14;
    this.camPos.lerp(this.desiredCamPos, lerpAmt);
    this.camLook.lerp(this.desiredCamLook, lerpAmt);

    // Subtle impact shake from engine trauma
    const shake = view.shakeTrauma * view.shakeTrauma * 0.65;
    cam.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake,
      this.camPos.y + (Math.random() - 0.5) * shake,
      this.camPos.z
    );
    cam.lookAt(this.camLook);
    cam.updateProjectionMatrix();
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

  private compositeFrame(): void {
    const ctx = this.ctx;
    const w = DEMO_WIDTH;
    const h = DEMO_HEIGHT;
    const t = Math.min(this.elapsed, DEMO_DURATION);

    // 1. Copy WebGL frame
    ctx.drawImage(this.engine.getCanvas(), 0, 0, w, h);

    // 2. Subtle cinematic top/bottom scrims for legibility
    const botGrad = ctx.createLinearGradient(0, h - 180, 0, h);
    botGrad.addColorStop(0, 'rgba(12, 10, 16, 0)');
    botGrad.addColorStop(1, 'rgba(12, 10, 16, 0.56)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, h - 180, w, 180);

    // Subtle opening fade-in
    if (t < 0.55) {
      const a = 1 - t / 0.55;
      ctx.fillStyle = `rgba(12, 10, 16, ${a.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 3. Burned-in act captions (bottom-left, clean modern sans/display)
    for (let i = 0; i < CAPTIONS.length; i++) {
      const c = CAPTIONS[i];
      if (t < c.start || t > c.end) continue;
      const fadeIn = smoothstep(c.start, c.start + 0.25, t);
      const fadeOut = 1 - smoothstep(c.end - 0.25, c.end, t);
      const alpha = fadeIn * fadeOut;
      const slide = (1 - fadeIn) * 14;

      ctx.save();
      ctx.globalAlpha = alpha;
      const x = 56;
      const y = h - 54 + slide;

      // Amber accent bar
      ctx.fillStyle = '#e3a95a';
      ctx.fillRect(x, y - 22, 3, 24);

      ctx.font = '600 22px "Chakra Petch", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(245, 239, 230, 0.96)';
      ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = 10;
      ctx.fillText(c.text, x + 16, y);
      ctx.restore();
    }

    // 4. Act 5 End Card (16.0s – 20.0s)
    if (t >= 16.0) {
      const cardIn = smoothstep(16.0, 16.75, t);
      const fadeOut = 1 - smoothstep(19.55, 20.0, t);
      const cardAlpha = cardIn * fadeOut;

      ctx.save();
      ctx.fillStyle = `rgba(14, 12, 19, ${(cardIn * 0.78).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);

      ctx.globalAlpha = cardAlpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Hairline divider above title
      ctx.fillStyle = 'rgba(227, 169, 90, 0.8)';
      ctx.fillRect(w / 2 - 44, h / 2 - 82, 88, 2);

      // Main title: SOLARIS
      ctx.font = '700 96px "Chakra Petch", system-ui, sans-serif';
      ctx.fillStyle = '#f5efe6';
      ctx.shadowColor = 'rgba(227, 169, 90, 0.25)';
      ctx.shadowBlur = 24;
      ctx.fillText('SOLARIS', w / 2, h / 2 - 18);

      ctx.shadowBlur = 0;
      ctx.font = '500 24px "Chakra Petch", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(245, 239, 230, 0.82)';
      ctx.fillText('Play in browser — no install', w / 2, h / 2 + 48);

      ctx.font = '500 20px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = '#e3a95a';
      ctx.fillText('solaris-mk7.vercel.app', w / 2, h / 2 + 88);
      ctx.restore();

      // Final fade to black at 19.6s–20.0s
      if (t >= 19.6) {
        const endBlack = smoothstep(19.6, 20.0, t);
        ctx.fillStyle = `rgba(10, 9, 14, ${endBlack.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }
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
