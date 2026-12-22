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

  private time = 0;
  private afterburnerBlend = 0;
  private crouchBlend = 0;
  private leftRecoil = 0;
  private rightRecoil = 0;
  private leftPodRecoil = 0;
  private rightPodRecoil = 0;
  private trailIntensity = 0;

  // Critically damped spring state for physical suit rotational inertia
  private springRotX = -0.46;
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

    // Deep candy-apple metallic crimson lacquer with automotive clearcoat
    const crimsonMat = new THREE.MeshPhysicalMaterial({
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

    // Warm brushed satin gold-titanium alloy
    const goldMat = new THREE.MeshPhysicalMaterial({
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

    // Secondary dark brushed titanium/silver-slate trim (~12-15% surface area)
    const gunmetalTrimMat = new THREE.MeshStandardMaterial({
      color: 0x3b4250,
      map: armorTex.map,
      normalMap: armorTex.normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: armorTex.roughnessMap,
      metalness: 0.86,
      roughness: 0.30,
    });

    // Procedural carbon-fiber / micro-hex titanium under-suit
    const weaveMat = new THREE.MeshStandardMaterial({
      color: 0x262c38,
      map: weaveTex.map,
      bumpMap: weaveTex.bumpMap,
      bumpScale: 0.028,
      roughnessMap: weaveTex.roughnessMap,
      metalness: 0.72,
      roughness: 0.44,
    });

    // Machined copper-gold hydraulic actuators & reactor emitter coils
    const copperActuatorMat = new THREE.MeshStandardMaterial({
      color: 0xb87a48,
      metalness: 0.92,
      roughness: 0.24,
    });

    // Deep matte dark recessed socket & eye-cavity backing
    const socketMat = new THREE.MeshStandardMaterial({
      color: 0x0b0d12,
      metalness: 0.5,
      roughness: 0.72,
    });

    // Glossy clearcoat glass lens cover for layered arc reactors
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

    // Clamped emissive reactor materials so bloom preserves crisp ring & coil structure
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

    this.leftArmPivot.rotation.order = 'YXZ';
    this.rightArmPivot.rotation.order = 'YXZ';
    this.leftForearmPivot.rotation.order = 'YXZ';
    this.rightForearmPivot.rotation.order = 'YXZ';

    this.root.add(this.bodyPivot);

    this.buildTorso(crimsonMat, goldMat, gunmetalTrimMat, weaveMat, copperActuatorMat, socketMat, glassLensMat);
    this.buildHead(crimsonMat, goldMat, gunmetalTrimMat, weaveMat, socketMat);
    this.buildArm(-1, this.leftArmPivot, this.leftForearmPivot, this.leftPalmTip, this.leftBeamGroup, crimsonMat, goldMat, gunmetalTrimMat, weaveMat, copperActuatorMat, socketMat);
    this.buildArm(1, this.rightArmPivot, this.rightForearmPivot, this.rightPalmTip, this.rightBeamGroup, crimsonMat, goldMat, gunmetalTrimMat, weaveMat, copperActuatorMat, socketMat);
    this.bodyPivot.add(this.leftArmPivot, this.rightArmPivot);

    this.buildLeg(-1, this.leftLegPivot, crimsonMat, goldMat, gunmetalTrimMat, weaveMat, copperActuatorMat, socketMat);
    this.buildLeg(1, this.rightLegPivot, crimsonMat, goldMat, gunmetalTrimMat, weaveMat, copperActuatorMat, socketMat);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    // Local low-range bounce lights so inner calves, forearms, and dorsal flaps catch thruster glow
    this.bootBounceLight = new THREE.PointLight(0x5ae2ff, 6.5, 9.5, 1.8);
    this.bootBounceLight.position.set(0, -1.75, 0.45);
    this.bodyPivot.add(this.bootBounceLight);

    this.palmBounceLight = new THREE.PointLight(0x70d8ff, 3.2, 6.5, 2.0);
    this.palmBounceLight.position.set(0, 0.15, 0.35);
    this.bodyPivot.add(this.palmBounceLight);

    this.contrails.push(this.createContrail(new THREE.Vector3(-0.98, 0.78, 0.52), scene));
    this.contrails.push(this.createContrail(new THREE.Vector3(0.98, 0.78, 0.52), scene));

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

    // Anatomical carbon-weave core torso
    const coreGeo = createLoftedShell([
      { y: -0.44, rx: 0.36, rzFront: 0.24, rzBack: 0.24, power: 2.2 },
      { y: -0.14, rx: 0.38, rzFront: 0.24, rzBack: 0.24, power: 2.3 },
      { y: 0.22, rx: 0.45, rzFront: 0.28, rzBack: 0.27, power: 2.4 },
      { y: 0.68, rx: 0.56, rzFront: 0.34, rzBack: 0.33, power: 2.5 },
      { y: 1.02, rx: 0.48, rzFront: 0.28, rzBack: 0.29, power: 2.3 },
    ]);
    const coreMesh = new THREE.Mesh(coreGeo, weaveMat);
    coreMesh.castShadow = true;
    torsoGroup.add(coreMesh);

    // Double-curved sculpted pectoral carapace (front)
    const chestPlateGeo = createCurvedArmorPlate(1.12, 0.66, 0.14, 0.24, 0.11, 14, 10, 1.08, 0.84);
    const chestPlate = new THREE.Mesh(chestPlateGeo, crimsonMat);
    chestPlate.position.set(0, 0.68, -0.29);
    chestPlate.rotation.y = Math.PI; // convex face points forward (-Z)
    chestPlate.castShadow = true;
    chestPlate.receiveShadow = true;
    torsoGroup.add(chestPlate);

    // Sculpted gold collarbone & sternum trim
    const clavicleGeo = createCurvedArmorPlate(0.96, 0.16, 0.1, 0.18, 0.04, 12, 6, 1.04, 0.92);
    const clavicle = new THREE.Mesh(clavicleGeo, goldMat);
    clavicle.position.set(0, 0.98, -0.26);
    clavicle.rotation.y = Math.PI;
    torsoGroup.add(clavicle);

    // Gunmetal sculpted gorget collar rim
    const gorgetGeo = new THREE.TorusGeometry(0.28, 0.065, 10, 22);
    gorgetGeo.rotateX(Math.PI / 2);
    const gorget = new THREE.Mesh(gorgetGeo, gunmetalTrimMat);
    gorget.position.set(0, 1.06, -0.02);
    torsoGroup.add(gorget);

    // Recessed layered front arc reactor
    const frontReactor = this.buildArcReactor(0.19, socketMat, copperMat, gunmetalTrimMat, glassMat);
    frontReactor.position.set(0, 0.68, -0.37);
    frontReactor.rotation.y = Math.PI;
    torsoGroup.add(frontReactor);

    // Segmented curved abdominal plates (crimson & gold)
    for (let i = 0; i < 3; i++) {
      const abW = 0.62 - i * 0.08;
      const abGeo = createCurvedArmorPlate(abW, 0.13, 0.08, 0.14, 0.02, 10, 4, 1.05, 0.92);
      const ab = new THREE.Mesh(abGeo, i === 1 ? goldMat : crimsonMat);
      ab.position.set(0, 0.28 - i * 0.155, -0.25 + i * 0.01);
      ab.rotation.y = Math.PI;
      torsoGroup.add(ab);
    }

    // Lateral oblique hydraulic pistons + gunmetal rib vents
    const pistonGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.44, 8);
    const sleeveGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.22, 8);
    for (const side of [-1, 1]) {
      const ribGuard = new THREE.Mesh(createCurvedArmorPlate(0.26, 0.46, 0.07, 0.08, 0.05, 8, 6, 1.1, 0.85), gunmetalTrimMat);
      ribGuard.position.set(side * 0.45, 0.26, 0.02);
      ribGuard.rotation.y = side * (Math.PI * 0.5);
      torsoGroup.add(ribGuard);

      const piston = new THREE.Mesh(pistonGeo, copperMat);
      piston.position.set(side * 0.39, 0.14, 0.14);
      piston.rotation.z = side * -0.14;
      const sleeve = new THREE.Mesh(sleeveGeo, gunmetalTrimMat);
      sleeve.position.set(side * 0.40, 0.24, 0.14);
      sleeve.rotation.z = side * -0.14;
      torsoGroup.add(piston, sleeve);
    }

    // Sculpted pelvis carapace & hip sockets
    const pelvisGeo = createLoftedShell([
      { y: -0.52, rx: 0.24, rzFront: 0.22, rzBack: 0.24, power: 2.2 },
      { y: -0.34, rx: 0.46, rzFront: 0.29, rzBack: 0.30, power: 2.4 },
      { y: -0.18, rx: 0.44, rzFront: 0.27, rzBack: 0.28, power: 2.3 },
    ]);
    const pelvis = new THREE.Mesh(pelvisGeo, crimsonMat);
    pelvis.castShadow = true;
    torsoGroup.add(pelvis);

    const beltPlate = new THREE.Mesh(createCurvedArmorPlate(0.84, 0.12, 0.08, 0.2, 0.02, 12, 4, 1.0, 0.96), goldMat);
    beltPlate.position.set(0, -0.22, -0.26);
    beltPlate.rotation.y = Math.PI;
    torsoGroup.add(beltPlate);

    // === HIGH-DETAIL REAR CHASE-CAMERA BACK SILHOUETTE ===
    // Double-curved dorsal upper-back carapace
    const backCarapace = new THREE.Mesh(createCurvedArmorPlate(1.06, 0.68, 0.18, 0.22, 0.12, 14, 10, 1.06, 0.82), crimsonMat);
    backCarapace.position.set(0, 0.68, 0.34);
    backCarapace.castShadow = true;
    backCarapace.receiveShadow = true;
    torsoGroup.add(backCarapace);

    // Recessed layered dorsal spine arc reactor
    const backReactor = this.buildArcReactor(0.155, socketMat, copperMat, gunmetalTrimMat, glassMat);
    backReactor.position.set(0, 0.72, 0.44);
    torsoGroup.add(backReactor);

    // 6 sculpted overlapping spinal armor vertebrae down the chase-camera back
    for (let i = 0; i < 6; i++) {
      const w = 0.28 - i * 0.018;
      const segGeo = createCurvedArmorPlate(w, 0.12, 0.075, 0.06, 0.025, 8, 4, 1.12, 0.86);
      const seg = new THREE.Mesh(segGeo, i % 2 === 0 ? gunmetalTrimMat : crimsonMat);
      seg.position.set(0, 0.46 - i * 0.125, 0.34 - i * 0.012);
      seg.rotation.x = 0.14;
      seg.castShadow = true;
      torsoGroup.add(seg);
    }

    // Rear shoulder-blade hydraulics & recessed dual rear micro-thruster vents
    const rearPistonGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.42, 8);
    const ventCowlingGeo = new THREE.CylinderGeometry(0.085, 0.11, 0.18, 12);
    const ventInnerGeo = new THREE.CylinderGeometry(0.062, 0.062, 0.05, 10);

    for (const side of [-1, 1]) {
      // Shoulder-blade copper hydraulic strut
      const scapPiston = new THREE.Mesh(rearPistonGeo, copperMat);
      scapPiston.position.set(side * 0.36, 0.84, 0.37);
      scapPiston.rotation.z = side * 0.62;
      scapPiston.rotation.x = 0.22;
      torsoGroup.add(scapPiston);

      // Recessed rear micro-thruster exhaust cowling
      const cowling = new THREE.Mesh(ventCowlingGeo, gunmetalTrimMat);
      cowling.position.set(side * 0.31, 0.38, 0.37);
      cowling.rotation.x = Math.PI * 0.38;
      cowling.rotation.z = side * -0.18;
      torsoGroup.add(cowling);

      const ventGlow = new THREE.Mesh(ventInnerGeo, this.rearVentGlowMat);
      ventGlow.position.set(side * 0.31, 0.36, 0.41);
      ventGlow.rotation.x = Math.PI * 0.38;
      ventGlow.rotation.z = side * -0.18;
      torsoGroup.add(ventGlow);
    }

    // Articulated overlapping dorsal flight flaps (2 pairs: upper primary + lower secondary per side)
    const upperFlapGeo = createCurvedArmorPlate(0.56, 0.28, 0.055, 0.08, 0.04, 10, 6, 0.88, 1.08);
    const lowerFlapGeo = createCurvedArmorPlate(0.46, 0.22, 0.05, 0.07, 0.03, 10, 6, 0.92, 1.06);
    const flapTrimGeo = new THREE.BoxGeometry(0.38, 0.04, 0.04);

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
      trim.position.set(side * offsetX, -0.09, 0.06);
      pivot.add(plate, trim);
      torsoGroup.add(pivot);
    };

    setupFlap(this.upperFlapL, upperFlapGeo, crimsonMat, -1, -0.34, 0.84, 0.42, 0.28);
    setupFlap(this.upperFlapR, upperFlapGeo, crimsonMat, 1, 0.34, 0.84, 0.42, 0.28);
    setupFlap(this.lowerFlapL, lowerFlapGeo, goldMat, -1, -0.28, 0.56, 0.41, 0.23);
    setupFlap(this.lowerFlapR, lowerFlapGeo, goldMat, 1, 0.28, 0.56, 0.41, 0.23);

    // Shoulder micro-missile pods
    this.buildShoulderPod(-1, this.leftPod, this.leftPodTip, crimsonMat, goldMat, gunmetalTrimMat, socketMat);
    this.buildShoulderPod(1, this.rightPod, this.rightPodTip, crimsonMat, goldMat, gunmetalTrimMat, socketMat);
    torsoGroup.add(this.leftPod, this.rightPod);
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
    podGroup.position.set(side * 0.55, 1.01, 0.14);

    const housing = new THREE.Mesh(createCurvedArmorPlate(0.32, 0.22, 0.38, 0.04, 0.03, 8, 6, 0.92, 1.04), crimsonMat);
    housing.castShadow = true;
    podGroup.add(housing);

    const cap = new THREE.Mesh(createCurvedArmorPlate(0.30, 0.06, 0.36, 0.04, 0.02, 8, 4, 0.9, 1.0), goldMat);
    cap.position.y = 0.12;
    podGroup.add(cap);

    const tubeGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.14, 8);
    tubeGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const tube = new THREE.Mesh(tubeGeo, gunmetalMat);
      tube.position.set(i === 0 ? -0.07 : 0.07, 0.0, -0.18);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 8), socketMat);
      bore.rotation.x = Math.PI / 2;
      bore.position.set(i === 0 ? -0.07 : 0.07, 0.0, -0.24);
      podGroup.add(tube, bore);
    }

    podTip.position.set(0, 0.12, -0.32);
    podGroup.add(podTip);
  }

  private buildHead(
    crimsonMat: THREE.Material,
    goldMat: THREE.Material,
    gunmetalTrimMat: THREE.Material,
    weaveMat: THREE.Material,
    socketMat: THREE.Material
  ): void {
    this.headGroup.position.set(0, 1.24, -0.02);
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
    armPivot.position.set(side * 0.78, 0.88, 0);

    // Dark recessed shoulder socket & deltoid ball servo
    const socket = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), socketMat);
    armPivot.add(socket);

    const deltoidServo = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10), weaveMat);
    deltoidServo.position.set(side * 0.09, -0.02, 0);
    armPivot.add(deltoidServo);

    // Double-curved sweeping shoulder pauldron + layered gold crest
    const pauldron = new THREE.Mesh(createCurvedArmorPlate(0.46, 0.44, 0.09, 0.14, 0.10, 12, 8, 0.86, 1.06), crimsonMat);
    pauldron.position.set(side * 0.18, 0.05, 0);
    pauldron.rotation.y = side * (Math.PI * 0.5);
    pauldron.rotation.z = side * -0.18;
    pauldron.castShadow = true;
    armPivot.add(pauldron);

    const pauldronTrim = new THREE.Mesh(createCurvedArmorPlate(0.40, 0.11, 0.07, 0.12, 0.03, 10, 4, 0.92, 1.02), goldMat);
    pauldronTrim.position.set(side * 0.19, 0.21, 0);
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
    legPivot.position.set(side * 0.29, -0.48, 0);

    // Recessed hip ball joint & hydraulic flexor
    const hipSocket = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), socketMat);
    const hipServo = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), weaveMat);
    hipServo.position.set(0, -0.05, 0);
    legPivot.add(hipSocket, hipServo);

    // Double-curved anatomical thigh shell
    const thighGeo = createLoftedShell([
      { y: -0.78, rx: 0.15, rzFront: 0.16, rzBack: 0.165, power: 2.3 },
      { y: -0.46, rx: 0.215, rzFront: 0.23, rzBack: 0.22, power: 2.4 },
      { y: -0.14, rx: 0.225, rzFront: 0.225, rzBack: 0.23, power: 2.3 },
      { y: -0.02, rx: 0.175, rzFront: 0.18, rzBack: 0.18, power: 2.2 },
    ], 22);
    const thigh = new THREE.Mesh(thighGeo, crimsonMat);
    thigh.castShadow = true;
    legPivot.add(thigh);

    // Curved gold outer thigh accent plate
    const thighAccent = new THREE.Mesh(createCurvedArmorPlate(0.19, 0.48, 0.055, 0.06, 0.03, 8, 6, 0.88, 1.05), goldMat);
    thighAccent.position.set(side * 0.205, -0.38, -0.02);
    thighAccent.rotation.y = side * (Math.PI * 0.5);
    legPivot.add(thighAccent);

    // Knee servo housing + rear knee copper hydraulics + curved knee shield
    const kneeJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.24, 14), weaveMat);
    kneeJoint.rotation.z = Math.PI / 2;
    kneeJoint.position.set(0, -0.82, 0.02);
    legPivot.add(kneeJoint);

    const kneePiston = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.34, 8), copperMat);
    kneePiston.position.set(0, -0.82, 0.175);
    legPivot.add(kneePiston);

    const kneeShield = new THREE.Mesh(createCurvedArmorPlate(0.24, 0.24, 0.07, 0.08, 0.05, 8, 6, 0.86, 0.92), goldMat);
    kneeShield.position.set(0, -0.80, -0.17);
    kneeShield.rotation.y = Math.PI;
    legPivot.add(kneeShield);

    // Sculpted calf / shin shell with pronounced chase-camera rear contour
    const calfGeo = createLoftedShell([
      { y: -1.66, rx: 0.135, rzFront: 0.145, rzBack: 0.155, power: 2.3 },
      { y: -1.36, rx: 0.19, rzFront: 0.195, rzBack: 0.235, zShift: 0.03, power: 2.4 },
      { y: -1.04, rx: 0.205, rzFront: 0.20, rzBack: 0.24, zShift: 0.03, power: 2.4 },
      { y: -0.86, rx: 0.165, rzFront: 0.165, rzBack: 0.175, power: 2.2 },
    ], 22);
    const calf = new THREE.Mesh(calfGeo, crimsonMat);
    calf.castShadow = true;
    legPivot.add(calf);

    // Chase-camera contoured rear calf exhaust housing & gunmetal vent shroud
    const calfHousing = new THREE.Mesh(createCurvedArmorPlate(0.22, 0.42, 0.085, 0.06, 0.05, 8, 6, 1.08, 0.78), gunmetalTrimMat);
    calfHousing.position.set(0, -1.18, 0.255);
    calfHousing.rotation.x = 0.12;
    legPivot.add(calfHousing);

    const calfExhaustGlow = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.04), this.rearVentGlowMat);
    calfExhaustGlow.position.set(0, -1.35, 0.26);
    legPivot.add(calfExhaustGlow);

    // Angled heel stabilizer fin (prominently visible from behind)
    const heelFin = new THREE.Mesh(createCurvedArmorPlate(0.10, 0.28, 0.09, 0.02, 0.03, 4, 6, 0.72, 1.12), goldMat);
    heelFin.position.set(0, -1.58, 0.22);
    heelFin.rotation.x = 0.34;
    legPivot.add(heelFin);

    // Sculpted armored boot + gunmetal sole + recessed glowing boot thruster nozzle
    const bootUpperGeo = createLoftedShell([
      { y: -1.82, rx: 0.185, rzFront: 0.34, rzBack: 0.21, zShift: -0.05, power: 2.5 },
      { y: -1.68, rx: 0.17, rzFront: 0.26, rzBack: 0.19, zShift: -0.02, power: 2.4 },
      { y: -1.60, rx: 0.145, rzFront: 0.17, rzBack: 0.16, power: 2.2 },
    ], 18);
    const bootUpper = new THREE.Mesh(bootUpperGeo, goldMat);
    bootUpper.castShadow = true;
    legPivot.add(bootUpper);

    const bootSole = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.185, 0.06, 14), gunmetalTrimMat);
    bootSole.scale.set(1.0, 1.0, 1.45);
    bootSole.position.set(0, -1.83, -0.04);
    legPivot.add(bootSole);

    const nozzleShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.165, 0.10, 14), gunmetalTrimMat);
    nozzleShroud.position.set(0, -1.86, 0.02);
    const nozzleCore = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 12), this.reactorCoreMat);
    nozzleCore.position.set(0, -1.89, 0.02);
    legPivot.add(nozzleShroud, nozzleCore);

    const bootFlame = this.createThrusterPlume(0.22, 2.55);
    bootFlame.position.set(0, -1.90, 0.02);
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

  public triggerPodRecoil(side: 'left' | 'right'): void {
    if (side === 'left') this.leftPodRecoil = 1.0;
    else this.rightPodRecoil = 1.0;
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
    barrelRollAngle = 0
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

    // Shoulder pod pop-up animation + individual launch kickback & reseat
    const podTarget = missileScanning || this.leftPodRecoil > 0.05 || this.rightPodRecoil > 0.05 ? 1 : 0;
    this.podDeployBlend += (podTarget - this.podDeployBlend) * Math.min(1, dt * 11);
    const podLift = this.podDeployBlend * 0.24;
    this.leftPod.position.set(-0.55, 1.01 + podLift + this.leftPodRecoil * 0.05, 0.14 + this.leftPodRecoil * 0.16);
    this.rightPod.position.set(0.55, 1.01 + podLift + this.rightPodRecoil * 0.05, 0.14 + this.rightPodRecoil * 0.16);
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

    // Subtle roll-in anticipation & layered organic motion (breathing + air buffet)
    const bankTarget = THREE.MathUtils.clamp(-vx * 0.0155 - vxLag * 0.0045, -0.82, 0.82);
    const climbTilt = THREE.MathUtils.clamp(vy * 0.0095 + ay * 0.0008, -0.32, 0.32);

    const speedRatio = THREE.MathUtils.clamp(forwardSpeed / 190, 0, 1.2);
    const breathWave = Math.sin(this.time * 2.5) * 0.032 * (1 - this.afterburnerBlend * 0.75);
    const hoverBob = (1 - this.afterburnerBlend * 0.72) * Math.sin(this.time * 4.2) * 0.085;
    const airBuffetY =
      (Math.sin(this.time * 23.5) * 0.55 + Math.cos(this.time * 37.2) * 0.45) *
      (0.014 + speedRatio * 0.026 + this.afterburnerBlend * 0.024);
    const airBuffetRoll =
      (Math.sin(this.time * 19.3) * 0.6 + Math.cos(this.time * 31.7) * 0.4) *
      (0.008 + speedRatio * 0.018 + this.afterburnerBlend * 0.02);

    // Critically damped spring integration for bodyPivot rotation (smooth inertia + subtle overshoot)
    const stepSpring = (
      current: number,
      velocity: number,
      target: number,
      stiffness: number,
      damping: number
    ): [number, number] => {
      const acc = (target - current) * stiffness - velocity * damping;
      const nextVel = velocity + acc * dt;
      return [current + nextVel * dt, nextVel];
    };

    if (ultActive) {
      const env = Math.sin(ultProgress * Math.PI);
      const torsoYaw = Math.sin(ultProgress * Math.PI * 2) * 0.22;
      const pincerWave = 0.5 - 0.5 * Math.cos(ultProgress * Math.PI * 2);
      const leftYaw = THREE.MathUtils.lerp(0.72, -0.22, pincerWave);
      const rightYaw = THREE.MathUtils.lerp(-0.72, 0.22, pincerWave);
      const armPitch = Math.PI * 0.5 - 0.04;

      [this.springRotX, this.velRotX] = stepSpring(this.springRotX, this.velRotX, -0.04, 120, 18);
      [this.springRotY, this.velRotY] = stepSpring(this.springRotY, this.velRotY, torsoYaw, 120, 18);
      [this.springRotZ, this.velRotZ] = stepSpring(this.springRotZ, this.velRotZ, bankTarget * 0.2, 100, 16);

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
    } else {
      this.leftBeamGroup.visible = false;
      this.rightBeamGroup.visible = false;

      this.bodyPivot.position.y = hoverBob + breathWave + airBuffetY - this.crouchBlend * 0.35;

      const combatPitch = -0.46 + climbTilt - this.crouchBlend * 0.25;
      const sonicPitch = -1.49 + climbTilt * 0.52;
      const targetRotX = THREE.MathUtils.lerp(combatPitch, sonicPitch, this.afterburnerBlend);
      const targetRotZ = bankTarget + airBuffetRoll;
      const targetRotY = bankTarget * 0.24 - this.smoothAimX * 0.09;

      // Slightly underdamped ratio (zeta ~ 0.80) gives weighty physical snap & settle
      [this.springRotX, this.velRotX] = stepSpring(this.springRotX, this.velRotX, targetRotX, 92, 15.2);
      [this.springRotY, this.velRotY] = stepSpring(this.springRotY, this.velRotY, targetRotY, 85, 14.8);
      [this.springRotZ, this.velRotZ] = stepSpring(this.springRotZ, this.velRotZ, targetRotZ, 98, 15.6);

      this.bodyPivot.rotation.set(this.springRotX, this.springRotY, this.springRotZ + barrelRollAngle);

      // Head tracks aim offset smoothly and leans naturally into turns
      const baseHeadPitch = THREE.MathUtils.lerp(0.32, 1.06, this.afterburnerBlend);
      this.headGroup.rotation.set(
        baseHeadPitch + this.smoothAimY * 0.24 - climbTilt * 0.3,
        -this.smoothAimX * 0.34 - this.springRotZ * 0.22,
        -this.springRotZ * 0.14
      );

      // Dynamic limbs: counter-balancing arm swing, wrist lag, elbow flex, and boost tuck
      const baseArmX = THREE.MathUtils.lerp(-0.22, -0.44, this.afterburnerBlend) - this.crouchBlend * 0.16;
      const baseArmZ = THREE.MathUtils.lerp(0.34, 0.11, this.afterburnerBlend) + breathWave * 0.6;
      const armBankSwing = THREE.MathUtils.clamp(this.springRotZ * 0.26, -0.24, 0.24);
      const vertFlex = THREE.MathUtils.clamp(-vy * 0.0055 - vyLag * 0.003, -0.22, 0.24);
      const forearmLag = THREE.MathUtils.clamp(this.velRotZ * 0.035, -0.18, 0.18);

      this.leftArmPivot.rotation.set(
        baseArmX - armBankSwing + vertFlex * 0.7 + this.leftRecoil * 1.1,
        -armBankSwing * 0.25,
        -baseArmZ - Math.max(0, this.springRotZ * 0.16)
      );
      this.leftForearmPivot.rotation.set(
        THREE.MathUtils.lerp(0.24, 0.03, this.afterburnerBlend) + vertFlex * 0.65 + this.leftRecoil * 0.22,
        0,
        forearmLag
      );

      this.rightArmPivot.rotation.set(
        baseArmX + armBankSwing + vertFlex * 0.7 + this.rightRecoil * 1.1,
        -armBankSwing * 0.25,
        baseArmZ - Math.min(0, this.springRotZ * 0.16)
      );
      this.rightForearmPivot.rotation.set(
        THREE.MathUtils.lerp(0.24, 0.03, this.afterburnerBlend) + vertFlex * 0.65 + this.rightRecoil * 0.22,
        0,
        forearmLag
      );

      // Asymmetric trailing leg stagger & vertical flex
      const legSpread = THREE.MathUtils.lerp(0.11, 0.035, this.afterburnerBlend);
      const legStagger = THREE.MathUtils.clamp(this.springRotZ * 0.28, -0.24, 0.24);
      const legClimbFlex = THREE.MathUtils.clamp(vy * 0.0045, -0.18, 0.22);

      this.leftLegPivot.rotation.set(
        THREE.MathUtils.lerp(0.16, 0.01, this.afterburnerBlend) + this.crouchBlend * 0.45 + legStagger + legClimbFlex,
        0,
        -legSpread - Math.max(0, legStagger * 0.2)
      );
      this.rightLegPivot.rotation.set(
        THREE.MathUtils.lerp(0.08, 0.01, this.afterburnerBlend) + this.crouchBlend * 0.35 - legStagger + legClimbFlex * 0.85,
        0,
        legSpread - Math.min(0, legStagger * 0.2)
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

    const idleScale = phase === 'start' ? 0.32 : 0.74;
    const bootLen = (idleScale + this.afterburnerBlend * 1.48 + this.crouchBlend * (phase === 'launching' ? 0.95 : 0)) * flicker;
    const bootRad = 0.85 + this.afterburnerBlend * 0.38;
    for (let i = 0; i < this.bootFlames.length; i++) {
      this.bootFlames[i].scale.set(bootRad, bootLen, bootRad);
    }

    const palmBase = phase === 'start' ? 0.18 : ultActive ? 0.08 : 0.48;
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
