import * as THREE from 'three';
import { BossCarrier, CarrierTurbine, createHullPlatingTextures } from './BossCarrier';
import { CANYON_HALF_WIDTH, MAX_ALT_Y, MIN_ALT_Y, MissileLockScreen, SuitTier, ThreatDirections } from './types';

interface Projectile {
  active: boolean;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  pierceRemaining: number;
  lastHitEnemyIndex: number;
}

export interface LockTargetRef {
  kind: 'enemy' | 'turbine';
  index: number;
}

const MISSILE_TRAIL_POINTS = 28;
const MISSILE_COAST_DURATION = 0.12;

interface HomingMissile {
  active: boolean;
  mesh: THREE.Group;
  nozzleGlow: THREE.Mesh;
  nozzleMat: THREE.MeshBasicMaterial;
  trailMesh: THREE.Mesh;
  trailPositions: Float32Array;
  trailColors: Float32Array;
  trailPoints: THREE.Vector3[];
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  ignited: boolean;
  spiralSign: number;
  targetKind: 'enemy' | 'turbine';
  targetIndex: number;
  smokeTimer: number;
  tier: SuitTier;
}

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  grow: number;
  gravity: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  drag: number;
  rot: number;
  rotSpeed: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
  scaleStart: number;
  scaleEnd: number;
  r: number;
  g: number;
  b: number;
}

interface EnemyNavLight {
  mat: THREE.MeshBasicMaterial;
  baseR: number;
  baseG: number;
  baseB: number;
  phaseOffset: number;
  strobe: boolean;
}

type EnemyKind = 'drone' | 'turret';

interface Enemy {
  active: boolean;
  kind: EnemyKind;
  group: THREE.Group;
  armorMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshBasicMaterial;
  thrusterMesh: THREE.Mesh | null;
  thrusterMat: THREE.MeshBasicMaterial | null;
  navLights: EnemyNavLight[];
  turretSpinner: THREE.Group | null;
  pos: THREE.Vector3;
  targetOffset: THREE.Vector3;
  hp: number;
  maxHp: number;
  hitRadius: number;
  hitFlash: number;
  fireCooldown: number;
  chargeTime: number;
  phase: number;
  strafeAmp: number;
  strafeFreq: number;
  bobAmp: number;
  jinkTimer: number;
  jinkOffset: number;
  exhaustTimer: number;
  points: number;
  zTarget: number;
  ultTickCooldown: number;
  stunTimer: number;
}

interface NanitePickup {
  active: boolean;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  phase: number;
}

export interface CombatCallbacks {
  onScore: (points: number, isKill: boolean) => void;
  onUltCharge: (amount: number) => void;
  onPlayerHit: (damage: number) => void;
  onPickup: (armorRestore: number, reactorRestore: number) => void;
  onWaveChange: (wave: number) => void;
  onBanner: (text: string, duration: number) => void;
  onBossAlertAudio: () => void;
  onBossBeamAudio: () => void;
  onShake: (amount: number) => void;
  onHitMarker: (countedShot?: boolean) => void;
  onExplosionAudio: (distanceScale: number) => void;
  onEnemyLaserAudio: () => void;
  onBossKill?: () => void;
}

const MAX_PLAYER_BOLTS = 48;
const MAX_ENEMY_BOLTS = 112;
const MAX_MISSILES = 16;
const MAX_ADD_PARTICLES = 360;
const MAX_ALPHA_PARTICLES = 320;
const MAX_SHOCKWAVES = 10;
const MAX_PICKUPS = 6;
const DRONE_POOL_SIZE = 12;
const TURRET_POOL_SIZE = 8;

const ZERO_SCALE = new THREE.Matrix4().makeScale(0, 0, 0);

