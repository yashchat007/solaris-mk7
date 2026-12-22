import * as THREE from 'three';
import { BossCarrier, CarrierTurbine } from './BossCarrier';
import { CANYON_HALF_WIDTH, MAX_ALT_Y, MIN_ALT_Y, MissileLockScreen } from './types';

interface Projectile {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export interface LockTargetRef {
  kind: 'enemy' | 'turbine';
  index: number;
}

interface HomingMissile {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  targetKind: 'enemy' | 'turbine';
  targetIndex: number;
  smokeTimer: number;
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
  drag: number;
}

type EnemyKind = 'drone' | 'turret';

interface Enemy {
  active: boolean;
  kind: EnemyKind;
  group: THREE.Group;
  armorMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshBasicMaterial;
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
  points: number;
  zTarget: number;
  ultTickCooldown: number;
}

export interface CombatCallbacks {
  onScore: (points: number, isKill: boolean) => void;
  onUltCharge: (amount: number) => void;
  onPlayerHit: (damage: number) => void;
  onWaveChange: (wave: number) => void;
  onBanner: (text: string, duration: number) => void;
  onBossAlertAudio: () => void;
  onShake: (amount: number) => void;
  onHitMarker: () => void;
  onExplosionAudio: (distanceScale: number) => void;
  onEnemyLaserAudio: () => void;
}

const MAX_PLAYER_BOLTS = 48;
const MAX_ENEMY_BOLTS = 112;
const MAX_MISSILES = 16;
const MAX_PARTICLES = 640;
const DRONE_POOL_SIZE = 12;
const TURRET_POOL_SIZE = 8;

const ZERO_SCALE = new THREE.Matrix4().makeScale(0, 0, 0);

export class CombatSystem {
  private readonly playerBoltInst: THREE.InstancedMesh;
  private readonly enemyBoltInst: THREE.InstancedMesh;
  private readonly missileInst: THREE.InstancedMesh;
  private readonly particleInst: THREE.InstancedMesh;

  private readonly playerBolts: Projectile[] = [];
  private readonly enemyBolts: Projectile[] = [];
  private readonly missiles: HomingMissile[] = [];
  private readonly particles: Particle[] = [];
  private readonly enemies: Enemy[] = [];
  private readonly boss: BossCarrier;

  private particleCursor = 0;
  private wave = 1;
  private waveSpawnRemaining = 0;
  private waveCooldown = 0;
  private spawnTimer = 0;
  private elapsed = 0;
  private nextBossKills = 15;
  private turbineUltCooldowns = [0, 0, 0, 0];

  // Scratch math objects (zero allocations per frame)
  private readonly dummyDir = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly dummyMat = new THREE.Matrix4();
  private readonly dummyColor = new THREE.Color();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly projVec = new THREE.Vector3();
  private readonly scratchA = new THREE.Vector3();
  private readonly scratchB = new THREE.Vector3();
  private readonly targetPosScratch = new THREE.Vector3();

  private readonly callbacks: CombatCallbacks;

  public lockedEnemyPos = new THREE.Vector3();
  public hasLockedTarget = false;

  constructor(scene: THREE.Scene, callbacks: CombatCallbacks) {
    this.callbacks = callbacks;

    // 1. Player Repulsor Bolts (HDR blue-white plasma)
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
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.8,
      });
      this.playerBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.playerBoltInst.instanceMatrix.needsUpdate = true;

