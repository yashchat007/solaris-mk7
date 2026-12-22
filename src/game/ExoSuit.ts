import * as THREE from 'three';

const TRAIL_POINTS = 36;
const BEAM_LENGTH = 260;

interface ContrailRibbon {
  mesh: THREE.Mesh;
  positions: Float32Array;
  colors: Float32Array;
  points: THREE.Vector3[];
  anchorLocal: THREE.Vector3;
}

export class ExoSuit {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftForearmPivot = new THREE.Group();
  private readonly rightForearmPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly leftFlap = new THREE.Mesh();
  private readonly rightFlap = new THREE.Mesh();

  // Shoulder micro-missile pods
  private readonly leftPod = new THREE.Group();
  private readonly rightPod = new THREE.Group();
  private readonly leftPodTip = new THREE.Object3D();
  private readonly rightPodTip = new THREE.Object3D();
  private podDeployBlend = 0;

  // Dual-Laser Sweep Ultimate beams (pre-allocated)
  private readonly leftBeamGroup = new THREE.Group();
  private readonly rightBeamGroup = new THREE.Group();
  private readonly beamInnerMat: THREE.MeshBasicMaterial;
  private readonly beamOuterMat: THREE.MeshBasicMaterial;
  private readonly beamFlareMat: THREE.MeshBasicMaterial;

  private readonly leftPalmTip = new THREE.Object3D();
  private readonly rightPalmTip = new THREE.Object3D();

  private readonly bootFlames: THREE.Group[] = [];
  private readonly palmFlames: THREE.Group[] = [];
  private readonly outerFlameMats: THREE.MeshBasicMaterial[] = [];
  private readonly innerFlameMats: THREE.MeshBasicMaterial[] = [];
  private readonly reactorMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly thrusterLight: THREE.PointLight;

  private readonly contrails: ContrailRibbon[] = [];
  private readonly worldAnchor = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly sideVec = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();
  private readonly beamEndScratch = new THREE.Vector3();

  private time = 0;
  private afterburnerBlend = 0;
  private crouchBlend = 0;
  private leftRecoil = 0;
  private rightRecoil = 0;
  private trailIntensity = 0;

