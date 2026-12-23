import * as THREE from 'three';
import { TUNNEL_CENTER_Y } from './types';

interface TunnelTextures {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function createTunnelPanelTextures(repeatX: number, repeatY: number): TunnelTextures {
  const size = 512;
  let seed = 0x7b3e19;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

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

  // Base dark brushed gunmetal
  aCtx.fillStyle = '#384152';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#9a9a9a';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Staggered metallic bulkhead plates
  const rows = [128, 128, 128, 128];
  let y = 0;
  for (let row = 0; row < rows.length; row++) {
    const h = rows[row];
    const cols = row % 2 === 0 ? 2 : 4;
    const w = size / cols;
    const offset = row % 2 === 0 ? 0 : w * 0.5;

    for (let c = -1; c <= cols; c++) {
      const x = c * w + offset;
      const shade = 48 + Math.floor(rand() * 22);
      aCtx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 20})`;
      aCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      const rough = 128 + Math.floor(rand() * 44);
      rCtx.fillStyle = `rgb(${rough}, ${rough}, ${rough})`;
      rCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      const bump = 124 + Math.floor(rand() * 14);
      bCtx.fillStyle = `rgb(${bump}, ${bump}, ${bump})`;
      bCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      // Recessed panel seams
      aCtx.strokeStyle = '#181d27';
      aCtx.lineWidth = 3;
      aCtx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);

      bCtx.strokeStyle = '#323232';
      bCtx.lineWidth = 3;
      bCtx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);

      rCtx.strokeStyle = '#ececec';
      rCtx.lineWidth = 3;
      rCtx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);

      // Corner rivets
      const inset = 11;
      const pts: [number, number][] = [
        [x + inset, y + inset],
        [x + w - inset, y + inset],
        [x + inset, y + h - inset],
        [x + w - inset, y + h - inset],
      ];
      for (let p = 0; p < pts.length; p++) {
        const [rx, ry] = pts[p];
        aCtx.fillStyle = 'rgba(20, 24, 34, 0.7)';
        aCtx.beginPath();
        aCtx.arc(rx + 0.6, ry + 0.6, 2.2, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.fillStyle = 'rgba(185, 198, 215, 0.45)';
        aCtx.beginPath();
        aCtx.arc(rx - 0.3, ry - 0.3, 1.5, 0, Math.PI * 2);
        aCtx.fill();

        bCtx.fillStyle = '#dcdcdc';
        bCtx.beginPath();
        bCtx.arc(rx, ry, 1.9, 0, Math.PI * 2);
        bCtx.fill();

        rCtx.fillStyle = '#686868';
        rCtx.beginPath();
        rCtx.arc(rx, ry, 1.9, 0, Math.PI * 2);
        rCtx.fill();
      }
    }
    y += h;
  }

  // Brushed directional metal grain
  for (let i = 0; i < 650; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gw = 16 + rand() * 58;
    const alpha = 0.035 + rand() * 0.05;
    aCtx.fillStyle = rand() > 0.5 ? `rgba(210,224,240,${alpha})` : `rgba(10,14,22,${alpha})`;
    aCtx.fillRect(gx, gy, gw, 1);

    bCtx.fillStyle = rand() > 0.5 ? 'rgba(155,155,155,0.22)' : 'rgba(102,102,102,0.22)';
    bCtx.fillRect(gx, gy, gw, 1);
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(albedoCanvas, true),
    roughnessMap: configure(roughCanvas, false),
    bumpMap: configure(bumpCanvas, false),
  };
}

export class LaunchTunnel {
  public readonly group = new THREE.Group();

  private readonly stripMats: THREE.MeshBasicMaterial[] = [];
  private readonly sideStripMat: THREE.MeshBasicMaterial;
  private readonly portalGlowMat: THREE.MeshBasicMaterial;
  private time = 0;
  private readonly tempColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.group.position.set(0, TUNNEL_CENTER_Y, 0);

    const tunnelLen = 84;
    const centerZ = -16; // extends z = +26 (rear bulkhead) to z = -58 (exit aperture)
    const innerR = 7.4;

    const wallTex = createTunnelPanelTextures(6, 10);
    const floorTex = createTunnelPanelTextures(3, 16);

    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x262c38,
      map: wallTex.map,
      roughnessMap: wallTex.roughnessMap,
      bumpMap: wallTex.bumpMap,
      bumpScale: 0.035,
      metalness: 0.84,
      roughness: 0.62,
      fog: false,
      side: THREE.BackSide,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x12161f,
      metalness: 0.88,
      roughness: 0.32,
      fog: false,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x202530,
      map: floorTex.map,
      roughnessMap: floorTex.roughnessMap,
      bumpMap: floorTex.bumpMap,
      bumpScale: 0.032,
      metalness: 0.82,
      roughness: 0.66,
      fog: false,
    });

    // Chamfered octagonal outer hull (viewed from inside)
    const hullGeo = new THREE.CylinderGeometry(innerR, innerR, tunnelLen, 8, 1, true);
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.rotateZ(Math.PI / 8);
    const hullMesh = new THREE.Mesh(hullGeo, gunmetalMat);
    hullMesh.position.z = centerZ;
    this.group.add(hullMesh);

    // Flat metallic deck floor inside the octagon
    const deckGeo = new THREE.BoxGeometry(10.8, 0.7, tunnelLen);
    const deck = new THREE.Mesh(deckGeo, floorMat);
    deck.position.set(0, -4.6, centerZ);
    this.group.add(deck);

    // Ceiling spine conduit
    const ceilingGeo = new THREE.BoxGeometry(3.2, 0.55, tunnelLen);
    const ceiling = new THREE.Mesh(ceilingGeo, frameMat);
    ceiling.position.set(0, 6.5, centerZ);
    this.group.add(ceiling);

    // Ribbed structural interior arches (InstancedMesh)
    const ribCount = 12;
    const ribGeo = new THREE.TorusGeometry(innerR - 0.38, 0.42, 6, 8);
    ribGeo.rotateZ(Math.PI / 8);
    const ribInst = new THREE.InstancedMesh(ribGeo, frameMat, ribCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < ribCount; i++) {
      const z = 22 - i * 7.1;
      dummy.position.set(0, 0, z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ribInst.setMatrixAt(i, dummy.matrix);
    }
    ribInst.instanceMatrix.needsUpdate = true;
    this.group.add(ribInst);

    // Steel-cyan side guide rails along the floor edges
    this.sideStripMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.20, 0.78, 0.92),
      toneMapped: false,
    });
    const railGeo = new THREE.BoxGeometry(0.18, 0.14, tunnelLen - 2);
    const leftRail = new THREE.Mesh(railGeo, this.sideStripMat);
    leftRail.position.set(-4.35, -4.2, centerZ);
    const rightRail = new THREE.Mesh(railGeo, this.sideStripMat);
    rightRail.position.set(4.35, -4.2, centerZ);
    this.group.add(leftRail, rightRail);

    // Upper angled cyan accent rails
    const upperRailGeo = new THREE.BoxGeometry(0.12, 0.12, tunnelLen - 4);
    const leftUpper = new THREE.Mesh(upperRailGeo, this.sideStripMat);
    leftUpper.position.set(-5.8, 2.2, centerZ);
    const rightUpper = new THREE.Mesh(upperRailGeo, this.sideStripMat);
    rightUpper.position.set(5.8, 2.2, centerZ);
    this.group.add(leftUpper, rightUpper);

    // Sequential floor strips leading toward the sunset aperture
    const stripGeo = new THREE.BoxGeometry(3.6, 0.08, 0.65);
    const chevronGeo = new THREE.BoxGeometry(2.2, 0.08, 0.34);
    const stripCount = 11;
    for (let i = 0; i < stripCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.16, 0.62, 0.74),
        toneMapped: false,
      });
      this.stripMats.push(mat);

      const z = 14 - i * 6.8;
      const bar = new THREE.Mesh(stripGeo, mat);
      bar.position.set(0, -4.22, z);
      this.group.add(bar);

      // Angled chevron wings
      const leftWing = new THREE.Mesh(chevronGeo, mat);
      leftWing.position.set(-1.3, -4.22, z - 0.75);
      leftWing.rotation.y = 0.55;
      const rightWing = new THREE.Mesh(chevronGeo, mat);
      rightWing.position.set(1.3, -4.22, z - 0.75);
      rightWing.rotation.y = -0.55;
      this.group.add(leftWing, rightWing);
    }

    // Armored exit portal frame framing the golden-hour skyline
    const portalGeo = new THREE.TorusGeometry(innerR + 0.1, 0.85, 6, 8);
    portalGeo.rotateZ(Math.PI / 8);
    const portalFrame = new THREE.Mesh(portalGeo, frameMat);
    portalFrame.position.z = -57.5;
    this.group.add(portalFrame);

    this.portalGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.20, 0.78, 0.92),
      toneMapped: false,
    });
    const portalRingGeo = new THREE.TorusGeometry(innerR - 0.65, 0.16, 6, 8);
    portalRingGeo.rotateZ(Math.PI / 8);
    const portalRing = new THREE.Mesh(portalRingGeo, this.portalGlowMat);
    portalRing.position.z = -56.9;
    this.group.add(portalRing);

    // Subtle interior cool cyan point light so the suit silhouette gleams inside the tunnel
    const interiorLight = new THREE.PointLight(0x4ae8ff, 16, 28, 1.6);
    interiorLight.position.set(0, -1.8, 3);
    this.group.add(interiorLight);

    // Warm rim bounce light near the exit aperture from the sunset sky outside
    const exitRim = new THREE.PointLight(0xff9f56, 22, 34, 1.5);
    exitRim.position.set(0, 1.5, -52);
    this.group.add(exitRim);

    scene.add(this.group);
  }

  public reset(): void {
    this.group.visible = true;
    this.group.position.set(0, TUNNEL_CENTER_Y, 0);
  }

  public update(dt: number, launchProgress: number, activeLaunch: boolean, speedScroll: number): void {
    this.time += dt;

    // Sequential floor strip chase animation
    const chaseSpeed = activeLaunch ? 14.0 : 3.2;
    const launchRamp = activeLaunch ? 0.8 + Math.min(launchProgress, 1.0) * 0.2 : 1.0;
    const count = this.stripMats.length;

    for (let i = 0; i < count; i++) {
      const phase = (this.time * chaseSpeed - i * 0.55) % (Math.PI * 2);
      const pulse = Math.max(0, Math.sin(phase));
      const intensity = activeLaunch
        ? (0.65 + pulse * 1.4) * launchRamp
        : 0.38 + pulse * 0.8;
      this.tempColor.setRGB(0.20 * intensity, 0.78 * intensity, 0.92 * intensity);
      this.stripMats[i].color.copy(this.tempColor);
    }

    const railInt = activeLaunch
      ? 1.05 + Math.sin(this.time * 24) * 0.14
      : 0.85 + Math.sin(this.time * 2.8) * 0.12;
    this.sideStripMat.color.setRGB(0.20 * railInt, 0.78 * railInt, 0.92 * railInt);
    this.portalGlowMat.color.setRGB(0.16 * railInt, 0.64 * railInt, 0.78 * railInt);

    // Push tunnel backward once launch ignition reaches catapult stage
    if (speedScroll > 0 && this.group.visible) {
      this.group.position.z += speedScroll * dt;
      if (this.group.position.z > 200) {
        this.group.visible = false;
      }
    }
  }
}