    // 2. Enemy Red Laser Bursts + Boss Flak Bolts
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
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 4.5,
      });
      this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.enemyBoltInst.instanceMatrix.needsUpdate = true;

    // 3. Shoulder Homing Plasma Micro-Missiles (pre-allocated InstancedMesh)
    const missileGeo = new THREE.ConeGeometry(0.24, 1.9, 6);
    const missileMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 3.6, 4.8),
      toneMapped: false,
    });
    this.missileInst = new THREE.InstancedMesh(missileGeo, missileMat, MAX_MISSILES);
    this.missileInst.frustumCulled = false;
    scene.add(this.missileInst);

    for (let i = 0; i < MAX_MISSILES; i++) {
      this.missiles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 3.4,
        targetKind: 'enemy',
        targetIndex: -1,
        smokeTimer: 0,
      });
      this.missileInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.missileInst.instanceMatrix.needsUpdate = true;

    // 4. Unified Pre-Allocated Particle Pool
    const partGeo = new THREE.OctahedronGeometry(0.5, 0);
    const partMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    this.particleInst = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    this.particleInst.frustumCulled = false;
    scene.add(this.particleInst);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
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
        drag: 0.96,
      });
      this.particleInst.setMatrixAt(i, ZERO_SCALE);
      this.particleInst.setColorAt(i, this.dummyColor.setRGB(1, 1, 1));
    }
    this.particleInst.instanceMatrix.needsUpdate = true;
    this.particleInst.instanceColor!.needsUpdate = true;

    // 5. High-Altitude Aerial Gunship / Assault Carrier Boss (pre-allocated)
    this.boss = new BossCarrier(scene, {
      onFireFlak: (origin, playerPos) => {
        this.fireEnemyLaser(origin, playerPos, 118, -0.7);
        this.fireEnemyLaser(origin, playerPos, 118, 0.7);
        this.callbacks.onEnemyLaserAudio();
      },
      onSpawnExplosion: (x, y, z, scale) => this.spawnExplosion(x, y, z, scale),
      onSpawnSmoke: (x, y, z) => {
        this.spawnParticle(
          x + (Math.random() - 0.5) * 3,
          y,
          z + (Math.random() - 0.5) * 3,
          (Math.random() - 0.5) * 6,
          6 + Math.random() * 6,
          12 + Math.random() * 8,
          0.95 + Math.random() * 0.4,
          2.2,
          3.8,
          2.5,
          0.16,
          0.14,
          0.16,
          0.95
        );
      },
      onTurbineDestroyed: (remaining) => {
        this.callbacks.onScore(1000, false);
        this.callbacks.onUltCharge(28);
        if (remaining > 0) {
          this.callbacks.onBanner(`TURBINE DESTROYED // ${remaining} REMAINING`, 1.7);
        } else {
          this.callbacks.onBanner('ALL TURBINES DOWN // CARRIER CRITICAL', 2.2);
        }
      },
      onBossDestroyed: () => {
        this.callbacks.onScore(5000, false);
        this.callbacks.onUltCharge(50);
        this.callbacks.onBanner('ASSAULT CARRIER DESTROYED +5000', 2.6);
      },
      onShake: (amount) => this.callbacks.onShake(amount),
      onExplosionAudio: (scale) => this.callbacks.onExplosionAudio(scale),
    });

    // 6. Pre-allocated Rogue Drone Pool
    const wingGeo = new THREE.BoxGeometry(3.8, 0.28, 1.4);
    const fuselageGeo = new THREE.OctahedronGeometry(1.05, 0);
    const finGeo = new THREE.BoxGeometry(0.28, 1.2, 1.3);
    const eyeGeo = new THREE.SphereGeometry(0.46, 8, 6);
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1a1d24,
      metalness: 0.8,
      roughness: 0.35,
    });

    for (let i = 0; i < DRONE_POOL_SIZE; i++) {
      const armorMat = new THREE.MeshStandardMaterial({
        color: 0x4b5362,
        metalness: 0.84,
        roughness: 0.26,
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

      const backThruster = new THREE.Mesh(eyeGeo, coreMat);
      backThruster.position.set(0, 0, -1.5);
      backThruster.scale.set(0.75, 0.75, 0.75);
      g.add(backThruster);

      g.visible = false;
      scene.add(g);

      this.enemies.push({
        active: false,
        kind: 'drone',
        group: g,
        armorMat,
        coreMat,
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
        points: 200,
        zTarget: -90,
        ultTickCooldown: 0,
      });
    }

    // 7. Pre-allocated Flying Turret Pool
    const coreGeo = new THREE.CylinderGeometry(1.75, 2.15, 2.6, 8);
    const shieldGeo = new THREE.BoxGeometry(0.45, 3.2, 1.65);
    const barrelGeo = new THREE.CylinderGeometry(0.24, 0.28, 3.4, 6);
    barrelGeo.rotateX(Math.PI / 2);
    const turretEyeGeo = new THREE.SphereGeometry(0.68, 8, 6);

    for (let i = 0; i < TURRET_POOL_SIZE; i++) {
      const armorMat = new THREE.MeshStandardMaterial({
        color: 0x3b404d,
        metalness: 0.86,
        roughness: 0.24,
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

      g.visible = false;
      scene.add(g);

      this.enemies.push({
        active: false,
        kind: 'turret',
        group: g,
        armorMat,
        coreMat,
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
        points: 450,
        zTarget: -120,
        ultTickCooldown: 0,
      });
    }
  }

  public reset(): void {
    this.wave = 1;
    this.waveSpawnRemaining = 5;
    this.waveCooldown = 0;
    this.spawnTimer = 0.5;
    this.hasLockedTarget = false;
    this.nextBossKills = 15;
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
      this.missileInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.missileInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
      this.particleInst.setMatrixAt(i, ZERO_SCALE);
    }
    this.particleInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].active = false;
      this.enemies[i].group.visible = false;
      this.enemies[i].hitFlash = 0;
      this.enemies[i].armorMat.emissiveIntensity = 0;
    }

    this.callbacks.onWaveChange(this.wave);
  }

  public startWave1(): void {
    this.wave = 1;
    this.waveSpawnRemaining = 5;
    this.waveCooldown = 0;
    this.spawnTimer = 0.2;
    this.callbacks.onWaveChange(this.wave);
  }

  public checkBossTrigger(totalKills: number): void {
    if (!this.boss.active && totalKills >= this.nextBossKills) {
      this.nextBossKills += 15;
      this.boss.spawn();
      this.callbacks.onBossAlertAudio();
      this.callbacks.onBanner('WARNING // ASSAULT CARRIER DESCENDING', 2.8);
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

  public acquireNextMissileLock(
    camera: THREE.Camera,
    existing: readonly LockTargetRef[]
  ): LockTargetRef | null {
    if (existing.length >= 4) return null;

    let bestRef: LockTargetRef | null = null;
    let bestDistCenter = Infinity;

    const alreadyLocked = (kind: 'enemy' | 'turbine', index: number): boolean => {
      for (let i = 0; i < existing.length; i++) {
        if (existing[i].kind === kind && existing[i].index === index) return true;
      }
      return false;
    };

    // Scan visible boss turbines first when boss is active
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

    // Scan visible enemy drones & turrets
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

    return bestRef;
  }

  public projectMissileLocks(
    locks: LockTargetRef[],
    camera: THREE.Camera,
    width: number,
    height: number,
    outScreens: MissileLockScreen[]
  ): void {
    // Prune dead targets in-place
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

  public fireHomingMissile(
    origin: THREE.Vector3,
    launchVel: THREE.Vector3,
    target: LockTargetRef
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
    slot.vel.copy(launchVel);
    slot.life = 0;
    slot.maxLife = 3.5;
    slot.targetKind = target.kind;
    slot.targetIndex = target.index;
    slot.smokeTimer = 0;

    // Launch flash sparks
    this.spawnImpactSparks(origin.x, origin.y, origin.z, 5, 2.2, 3.6, 4.5);
  }

  public applyUltimateSweep(
    dt: number,
    originL: THREE.Vector3,
    dirL: THREE.Vector3,
    originR: THREE.Vector3,
    dirR: THREE.Vector3
  ): void {
    // Tick cooldowns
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

    // Helper: check if world point is sliced by either beam ray (generous beam radius)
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

    // Slice through active drones & turrets with sparks
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.ultTickCooldown > 0) continue;
      if (isHitByBeams(e.pos, e.hitRadius + 7.5)) {
        e.ultTickCooldown = 0.12;
        this.spawnImpactSparks(e.pos.x, e.pos.y, e.pos.z, 10, 4.0, 1.1, 2.2);
        this.damageEnemy(e, e.pos, 3, false);
      }
    }

    // Slice Boss Carrier turbines
    if (this.boss.active && !this.boss.dying) {
      for (let i = 0; i < this.boss.turbines.length; i++) {
        const t = this.boss.turbines[i];
        if (!t.alive || this.turbineUltCooldowns[i] > 0) continue;
        if (isHitByBeams(t.worldPos, 9.5)) {
          this.turbineUltCooldowns[i] = 0.14;
          this.callbacks.onHitMarker();
          this.spawnImpactSparks(t.worldPos.x, t.worldPos.y, t.worldPos.z, 12, 4.2, 1.3, 2.5);
          this.boss.damageTurbine(t, 2);
          this.callbacks.onScore(60, false);
        }
      }
    }

    // Vaporize incoming enemy red lasers inside the twin beam fan
    for (let i = 0; i < this.enemyBolts.length; i++) {
      const b = this.enemyBolts[i];
      if (!b.active) continue;
      if (isHitByBeams(b.pos, 6.0)) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 4, 2.2, 3.8, 4.6);
      }
    }
  }

  public firePlayerBolt(origin: THREE.Vector3, targetPoint: THREE.Vector3): void {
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
    slot.life = 0;
    slot.maxLife = 1.6;
    slot.vel.subVectors(targetPoint, origin).normalize().multiplyScalar(340);

    for (let i = 0; i < 3; i++) {
      this.spawnParticle(
        origin.x,
        origin.y,
        origin.z,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        -25 - Math.random() * 25,
        0.16 + Math.random() * 0.08,
        0.45,
        -1.2,
        0,
        1.5,
        2.9,
        4.2,
        0.92
      );
    }
  }

  public spawnWaterSpray(x: number, z: number, forwardSpeed: number): void {
    for (const side of [-1, 1]) {
      this.spawnParticle(
        x + side * (1.2 + Math.random() * 1.4),
        0.45 + Math.random() * 0.5,
        z + 0.8 + Math.random() * 2,
        side * (8 + Math.random() * 14),
        3.5 + Math.random() * 6,
        forwardSpeed * 0.25 + Math.random() * 10,
        0.42 + Math.random() * 0.28,
        0.8 + Math.random() * 0.6,
        2.1,
        -9,
        0.74,
        0.75,
        0.82,
        0.96
      );
    }
  }

  public spawnLaunchExhaust(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.spawnParticle(
        x + (Math.random() - 0.5) * 2.2,
        y + (Math.random() - 0.5) * 1.8,
        z + 1.8 + Math.random() * 1.5,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 12,
        35 + Math.random() * 45,
        0.38 + Math.random() * 0.26,
        0.95 + Math.random() * 0.65,
        2.6,
        0,
        1.3,
        2.5,
        3.9,
        0.94
      );
    }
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

    // Check regular enemies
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

    // Check active Boss Carrier turbines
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

  public update(dt: number, playerPos: THREE.Vector3, activeCombat: boolean): void {
    this.elapsed += dt;

    // 0. Update Boss Carrier
    this.boss.update(dt, playerPos, activeCombat);

    // 1. Wave Director (keeps modest escort drones even during boss fight)
    let activeEnemies = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].active) activeEnemies++;
    }

    if (activeCombat) {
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
        // Periodic light escort drones during boss encounter
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnEnemy('drone');
          this.spawnTimer = 3.2;
        }
      }
    }

    // 2. Update Enemies
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;

      e.phase += dt;
      e.pos.z += (e.zTarget - e.pos.z) * Math.min(1, dt * (e.kind === 'drone' ? 2.4 : 1.7));

      const desiredX = THREE.MathUtils.clamp(
        e.targetOffset.x + Math.sin(e.phase * e.strafeFreq) * e.strafeAmp,
        -CANYON_HALF_WIDTH + 6,
        CANYON_HALF_WIDTH - 6
      );
      const desiredY = THREE.MathUtils.clamp(
        e.targetOffset.y + Math.sin(e.phase * e.strafeFreq * 1.35 + 1.1) * e.bobAmp,
        MIN_ALT_Y + 7,
        MAX_ALT_Y - 12
      );

      const prevX = e.pos.x;
      e.pos.x += (desiredX - e.pos.x) * Math.min(1, dt * 3.0);
      e.pos.y += (desiredY - e.pos.y) * Math.min(1, dt * 2.5);
      const vx = (e.pos.x - prevX) / Math.max(dt, 0.001);

      e.group.position.copy(e.pos);
      if (e.kind === 'drone') {
        e.group.rotation.z = THREE.MathUtils.clamp(-vx * 0.04, -0.7, 0.7);
        e.group.rotation.y = Math.sin(e.phase * 0.7) * 0.14;
      } else if (e.turretSpinner) {
        e.turretSpinner.rotation.y += dt * (1.2 + (e.chargeTime > 0 ? 3.5 : 0));
      }

      if (e.hitFlash > 0) {
        e.hitFlash = Math.max(0, e.hitFlash - dt);
        const f = e.hitFlash / 0.085;
        e.armorMat.emissive.setRGB(1.0 * f, 0.65 * f, 0.25 * f);
        e.armorMat.emissiveIntensity = 3.2 * f;
      } else {
        e.armorMat.emissiveIntensity = 0;
      }

      if (activeCombat && e.pos.z > -220 && e.pos.z < -30) {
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
            this.fireEnemyLaser(e.pos, playerPos, 128, 0);
            e.fireCooldown = Math.max(1.55, 2.9 - this.wave * 0.12) + Math.random() * 1.1;
          } else {
            this.fireEnemyLaser(e.pos, playerPos, 114, -1.35);
            this.fireEnemyLaser(e.pos, playerPos, 114, 1.35);
            e.fireCooldown = Math.max(1.8, 3.25 - this.wave * 0.12) + Math.random() * 1.0;
          }
          this.callbacks.onEnemyLaserAudio();
        }
      }
    }

    // 3. Update Player Bolts + Enemy & Boss Turbine Hit Detection
    for (let i = 0; i < this.playerBolts.length; i++) {
      const b = this.playerBolts[i];
      if (!b.active) continue;

      b.life += dt;
      if (b.life >= b.maxLife || b.pos.z < -480) {
        b.active = false;
        this.playerBoltInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      b.pos.addScaledVector(b.vel, dt);

      let hit = false;
      for (let j = 0; j < this.enemies.length; j++) {
        const e = this.enemies[j];
        if (!e.active) continue;
        const dx = b.pos.x - e.pos.x;
        const dy = b.pos.y - e.pos.y;
        const dz = b.pos.z - e.pos.z;
        const hitR = e.hitRadius + 1.05;
        if (dx * dx + dy * dy + dz * dz <= hitR * hitR) {
          hit = true;
          this.damageEnemy(e, b.pos, 1, true);
          break;
        }
      }

      if (!hit && this.boss.active && !this.boss.dying) {
        for (let t = 0; t < this.boss.turbines.length; t++) {
          const turb: CarrierTurbine = this.boss.turbines[t];
          if (!turb.alive) continue;
          const dx = b.pos.x - turb.worldPos.x;
          const dy = b.pos.y - turb.worldPos.y;
          const dz = b.pos.z - turb.worldPos.z;
          if (dx * dx + dy * dy + dz * dz <= 6.2 * 6.2) {
            hit = true;
            this.callbacks.onHitMarker();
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

    // 4. Update Shoulder Homing Micro-Missiles (curving flight + smoke trails)
    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      if (!m.active) continue;

      m.life += dt;
      if (m.life >= m.maxLife || m.pos.z < -460) {
        m.active = false;
        this.missileInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      // Steer smoothly toward locked target (retarget nearest active enemy if locked target died)
      let hasTarget = this.resolveTargetPos(m.targetKind, m.targetIndex, this.targetPosScratch);
      if (!hasTarget) {
        hasTarget = this.findNearestFallbackTarget(m.pos, m);
        if (hasTarget) {
          this.resolveTargetPos(m.targetKind, m.targetIndex, this.targetPosScratch);
        }
      }

      if (hasTarget) {
        this.dummyDir.subVectors(this.targetPosScratch, m.pos).normalize();
        const desiredSpeed = Math.min(245, 130 + m.life * 220);
        const turnRate = Math.min(1, dt * (3.2 + m.life * 8.5));
        this.scratchA.copy(this.dummyDir).multiplyScalar(desiredSpeed);
        m.vel.lerp(this.scratchA, turnRate);
      }

      m.pos.addScaledVector(m.vel, dt);

      // Continuous smoke & glowing plasma exhaust trail
      m.smokeTimer -= dt;
      if (m.smokeTimer <= 0) {
        m.smokeTimer = 0.018;
        // Soft smoke puff
        this.spawnParticle(
          m.pos.x,
          m.pos.y,
          m.pos.z,
          (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4,
          0.42 + Math.random() * 0.18,
          0.62,
          1.4,
          0.5,
          0.62,
          0.64,
          0.68,
          0.92
        );
        // Glowing plasma micro-tail
        this.spawnParticle(
          m.pos.x,
          m.pos.y,
          m.pos.z,
          0,
          0,
          0,
          0.11,
          0.42,
          -0.8,
          0,
          1.6,
          3.2,
          4.4,
          0.9
        );
      }

      // Proximity detonation check against enemies & boss turbines
      let detonated = false;
      for (let j = 0; j < this.enemies.length; j++) {
        const e = this.enemies[j];
        if (!e.active) continue;
        const r = e.hitRadius + 2.4;
        if (m.pos.distanceToSquared(e.pos) <= r * r) {
          detonated = true;
          this.damageEnemy(e, m.pos, 3, true);
          break;
        }
      }

      if (!detonated && this.boss.active && !this.boss.dying) {
        for (let t = 0; t < this.boss.turbines.length; t++) {
          const turb = this.boss.turbines[t];
          if (!turb.alive) continue;
          if (m.pos.distanceToSquared(turb.worldPos) <= 7.2 * 7.2) {
            detonated = true;
            this.callbacks.onHitMarker();
            this.spawnExplosion(m.pos.x, m.pos.y, m.pos.z, 1.15);
            this.callbacks.onExplosionAudio(0.85);
            this.callbacks.onShake(0.24);
            this.boss.damageTurbine(turb, 3);
            this.callbacks.onScore(120, false);
            break;
          }
        }
      }

      if (detonated) {
        m.active = false;
        this.missileInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      this.dummyDir.copy(m.vel).normalize();
      this.dummyQuat.setFromUnitVectors(this.upAxis, this.dummyDir);
      this.dummyScale.set(1, 1, 1);
      this.dummyMat.compose(m.pos, this.dummyQuat, this.dummyScale);
      this.missileInst.setMatrixAt(i, this.dummyMat);
    }
    this.missileInst.instanceMatrix.needsUpdate = true;

    // 5. Update Enemy Bolts + Player Collision
    for (let i = 0; i < this.enemyBolts.length; i++) {
      const b = this.enemyBolts[i];
      if (!b.active) continue;

      b.life += dt;
      if (b.life >= b.maxLife || b.pos.z > 55) {
        b.active = false;
        this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      b.pos.addScaledVector(b.vel, dt);

      if (activeCombat) {
        const dx = b.pos.x - playerPos.x;
        const dy = b.pos.y - playerPos.y;
        const dz = b.pos.z - playerPos.z;
        if (dx * dx + dy * dy + dz * dz <= 2.35 * 2.35) {
          b.active = false;
          this.enemyBoltInst.setMatrixAt(i, ZERO_SCALE);
          this.spawnImpactSparks(b.pos.x, b.pos.y, b.pos.z, 10, 3.8, 0.45, 0.25);
          this.callbacks.onPlayerHit(11);
          continue;
        }
      }

      this.dummyDir.copy(b.vel).normalize();
      this.dummyQuat.setFromUnitVectors(this.upAxis, this.dummyDir);
      this.dummyScale.set(1, 1, 1);
      this.dummyMat.compose(b.pos, this.dummyQuat, this.dummyScale);
      this.enemyBoltInst.setMatrixAt(i, this.dummyMat);
    }
    this.enemyBoltInst.instanceMatrix.needsUpdate = true;

    // 6. Update Unified Particle Pool
    let particlesDirty = false;
    this.dummyQuat.identity();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      particlesDirty = true;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.particleInst.setMatrixAt(i, ZERO_SCALE);
        continue;
      }

      const t = p.life / p.maxLife;
      p.vel.y += p.gravity * dt;
      const damp = Math.pow(p.drag, dt * 60);
      p.vel.multiplyScalar(damp);
      p.pos.addScaledVector(p.vel, dt);

      const s = Math.max(0.01, (p.scale + p.grow * t) * (1 - t * t));
      this.dummyScale.set(s, s, s);
      this.dummyMat.compose(p.pos, this.dummyQuat, this.dummyScale);
      this.particleInst.setMatrixAt(i, this.dummyMat);

      const fade = 1 - t * 0.85;
      this.dummyColor.setRGB(p.r * fade, p.g * fade, p.b * fade);
      this.particleInst.setColorAt(i, this.dummyColor);
    }

    if (particlesDirty) {
      this.particleInst.instanceMatrix.needsUpdate = true;
      this.particleInst.instanceColor!.needsUpdate = true;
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

  private spawnEnemy(kind: EnemyKind): boolean {
    let slot: Enemy | null = null;
    for (let i = 0; i < this.enemies.length; i++) {
      if (!this.enemies[i].active && this.enemies[i].kind === kind) {
        slot = this.enemies[i];
        break;
      }
    }
    if (!slot) return false;

    slot.active = true;
    slot.hp = slot.maxHp;
    slot.hitFlash = 0;
    slot.ultTickCooldown = 0;
    slot.armorMat.emissiveIntensity = 0;
    slot.chargeTime = 0;
    slot.phase = Math.random() * Math.PI * 2;
    slot.strafeAmp = kind === 'drone' ? 9 + Math.random() * 14 : 4 + Math.random() * 7;
    slot.strafeFreq = kind === 'drone' ? 1.1 + Math.random() * 0.85 : 0.45 + Math.random() * 0.35;
    slot.bobAmp = kind === 'drone' ? 3 + Math.random() * 5 : 1.5 + Math.random() * 2.5;
    slot.zTarget = kind === 'drone' ? -55 - Math.random() * 75 : -88 - Math.random() * 88;
    slot.fireCooldown = 1.4 + Math.random() * 1.4;

    slot.targetOffset.set(
      (Math.random() - 0.5) * 56,
      kind === 'drone' ? 14 + Math.random() * 48 : 22 + Math.random() * 38,
      slot.zTarget
    );

    slot.pos.set(
      (Math.random() - 0.5) * 66,
      slot.targetOffset.y + (Math.random() - 0.5) * 14,
      -340 - Math.random() * 110
    );
    slot.group.position.copy(slot.pos);
    slot.group.visible = true;
    return true;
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
    slot.life = 0;
    slot.maxLife = 4.2;

    this.dummyDir.set(
      playerPos.x + (Math.random() - 0.5) * 3.8 - slot.pos.x,
      playerPos.y + (Math.random() - 0.5) * 2.6 - slot.pos.y,
      playerPos.z - slot.pos.z
    ).normalize();
    slot.vel.copy(this.dummyDir).multiplyScalar(speed);
  }

  private damageEnemy(enemy: Enemy, hitPos: THREE.Vector3, damage: number, grantUlt: boolean): void {
    enemy.hp -= damage;
    enemy.hitFlash = 0.085;
    this.callbacks.onHitMarker();

    if (enemy.hp <= 0) {
      enemy.active = false;
      enemy.group.visible = false;
      this.spawnExplosion(enemy.pos.x, enemy.pos.y, enemy.pos.z, enemy.kind === 'turret' ? 1.38 : 1.0);
      const distScale = THREE.MathUtils.clamp(1.25 - Math.abs(enemy.pos.z) / 220, 0.3, 1.0);
      this.callbacks.onExplosionAudio(distScale);
      this.callbacks.onShake(enemy.kind === 'turret' ? 0.42 : 0.26);
      this.callbacks.onScore(enemy.points, true);
      if (grantUlt) {
        this.callbacks.onUltCharge(enemy.kind === 'turret' ? 22 : 14);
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
      this.spawnParticle(
        x,
        y,
        z,
        (Math.random() - 0.5) * 38,
        (Math.random() - 0.5) * 38,
        (Math.random() - 0.5) * 38,
        0.24 + Math.random() * 0.16,
        0.55 + Math.random() * 0.35,
        -0.4,
        -8,
        r,
        g,
        b,
        0.92
      );
    }
  }

  public spawnExplosion(x: number, y: number, z: number, scaleMult = 1): void {
    // HDR white-yellow core flash
    for (let i = 0; i < 6; i++) {
      this.spawnParticle(
        x + (Math.random() - 0.5) * 2.2,
        y + (Math.random() - 0.5) * 2.2,
        z + (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        0.22 + Math.random() * 0.14,
        (2.4 + Math.random() * 1.4) * scaleMult,
        4.5 * scaleMult,
        0,
        4.2,
        2.7,
        0.85,
        0.9
      );
    }
    // Fiery orange plasma puffs
    for (let i = 0; i < 16; i++) {
      const spd = (12 + Math.random() * 28) * scaleMult;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      this.spawnParticle(
        x,
        y,
        z,
        Math.sin(ph) * Math.cos(th) * spd,
        Math.cos(ph) * spd,
        Math.sin(ph) * Math.sin(th) * spd,
        0.48 + Math.random() * 0.32,
        (1.6 + Math.random() * 1.3) * scaleMult,
        3.2 * scaleMult,
        -6,
        3.1,
        0.92,
        0.16,
        0.93
      );
    }
    // Fast golden-amber metallic sparks
    for (let i = 0; i < 14; i++) {
      const spd = (26 + Math.random() * 44) * scaleMult;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      this.spawnParticle(
        x,
        y,
        z,
        Math.sin(ph) * Math.cos(th) * spd,
        Math.cos(ph) * spd,
        Math.sin(ph) * Math.sin(th) * spd,
        0.38 + Math.random() * 0.3,
        0.42 + Math.random() * 0.3,
        -0.3,
        -18,
        3.6,
        2.1,
        0.55,
        0.96
      );
    }
    // Dark non-blooming smoke wisps
    for (let i = 0; i < 10; i++) {
      this.spawnParticle(
        x + (Math.random() - 0.5) * 3.5,
        y + (Math.random() - 0.5) * 3.5,
        z + (Math.random() - 0.5) * 3.5,
        (Math.random() - 0.5) * 14,
        4 + Math.random() * 14,
        (Math.random() - 0.5) * 14,
        0.8 + Math.random() * 0.45,
        (1.8 + Math.random() * 1.4) * scaleMult,
        4.2 * scaleMult,
        2.5,
        0.18,
        0.14,
        0.18,
        0.94
      );
    }
  }

  private spawnParticle(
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
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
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
    p.drag = drag;
  }
}