  constructor(scene: THREE.Scene) {
    // Strict exo-suit PBR materials
    const crimsonMat = new THREE.MeshStandardMaterial({
      color: 0x9e1318,
      metalness: 0.85,
      roughness: 0.22,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd9a74c,
      metalness: 0.9,
      roughness: 0.18,
    });
    const jointMat = new THREE.MeshStandardMaterial({
      color: 0x1e222b,
      metalness: 0.78,
      roughness: 0.38,
    });

    // High-emissive cyan diamond reactor & eye slits (selective bloom)
    this.reactorMat = new THREE.MeshStandardMaterial({
      color: 0xdcfbff,
      emissive: 0x3cecff,
      emissiveIntensity: 3.4,
      metalness: 0.2,
      roughness: 0.1,
    });
    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xe6fdff,
      emissive: 0x55f4ff,
      emissiveIntensity: 3.0,
      metalness: 0.1,
      roughness: 0.15,
    });

    // Ultimate Dual-Laser red-cyan HDR beam materials (pre-allocated)
    this.beamInnerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.8, 3.9, 4.8),
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.beamOuterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.4, 0.38, 0.52),
      transparent: true,
      opacity: 0.74,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.beamFlareMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.6, 1.5, 2.8),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.root.add(this.bodyPivot);

    // --- TORSO ---
    const torsoGroup = new THREE.Group();
    this.bodyPivot.add(torsoGroup);

    const chestGeo = new THREE.BoxGeometry(1.18, 0.84, 0.62);
    const chest = new THREE.Mesh(chestGeo, crimsonMat);
    chest.position.set(0, 0.62, 0);
    chest.castShadow = true;
    chest.receiveShadow = true;
    torsoGroup.add(chest);

    const absGeo = new THREE.BoxGeometry(0.84, 0.56, 0.48);
    const abs = new THREE.Mesh(absGeo, jointMat);
    abs.position.set(0, 0.04, 0);
    abs.castShadow = true;
    torsoGroup.add(abs);

    for (let i = 0; i < 2; i++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.68 - i * 0.1, 0.14, 0.52), goldMat);
      strip.position.set(0, 0.14 - i * 0.2, 0.01);
      torsoGroup.add(strip);
    }

    const collar = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.18, 0.56), goldMat);
    collar.position.set(0, 1.0, 0);
    collar.castShadow = true;
    torsoGroup.add(collar);

    // Shoulder Micro-Missile Pods (pop-up twin launchers)
    this.buildShoulderPod(-1, this.leftPod, this.leftPodTip, crimsonMat, goldMat, jointMat);
    this.buildShoulderPod(1, this.rightPod, this.rightPodTip, crimsonMat, goldMat, jointMat);
    torsoGroup.add(this.leftPod, this.rightPod);

    // Angular bevelled diamond chest reactor (front)
    const diamondShape = new THREE.Shape();
    diamondShape.moveTo(0, 0.26);
    diamondShape.lineTo(0.22, 0);
    diamondShape.lineTo(0, -0.24);
    diamondShape.lineTo(-0.22, 0);
    diamondShape.closePath();

    const diamondGeo = new THREE.ExtrudeGeometry(diamondShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    diamondGeo.center();

    const reactorBezel = new THREE.Mesh(diamondGeo, goldMat);
    reactorBezel.position.set(0, 0.63, -0.32);
    reactorBezel.scale.set(1.28, 1.28, 1.0);
    torsoGroup.add(reactorBezel);

    const reactorCore = new THREE.Mesh(diamondGeo, this.reactorMat);
    reactorCore.position.set(0, 0.63, -0.36);
    torsoGroup.add(reactorCore);

    // Dorsal armored backpack + glowing spine reactor
    const backPack = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.78, 0.34), crimsonMat);
    backPack.position.set(0, 0.62, 0.36);
    backPack.castShadow = true;
    torsoGroup.add(backPack);

    const backDiamond = new THREE.Mesh(diamondGeo, this.reactorMat);
    backDiamond.position.set(0, 0.64, 0.52);
    backDiamond.scale.set(0.9, 1.05, 0.9);
    torsoGroup.add(backDiamond);

    const spineGlow = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.08), this.reactorMat);
    spineGlow.position.set(0, 0.14, 0.28);
    torsoGroup.add(spineGlow);

    // Dorsal stabilizer aero flaps
    const flapGeo = new THREE.BoxGeometry(0.56, 0.1, 0.42);
    this.leftFlap.geometry = flapGeo;
    this.leftFlap.material = goldMat;
    this.leftFlap.position.set(-0.62, 0.78, 0.44);
    this.leftFlap.rotation.set(0.25, 0, -0.22);
    this.leftFlap.castShadow = true;

    this.rightFlap.geometry = flapGeo;
    this.rightFlap.material = goldMat;
    this.rightFlap.position.set(0.62, 0.78, 0.44);
    this.rightFlap.rotation.set(0.25, 0, 0.22);
    this.rightFlap.castShadow = true;
    torsoGroup.add(this.leftFlap, this.rightFlap);

    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.32, 0.5), crimsonMat);
    pelvis.position.set(0, -0.34, 0);
    pelvis.castShadow = true;
    torsoGroup.add(pelvis);

    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.12, 0.53), goldMat);
    belt.position.set(0, -0.2, 0);
    torsoGroup.add(belt);

    // --- HEAD / HELMET ---
    this.headGroup.position.set(0, 1.24, -0.02);
    this.bodyPivot.add(this.headGroup);

    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.54, 0.52), crimsonMat);
    helmet.position.set(0, 0.12, 0);
    helmet.castShadow = true;
    this.headGroup.add(helmet);

    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.56), goldMat);
    crest.position.set(0, 0.39, 0.02);
    this.headGroup.add(crest);

    const faceplate = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.12), goldMat);
    faceplate.position.set(0, 0.1, -0.24);
    this.headGroup.add(faceplate);

    const eyeGeo = new THREE.BoxGeometry(0.11, 0.045, 0.05);
    const leftEye = new THREE.Mesh(eyeGeo, this.eyeMat);
    leftEye.position.set(-0.1, 0.17, -0.295);
    leftEye.rotation.z = -0.14;
    const rightEye = new THREE.Mesh(eyeGeo, this.eyeMat);
    rightEye.position.set(0.1, 0.17, -0.295);
    rightEye.rotation.z = 0.14;
    this.headGroup.add(leftEye, rightEye);

    const rearVent = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.08), goldMat);
    rearVent.position.set(0, 0.1, 0.25);
    this.headGroup.add(rearVent);

    // --- ARMS & PALM THRUSTERS + ULTIMATE LASER BEAMS ---
    this.buildArm(
      -1,
      this.leftArmPivot,
      this.leftForearmPivot,
      this.leftPalmTip,
      this.leftBeamGroup,
      crimsonMat,
      goldMat,
      jointMat
    );
    this.buildArm(
      1,
      this.rightArmPivot,
      this.rightForearmPivot,
      this.rightPalmTip,
      this.rightBeamGroup,
      crimsonMat,
      goldMat,
      jointMat
    );
    this.bodyPivot.add(this.leftArmPivot, this.rightArmPivot);

    // --- LEGS & BOOT THRUSTERS ---
    this.buildLeg(-1, this.leftLegPivot, crimsonMat, goldMat, jointMat);
    this.buildLeg(1, this.rightLegPivot, crimsonMat, goldMat, jointMat);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    this.thrusterLight = new THREE.PointLight(0x4beeff, 10, 14, 1.8);
    this.thrusterLight.position.set(0, -1.6, 0.6);
    this.bodyPivot.add(this.thrusterLight);

    this.contrails.push(this.createContrail(new THREE.Vector3(-0.98, 0.72, 0.35), scene));
    this.contrails.push(this.createContrail(new THREE.Vector3(0.98, 0.72, 0.35), scene));

    scene.add(this.root);
  }

  private buildShoulderPod(
    side: number,
    podGroup: THREE.Group,
    podTip: THREE.Object3D,
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    jointMat: THREE.Material
  ): void {
    podGroup.position.set(side * 0.56, 1.02, 0.14);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.42), crimsonMat);
    podGroup.add(housing);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.44), goldMat);
    cap.position.y = 0.12;
    podGroup.add(cap);

    // Micro-missile tubes
    const tubeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.12, 6);
    tubeGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const tube = new THREE.Mesh(tubeGeo, jointMat);
      tube.position.set((i === 0 ? -0.07 : 0.07), 0.0, -0.2);
      podGroup.add(tube);
    }

    podTip.position.set(0, 0.12, -0.32);
    podGroup.add(podTip);
  }

  private buildArm(
    side: number,
    armPivot: THREE.Group,
    forearmPivot: THREE.Group,
    palmTip: THREE.Object3D,
    beamGroup: THREE.Group,
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    jointMat: THREE.Material
  ): void {
    armPivot.position.set(side * 0.78, 0.88, 0);

    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.5), crimsonMat);
    pauldron.position.set(side * 0.14, 0.06, 0);
    pauldron.rotation.z = side * -0.22;
    pauldron.castShadow = true;
    armPivot.add(pauldron);

    const pauldronTrim = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.09, 0.52), goldMat);
    pauldronTrim.position.set(side * 0.14, 0.22, 0);
    pauldronTrim.rotation.z = side * -0.22;
    armPivot.add(pauldronTrim);

    const bicep = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.13, 0.58, 8), goldMat);
    bicep.position.set(side * 0.14, -0.34, 0);
    bicep.castShadow = true;
    armPivot.add(bicep);

    forearmPivot.position.set(side * 0.14, -0.66, 0);
    armPivot.add(forearmPivot);

    const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), jointMat);
    forearmPivot.add(elbow);

    const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.62, 0.3), crimsonMat);
    gauntlet.position.set(0, -0.36, 0);
    gauntlet.castShadow = true;
    forearmPivot.add(gauntlet);

    const wristRing = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.12, 0.32), goldMat);
    wristRing.position.set(0, -0.62, 0);
    forearmPivot.add(wristRing);

    const palmEmitter = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 8), this.reactorMat);
    palmEmitter.position.set(0, -0.71, 0);
    forearmPivot.add(palmEmitter);

    palmTip.position.set(0, -0.78, 0);
    forearmPivot.add(palmTip);

    // Pre-allocated Dual-Laser Sweep beam attached along palm -Y axis
    const innerGeo = new THREE.CylinderGeometry(0.24, 0.32, BEAM_LENGTH, 8, 1, true);
    innerGeo.translate(0, -BEAM_LENGTH * 0.5, 0);
    const innerBeam = new THREE.Mesh(innerGeo, this.beamInnerMat);

    const outerGeo = new THREE.CylinderGeometry(0.62, 0.95, BEAM_LENGTH, 10, 1, true);
    outerGeo.translate(0, -BEAM_LENGTH * 0.5, 0);
    const outerBeam = new THREE.Mesh(outerGeo, this.beamOuterMat);

    const flareOrb = new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6), this.beamFlareMat);

    beamGroup.add(innerBeam, outerBeam, flareOrb);
    beamGroup.position.set(0, -0.78, 0);
    beamGroup.visible = false;
    forearmPivot.add(beamGroup);

    const palmFlame = this.createThrusterCone(0.12, 0.95);
    palmFlame.position.set(0, -0.75, 0);
    forearmPivot.add(palmFlame);
    this.palmFlames.push(palmFlame);
  }

  private buildLeg(
    side: number,
    legPivot: THREE.Group,
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    jointMat: THREE.Material
  ): void {
    legPivot.position.set(side * 0.28, -0.48, 0);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.72, 0.38), crimsonMat);
    thigh.position.set(0, -0.38, 0);
    thigh.castShadow = true;
    legPivot.add(thigh);

    const thighAccent = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.44, 0.41), goldMat);
    thighAccent.position.set(side * 0.12, -0.34, 0);
    legPivot.add(thighAccent);

    const knee = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.3), goldMat);
    knee.position.set(0, -0.78, -0.06);
    legPivot.add(knee);

    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.86, 0.42), crimsonMat);
    shin.position.set(0, -1.24, 0.04);
    shin.castShadow = true;
    legPivot.add(shin);

    const calfJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.32, 8), jointMat);
    calfJoint.position.set(0, -0.96, 0.18);
    legPivot.add(calfJoint);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.56), goldMat);
    boot.position.set(0, -1.72, -0.08);
    boot.castShadow = true;
    legPivot.add(boot);

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.08, 10), this.reactorMat);
    nozzle.position.set(0, -1.84, 0.04);
    legPivot.add(nozzle);

    const bootFlame = this.createThrusterCone(0.21, 2.35);
    bootFlame.position.set(0, -1.88, 0.04);
    legPivot.add(bootFlame);
    this.bootFlames.push(bootFlame);
  }

  private createThrusterCone(radius: number, length: number): THREE.Group {
    const g = new THREE.Group();

    const outerGeo = new THREE.ConeGeometry(radius, length, 10, 1, true);
    outerGeo.rotateX(Math.PI);
    outerGeo.translate(0, -length * 0.5, 0);
    const outerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.25, 1.45, 3.2),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);

    const innerGeo = new THREE.ConeGeometry(radius * 0.56, length * 0.68, 8, 1, true);
    innerGeo.rotateX(Math.PI);
    innerGeo.translate(0, -length * 0.34, 0);
    const innerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 2.8, 3.9),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);

    this.outerFlameMats.push(outerMat);
    this.innerFlameMats.push(innerMat);
    g.add(outer, inner);
    return g;
  }

  private createContrail(anchorLocal: THREE.Vector3, scene: THREE.Scene): ContrailRibbon {
    const vertCount = TRAIL_POINTS * 2;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];

    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);

    const points: THREE.Vector3[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      points.push(new THREE.Vector3());
    }

    return { mesh, positions, colors, points, anchorLocal };
  }

  public resetContrails(): void {
    for (let i = 0; i < this.contrails.length; i++) {
      const c = this.contrails[i];
      this.worldAnchor.copy(c.anchorLocal);
      this.bodyPivot.localToWorld(this.worldAnchor);
      for (let j = 0; j < TRAIL_POINTS; j++) {
        c.points[j].copy(this.worldAnchor);
      }
      c.mesh.geometry.attributes.position.needsUpdate = true;
    }
    this.trailIntensity = 0;
  }

  public getPalmWorldPosition(side: 'left' | 'right', out: THREE.Vector3): THREE.Vector3 {
    const tip = side === 'left' ? this.leftPalmTip : this.rightPalmTip;
    return tip.getWorldPosition(out);
  }

  public getShoulderPodWorldPosition(side: 'left' | 'right', out: THREE.Vector3): THREE.Vector3 {
    const tip = side === 'left' ? this.leftPodTip : this.rightPodTip;
    return tip.getWorldPosition(out);
  }

  public getUltBeamRays(
    originL: THREE.Vector3,
    dirL: THREE.Vector3,
    originR: THREE.Vector3,
    dirR: THREE.Vector3
  ): void {
    this.leftBeamGroup.getWorldPosition(originL);
    this.beamEndScratch.set(0, -10, 0);
    this.leftBeamGroup.localToWorld(this.beamEndScratch);
    dirL.subVectors(this.beamEndScratch, originL).normalize();

    this.rightBeamGroup.getWorldPosition(originR);
    this.beamEndScratch.set(0, -10, 0);
    this.rightBeamGroup.localToWorld(this.beamEndScratch);
    dirR.subVectors(this.beamEndScratch, originR).normalize();
  }

  public triggerFireRecoil(side: 'left' | 'right'): void {
    if (side === 'left') this.leftRecoil = 1.0;
    else this.rightRecoil = 1.0;
  }

  public update(
    dt: number,
    phase: 'start' | 'launching' | 'playing' | 'gameover',
    launchProgress: number,
    vx: number,
    vy: number,
    forwardSpeed: number,
    afterburner: boolean,
    camera: THREE.Camera,
    missileScanning = false,
    ultProgress = 0 // 0 = inactive, (0..1] = Dual-Laser Sweep Ultimate active
  ): void {
    this.time += dt;
    this.leftRecoil = Math.max(0, this.leftRecoil - dt * 5.8);
    this.rightRecoil = Math.max(0, this.rightRecoil - dt * 5.8);

    // Shoulder pod pop-up animation during targeting scan
    const podTarget = missileScanning ? 1 : 0;
    this.podDeployBlend += (podTarget - this.podDeployBlend) * Math.min(1, dt * 11);
    const podLift = this.podDeployBlend * 0.24;
    this.leftPod.position.y = 1.02 + podLift;
    this.rightPod.position.y = 1.02 + podLift;
    this.leftPod.rotation.x = this.podDeployBlend * 0.28;
    this.rightPod.rotation.x = this.podDeployBlend * 0.28;

    const ultActive = ultProgress > 0 && ultProgress < 1;

    // Pose blending targets
    let targetAfterburner = afterburner && !ultActive ? 1 : 0;
    let targetCrouch = 0;
    if (phase === 'start') {
      targetAfterburner = 0;
      targetCrouch = 0.28;
    } else if (phase === 'launching') {
      if (launchProgress < 0.32) {
        targetCrouch = 1.0;
        targetAfterburner = 0.15;
      } else if (launchProgress < 0.78) {
        targetCrouch = 0.0;
        targetAfterburner = 1.0;
      } else {
        targetCrouch = 0.0;
        targetAfterburner = 1.0 - (launchProgress - 0.78) / 0.22;
      }
    }

    const blendRate = Math.min(1, dt * 8.5);
    this.afterburnerBlend += (targetAfterburner - this.afterburnerBlend) * blendRate;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * Math.min(1, dt * 7);

    const bankAngle = THREE.MathUtils.clamp(-vx * 0.0155, -0.78, 0.78);
    const climbTilt = THREE.MathUtils.clamp(vy * 0.009, -0.26, 0.26);
    const hoverBob = (1 - this.afterburnerBlend) * Math.sin(this.time * 4.2) * 0.09;

    if (ultActive) {
      // 1.5s Dual-Laser Sweep Ultimate: upright hover spin with arms wide & twin red-cyan beams sweeping across canyon!
      const env = Math.sin(ultProgress * Math.PI); // smooth ramp in & out
      const sweepYaw = Math.sin(ultProgress * Math.PI * 2 - Math.PI * 0.5) * 0.92; // wide sweeping spin across front arc
      this.bodyPivot.position.y = hoverBob * 0.5 + 0.15;
      this.bodyPivot.rotation.x = -0.18;
      this.bodyPivot.rotation.z = bankAngle * 0.25;
      this.bodyPivot.rotation.y = sweepYaw;

      this.headGroup.rotation.x = 0.12;
      this.headGroup.rotation.y = -sweepYaw * 0.35;

      // Arms extend forward and sweep wide in twin laser fan
      const fanSpread = 0.32 + Math.sin(ultProgress * Math.PI) * 0.52;
      this.leftArmPivot.rotation.set(-Math.PI * 0.52, -fanSpread * 0.55, -0.25 - fanSpread * 0.4);
      this.rightArmPivot.rotation.set(-Math.PI * 0.52, fanSpread * 0.55, 0.25 + fanSpread * 0.4);
      this.leftForearmPivot.rotation.set(0, 0, 0);
      this.rightForearmPivot.rotation.set(0, 0, 0);

      this.leftLegPivot.rotation.set(0.18, 0, -0.16);
      this.rightLegPivot.rotation.set(0.18, 0, 0.16);
      this.leftFlap.rotation.x = 0.55;
      this.rightFlap.rotation.x = 0.55;

      // Activate & pulse twin red-cyan laser beams
      this.leftBeamGroup.visible = true;
      this.rightBeamGroup.visible = true;
      const pulse = (0.75 + Math.sin(this.time * 85) * 0.2) * Math.max(0.25, env);
      this.leftBeamGroup.scale.set(pulse, 1, pulse);
      this.rightBeamGroup.scale.set(pulse, 1, pulse);
      this.beamInnerMat.opacity = 0.95 * env;
      this.beamOuterMat.opacity = 0.78 * env;
      this.beamFlareMat.opacity = 0.92 * env;
    } else {
      this.leftBeamGroup.visible = false;
      this.rightBeamGroup.visible = false;

      this.bodyPivot.position.y = hoverBob - this.crouchBlend * 0.35;

      const combatPitch = -0.46 + climbTilt - this.crouchBlend * 0.25;
      const sonicPitch = -1.43 + climbTilt * 0.55;
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(combatPitch, sonicPitch, this.afterburnerBlend);
      this.bodyPivot.rotation.z = bankAngle;
      this.bodyPivot.rotation.y = bankAngle * 0.22;

      this.headGroup.rotation.x = THREE.MathUtils.lerp(0.32, 1.02, this.afterburnerBlend);
      this.headGroup.rotation.y = bankAngle * -0.18;

      const baseArmX = THREE.MathUtils.lerp(-0.22, 0.28, this.afterburnerBlend) + this.crouchBlend * 0.2;
      const baseArmZ = THREE.MathUtils.lerp(0.34, 0.14, this.afterburnerBlend);

      this.leftArmPivot.rotation.set(baseArmX - this.leftRecoil * 1.15, 0, -baseArmZ);
      this.leftForearmPivot.rotation.set(
        THREE.MathUtils.lerp(-0.35, -0.05, this.afterburnerBlend) - this.leftRecoil * 0.25,
        0,
        0
      );

      this.rightArmPivot.rotation.set(baseArmX - this.rightRecoil * 1.15, 0, baseArmZ);
      this.rightForearmPivot.rotation.set(
        THREE.MathUtils.lerp(-0.35, -0.05, this.afterburnerBlend) - this.rightRecoil * 0.25,
        0,
        0
      );

      const legSpread = THREE.MathUtils.lerp(0.11, 0.04, this.afterburnerBlend);
      this.leftLegPivot.rotation.set(
        THREE.MathUtils.lerp(0.16, 0.02, this.afterburnerBlend) + this.crouchBlend * 0.45,
        0,
        -legSpread
      );
      this.rightLegPivot.rotation.set(
        THREE.MathUtils.lerp(0.08, 0.02, this.afterburnerBlend) + this.crouchBlend * 0.35,
        0,
        legSpread
      );

      const flapAngle = THREE.MathUtils.lerp(0.42, 0.05, this.afterburnerBlend);
      this.leftFlap.rotation.x = flapAngle;
      this.rightFlap.rotation.x = flapAngle;
    }

    // Thruster flame scaling & high-frequency flicker
    const flicker = 0.88 + Math.sin(this.time * 57) * 0.08 + Math.cos(this.time * 93) * 0.06;
    const idleScale = phase === 'start' ? 0.28 : 0.72;
    const bootLen =
      (idleScale + this.afterburnerBlend * 1.55 + this.crouchBlend * (phase === 'launching' ? 1.1 : 0)) * flicker;
    const bootRad = 0.82 + this.afterburnerBlend * 0.45;

    for (let i = 0; i < this.bootFlames.length; i++) {
      this.bootFlames[i].scale.set(bootRad, bootLen, bootRad);
    }

    const palmBase = phase === 'start' ? 0.16 : ultActive ? 0.1 : 0.48;
    for (let i = 0; i < this.palmFlames.length; i++) {
      const recoil = i === 0 ? this.leftRecoil : this.rightRecoil;
      const pLen = (palmBase + this.afterburnerBlend * 0.92 + recoil * 0.85) * flicker;
      const pRad = 0.78 + recoil * 0.65 + this.afterburnerBlend * 0.24;
      this.palmFlames[i].scale.set(pRad, pLen, pRad);
    }

    const boostGlow = 1 + this.afterburnerBlend * 0.75 + (ultActive ? 0.85 : 0);
    for (let i = 0; i < this.outerFlameMats.length; i++) {
      this.outerFlameMats[i].color.setRGB(0.25 * boostGlow, 1.45 * boostGlow, 3.2 * boostGlow);
      this.innerFlameMats[i].color.setRGB(1.9 * boostGlow, 2.8 * boostGlow, 3.9 * boostGlow);
    }
    this.reactorMat.emissiveIntensity =
      3.1 + this.afterburnerBlend * 1.9 + (phase === 'launching' ? 0.9 : 0) + (ultActive ? 2.4 : 0);
    this.thrusterLight.intensity = 7 + this.afterburnerBlend * 18 + (phase === 'launching' ? 10 : 0) + (ultActive ? 16 : 0);

    // Update pre-allocated wingtip contrail ribbons
    const wantTrail = this.afterburnerBlend > 0.15 ? 1 : 0;
    this.trailIntensity += (wantTrail - this.trailIntensity) * Math.min(1, dt * 6.5);
    camera.getWorldDirection(this.camForward);

    for (let i = 0; i < this.contrails.length; i++) {
      const c = this.contrails[i];
      this.worldAnchor.copy(c.anchorLocal);
      this.bodyPivot.localToWorld(this.worldAnchor);

      for (let j = TRAIL_POINTS - 1; j > 0; j--) {
        c.points[j].copy(c.points[j - 1]);
        c.points[j].z += forwardSpeed * dt * 0.42;
      }
      c.points[0].copy(this.worldAnchor);

      for (let j = 0; j < TRAIL_POINTS; j++) {
        const t = j / (TRAIL_POINTS - 1);
        if (j < TRAIL_POINTS - 1) {
          this.tangent.subVectors(c.points[j + 1], c.points[j]);
        } else {
          this.tangent.subVectors(c.points[j], c.points[j - 1]);
        }
        if (this.tangent.lengthSq() < 0.0001) {
          this.tangent.set(0, 0, 1);
        } else {
          this.tangent.normalize();
        }
        this.sideVec.crossVectors(this.tangent, this.camForward).normalize();
        if (this.sideVec.lengthSq() < 0.0001) {
          this.sideVec.set(1, 0, 0);
        }

        const halfWidth = (1 - t) * 0.19 * (0.4 + 0.6 * this.trailIntensity);
        const pIdx = j * 6;
        c.positions[pIdx] = c.points[j].x + this.sideVec.x * halfWidth;
        c.positions[pIdx + 1] = c.points[j].y + this.sideVec.y * halfWidth;
        c.positions[pIdx + 2] = c.points[j].z + this.sideVec.z * halfWidth;

        c.positions[pIdx + 3] = c.points[j].x - this.sideVec.x * halfWidth;
        c.positions[pIdx + 4] = c.points[j].y - this.sideVec.y * halfWidth;
        c.positions[pIdx + 5] = c.points[j].z - this.sideVec.z * halfWidth;

        const fade = Math.pow(1 - t, 1.8) * this.trailIntensity;
        const r = 1.35 * fade;
        const g = 1.65 * fade;
        const b = 2.0 * fade;
        c.colors[pIdx] = r;
        c.colors[pIdx + 1] = g;
        c.colors[pIdx + 2] = b;
        c.colors[pIdx + 3] = r;
        c.colors[pIdx + 4] = g;
        c.colors[pIdx + 5] = b;
      }

      c.mesh.visible = this.trailIntensity > 0.03;
      c.mesh.geometry.attributes.position.needsUpdate = true;
      c.mesh.geometry.attributes.color.needsUpdate = true;
    }
  }
}
