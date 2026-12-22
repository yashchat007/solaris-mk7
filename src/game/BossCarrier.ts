import * as THREE from 'three';

export interface CarrierTurbine {
  id: number;
  group: THREE.Group;
  rotor: THREE.Group;
  housingMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshBasicMaterial;
  plume: THREE.Mesh;
  worldPos: THREE.Vector3;
  alive: boolean;
  hp: number;
  maxHp: number;
  hitFlash: number;
  smokeTimer: number;
}

export interface BossCallbacks {
  onFireFlak: (origin: THREE.Vector3, playerPos: THREE.Vector3) => void;
  onSpawnExplosion: (x: number, y: number, z: number, scale: number) => void;
  onSpawnSmoke: (x: number, y: number, z: number) => void;
  onTurbineDestroyed: (remaining: number) => void;
  onBossDestroyed: () => void;
  onShake: (amount: number) => void;
  onExplosionAudio: (scale: number) => void;
}

export class BossCarrier {
  public readonly group = new THREE.Group();
  public readonly turbines: CarrierTurbine[] = [];
  public active = false;
  public dying = false;

  private readonly turrets: THREE.Group[] = [];
  private readonly turretWorldPos = new THREE.Vector3();
  private readonly callbacks: BossCallbacks;

  private phase = 0;
  private entryProgress = 0;
  private flakCooldown = 2.2;
  private deathTimer = 0;
  private nextDeathBlast = 0;
  private encounterLevel = 0;

