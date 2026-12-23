import * as THREE from 'three';
import type { SuitTier } from './types';

const TRAIL_POINTS = 36;
const BEAM_LENGTH = 260;
const UNIBEAM_LENGTH = 280;

interface ContrailRibbon {
  mesh: THREE.Mesh;
  positions: Float32Array;
  colors: Float32Array;
  points: THREE.Vector3[];
  anchorLocal: THREE.Vector3;
}

interface ArmorSurfaceTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface WeaveTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

interface LoftRing {
  y: number;
  rx: number;
  rzFront: number;
  rzBack: number;
  zShift?: number;
  power?: number;
}

const PLUME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PLUME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    // vUv.y = 1.0 at nozzle exit, 0.0 at plume tip
    float axial = clamp(vUv.y, 0.0, 1.0);
    float fresnel = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float edgeSoft = pow(clamp(fresnel, 0.0, 1.0), 1.45);

    // Animated supersonic plasma turbulence scrolling down the exhaust
    float flow = uTime * (18.0 + uThrottle * 16.0);
    float turbA = noise(vec2(vUv.x * 10.0, axial * 7.5 + flow));
    float turbB = noise(vec2(vUv.x * 22.0 - uTime * 4.0, axial * 14.0 + flow * 1.45));
    float turb = turbA * 0.65 + turbB * 0.35;

    // Subtle mach-diamond shockwave nodes sharpening under high throttle
    float machWave = pow(max(0.0, sin(axial * 24.0 + uTime * 8.0)), 6.0);
    float machNodes = machWave * (0.22 + uThrottle * 0.55) * smoothstep(0.12, 0.85, axial) * smoothstep(1.0, 0.72, axial);

    // Core-to-tip & nozzle-exit fade
    float tipFade = smoothstep(0.0, 0.65, axial);
    float nozzleHot = smoothstep(0.55, 0.98, axial);
    float intensity = (tipFade * (0.68 + turb * 0.45) + machNodes) * edgeSoft;

    // Color ramp: hot blue-white core -> cyan mid-plume -> subtle warm amber shear edge
    vec3 outerCol = vec3(0.28, 0.82, 1.85);
    vec3 midCol = vec3(0.65, 1.65, 2.55);
    vec3 coreCol = vec3(2.2, 2.75, 3.25);
    vec3 warmFringe = vec3(1.15, 0.62, 0.25);

    vec3 col = mix(outerCol, midCol, smoothstep(0.2, 0.72, edgeSoft));
    col = mix(col, coreCol, clamp(nozzleHot * edgeSoft + machNodes * 0.85, 0.0, 1.0));
    col += warmFringe * (1.0 - edgeSoft) * tipFade * 0.18;

    float throttleScale = 0.48 + uThrottle * 0.85;
    float alpha = clamp(intensity * (0.72 + uThrottle * 0.28), 0.0, 1.0);
    gl_FragColor = vec4(col * throttleScale * intensity, alpha);
  }
`;

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Generates a tileable 512x512 surface set:
 * - Subtle crevice AO map (white base with darkened panel seams)
 * - True tangent-space normalMap computed via Sobel gradient from a procedural heightfield
 * - Edge-wear & micro-scuff roughnessMap
 */
function createArmorSurfaceTextures(): ArmorSurfaceTextures {
  const size = 512;
  const rand = createSeededRandom(0x70a1c5);

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hCtx = heightCanvas.getContext('2d')!;

  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = size;
  aoCanvas.height = size;
  const aCtx = aoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Neutral elevation, clean bright AO base, smooth metallic roughness base
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  aCtx.fillStyle = '#f6f6f6';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, size, size);

  // Fine directional brushed grain
  for (let i = 0; i < 1600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 14 + rand() * 76;
    const dv = rand() > 0.5 ? 142 : 114;
    hCtx.fillStyle = `rgba(${dv},${dv},${dv},0.14)`;
    hCtx.fillRect(x, y, len, 1);

    const rv = 186 + Math.floor(rand() * 38);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.16)`;
    rCtx.fillRect(x, y, len, 1);
  }

  const drawPanelSeam = (x1: number, y1: number, x2: number, y2: number, w = 2.6): void => {
    // Raised chamfer lip next to seam + brighter worn edge roughness
    hCtx.strokeStyle = '#a8a8a8';
    hCtx.lineWidth = w + 3.5;
    hCtx.beginPath();
    hCtx.moveTo(x1, y1);
    hCtx.lineTo(x2, y2);
    hCtx.stroke();

    rCtx.strokeStyle = '#929292';
    rCtx.lineWidth = w + 5;
    rCtx.beginPath();
    rCtx.moveTo(x1, y1);
    rCtx.lineTo(x2, y2);
    rCtx.stroke();

    // Recessed seam channel
    hCtx.strokeStyle = '#242424';
    hCtx.lineWidth = w;
    hCtx.beginPath();
    hCtx.moveTo(x1, y1);
    hCtx.lineTo(x2, y2);
    hCtx.stroke();

    // Dark crevice AO shading
    aCtx.strokeStyle = 'rgba(42, 34, 38, 0.72)';
    aCtx.lineWidth = w + 2.5;
    aCtx.beginPath();
    aCtx.moveTo(x1, y1);
    aCtx.lineTo(x2, y2);
    aCtx.stroke();

    rCtx.strokeStyle = '#f4f4f4';
    rCtx.lineWidth = w;
    rCtx.beginPath();
    rCtx.moveTo(x1, y1);
    rCtx.lineTo(x2, y2);
    rCtx.stroke();
  };

  const drawFastener = (cx: number, cy: number, r = 2.6): void => {
    hCtx.fillStyle = '#b4b4b4';
    hCtx.beginPath();
    hCtx.arc(cx, cy, r + 1.2, 0, Math.PI * 2);
    hCtx.fill();

    hCtx.fillStyle = '#303030';
    hCtx.beginPath();
    hCtx.arc(cx, cy, r, 0, Math.PI * 2);
    hCtx.fill();

    aCtx.fillStyle = 'rgba(48, 42, 46, 0.58)';
    aCtx.beginPath();
    aCtx.arc(cx, cy, r + 0.8, 0, Math.PI * 2);
    aCtx.fill();
  };

  // Aerospace diagonal & asymmetric contour seams (avoids repetitive orthogonal grid look)
  drawPanelSeam(0, 144, 180, 144, 2.6);
  drawPanelSeam(180, 144, 236, 200, 2.6);
  drawPanelSeam(236, 200, size, 200, 2.6);

  drawPanelSeam(0, 368, 280, 368, 2.4);
  drawPanelSeam(280, 368, 336, 312, 2.4);
  drawPanelSeam(336, 312, size, 312, 2.4);

  drawPanelSeam(120, 0, 120, 144, 2.2);
  drawPanelSeam(388, 200, 388, 312, 2.2);
  drawPanelSeam(256, 368, 256, size, 2.2);

  // Subtle service ports & fasteners
  const ports = [
    [60, 224, 68, 42],
    [320, 62, 74, 48],
    [360, 396, 62, 46],
  ];
  for (let i = 0; i < ports.length; i++) {
    const [px, py, pw, ph] = ports[i];
    drawPanelSeam(px, py, px + pw, py, 1.8);
    drawPanelSeam(px + pw, py, px + pw, py + ph, 1.8);
    drawPanelSeam(px + pw, py + ph, px, py + ph, 1.8);
    drawPanelSeam(px, py + ph, px, py, 1.8);
    drawFastener(px + 7, py + 7, 2.0);
    drawFastener(px + pw - 7, py + 7, 2.0);
    drawFastener(px + 7, py + ph - 7, 2.0);
    drawFastener(px + pw - 7, py + ph - 7, 2.0);
  }

  // Micro-scuffs & edge wear streaks in roughnessMap
  for (let i = 0; i < 220; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const ang = (rand() - 0.5) * 0.9;
    const len = 8 + rand() * 34;
    rCtx.strokeStyle = rand() > 0.5 ? 'rgba(130,130,130,0.34)' : 'rgba(245,245,245,0.28)';
    rCtx.lineWidth = 1 + rand() * 1.4;
    rCtx.beginPath();
    rCtx.moveTo(sx, sy);
    rCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    rCtx.stroke();
  }

  // Convert heightfield to tangent-space normalMap via Sobel operator
  const hData = hCtx.getImageData(0, 0, size, size).data;
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);
  const nData = nImg.data;

  const sampleH = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return hData[(wy * size + wx) * 4] / 255;
  };

  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * size + x) * 4;
      nData[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.0, 1.0);
    tex.anisotropy = 4;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: makeTex(aoCanvas, true),
    normalMap: makeTex(normalCanvas, false),
    roughnessMap: makeTex(roughCanvas, false),
  };
}

/**
 * Procedural carbon-fiber / titanium micro-hex weave for the mechanical under-suit.
 */
function createCarbonWeaveTextures(): WeaveTextures {
  const size = 256;
  const aCanvas = document.createElement('canvas');
  aCanvas.width = size;
  aCanvas.height = size;
  const aCtx = aCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;

  aCtx.fillStyle = '#14171f';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#505050';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, size, size);

  // Micro-hex titanium mesh cells
  const r = 8;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  for (let row = -1; row < size / dy + 2; row++) {
    for (let col = -1; col < size / dx + 2; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);

      const drawHex = (ctx: CanvasRenderingContext2D, rad: number, fill: string, stroke?: string): void => {
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          const hx = cx + Math.cos(ang) * rad;
          const hy = cy + Math.sin(ang) * rad;
          if (k === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      };

      drawHex(aCtx, r - 1.2, '#242936', '#0e1016');
      drawHex(bCtx, r - 1.3, '#cfcfcf', '#2a2a2a');
      drawHex(rCtx, r - 1.3, '#888888', '#efefef');
    }
  }

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3.5, 3.5);
    tex.anisotropy = 4;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: makeTex(aCanvas, true),
    bumpMap: makeTex(bCanvas, false),
    roughnessMap: makeTex(rCanvas, false),
  };
}

/**
 * Builds a true 3D double-curved anatomical lofted armor shell with asymmetric front/back profiles.
 */