function segmentSphereHit(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number
): boolean {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = ((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const dx = ax + abx * t - cx;
  const dy = ay + aby * t - cy;
  const dz = az + abz * t - cz;
  return dx * dx + dy * dy + dz * dz <= r * r;
}

function createAdditiveGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 252, 240, 0.92)');
  grad.addColorStop(0.42, 'rgba(255, 240, 220, 0.42)');
  grad.addColorStop(0.72, 'rgba(255, 220, 190, 0.08)');
  grad.addColorStop(1.0, 'rgba(255, 220, 190, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createSmokePuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  // Soft overlapping organic cloud lobes fading cleanly to transparent at perimeter
  const lobes: [number, number, number, number][] = [
    [0, 0, 50, 0.52],
    [-14, -10, 36, 0.42],
    [15, -8, 34, 0.4],
    [-10, 14, 34, 0.36],
    [12, 13, 32, 0.35],
    [0, -18, 28, 0.28],
    [18, 4, 24, 0.26],
    [-18, 6, 25, 0.26],
  ];

  for (let i = 0; i < lobes.length; i++) {
    const [ox, oy, radius, peak] = lobes[i];
    const cx = half + ox;
    const cy = half + oy;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${peak})`);
    grad.addColorStop(0.48, `rgba(245, 245, 248, ${peak * 0.55})`);
    grad.addColorStop(1.0, 'rgba(235, 235, 240, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft circular envelope mask so no lobe ever touches quad border
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(half, half, 12, half, half, half - 2);
  mask.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  mask.addColorStop(0.65, 'rgba(255, 255, 255, 0.85)');
  mask.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class CombatSystem {
  private readonly playerBoltInst: THREE.InstancedMesh;
  private readonly enemyBoltInst: THREE.InstancedMesh;
  private readonly addInst: THREE.InstancedMesh;
  private readonly alphaInst: THREE.InstancedMesh;
  private readonly alphaTintAttr: THREE.InstancedBufferAttribute;
  private readonly alphaOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly pickups: NanitePickup[] = [];
  private readonly threats: ThreatDirections = { left: 0, right: 0, top: 0, bottom: 0 };

  private readonly playerBolts: Projectile[] = [];
  private readonly enemyBolts: Projectile[] = [];
  private readonly missiles: HomingMissile[] = [];
  private readonly addParticles: Particle[] = [];
  private readonly alphaParticles: Particle[] = [];
  private readonly enemies: Enemy[] = [];
  private readonly boss: BossCarrier;

  private particleCursor = 0;
  private alphaCursor = 0;
  private shockwaveCursor = 0;
  private wave = 1;
  private waveSpawnRemaining = 0;
  private waveCooldown = 0;
  private spawnTimer = 0;
  private elapsed = 0;
  private nextBossKills = 15;
  private lastKnownKills = 0;
  private turbineUltCooldowns = [0, 0, 0, 0];

  // Pre-allocated scratch math objects
  private readonly dummyDir = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly lastCamQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly dummyMat = new THREE.Matrix4();
  private readonly dummyColor = new THREE.Color();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly projVec = new THREE.Vector3();
  private readonly scratchA = new THREE.Vector3();
  private readonly scratchB = new THREE.Vector3();
  private readonly targetPosScratch = new THREE.Vector3();
  private readonly camForwardScratch = new THREE.Vector3();
  private readonly trailTanScratch = new THREE.Vector3();
  private readonly trailSideScratch = new THREE.Vector3();
  private readonly playerVelScratch = new THREE.Vector3();

  private readonly callbacks: CombatCallbacks;

  public lockedEnemyPos = new THREE.Vector3();
  public hasLockedTarget = false;

  constructor(scene: THREE.Scene, callbacks: CombatCallbacks) {
    this.callbacks = callbacks;

    const hullTex = createHullPlatingTextures();

    // Player repulsor bolts (HDR blue-white plasma)
    const playerBoltGeo = new THREE.CylinderGeometry(0.11, 0.16, 4.4, 6);
    const playerBoltMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 2.9, 4.4),
      toneMapped: false,
    });
    this.playerBoltInst = new THREE.InstancedMesh(playerBoltGeo, playerBoltMat, MAX_PLAYER_BOLTS);
    this.playerBoltInst.frustumCulled = false;
    scene.add(this.playerBoltInst);

    for (let i = 0; i < MAX_PLAYER_BOLTS; i++) {
      this.playerBolts.push({
        active: false,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.8,
        pierceRemaining: 0,
        lastHitEnemyIndex: -1,
      });
      this.playerBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.playerBoltInst.instanceMatrix.needsUpdate = true;

    // Enemy red laser bursts and boss flak bolts
    const enemyBoltGeo = new THREE.CylinderGeometry(0.19, 0.19, 5.2, 6);
    const enemyBoltMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.8, 0.32, 0.22),
      toneMapped: false,
    });
    this.enemyBoltInst = new THREE.InstancedMesh(enemyBoltGeo, enemyBoltMat, MAX_ENEMY_BOLTS);
    this.enemyBoltInst.frustumCulled = false;
    scene.add(this.enemyBoltInst);

    for (let i = 0; i < MAX_ENEMY_BOLTS; i++) {
      this.enemyBolts.push({
        active: false,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 4.5,
        pierceRemaining: 0,
        lastHitEnemyIndex: -1,
      });
      this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.enemyBoltInst.instanceMatrix.needsUpdate = true;

    // Multi-part Stark-style armored micro-missiles + continuous camera-facing ribbon trails
    const missileBodyGeo = new THREE.CylinderGeometry(0.16, 0.17, 1.45, 10);
    const missileNoseGeo = new THREE.ConeGeometry(0.16, 0.52, 10);
    const missileFinGeo = new THREE.BoxGeometry(0.46, 0.34, 0.045);
    const missileNozzleGeo = new THREE.SphereGeometry(0.2, 8, 6);

    const missileBodyMat = new THREE.MeshStandardMaterial({
      color: 0x3b4250,
      metalness: 0.88,
      roughness: 0.28,
    });
    const missileNoseMat = new THREE.MeshStandardMaterial({
      color: 0xb81b20,
      metalness: 0.72,
      roughness: 0.24,
    });
    const missileBandMat = new THREE.MeshStandardMaterial({
      color: 0xd8dfe8,
      metalness: 0.75,
      roughness: 0.25,
    });

    const trailIndices: number[] = [];
    for (let j = 0; j < MISSILE_TRAIL_POINTS - 1; j++) {
      const a = j * 2;
      trailIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }

    for (let i = 0; i < MAX_MISSILES; i++) {
      const mGroup = new THREE.Group();

      const body = new THREE.Mesh(missileBodyGeo, missileBodyMat);
      mGroup.add(body);

      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.168, 0.24, 10), missileBandMat);
      band.position.y = 0.44;
      mGroup.add(band);

      const nose = new THREE.Mesh(missileNoseGeo, missileNoseMat);
      nose.position.y = 0.98;
      mGroup.add(nose);

      // 4 cruciform tail fins
      const finA = new THREE.Mesh(missileFinGeo, missileBodyMat);
      finA.position.y = -0.52;
      const finB = new THREE.Mesh(missileFinGeo, missileBodyMat);
      finB.position.y = -0.52;
      finB.rotation.y = Math.PI / 2;
      mGroup.add(finA, finB);

      // Hot white-amber rear rocket nozzle glow
      const nozzleMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.6, 2.4, 1.1),
        toneMapped: false,
      });
      const nozzleGlow = new THREE.Mesh(missileNozzleGeo, nozzleMat);
      nozzleGlow.position.y = -0.82;
      mGroup.add(nozzleGlow);

      mGroup.visible = false;
      mGroup.frustumCulled = false;
      scene.add(mGroup);

      // Continuous tapered ribbon trail per missile
      const trailPositions = new Float32Array(MISSILE_TRAIL_POINTS * 2 * 3);
      const trailColors = new Float32Array(MISSILE_TRAIL_POINTS * 2 * 3);
      const trailGeo = new THREE.BufferGeometry();
      trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
      trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
      trailGeo.setIndex(trailIndices);

      const trailMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const trailMesh = new THREE.Mesh(trailGeo, trailMat);
      trailMesh.visible = false;
      trailMesh.frustumCulled = false;
      scene.add(trailMesh);

      const trailPoints: THREE.Vector3[] = [];
      for (let j = 0; j < MISSILE_TRAIL_POINTS; j++) {
        trailPoints.push(new THREE.Vector3());
      }

      this.missiles.push({
        active: false,
        mesh: mGroup,
        nozzleGlow,
        nozzleMat,
        trailMesh,
        trailPositions,
        trailColors,
        trailPoints,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 3.6,
        ignited: false,
        spiralSign: i % 2 === 0 ? 1 : -1,
        targetKind: 'enemy',
        targetIndex: -1,
        smokeTimer: 0,
        tier: 1,
      });
    }

    // Additive radial-gradient sprite pool (fireballs, sparks, plasma flashes, exhaust)
    const addGeo = new THREE.PlaneGeometry(1, 1);
    const addTex = createAdditiveGlowTexture();
    const addMat = new THREE.MeshBasicMaterial({
      map: addTex,
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.addInst = new THREE.InstancedMesh(addGeo, addMat, MAX_ADD_PARTICLES);
    this.addInst.frustumCulled = false;
    scene.add(this.addInst);

    for (let i = 0; i < MAX_ADD_PARTICLES; i++) {
      this.addParticles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 1,
        grow: 0,
        gravity: 0,
        r: 1,
        g: 1,
        b: 1,
        alpha: 1,
        drag: 0.96,
        rot: 0,
        rotSpeed: 0,
      });
      this.addInst.setMatrixAt(i, ZERO_SCALE);
      this.addInst.setColorAt(i, this.dummyColor.setRGB(1, 1, 1));
    }
    this.addInst.instanceMatrix.needsUpdate = true;
    this.addInst.instanceColor!.needsUpdate = true;

    // Alpha wispy puff sprite pool (smoke plumes, missile trails, turbine smoke, river spray)
    const alphaGeo = new THREE.PlaneGeometry(1, 1);
    const tintArray = new Float32Array(MAX_ALPHA_PARTICLES * 3);
    const opacityArray = new Float32Array(MAX_ALPHA_PARTICLES);
    this.alphaTintAttr = new THREE.InstancedBufferAttribute(tintArray, 3);
    this.alphaTintAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaOpacityAttr = new THREE.InstancedBufferAttribute(opacityArray, 1);
    this.alphaOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    alphaGeo.setAttribute('aTint', this.alphaTintAttr);
    alphaGeo.setAttribute('aAlpha', this.alphaOpacityAttr);

    const alphaTex = createSmokePuffTexture();
    const alphaMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: alphaTex },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aTint;
        attribute float aAlpha;
        varying vec2 vUv;
        varying vec3 vTint;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vTint = aTint;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying vec3 vTint;
        varying float vAlpha;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float alpha = tex.a * vAlpha;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(vTint * tex.rgb, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.alphaInst = new THREE.InstancedMesh(alphaGeo, alphaMat, MAX_ALPHA_PARTICLES);
    this.alphaInst.frustumCulled = false;
    scene.add(this.alphaInst);

    for (let i = 0; i < MAX_ALPHA_PARTICLES; i++) {
      this.alphaParticles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 1,
        grow: 0,
        gravity: 0,
        r: 1,
        g: 1,
        b: 1,
        alpha: 0.7,
        drag: 0.96,
        rot: 0,
        rotSpeed: 0,
      });
      this.alphaInst.setMatrixAt(i, ZERO_SCALE);
      this.alphaTintAttr.setXYZ(i, 1, 1, 1);
      this.alphaOpacityAttr.setX(i, 0);
    }
    this.alphaInst.instanceMatrix.needsUpdate = true;
    this.alphaTintAttr.needsUpdate = true;
    this.alphaOpacityAttr.needsUpdate = true;

    // Expanding shockwave ring pool
    const ringGeo = new THREE.RingGeometry(0.75, 1.0, 28);
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(4.0, 1.6, 0.5),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.shockwaves.push({
        mesh,
        mat,
        active: false,
        life: 0,
        maxLife: 0.45,
        scaleStart: 1,
        scaleEnd: 12,
        r: 4,
        g: 1.6,
        b: 0.5,
      });
    }

    // Assault Carrier boss
    this.boss = new BossCarrier(scene, {
      onFireFlak: (origin, playerPos) => {
        this.fireEnemyLaser(origin, playerPos, 118, -0.7);
        this.fireEnemyLaser(origin, playerPos, 118, 0.7);
        this.callbacks.onEnemyLaserAudio();
      },
      onSpawnExplosion: (x, y, z, scale) => this.spawnExplosion(x, y, z, scale),
      onSpawnSmoke: (x, y, z) => {
        this.spawnAlphaParticle(
          x + (Math.random() - 0.5) * 3,
          y,
          z + (Math.random() - 0.5) * 3,
          (Math.random() - 0.5) * 6,
          6 + Math.random() * 6,
          12 + Math.random() * 8,
          1.05 + Math.random() * 0.45,
          3.2,
          5.6,
          2.5,
          0.16,
          0.14,
          0.16,
          0.68,
          0.95
        );
      },
      onShockwave: (x, y, z, scaleEnd, r, g, b) => {
        const life = scaleEnd >= 40 ? 0.85 : 0.56;
        this.spawnShockwave(x, y, z, Math.max(1.8, scaleEnd * 0.12), scaleEnd, life, r, g, b);
      },
      onTurbineDestroyed: (remaining) => {
        this.callbacks.onScore(1000, false);
        this.callbacks.onUltCharge(28);
        if (remaining > 0) {
          this.callbacks.onBanner(`TURBINE DOWN — ${remaining} LEFT`, 1.7);
        } else {
          this.callbacks.onBanner('ALL TURBINES DOWN — CARRIER CRITICAL', 2.2);
        }
      },
      onBossDestroyed: () => {
        this.nextBossKills = this.lastKnownKills + 15;
        this.callbacks.onScore(5000, false);
        this.callbacks.onUltCharge(50);
        this.callbacks.onBanner('CARRIER DESTROYED +5000', 2.6);
        this.callbacks.onBossKill?.();
      },
      onPhase2: () => {
        this.callbacks.onBanner('CARRIER OVERDRIVE — EVADE BROADSIDE', 2.6);
        this.callbacks.onBossAlertAudio();
        this.callbacks.onShake(0.38);
      },
      onBeamAudio: () => this.callbacks.onBossBeamAudio(),
      onShake: (amount) => this.callbacks.onShake(amount),
      onExplosionAudio: (scale) => this.callbacks.onExplosionAudio(scale),
    });

    // Pre-allocated Nanite Repair / Overcharge Pickup pool
    const pickupCoreGeo = new THREE.OctahedronGeometry(0.95, 0);
    const pickupRingGeo = new THREE.TorusGeometry(1.55, 0.14, 8, 20);
    const pickupCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 3.4, 3.8),
      toneMapped: false,
    });
    const pickupRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.6, 2.5, 0.85),
      toneMapped: false,
    });
    for (let i = 0; i < MAX_PICKUPS; i++) {
      const pg = new THREE.Group();
      pg.add(new THREE.Mesh(pickupCoreGeo, pickupCoreMat), new THREE.Mesh(pickupRingGeo, pickupRingMat));
      pg.visible = false;
      scene.add(pg);
      this.pickups.push({
        active: false,
        group: pg,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        phase: 0,
      });
    }

    // Shared armored trim material with hull plating maps
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x262c38,
      map: hullTex.map,
      roughnessMap: hullTex.roughnessMap,
      bumpMap: hullTex.bumpMap,
      bumpScale: 0.04,
      metalness: 0.82,
      roughness: 0.56,
    });
    const navTipGeo = new THREE.SphereGeometry(0.18, 6, 5);

    const addEnemyNavLight = (
      parent: THREE.Group,
      list: EnemyNavLight[],
      x: number,
      y: number,
      z: number,
      r: number,
      g: number,
      b: number,
      phaseOffset: number,
      strobe: boolean
    ): void => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(r, g, b),
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(navTipGeo, mat);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      list.push({ mat, baseR: r, baseG: g, baseB: b, phaseOffset, strobe });
    };

    // Rogue Drone pool
    const wingGeo = new THREE.BoxGeometry(3.8, 0.28, 1.4);
    const fuselageGeo = new THREE.OctahedronGeometry(1.05, 0);
    const finGeo = new THREE.BoxGeometry(0.28, 1.2, 1.3);
    const eyeGeo = new THREE.SphereGeometry(0.46, 8, 6);

    for (let i = 0; i < DRONE_POOL_SIZE; i++) {
      const armorMat = new THREE.MeshStandardMaterial({
        color: 0x5c6678,
        map: hullTex.map,
        roughnessMap: hullTex.roughnessMap,
        bumpMap: hullTex.bumpMap,
        bumpScale: 0.04,
        metalness: 0.84,
        roughness: 0.48,
        emissive: 0x000000,
        emissiveIntensity: 0,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.2, 0.25, 0.18),
        toneMapped: false,
      });

      const g = new THREE.Group();
      const body = new THREE.Mesh(fuselageGeo, armorMat);
      body.scale.set(1.15, 0.65, 1.65);
      body.castShadow = true;
      g.add(body);

      const leftWing = new THREE.Mesh(wingGeo, armorMat);
      leftWing.position.set(-1.35, 0.1, 0.35);
      leftWing.rotation.set(0, 0.42, 0.25);
      leftWing.scale.set(0.75, 1, 1);
      g.add(leftWing);

      const rightWing = new THREE.Mesh(wingGeo, armorMat);
      rightWing.position.set(1.35, 0.1, 0.35);
      rightWing.rotation.set(0, -0.42, -0.25);
      rightWing.scale.set(0.75, 1, 1);
      g.add(rightWing);

      const finL = new THREE.Mesh(finGeo, trimMat);
      finL.position.set(-1.95, 0.55, 0.65);
      finL.rotation.z = -0.3;
      const finR = new THREE.Mesh(finGeo, trimMat);
      finR.position.set(1.95, 0.55, 0.65);
      finR.rotation.z = 0.3;
      g.add(finL, finR);

      const eye = new THREE.Mesh(eyeGeo, coreMat);
      eye.position.set(0, 0.02, 1.48);
      g.add(eye);

      const thrusterMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.6, 1.45, 0.42),
        toneMapped: false,
      });
      const backThruster = new THREE.Mesh(eyeGeo, thrusterMat);
      backThruster.position.set(0, 0, -1.55);
      backThruster.scale.set(0.7, 0.7, 1.15);
      g.add(backThruster);

      const navLights: EnemyNavLight[] = [];
      addEnemyNavLight(g, navLights, -2.65, 0.38, 0.85, 3.6, 0.22, 0.16, 0, false);
      addEnemyNavLight(g, navLights, 2.65, 0.38, 0.85, 0.28, 3.5, 2.4, 0, false);
      addEnemyNavLight(g, navLights, 0, 0.78, -0.45, 3.8, 3.2, 2.6, 0.35, true);

      g.visible = false;
      scene.add(g);

      this.enemies.push({
        active: false,
        kind: 'drone',
        group: g,
        armorMat,
        coreMat,
        thrusterMesh: backThruster,
        thrusterMat,
        navLights,
        turretSpinner: null,
        pos: new THREE.Vector3(),
        targetOffset: new THREE.Vector3(),
        hp: 2,
        maxHp: 2,
        hitRadius: 3.1,
        hitFlash: 0,
        fireCooldown: 2,
        chargeTime: 0,
        phase: 0,
        strafeAmp: 12,
        strafeFreq: 1.3,
        bobAmp: 4,
        jinkTimer: 2.5,
        jinkOffset: 0,
        exhaustTimer: 0,
        points: 200,
        zTarget: -90,
        ultTickCooldown: 0,
        stunTimer: 0,
      });
    }

    // Flying Turret pool
    const coreGeo = new THREE.CylinderGeometry(1.75, 2.15, 2.6, 8);
    const shieldGeo = new THREE.BoxGeometry(0.45, 3.2, 1.65);
    const barrelGeo = new THREE.CylinderGeometry(0.24, 0.28, 3.4, 6);
    barrelGeo.rotateX(Math.PI / 2);
    const turretEyeGeo = new THREE.SphereGeometry(0.68, 8, 6);

    for (let i = 0; i < TURRET_POOL_SIZE; i++) {
      const armorMat = new THREE.MeshStandardMaterial({
        color: 0x4b5365,
        map: hullTex.map,
        roughnessMap: hullTex.roughnessMap,
        bumpMap: hullTex.bumpMap,
        bumpScale: 0.04,
        metalness: 0.86,
        roughness: 0.44,
        emissive: 0x000000,
        emissiveIntensity: 0,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.4, 0.28, 0.16),
        toneMapped: false,
      });

      const g = new THREE.Group();
      const body = new THREE.Mesh(coreGeo, armorMat);
      body.castShadow = true;
      g.add(body);

      const spinner = new THREE.Group();
      g.add(spinner);

      for (let s = 0; s < 4; s++) {
        const ang = (s / 4) * Math.PI * 2 + Math.PI / 4;
        const shield = new THREE.Mesh(shieldGeo, armorMat);
        shield.position.set(Math.cos(ang) * 2.55, 0, Math.sin(ang) * 2.55);
        shield.rotation.y = -ang + Math.PI / 2;
        spinner.add(shield);
      }

      const barrelL = new THREE.Mesh(barrelGeo, trimMat);
      barrelL.position.set(-1.35, -0.25, 1.65);
      const barrelR = new THREE.Mesh(barrelGeo, trimMat);
      barrelR.position.set(1.35, -0.25, 1.65);
      g.add(barrelL, barrelR);

      const eye = new THREE.Mesh(turretEyeGeo, coreMat);
      eye.position.set(0, 0.1, 1.95);
      g.add(eye);

      const navLights: EnemyNavLight[] = [];
      addEnemyNavLight(g, navLights, -1.95, 1.28, 0, 3.6, 0.22, 0.16, 0.1, false);
      addEnemyNavLight(g, navLights, 1.95, 1.28, 0, 0.28, 3.5, 2.4, 0.1, false);
      addEnemyNavLight(g, navLights, 0, 1.55, -0.1, 4.0, 0.45, 0.2, 0.6, true);

      g.visible = false;
      scene.add(g);

      this.enemies.push({
        active: false,
        kind: 'turret',
        group: g,
        armorMat,
        coreMat,
        thrusterMesh: null,
        thrusterMat: null,
        navLights,
        turretSpinner: spinner,
        pos: new THREE.Vector3(),
        targetOffset: new THREE.Vector3(),
        hp: 5,
        maxHp: 5,
        hitRadius: 3.85,
        hitFlash: 0,
        fireCooldown: 2.2,
        chargeTime: 0,
        phase: 0,
        strafeAmp: 6,
        strafeFreq: 0.6,
        bobAmp: 2.4,
        jinkTimer: 99,
        jinkOffset: 0,
        exhaustTimer: 0,
        points: 450,
        zTarget: -120,
        ultTickCooldown: 0,
        stunTimer: 0,
      });
    }
  }

  public reset(announceWave = true): void {
    this.wave = 1;
    this.waveSpawnRemaining = 5;
    this.waveCooldown = 0;
    this.spawnTimer = 0.5;
    this.hasLockedTarget = false;
    this.nextBossKills = 15;
    this.lastKnownKills = 0;
    this.particleCursor = 0;
    this.alphaCursor = 0;
    this.shockwaveCursor = 0;
    this.turbineUltCooldowns = [0, 0, 0, 0];
    this.boss.reset();

    for (let i = 0; i < this.playerBolts.length; i++) {
      this.playerBolts[i].active = false;
      this.playerBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.playerBoltInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.enemyBolts.length; i++) {
      this.enemyBolts[i].active = false;
      this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.enemyBoltInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.missiles.length; i++) {
      this.missiles[i].active = false;
      this.missiles[i].mesh.visible = false;
      this.missiles[i].trailMesh.visible = false;
    }

    for (let i = 0; i < this.addParticles.length; i++) {
      this.addParticles[i].active = false;
      this.addInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.addInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.alphaParticles.length; i++) {
      this.alphaParticles[i].active = false;
      this.alphaInst.setMatrixAt(i, ZERO_SCALE);
      this.alphaOpacityAttr.setX(i, 0);
    }
    this.alphaInst.instanceMatrix.needsUpdate = true;
    this.alphaOpacityAttr.needsUpdate = true;

    for (let i = 0; i < this.shockwaves.length; i++) {
      this.shockwaves[i].active = false;
      this.shockwaves[i].mesh.visible = false;
      this.shockwaves[i].mat.opacity = 0;
    }

    for (let i = 0; i < this.pickups.length; i++) {
      this.pickups[i].active = false;
      this.pickups[i].group.visible = false;
    }
    this.threats.left = 0;
    this.threats.right = 0;
    this.threats.top = 0;
    this.threats.bottom = 0;

    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].active = false;
      this.enemies[i].group.visible = false;
      this.enemies[i].hitFlash = 0;
      this.enemies[i].ultTickCooldown = 0;
      this.enemies[i].stunTimer = 0;
      this.enemies[i].armorMat.emissiveIntensity = 0;
    }

    if (announceWave) {
      this.callbacks.onWaveChange(this.wave);
    }
  }

  public startWave1(): void {
    this.wave = 1;
    this.waveSpawnRemaining = 5;
    this.waveCooldown = 0;
    this.spawnTimer = 0.2;
    this.callbacks.onWaveChange(this.wave);
  }

  public checkBossTrigger(totalKills: number): void {
    this.lastKnownKills = totalKills;
    if (!this.boss.active && totalKills >= this.nextBossKills) {
      this.boss.spawn();
      this.callbacks.onBossAlertAudio();
      this.callbacks.onBanner('ASSAULT CARRIER INBOUND', 2.8);
      this.callbacks.onShake(0.35);
    }
  }

  public getBossStatus(): { active: boolean; turbinesAlive: number; hpRatio: number } {
    return {
      active: this.boss.active,
      turbinesAlive: this.boss.getAliveTurbineCount(),
      hpRatio: this.boss.getHpRatio(),
    };
  }

  public getThreats(out: ThreatDirections): void {
    out.left = this.threats.left;
    out.right = this.threats.right;
    out.top = this.threats.top;
    out.bottom = this.threats.bottom;
  }

  public acquireNextMissileLock(
    camera: THREE.Camera,
    existing: readonly LockTargetRef[],
    maxLocks = 4,
    allowBossStack = false
  ): LockTargetRef | null {
    if (existing.length >= maxLocks) return null;

    let bestRef: LockTargetRef | null = null;
    let bestDistCenter = Infinity;

    const alreadyLocked = (kind: 'enemy' | 'turbine', index: number): boolean => {
      for (let i = 0; i < existing.length; i++) {
        if (existing[i].kind === kind && existing[i].index === index) return true;
      }
      return false;
    };

    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive || alreadyLocked('turbine', i)) continue;
        this.projVec.copy(t.worldPos).project(camera);
        if (this.projVec.z < -1 || this.projVec.z > 1) continue;
        if (Math.abs(this.projVec.x) > 0.94 || Math.abs(this.projVec.y) > 0.92) continue;
        const score = this.projVec.x * this.projVec.x + this.projVec.y * this.projVec.y;
        if (score < bestDistCenter) {
          bestDistCenter = score;
          bestRef = { kind: 'turbine', index: i };
        }
      }
    }

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.pos.z > -12 || e.pos.z < -340 || alreadyLocked('enemy', i)) continue;
      this.projVec.copy(e.pos).project(camera);
      if (this.projVec.z < -1 || this.projVec.z > 1) continue;
      if (Math.abs(this.projVec.x) > 0.94 || Math.abs(this.projVec.y) > 0.92) continue;
      const score = this.projVec.x * this.projVec.x + this.projVec.y * this.projVec.y;
      if (score < bestDistCenter) {
        bestDistCenter = score;
        bestRef = { kind: 'enemy', index: i };
      }
    }

    if (!bestRef && allowBossStack && this.boss.active && !this.boss.dying) {
      let bestCount = Infinity;
      let bestStackIdx = -1;
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive) continue;
        this.projVec.copy(t.worldPos).project(camera);
        if (this.projVec.z < -1 || this.projVec.z > 1) continue;
        if (Math.abs(this.projVec.x) > 0.94 || Math.abs(this.projVec.y) > 0.92) continue;
        let count = 0;
        for (let k = 0; k < existing.length; k++) {
          if (existing[k].kind === 'turbine' && existing[k].index === i) count++;
        }
        if (count < bestCount) {
          bestCount = count;
          bestStackIdx = i;
        }
      }
      if (bestStackIdx >= 0) {
        bestRef = { kind: 'turbine', index: bestStackIdx };
      }
    }

    return bestRef;
  }

  public projectMissileLocks(
    locks: LockTargetRef[],
    camera: THREE.Camera,
    width: number,
    height: number,
    outScreens: MissileLockScreen[]
  ): void {
    for (let i = locks.length - 1; i >= 0; i--) {
      if (!this.resolveTargetPos(locks[i].kind, locks[i].index, this.targetPosScratch)) {
        locks.splice(i, 1);
      }
    }

    for (let i = 0; i < outScreens.length; i++) {
      if (i < locks.length && this.resolveTargetPos(locks[i].kind, locks[i].index, this.targetPosScratch)) {
        this.projVec.copy(this.targetPosScratch).project(camera);
        if (this.projVec.z >= -1 && this.projVec.z <= 1) {
          outScreens[i].active = true;
          outScreens[i].x = (this.projVec.x * 0.5 + 0.5) * width;
          outScreens[i].y = (-this.projVec.y * 0.5 + 0.5) * height;
          continue;
        }
      }
      outScreens[i].active = false;
    }
  }

  public spawnPodLaunchEffect(origin: THREE.Vector3): void {
    this.spawnAdditiveParticle(origin.x, origin.y, origin.z, 0, 2, -8, 0.14, 1.9, -1.2, 0, 3.8, 2.5, 1.1, 0.9);
    for (let i = 0; i < 4; i++) {
      this.spawnAlphaParticle(
        origin.x + (Math.random() - 0.5) * 0.4,
        origin.y + (Math.random() - 0.5) * 0.3,
        origin.z + 0.2,
        (Math.random() - 0.5) * 8,
        3 + Math.random() * 5,
        8 + Math.random() * 10,
        0.38 + Math.random() * 0.16,
        0.9,
        2.1,
        0.6,
        0.82,
        0.80,
        0.78,
        0.48,
        0.92
      );
    }
  }

  public fireHomingMissile(
    origin: THREE.Vector3,
    launchVel: THREE.Vector3,
    target: LockTargetRef,
    tier: SuitTier = 1
  ): void {
    let slot: HomingMissile | null = null;
    for (let i = 0; i < this.missiles.length; i++) {
      if (!this.missiles[i].active) {
        slot = this.missiles[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.copy(origin);
    slot.prevPos.copy(origin);
    slot.vel.copy(launchVel);
    slot.life = 0;
    slot.maxLife = 3.6;
    slot.ignited = false;
    slot.targetKind = target.kind;
    slot.targetIndex = target.index;
    slot.smokeTimer = 0;
    slot.tier = tier;

    for (let j = 0; j < MISSILE_TRAIL_POINTS; j++) {
      slot.trailPoints[j].copy(origin);
    }
    slot.mesh.position.copy(origin);
    slot.mesh.visible = true;
    slot.trailMesh.visible = true;
    slot.nozzleGlow.scale.set(0.45, 0.45, 0.45);
    if (tier === 2) {
      slot.nozzleMat.color.setRGB(0.7, 2.2, 3.6);
    } else if (tier === 3) {
      slot.nozzleMat.color.setRGB(3.6, 2.4, 0.55);
    } else {
      slot.nozzleMat.color.setRGB(1.8, 1.2, 0.6);
    }

    this.spawnPodLaunchEffect(origin);
  }

  public applyUltimateSweep(
    worldDt: number,
    originL: THREE.Vector3,
    dirL: THREE.Vector3,
    originR: THREE.Vector3,
    dirR: THREE.Vector3
  ): void {
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].ultTickCooldown > 0) {
        this.enemies[i].ultTickCooldown -= worldDt;
      }
    }
    for (let i = 0; i < 4; i++) {
      if (this.turbineUltCooldowns[i] > 0) {
        this.turbineUltCooldowns[i] -= worldDt;
      }
    }

    const isHitByBeams = (pt: THREE.Vector3, radius: number): boolean => {
      const checkRay = (orig: THREE.Vector3, dir: THREE.Vector3): boolean => {
        this.scratchA.subVectors(pt, orig);
        const along = this.scratchA.dot(dir);
        if (along < 0 || along > 260) return false;
        this.scratchB.copy(orig).addScaledVector(dir, along);
        return this.scratchB.distanceToSquared(pt) <= radius * radius;
      };
      return checkRay(originL, dirL) || checkRay(originR, dirR);
    };

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.ultTickCooldown > 0) continue;
      if (isHitByBeams(e.pos, e.hitRadius + 7.5)) {
        e.ultTickCooldown = 0.18;
        this.spawnImpactSparks(e.pos.x, e.pos.y, e.pos.z, 10, 4.0, 1.1, 2.2);
        this.damageEnemy(e, e.pos, 3, false);
      }
    }

    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive || this.turbineUltCooldowns[i] > 0) continue;
        if (isHitByBeams(t.worldPos, 9.5)) {
          this.turbineUltCooldowns[i] = 0.2;
          this.callbacks.onHitMarker();
          this.spawnImpactSparks(t.worldPos.x, t.worldPos.y, t.worldPos.z, 12, 4.2, 1.3, 2.5);
          this.boss.damageTurbine(t, 2);
          this.callbacks.onScore(75, false);
        }
      }
    }

    for (let i = 0; i < this.enemyBolts.length; i++) {
      const b = this.enemyBolts[i];
      if (!b.active) continue;
      if (isHitByBeams(b.pos, 2.6)) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 4, 2.2, 3.8, 4.6);
      }
    }
  }

  public triggerEmpNova(playerPos: THREE.Vector3): void {
    const boltRadiusSq = 160 * 160;
    let clearedBolts = false;
    for (let i = 0; i < this.enemyBolts.length; i++) {
      const b = this.enemyBolts[i];
      if (!b.active) continue;
      if (b.pos.distanceToSquared(playerPos) <= boltRadiusSq) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 4, 0.85, 2.9, 4.6);
        clearedBolts = true;
      }
    }
    if (clearedBolts) {
      this.enemyBoltInst.instanceMatrix.needsUpdate = true;
    }

    const enemyRadiusSq = 210 * 210;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      if (e.pos.distanceToSquared(playerPos) <= enemyRadiusSq) {
        const dmg = e.kind === 'drone' ? 6 : 5;
        this.spawnImpactSparks(e.pos.x, e.pos.y, e.pos.z, 10, 0.85, 2.9, 4.6);
        this.damageEnemy(e, e.pos, dmg, false);
        if (e.active) {
          e.stunTimer = Math.max(e.stunTimer, 3.5);
        }
      }
    }

    if (this.boss.active && !this.boss.dying) {
      this.boss.stun(3.5);
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive) continue;
        this.callbacks.onHitMarker();
        this.spawnImpactSparks(t.worldPos.x, t.worldPos.y, t.worldPos.z, 14, 0.85, 2.9, 4.6);
        this.boss.damageTurbine(t, 4);
        this.callbacks.onScore(100, false);
      }
    }

    this.spawnShockwave(playerPos.x, playerPos.y, playerPos.z, 2.2, 46, 0.65, 0.9, 3.0, 4.8);
    this.spawnShockwave(playerPos.x, playerPos.y, playerPos.z, 3.5, 72, 0.92, 0.55, 2.35, 4.6);
    this.callbacks.onShake(0.75);
  }

  public applyUnibeam(
    dt: number,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    camOrigin?: THREE.Vector3,
    camDir?: THREE.Vector3
  ): void {
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].ultTickCooldown > 0) {
        this.enemies[i].ultTickCooldown -= dt;
      }
    }
    for (let i = 0; i < 4; i++) {
      if (this.turbineUltCooldowns[i] > 0) {
        this.turbineUltCooldowns[i] -= dt;
      }
    }

    const hitRay = (
      rayOrig: THREE.Vector3,
      rayDir: THREE.Vector3,
      pt: THREE.Vector3,
      radius: number
    ): boolean => {
      this.scratchA.subVectors(pt, rayOrig);
      const along = this.scratchA.dot(rayDir);
      if (along < 0 || along > 340) return false;
      this.scratchB.copy(rayOrig).addScaledVector(rayDir, along);
      return this.scratchB.distanceToSquared(pt) <= radius * radius;
    };

    const isHitByBeam = (pt: THREE.Vector3, radius: number): boolean => {
      if (hitRay(origin, dir, pt, radius)) return true;
      if (camOrigin && camDir && hitRay(camOrigin, camDir, pt, radius)) return true;
      return false;
    };

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.ultTickCooldown > 0) continue;
      if (isHitByBeam(e.pos, e.hitRadius + 6.5)) {
        e.ultTickCooldown = 0.10;
        this.spawnImpactSparks(e.pos.x, e.pos.y, e.pos.z, 12, 4.8, 3.9, 1.9);
        this.damageEnemy(e, e.pos, 5, false);
      }
    }

    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive || this.turbineUltCooldowns[i] > 0) continue;
        if (isHitByBeam(t.worldPos, 8.2)) {
          this.turbineUltCooldowns[i] = 0.14;
          this.callbacks.onHitMarker();
          this.spawnImpactSparks(t.worldPos.x, t.worldPos.y, t.worldPos.z, 14, 4.8, 3.1, 0.9);
          this.boss.damageTurbine(t, 3);
          this.callbacks.onScore(110, false);
        }
      }
    }

    let boltsDirty = false;
    for (let i = 0; i < this.enemyBolts.length; i++) {
      const b = this.enemyBolts[i];
      if (!b.active) continue;
      if (isHitByBeam(b.pos, 6.0)) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 5, 4.8, 3.6, 1.4);
        boltsDirty = true;
      }
    }
    if (boltsDirty) {
      this.enemyBoltInst.instanceMatrix.needsUpdate = true;
    }
  }

  public firePlayerBolt(origin: THREE.Vector3, targetPoint: THREE.Vector3, pierceCount = 0): void {
    let slot: Projectile | null = null;
    for (let i = 0; i < this.playerBolts.length; i++) {
      if (!this.playerBolts[i].active) {
        slot = this.playerBolts[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.copy(origin);
    slot.prevPos.copy(origin);
    slot.life = 0;
    slot.maxLife = 1.6;
    slot.pierceRemaining = pierceCount;
    slot.lastHitEnemyIndex = -1;
    slot.vel.subVectors(targetPoint, origin).normalize().multiplyScalar(340);

    for (let i = 0; i < 3; i++) {
      this.spawnAdditiveParticle(
        origin.x,
        origin.y,
        origin.z,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        -25 - Math.random() * 25,
        0.15 + Math.random() * 0.08,
        1.15,
        -0.6,
        0,
        1.6,
        3.0,
        4.4,
        0.92
      );
    }
  }

  public spawnWaterSpray(x: number, z: number, forwardSpeed: number): void {
    for (const side of [-1, 1]) {
      this.spawnAlphaParticle(
        x + side * (1.2 + Math.random() * 1.4),
        0.55 + Math.random() * 0.5,
        z + 0.8 + Math.random() * 2,
        side * (8 + Math.random() * 14),
        3.5 + Math.random() * 6,
        forwardSpeed * 0.25 + Math.random() * 10,
        0.44 + Math.random() * 0.28,
        1.6 + Math.random() * 1.1,
        4.2,
        -9,
        0.74,
        0.77,
        0.84,
        0.52,
        0.96
      );
    }
  }

  public spawnLaunchExhaust(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.spawnAdditiveParticle(
        x + (Math.random() - 0.5) * 2.2,
        y + (Math.random() - 0.5) * 1.8,
        z + 1.8 + Math.random() * 1.5,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 12,
        35 + Math.random() * 45,
        0.34 + Math.random() * 0.24,
        2.1 + Math.random() * 1.4,
        4.6,
        0,
        1.3,
        2.5,
        3.9,
        0.94
      );
    }
  }

  public getCrosshairAimPoint(
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    outAimPoint: THREE.Vector3
  ): void {
    outAimPoint.copy(rayOrigin).addScaledVector(rayDir, 220);
  }

  public isCrosshairOverTarget(rayOrigin: THREE.Vector3, rayDir: THREE.Vector3): boolean {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      this.scratchA.subVectors(e.pos, rayOrigin);
      const along = this.scratchA.dot(rayDir);
      if (along < 10 || along > 340) continue;
      this.scratchB.copy(rayOrigin).addScaledVector(rayDir, along);
      const r = e.hitRadius + 1.35;
      if (this.scratchB.distanceToSquared(e.pos) <= r * r) return true;
    }

    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive) continue;
        this.scratchA.subVectors(t.worldPos, rayOrigin);
        const along = this.scratchA.dot(rayDir);
        if (along < 10 || along > 360) continue;
        this.scratchB.copy(rayOrigin).addScaledVector(rayDir, along);
        if (this.scratchB.distanceToSquared(t.worldPos) <= 5.4 * 5.4) return true;
      }
    }

    return false;
  }

  public findAimLock(
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    camera: THREE.Camera,
    width: number,
    height: number,
    outAimPoint: THREE.Vector3
  ): { locked: boolean; screenX: number; screenY: number } {
    let bestPos: THREE.Vector3 | null = null;
    let bestScore = 0.085;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      this.dummyDir.subVectors(e.pos, rayOrigin);
      const dist = this.dummyDir.length();
      if (dist < 10 || dist > 360) continue;
      this.dummyDir.divideScalar(dist);
      const missAngle = 1 - this.dummyDir.dot(rayDir);
      if (missAngle < bestScore) {
        bestScore = missAngle;
        bestPos = e.pos;
      }
    }

    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive) continue;
        this.dummyDir.subVectors(t.worldPos, rayOrigin);
        const dist = this.dummyDir.length();
        if (dist < 10 || dist > 360) continue;
        this.dummyDir.divideScalar(dist);
        const missAngle = 1 - this.dummyDir.dot(rayDir);
        if (missAngle < bestScore) {
          bestScore = missAngle;
          bestPos = t.worldPos;
        }
      }
    }

    if (bestPos) {
      this.hasLockedTarget = true;
      this.lockedEnemyPos.copy(bestPos);
      outAimPoint.copy(bestPos);
      this.projVec.copy(bestPos).project(camera);
      return {
        locked: true,
        screenX: (this.projVec.x * 0.5 + 0.5) * width,
        screenY: (-this.projVec.y * 0.5 + 0.5) * height,
      };
    }

    this.hasLockedTarget = false;
    outAimPoint.copy(rayOrigin).addScaledVector(rayDir, 200);
    return { locked: false, screenX: 0, screenY: 0 };
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    activeCombat: boolean,
    cameraQuat?: THREE.Quaternion,
    playerVx = 0,
    playerVy = 0,
    suppressWaveDirector = false
  ): void {
    this.elapsed += dt;
    this.playerVelScratch.set(playerVx, playerVy, 0);
    if (cameraQuat) {
      this.lastCamQuat.copy(cameraQuat);
    }
    this.camForwardScratch.set(0, 0, -1).applyQuaternion(this.lastCamQuat).normalize();
    const tier = Math.max(0, this.wave - 1);

    this.boss.update(dt, playerPos, activeCombat);
    if (activeCombat && this.boss.checkBroadsideHit(playerPos)) {
      this.callbacks.onPlayerHit(18);
    }

    // Decay directional threat cues smoothly before scanning incoming bolts
    const threatDecay = Math.min(1, dt * 8.5);
    this.threats.left = Math.max(0, this.threats.left - threatDecay);
    this.threats.right = Math.max(0, this.threats.right - threatDecay);
    this.threats.top = Math.max(0, this.threats.top - threatDecay);
    this.threats.bottom = Math.max(0, this.threats.bottom - threatDecay);

    if (this.boss.isBroadsideFiring()) {
      this.threats.top = Math.max(this.threats.top, 0.85);
    }

    // Wave director
    let activeEnemies = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].active) activeEnemies++;
    }

    if (activeCombat && !suppressWaveDirector) {
      if (this.waveSpawnRemaining > 0) {
        this.spawnTimer -= dt;
        const maxSimultaneous = this.boss.active ? 4 : Math.min(4 + this.wave, 11);
        if (this.spawnTimer <= 0 && activeEnemies < maxSimultaneous) {
          const wantTurret = !this.boss.active && Math.random() < Math.min(0.45, 0.22 + this.wave * 0.04);
          if (this.spawnEnemy(wantTurret ? 'turret' : 'drone')) {
            this.waveSpawnRemaining--;
            activeEnemies++;
            this.spawnTimer = Math.max(0.48, 1.35 - this.wave * 0.09);
          }
        }
      } else if (activeEnemies === 0 && !this.boss.active) {
        this.waveCooldown += dt;
        if (this.waveCooldown >= 1.8) {
          this.wave++;
          this.waveCooldown = 0;
          this.waveSpawnRemaining = 5 + this.wave * 2;
          this.spawnTimer = 0.25;
          this.callbacks.onWaveChange(this.wave);
        }
      } else if (this.boss.active && activeEnemies < 2) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnEnemy('drone');
          this.spawnTimer = 3.2;
        }
      }
    }

    // Update enemies
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;

      const stunned = e.stunTimer > 0;
      if (stunned) {
        e.stunTimer = Math.max(0, e.stunTimer - dt);
      }

      e.phase += dt * (stunned ? 0.25 : 1.0);
      e.pos.z += (e.zTarget - e.pos.z) * Math.min(1, dt * (e.kind === 'drone' ? 2.4 : 1.7));

      // Occasional evasive lateral jink bursts for agile rogue drones
      if (e.kind === 'drone') {
        if (!stunned) {
          e.jinkTimer -= dt;
          if (e.jinkTimer <= 0) {
            e.jinkOffset = (Math.random() > 0.5 ? 1 : -1) * (8 + Math.random() * 9);
            e.jinkTimer = 2.4 + Math.random() * 2.4;
          }
        }
        e.jinkOffset *= Math.pow(0.92, dt * 60);
      }

      const desiredX = THREE.MathUtils.clamp(
        e.targetOffset.x + Math.sin(e.phase * e.strafeFreq) * e.strafeAmp + e.jinkOffset,
        -CANYON_HALF_WIDTH + 6,
        CANYON_HALF_WIDTH - 6
      );
      const desiredY = THREE.MathUtils.clamp(
        e.targetOffset.y + Math.sin(e.phase * e.strafeFreq * 1.35 + 1.1) * e.bobAmp,
        MIN_ALT_Y + 7,
        MAX_ALT_Y - 4
      );

      const prevX = e.pos.x;
      const prevY = e.pos.y;
      e.pos.x += (desiredX - e.pos.x) * Math.min(1, dt * (e.kind === 'drone' ? 3.8 : 2.8));
      e.pos.y += (desiredY - e.pos.y) * Math.min(1, dt * 2.8);
      const vx = (e.pos.x - prevX) / Math.max(dt, 0.001);
      const vy = (e.pos.y - prevY) / Math.max(dt, 0.001);

      e.group.position.copy(e.pos);
      if (e.kind === 'drone') {
        // Speed-reactive bank/pitch & nose tracking toward player + flight direction
        const dxToPlayer = playerPos.x - e.pos.x;
        const dyToPlayer = playerPos.y - e.pos.y;
        const dzToPlayer = Math.max(12, playerPos.z - e.pos.z);
        const aimYaw = Math.atan2(dxToPlayer + vx * 0.35, dzToPlayer);
        const aimPitch = THREE.MathUtils.clamp(-Math.atan2(dyToPlayer + vy * 0.25, dzToPlayer), -0.45, 0.45);
        const bankRoll = THREE.MathUtils.clamp(-vx * 0.048, -0.82, 0.82);

        e.group.rotation.y += (aimYaw - e.group.rotation.y) * Math.min(1, dt * 6.5);
        e.group.rotation.x += (aimPitch - e.group.rotation.x) * Math.min(1, dt * 6.5);
        e.group.rotation.z += (bankRoll - e.group.rotation.z) * Math.min(1, dt * 7.5);

        // Flickering HDR exhaust glow + subtle engine trail puffs
        if (e.thrusterMesh && e.thrusterMat) {
          const flick = 0.8 + Math.sin(e.phase * 48) * 0.22 + Math.cos(e.phase * 79) * 0.14;
          const speedBoost = Math.min(1.6, 0.9 + Math.abs(vx) * 0.025);
          e.thrusterMesh.scale.set(0.65 * flick, 0.65 * flick, 1.15 * speedBoost * flick);
          e.thrusterMat.color.setRGB(3.6 * flick, 1.35 * flick, 0.38 * flick);
        }
        e.exhaustTimer -= dt;
        if (e.exhaustTimer <= 0) {
          e.exhaustTimer = 0.095;
          this.spawnAlphaParticle(
            e.pos.x,
            e.pos.y,
            e.pos.z - 1.7,
            -vx * 0.18,
            -vy * 0.12 + 0.8,
            -12,
            0.35,
            0.95,
            1.6,
            0,
            0.48,
            0.44,
            0.48,
            0.28,
            0.94
          );
        }
      } else if (e.turretSpinner) {
        e.turretSpinner.rotation.y += dt * (1.2 + (e.chargeTime > 0 ? 3.5 : 0));
      }

      // Pulsing nav lights
      for (let n = 0; n < e.navLights.length; n++) {
        const l = e.navLights[n];
        let intensity: number;
        if (l.strobe) {
          const cycle = (e.phase * 1.4 + l.phaseOffset) % 1;
          intensity = 0.15 + Math.exp(-Math.pow((cycle - 0.12) * 24, 2)) * 1.15;
        } else {
          intensity = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(e.phase * 3.2 + l.phaseOffset));
        }
        l.mat.color.setRGB(l.baseR * intensity, l.baseG * intensity, l.baseB * intensity);
      }

      if (e.hitFlash > 0) {
        e.hitFlash = Math.max(0, e.hitFlash - dt);
        const f = e.hitFlash / 0.085;
        e.armorMat.emissive.setRGB(1.0 * f, 0.65 * f, 0.25 * f);
        e.armorMat.emissiveIntensity = 3.2 * f;
      } else if (stunned) {
        const empFlick = 0.55 + 0.45 * Math.sin(this.elapsed * 36 + i * 1.7);
        e.armorMat.emissive.setRGB(0.2 * empFlick, 0.72 * empFlick, 1.0 * empFlick);
        e.armorMat.emissiveIntensity = 1.8 * empFlick;
        e.coreMat.color.setRGB(0.75 * empFlick, 2.6 * empFlick, 4.4 * empFlick);
        e.chargeTime = 0;
        if (Math.random() < dt * 7) {
          this.spawnImpactSparks(e.pos.x, e.pos.y, e.pos.z, 2, 0.85, 2.9, 4.6);
        }
      } else {
        e.armorMat.emissiveIntensity = 0;
      }

      if (activeCombat && !stunned && e.pos.z > -220 && e.pos.z < -30) {
        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0.45 && e.fireCooldown > 0) {
          e.chargeTime = 1 - e.fireCooldown / 0.45;
          const glow = 3.2 + e.chargeTime * 3.5;
          e.coreMat.color.setRGB(glow, 0.35 + e.chargeTime * 0.9, 0.2);
        } else {
          e.chargeTime = 0;
          e.coreMat.color.setRGB(3.2, 0.26, 0.18);
        }

        if (e.fireCooldown <= 0) {
          if (e.kind === 'drone') {
            const droneBoltSpeed = 128 + Math.min(tier * 6, 48);
            this.fireEnemyLaser(e.pos, playerPos, droneBoltSpeed, 0);
            e.fireCooldown = Math.max(1.4, 2.85 - tier * 0.12) + Math.random() * 1.0;
          } else {
            const turretBoltSpeed = 114 + Math.min(tier * 5, 40);
            this.fireEnemyLaser(e.pos, playerPos, turretBoltSpeed, -1.35);
            this.fireEnemyLaser(e.pos, playerPos, turretBoltSpeed, 1.35);
            e.fireCooldown = Math.max(1.65, 3.2 - tier * 0.12) + Math.random() * 0.95;
          }
          this.callbacks.onEnemyLaserAudio();
        }
      }
    }

    // Update player bolts with swept segment-to-sphere collision
    for (let i = 0; i < this.playerBolts.length; i++) {
      const b = this.playerBolts[i];
      if (!b.active) continue;

      b.life += dt;
      if (b.life >= b.maxLife || b.pos.z < -480) {
        b.active = false;
        this.playerBoltInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      b.prevPos.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);

      let hit = false;
      for (let j = 0; j < this.enemies.length; j++) {
        const e = this.enemies[j];
        if (!e.active || j === b.lastHitEnemyIndex) continue;
        if (
          segmentSphereHit(
            b.prevPos.x,
            b.prevPos.y,
            b.prevPos.z,
            b.pos.x,
            b.pos.y,
            b.pos.z,
            e.pos.x,
            e.pos.y,
            e.pos.z,
            e.hitRadius + 1.05
          )
        ) {
          this.damageEnemy(e, b.pos, 1, true, b.lastHitEnemyIndex === -1);
          if (b.pierceRemaining > 0) {
            b.pierceRemaining--;
            b.lastHitEnemyIndex = j;
          } else {
            hit = true;
            break;
          }
        }
      }

      if (!hit && this.boss.active && !this.boss.dying) {
        for (let t = 0; t < this.boss.turbines.length; t++) {
          const turb: CarrierTurbine = this.boss.turbines[t];
          if (!turb.alive) continue;
          if (
            segmentSphereHit(
              b.prevPos.x,
              b.prevPos.y,
              b.prevPos.z,
              b.pos.x,
              b.pos.y,
              b.pos.z,
              turb.worldPos.x,
              turb.worldPos.y,
              turb.worldPos.z,
              6.2
            )
          ) {
            hit = true;
            this.callbacks.onHitMarker(b.lastHitEnemyIndex === -1);
            this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 7, 1.8, 3.2, 4.4);
            this.boss.damageTurbine(turb, 1);
            this.callbacks.onScore(35, false);
            break;
          }
        }
      }

      if (hit) {
        b.active = false;
        this.playerBoltInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      this.dummyDir.copy(b.vel).normalize();
      this.dummyQuat.setFromUnitVectors(this.upAxis, this.dummyDir);
      this.dummyScale.set(1, 1, 1);
      this.dummyMat.compose(b.pos, this.dummyQuat, this.dummyScale);
      this.playerBoltInst.setMatrixAt(i, this.dummyMat);
    }
    this.playerBoltInst.instanceMatrix.needsUpdate = true;

    // Update shoulder homing micro-missiles (two-stage flight, ribbon trails, swept collision)
    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      if (!m.active) continue;

      m.life += dt;
      if (m.life >= m.maxLife || m.pos.z < -460) {
        m.active = false;
        m.mesh.visible = false;
        m.trailMesh.visible = false;
        continue;
      }

      // Stage 1: short outward/upward pod-ejection coast (0.12s); Stage 2: motor ignition & spiral homing
      if (m.life >= MISSILE_COAST_DURATION) {
        if (!m.ignited) {
          m.ignited = true;
          m.nozzleGlow.scale.set(1.05, 1.45, 1.05);
          if (m.tier === 2) {
            m.nozzleMat.color.setRGB(1.0, 3.4, 4.8);
            this.spawnAdditiveParticle(m.pos.x, m.pos.y, m.pos.z, 0, 0, 8, 0.16, 2.8, -1.4, 0, 1.0, 3.4, 4.8, 0.9);
          } else if (m.tier === 3) {
            m.nozzleMat.color.setRGB(4.8, 3.2, 0.65);
            this.spawnAdditiveParticle(m.pos.x, m.pos.y, m.pos.z, 0, 0, 8, 0.16, 3.0, -1.4, 0, 4.8, 3.2, 0.65, 0.9);
          } else {
            m.nozzleMat.color.setRGB(4.4, 2.9, 1.25);
            this.spawnAdditiveParticle(m.pos.x, m.pos.y, m.pos.z, 0, 0, 8, 0.16, 2.6, -1.4, 0, 4.4, 2.9, 1.2, 0.9);
          }
        }

        let hasTarget = this.resolveTargetPos(m.targetKind, m.targetIndex, this.targetPosScratch);
        if (!hasTarget) {
          hasTarget = this.findNearestFallbackTarget(m.pos, m);
          if (hasTarget) {
            this.resolveTargetPos(m.targetKind, m.targetIndex, this.targetPosScratch);
          }
        }

        if (hasTarget) {
          const burnTime = m.life - MISSILE_COAST_DURATION;
          this.dummyDir.subVectors(this.targetPosScratch, m.pos);
          const distToTarget = this.dummyDir.length();
          if (distToTarget > 0.001) {
            this.dummyDir.divideScalar(distToTarget);
          }
          const maxSpiral = m.tier === 3 ? 0.36 : 0.28;
          const spiralAmt = Math.min(maxSpiral, distToTarget * 0.0032) * Math.exp(-burnTime * 2.2);
          const spiralAng = burnTime * 11.0 * m.spiralSign;
          this.dummyDir.x += Math.cos(spiralAng) * spiralAmt;
          this.dummyDir.y += Math.sin(spiralAng) * spiralAmt;
          this.dummyDir.normalize();

          const topSpeed = m.tier === 2 ? 305 : m.tier === 3 ? 290 : 265;
          const accel = m.tier === 1 ? 240 : 280;
          const desiredSpeed = Math.min(topSpeed, 145 + burnTime * accel);
          const turnRate = Math.min(1, dt * (4.2 + burnTime * 9.5));
          this.scratchA.copy(this.dummyDir).multiplyScalar(desiredSpeed);
          m.vel.lerp(this.scratchA, turnRate);
        }

        m.smokeTimer -= dt;
        if (m.smokeTimer <= 0) {
          m.smokeTimer = 0.055;
          this.spawnAlphaParticle(
            m.pos.x,
            m.pos.y,
            m.pos.z,
            (Math.random() - 0.5) * 4,
            (Math.random() - 0.5) * 4 + 1.2,
            (Math.random() - 0.5) * 4,
            0.52 + Math.random() * 0.18,
            1.1,
            2.2,
            0.4,
            0.86,
            0.78,
            0.72,
            0.34,
            0.93
          );
        }
      }

      m.prevPos.copy(m.pos);
      m.pos.addScaledVector(m.vel, dt);

      // Update continuous tapered ribbon trail
      for (let j = MISSILE_TRAIL_POINTS - 1; j > 0; j--) {
        m.trailPoints[j].copy(m.trailPoints[j - 1]);
      }
      m.trailPoints[0].copy(m.pos);

      for (let j = 0; j < MISSILE_TRAIL_POINTS; j++) {
        const t = j / (MISSILE_TRAIL_POINTS - 1);
        if (j < MISSILE_TRAIL_POINTS - 1) {
          this.trailTanScratch.subVectors(m.trailPoints[j + 1], m.trailPoints[j]);
        } else {
          this.trailTanScratch.subVectors(m.trailPoints[j], m.trailPoints[j - 1]);
        }
        if (this.trailTanScratch.lengthSq() < 0.0001) {
          this.trailTanScratch.set(0, 0, 1);
        } else {
          this.trailTanScratch.normalize();
        }
        this.trailSideScratch.crossVectors(this.trailTanScratch, this.camForwardScratch);
        if (this.trailSideScratch.lengthSq() < 0.0001) {
          this.trailSideScratch.set(1, 0, 0);
        } else {
          this.trailSideScratch.normalize();
        }

        const widthMult = m.tier === 3 ? 1.45 : 1.0;
        const halfW = (m.ignited ? 0.34 : 0.14) * widthMult * (1 - t * 0.72) * (0.55 + Math.sin(t * Math.PI) * 0.7);
        const pIdx = j * 6;
        const pt = m.trailPoints[j];
        m.trailPositions[pIdx] = pt.x + this.trailSideScratch.x * halfW;
        m.trailPositions[pIdx + 1] = pt.y + this.trailSideScratch.y * halfW;
        m.trailPositions[pIdx + 2] = pt.z + this.trailSideScratch.z * halfW;
        m.trailPositions[pIdx + 3] = pt.x - this.trailSideScratch.x * halfW;
        m.trailPositions[pIdx + 4] = pt.y - this.trailSideScratch.y * halfW;
        m.trailPositions[pIdx + 5] = pt.z - this.trailSideScratch.z * halfW;

        const fade = Math.pow(1 - t, 1.55);
        const hot = Math.pow(1 - t, 5.0) * (m.ignited ? 1.0 : 0.35);
        let r: number;
        let g: number;
        let b: number;
        if (m.tier === 2) {
          r = 0.25 * fade + 0.9 * hot;
          g = 0.78 * fade + 2.85 * hot;
          b = 1.15 * fade + 4.4 * hot;
        } else if (m.tier === 3) {
          r = 1.1 * fade + 3.6 * hot;
          g = 0.72 * fade + 2.35 * hot;
          b = 0.18 * fade + 0.45 * hot;
        } else {
          r = 0.72 * fade + 2.6 * hot;
          g = 0.64 * fade + 1.85 * hot;
          b = 0.62 * fade + 0.85 * hot;
        }
        m.trailColors[pIdx] = r;
        m.trailColors[pIdx + 1] = g;
        m.trailColors[pIdx + 2] = b;
        m.trailColors[pIdx + 3] = r;
        m.trailColors[pIdx + 4] = g;
        m.trailColors[pIdx + 5] = b;
      }
      m.trailMesh.geometry.attributes.position.needsUpdate = true;
      m.trailMesh.geometry.attributes.color.needsUpdate = true;

      // Swept segment-to-sphere collision against enemies & boss turbines
      let detonated = false;
      const directDmg = m.tier === 3 ? 5 : 3;
      for (let j = 0; j < this.enemies.length; j++) {
        const e = this.enemies[j];
        if (!e.active) continue;
        if (
          segmentSphereHit(
            m.prevPos.x,
            m.prevPos.y,
            m.prevPos.z,
            m.pos.x,
            m.pos.y,
            m.pos.z,
            e.pos.x,
            e.pos.y,
            e.pos.z,
            e.hitRadius + 2.4
          )
        ) {
          detonated = true;
          this.spawnMissileDetonation(m.pos.x, m.pos.y, m.pos.z, m.tier);
          this.damageEnemy(e, m.pos, directDmg, true, true);
          this.applyMissileSplash(m.pos, m.tier, j);
          break;
        }
      }

      if (!detonated && this.boss.active && !this.boss.dying) {
        for (let t = 0; t < this.boss.turbines.length; t++) {
          const turb = this.boss.turbines[t];
          if (!turb.alive) continue;
          if (
            segmentSphereHit(
              m.prevPos.x,
              m.prevPos.y,
              m.prevPos.z,
              m.pos.x,
              m.pos.y,
              m.pos.z,
              turb.worldPos.x,
              turb.worldPos.y,
              turb.worldPos.z,
              7.2
            )
          ) {
            detonated = true;
            this.callbacks.onHitMarker(true);
            this.spawnMissileDetonation(m.pos.x, m.pos.y, m.pos.z, m.tier);
            this.spawnExplosion(m.pos.x, m.pos.y, m.pos.z, m.tier === 3 ? 1.45 : 1.15);
            this.callbacks.onExplosionAudio(0.85);
            this.callbacks.onShake(m.tier === 3 ? 0.34 : 0.26);
            this.boss.damageTurbine(turb, directDmg);
            this.callbacks.onScore(m.tier === 3 ? 180 : 120, false);
            this.applyMissileSplash(m.pos, m.tier, -1);
            break;
          }
        }
      }

      if (detonated) {
        m.active = false;
        m.mesh.visible = false;
        m.trailMesh.visible = false;
        continue;
      }

      this.dummyDir.copy(m.vel).normalize();
      m.mesh.position.copy(m.pos);
      m.mesh.quaternion.setFromUnitVectors(this.upAxis, this.dummyDir);
    }

    // Update enemy lasers with swept segment-to-sphere player collision
    for (let i = 0; i < this.enemyBolts.length; i++) {
      const b = this.enemyBolts[i];
      if (!b.active) continue;

      b.life += dt;
      if (b.life >= b.maxLife || b.pos.z > 55) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      b.prevPos.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);

      if (
        activeCombat &&
        b.vel.z > 0 &&
        b.pos.z > -65 &&
        b.pos.z < playerPos.z + 3
      ) {
        const dx = b.pos.x - playerPos.x;
        const dy = b.pos.y - playerPos.y;
        const prox = THREE.MathUtils.clamp(1 - Math.abs(playerPos.z - b.pos.z) / 65, 0.15, 1);
        if (Math.abs(dx) < 22 && Math.abs(dy) < 18) {
          if (dx < -2.2) this.threats.left = Math.max(this.threats.left, prox);
          else if (dx > 2.2) this.threats.right = Math.max(this.threats.right, prox);
          if (dy > 2.2) this.threats.top = Math.max(this.threats.top, prox);
          else if (dy < -2.2) this.threats.bottom = Math.max(this.threats.bottom, prox);
        }
      }

      if (
        activeCombat &&
        segmentSphereHit(
          b.prevPos.x,
          b.prevPos.y,
          b.prevPos.z,
          b.pos.x,
          b.pos.y,
          b.pos.z,
          playerPos.x,
          playerPos.y,
          playerPos.z,
          2.35
        )
      ) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 10, 3.8, 0.45, 0.25);
        this.callbacks.onPlayerHit(11);
        continue;
      }

      this.dummyDir.copy(b.vel).normalize();
      this.dummyQuat.setFromUnitVectors(this.upAxis, this.dummyDir);
      this.dummyScale.set(1, 1, 1);
      this.dummyMat.compose(b.pos, this.dummyQuat, this.dummyScale);
      this.enemyBoltInst.setMatrixAt(i, this.dummyMat);
    }
    this.enemyBoltInst.instanceMatrix.needsUpdate = true;

    // Update additive glow/fireball/spark sprite pool
    let addDirty = false;
    for (let i = 0; i < this.addParticles.length; i++) {
      const p = this.addParticles[i];
      if (!p.active) continue;
      addDirty = true;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.addInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      const t = p.life / p.maxLife;
      p.vel.y += p.gravity * dt;
      p.vel.multiplyScalar(Math.pow(p.drag, dt * 60));
      p.pos.addScaledVector(p.vel, dt);
      p.rot += p.rotSpeed * dt;

      const s = Math.max(0.02, p.scale + p.grow * t);
      this.rollQuat.setFromAxisAngle(this.zAxis, p.rot);
      this.dummyQuat.copy(this.lastCamQuat).multiply(this.rollQuat);
      this.dummyScale.set(s, s, 1);
      this.dummyMat.compose(p.pos, this.dummyQuat, this.dummyScale);
      this.addInst.setMatrixAt(i, this.dummyMat);

      const fade = (1 - t) * (1 - t * 0.45);
      this.dummyColor.setRGB(p.r * fade, p.g * fade, p.b * fade);
      this.addInst.setColorAt(i, this.dummyColor);
    }
    if (addDirty) {
      this.addInst.instanceMatrix.needsUpdate = true;
      this.addInst.instanceColor!.needsUpdate = true;
    }

    // Update alpha smoke/spray sprite pool
    let alphaDirty = false;
    for (let i = 0; i < this.alphaParticles.length; i++) {
      const p = this.alphaParticles[i];
      if (!p.active) continue;
      alphaDirty = true;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.alphaInst.setMatrixAt(i, ZERO_SCALE);
        this.alphaOpacityAttr.setX(i, 0);
        continue;
      }

      const t = p.life / p.maxLife;
      p.vel.y += p.gravity * dt;
      p.vel.multiplyScalar(Math.pow(p.drag, dt * 60));
      p.pos.addScaledVector(p.vel, dt);
      p.rot += p.rotSpeed * dt;

      const s = Math.max(0.05, p.scale + p.grow * t);
      this.rollQuat.setFromAxisAngle(this.zAxis, p.rot);
      this.dummyQuat.copy(this.lastCamQuat).multiply(this.rollQuat);
      this.dummyScale.set(s, s, 1);
      this.dummyMat.compose(p.pos, this.dummyQuat, this.dummyScale);
      this.alphaInst.setMatrixAt(i, this.dummyMat);

      const fadeIn = Math.min(1, t * 8);
      const fadeOut = 1 - t;
      this.alphaTintAttr.setXYZ(i, p.r, p.g, p.b);
      this.alphaOpacityAttr.setX(i, p.alpha * fadeIn * fadeOut * fadeOut);
    }
    if (alphaDirty) {
      this.alphaInst.instanceMatrix.needsUpdate = true;
      this.alphaTintAttr.needsUpdate = true;
      this.alphaOpacityAttr.needsUpdate = true;
    }

    // Update expanding shockwave rings
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;

      sw.life += dt;
      if (sw.life >= sw.maxLife) {
        sw.active = false;
        sw.mesh.visible = false;
        sw.mat.opacity = 0;
        continue;
      }

      const t = sw.life / sw.maxLife;
      const ease = 1 - Math.pow(1 - t, 2.3);
      const s = THREE.MathUtils.lerp(sw.scaleStart, sw.scaleEnd, ease);
      const fade = (1 - t) * (1 - t);
      sw.mesh.scale.set(s, s, 1);
      sw.mesh.quaternion.copy(this.lastCamQuat);
      sw.mat.opacity = fade * 0.92;
      sw.mat.color.setRGB(sw.r * (0.45 + fade * 0.55), sw.g * (0.45 + fade * 0.55), sw.b * (0.45 + fade * 0.55));
    }

    // Update Nanite Repair / Overcharge Pickups (drift + 18m magnetic pull)
    for (let i = 0; i < this.pickups.length; i++) {
      const pk = this.pickups[i];
      if (!pk.active) continue;

      pk.life += dt;
      pk.phase += dt;
      if (pk.life > 12 || pk.pos.z > 32) {
        pk.active = false;
        pk.group.visible = false;
        continue;
      }

      const distSq = pk.pos.distanceToSquared(playerPos);
      if (distSq < 18 * 18) {
        this.dummyDir.subVectors(playerPos, pk.pos).normalize();
        pk.vel.lerp(this.scratchA.copy(this.dummyDir).multiplyScalar(68), Math.min(1, dt * 8));
      } else {
        pk.vel.z = THREE.MathUtils.lerp(pk.vel.z, 34, Math.min(1, dt * 2.5));
        pk.vel.x *= Math.pow(0.95, dt * 60);
        pk.vel.y = Math.sin(pk.phase * 3.5) * 2.5;
      }

      pk.pos.addScaledVector(pk.vel, dt);
      pk.group.position.copy(pk.pos);
      pk.group.rotation.y += dt * 3.2;
      pk.group.rotation.x += dt * 1.8;

      if (activeCombat && pk.pos.distanceToSquared(playerPos) <= 3.8 * 3.8) {
        pk.active = false;
        pk.group.visible = false;
        this.spawnImpactSparks(pk.pos.x, pk.pos.y, pk.pos.z, 14, 1.8, 3.6, 3.8);
        this.callbacks.onPickup(12, 25);
      }
    }
  }

  private spawnNanitePickup(x: number, y: number, z: number): void {
    for (let i = 0; i < this.pickups.length; i++) {
      const pk = this.pickups[i];
      if (!pk.active) {
        pk.active = true;
        pk.pos.set(x, y, z);
        pk.vel.set((Math.random() - 0.5) * 8, 4, 24);
        pk.life = 0;
        pk.phase = Math.random() * Math.PI * 2;
        pk.group.position.copy(pk.pos);
        pk.group.visible = true;
        return;
      }
    }
  }

  private resolveTargetPos(kind: 'enemy' | 'turbine', index: number, out: THREE.Vector3): boolean {
    if (kind === 'turbine') {
      if (!this.boss.active || this.boss.dying || index < 0 || index >= this.boss.turbines.length) {
        return false;
      }
      const t = this.boss.turbines[index];
      if (!t.alive) return false;
      out.copy(t.worldPos);
      return true;
    }
    if (index < 0 || index >= this.enemies.length) return false;
    const e = this.enemies[index];
    if (!e.active) return false;
    out.copy(e.pos);
    return true;
  }

  private findNearestFallbackTarget(fromPos: THREE.Vector3, missile: HomingMissile): boolean {
    let bestD2 = Infinity;
    let found = false;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      const d2 = fromPos.distanceToSquared(e.pos);
      if (d2 < bestD2) {
        bestD2 = d2;
        missile.targetKind = 'enemy';
        missile.targetIndex = i;
        found = true;
      }
    }

    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive) continue;
        const d2 = fromPos.distanceToSquared(t.worldPos);
        if (d2 < bestD2) {
          bestD2 = d2;
          missile.targetKind = 'turbine';
          missile.targetIndex = i;
          found = true;
        }
      }
    }

    return found;
  }

  private applyMissileSplash(center: THREE.Vector3, tier: SuitTier, excludeEnemyIndex: number): void {
    if (tier === 1) return;
    const radius = tier === 2 ? 24 : 16;
    const radiusSq = radius * radius;
    const sr = tier === 2 ? 0.85 : 4.6;
    const sg = tier === 2 ? 2.9 : 2.8;
    const sb = tier === 2 ? 4.6 : 0.55;

    for (let i = 0; i < this.enemies.length; i++) {
      if (i === excludeEnemyIndex) continue;
      const e = this.enemies[i];
      if (!e.active) continue;
      if (e.pos.distanceToSquared(center) <= radiusSq) {
        this.spawnImpactSparks(e.pos.x, e.pos.y, e.pos.z, 8, sr, sg, sb);
        this.damageEnemy(e, e.pos, 2, true);
      }
    }
  }

  private spawnMissileDetonation(x: number, y: number, z: number, tier: SuitTier = 1): void {
    if (tier === 2) {
      this.spawnAdditiveParticle(x, y, z, 0, 0, 0, 0.24, 5.2, 6.4, 0, 1.0, 3.4, 4.8, 0.88);
      this.spawnImpactSparks(x, y, z, 14, 0.85, 2.9, 4.6);
      this.spawnShockwave(x, y, z, 1.4, 16.5, 0.42, 0.85, 3.0, 4.8);
    } else if (tier === 3) {
      this.spawnAdditiveParticle(x, y, z, 0, 0, 0, 0.28, 5.8, 7.2, 0, 4.8, 3.1, 0.65, 0.88);
      this.spawnImpactSparks(x, y, z, 16, 4.8, 2.9, 0.55);
      this.spawnShockwave(x, y, z, 1.5, 15.0, 0.4, 4.8, 2.85, 0.55);
    } else {
      this.spawnAdditiveParticle(x, y, z, 0, 0, 0, 0.22, 4.4, 5.2, 0, 4.6, 3.1, 1.35, 0.88);
      this.spawnShockwave(x, y, z, 1.0, 9.2, 0.34, 4.2, 2.35, 0.72);
    }
    for (let i = 0; i < 6; i++) {
      this.spawnAlphaParticle(
        x + (Math.random() - 0.5) * 2.2,
        y + (Math.random() - 0.5) * 2.2,
        z + (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 14,
        3 + Math.random() * 9,
        (Math.random() - 0.5) * 14,
        0.62 + Math.random() * 0.28,
        2.0,
        3.4,
        1.4,
        0.52,
        0.46,
        0.48,
        0.56,
        0.93
      );
    }
  }

  /** Spawns an enemy at a fixed position for the scripted demo timeline. */
  public spawnDemoEnemy(
    kind: 'drone' | 'turret',
    x: number,
    y: number,
    z: number,
    zTarget: number,
    calm = false
  ): boolean {
    const slot = this.spawnEnemy(kind);
    if (!slot) return false;
    slot.zTarget = zTarget;
    slot.targetOffset.set(x, y, zTarget);
    slot.pos.set(x, y, z);
    if (calm) {
      slot.strafeAmp = 2.5;
      slot.bobAmp = 1.2;
      slot.jinkTimer = 99;
    }
    slot.group.position.copy(slot.pos);
    return true;
  }

  public spawnDemoBoss(entryProgress: number): void {
    if (this.boss.active) return;
    this.boss.spawn();
    this.boss.fastForwardEntry(entryProgress);
    this.callbacks.onBossAlertAudio();
    this.callbacks.onShake(0.3);
  }

  public getBossWorldPosition(out: THREE.Vector3): boolean {
    if (!this.boss.active || this.boss.dying) return false;
    out.copy(this.boss.group.position);
    return true;
  }

  /** Nearest active enemy ahead of the given point (demo auto-aim only). */
  public getNearestEnemyAhead(from: THREE.Vector3, out: THREE.Vector3): boolean {
    let best = Infinity;
    let found = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.pos.z > from.z - 20) continue;
      const d = e.pos.distanceToSquared(from);
      if (d < best && d < 260 * 260) {
        best = d;
        out.copy(e.pos);
        found = true;
      }
    }
    return found;
  }

  /** Writes active enemy world positions sorted left-to-right by X (demo lock brackets). */
  public demoGetActiveEnemies(out: THREE.Vector3[], maxCount: number): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length && count < maxCount && count < out.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      out[count].copy(e.pos);
      count++;
    }
    // Simple insertion sort by X (maxCount <= 12)
    for (let i = 1; i < count; i++) {
      const keyX = out[i].x;
      const keyY = out[i].y;
      const keyZ = out[i].z;
      let j = i - 1;
      while (j >= 0 && out[j].x > keyX) {
        out[j + 1].copy(out[j]);
        j--;
      }
      out[j + 1].set(keyX, keyY, keyZ);
    }
    return count;
  }

  /** Acquires up to maxCount active enemies sorted left-to-right (bypasses tier lock cap in demo). */
  public demoAcquireSalvoTargets(maxCount: number): LockTargetRef[] {
    const items: { index: number; x: number }[] = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      items.push({ index: i, x: e.pos.x });
    }
    items.sort((a, b) => a.x - b.x);
    const out: LockTargetRef[] = [];
    for (let i = 0; i < items.length && i < maxCount; i++) {
      out.push({ kind: 'enemy', index: items[i].index });
    }
    return out;
  }

  /** Clears active enemies and enemy bolts between demo acts without resetting the boss. */
  public demoClearEnemies(): void {
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].active = false;
      this.enemies[i].group.visible = false;
      this.enemies[i].hitFlash = 0;
      this.enemies[i].ultTickCooldown = 0;
      this.enemies[i].stunTimer = 0;
      this.enemies[i].armorMat.emissiveIntensity = 0;
    }
    for (let i = 0; i < this.enemyBolts.length; i++) {
      this.enemyBolts[i].active = false;
      this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.enemyBoltInst.instanceMatrix.needsUpdate = true;
  }

  private spawnEnemy(kind: EnemyKind): Enemy | null {
    let slot: Enemy | null = null;
    for (let i = 0; i < this.enemies.length; i++) {
      if (!this.enemies[i].active && this.enemies[i].kind === kind) {
        slot = this.enemies[i];
        break;
      }
    }
    if (!slot) return null;

    const tier = Math.max(0, this.wave - 1);
    const agilityScale = Math.min(1.7, 1 + tier * 0.08);
    const basePoints = kind === 'drone' ? 200 : 450;

    slot.active = true;
    slot.maxHp =
      kind === 'drone'
        ? Math.min(8, 2 + Math.floor(tier * 0.75))
        : Math.min(16, 5 + tier);
    slot.hp = slot.maxHp;
    slot.points = Math.round(basePoints * (1 + tier * 0.12));
    slot.hitFlash = 0;
    slot.ultTickCooldown = 0;
    slot.stunTimer = 0;
    slot.armorMat.emissiveIntensity = 0;
    slot.chargeTime = 0;
    slot.phase = Math.random() * Math.PI * 2;
    slot.strafeAmp = (kind === 'drone' ? 9 + Math.random() * 14 : 4 + Math.random() * 7) * agilityScale;
    slot.strafeFreq = (kind === 'drone' ? 1.1 + Math.random() * 0.85 : 0.45 + Math.random() * 0.35) * agilityScale;
    slot.bobAmp = (kind === 'drone' ? 2.4 + Math.random() * 3.6 : 1.4 + Math.random() * 2.0) * agilityScale;
    slot.jinkTimer = 2.2 + Math.random() * 2.4;
    slot.jinkOffset = 0;
    slot.exhaustTimer = 0;
    slot.zTarget = kind === 'drone' ? -55 - Math.random() * 75 : -88 - Math.random() * 88;
    slot.fireCooldown = Math.max(0.7, 1.5 - tier * 0.08) + Math.random() * 1.1;

    if (tier >= 1) {
      const heat = Math.min(1, tier * 0.16);
      slot.armorMat.color.setRGB(0.36 + heat * 0.12, 0.34 - heat * 0.05, 0.39 - heat * 0.08);
      slot.coreMat.color.setRGB(3.2 + heat * 0.9, 0.26 + heat * 0.55, 0.18);
    } else {
      slot.armorMat.color.setHex(kind === 'drone' ? 0x626c7e : 0x505868);
      slot.coreMat.color.setRGB(3.2, 0.26, 0.18);
    }

    const spawnMaxY = MAX_ALT_Y - 4;
    const targetY = THREE.MathUtils.clamp(
      kind === 'drone' ? 10 + Math.random() * 28 : 14 + Math.random() * 24,
      MIN_ALT_Y + 4,
      spawnMaxY
    );
    slot.targetOffset.set(
      (Math.random() - 0.5) * 56,
      targetY,
      slot.zTarget
    );

    slot.pos.set(
      (Math.random() - 0.5) * 66,
      THREE.MathUtils.clamp(targetY + (Math.random() - 0.5) * 8, MIN_ALT_Y + 4, spawnMaxY),
      -340 - Math.random() * 110
    );
    slot.group.position.copy(slot.pos);
    slot.group.visible = true;
    return slot;
  }

  private fireEnemyLaser(origin: THREE.Vector3, playerPos: THREE.Vector3, speed: number, xOffset: number): void {
    let slot: Projectile | null = null;
    for (let i = 0; i < this.enemyBolts.length; i++) {
      if (!this.enemyBolts[i].active) {
        slot = this.enemyBolts[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.set(origin.x + xOffset, origin.y - 0.2, origin.z + 2.2);
    slot.prevPos.copy(slot.pos);
    slot.life = 0;
    slot.maxLife = 4.2;

    const tier = Math.max(0, this.wave - 1);
    const spreadScale = Math.max(0.45, 1 - tier * 0.07);
    const leadFactor = Math.min(0.45, tier * 0.065);
    const dist = slot.pos.distanceTo(playerPos);
    const tFlight = Math.min(1.4, dist / Math.max(60, speed));

    const aimX = playerPos.x + this.playerVelScratch.x * tFlight * leadFactor + (Math.random() - 0.5) * 3.8 * spreadScale;
    const aimY = playerPos.y + this.playerVelScratch.y * tFlight * leadFactor + (Math.random() - 0.5) * 2.6 * spreadScale;

    this.dummyDir.set(aimX - slot.pos.x, aimY - slot.pos.y, playerPos.z - slot.pos.z).normalize();
    slot.vel.copy(this.dummyDir).multiplyScalar(speed);
  }

  private damageEnemy(
    enemy: Enemy,
    hitPos: THREE.Vector3,
    damage: number,
    grantUlt: boolean,
    countedShot = false
  ): void {
    enemy.hp -= damage;
    enemy.hitFlash = 0.085;
    this.callbacks.onHitMarker(countedShot);

    if (enemy.hp <= 0) {
      enemy.active = false;
      enemy.group.visible = false;
      const isTurret = enemy.kind === 'turret';
      this.spawnExplosion(enemy.pos.x, enemy.pos.y, enemy.pos.z, isTurret ? 1.38 : 1.0);
      this.spawnShockwave(enemy.pos.x, enemy.pos.y, enemy.pos.z, 1.4, isTurret ? 14 : 10.5, 0.42, 3.8, 1.55, 0.42);
      const distScale = THREE.MathUtils.clamp(1.25 - Math.abs(enemy.pos.z) / 220, 0.3, 1.0);
      this.callbacks.onExplosionAudio(distScale);
      this.callbacks.onShake(isTurret ? 0.42 : 0.26);
      this.callbacks.onScore(enemy.points, true);
      if (grantUlt) {
        this.callbacks.onUltCharge(isTurret ? 22 : 14);
      }
      if (isTurret && Math.random() < 0.65) {
        this.spawnNanitePickup(enemy.pos.x, enemy.pos.y, enemy.pos.z);
      }
    } else {
      this.spawnImpactSparks(hitPos.x, hitPos.y, hitPos.z, 7, 1.6, 3.0, 4.4);
      this.callbacks.onScore(20, false);
    }
  }

  private spawnImpactSparks(
    x: number,
    y: number,
    z: number,
    count: number,
    r: number,
    g: number,
    b: number
  ): void {
    for (let i = 0; i < count; i++) {
      this.spawnAdditiveParticle(
        x,
        y,
        z,
        (Math.random() - 0.5) * 38,
        (Math.random() - 0.5) * 38,
        (Math.random() - 0.5) * 38,
        0.22 + Math.random() * 0.16,
        1.1 + Math.random() * 0.7,
        -0.5,
        -8,
        r,
        g,
        b,
        0.92
      );
    }
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    scaleStart: number,
    scaleEnd: number,
    maxLife: number,
    r: number,
    g: number,
    b: number
  ): void {
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.life = 0;
    sw.maxLife = maxLife;
    sw.scaleStart = scaleStart;
    sw.scaleEnd = scaleEnd;
    sw.r = r;
    sw.g = g;
    sw.b = b;
    sw.mesh.position.set(x, y, z);
    sw.mesh.scale.set(scaleStart, scaleStart, 1);
    sw.mesh.quaternion.copy(this.lastCamQuat);
    sw.mat.color.setRGB(r, g, b);
    sw.mat.opacity = 0.92;
    sw.mesh.visible = true;
  }

  public spawnExplosion(x: number, y: number, z: number, scaleMult = 1): void {
    // White-yellow HDR core flash
    for (let i = 0; i < 4; i++) {
      this.spawnAdditiveParticle(
        x + (Math.random() - 0.5) * 2.0,
        y + (Math.random() - 0.5) * 2.0,
        z + (Math.random() - 0.5) * 2.0,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        0.22 + Math.random() * 0.14,
        (5.4 + Math.random() * 2.4) * scaleMult,
        8.5 * scaleMult,
        0,
        4.2,
        2.65,
        0.85,
        0.9
      );
    }

    // Expanding fireball puffs
    for (let i = 0; i < 12; i++) {
      const spd = (10 + Math.random() * 26) * scaleMult;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      this.spawnAdditiveParticle(
        x,
        y,
        z,
        Math.sin(ph) * Math.cos(th) * spd,
        Math.cos(ph) * spd,
        Math.sin(ph) * Math.sin(th) * spd,
        0.44 + Math.random() * 0.28,
        (3.4 + Math.random() * 2.2) * scaleMult,
        6.5 * scaleMult,
        -5,
        3.1,
        0.92,
        0.16,
        0.93
      );
    }

    // Fast amber-gold spark glow streaks
    for (let i = 0; i < 12; i++) {
      const spd = (28 + Math.random() * 44) * scaleMult;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      this.spawnAdditiveParticle(
        x,
        y,
        z,
        Math.sin(ph) * Math.cos(th) * spd,
        Math.cos(ph) * spd,
        Math.sin(ph) * Math.sin(th) * spd,
        0.34 + Math.random() * 0.28,
        0.95 + Math.random() * 0.55,
        -0.4,
        -18,
        3.8,
        2.15,
        0.58,
        0.96
      );
    }

    // Soft dark billowing smoke plumes
    for (let i = 0; i < 9; i++) {
      this.spawnAlphaParticle(
        x + (Math.random() - 0.5) * 3.5,
        y + (Math.random() - 0.5) * 3.5,
        z + (Math.random() - 0.5) * 3.5,
        (Math.random() - 0.5) * 14,
        4 + Math.random() * 14,
        (Math.random() - 0.5) * 14,
        0.85 + Math.random() * 0.5,
        (3.2 + Math.random() * 2.1) * scaleMult,
        7.5 * scaleMult,
        2.5,
        0.18,
        0.15,
        0.19,
        0.74,
        0.94
      );
    }
  }

  private spawnAdditiveParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    scale: number,
    grow: number,
    gravity: number,
    r: number,
    g: number,
    b: number,
    drag: number
  ): void {
    const p = this.addParticles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_ADD_PARTICLES;
    p.active = true;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.life = 0;
    p.maxLife = maxLife;
    p.scale = scale;
    p.grow = grow;
    p.gravity = gravity;
    p.r = r;
    p.g = g;
    p.b = b;
    p.alpha = 1;
    p.drag = drag;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 2.2;
  }

  private spawnAlphaParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    scale: number,
    grow: number,
    gravity: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    drag: number
  ): void {
    const p = this.alphaParticles[this.alphaCursor];
    this.alphaCursor = (this.alphaCursor + 1) % MAX_ALPHA_PARTICLES;
    p.active = true;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.life = 0;
    p.maxLife = maxLife;
    p.scale = scale;
    p.grow = grow;
    p.gravity = gravity;
    p.r = r;
    p.g = g;
    p.b = b;
    p.alpha = alpha;
    p.drag = drag;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 1.4;
  }
}
