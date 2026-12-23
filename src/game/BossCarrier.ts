import * as THREE from 'three';

export interface HullPlatingTextures {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

let cachedHullTextures: HullPlatingTextures | null = null;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createHullPlatingTextures(): HullPlatingTextures {
  if (cachedHullTextures) return cachedHullTextures;

  const size = 512;
  const rand = mulberry32(0x7c4a91e3);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base metallic coat
  aCtx.fillStyle = '#bcc4cf';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(138, 138, 138)';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128, 128, 128)';
  bCtx.fillRect(0, 0, size, size);

  // Staggered armored plate rows
  const rowHeights = [64, 96, 64, 128, 64, 96];
  let y = 0;
  for (let row = 0; row < rowHeights.length; row++) {
    const h = rowHeights[row];
    const cols = row % 2 === 0 ? 4 : 3;
    const baseW = size / cols;
    const xOffset = row % 2 === 0 ? 0 : Math.floor(baseW * 0.5);

    for (let col = -1; col <= cols; col++) {
      const px = Math.round(col * baseW + xOffset);
      const pw = Math.round(baseW);

      const shade = Math.round(168 + (rand() - 0.5) * 44);
      const blueTint = Math.min(255, shade + Math.round(4 + rand() * 8));
      aCtx.fillStyle = `rgb(${shade - 3}, ${shade}, ${blueTint})`;
      aCtx.fillRect(px + 2, y + 2, pw - 4, h - 4);

      const rough = Math.round(115 + rand() * 56);
      rCtx.fillStyle = `rgb(${rough}, ${rough}, ${rough})`;
      rCtx.fillRect(px + 2, y + 2, pw - 4, h - 4);

      const bump = Math.round(124 + (rand() - 0.5) * 20);
      bCtx.fillStyle = `rgb(${bump}, ${bump}, ${bump})`;
      bCtx.fillRect(px + 2, y + 2, pw - 4, h - 4);

      // Subtle inner sub-panel hatch
      if (rand() > 0.58 && pw > 80 && h >= 64) {
        const ix = px + 14;
        const iy = y + 12;
        const iw = pw - 28;
        const ih = h - 24;
        aCtx.strokeStyle = 'rgba(28, 34, 44, 0.35)';
        aCtx.lineWidth = 1.5;
        aCtx.strokeRect(ix, iy, iw, ih);

        bCtx.strokeStyle = 'rgb(88, 88, 88)';
        bCtx.lineWidth = 1.5;
        bCtx.strokeRect(ix, iy, iw, ih);

        rCtx.strokeStyle = 'rgb(205, 205, 205)';
        rCtx.lineWidth = 1.5;
        rCtx.strokeRect(ix, iy, iw, ih);
      }

      // Recessed seam shadows
      aCtx.fillStyle = 'rgba(18, 22, 30, 0.72)';
      aCtx.fillRect(px, y, pw, 3);
      aCtx.fillRect(px, y, 3, h);

      bCtx.fillStyle = 'rgb(42, 42, 42)';
      bCtx.fillRect(px, y, pw, 3);
      bCtx.fillRect(px, y, 3, h);

      rCtx.fillStyle = 'rgb(232, 232, 232)';
      rCtx.fillRect(px, y, pw, 3);
      rCtx.fillRect(px, y, 3, h);

      // Crisp specular bevel edge
      aCtx.fillStyle = 'rgba(235, 242, 250, 0.24)';
      aCtx.fillRect(px + 3, y + 3, pw - 4, 2);
      aCtx.fillRect(px + 3, y + 3, 2, h - 4);

      bCtx.fillStyle = 'rgb(176, 176, 176)';
      bCtx.fillRect(px + 3, y + 3, pw - 4, 2);
      bCtx.fillRect(px + 3, y + 3, 2, h - 4);

      // Perimeter rivets
      const rivetSpacing = 22;
      for (let rx = px + 10; rx < px + pw - 8; rx += rivetSpacing) {
        drawRivet(aCtx, rCtx, bCtx, rx, y + 8);
        drawRivet(aCtx, rCtx, bCtx, rx, y + h - 8);
      }
      for (let ry = y + 18; ry < y + h - 14; ry += rivetSpacing) {
        drawRivet(aCtx, rCtx, bCtx, px + 8, ry);
        drawRivet(aCtx, rCtx, bCtx, px + pw - 8, ry);
      }

      // Weathering streaks below horizontal seams
      const streaks = 2 + Math.floor(rand() * 4);
      for (let s = 0; s < streaks; s++) {
        const sx = px + 8 + rand() * Math.max(8, pw - 16);
        const sh = 14 + rand() * Math.min(48, h - 12);
        const sw = 2 + rand() * 5;
        const grad = aCtx.createLinearGradient(0, y + 3, 0, y + 3 + sh);
        grad.addColorStop(0, `rgba(22, 24, 30, ${0.14 + rand() * 0.16})`);
        grad.addColorStop(1, 'rgba(22, 24, 30, 0)');
        aCtx.fillStyle = grad;
        aCtx.fillRect(sx, y + 3, sw, sh);

        const rGrad = rCtx.createLinearGradient(0, y + 3, 0, y + 3 + sh);
        rGrad.addColorStop(0, 'rgba(225, 225, 225, 0.45)');
        rGrad.addColorStop(1, 'rgba(225, 225, 225, 0)');
        rCtx.fillStyle = rGrad;
        rCtx.fillRect(sx, y + 3, sw, sh);
      }
    }
    y += h;
  }

  // Subtle tactical deck striping band
  const stripeY = 224;
  aCtx.fillStyle = 'rgba(218, 174, 86, 0.28)';
  aCtx.fillRect(0, stripeY, size, 12);
  aCtx.fillStyle = 'rgba(22, 26, 34, 0.34)';
  for (let x = -32; x < size + 32; x += 28) {
    aCtx.beginPath();
    aCtx.moveTo(x, stripeY + 12);
    aCtx.lineTo(x + 12, stripeY);
    aCtx.lineTo(x + 22, stripeY);
    aCtx.lineTo(x + 10, stripeY + 12);
    aCtx.closePath();
    aCtx.fill();
  }
  rCtx.fillStyle = 'rgba(215, 215, 215, 0.45)';
  rCtx.fillRect(0, stripeY, size, 12);

  // Fine brushed grain noise
  for (let i = 0; i < 420; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gw = 10 + rand() * 34;
    const alpha = 0.03 + rand() * 0.05;
    aCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(10,14,22,${alpha})`;
    aCtx.fillRect(gx, gy, gw, 1);

    bCtx.fillStyle = rand() > 0.5 ? 'rgba(150,150,150,0.22)' : 'rgba(105,105,105,0.22)';
    bCtx.fillRect(gx, gy, gw, 1);
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  };

  cachedHullTextures = {
    map: configure(albedoCanvas, true),
    roughnessMap: configure(roughCanvas, false),
    bumpMap: configure(bumpCanvas, false),
  };
  return cachedHullTextures;
}

function drawRivet(
  aCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  bCtx: CanvasRenderingContext2D,
  x: number,
  y: number
): void {
  aCtx.fillStyle = 'rgba(28, 32, 42, 0.55)';
  aCtx.beginPath();
  aCtx.arc(x + 0.6, y + 0.6, 1.8, 0, Math.PI * 2);
  aCtx.fill();

  aCtx.fillStyle = 'rgba(225, 232, 240, 0.45)';
  aCtx.beginPath();
  aCtx.arc(x - 0.3, y - 0.3, 1.35, 0, Math.PI * 2);
  aCtx.fill();

  bCtx.fillStyle = 'rgb(218, 218, 218)';
  bCtx.beginPath();
  bCtx.arc(x, y, 1.6, 0, Math.PI * 2);
  bCtx.fill();

  rCtx.fillStyle = 'rgb(96, 96, 96)';
  rCtx.beginPath();
  rCtx.arc(x, y, 1.6, 0, Math.PI * 2);
  rCtx.fill();
}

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

interface NavLight {
  mat: THREE.MeshBasicMaterial;
  baseR: number;
  baseG: number;
  baseB: number;
  phaseOffset: number;
  mode: 'pulse' | 'strobe';
}

export interface BossCallbacks {
  onFireFlak: (origin: THREE.Vector3, playerPos: THREE.Vector3) => void;
  onSpawnExplosion: (x: number, y: number, z: number, scale: number) => void;
  onSpawnSmoke: (x: number, y: number, z: number) => void;
  onShockwave?: (x: number, y: number, z: number, scaleEnd: number, r: number, g: number, b: number) => void;
  onTurbineDestroyed: (remaining: number) => void;
  onBossDestroyed: () => void;
  onPhase2?: () => void;
  onBeamAudio?: () => void;
  onShake: (amount: number) => void;
  onExplosionAudio: (scale: number) => void;
}

export class BossCarrier {
  public readonly group = new THREE.Group();
  public readonly turbines: CarrierTurbine[] = [];
  public active = false;
  public dying = false;

  private readonly turrets: THREE.Group[] = [];
  private readonly navLights: NavLight[] = [];
  private readonly turretWorldPos = new THREE.Vector3();
  private readonly callbacks: BossCallbacks;

  // Phase-2 telegraphed broadside crimson sweep beam
  private readonly broadsidePivot = new THREE.Group();
  private readonly broadsideBeam: THREE.Mesh;
  private readonly broadsideBeamMat: THREE.MeshBasicMaterial;
  private readonly broadsideChargeOrb: THREE.Mesh;
  private readonly broadsideChargeMat: THREE.MeshBasicMaterial;
  private readonly beamOriginWorld = new THREE.Vector3();
  private readonly beamDirWorld = new THREE.Vector3();
  private readonly beamEndLocal = new THREE.Vector3(0, 0, 10);
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchVecB = new THREE.Vector3();

  private phase = 0;
  private entryProgress = 0;
  private flakCooldown = 2.2;
  private deathTimer = 0;
  private nextDeathBlast = 0;
  private encounterLevel = 0;
  private phase2 = false;
  private beamState: 'idle' | 'charging' | 'firing' = 'idle';
  private beamTimer = 4.5;
  private beamSweepDir = 1;
  private stunTimer = 0;

  constructor(scene: THREE.Scene, callbacks: BossCallbacks) {
    this.callbacks = callbacks;

    const hullTex = createHullPlatingTextures();

    const hullDarkMat = new THREE.MeshStandardMaterial({
      color: 0x3b4252,
      map: hullTex.map,
      roughnessMap: hullTex.roughnessMap,
      bumpMap: hullTex.bumpMap,
      bumpScale: 0.04,
      metalness: 0.84,
      roughness: 0.5,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x586378,
      map: hullTex.map,
      roughnessMap: hullTex.roughnessMap,
      bumpMap: hullTex.bumpMap,
      bumpScale: 0.04,
      metalness: 0.88,
      roughness: 0.44,
    });
    const deckAccentMat = new THREE.MeshStandardMaterial({
      color: 0x262d3a,
      map: hullTex.map,
      roughnessMap: hullTex.roughnessMap,
      bumpMap: hullTex.bumpMap,
      bumpScale: 0.04,
      metalness: 0.78,
      roughness: 0.62,
    });
    const bridgeGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.4, 0.35, 0.24),
      toneMapped: false,
    });
    const hangarGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.2, 1.25, 0.42),
      toneMapped: false,
    });
    const hangarInteriorMat = new THREE.MeshStandardMaterial({
      color: 0x0e1118,
      metalness: 0.4,
      roughness: 0.85,
    });

    const scaleUVs = (geo: THREE.BufferGeometry, scale = 0.065): THREE.BufferGeometry => {
      const uv = geo.getAttribute('uv');
      if (uv) {
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i) * scale, uv.getY(i) * scale);
        }
        uv.needsUpdate = true;
      }
      return geo;
    };

    // Chamfered central hull cross-section extruded along Z
    const hullProfile = new THREE.Shape();
    hullProfile.moveTo(-7.6, -3.75);
    hullProfile.lineTo(7.6, -3.75);
    hullProfile.lineTo(10.2, -1.2);
    hullProfile.lineTo(10.0, 2.2);
    hullProfile.lineTo(8.4, 3.75);
    hullProfile.lineTo(-8.4, 3.75);
    hullProfile.lineTo(-10.0, 2.2);
    hullProfile.lineTo(-10.2, -1.2);
    hullProfile.closePath();
    const centralHullGeo = scaleUVs(
      new THREE.ExtrudeGeometry(hullProfile, {
        depth: 33,
        bevelEnabled: true,
        bevelThickness: 0.8,
        bevelSize: 0.65,
        bevelSegments: 2,
      })
    );
    centralHullGeo.center();
    const centralHull = new THREE.Mesh(centralHullGeo, hullDarkMat);
    centralHull.castShadow = true;
    centralHull.receiveShadow = true;
    this.group.add(centralHull);

    // Sloped armored keel spine underneath
    const keelShape = new THREE.Shape();
    keelShape.moveTo(-14, 0);
    keelShape.lineTo(16, 0);
    keelShape.lineTo(12, -2.2);
    keelShape.lineTo(-11, -1.8);
    keelShape.closePath();
    const keelGeo = scaleUVs(
      new THREE.ExtrudeGeometry(keelShape, {
        depth: 7.4,
        bevelEnabled: true,
        bevelThickness: 0.35,
        bevelSize: 0.35,
        bevelSegments: 2,
      })
    );
    keelGeo.center();
    keelGeo.rotateY(Math.PI / 2);
    const keel = new THREE.Mesh(keelGeo, trimMat);
    keel.position.set(0, -4.4, 1.5);
    this.group.add(keel);

    // Tapered armored wedge prow
    const prowShape = new THREE.Shape();
    prowShape.moveTo(-8.2, 0);
    prowShape.lineTo(8.2, 0);
    prowShape.lineTo(5.2, 10.6);
    prowShape.lineTo(-5.2, 10.6);
    prowShape.closePath();
    const prowGeo = scaleUVs(
      new THREE.ExtrudeGeometry(prowShape, {
        depth: 4.4,
        bevelEnabled: true,
        bevelThickness: 0.6,
        bevelSize: 0.55,
        bevelSegments: 2,
      })
    );
    prowGeo.center();
    prowGeo.rotateX(Math.PI / 2);
    const prow = new THREE.Mesh(prowGeo, trimMat);
    prow.position.set(0, -0.35, 19.2);
    prow.rotation.x = 0.08;
    prow.castShadow = true;
    this.group.add(prow);

    // Sloped multi-part upper flight deck + angled edge catwalks
    const deckShape = new THREE.Shape();
    deckShape.moveTo(-8.8, -19);
    deckShape.lineTo(8.8, -19);
    deckShape.lineTo(9.4, 11);
    deckShape.lineTo(6.0, 21.5);
    deckShape.lineTo(-6.0, 21.5);
    deckShape.lineTo(-9.4, 11);
    deckShape.closePath();
    const flightDeckGeo = scaleUVs(
      new THREE.ExtrudeGeometry(deckShape, {
        depth: 1.1,
        bevelEnabled: true,
        bevelThickness: 0.25,
        bevelSize: 0.3,
        bevelSegments: 2,
      })
    );
    flightDeckGeo.center();
    flightDeckGeo.rotateX(Math.PI / 2);
    const flightDeck = new THREE.Mesh(flightDeckGeo, deckAccentMat);
    flightDeck.position.set(0, 4.15, 0.5);
    flightDeck.receiveShadow = true;
    this.group.add(flightDeck);

    // Port & starboard deck edge catwalks with structural ribs
    const catwalkGeo = new THREE.BoxGeometry(1.5, 0.45, 29);
    const ribGeo = new THREE.BoxGeometry(0.4, 0.9, 1.4);
    for (const side of [-1, 1]) {
      const catwalk = new THREE.Mesh(catwalkGeo, trimMat);
      catwalk.position.set(side * 9.8, 3.65, -2.5);
      catwalk.rotation.z = side * -0.18;
      this.group.add(catwalk);

      for (let r = -12; r <= 10; r += 5.5) {
        const rib = new THREE.Mesh(ribGeo, hullDarkMat);
        rib.position.set(side * 9.6, 3.2, r);
        this.group.add(rib);
      }
    }

    // Recessed port & starboard mid-hull hangar bays
    const bayRecessGeo = new THREE.BoxGeometry(1.2, 2.9, 11.2);
    const bayFrameTopGeo = new THREE.BoxGeometry(1.8, 0.55, 12.2);
    const bayGlowGeo = new THREE.BoxGeometry(0.25, 0.28, 9.6);
    for (const side of [-1, 1]) {
      const bayRecess = new THREE.Mesh(bayRecessGeo, hangarInteriorMat);
      bayRecess.position.set(side * 9.65, -0.35, -1.2);
      const bayBrow = new THREE.Mesh(bayFrameTopGeo, trimMat);
      bayBrow.position.set(side * 9.85, 1.3, -1.2);
      const baySill = new THREE.Mesh(bayFrameTopGeo, trimMat);
      baySill.position.set(side * 9.85, -1.95, -1.2);
      const bayGlow = new THREE.Mesh(bayGlowGeo, hangarGlowMat);
      bayGlow.position.set(side * 9.3, 0.75, -1.2);
      this.group.add(bayRecess, bayBrow, baySill, bayGlow);
    }

    // Tiered sloped command bridge superstructure + communication masts
    const bridgeProfile = new THREE.Shape();
    bridgeProfile.moveTo(-4.6, 0);
    bridgeProfile.lineTo(4.6, 0);
    bridgeProfile.lineTo(3.5, 4.8);
    bridgeProfile.lineTo(-3.5, 4.8);
    bridgeProfile.closePath();
    const bridgeGeo = scaleUVs(
      new THREE.ExtrudeGeometry(bridgeProfile, {
        depth: 10.6,
        bevelEnabled: true,
        bevelThickness: 0.45,
        bevelSize: 0.4,
        bevelSegments: 2,
      })
    );
    bridgeGeo.center();
    const bridgeBase = new THREE.Mesh(bridgeGeo, trimMat);
    bridgeBase.position.set(0, 7.1, -6.2);
    bridgeBase.castShadow = true;
    this.group.add(bridgeBase);

    const bridgeBrow = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.65, 1.4), hullDarkMat);
    bridgeBrow.position.set(0, 8.95, -0.8);
    const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.75, 0.55), bridgeGlowMat);
    bridgeSlit.position.set(0, 8.2, -0.5);
    this.group.add(bridgeBrow, bridgeSlit);

    // Communication masts & sensor crossbars atop the command island
    const mastGeo = new THREE.CylinderGeometry(0.14, 0.28, 5.4, 6);
    const crossGeo = new THREE.BoxGeometry(3.4, 0.16, 0.16);
    const mastMain = new THREE.Mesh(mastGeo, trimMat);
    mastMain.position.set(-1.6, 12.1, -7.8);
    const mastSec = new THREE.Mesh(mastGeo, trimMat);
    mastSec.position.set(1.8, 11.4, -8.8);
    mastSec.scale.set(0.85, 0.78, 0.85);
    const crossBarA = new THREE.Mesh(crossGeo, hullDarkMat);
    crossBarA.position.set(-1.6, 13.4, -7.8);
    const crossBarB = new THREE.Mesh(crossGeo, hullDarkMat);
    crossBarB.position.set(-1.6, 12.2, -7.8);
    crossBarB.scale.set(0.65, 1, 1);
    this.group.add(mastMain, mastSec, crossBarA, crossBarB);

    // Swept beveled armor sponsons carrying the 4 destructible turbines
    const makeSweptWing = (halfSpan: number, rootChord: number, tipChord: number, sweepZ: number, thickness: number): THREE.Mesh => {
      const wingShape = new THREE.Shape();
      wingShape.moveTo(-halfSpan, -tipChord * 0.5 + sweepZ);
      wingShape.lineTo(-9.0, -rootChord * 0.5);
      wingShape.lineTo(9.0, -rootChord * 0.5);
      wingShape.lineTo(halfSpan, -tipChord * 0.5 + sweepZ);
      wingShape.lineTo(halfSpan, tipChord * 0.5 + sweepZ);
      wingShape.lineTo(9.0, rootChord * 0.5);
      wingShape.lineTo(-9.0, rootChord * 0.5);
      wingShape.lineTo(-halfSpan, tipChord * 0.5 + sweepZ);
      wingShape.closePath();

      const geo = scaleUVs(
        new THREE.ExtrudeGeometry(wingShape, {
          depth: thickness,
          bevelEnabled: true,
          bevelThickness: 0.45,
          bevelSize: 0.4,
          bevelSegments: 2,
        })
      );
      geo.center();
      geo.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, hullDarkMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };

    const frontWing = makeSweptWing(25.6, 11.8, 7.6, -1.2, 2.4);
    frontWing.position.set(0, 0.4, 8.8);
    this.group.add(frontWing);

    const rearWing = makeSweptWing(22.6, 10.6, 6.8, -1.4, 2.2);
    rearWing.position.set(0, 1.2, -10.2);
    this.group.add(rearWing);

    // Angled ventral sponson struts
    const strutGeo = new THREE.BoxGeometry(11.5, 0.9, 2.2);
    for (const side of [-1, 1]) {
      const strutF = new THREE.Mesh(strutGeo, trimMat);
      strutF.position.set(side * 14.5, -1.6, 8.8);
      strutF.rotation.z = side * 0.24;
      const strutR = new THREE.Mesh(strutGeo, trimMat);
      strutR.position.set(side * 13.0, -0.9, -10.2);
      strutR.rotation.z = side * 0.26;
      this.group.add(strutF, strutR);
    }

    // Swept dorsal tail stabilizers
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.lineTo(9.2, 0);
    tailShape.lineTo(6.2, 7.2);
    tailShape.lineTo(1.2, 7.2);
    tailShape.closePath();
    const tailGeo = scaleUVs(
      new THREE.ExtrudeGeometry(tailShape, {
        depth: 0.9,
        bevelEnabled: true,
        bevelThickness: 0.2,
        bevelSize: 0.2,
        bevelSegments: 2,
      })
    );
    tailGeo.center();
    tailGeo.rotateY(Math.PI / 2);
    const tailL = new THREE.Mesh(tailGeo, trimMat);
    tailL.position.set(-10.5, 5.8, -14.5);
    tailL.rotation.z = 0.25;
    const tailR = new THREE.Mesh(tailGeo, trimMat);
    tailR.position.set(10.5, 5.8, -14.5);
    tailR.rotation.z = -0.25;
    this.group.add(tailL, tailR);

    // Pre-allocated navigation & strobe running lights
    const navGeo = new THREE.SphereGeometry(0.52, 8, 6);
    const strobeGeo = new THREE.SphereGeometry(0.62, 8, 6);
    const addNavLight = (
      x: number,
      y: number,
      z: number,
      r: number,
      g: number,
      b: number,
      phaseOffset: number,
      mode: 'pulse' | 'strobe'
    ): void => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(r, g, b),
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(mode === 'strobe' ? strobeGeo : navGeo, mat);
      mesh.position.set(x, y, z);
      this.group.add(mesh);
      this.navLights.push({ mat, baseR: r, baseG: g, baseB: b, phaseOffset, mode });
    };

    // Port (red) running lights
    addNavLight(-26.1, 0.4, 13.6, 3.9, 0.24, 0.16, 0, 'pulse');
    addNavLight(-23.2, 1.2, -15.1, 3.6, 0.22, 0.14, 0.7, 'pulse');
    addNavLight(-7.6, -0.3, 23.6, 3.4, 0.22, 0.16, 1.2, 'pulse');

    // Starboard (cyan-ice green) running lights
    addNavLight(26.1, 0.4, 13.6, 0.28, 3.8, 2.5, 0, 'pulse');
    addNavLight(23.2, 1.2, -15.1, 0.26, 3.4, 2.3, 0.7, 'pulse');
    addNavLight(7.6, -0.3, 23.6, 0.26, 3.5, 2.4, 1.2, 'pulse');

    // Dorsal tail & prow aviation strobes
    addNavLight(-11.4, 9.5, -15.2, 4.4, 3.8, 3.0, 0.0, 'strobe');
    addNavLight(11.4, 9.5, -15.2, 4.4, 3.8, 3.0, 0.18, 'strobe');
    addNavLight(0, 10.1, -6.5, 4.6, 0.45, 0.24, 1.4, 'strobe');
    addNavLight(0, 2.5, 23.8, 4.2, 3.9, 3.2, 2.2, 'strobe');

    // 4 destructible turbine weak-points
    const turbinePositions: [number, number, number][] = [
      [-23.5, -0.2, 9.5],
      [23.5, -0.2, 9.5],
      [-20.5, 0.8, -10.5],
      [20.5, 0.8, -10.5],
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
        color: 0x566074,
        map: hullTex.map,
        roughnessMap: hullTex.roughnessMap,
        bumpMap: hullTex.bumpMap,
        bumpScale: 0.04,
        metalness: 0.86,
        roughness: 0.46,
        side: THREE.DoubleSide,
        emissive: 0x000000,
        emissiveIntensity: 0,
      });
      const housing = new THREE.Mesh(housingGeo, housingMat);
      housing.castShadow = true;
      tGroup.add(housing);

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

    // Twin ventral flak turrets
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

    // Pre-allocated Phase-2 broadside sweeping beam emitter under forward prow
    this.broadsidePivot.position.set(0, -3.2, 22.5);
    const beamLen = 220;
    const bGeo = new THREE.CylinderGeometry(1.6, 2.2, beamLen, 10, 1, true);
    bGeo.rotateX(Math.PI / 2);
    bGeo.translate(0, 0, beamLen * 0.5);
    this.broadsideBeamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.5, 0.35, 0.25),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.broadsideBeam = new THREE.Mesh(bGeo, this.broadsideBeamMat);
    this.broadsideBeam.visible = false;

    this.broadsideChargeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.4, 0.5, 0.25),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.broadsideChargeOrb = new THREE.Mesh(new THREE.SphereGeometry(2.4, 10, 8), this.broadsideChargeMat);
    this.broadsideChargeOrb.visible = false;

    this.broadsidePivot.add(this.broadsideBeam, this.broadsideChargeOrb);
    this.group.add(this.broadsidePivot);

    this.group.visible = false;
    scene.add(this.group);
  }

  public reset(): void {
    this.active = false;
    this.dying = false;
    this.encounterLevel = 0;
    this.phase2 = false;
    this.beamState = 'idle';
    this.beamTimer = 4.5;
    this.stunTimer = 0;
    this.broadsideBeam.visible = false;
    this.broadsideChargeOrb.visible = false;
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
    this.phase2 = false;
    this.beamState = 'idle';
    this.beamTimer = 4.2;
    this.stunTimer = 0;
    this.broadsideBeam.visible = false;
    this.broadsideChargeOrb.visible = false;

    this.group.position.set(0, 154, -240);
    this.group.rotation.set(0, 0, 0);
    this.group.visible = true;

    const turbineMaxHp = 24 + (this.encounterLevel - 1) * 8;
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

  /** Skips part of the cloud-deck descent (used by the scripted demo). */
  public fastForwardEntry(progress: number): void {
    if (!this.active) return;
    this.entryProgress = Math.max(this.entryProgress, THREE.MathUtils.clamp(progress, 0, 1));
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
      this.callbacks.onShockwave?.(turbine.worldPos.x, turbine.worldPos.y, turbine.worldPos.z, 22, 4.2, 1.45, 0.38);
      this.callbacks.onExplosionAudio(1.15);
      this.callbacks.onShake(0.55);

      const remaining = this.getAliveTurbineCount();
      this.callbacks.onTurbineDestroyed(remaining);

      if (remaining > 0 && remaining <= 2 && !this.phase2) {
        this.phase2 = true;
        this.beamState = 'idle';
        this.beamTimer = 1.6;
        this.callbacks.onPhase2?.();
      }

      if (remaining === 0) {
        this.dying = true;
        this.deathTimer = 0;
        this.nextDeathBlast = 0.12;
        this.broadsideBeam.visible = false;
        this.broadsideChargeOrb.visible = false;
        this.beamState = 'idle';
      }
      return true;
    }
    return false;
  }

  public stun(duration: number): void {
    if (this.active && !this.dying) {
      this.stunTimer = Math.max(this.stunTimer, duration);
      this.beamState = 'idle';
      this.broadsideBeam.visible = false;
      this.broadsideChargeOrb.visible = false;
    }
  }

  public isBroadsideFiring(): boolean {
    return this.active && !this.dying && this.beamState === 'firing';
  }

  public checkBroadsideHit(playerPos: THREE.Vector3): boolean {
    if (!this.isBroadsideFiring()) return false;
    this.broadsidePivot.getWorldPosition(this.beamOriginWorld);
    this.beamEndLocal.set(0, 0, 10);
    this.broadsidePivot.localToWorld(this.beamEndLocal);
    this.beamDirWorld.subVectors(this.beamEndLocal, this.beamOriginWorld).normalize();

    this.scratchVecA.subVectors(playerPos, this.beamOriginWorld);
    const along = this.scratchVecA.dot(this.beamDirWorld);
    if (along < 0 || along > 220) return false;
    this.scratchVecB.copy(this.beamOriginWorld).addScaledVector(this.beamDirWorld, along);
    return this.scratchVecB.distanceToSquared(playerPos) <= 3.9 * 3.9;
  }

  public update(dt: number, playerPos: THREE.Vector3, activeCombat: boolean): void {
    if (!this.active) return;

    this.phase += dt;
    this.updateNavLights();

    if (this.dying) {
      this.deathTimer += dt;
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
        const cx = this.group.position.x;
        const cy = this.group.position.y;
        const cz = this.group.position.z;
        this.callbacks.onSpawnExplosion(cx, cy, cz, 3.8);
        this.callbacks.onSpawnExplosion(cx - 16, cy + 2, cz + 6, 2.7);
        this.callbacks.onSpawnExplosion(cx + 16, cy - 2, cz - 6, 2.7);
        this.callbacks.onShockwave?.(cx, cy, cz, 48, 4.6, 1.85, 0.5);
        this.callbacks.onExplosionAudio(1.35);
        this.callbacks.onShake(0.95);

        this.active = false;
        this.dying = false;
        this.group.visible = false;
        this.callbacks.onBossDestroyed();
      }
      return;
    }

    // Descent from upper cloud deck into patrol zone
    if (this.entryProgress < 1) {
      this.entryProgress = Math.min(1, this.entryProgress + dt * 0.28);
      const ease = 1 - Math.pow(1 - this.entryProgress, 2.4);
      this.group.position.y = THREE.MathUtils.lerp(136, 44, ease);
      this.group.position.z = THREE.MathUtils.lerp(-240, -108, ease);
      this.group.position.x = Math.sin(this.phase * 0.6) * 6 * ease;
    } else {
      const targetX = Math.sin(this.phase * 0.42) * 17;
      const targetY = 44 + Math.sin(this.phase * 0.85) * 3.5;
      const targetZ = -108 + Math.cos(this.phase * 0.35) * 12;
      this.group.position.x += (targetX - this.group.position.x) * Math.min(1, dt * 1.8);
      this.group.position.y += (targetY - this.group.position.y) * Math.min(1, dt * 1.8);
      this.group.position.z += (targetZ - this.group.position.z) * Math.min(1, dt * 1.8);

      const leftAlive = (this.turbines[0].alive ? 1 : 0) + (this.turbines[2].alive ? 1 : 0);
      const rightAlive = (this.turbines[1].alive ? 1 : 0) + (this.turbines[3].alive ? 1 : 0);
      const listZ = (rightAlive - leftAlive) * 0.08 + Math.cos(this.phase * 0.42) * -0.06;
      this.group.rotation.z += (listZ - this.group.rotation.z) * Math.min(1, dt * 2.5);
    }

    this.group.updateMatrixWorld(true);
    this.updateTurbineWorldPositions();

    const stunned = this.stunTimer > 0;
    if (stunned) {
      this.stunTimer = Math.max(0, this.stunTimer - dt);
    }

    for (let i = 0; i < this.turbines.length; i++) {
      const t = this.turbines[i];
      if (t.alive) {
        t.rotor.rotation.y += dt * (stunned ? 3.5 : 15);
        const pulse = 0.9 + Math.sin(this.phase * 14 + i * 1.5) * 0.14;
        t.plume.scale.set(1, pulse, 1);

        if (t.hitFlash > 0) {
          t.hitFlash = Math.max(0, t.hitFlash - dt);
          const f = t.hitFlash / 0.095;
          t.housingMat.emissive.setRGB(1.0 * f, 0.7 * f, 0.3 * f);
          t.housingMat.emissiveIntensity = 3.2 * f;
          t.coreMat.color.setRGB(4.8, 3.6, 2.2);
        } else if (stunned) {
          const empFlick = 0.6 + 0.4 * Math.sin(this.phase * 38 + i * 2.1);
          t.housingMat.emissive.setRGB(0.22 * empFlick, 0.74 * empFlick, 1.0 * empFlick);
          t.housingMat.emissiveIntensity = 1.65 * empFlick;
          t.coreMat.color.setRGB(0.85 * empFlick, 2.85 * empFlick, 4.5 * empFlick);
        } else {
          t.housingMat.emissiveIntensity = 0;
          const dmgRatio = t.hp / t.maxHp;
          t.coreMat.color.setRGB(4.0, 0.45 + dmgRatio * 1.15, 0.25 + dmgRatio * 0.25);
        }
      } else {
        t.smokeTimer -= dt;
        if (t.smokeTimer <= 0) {
          t.smokeTimer = 0.09;
          this.callbacks.onSpawnSmoke(t.worldPos.x, t.worldPos.y + 1, t.worldPos.z);
        }
      }
    }

    if (activeCombat && !stunned && this.entryProgress > 0.72) {
      for (let i = 0; i < this.turrets.length; i++) {
        this.turrets[i].lookAt(playerPos);
      }

      this.flakCooldown -= dt;
      if (this.flakCooldown <= 0) {
        const levelRamp = (this.encounterLevel - 1) * 0.12;
        const baseCd = this.phase2 ? 0.8 - levelRamp : 1.25 - levelRamp;
        this.flakCooldown = Math.max(0.55, baseCd) + Math.random() * (this.phase2 ? 0.38 : 0.52);
        for (let i = 0; i < this.turrets.length; i++) {
          this.turrets[i].getWorldPosition(this.turretWorldPos);
          this.callbacks.onFireFlak(this.turretWorldPos, playerPos);
        }
      }

      // Phase-2 telegraphed wide crimson sweeping broadside beam (dive under or barrel-roll through)
      if (this.phase2) {
        this.beamTimer -= dt;
        if (this.beamState === 'idle') {
          this.broadsideBeam.visible = false;
          this.broadsideChargeOrb.visible = false;
          if (this.beamTimer <= 0) {
            this.beamState = 'charging';
            this.beamTimer = 1.1;
            this.beamSweepDir = Math.random() > 0.5 ? 1 : -1;
            this.broadsideChargeOrb.visible = true;
            this.broadsidePivot.rotation.set(0.14, -this.beamSweepDir * 0.42, 0);
          }
        } else if (this.beamState === 'charging') {
          const chargeP = 1 - Math.max(0, this.beamTimer / 1.1);
          const s = 0.45 + chargeP * 1.45 + Math.sin(this.phase * 42) * 0.18;
          this.broadsideChargeOrb.scale.set(s, s, s);
          this.broadsideChargeMat.opacity = 0.35 + chargeP * 0.65;
          if (this.beamTimer <= 0) {
            this.beamState = 'firing';
            this.beamTimer = 1.45;
            this.broadsideBeam.visible = true;
            this.callbacks.onBeamAudio?.();
            this.callbacks.onShake(0.32);
          }
        } else if (this.beamState === 'firing') {
          const sweepP = 1 - Math.max(0, this.beamTimer / 1.45);
          const yaw = THREE.MathUtils.lerp(-this.beamSweepDir * 0.44, this.beamSweepDir * 0.44, sweepP);
          // Slight downward pitch aimed across mid-canyon altitude (~34-42m) so players can dive beneath or barrel-roll
          this.broadsidePivot.rotation.set(0.14, yaw, 0);
          const pulse = 0.85 + Math.sin(this.phase * 64) * 0.15;
          this.broadsideBeam.scale.set(pulse, pulse, 1);
          this.broadsideBeamMat.opacity = Math.sin(sweepP * Math.PI) * 0.92;
          if (this.beamTimer <= 0) {
            this.beamState = 'idle';
            this.beamTimer = Math.max(2.4, 3.4 - (this.encounterLevel - 1) * 0.3) + Math.random() * 0.9;
            this.broadsideBeam.visible = false;
            this.broadsideChargeOrb.visible = false;
          }
        }
      }
    }
  }

  private updateNavLights(): void {
    const speed = this.dying ? 16 : 1;
    for (let i = 0; i < this.navLights.length; i++) {
      const l = this.navLights[i];
      let intensity: number;
      if (l.mode === 'pulse') {
        intensity = 0.48 + 0.52 * (0.5 + 0.5 * Math.sin(this.phase * (2.6 * speed) + l.phaseOffset));
      } else {
        const cycle = (this.phase * (1.25 * speed) + l.phaseOffset) % 1;
        const p1 = Math.exp(-Math.pow((cycle - 0.08) * 28, 2));
        const p2 = Math.exp(-Math.pow((cycle - 0.22) * 28, 2));
        intensity = 0.14 + Math.min(1, p1 + p2 * 0.85) * 1.15;
      }
      l.mat.color.setRGB(l.baseR * intensity, l.baseG * intensity, l.baseB * intensity);
    }
  }

  private updateTurbineWorldPositions(): void {
    for (let i = 0; i < this.turbines.length; i++) {
      this.turbines[i].group.getWorldPosition(this.turbines[i].worldPos);
    }
  }
}