function createLoftedShell(rings: LoftRing[], radialSegs = 28): THREE.BufferGeometry {
  const ringCount = rings.length;
  const cols = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < ringCount; i++) {
    const ring = rings[i];
    const v = i / Math.max(1, ringCount - 1);
    const zShift = ring.zShift ?? 0;
    const p = ring.power ?? 2.2;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Super-ellipse shaping gives sculpted muscular armor curvature instead of raw cylinders
      const sx = Math.sign(cosT) * Math.pow(Math.abs(cosT), 2 / p);
      const sz = Math.sign(sinT) * Math.pow(Math.abs(sinT), 2 / p);

      const rz = sz < 0 ? ring.rzFront : ring.rzBack;
      positions.push(sx * ring.rx, ring.y, sz * rz + zShift);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a closed solid double-curved convex armor plate (front surface + offset inner shell + stitched rim).
 */
function createCurvedArmorPlate(
  width: number,
  height: number,
  thickness: number,
  curveX: number,
  curveY: number,
  segsX = 12,
  segsY = 10,
  taperTop = 1.0,
  taperBottom = 1.0
): THREE.BufferGeometry {
  const cols = segsX + 1;
  const rows = segsY + 1;
  const gridVerts = cols * rows;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const evalPoint = (u: number, v: number, zOff: number): [number, number, number] => {
    const nx = (u - 0.5) * 2; // -1..1
    const ny = (v - 0.5) * 2; // -1..1
    const taper = THREE.MathUtils.lerp(taperBottom, taperTop, v);
    const x = nx * (width * 0.5) * taper;
    const y = ny * (height * 0.5);
    const zCurve = -(nx * nx * curveX + ny * ny * curveY);
    return [x, y, zCurve + zOff];
  };

  // Outer convex shell
  for (let r = 0; r < rows; r++) {
    const v = r / segsY;
    for (let c = 0; c < cols; c++) {
      const u = c / segsX;
      const [x, y, z] = evalPoint(u, v, thickness * 0.5);
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  // Inner backing shell
  for (let r = 0; r < rows; r++) {
    const v = r / segsY;
    for (let c = 0; c < cols; c++) {
      const u = c / segsX;
      const [x, y, z] = evalPoint(u, v, -thickness * 0.5);
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  // Outer faces
  for (let r = 0; r < segsY; r++) {
    for (let c = 0; c < segsX; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }

  // Inner faces (reversed winding)
  for (let r = 0; r < segsY; r++) {
    for (let c = 0; c < segsX; c++) {
      const a = gridVerts + r * cols + c;
      const b = a + 1;
      const d = gridVerts + (r + 1) * cols + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  // Stitch perimeter edges
  for (let c = 0; c < segsX; c++) {
    // Bottom edge (r = 0)
    const a = c;
    const b = c + 1;
    const ia = gridVerts + a;
    const ib = gridVerts + b;
    indices.push(a, ia, b, b, ia, ib);

    // Top edge (r = segsY)
    const ta = segsY * cols + c;
    const tb = ta + 1;
    const ita = gridVerts + ta;
    const itb = gridVerts + tb;
    indices.push(ta, tb, ita, tb, itb, ita);
  }

  for (let r = 0; r < segsY; r++) {
    // Left edge (c = 0)
    const a = r * cols;
    const b = (r + 1) * cols;
    const ia = gridVerts + a;
    const ib = gridVerts + b;
    indices.push(a, b, ia, b, ib, ia);

    // Right edge (c = segsX)
    const ra = r * cols + segsX;
    const rb = (r + 1) * cols + segsX;
    const ira = gridVerts + ra;
    const irb = gridVerts + rb;
    indices.push(ra, ira, rb, rb, ira, irb);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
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

  // Articulated overlapping dorsal flight flaps (upper primary + lower secondary per side)
  private readonly upperFlapL = new THREE.Group();
  private readonly upperFlapR = new THREE.Group();
  private readonly lowerFlapL = new THREE.Group();
  private readonly lowerFlapR = new THREE.Group();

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

  // Tier evolution attachments & shockwave (pre-allocated)
  private readonly primaryMat: THREE.MeshPhysicalMaterial;
  private readonly secondaryMat: THREE.MeshPhysicalMaterial;
  private readonly trimMat: THREE.MeshStandardMaterial;
  private readonly mk9Group = new THREE.Group();
  private readonly mk12Group = new THREE.Group();
  private readonly evolutionShell: THREE.Mesh;
  private readonly evolutionRing: THREE.Mesh;
  private readonly evolutionShellMat: THREE.MeshBasicMaterial;
  private readonly evolutionRingMat: THREE.MeshBasicMaterial;
  private evolutionTimer = 0;
  private demoBloomSafe = false;

  // Tier 2 EMP Orbital Nova & Tier 3 Unibeam Overdrive visuals (pre-allocated)
  private readonly empDome: THREE.Mesh;
  private readonly empWire: THREE.Mesh;
  private readonly empDomeMat: THREE.MeshBasicMaterial;
  private readonly empWireMat: THREE.MeshBasicMaterial;
  private readonly unibeamGroup = new THREE.Group();
  private readonly unibeamCoreMat: THREE.MeshBasicMaterial;
  private readonly unibeamOuterMat: THREE.MeshBasicMaterial;
  private readonly unibeamFlareMat: THREE.MeshBasicMaterial;
  private readonly unibeamRings: THREE.Mesh[] = [];

  private readonly leftPalmTip = new THREE.Object3D();
  private readonly rightPalmTip = new THREE.Object3D();

  // Custom GLSL thruster plumes & local bounce lights
  private readonly bootFlames: THREE.Mesh[] = [];
  private readonly palmFlames: THREE.Mesh[] = [];
  private readonly plumeMats: THREE.ShaderMaterial[] = [];
  private readonly reactorRingMat: THREE.MeshStandardMaterial;
  private readonly reactorCoreMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly rearVentGlowMat: THREE.MeshStandardMaterial;
  private readonly bootBounceLight: THREE.PointLight;
  private readonly palmBounceLight: THREE.PointLight;

  private readonly contrails: ContrailRibbon[] = [];
  private readonly worldAnchor = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly sideVec = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();
  private readonly beamEndScratch = new THREE.Vector3();
  private readonly unibeamOriginScratch = new THREE.Vector3();
  private readonly unibeamDirScratch = new THREE.Vector3();
  private readonly unibeamLocalDirScratch = new THREE.Vector3();
  private readonly unibeamParentQuatScratch = new THREE.Quaternion();
  private readonly unibeamNegZ = new THREE.Vector3(0, 0, -1);

  private time = 0;
  private afterburnerBlend = 0;
  private crouchBlend = 0;
  private leftRecoil = 0;
  private rightRecoil = 0;
  private leftPodRecoil = 0;
  private rightPodRecoil = 0;
  private trailIntensity = 0;

  // Critically damped spring state for physical suit rotational inertia
  private springRotX = -0.60;
  private springRotY = 0;
  private springRotZ = 0;
  private velRotX = 0;
  private velRotY = 0;
  private velRotZ = 0;
  private smoothAimX = 0;
  private smoothAimY = 0;
  private smoothVy = 0;
  private smoothVx = 0;

  constructor(scene: THREE.Scene) {
    const armorTex = createArmorSurfaceTextures();
    const weaveTex = createCarbonWeaveTextures();

    this.primaryMat = new THREE.MeshPhysicalMaterial({
      color: 0x8a1016,
      map: armorTex.map,
      normalMap: armorTex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: armorTex.roughnessMap,
      metalness: 0.88,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
    });

    this.secondaryMat = new THREE.MeshPhysicalMaterial({
      color: 0xcfa358,
      map: armorTex.map,
      normalMap: armorTex.normalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: armorTex.roughnessMap,
      metalness: 0.90,
      roughness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });

    this.trimMat = new THREE.MeshStandardMaterial({
      color: 0x3b4250,
      map: armorTex.map,
      normalMap: armorTex.normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: armorTex.roughnessMap,
      metalness: 0.86,
      roughness: 0.30,
    });

    const weaveMat = new THREE.MeshStandardMaterial({
      color: 0x262c38,
      map: weaveTex.map,
      bumpMap: weaveTex.bumpMap,
      bumpScale: 0.028,
      roughnessMap: weaveTex.roughnessMap,
      metalness: 0.72,
      roughness: 0.44,
    });

    const copperActuatorMat = new THREE.MeshStandardMaterial({
      color: 0xb87a48,
      metalness: 0.92,
      roughness: 0.24,
    });

    const socketMat = new THREE.MeshStandardMaterial({
      color: 0x0b0d12,
      metalness: 0.5,
      roughness: 0.72,
    });

    const glassLensMat = new THREE.MeshPhysicalMaterial({
      color: 0xdcf6ff,
      transparent: true,
      opacity: 0.26,
      metalness: 0.08,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    });

    this.reactorRingMat = new THREE.MeshStandardMaterial({
      color: 0xc2f5ff,
      emissive: 0x34dfff,
      emissiveIntensity: 1.45,
      metalness: 0.2,
      roughness: 0.12,
    });
    this.reactorCoreMat = new THREE.MeshStandardMaterial({
      color: 0xe6fbff,
      emissive: 0x62eeff,
      emissiveIntensity: 1.95,
      metalness: 0.1,
      roughness: 0.1,
    });
    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xe6fdff,
      emissive: 0x55f0ff,
      emissiveIntensity: 2.1,
      metalness: 0.1,
      roughness: 0.14,
    });
    this.rearVentGlowMat = new THREE.MeshStandardMaterial({
      color: 0xc8f4ff,
      emissive: 0x3ad8ff,
      emissiveIntensity: 1.35,
      metalness: 0.2,
      roughness: 0.2,
    });

    // Twin Sweep Ultimate beams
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

    // Evolution shockwave shell & ring
    this.evolutionShellMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.8, 3.6, 4.8),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.evolutionShell = new THREE.Mesh(new THREE.SphereGeometry(1.6, 20, 14), this.evolutionShellMat);
    this.evolutionShell.position.set(0, 0.25, 0);
    this.evolutionShell.visible = false;
    this.evolutionShell.frustumCulled = false;

    this.evolutionRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.8, 3.2, 1.8),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.evolutionRing = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.12, 8, 28), this.evolutionRingMat);
    this.evolutionRing.position.set(0, 0.25, 0);
    this.evolutionRing.visible = false;
    this.evolutionRing.frustumCulled = false;

    // Tier 2 EMP Orbital Nova dome + wireframe overlay
    this.empDomeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 2.6, 4.6),
      wireframe: false,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.empDome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), this.empDomeMat);
    this.empDome.position.set(0, 0.2, 0);
    this.empDome.visible = false;
    this.empDome.frustumCulled = false;

    this.empWireMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.5, 3.8, 5.2),
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.empWire = new THREE.Mesh(new THREE.SphereGeometry(1.01, 18, 12), this.empWireMat);
    this.empWire.position.set(0, 0.2, 0);
    this.empWire.visible = false;
    this.empWire.frustumCulled = false;

    // Tier 3 Unibeam Overdrive multi-layer cannon beam
    this.unibeamCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.0, 1.95, 1.65),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.unibeamOuterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.65, 0.85, 0.25),
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.unibeamFlareMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.85, 1.45, 0.72),
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.leftArmPivot.rotation.order = 'YXZ';
    this.rightArmPivot.rotation.order = 'YXZ';
    this.leftForearmPivot.rotation.order = 'YXZ';
    this.rightForearmPivot.rotation.order = 'YXZ';

    this.bodyPivot.scale.setScalar(1.06);
    this.root.add(this.bodyPivot, this.empDome, this.empWire);
    this.bodyPivot.add(this.evolutionShell, this.evolutionRing);

    this.buildTorso(this.primaryMat, this.secondaryMat, this.trimMat, weaveMat, copperActuatorMat, socketMat, glassLensMat);
    this.buildUnibeam();
    this.buildHead(this.primaryMat, this.secondaryMat, this.trimMat, weaveMat, socketMat);
    this.buildArm(-1, this.leftArmPivot, this.leftForearmPivot, this.leftPalmTip, this.leftBeamGroup, this.primaryMat, this.secondaryMat, this.trimMat, weaveMat, copperActuatorMat, socketMat);
    this.buildArm(1, this.rightArmPivot, this.rightForearmPivot, this.rightPalmTip, this.rightBeamGroup, this.primaryMat, this.secondaryMat, this.trimMat, weaveMat, copperActuatorMat, socketMat);
    this.bodyPivot.add(this.leftArmPivot, this.rightArmPivot);

    this.buildLeg(-1, this.leftLegPivot, this.primaryMat, this.secondaryMat, this.trimMat, weaveMat, copperActuatorMat, socketMat);
    this.buildLeg(1, this.rightLegPivot, this.primaryMat, this.secondaryMat, this.trimMat, weaveMat, copperActuatorMat, socketMat);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    // Local low-range bounce lights so inner calves, forearms, and dorsal flaps catch thruster glow
    this.bootBounceLight = new THREE.PointLight(0x5ae2ff, 6.5, 9.5, 1.8);
    this.bootBounceLight.position.set(0, -2.05, 0.45);
    this.bodyPivot.add(this.bootBounceLight);

    this.palmBounceLight = new THREE.PointLight(0x70d8ff, 3.2, 6.5, 2.0);
    this.palmBounceLight.position.set(0, 0.15, 0.35);
    this.bodyPivot.add(this.palmBounceLight);

    this.contrails.push(this.createContrail(new THREE.Vector3(-1.12, 0.84, 0.54), scene));
    this.contrails.push(this.createContrail(new THREE.Vector3(1.12, 0.84, 0.54), scene));

    scene.add(this.root);
  }

  private buildArcReactor(
    radius: number,
    socketMat: THREE.Material,
    copperMat: THREE.Material,
    gunmetalMat: THREE.Material,
    glassMat: THREE.Material
  ): THREE.Group {
    const g = new THREE.Group();

    // Recessed dark chamber
    const chamber = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.12, radius * 1.05, 0.09, 20), socketMat);
    chamber.rotation.x = Math.PI / 2;
    g.add(chamber);

    // Outer gunmetal bevel bezel
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.08, radius * 0.14, 10, 24), gunmetalMat);
    bezel.position.z = 0.035;
    g.add(bezel);

    // Thin glowing outer emitter ring
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.78, radius * 0.085, 8, 24), this.reactorRingMat);
    glowRing.position.z = 0.022;
    g.add(glowRing);

    // 10 radial copper emitter coil bridges
    const coilGeo = new THREE.BoxGeometry(radius * 0.11, radius * 0.36, 0.035);
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const coil = new THREE.Mesh(coilGeo, copperMat);
      coil.position.set(Math.cos(ang) * radius * 0.74, Math.sin(ang) * radius * 0.74, 0.03);
      coil.rotation.z = ang + Math.PI / 2;
      g.add(coil);
    }

    // Brighter inner plasma core disc
    const core = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.34, radius * 0.34, 0.03, 16), this.reactorCoreMat);
    core.rotation.x = Math.PI / 2;
    core.position.z = 0.015;
    g.add(core);

    // Glossy glass cover lens
    const lens = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.02, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.38), glassMat);
    lens.rotation.x = Math.PI / 2;
    lens.scale.set(1, 1, 0.32);
    lens.position.z = 0.04;
    g.add(lens);

    return g;
  }

  private buildTorso(
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    gunmetalTrimMat: THREE.Material,
    weaveMat: THREE.Material,
    copperMat: THREE.Material,
    socketMat: THREE.Material,
    glassMat: THREE.Material
  ): void {
    const torsoGroup = new THREE.Group();
    this.bodyPivot.add(torsoGroup);

    // Broad V-taper carbon-weave core torso tapering down to an athletic waist
    const coreGeo = createLoftedShell([
      { y: -0.44, rx: 0.38, rzFront: 0.25, rzBack: 0.25, power: 2.2 },
      { y: -0.14, rx: 0.36, rzFront: 0.24, rzBack: 0.24, power: 2.3 },
      { y: 0.22, rx: 0.44, rzFront: 0.28, rzBack: 0.27, power: 2.4 },
      { y: 0.72, rx: 0.64, rzFront: 0.35, rzBack: 0.35, power: 2.5 },
      { y: 1.06, rx: 0.54, rzFront: 0.29, rzBack: 0.30, power: 2.3 },
    ]);
    const coreMesh = new THREE.Mesh(coreGeo, weaveMat);
    coreMesh.castShadow = true;
    torsoGroup.add(coreMesh);

    // Broad sculpted pectoral carapace (front)
    const chestPlateGeo = createCurvedArmorPlate(1.34, 0.70, 0.15, 0.26, 0.11, 14, 10, 1.10, 0.78);
    const chestPlate = new THREE.Mesh(chestPlateGeo, crimsonMat);
    chestPlate.position.set(0, 0.72, -0.31);
    chestPlate.rotation.y = Math.PI;
    chestPlate.castShadow = true;
    chestPlate.receiveShadow = true;
    torsoGroup.add(chestPlate);

    // Sculpted collarbone & sternum trim
    const clavicleGeo = createCurvedArmorPlate(1.12, 0.17, 0.10, 0.20, 0.04, 12, 6, 1.06, 0.90);
    const clavicle = new THREE.Mesh(clavicleGeo, goldMat);
    clavicle.position.set(0, 1.03, -0.27);
    clavicle.rotation.y = Math.PI;
    torsoGroup.add(clavicle);

    // Sculpted gorget collar rim
    const gorgetGeo = new THREE.TorusGeometry(0.30, 0.068, 10, 22);
    gorgetGeo.rotateX(Math.PI / 2);
    const gorget = new THREE.Mesh(gorgetGeo, gunmetalTrimMat);
    gorget.position.set(0, 1.11, -0.02);
    torsoGroup.add(gorget);

    // Recessed layered front arc reactor
    const frontReactor = this.buildArcReactor(0.20, socketMat, copperMat, gunmetalTrimMat, glassMat);
    frontReactor.position.set(0, 0.72, -0.39);
    frontReactor.rotation.y = Math.PI;
    torsoGroup.add(frontReactor);

    // Segmented curved abdominal plates tapering cleanly into the athletic waist
    for (let i = 0; i < 3; i++) {
      const abW = 0.60 - i * 0.08;
      const abGeo = createCurvedArmorPlate(abW, 0.13, 0.08, 0.14, 0.02, 10, 4, 1.05, 0.90);
      const ab = new THREE.Mesh(abGeo, i === 1 ? goldMat : crimsonMat);
      ab.position.set(0, 0.28 - i * 0.155, -0.25 + i * 0.01);
      ab.rotation.y = Math.PI;
      torsoGroup.add(ab);
    }

    // Lateral oblique hydraulic pistons + rib vents
    const pistonGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.44, 8);
    const sleeveGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.22, 8);
    for (const side of [-1, 1]) {
      const ribGuard = new THREE.Mesh(createCurvedArmorPlate(0.26, 0.46, 0.07, 0.08, 0.05, 8, 6, 1.12, 0.80), gunmetalTrimMat);
      ribGuard.position.set(side * 0.45, 0.26, 0.02);
      ribGuard.rotation.y = side * (Math.PI * 0.5);
      torsoGroup.add(ribGuard);

      const piston = new THREE.Mesh(pistonGeo, copperMat);
      piston.position.set(side * 0.38, 0.14, 0.14);
      piston.rotation.z = side * -0.16;
      const sleeve = new THREE.Mesh(sleeveGeo, gunmetalTrimMat);
      sleeve.position.set(side * 0.39, 0.24, 0.14);
      sleeve.rotation.z = side * -0.16;
      torsoGroup.add(piston, sleeve);
    }

    // Distinct waist-to-hip separation band & sculpted pelvis carapace
    const waistCollar = new THREE.Mesh(
      createCurvedArmorPlate(0.76, 0.11, 0.07, 0.16, 0.02, 10, 4, 0.96, 1.04),
      gunmetalTrimMat
    );
    waistCollar.position.set(0, -0.18, 0.24);
    torsoGroup.add(waistCollar);

    const pelvisGeo = createLoftedShell([
      { y: -0.54, rx: 0.25, rzFront: 0.23, rzBack: 0.25, power: 2.2 },
      { y: -0.36, rx: 0.48, rzFront: 0.30, rzBack: 0.31, power: 2.4 },
      { y: -0.22, rx: 0.44, rzFront: 0.27, rzBack: 0.28, power: 2.3 },
    ]);
    const pelvis = new THREE.Mesh(pelvisGeo, crimsonMat);
    pelvis.castShadow = true;
    torsoGroup.add(pelvis);

    const beltPlate = new THREE.Mesh(createCurvedArmorPlate(0.86, 0.12, 0.08, 0.2, 0.02, 12, 4, 1.0, 0.96), goldMat);
    beltPlate.position.set(0, -0.24, -0.27);
    beltPlate.rotation.y = Math.PI;
    torsoGroup.add(beltPlate);

    const rearHipPlate = new THREE.Mesh(createCurvedArmorPlate(0.84, 0.16, 0.08, 0.18, 0.03, 12, 4, 0.94, 1.06), goldMat);
    rearHipPlate.position.set(0, -0.30, 0.29);
    torsoGroup.add(rearHipPlate);

    // Broad double-curved dorsal upper-back lat carapace for heroic rear chase-camera V-taper
    const backCarapace = new THREE.Mesh(createCurvedArmorPlate(1.34, 0.72, 0.19, 0.25, 0.12, 14, 10, 1.12, 0.72), crimsonMat);
    backCarapace.position.set(0, 0.72, 0.36);
    backCarapace.castShadow = true;
    backCarapace.receiveShadow = true;
    torsoGroup.add(backCarapace);

    // Recessed layered dorsal spine arc reactor
    const backReactor = this.buildArcReactor(0.165, socketMat, copperMat, gunmetalTrimMat, glassMat);
    backReactor.position.set(0, 0.76, 0.47);
    torsoGroup.add(backReactor);

    // 7 sharp overlapping dorsal spinal armor segments down the chase-camera back
    for (let i = 0; i < 7; i++) {
      const w = 0.30 - i * 0.017;
      const segGeo = createCurvedArmorPlate(w, 0.115, 0.08, 0.07, 0.03, 8, 4, 1.18, 0.76);
      const seg = new THREE.Mesh(segGeo, i % 2 === 0 ? gunmetalTrimMat : crimsonMat);
      seg.position.set(0, 0.50 - i * 0.118, 0.37 - i * 0.014);
      seg.rotation.x = 0.18;
      seg.castShadow = true;
      torsoGroup.add(seg);
    }

    // Rear shoulder-blade hydraulics & recessed dual rear micro-thruster vents
    const rearPistonGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.46, 8);
    const ventCowlingGeo = new THREE.CylinderGeometry(0.09, 0.115, 0.20, 12);
    const ventInnerGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.05, 10);

    for (const side of [-1, 1]) {
      const scapPiston = new THREE.Mesh(rearPistonGeo, copperMat);
      scapPiston.position.set(side * 0.42, 0.88, 0.39);
      scapPiston.rotation.z = side * 0.64;
      scapPiston.rotation.x = 0.22;
      torsoGroup.add(scapPiston);

      const cowling = new THREE.Mesh(ventCowlingGeo, gunmetalTrimMat);
      cowling.position.set(side * 0.34, 0.38, 0.39);
      cowling.rotation.x = Math.PI * 0.38;
      cowling.rotation.z = side * -0.18;
      torsoGroup.add(cowling);

      const ventGlow = new THREE.Mesh(ventInnerGeo, this.rearVentGlowMat);
      ventGlow.position.set(side * 0.34, 0.36, 0.43);
      ventGlow.rotation.x = Math.PI * 0.38;
      ventGlow.rotation.z = side * -0.18;
      torsoGroup.add(ventGlow);
    }

    // Articulated overlapping dorsal flight flaps (upper primary + lower secondary per side)
    const upperFlapGeo = createCurvedArmorPlate(0.62, 0.30, 0.06, 0.08, 0.04, 10, 6, 0.88, 1.08);
    const lowerFlapGeo = createCurvedArmorPlate(0.50, 0.23, 0.055, 0.07, 0.03, 10, 6, 0.92, 1.06);
    const flapTrimGeo = new THREE.BoxGeometry(0.42, 0.042, 0.042);

    const setupFlap = (
      pivot: THREE.Group,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      side: number,
      x: number,
      y: number,
      z: number,
      offsetX: number
    ): void => {
      pivot.position.set(x, y, z);
      const plate = new THREE.Mesh(geo, mat);
      plate.position.set(side * offsetX, 0, 0.04);
      plate.rotation.y = side * 0.18;
      plate.castShadow = true;
      const trim = new THREE.Mesh(flapTrimGeo, gunmetalTrimMat);
      trim.position.set(side * offsetX, -0.095, 0.06);
      pivot.add(plate, trim);
      torsoGroup.add(pivot);
    };

    setupFlap(this.upperFlapL, upperFlapGeo, crimsonMat, -1, -0.40, 0.88, 0.44, 0.31);
    setupFlap(this.upperFlapR, upperFlapGeo, crimsonMat, 1, 0.40, 0.88, 0.44, 0.31);
    setupFlap(this.lowerFlapL, lowerFlapGeo, goldMat, -1, -0.32, 0.58, 0.43, 0.25);
    setupFlap(this.lowerFlapR, lowerFlapGeo, goldMat, 1, 0.32, 0.58, 0.43, 0.25);

    // Shoulder micro-missile pods
    this.buildShoulderPod(-1, this.leftPod, this.leftPodTip, crimsonMat, goldMat, gunmetalTrimMat, socketMat);
    this.buildShoulderPod(1, this.rightPod, this.rightPodTip, crimsonMat, goldMat, gunmetalTrimMat, socketMat);
    torsoGroup.add(this.leftPod, this.rightPod);

    // Pre-allocated Tier 2 (MK-IX) & Tier 3 (MK-XII) armor evolution attachments
    this.buildTierAttachments(torsoGroup, crimsonMat, goldMat, gunmetalTrimMat);
  }

  private buildTierAttachments(
    torsoGroup: THREE.Group,
    primaryMat: THREE.Material,
    secondaryMat: THREE.Material,
    trimMat: THREE.Material
  ): void {
    // MK-IX (Tier 2): Larger armored shoulder pod housings + swept angled metallic winglet fins on upper dorsal back
    const mk9PodGeo = createCurvedArmorPlate(0.42, 0.24, 0.48, 0.05, 0.03, 8, 6, 0.86, 1.08);
    const mk9WingGeo = createCurvedArmorPlate(0.72, 0.24, 0.055, 0.06, 0.03, 10, 4, 0.62, 1.12);
    const mk9EdgeGeo = new THREE.BoxGeometry(0.62, 0.04, 0.065);

    for (const side of [-1, 1]) {
      const podArmor = new THREE.Mesh(mk9PodGeo, primaryMat);
      podArmor.position.set(side * 0.68, 1.16, 0.16);
      podArmor.rotation.z = side * -0.14;
      podArmor.castShadow = true;
      this.mk9Group.add(podArmor);

      const podTrim = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.055, 0.44), secondaryMat);
      podTrim.position.set(side * 0.69, 1.28, 0.15);
      podTrim.rotation.z = side * -0.14;
      this.mk9Group.add(podTrim);

      const winglet = new THREE.Mesh(mk9WingGeo, secondaryMat);
      winglet.position.set(side * 0.78, 1.02, 0.46);
      winglet.rotation.set(0.24, side * -0.32, side * 0.46);
      winglet.castShadow = true;
      this.mk9Group.add(winglet);

      const wingEdge = new THREE.Mesh(mk9EdgeGeo, trimMat);
      wingEdge.position.set(side * 0.76, 0.96, 0.49);
      wingEdge.rotation.set(0.24, side * -0.32, side * 0.46);
      this.mk9Group.add(wingEdge);
    }
    this.mk9Group.visible = false;
    torsoGroup.add(this.mk9Group);

    // MK-XII (Tier 3): Heavy swept golden shoulder fins + twin glowing amber-cyan dorsal stabilizer vanes
    const mk12ShoulderFinGeo = createCurvedArmorPlate(0.56, 0.34, 0.08, 0.07, 0.04, 8, 6, 0.60, 1.16);
    const mk12VaneFrameGeo = createCurvedArmorPlate(0.92, 0.30, 0.06, 0.07, 0.03, 10, 6, 0.52, 1.10);
    const mk12VaneBladeGeo = new THREE.BoxGeometry(0.84, 0.075, 0.032);

    for (const side of [-1, 1]) {
      const shoulderFin = new THREE.Mesh(mk12ShoulderFinGeo, primaryMat);
      shoulderFin.position.set(side * 0.78, 1.20, 0.12);
      shoulderFin.rotation.set(0.18, side * 0.24, side * 0.44);
      shoulderFin.castShadow = true;
      this.mk12Group.add(shoulderFin);

      const shoulderCrest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.10), secondaryMat);
      shoulderCrest.position.set(side * 0.76, 1.32, 0.14);
      shoulderCrest.rotation.set(0.18, side * 0.24, side * 0.44);
      this.mk12Group.add(shoulderCrest);

      const vaneFrame = new THREE.Mesh(mk12VaneFrameGeo, primaryMat);
      vaneFrame.position.set(side * 0.84, 1.06, 0.48);
      vaneFrame.rotation.set(0.26, side * -0.30, side * 0.56);
      vaneFrame.castShadow = true;
      this.mk12Group.add(vaneFrame);

      const amberBlade = new THREE.Mesh(mk12VaneBladeGeo, this.reactorRingMat);
      amberBlade.position.set(side * 0.88, 1.13, 0.51);
      amberBlade.rotation.set(0.26, side * -0.30, side * 0.56);
      this.mk12Group.add(amberBlade);

      const cyanBlade = new THREE.Mesh(mk12VaneBladeGeo, this.rearVentGlowMat);
      cyanBlade.position.set(side * 0.80, 0.96, 0.50);
      cyanBlade.rotation.set(0.26, side * -0.30, side * 0.56);
      this.mk12Group.add(cyanBlade);
    }
    this.mk12Group.visible = false;
    torsoGroup.add(this.mk12Group);
  }

  private buildUnibeam(): void {
    this.unibeamGroup.position.set(0, 0.72, -0.42);
    this.unibeamGroup.visible = false;

    const coreGeo = new THREE.CylinderGeometry(0.22, 0.34, UNIBEAM_LENGTH, 14, 1, true);
    coreGeo.rotateX(Math.PI / 2);
    coreGeo.translate(0, 0, -UNIBEAM_LENGTH * 0.5);
    const coreMesh = new THREE.Mesh(coreGeo, this.unibeamCoreMat);
    coreMesh.frustumCulled = false;

    const outerGeo = new THREE.CylinderGeometry(0.48, 0.82, UNIBEAM_LENGTH, 16, 1, true);
    outerGeo.rotateX(Math.PI / 2);
    outerGeo.translate(0, 0, -UNIBEAM_LENGTH * 0.5);
    const outerMesh = new THREE.Mesh(outerGeo, this.unibeamOuterMat);
    outerMesh.frustumCulled = false;

    const flareOrb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 10), this.unibeamFlareMat);
    flareOrb.position.set(0, 0, -0.25);
    flareOrb.frustumCulled = false;

    this.unibeamGroup.add(coreMesh, outerMesh, flareOrb);

    const ringZ = [-1.4, -4.2, -7.8];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.42 + i * 0.16, 0.055, 8, 24),
        i === 0 ? this.unibeamCoreMat : this.unibeamFlareMat
      );
      ring.position.set(0, 0, ringZ[i]);
      ring.frustumCulled = false;
      this.unibeamRings.push(ring);
      this.unibeamGroup.add(ring);
    }

    this.bodyPivot.add(this.unibeamGroup);
  }

  private buildShoulderPod(
    side: number,
    podGroup: THREE.Group,
    podTip: THREE.Object3D,
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    gunmetalMat: THREE.Material,
    socketMat: THREE.Material
  ): void {
    podGroup.position.set(side * 0.62, 1.08, 0.14);

    const housing = new THREE.Mesh(createCurvedArmorPlate(0.38, 0.26, 0.44, 0.05, 0.03, 8, 6, 0.90, 1.06), crimsonMat);
    housing.castShadow = true;
    podGroup.add(housing);

    const cap = new THREE.Mesh(createCurvedArmorPlate(0.36, 0.07, 0.42, 0.05, 0.02, 8, 4, 0.88, 1.02), goldMat);
    cap.position.y = 0.145;
    podGroup.add(cap);

    const sideFlange = new THREE.Mesh(createCurvedArmorPlate(0.10, 0.24, 0.36, 0.02, 0.02, 4, 4, 0.85, 1.10), gunmetalMat);
    sideFlange.position.set(side * 0.20, 0.01, 0.02);
    sideFlange.rotation.z = side * -0.18;
    podGroup.add(sideFlange);

    const tubeGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.16, 8);
    tubeGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const tube = new THREE.Mesh(tubeGeo, gunmetalMat);
      tube.position.set(i === 0 ? -0.085 : 0.085, 0.0, -0.21);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.04, 8), socketMat);
      bore.rotation.x = Math.PI / 2;
      bore.position.set(i === 0 ? -0.085 : 0.085, 0.0, -0.28);
      podGroup.add(tube, bore);
    }

    podTip.position.set(0, 0.14, -0.36);
    podGroup.add(podTip);
  }

  private buildHead(
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    gunmetalTrimMat: THREE.Material,
    weaveMat: THREE.Material,
    socketMat: THREE.Material
  ): void {
    this.headGroup.position.set(0, 1.28, -0.02);
    this.bodyPivot.add(this.headGroup);

    // Sculpted carbon-weave neck servo column
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.175, 0.28, 14), weaveMat);
    neck.position.set(0, -0.11, 0.01);
    this.headGroup.add(neck);

    // Anatomical ovoid cranium shell
    const craniumGeo = createLoftedShell([
      { y: -0.11, rx: 0.17, rzFront: 0.21, rzBack: 0.20, power: 2.1 },
      { y: 0.04, rx: 0.23, rzFront: 0.25, rzBack: 0.26, power: 2.3 },
      { y: 0.21, rx: 0.245, rzFront: 0.27, rzBack: 0.28, power: 2.3 },
      { y: 0.35, rx: 0.20, rzFront: 0.23, rzBack: 0.24, power: 2.2 },
      { y: 0.43, rx: 0.07, rzFront: 0.09, rzBack: 0.10, power: 2.0 },
    ], 26);
    const cranium = new THREE.Mesh(craniumGeo, crimsonMat);
    cranium.castShadow = true;
    this.headGroup.add(cranium);

    // Wrap-around contoured brow-to-jaw gold faceplate (curved, tapered toward chin)
    const upperFaceGeo = createCurvedArmorPlate(0.39, 0.22, 0.055, 0.11, 0.04, 12, 8, 1.06, 0.94);
    const upperFace = new THREE.Mesh(upperFaceGeo, goldMat);
    upperFace.position.set(0, 0.25, -0.245);
    upperFace.rotation.y = Math.PI;
    this.headGroup.add(upperFace);

    const lowerFaceGeo = createCurvedArmorPlate(0.34, 0.22, 0.055, 0.10, 0.04, 12, 8, 1.02, 0.66);
    const lowerFace = new THREE.Mesh(lowerFaceGeo, goldMat);
    lowerFace.position.set(0, 0.03, -0.238);
    lowerFace.rotation.y = Math.PI;
    this.headGroup.add(lowerFace);

    // Subtle crimson chin guard & brow ridge overhang
    const chinGuard = new THREE.Mesh(createCurvedArmorPlate(0.20, 0.09, 0.05, 0.06, 0.02, 8, 4, 1.1, 0.78), crimsonMat);
    chinGuard.position.set(0, -0.07, -0.24);
    chinGuard.rotation.y = Math.PI;
    this.headGroup.add(chinGuard);

    // Dark recessed eye cavities set inside the brow recess, with thin glowing cyan lenses BEHIND the rim
    const cavityGeo = new THREE.BoxGeometry(0.115, 0.048, 0.05);
    const lensGeo = new THREE.BoxGeometry(0.092, 0.024, 0.02);
    for (const side of [-1, 1]) {
      const cavity = new THREE.Mesh(cavityGeo, socketMat);
      cavity.position.set(side * 0.092, 0.155, -0.255);
      cavity.rotation.z = side * 0.15;
      cavity.rotation.y = side * -0.22;
      this.headGroup.add(cavity);

      const lens = new THREE.Mesh(lensGeo, this.eyeMat);
      lens.position.set(side * 0.09, 0.154, -0.262);
      lens.rotation.z = side * 0.15;
      lens.rotation.y = side * -0.22;
      this.headGroup.add(lens);

      // Angled temple ridge lines & cheek vents + ear servo pods
      const cheekVent = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.075, 0.09), gunmetalTrimMat);
      cheekVent.position.set(side * 0.21, 0.06, -0.12);
      cheekVent.rotation.y = side * 0.35;
      this.headGroup.add(cheekVent);

      const earPod = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.075, 0.05, 14), gunmetalTrimMat);
      earPod.rotation.z = Math.PI / 2;
      earPod.position.set(side * 0.245, 0.13, 0.01);
      this.headGroup.add(earPod);
    }

    // Rear occipital vent housing (visible from rear chase camera)
    const rearCowl = new THREE.Mesh(createCurvedArmorPlate(0.28, 0.16, 0.07, 0.06, 0.03, 10, 6, 0.92, 1.08), gunmetalTrimMat);
    rearCowl.position.set(0, 0.12, 0.27);
    this.headGroup.add(rearCowl);

    const crest = new THREE.Mesh(createCurvedArmorPlate(0.11, 0.36, 0.06, 0.02, 0.08, 6, 8, 0.85, 1.0), goldMat);
    crest.position.set(0, 0.37, 0.05);
    crest.rotation.x = -Math.PI * 0.38;
    this.headGroup.add(crest);
  }

  private buildArm(
    side: number,
    armPivot: THREE.Group,
    forearmPivot: THREE.Group,
    palmTip: THREE.Object3D,
    beamGroup: THREE.Group,
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    gunmetalTrimMat: THREE.Material,
    weaveMat: THREE.Material,
    copperMat: THREE.Material,
    socketMat: THREE.Material
  ): void {
    armPivot.position.set(side * 0.90, 0.96, 0);

    // Dark recessed shoulder socket & deltoid ball servo
    const socket = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), socketMat);
    armPivot.add(socket);

    const deltoidServo = new THREE.Mesh(new THREE.SphereGeometry(0.165, 12, 10), weaveMat);
    deltoidServo.position.set(side * 0.09, -0.02, 0);
    armPivot.add(deltoidServo);

    // Broad sweeping shoulder pauldron + layered crest
    const pauldron = new THREE.Mesh(createCurvedArmorPlate(0.54, 0.48, 0.10, 0.15, 0.11, 12, 8, 0.84, 1.08), crimsonMat);
    pauldron.position.set(side * 0.19, 0.06, 0);
    pauldron.rotation.y = side * (Math.PI * 0.5);
    pauldron.rotation.z = side * -0.18;
    pauldron.castShadow = true;
    armPivot.add(pauldron);

    const pauldronTrim = new THREE.Mesh(createCurvedArmorPlate(0.48, 0.12, 0.075, 0.13, 0.035, 10, 4, 0.90, 1.04), goldMat);
    pauldronTrim.position.set(side * 0.20, 0.23, 0);
    pauldronTrim.rotation.y = side * (Math.PI * 0.5);
    pauldronTrim.rotation.z = side * -0.22;
    armPivot.add(pauldronTrim);

    // Sculpted double-curved bicep shell + copper actuator
    const bicepGeo = createLoftedShell([
      { y: -0.62, rx: 0.125, rzFront: 0.13, rzBack: 0.135, power: 2.2 },
      { y: -0.36, rx: 0.165, rzFront: 0.175, rzBack: 0.17, power: 2.3 },
      { y: -0.08, rx: 0.15, rzFront: 0.155, rzBack: 0.155, power: 2.2 },
    ], 18);
    const bicep = new THREE.Mesh(bicepGeo, goldMat);
    bicep.position.set(side * 0.14, 0, 0);
    bicep.castShadow = true;
    armPivot.add(bicep);

    const bicepPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.36, 8), copperMat);
    bicepPiston.position.set(side * 0.03, -0.35, 0.08);
    armPivot.add(bicepPiston);

    // Elbow servo joint + rear elbow guard
    forearmPivot.position.set(side * 0.14, -0.66, 0);
    armPivot.add(forearmPivot);

    const elbowServo = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), weaveMat);
    const elbowCylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 10), copperMat);
    elbowCylinder.rotation.z = Math.PI / 2;
    forearmPivot.add(elbowServo, elbowCylinder);

    // Contoured double-curved gauntlet shell
    const gauntletGeo = createLoftedShell([
      { y: -0.68, rx: 0.115, rzFront: 0.115, rzBack: 0.12, power: 2.3 },
      { y: -0.44, rx: 0.155, rzFront: 0.15, rzBack: 0.165, power: 2.4 },
      { y: -0.14, rx: 0.165, rzFront: 0.155, rzBack: 0.175, power: 2.4 },
      { y: -0.04, rx: 0.135, rzFront: 0.135, rzBack: 0.14, power: 2.2 },
    ], 20);
    const gauntlet = new THREE.Mesh(gauntletGeo, crimsonMat);
    gauntlet.castShadow = true;
    forearmPivot.add(gauntlet);

    // Gunmetal outer wrist cuff & gold bracer fin
    const wristCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.122, 0.14, 16), gunmetalTrimMat);
    wristCuff.position.set(0, -0.62, 0);
    forearmPivot.add(wristCuff);

    const bracerFin = new THREE.Mesh(createCurvedArmorPlate(0.14, 0.36, 0.05, 0.04, 0.02, 6, 6, 0.85, 1.05), goldMat);
    bracerFin.position.set(side * 0.155, -0.34, 0.02);
    bracerFin.rotation.y = side * (Math.PI * 0.5);
    forearmPivot.add(bracerFin);

    const palmHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.06, 12), gunmetalTrimMat);
    palmHousing.position.set(0, -0.70, 0);
    const palmEmitter = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.04, 12), this.reactorCoreMat);
    palmEmitter.position.set(0, -0.72, 0);
    forearmPivot.add(palmHousing, palmEmitter);

    palmTip.position.set(0, -0.78, 0);
    forearmPivot.add(palmTip);

    // Pre-allocated Twin Sweep Ultimate beam attached along palm -Y axis
    const innerGeo = new THREE.CylinderGeometry(0.18, 0.24, BEAM_LENGTH, 8, 1, true);
    innerGeo.translate(0, -BEAM_LENGTH * 0.5, 0);
    const innerBeam = new THREE.Mesh(innerGeo, this.beamInnerMat);

    const outerGeo = new THREE.CylinderGeometry(0.48, 0.68, BEAM_LENGTH, 10, 1, true);
    outerGeo.translate(0, -BEAM_LENGTH * 0.5, 0);
    const outerBeam = new THREE.Mesh(outerGeo, this.beamOuterMat);

    const flareOrb = new THREE.Mesh(new THREE.SphereGeometry(0.48, 8, 6), this.beamFlareMat);

    beamGroup.add(innerBeam, outerBeam, flareOrb);
    beamGroup.position.set(0, -0.78, 0);
    beamGroup.visible = false;
    forearmPivot.add(beamGroup);

    const palmFlame = this.createThrusterPlume(0.125, 1.05);
    palmFlame.position.set(0, -0.74, 0);
    forearmPivot.add(palmFlame);
    this.palmFlames.push(palmFlame);
  }

  private buildLeg(
    side: number,
    legPivot: THREE.Group,
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    gunmetalTrimMat: THREE.Material,
    weaveMat: THREE.Material,
    copperMat: THREE.Material,
    socketMat: THREE.Material
  ): void {
    legPivot.position.set(side * 0.31, -0.50, 0);

    // Recessed hip ball joint & hydraulic flexor
    const hipSocket = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 10), socketMat);
    const hipServo = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10), weaveMat);
    hipServo.position.set(0, -0.05, 0);
    legPivot.add(hipSocket, hipServo);

    // Lengthened heroic anatomical thigh shell (y: -0.92 to 0)
    const thighGeo = createLoftedShell([
      { y: -0.92, rx: 0.155, rzFront: 0.165, rzBack: 0.175, power: 2.3 },
      { y: -0.56, rx: 0.225, rzFront: 0.24, rzBack: 0.235, power: 2.4 },
      { y: -0.18, rx: 0.235, rzFront: 0.235, rzBack: 0.245, power: 2.3 },
      { y: -0.02, rx: 0.185, rzFront: 0.185, rzBack: 0.185, power: 2.2 },
    ], 22);
    const thigh = new THREE.Mesh(thighGeo, crimsonMat);
    thigh.castShadow = true;
    legPivot.add(thigh);

    // Curved outer thigh accent plate
    const thighAccent = new THREE.Mesh(createCurvedArmorPlate(0.20, 0.56, 0.06, 0.06, 0.03, 8, 6, 0.88, 1.06), goldMat);
    thighAccent.position.set(side * 0.215, -0.45, -0.02);
    thighAccent.rotation.y = side * (Math.PI * 0.5);
    legPivot.add(thighAccent);

    // Sculpted rear thigh thruster housing (visible from chase camera)
    const rearThighHousing = new THREE.Mesh(createCurvedArmorPlate(0.22, 0.44, 0.08, 0.05, 0.04, 8, 6, 1.06, 0.78), gunmetalTrimMat);
    rearThighHousing.position.set(0, -0.46, 0.245);
    rearThighHousing.rotation.x = 0.08;
    legPivot.add(rearThighHousing);

    const rearThighVent = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.032, 0.04), this.rearVentGlowMat);
    rearThighVent.position.set(0, -0.64, 0.255);
    legPivot.add(rearThighVent);

    // Knee servo housing + rear knee copper hydraulics + curved knee shield
    const kneeJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.25, 14), weaveMat);
    kneeJoint.rotation.z = Math.PI / 2;
    kneeJoint.position.set(0, -0.94, 0.02);
    legPivot.add(kneeJoint);

    const kneePiston = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.38, 8), copperMat);
    kneePiston.position.set(0, -0.94, 0.185);
    legPivot.add(kneePiston);

    const kneeShield = new THREE.Mesh(createCurvedArmorPlate(0.25, 0.26, 0.075, 0.08, 0.05, 8, 6, 0.86, 0.92), goldMat);
    kneeShield.position.set(0, -0.92, -0.18);
    kneeShield.rotation.y = Math.PI;
    legPivot.add(kneeShield);

    // Lengthened sculpted calf / shin shell (y: -1.96 to -0.94)
    const calfGeo = createLoftedShell([
      { y: -1.96, rx: 0.14, rzFront: 0.15, rzBack: 0.165, power: 2.3 },
      { y: -1.60, rx: 0.195, rzFront: 0.20, rzBack: 0.25, zShift: 0.035, power: 2.4 },
      { y: -1.20, rx: 0.215, rzFront: 0.21, rzBack: 0.26, zShift: 0.035, power: 2.4 },
      { y: -0.94, rx: 0.17, rzFront: 0.17, rzBack: 0.185, power: 2.2 },
    ], 22);
    const calf = new THREE.Mesh(calfGeo, crimsonMat);
    calf.castShadow = true;
    legPivot.add(calf);

    // Chase-camera contoured rear calf thruster housing & vent shroud
    const calfHousing = new THREE.Mesh(createCurvedArmorPlate(0.25, 0.52, 0.095, 0.065, 0.05, 8, 6, 1.10, 0.76), gunmetalTrimMat);
    calfHousing.position.set(0, -1.36, 0.275);
    calfHousing.rotation.x = 0.12;
    legPivot.add(calfHousing);

    const calfExhaustGlow = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.038, 0.045), this.rearVentGlowMat);
    calfExhaustGlow.position.set(0, -1.56, 0.285);
    legPivot.add(calfExhaustGlow);

    // Wider angled heel stabilizer fin + side flare (prominently visible from behind)
    const heelFin = new THREE.Mesh(createCurvedArmorPlate(0.15, 0.34, 0.095, 0.03, 0.035, 6, 6, 0.72, 1.18), goldMat);
    heelFin.position.set(0, -1.84, 0.24);
    heelFin.rotation.x = 0.36;
    legPivot.add(heelFin);

    const heelFlare = new THREE.Mesh(createCurvedArmorPlate(0.24, 0.12, 0.06, 0.05, 0.02, 6, 4, 0.82, 1.15), gunmetalTrimMat);
    heelFlare.position.set(0, -1.94, 0.26);
    heelFlare.rotation.x = 0.28;
    legPivot.add(heelFlare);

    // Sculpted armored boot (y: -2.10) + sole + recessed glowing boot thruster nozzle
    const bootUpperGeo = createLoftedShell([
      { y: -2.10, rx: 0.195, rzFront: 0.36, rzBack: 0.22, zShift: -0.05, power: 2.5 },
      { y: -1.96, rx: 0.175, rzFront: 0.27, rzBack: 0.20, zShift: -0.02, power: 2.4 },
      { y: -1.88, rx: 0.15, rzFront: 0.18, rzBack: 0.17, power: 2.2 },
    ], 18);
    const bootUpper = new THREE.Mesh(bootUpperGeo, goldMat);
    bootUpper.castShadow = true;
    legPivot.add(bootUpper);

    const bootSole = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.195, 0.06, 14), gunmetalTrimMat);
    bootSole.scale.set(1.0, 1.0, 1.45);
    bootSole.position.set(0, -2.11, -0.04);
    legPivot.add(bootSole);

    const nozzleShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.10, 14), gunmetalTrimMat);
    nozzleShroud.position.set(0, -2.14, 0.02);
    const nozzleCore = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 12), this.reactorCoreMat);
    nozzleCore.position.set(0, -2.17, 0.02);
    legPivot.add(nozzleShroud, nozzleCore);

    const bootFlame = this.createThrusterPlume(0.23, 2.65);
    bootFlame.position.set(0, -2.18, 0.02);
    legPivot.add(bootFlame);
    this.bootFlames.push(bootFlame);
  }

  private createThrusterPlume(radius: number, length: number): THREE.Mesh {
    const geo = new THREE.CylinderGeometry(radius * 0.92, radius * 0.08, length, 16, 12, true);
    geo.translate(0, -length * 0.5, 0);

    const mat = new THREE.ShaderMaterial({
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uThrottle: { value: 0.5 },
      },
    });
    this.plumeMats.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  private createContrail(anchorLocal: THREE.Vector3, scene: THREE.Scene): ContrailRibbon {
    const vertCount = TRAIL_POINTS * 2;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let i = 0; i < TRAIL_POINTS; i++) {
      const v = i / (TRAIL_POINTS - 1);
      const uIdx = i * 4;
      uvs[uIdx] = 0;
      uvs[uIdx + 1] = v;
      uvs[uIdx + 2] = 1;
      uvs[uIdx + 3] = v;
    }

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
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0.28 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 color;
        varying vec2 vUv;
        varying vec3 vColor;
        void main() {
          vUv = uv;
          vColor = color;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vColor;
        void main() {
          float crossEdge = pow(max(0.0, sin(vUv.x * 3.14159265)), 1.6);
          float noseSoft = smoothstep(0.0, 0.08, vUv.y);
          float alpha = crossEdge * noseSoft * uOpacity;
          gl_FragColor = vec4(vColor * alpha, alpha);
        }
      `,
      transparent: true,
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

  public aimUnibeamAt(targetWorld: THREE.Vector3): void {
    this.root.updateMatrixWorld(true);
    this.unibeamGroup.getWorldPosition(this.unibeamOriginScratch);
    this.unibeamDirScratch.subVectors(targetWorld, this.unibeamOriginScratch);
    if (this.unibeamDirScratch.lengthSq() < 1e-6) return;
    this.unibeamDirScratch.normalize();

    this.bodyPivot.getWorldQuaternion(this.unibeamParentQuatScratch);
    this.unibeamLocalDirScratch
      .copy(this.unibeamDirScratch)
      .applyQuaternion(this.unibeamParentQuatScratch.invert())
      .normalize();

    this.unibeamGroup.quaternion.setFromUnitVectors(this.unibeamNegZ, this.unibeamLocalDirScratch);
    this.unibeamGroup.updateMatrixWorld(true);
  }

  public getUnibeamRay(originOut: THREE.Vector3, dirOut: THREE.Vector3): void {
    this.unibeamGroup.getWorldPosition(originOut);
    this.beamEndScratch.set(0, 0, -10);
    this.unibeamGroup.localToWorld(this.beamEndScratch);
    dirOut.subVectors(this.beamEndScratch, originOut).normalize();
  }

  public setTier(tier: SuitTier): void {
    if (tier === 1) {
      this.primaryMat.color.setHex(0x8a1016);
      this.primaryMat.roughness = 0.22;
      this.primaryMat.clearcoat = 1.0;
      this.secondaryMat.color.setHex(0xcfa358);
      this.secondaryMat.roughness = 0.22;
      this.reactorRingMat.color.setHex(0xc2f5ff);
      this.reactorRingMat.emissive.setHex(0x34dfff);
      this.reactorCoreMat.color.setHex(0xe6fbff);
      this.reactorCoreMat.emissive.setHex(0x62eeff);
      this.eyeMat.color.setHex(0xe6fdff);
      this.eyeMat.emissive.setHex(0x55f0ff);
      this.rearVentGlowMat.color.setHex(0xc8f4ff);
      this.rearVentGlowMat.emissive.setHex(0x3ad8ff);
      this.mk9Group.visible = false;
      this.mk12Group.visible = false;
    } else if (tier === 2) {
      this.primaryMat.color.setHex(0x1b2029);
      this.primaryMat.roughness = 0.42;
      this.primaryMat.clearcoat = 0.35;
      this.secondaryMat.color.setHex(0xc2ccd8);
      this.secondaryMat.roughness = 0.22;
      this.reactorRingMat.color.setHex(0xd8f8ff);
      this.reactorRingMat.emissive.setHex(0x74ecff);
      this.reactorCoreMat.color.setHex(0xf0fdff);
      this.reactorCoreMat.emissive.setHex(0xa8f6ff);
      this.eyeMat.color.setHex(0xeafcff);
      this.eyeMat.emissive.setHex(0x8ef2ff);
      this.rearVentGlowMat.color.setHex(0xd8f8ff);
      this.rearVentGlowMat.emissive.setHex(0x74ecff);
      this.mk9Group.visible = true;
      this.mk12Group.visible = false;
    } else {
      this.primaryMat.color.setHex(0xd4a448);
      this.primaryMat.roughness = 0.20;
      this.primaryMat.clearcoat = 1.0;
      this.secondaryMat.color.setHex(0xe6e9ef);
      this.secondaryMat.roughness = 0.22;
      this.reactorRingMat.color.setHex(0xffe6b3);
      this.reactorRingMat.emissive.setHex(0xffb94a);
      this.reactorCoreMat.color.setHex(0xfff8e6);
      this.reactorCoreMat.emissive.setHex(0xfff0c2);
      this.eyeMat.color.setHex(0xfff4d6);
      this.eyeMat.emissive.setHex(0xffc966);
      this.rearVentGlowMat.color.setHex(0xcff9ff);
      this.rearVentGlowMat.emissive.setHex(0x72f2ff);
      this.mk9Group.visible = false;
      this.mk12Group.visible = true;
    }
    this.primaryMat.needsUpdate = true;
    this.secondaryMat.needsUpdate = true;
  }

  public triggerEvolutionFlash(): void {
    this.evolutionTimer = 0.8;
  }

  public setDemoBloomSafe(enabled: boolean): void {
    this.demoBloomSafe = enabled;
    if (enabled) {
      this.evolutionShellMat.color.setRGB(1.45, 1.15, 0.55);
      this.evolutionRingMat.color.setRGB(2.1, 1.65, 0.72);
      this.unibeamCoreMat.color.setRGB(2.0, 1.95, 1.65);
      this.unibeamOuterMat.color.setRGB(1.65, 0.85, 0.25);
      this.unibeamFlareMat.color.setRGB(1.85, 1.45, 0.72);
    }
  }

  public triggerFireRecoil(side: 'left' | 'right'): void {
    if (side === 'left') this.leftRecoil = 1.0;
    else this.rightRecoil = 1.0;
  }

  public triggerPodRecoil(side: 'left' | 'right'): void {
    if (side === 'left') this.leftPodRecoil = 1.0;
    else this.rightPodRecoil = 1.0;
  }

  private stepSpringRot(
    dt: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    stiffX: number,
    dampX: number,
    stiffY: number,
    dampY: number,
    stiffZ: number,
    dampZ: number
  ): void {
    this.velRotX += ((targetX - this.springRotX) * stiffX - this.velRotX * dampX) * dt;
    this.springRotX += this.velRotX * dt;
    this.velRotY += ((targetY - this.springRotY) * stiffY - this.velRotY * dampY) * dt;
    this.springRotY += this.velRotY * dt;
    this.velRotZ += ((targetZ - this.springRotZ) * stiffZ - this.velRotZ * dampZ) * dt;
    this.springRotZ += this.velRotZ * dt;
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
    ultProgress = 0,
    aimX = 0,
    aimY = 0,
    ay = 0,
    barrelRollAngle = 0,
    ultTier: SuitTier = 1,
    demoHoverBlend = 0,
    demoPitchOffset = 0
  ): void {
    this.time += dt;
    this.leftRecoil = Math.max(0, this.leftRecoil - dt * 5.8);
    this.rightRecoil = Math.max(0, this.rightRecoil - dt * 5.8);
    this.leftPodRecoil = Math.max(0, this.leftPodRecoil - dt * 5.2);
    this.rightPodRecoil = Math.max(0, this.rightPodRecoil - dt * 5.2);

    this.smoothAimX += (aimX - this.smoothAimX) * Math.min(1, dt * 10);
    this.smoothAimY += (aimY - this.smoothAimY) * Math.min(1, dt * 10);
    this.smoothVx += (vx - this.smoothVx) * Math.min(1, dt * 9);
    this.smoothVy += (vy - this.smoothVy) * Math.min(1, dt * 9);
    const vxLag = vx - this.smoothVx;
    const vyLag = vy - this.smoothVy;

    // Evolution shockwave animation
    if (this.evolutionTimer > 0) {
      this.evolutionTimer = Math.max(0, this.evolutionTimer - dt);
      const progress = 1 - this.evolutionTimer / 0.8;
      const ease = 1 - Math.pow(1 - progress, 3);
      const active = this.evolutionTimer > 0;
      this.evolutionShell.visible = active;
      this.evolutionRing.visible = active;
      this.evolutionShell.scale.setScalar(0.75 + ease * 3.8);
      this.evolutionShellMat.opacity = Math.pow(1 - progress, this.demoBloomSafe ? 1.5 : 1.4) * (this.demoBloomSafe ? 0.26 : 0.72);
      this.evolutionRing.scale.setScalar(0.6 + ease * 5.2);
      this.evolutionRing.rotation.set(Math.PI * 0.5 + progress * 0.65, 0, progress * 2.4);
      this.evolutionRingMat.opacity = Math.pow(1 - progress, 1.2) * (this.demoBloomSafe ? 0.78 : 0.92);
    } else {
      this.evolutionShell.visible = false;
      this.evolutionRing.visible = false;
    }

    // Shoulder pod pop-up animation + individual launch kickback & reseat
    const podTarget = missileScanning || this.leftPodRecoil > 0.05 || this.rightPodRecoil > 0.05 ? 1 : 0;
    this.podDeployBlend += (podTarget - this.podDeployBlend) * Math.min(1, dt * 11);
    const podLift = this.podDeployBlend * 0.24;
    this.leftPod.position.set(-0.62, 1.08 + podLift + this.leftPodRecoil * 0.05, 0.14 + this.leftPodRecoil * 0.16);
    this.rightPod.position.set(0.62, 1.08 + podLift + this.rightPodRecoil * 0.05, 0.14 + this.rightPodRecoil * 0.16);
    this.leftPod.rotation.x = this.podDeployBlend * 0.28 + this.leftPodRecoil * 0.34;
    this.rightPod.rotation.x = this.podDeployBlend * 0.28 + this.rightPodRecoil * 0.34;

    const ultActive = ultProgress > 0 && ultProgress < 1;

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

    // Responsive banking tilt & layered organic motion (continuous micro-hover breathing + air buffet)
    const bankTarget = THREE.MathUtils.clamp(-vx * 0.0175 - vxLag * 0.0052, -0.88, 0.88);
    const climbTilt = THREE.MathUtils.clamp(vy * 0.0095 + ay * 0.0008, -0.32, 0.32);

    const speedRatio = THREE.MathUtils.clamp(forwardSpeed / 190, 0, 1.2);
    const breathWave = Math.sin(this.time * 2.5) * 0.036 * (0.35 + (1 - this.afterburnerBlend) * 0.65);
    const hoverBob = (0.28 + (1 - this.afterburnerBlend) * 0.72) * Math.sin(this.time * 4.2) * 0.095;
    const airBuffetY =
      (Math.sin(this.time * 23.5) * 0.55 + Math.cos(this.time * 37.2) * 0.45) *
      (0.014 + speedRatio * 0.026 + this.afterburnerBlend * 0.024);
    const airBuffetRoll =
      (Math.sin(this.time * 19.3) * 0.6 + Math.cos(this.time * 31.7) * 0.4) *
      (0.008 + speedRatio * 0.018 + this.afterburnerBlend * 0.02);

    if (ultActive) {
      if (ultTier === 2) {
        // MK-IX EMP Orbital Nova
        this.leftBeamGroup.visible = false;
        this.rightBeamGroup.visible = false;
        this.unibeamGroup.visible = false;
        this.unibeamGroup.rotation.set(0, 0, 0);
        this.empDome.visible = true;
        this.empWire.visible = true;

        this.stepSpringRot(dt, -0.05, 0, bankTarget * 0.16, 120, 18, 120, 18, 100, 16);
        this.bodyPivot.position.y = hoverBob * 0.5 + airBuffetY * 0.4 + 0.18;
        this.bodyPivot.rotation.set(this.springRotX, this.springRotY, this.springRotZ + barrelRollAngle);
        this.headGroup.rotation.set(0.08 + this.smoothAimY * 0.14, -this.smoothAimX * 0.18, 0);

        if (ultProgress < 0.30) {
          const chargeT = ultProgress / 0.30;
          this.leftArmPivot.rotation.set(0.76, -0.64, 0.40);
          this.rightArmPivot.rotation.set(0.76, 0.64, -0.40);
          this.leftForearmPivot.rotation.set(0.82, 0, -0.35);
          this.rightForearmPivot.rotation.set(0.82, 0, 0.35);
          this.leftLegPivot.rotation.set(0.24, 0, -0.10);
          this.rightLegPivot.rotation.set(0.24, 0, 0.10);

          const pulseRad = 1.6 + Math.sin(this.time * 42) * 0.16 * (0.4 + 0.6 * chargeT);
          this.empDome.scale.setScalar(pulseRad);
          this.empWire.scale.setScalar(pulseRad * 1.03);
          this.empWire.rotation.set(this.time * 1.2, this.time * 2.2, 0);
          this.empDomeMat.opacity = 0.24 + chargeT * 0.46;
          this.empWireMat.opacity = 0.38 + chargeT * 0.52;
        } else {
          const blastT = (ultProgress - 0.30) / 0.70;
          const poseBlend = Math.min(1, blastT / 0.16);
          const armPitch = THREE.MathUtils.lerp(0.76, 0.34, poseBlend);
          const armYaw = THREE.MathUtils.lerp(-0.64, 1.05, poseBlend);
          const armRoll = THREE.MathUtils.lerp(0.40, -0.96, poseBlend);
          const foreFlex = THREE.MathUtils.lerp(0.82, 0.12, poseBlend);

          this.leftArmPivot.rotation.set(armPitch, armYaw, armRoll);
          this.rightArmPivot.rotation.set(armPitch, -armYaw, -armRoll);
          this.leftForearmPivot.rotation.set(foreFlex, 0, 0);
          this.rightForearmPivot.rotation.set(foreFlex, 0, 0);
          this.leftLegPivot.rotation.set(0.14, 0, -0.20);
          this.rightLegPivot.rotation.set(0.14, 0, 0.20);

          const expand = 1 - Math.pow(1 - blastT, 2.4);
          const rad = THREE.MathUtils.lerp(2, 135, expand);
          this.empDome.scale.setScalar(rad);
          this.empWire.scale.setScalar(rad * 1.015);
          this.empWire.rotation.set(this.time * 0.9, this.time * 1.8, 0);
          const fade = Math.pow(1 - blastT, 1.35);
          this.empDomeMat.opacity = 0.62 * fade;
          this.empWireMat.opacity = 0.85 * fade;
        }
      } else if (ultTier === 3) {
        // MK-XII Unibeam Overdrive
        this.leftBeamGroup.visible = false;
        this.rightBeamGroup.visible = false;
        this.empDome.visible = false;
        this.empWire.visible = false;
        this.unibeamGroup.visible = true;

        this.stepSpringRot(
          dt,
          -0.06 + this.smoothAimY * 0.16,
          -this.smoothAimX * 0.22,
          bankTarget * 0.18,
          125,
          18,
          125,
          18,
          105,
          16
        );
        this.bodyPivot.position.y = hoverBob * 0.4 + airBuffetY * 0.6 + 0.16;
        this.bodyPivot.rotation.set(this.springRotX, this.springRotY, this.springRotZ + barrelRollAngle);
        this.headGroup.rotation.set(0.08 + this.smoothAimY * 0.18, -this.smoothAimX * 0.22, 0);

        // Powerful forward-braced hover pose (arms swept back/braced wide, chest aimed dead-ahead)
        this.leftArmPivot.rotation.set(-0.42, -0.25, -0.84);
        this.rightArmPivot.rotation.set(-0.42, 0.25, 0.84);
        this.leftForearmPivot.rotation.set(0.38, 0, 0.14);
        this.rightForearmPivot.rotation.set(0.38, 0, -0.14);
        this.leftLegPivot.rotation.set(0.22, 0, -0.18);
        this.rightLegPivot.rotation.set(0.18, 0, 0.18);

        const rampIn = THREE.MathUtils.clamp(ultProgress / 0.14, 0, 1);
        const rampOut = THREE.MathUtils.clamp((1 - ultProgress) / 0.16, 0, 1);
        const env = Math.min(rampIn, rampOut);
        const pulse = (0.88 + Math.sin(this.time * 78) * 0.14) * Math.max(0.15, env);

        this.unibeamGroup.rotation.set(this.smoothAimY * 0.22, -this.smoothAimX * 0.28, 0);
        this.unibeamGroup.scale.set(pulse, pulse, 1);
        this.unibeamCoreMat.opacity = 0.95 * env;
        this.unibeamOuterMat.opacity = 0.3 * env;
        this.unibeamFlareMat.opacity = 0.78 * env;

        for (let i = 0; i < this.unibeamRings.length; i++) {
          const ring = this.unibeamRings[i];
          const travel = ((this.time * 26 + i * 9) % 27);
          ring.position.z = -1.2 - travel;
          const ringPulse = (0.88 + Math.sin(this.time * 48 - i * 1.4) * 0.12) * (1 + travel * 0.015);
          ring.scale.set(ringPulse, ringPulse, 1);
          ring.rotation.z = this.time * (3.6 + i * 1.4) * (i % 2 === 0 ? 1 : -1);
        }
      } else {
        // MK-VII Twin Sweep
        this.empDome.visible = false;
        this.empWire.visible = false;
        this.unibeamGroup.visible = false;
        this.unibeamGroup.rotation.set(0, 0, 0);

        const env = Math.sin(ultProgress * Math.PI);
        const torsoYaw = Math.sin(ultProgress * Math.PI * 2) * 0.22;
        const pincerWave = 0.5 - 0.5 * Math.cos(ultProgress * Math.PI * 2);
        const leftYaw = THREE.MathUtils.lerp(0.72, -0.22, pincerWave);
        const rightYaw = THREE.MathUtils.lerp(-0.72, 0.22, pincerWave);
        const armPitch = Math.PI * 0.5 - 0.04;

        this.stepSpringRot(dt, -0.04, torsoYaw, bankTarget * 0.2, 120, 18, 120, 18, 100, 16);

        this.bodyPivot.position.y = hoverBob * 0.5 + airBuffetY * 0.5 + 0.15;
        this.bodyPivot.rotation.set(this.springRotX, this.springRotY, this.springRotZ + barrelRollAngle);

        this.headGroup.rotation.set(0.06 + this.smoothAimY * 0.16, -torsoYaw * 0.4 - this.smoothAimX * 0.2, 0);

        this.leftArmPivot.rotation.set(armPitch, leftYaw, -0.06);
        this.rightArmPivot.rotation.set(armPitch, rightYaw, 0.06);
        this.leftForearmPivot.rotation.set(0, 0, 0);
        this.rightForearmPivot.rotation.set(0, 0, 0);

        this.leftLegPivot.rotation.set(0.16, 0, -0.14);
        this.rightLegPivot.rotation.set(0.16, 0, 0.14);

        this.leftBeamGroup.visible = true;
        this.rightBeamGroup.visible = true;
        const pulse = (0.78 + Math.sin(this.time * 85) * 0.18) * Math.max(0.25, env);
        this.leftBeamGroup.scale.set(pulse, 1, pulse);
        this.rightBeamGroup.scale.set(pulse, 1, pulse);
        this.beamInnerMat.opacity = 0.95 * env;
        this.beamOuterMat.opacity = 0.78 * env;
        this.beamFlareMat.opacity = 0.92 * env;
      }
    } else {
      this.leftBeamGroup.visible = false;
      this.rightBeamGroup.visible = false;
      this.empDome.visible = false;
      this.empWire.visible = false;
      this.unibeamGroup.visible = false;
      this.unibeamGroup.rotation.set(0, 0, 0);

      this.bodyPivot.position.y = hoverBob + breathWave + airBuffetY - this.crouchBlend * 0.35;

      const combatPitch = -0.60 + climbTilt - this.crouchBlend * 0.25;
      const sonicPitch = -1.32 + climbTilt * 0.52;
      let targetRotX = THREE.MathUtils.lerp(combatPitch, sonicPitch, this.afterburnerBlend) + demoPitchOffset;
      let targetRotZ = bankTarget + airBuffetRoll;
      let targetRotY = bankTarget * 0.24 - this.smoothAimX * 0.09;

      const hv = THREE.MathUtils.clamp(demoHoverBlend, 0, 1);
      if (hv > 0.001) {
        targetRotX = THREE.MathUtils.lerp(targetRotX, 0.06, hv);
        targetRotY = THREE.MathUtils.lerp(targetRotY, -0.14, hv);
        targetRotZ = THREE.MathUtils.lerp(targetRotZ, 0, hv);
      }

      this.stepSpringRot(dt, targetRotX, targetRotY, targetRotZ, 96, 15.6, 88, 15.0, 112, 16.8);

      this.bodyPivot.rotation.set(this.springRotX, this.springRotY, this.springRotZ + barrelRollAngle);

      // Head tracks aim offset smoothly and leans naturally into turns
      const baseHeadPitch = THREE.MathUtils.lerp(0.42, 0.96, this.afterburnerBlend);
      this.headGroup.rotation.set(
        THREE.MathUtils.lerp(baseHeadPitch + this.smoothAimY * 0.24 - climbTilt * 0.3, 0.02, hv),
        THREE.MathUtils.lerp(-this.smoothAimX * 0.34 - this.springRotZ * 0.22, 0.04, hv),
        THREE.MathUtils.lerp(-this.springRotZ * 0.14, 0, hv)
      );

      // Dynamic limbs: counter-balancing arm swing, wrist lag, elbow flex, and boost tuck
      const baseArmX = THREE.MathUtils.lerp(-0.22, -0.44, this.afterburnerBlend) - this.crouchBlend * 0.16;
      const baseArmZ = THREE.MathUtils.lerp(0.34, 0.11, this.afterburnerBlend) + breathWave * 0.6;
      const armBankSwing = THREE.MathUtils.clamp(this.springRotZ * 0.26, -0.24, 0.24);
      const vertFlex = THREE.MathUtils.clamp(-vy * 0.0055 - vyLag * 0.003, -0.22, 0.24);
      const forearmLag = THREE.MathUtils.clamp(this.velRotZ * 0.035, -0.18, 0.18);

      this.leftArmPivot.rotation.set(
        THREE.MathUtils.lerp(baseArmX - armBankSwing + vertFlex * 0.7 + this.leftRecoil * 1.1, -0.10, hv),
        THREE.MathUtils.lerp(-armBankSwing * 0.25, 0.12, hv),
        THREE.MathUtils.lerp(-baseArmZ - Math.max(0, this.springRotZ * 0.16), -0.34, hv)
      );
      this.leftForearmPivot.rotation.set(
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.24, 0.03, this.afterburnerBlend) + vertFlex * 0.65 + this.leftRecoil * 0.22, 0.26, hv),
        0,
        THREE.MathUtils.lerp(forearmLag, 0, hv)
      );

      this.rightArmPivot.rotation.set(
        THREE.MathUtils.lerp(baseArmX + armBankSwing + vertFlex * 0.7 + this.rightRecoil * 1.1, -0.10, hv),
        THREE.MathUtils.lerp(-armBankSwing * 0.25, -0.12, hv),
        THREE.MathUtils.lerp(baseArmZ - Math.min(0, this.springRotZ * 0.16), 0.34, hv)
      );
      this.rightForearmPivot.rotation.set(
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.24, 0.03, this.afterburnerBlend) + vertFlex * 0.65 + this.rightRecoil * 0.22, 0.26, hv),
        0,
        THREE.MathUtils.lerp(forearmLag, 0, hv)
      );

      // Asymmetric trailing leg stagger & vertical flex
      const legSpread = THREE.MathUtils.lerp(0.11, 0.035, this.afterburnerBlend);
      const legStagger = THREE.MathUtils.clamp(this.springRotZ * 0.28, -0.24, 0.24);
      const legClimbFlex = THREE.MathUtils.clamp(vy * 0.0045, -0.18, 0.22);

      this.leftLegPivot.rotation.set(
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.16, 0.01, this.afterburnerBlend) + this.crouchBlend * 0.45 + legStagger + legClimbFlex, 0.05, hv),
        0,
        THREE.MathUtils.lerp(-legSpread - Math.max(0, legStagger * 0.2), -0.09, hv)
      );
      this.rightLegPivot.rotation.set(
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.08, 0.01, this.afterburnerBlend) + this.crouchBlend * 0.35 - legStagger + legClimbFlex * 0.85, -0.05, hv),
        0,
        THREE.MathUtils.lerp(legSpread - Math.min(0, legStagger * 0.2), 0.09, hv)
      );
    }

    // Articulated dorsal flaps: micro-buffet twitch, asymmetric roll/climb/brake flare, missile launch snap
    const flapBuffetL = Math.sin(this.time * 34.5) * (0.015 + speedRatio * 0.032);
    const flapBuffetR = Math.cos(this.time * 31.8 + 1.1) * (0.015 + speedRatio * 0.032);
    const climbBrakeFlare = THREE.MathUtils.clamp(-vy * 0.0045, 0, 0.22);
    const brakeFlare = ultActive ? 0.65 : THREE.MathUtils.lerp(0.46, 0.07, this.afterburnerBlend) + climbBrakeFlare;
    const bankDiff = THREE.MathUtils.clamp(this.springRotZ * 0.52, -0.36, 0.36);
    const podSnapL = this.leftPodRecoil * 0.24;
    const podSnapR = this.rightPodRecoil * 0.24;

    this.upperFlapL.rotation.set(
      brakeFlare * 0.72 + flapBuffetL + podSnapL,
      -brakeFlare - Math.max(0, bankDiff) - podSnapL * 0.6,
      -0.18 - brakeFlare * 0.25
    );
    this.upperFlapR.rotation.set(
      brakeFlare * 0.72 + flapBuffetR + podSnapR,
      brakeFlare - Math.min(0, bankDiff) + podSnapR * 0.6,
      0.18 + brakeFlare * 0.25
    );
    this.lowerFlapL.rotation.set(
      brakeFlare * 0.52 - flapBuffetL * 0.8 + podSnapL * 0.6,
      -brakeFlare * 1.25 - Math.max(0, bankDiff * 1.25),
      -0.28
    );
    this.lowerFlapR.rotation.set(
      brakeFlare * 0.52 - flapBuffetR * 0.8 + podSnapR * 0.6,
      brakeFlare * 1.25 - Math.min(0, bankDiff * 1.25),
      0.28
    );

    // Update GLSL thruster plumes & local bounce lights
    const throttle = THREE.MathUtils.clamp(
      (phase === 'start' ? 0.15 : 0.42) + this.afterburnerBlend * 0.62 + (phase === 'launching' ? 0.38 : 0),
      0.1,
      1.25
    );
    const flicker = 0.92 + Math.sin(this.time * 57) * 0.06 + Math.cos(this.time * 93) * 0.04;

    for (let i = 0; i < this.plumeMats.length; i++) {
      this.plumeMats[i].uniforms.uTime.value = this.time + i * 0.73;
      this.plumeMats[i].uniforms.uThrottle.value = throttle;
    }

    const hoverPlume = THREE.MathUtils.clamp(demoHoverBlend, 0, 1);
    const idleScale = phase === 'start' ? 0.32 : 0.74;
    const rawBootLen = (idleScale + this.afterburnerBlend * 1.48 + this.crouchBlend * (phase === 'launching' ? 0.95 : 0)) * flicker;
    const bootLen = Math.max(rawBootLen, hoverPlume * 0.95 * flicker);
    const bootRad = 0.85 + this.afterburnerBlend * 0.38;
    for (let i = 0; i < this.bootFlames.length; i++) {
      this.bootFlames[i].scale.set(bootRad, bootLen, bootRad);
    }

    const basePalm = phase === 'start' ? 0.18 : ultActive ? 0.08 : 0.48;
    const palmBase = THREE.MathUtils.lerp(basePalm, 0.62, hoverPlume);
    for (let i = 0; i < this.palmFlames.length; i++) {
      const recoil = i === 0 ? this.leftRecoil : this.rightRecoil;
      const pLen = (palmBase + this.afterburnerBlend * 0.86 + recoil * 0.78) * flicker;
      const pRad = 0.8 + recoil * 0.55 + this.afterburnerBlend * 0.22;
      this.palmFlames[i].scale.set(pRad, pLen, pRad);
    }

    // Clamped reactor bloom (stays crisp so radial copper coils & ring detail never wash out)
    this.reactorRingMat.emissiveIntensity = THREE.MathUtils.clamp(
      1.35 + this.afterburnerBlend * 0.42 + (ultActive ? 0.45 : 0),
      1.2,
      2.15
    );
    this.reactorCoreMat.emissiveIntensity = THREE.MathUtils.clamp(
      1.85 + this.afterburnerBlend * 0.48 + (ultActive ? 0.55 : 0),
      1.5,
      2.55
    );
    this.rearVentGlowMat.emissiveIntensity = THREE.MathUtils.clamp(1.2 + this.afterburnerBlend * 0.8, 1.0, 2.2);

    this.bootBounceLight.intensity = 4.5 + throttle * 11.0;
    this.palmBounceLight.intensity = 2.0 + throttle * 4.5 + (this.leftRecoil + this.rightRecoil) * 4.0;

    // Wingtip contrail ribbons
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

        const halfWidth = Math.pow(1 - t, 1.15) * 0.075 * (0.4 + 0.6 * this.trailIntensity);
        const pIdx = j * 6;
        c.positions[pIdx] = c.points[j].x + this.sideVec.x * halfWidth;
        c.positions[pIdx + 1] = c.points[j].y + this.sideVec.y * halfWidth;
        c.positions[pIdx + 2] = c.points[j].z + this.sideVec.z * halfWidth;

        c.positions[pIdx + 3] = c.points[j].x - this.sideVec.x * halfWidth;
        c.positions[pIdx + 4] = c.points[j].y - this.sideVec.y * halfWidth;
        c.positions[pIdx + 5] = c.points[j].z - this.sideVec.z * halfWidth;

        const fade = Math.pow(1 - t, 2.6) * this.trailIntensity;
        const r = 0.35 * fade;
        const g = 0.72 * fade;
        const b = 1.0 * fade;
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