  constructor(scene: THREE.Scene, callbacks: BossCallbacks) {
    this.callbacks = callbacks;

    const hullDarkMat = new THREE.MeshStandardMaterial({
      color: 0x242832,
      metalness: 0.85,
      roughness: 0.28,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x3b4252,
      metalness: 0.88,
      roughness: 0.24,
    });
    const deckAccentMat = new THREE.MeshStandardMaterial({
      color: 0x161922,
      metalness: 0.78,
      roughness: 0.4,
    });
    const bridgeGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.4, 0.35, 0.24),
      toneMapped: false,
    });

    // Main armored central hull (massive gunship carrier)
    const centralHull = new THREE.Mesh(new THREE.BoxGeometry(20, 7.5, 34), hullDarkMat);
    centralHull.castShadow = true;
    centralHull.receiveShadow = true;
    this.group.add(centralHull);

    // Forward beveled prow
    const prow = new THREE.Mesh(new THREE.BoxGeometry(15, 5.2, 10), trimMat);
    prow.position.set(0, -0.4, 19);
    prow.rotation.x = 0.14;
    this.group.add(prow);

    // Armored upper flight deck
    const flightDeck = new THREE.Mesh(new THREE.BoxGeometry(18, 1.4, 38), deckAccentMat);
    flightDeck.position.set(0, 4.2, -1);
    this.group.add(flightDeck);

    // Command bridge superstructure
    const bridgeBase = new THREE.Mesh(new THREE.BoxGeometry(8.5, 5.2, 11), trimMat);
    bridgeBase.position.set(0, 7.2, -6);
    bridgeBase.castShadow = true;
    this.group.add(bridgeBase);

    const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.85, 0.6), bridgeGlowMat);
    bridgeSlit.position.set(0, 8.2, -0.35);
    this.group.add(bridgeSlit);

    // Swept heavy armored wing sponsons carrying the 4 destructible turbines
    const wingGeo = new THREE.BoxGeometry(52, 3.2, 11);
    const frontWing = new THREE.Mesh(wingGeo, hullDarkMat);
    frontWing.position.set(0, 0.4, 8.5);
    frontWing.castShadow = true;
    this.group.add(frontWing);

    const rearWing = new THREE.Mesh(new THREE.BoxGeometry(46, 3.0, 10), hullDarkMat);
    rearWing.position.set(0, 1.2, -10.5);
    rearWing.castShadow = true;
    this.group.add(rearWing);

    // Dorsal tail stabilizers
    const tailGeo = new THREE.BoxGeometry(1.4, 7.2, 9);
    const tailL = new THREE.Mesh(tailGeo, trimMat);
    tailL.position.set(-10.5, 5.8, -14.5);
    tailL.rotation.z = 0.25;
    const tailR = new THREE.Mesh(tailGeo, trimMat);
    tailR.position.set(10.5, 5.8, -14.5);
    tailR.rotation.z = -0.25;
    this.group.add(tailL, tailR);

    // 4 Glowing Destructible Turbine Weak-Points
    const turbinePositions: [number, number, number][] = [
      [-23.5, -0.2, 9.5],  // Front-Left
      [23.5, -0.2, 9.5],   // Front-Right
      [-20.5, 0.8, -10.5], // Rear-Left
      [20.5, 0.8, -10.5],  // Rear-Right
    ];

    const housingGeo = new THREE.CylinderGeometry(4.4, 4.9, 5.2, 10, 1, true);
    const coreGeo = new THREE.SphereGeometry(2.55, 10, 8);
    const bladeGeo = new THREE.BoxGeometry(7.2, 0.28, 0.9);
    const plumeGeo = new THREE.ConeGeometry(3.3, 12.5, 10, 1, true);
    plumeGeo.rotateX(Math.PI);
    plumeGeo.translate(0, -6.25, 0);

    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0x1a1d26,
      metalness: 0.9,
      roughness: 0.25,
    });
    const plumeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 2.2, 3.6),
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    for (let i = 0; i < 4; i++) {
      const [tx, ty, tz] = turbinePositions[i];
      const tGroup = new THREE.Group();
      tGroup.position.set(tx, ty, tz);

      const housingMat = new THREE.MeshStandardMaterial({
        color: 0x3b4250,
        metalness: 0.86,
        roughness: 0.26,
        side: THREE.DoubleSide,
        emissive: 0x000000,
        emissiveIntensity: 0,
      });
      const housing = new THREE.Mesh(housingGeo, housingMat);
      housing.castShadow = true;
      tGroup.add(housing);

      // Glowing HDR weak-point turbine core (clearly readable & selectively blooms!)
      const coreMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(4.0, 1.35, 0.35),
        toneMapped: false,
      });
      const core = new THREE.Mesh(coreGeo, coreMat);
      tGroup.add(core);

      const rotor = new THREE.Group();
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        blade.rotation.y = (b / 3) * Math.PI;
        rotor.add(blade);
      }
      rotor.position.y = 1.6;
      tGroup.add(rotor);

      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.position.y = -2.4;
      tGroup.add(plume);

      this.group.add(tGroup);

      this.turbines.push({
        id: i,
        group: tGroup,
        rotor,
        housingMat,
        coreMat,
        plume,
        worldPos: new THREE.Vector3(),
        alive: true,
        hp: 12,
        maxHp: 12,
        hitFlash: 0,
        smokeTimer: 0,
      });
    }

    // Twin Ventral Flak Turrets
    const turretBaseGeo = new THREE.CylinderGeometry(1.8, 2.2, 2.2, 8);
    const flakBarrelGeo = new THREE.CylinderGeometry(0.32, 0.38, 5.2, 6);
    flakBarrelGeo.rotateX(Math.PI / 2);
    const flakTipGeo = new THREE.SphereGeometry(0.45, 6, 5);

    for (const side of [-1, 1]) {
      const tPod = new THREE.Group();
      tPod.position.set(side * 7.2, -4.4, 11.5);
      const base = new THREE.Mesh(turretBaseGeo, trimMat);
      const barrelL = new THREE.Mesh(flakBarrelGeo, hullDarkMat);
      barrelL.position.set(-0.65, -0.35, 2.4);
      const barrelR = new THREE.Mesh(flakBarrelGeo, hullDarkMat);
      barrelR.position.set(0.65, -0.35, 2.4);
      const glow = new THREE.Mesh(flakTipGeo, bridgeGlowMat);
      glow.position.set(0, -0.35, 2.2);
      tPod.add(base, barrelL, barrelR, glow);
      this.group.add(tPod);
      this.turrets.push(tPod);
    }

    this.group.visible = false;
    scene.add(this.group);
  }

  public reset(): void {
    this.active = false;
    this.dying = false;
    this.encounterLevel = 0;
    this.group.visible = false;
    this.group.rotation.set(0, 0, 0);
  }

  public spawn(): void {
    this.encounterLevel++;
    this.active = true;
    this.dying = false;
    this.phase = 0;
    this.entryProgress = 0;
    this.flakCooldown = 2.4;
    this.deathTimer = 0;
    this.nextDeathBlast = 0;

    // Descend through the upper golden-hour cloud deck!
    this.group.position.set(0, 154, -240);
    this.group.rotation.set(0, 0, 0);
    this.group.visible = true;

    const turbineMaxHp = 12 + (this.encounterLevel - 1) * 3;
    for (let i = 0; i < this.turbines.length; i++) {
      const t = this.turbines[i];
      t.alive = true;
      t.hp = turbineMaxHp;
      t.maxHp = turbineMaxHp;
      t.hitFlash = 0;
      t.smokeTimer = 0;
      t.housingMat.emissiveIntensity = 0;
      t.coreMat.color.setRGB(4.0, 1.35, 0.35);
      t.plume.visible = true;
    }

    this.updateTurbineWorldPositions();
  }

  public getAliveTurbineCount(): number {
    let count = 0;
    for (let i = 0; i < this.turbines.length; i++) {
      if (this.turbines[i].alive) count++;
    }
    return count;
  }

  public getHpRatio(): number {
    let hp = 0;
    let maxHp = 0;
    for (let i = 0; i < this.turbines.length; i++) {
      hp += Math.max(0, this.turbines[i].hp);
      maxHp += this.turbines[i].maxHp;
    }
    return maxHp > 0 ? hp / maxHp : 0;
  }

  public damageTurbine(turbine: CarrierTurbine, dmg: number): boolean {
    if (!this.active || this.dying || !turbine.alive) return false;
    turbine.hp -= dmg;
    turbine.hitFlash = 0.095;

    if (turbine.hp <= 0) {
      turbine.hp = 0;
      turbine.alive = false;
      turbine.plume.visible = false;
      turbine.coreMat.color.setRGB(0.18, 0.14, 0.14);
      turbine.housingMat.emissiveIntensity = 0;

      this.updateTurbineWorldPositions();
      this.callbacks.onSpawnExplosion(turbine.worldPos.x, turbine.worldPos.y, turbine.worldPos.z, 2.1);
      this.callbacks.onExplosionAudio(1.15);
      this.callbacks.onShake(0.55);

      const remaining = this.getAliveTurbineCount();
      this.callbacks.onTurbineDestroyed(remaining);

      if (remaining === 0) {
        this.dying = true;
        this.deathTimer = 0;
        this.nextDeathBlast = 0.12;
      }
      return true;
    }
    return false;
  }

  public update(dt: number, playerPos: THREE.Vector3, activeCombat: boolean): void {
    if (!this.active) return;

    this.phase += dt;

    if (this.dying) {
      this.deathTimer += dt;
      // Carrier lists heavily & plunges downward while exploding in multiple stages
      this.group.position.y -= dt * (11 + this.deathTimer * 8);
      this.group.position.z -= dt * 6;
      this.group.rotation.z += dt * 0.24;
      this.group.rotation.x += dt * 0.12;

      this.nextDeathBlast -= dt;
      if (this.nextDeathBlast <= 0 && this.deathTimer < 2.2) {
        this.nextDeathBlast = 0.24 + Math.random() * 0.16;
        const bx = this.group.position.x + (Math.random() - 0.5) * 44;
        const by = this.group.position.y + (Math.random() - 0.5) * 10;
        const bz = this.group.position.z + (Math.random() - 0.5) * 26;
        this.callbacks.onSpawnExplosion(bx, by, bz, 1.9 + Math.random() * 0.8);
        this.callbacks.onExplosionAudio(1.1);
        this.callbacks.onShake(0.42);
      }

      if (this.deathTimer >= 2.35) {
        // Colossal final multi-core detonation!
        const cx = this.group.position.x;
        const cy = this.group.position.y;
        const cz = this.group.position.z;
        this.callbacks.onSpawnExplosion(cx, cy, cz, 3.8);
        this.callbacks.onSpawnExplosion(cx - 16, cy + 2, cz + 6, 2.7);
        this.callbacks.onSpawnExplosion(cx + 16, cy - 2, cz - 6, 2.7);
        this.callbacks.onExplosionAudio(1.35);
        this.callbacks.onShake(0.95);

        this.active = false;
        this.dying = false;
        this.group.visible = false;
        this.callbacks.onBossDestroyed();
      }
      return;
    }

    // Majestic descent through upper cloud deck into patrol zone
    if (this.entryProgress < 1) {
      this.entryProgress = Math.min(1, this.entryProgress + dt * 0.28);
      const ease = 1 - Math.pow(1 - this.entryProgress, 2.4);
      this.group.position.y = THREE.MathUtils.lerp(154, 54, ease);
      this.group.position.z = THREE.MathUtils.lerp(-240, -108, ease);
      this.group.position.x = Math.sin(this.phase * 0.6) * 6 * ease;
    } else {
      // Menacing upper-canyon gunship patrol
      const targetX = Math.sin(this.phase * 0.42) * 17;
      const targetY = 53 + Math.sin(this.phase * 0.85) * 4.5;
      const targetZ = -108 + Math.cos(this.phase * 0.35) * 12;
      this.group.position.x += (targetX - this.group.position.x) * Math.min(1, dt * 1.8);
      this.group.position.y += (targetY - this.group.position.y) * Math.min(1, dt * 1.8);
      this.group.position.z += (targetZ - this.group.position.z) * Math.min(1, dt * 1.8);

      // Slight tilt toward damaged side
      const leftAlive = (this.turbines[0].alive ? 1 : 0) + (this.turbines[2].alive ? 1 : 0);
      const rightAlive = (this.turbines[1].alive ? 1 : 0) + (this.turbines[3].alive ? 1 : 0);
      const listZ = (rightAlive - leftAlive) * 0.08 + Math.cos(this.phase * 0.42) * -0.06;
      this.group.rotation.z += (listZ - this.group.rotation.z) * Math.min(1, dt * 2.5);
    }

    this.group.updateMatrixWorld(true);
    this.updateTurbineWorldPositions();

    // Animate turbines, hit-flashes, and trailing damage smoke
    for (let i = 0; i < this.turbines.length; i++) {
      const t = this.turbines[i];
      if (t.alive) {
        t.rotor.rotation.y += dt * 15;
        const pulse = 0.9 + Math.sin(this.phase * 14 + i * 1.5) * 0.14;
        t.plume.scale.set(1, pulse, 1);

        if (t.hitFlash > 0) {
          t.hitFlash = Math.max(0, t.hitFlash - dt);
          const f = t.hitFlash / 0.095;
          t.housingMat.emissive.setRGB(1.0 * f, 0.7 * f, 0.3 * f);
          t.housingMat.emissiveIntensity = 3.2 * f;
          t.coreMat.color.setRGB(4.8, 3.6, 2.2);
        } else {
          t.housingMat.emissiveIntensity = 0;
          const dmgRatio = t.hp / t.maxHp;
          // Shifts from bright amber-gold toward critical crimson as damaged
          t.coreMat.color.setRGB(4.0, 0.45 + dmgRatio * 1.15, 0.25 + dmgRatio * 0.25);
        }
      } else {
        // Crippled engine trails smoke
        t.smokeTimer -= dt;
        if (t.smokeTimer <= 0) {
          t.smokeTimer = 0.09;
          this.callbacks.onSpawnSmoke(t.worldPos.x, t.worldPos.y + 1, t.worldPos.z);
        }
      }
    }

    // Twin ventral flak turrets track & fire dodgeable bursts once descended
    if (activeCombat && this.entryProgress > 0.72) {
      for (let i = 0; i < this.turrets.length; i++) {
        this.turrets[i].lookAt(playerPos);
      }

      this.flakCooldown -= dt;
      if (this.flakCooldown <= 0) {
        this.flakCooldown = 1.65 + Math.random() * 0.75;
        for (let i = 0; i < this.turrets.length; i++) {
          this.turrets[i].getWorldPosition(this.turretWorldPos);
          this.callbacks.onFireFlak(this.turretWorldPos, playerPos);
        }
      }
    }
  }

  private updateTurbineWorldPositions(): void {
    for (let i = 0; i < this.turbines.length; i++) {
      this.turbines[i].group.getWorldPosition(this.turbines[i].worldPos);
    }
  }
}
