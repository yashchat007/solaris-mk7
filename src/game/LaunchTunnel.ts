import * as THREE from 'three';
import { TUNNEL_CENTER_Y } from './types';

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

    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x202630,
      metalness: 0.84,
      roughness: 0.30,
      side: THREE.BackSide,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x171c25,
      metalness: 0.88,
      roughness: 0.26,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x191f2a,
      metalness: 0.82,
      roughness: 0.34,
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

    // Glowing cyan side guide rails along the floor edges
    this.sideStripMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.28, 1.9, 2.3),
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

    // Sequential glowing cyan floor strips leading toward the sunset aperture
    const stripGeo = new THREE.BoxGeometry(3.6, 0.08, 0.65);
    const chevronGeo = new THREE.BoxGeometry(2.2, 0.08, 0.34);
    const stripCount = 11;
    for (let i = 0; i < stripCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.28, 1.85, 2.2),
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
      color: new THREE.Color(0.45, 2.1, 2.5),
      toneMapped: false,
    });
    const portalRingGeo = new THREE.TorusGeometry(innerR - 0.65, 0.16, 6, 8);
    portalRingGeo.rotateZ(Math.PI / 8);
    const portalRing = new THREE.Mesh(portalRingGeo, this.portalGlowMat);
    portalRing.position.z = -56.9;
    this.group.add(portalRing);

    // Subtle interior cool cyan point light so the suit silhouette gleams inside the tunnel
    const interiorLight = new THREE.PointLight(0x4ae8ff, 38, 34, 1.5);
    interiorLight.position.set(0, -1.8, 3);
    this.group.add(interiorLight);

    // Warm rim bounce light near the exit aperture from the sunset sky outside
    const exitRim = new THREE.PointLight(0xff9f56, 55, 42, 1.4);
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

    // Sequential floor strip chase animation (slow pulse when idle, surging forward on launch)
    const chaseSpeed = activeLaunch ? 14.0 : 3.2;
    const baseBoost = activeLaunch ? 1.0 + Math.min(launchProgress * 2.2, 1.4) : 0.9;
    const count = this.stripMats.length;

    for (let i = 0; i < count; i++) {
      const phase = (this.time * chaseSpeed - i * 0.55) % (Math.PI * 2);
      const pulse = Math.max(0, Math.sin(phase));
      const intensity = (0.45 + pulse * (activeLaunch ? 3.8 : 1.5)) * baseBoost;
      this.tempColor.setRGB(0.14 * intensity, 0.85 * intensity, 1.0 * intensity);
      this.stripMats[i].color.copy(this.tempColor);
    }

    const railInt = activeLaunch ? 2.4 + Math.sin(this.time * 28) * 0.5 : 1.35 + Math.sin(this.time * 2.8) * 0.25;
    this.sideStripMat.color.setRGB(0.16 * railInt, 0.9 * railInt, 1.05 * railInt);
    this.portalGlowMat.color.setRGB(0.24 * railInt, 0.95 * railInt, 1.15 * railInt);

    // Push tunnel backward once launch ignition reaches catapult stage
    if (speedScroll > 0 && this.group.visible) {
      this.group.position.z += speedScroll * dt;
      if (this.group.position.z > 200) {
        this.group.visible = false;
      }
    }
  }
}
