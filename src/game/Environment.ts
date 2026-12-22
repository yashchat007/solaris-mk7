import * as THREE from 'three';
import {
  BridgeObstacle,
  SUN_DIRECTION,
  WORLD_RECYCLE_Z,
  WORLD_SPAN,
} from './types';

interface BuildingData {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  hasSetback: boolean;
  setbackH: number;
  setbackScale: number;
  hasAntenna: boolean;
  antennaH: number;
}

interface CloudData {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  rotZ: number;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  varying vec3 vWorldDir;

  void main() {
    vec3 dir = normalize(vWorldDir);
    float y = clamp(dir.y, -0.25, 1.0);
    float h = max(y, 0.0);

    // Twilight indigo zenith -> dusky violet -> warm rose-amber -> golden apricot horizon
    // Kept under ~0.82 luminance so the sky dome never blooms or washes out
    vec3 zenith   = vec3(0.045, 0.075, 0.21);
    vec3 midSky   = vec3(0.18, 0.145, 0.34);
    vec3 roseBand = vec3(0.55, 0.24, 0.30);
    vec3 amber    = vec3(0.76, 0.34, 0.18);
    vec3 horizon  = vec3(0.84, 0.50, 0.23);

    vec3 col = mix(horizon, amber, smoothstep(0.0, 0.12, h));
    col = mix(col, roseBand, smoothstep(0.09, 0.27, h));
    col = mix(col, midSky, smoothstep(0.24, 0.52, h));
    col = mix(col, zenith, smoothstep(0.48, 0.92, h));

    // Below horizon darkening for clean reflections
    if (y < 0.0) {
      col = mix(col, vec3(0.14, 0.09, 0.16), smoothstep(0.0, -0.22, y));
    }

    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    // Warm atmospheric Mie scatter around the low sun
    float broadGlow = pow(sunDot, 4.5) * 0.28;
    float tightGlow = pow(sunDot, 42.0) * 0.38;
    col += vec3(0.85, 0.44, 0.18) * broadGlow;
    col += vec3(1.0, 0.72, 0.36) * tightGlow;

    // Subtle cirrus glow wisps near the sunset band
    float band = exp(-pow((h - 0.16) * 8.0, 2.0));
    float wisp = sin(dir.x * 18.0 + dir.z * 7.0) * 0.5 + 0.5;
    col += vec3(0.16, 0.09, 0.06) * band * wisp * (0.25 + sunDot * 0.55);

    // Crisp low sun disc in HDR for restrained selective bloom
    float sunDisc = smoothstep(0.9968, 0.9988, sunDot);
    float sunCorona = pow(sunDot, 220.0) * 0.65;
    col += vec3(2.35, 1.78, 1.02) * sunDisc;
    col += vec3(1.15, 0.74, 0.34) * sunCorona;

    gl_FragColor = vec4(col, 1.0);
  }
`;

const WATER_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uScrollZ;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec3 vWorldPos;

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

  float waveHeight(vec2 p, float t) {
    float h = 0.0;
    h += noise(p * 0.14 + vec2(0.0, t * 0.55)) * 0.55;
    h += noise(p * 0.32 + vec2(t * 0.38, -t * 0.42)) * 0.28;
    h += noise(p * 0.72 + vec2(-t * 0.65, t * 0.9)) * 0.17;
    return h;
  }

  void main() {
    vec2 uv = vec2(vWorldPos.x, vWorldPos.z - uScrollZ);
    float eps = 0.45;
    float h0 = waveHeight(uv, uTime);
    float hx = waveHeight(uv + vec2(eps, 0.0), uTime);
    float hz = waveHeight(uv + vec2(0.0, eps), uTime);
    vec3 N = normalize(vec3((h0 - hx) * 1.45, 1.0, (h0 - hz) * 1.45));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 R = reflect(-V, N);

    // Fresnel term for shimmering grazing sunset reflections
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    fresnel = clamp(0.18 + fresnel * 0.78, 0.0, 0.96);

    // Base river navy-teal & reflected sunset sky gradient
    vec3 deepWater = vec3(0.035, 0.075, 0.13);
    float rh = clamp(R.y, 0.0, 1.0);
    vec3 skyReflect = mix(vec3(0.76, 0.42, 0.24), vec3(0.14, 0.14, 0.32), smoothstep(0.0, 0.55, rh));
    float sunAlign = max(dot(R, L), 0.0);
    skyReflect += vec3(0.88, 0.48, 0.20) * pow(sunAlign, 6.0) * 0.45;

    vec3 col = mix(deepWater, skyReflect, fresnel);

    // Blazing golden sun-path shimmer down the canyon center
    vec3 H = normalize(L + V);
    float specBroad = pow(max(dot(N, H), 0.0), 48.0);
    float specSharp = pow(max(dot(N, H), 0.0), 280.0);
    col += vec3(0.95, 0.55, 0.22) * specBroad * 0.55;
    col += vec3(1.55, 1.05, 0.52) * specSharp * 0.95;

    // Subtle canyon shoreline foam near embankments
    float bankDist = abs(vWorldPos.x);
    float foamMask = smoothstep(42.5, 49.5, bankDist);
    float foamNoise = smoothstep(0.45, 0.72, noise(uv * 0.48 + vec2(0.0, uTime * 0.8)));
    col = mix(col, vec3(0.72, 0.62, 0.58), foamMask * foamNoise * 0.42);
    // Darken right under the embankment shadow edge
    col *= 1.0 - smoothstep(46.0, 52.0, bankDist) * 0.35;

    // Matching exponential distance fog
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createBuildingTextures(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 512;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  // Base architectural concrete/steel frame
  ctx.fillStyle = '#2d3345';
  ctx.fillRect(0, 0, size, size);

  // Rough matte mullions (~0.68 -> grayscale ~174)
  rctx.fillStyle = '#aeaeae';
  rctx.fillRect(0, 0, size, size);

  const cols = 10;
  const rows = 20;
  const cellW = size / cols;
  const cellH = size / rows;

  // Deterministic pseudo-random for crisp consistent architecture
  let seed = 4219;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let r = 0; r < rows; r++) {
    // Structural mechanical floor bands
    const isMechFloor = r === 0 || r === 9 || r === 19;
    if (isMechFloor) {
      ctx.fillStyle = '#232837';
      ctx.fillRect(0, r * cellH, size, cellH);
      rctx.fillStyle = '#9c9c9c';
      rctx.fillRect(0, r * cellH, size, cellH);
      continue;
    }

    for (let c = 0; c < cols; c++) {
      const padX = 4;
      const padY = 4;
      const x = c * cellW + padX;
      const y = r * cellH + padY;
      const w = cellW - padX * 2;
      const h = cellH - padY * 2;

      const litRoll = rand();
      if (litRoll > 0.84) {
        // Warm sunset-lit interior office
        const warm = litRoll > 0.93 ? '#f5b971' : '#c98852';
        ctx.fillStyle = warm;
        rctx.fillStyle = '#383838';
      } else if (litRoll < 0.08) {
        // Cool cyan-blue glass accent office
        ctx.fillStyle = '#5386a6';
        rctx.fillStyle = '#242424';
      } else {
        // Dark reflective curtain-wall glass pane
        const shade = Math.floor(42 + rand() * 32);
        const blue = shade + 24;
        ctx.fillStyle = `rgb(${shade}, ${shade + 10}, ${blue})`;
        // Low roughness for glossy sunset reflections (~0.14 -> grayscale ~36)
        rctx.fillStyle = '#242424';
      }

      ctx.fillRect(x, y, w, h);
      rctx.fillRect(x, y, w, h);

      // Subtle vertical glass sheen streak
      ctx.fillStyle = 'rgba(255, 220, 185, 0.08)';
      ctx.fillRect(x + 2, y, Math.max(2, w * 0.25), h);
    }
  }

  // Horizontal steel spandrels
  ctx.fillStyle = '#1e2433';
  for (let r = 0; r < rows; r++) {
    ctx.fillRect(0, r * cellH, size, 3);
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 3);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1, 3);
  roughnessMap.anisotropy = 4;

  return { map, roughnessMap };
}

export function generateEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const envGeo = new THREE.SphereGeometry(60, 24, 16);
  const envMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
    },
  });
  envScene.add(new THREE.Mesh(envGeo, envMat));

  // Warm ground bounce hemisphere inside env scene so undersides of metallic armor read cleanly
  const bounceGeo = new THREE.SphereGeometry(50, 16, 8, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45);
  const bounceMat = new THREE.MeshBasicMaterial({ color: 0x3b242c, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(bounceGeo, bounceMat));

  const target = pmrem.fromScene(envScene, 0.02);

  envGeo.dispose();
  envMat.dispose();
  bounceGeo.dispose();
  bounceMat.dispose();
  pmrem.dispose();

  return target.texture;
}

export class Environment {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;

  private readonly waterMat: THREE.ShaderMaterial;
  private readonly buildingInst: THREE.InstancedMesh;
  private readonly setbackInst: THREE.InstancedMesh;
  private readonly antennaInst: THREE.InstancedMesh;
  private readonly beaconInst: THREE.InstancedMesh;
  private readonly cloudInst: THREE.InstancedMesh;

  private readonly bridgeDeckInst: THREE.InstancedMesh;
  private readonly bridgePylonInst: THREE.InstancedMesh;
  private readonly bridgeTrussInst: THREE.InstancedMesh;
  private readonly bridgeLampInst: THREE.InstancedMesh;

  private readonly buildings: BuildingData[] = [];
  private readonly setbackIndices: number[] = [];
  private readonly antennaIndices: number[] = [];
  private readonly clouds: CloudData[] = [];
  private readonly bridges: BridgeObstacle[] = [];

  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyEuler = new THREE.Euler();
  private readonly dummyScale = new THREE.Vector3();
  private readonly dummyMat = new THREE.Matrix4();

  private elapsedTime = 0;
  private scrollTotal = 0;

  constructor(scene: THREE.Scene) {
    // Rich warm-purple exponential distance fog
    const fogColor = new THREE.Color(0x6c4b68);
    scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0017);
    scene.background = fogColor;

    // 1. Procedural golden-hour sunset sky dome
    const skyGeo = new THREE.SphereGeometry(1300, 40, 24);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: SUN_DIRECTION.clone() },
      },
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.group.add(skyDome);

    // 2. Warm directional sunlight (soft shadows with bias -0.0005)
    this.sunLight = new THREE.DirectionalLight(0xffb570, 2.9);
    this.sunLight.position.copy(SUN_DIRECTION).multiplyScalar(180);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -68;
    this.sunLight.shadow.camera.right = 68;
    this.sunLight.shadow.camera.top = 75;
    this.sunLight.shadow.camera.bottom = -40;
    this.sunLight.shadow.camera.near = 40;
    this.sunLight.shadow.camera.far = 340;
    this.sunLight.target.position.set(0, 12, -30);
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Cool blue-violet HemisphereLight fill
    this.hemiLight = new THREE.HemisphereLight(0x6e86d4, 0x5c363c, 0.98);
    scene.add(this.hemiLight);

    // 3. Shimmering reflective river canyon
    const waterGeo = new THREE.PlaneGeometry(108, 1560, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uScrollZ: { value: 0 },
        uSunDir: { value: SUN_DIRECTION.clone() },
        uFogColor: { value: fogColor.clone() },
        uFogDensity: { value: 0.0017 },
      },
    });
    const waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    waterMesh.position.set(0, 0, -560);
    this.group.add(waterMesh);

    // Waterfront embankment walls lining x = +-50
    const bankGeo = new THREE.BoxGeometry(14, 7.5, 1560);
    const bankMat = new THREE.MeshStandardMaterial({
      color: 0x3b3540,
      metalness: 0.35,
      roughness: 0.65,
    });
    const leftBank = new THREE.Mesh(bankGeo, bankMat);
    leftBank.position.set(-54, 1.5, -560);
    leftBank.receiveShadow = true;
    const rightBank = new THREE.Mesh(bankGeo, bankMat);
    rightBank.position.set(54, 1.5, -560);
    rightBank.receiveShadow = true;
    this.group.add(leftBank, rightBank);

    // Outer city ground shelf extending below skyscrapers
    const shelfGeo = new THREE.BoxGeometry(480, 4, 1560);
    const shelfMat = new THREE.MeshStandardMaterial({
      color: 0x2a2634,
      metalness: 0.15,
      roughness: 0.85,
    });
    const leftShelf = new THREE.Mesh(shelfGeo, shelfMat);
    leftShelf.position.set(-295, 2, -560);
    const rightShelf = new THREE.Mesh(shelfGeo, shelfMat);
    rightShelf.position.set(295, 2, -560);
    this.group.add(leftShelf, rightShelf);

    // 4. Instanced City Skyline
    const { map, roughnessMap } = createBuildingTextures();
    const buildingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map,
      roughnessMap,
      roughness: 1.0,
      metalness: 0.62,
    });

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    // Generate dense skyline flanking both riverbanks
    let rng = 987654;
    const rand = (): number => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 4294967296;
    };

    const buildingCount = 320;
    const tints = [
      new THREE.Color(0x9ca9c4),
      new THREE.Color(0x8896b3),
      new THREE.Color(0xc4a297),
      new THREE.Color(0x7c869e),
      new THREE.Color(0xb29086),
      new THREE.Color(0x8f9fb8),
    ];

    for (let i = 0; i < buildingCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const isInnerRow = i < 150;
      const baseDist = isInnerRow ? 59 + rand() * 34 : 98 + rand() * 145;
      const x = side * baseDist;
      const z = -WORLD_SPAN + WORLD_RECYCLE_Z + (i / buildingCount) * WORLD_SPAN + (rand() - 0.5) * 32;
      const w = isInnerRow ? 14 + rand() * 15 : 18 + rand() * 22;
      const d = isInnerRow ? 14 + rand() * 16 : 18 + rand() * 22;
      const h = isInnerRow ? 46 + rand() * 124 : 58 + rand() * 158;
      const hasSetback = rand() > 0.45;
      const setbackH = 8 + rand() * 26;
      const setbackScale = 0.52 + rand() * 0.24;
      const hasAntenna = rand() > 0.52;
      const antennaH = 12 + rand() * 28;

      this.buildings.push({ x, z, w, h, d, hasSetback, setbackH, setbackScale, hasAntenna, antennaH });
      if (hasSetback) this.setbackIndices.push(i);
      if (hasAntenna) this.antennaIndices.push(i);
    }

    this.buildingInst = new THREE.InstancedMesh(boxGeo, buildingMat, this.buildings.length);
    this.buildingInst.castShadow = true;
    this.buildingInst.receiveShadow = true;
    for (let i = 0; i < this.buildings.length; i++) {
      this.buildingInst.setColorAt(i, tints[Math.floor(rand() * tints.length)]);
    }
    this.buildingInst.instanceColor!.needsUpdate = true;
    this.group.add(this.buildingInst);

    this.setbackInst = new THREE.InstancedMesh(boxGeo, buildingMat, this.setbackIndices.length);
    this.setbackInst.castShadow = false;
    this.setbackInst.receiveShadow = true;
    for (let i = 0; i < this.setbackIndices.length; i++) {
      this.setbackInst.setColorAt(i, tints[Math.floor(rand() * tints.length)]);
    }
    this.setbackInst.instanceColor!.needsUpdate = true;
    this.group.add(this.setbackInst);

    // Rooftop antennas + HDR aviation beacon tips
    const antennaGeo = new THREE.CylinderGeometry(0.12, 0.55, 1, 5);
    const antennaMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f4e,
      metalness: 0.85,
      roughness: 0.35,
    });
    this.antennaInst = new THREE.InstancedMesh(antennaGeo, antennaMat, this.antennaIndices.length);
    this.group.add(this.antennaInst);

    const beaconGeo = new THREE.SphereGeometry(0.65, 6, 5);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 0.42, 0.28),
      toneMapped: false,
    });
    this.beaconInst = new THREE.InstancedMesh(beaconGeo, beaconMat, this.antennaIndices.length);
    this.group.add(this.beaconInst);

    // 5. Endless scrolling river bridges (InstancedMesh)
    const bridgeCount = 5;
    const bridgeSpacing = WORLD_SPAN / bridgeCount;
    const deckClearances = [19, 24, 17.5, 25.5, 21];
    for (let i = 0; i < bridgeCount; i++) {
      this.bridges.push({
        z: -240 - i * bridgeSpacing,
        deckY: deckClearances[i % deckClearances.length],
        halfDepth: 5.5,
        halfWidth: 52,
        passed: false,
      });
    }

    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x3f434e,
      metalness: 0.68,
      roughness: 0.38,
    });
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x8f8a88,
      metalness: 0.55,
      roughness: 0.42,
    });
    const trussMat = new THREE.MeshStandardMaterial({
      color: 0x525763,
      metalness: 0.78,
      roughness: 0.32,
    });
    const lampMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.55, 0.62),
      toneMapped: false,
    });

    this.bridgeDeckInst = new THREE.InstancedMesh(new THREE.BoxGeometry(106, 2.2, 11), deckMat, bridgeCount);
    this.bridgeDeckInst.castShadow = true;
    this.bridgeDeckInst.receiveShadow = true;

    this.bridgePylonInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.8, 52, 4.2), pylonMat, bridgeCount * 2);
    this.bridgePylonInst.castShadow = true;
    this.bridgePylonInst.receiveShadow = true;

    // 6 angled truss/cable struts per bridge (3 left, 3 right)
    this.bridgeTrussInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.65, 34, 0.65), trussMat, bridgeCount * 6);

    // 8 warm sodium-amber railing lamps per bridge
    this.bridgeLampInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 6, 5), lampMat, bridgeCount * 8);

    this.group.add(this.bridgeDeckInst, this.bridgePylonInst, this.bridgeTrussInst, this.bridgeLampInst);

    // 6. High-altitude sunset cumulus cloud layer (InstancedMesh)
    const cloudGeo = new THREE.IcosahedronGeometry(1, 1);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xf4c39b,
      emissive: 0x6e3b46,
      emissiveIntensity: 0.38,
      roughness: 0.92,
      metalness: 0.0,
    });
    const cloudCount = 180;
    for (let i = 0; i < cloudCount; i++) {
      const bankX = (rand() - 0.5) * 680;
      const bankY = 112 + rand() * 68;
      const bankZ = -WORLD_SPAN + WORLD_RECYCLE_Z + rand() * WORLD_SPAN;
      this.clouds.push({
        x: bankX,
        y: bankY,
        z: bankZ,
        sx: 22 + rand() * 44,
        sy: 5 + rand() * 11,
        sz: 16 + rand() * 34,
        rotY: rand() * Math.PI,
        rotZ: (rand() - 0.5) * 0.14,
      });
    }
    this.cloudInst = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
    this.group.add(this.cloudInst);

    scene.add(this.group);
    this.syncInstances();
  }

  public getBridges(): readonly BridgeObstacle[] {
    return this.bridges;
  }

  public resetBridgesPassed(): void {
    for (let i = 0; i < this.bridges.length; i++) {
      this.bridges[i].passed = false;
    }
  }

  public update(dt: number, forwardSpeed: number): void {
    this.elapsedTime += dt;
    const dz = forwardSpeed * dt;
    this.scrollTotal += dz;

    this.waterMat.uniforms.uTime.value = this.elapsedTime;
    this.waterMat.uniforms.uScrollZ.value = this.scrollTotal;

    // Scroll buildings
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      b.z += dz;
      if (b.z > WORLD_RECYCLE_Z) {
        b.z -= WORLD_SPAN;
      }
    }

    // Scroll bridges
    for (let i = 0; i < this.bridges.length; i++) {
      const br = this.bridges[i];
      br.z += dz;
      if (br.z > WORLD_RECYCLE_Z) {
        br.z -= WORLD_SPAN;
        br.passed = false;
      }
    }

    // Parallax high-altitude clouds
    const cloudDz = dz * 0.24;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.z += cloudDz;
      if (c.z > WORLD_RECYCLE_Z + 80) {
        c.z -= WORLD_SPAN;
      }
    }

    this.syncInstances();
  }

  private syncInstances(): void {
    const q = this.dummyQuat;
    const p = this.dummyPos;
    const s = this.dummyScale;
    const e = this.dummyEuler;
    const m = this.dummyMat;

    q.identity();

    // Primary towers
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      p.set(b.x, b.h * 0.5, b.z);
      s.set(b.w, b.h, b.d);
      m.compose(p, q, s);
      this.buildingInst.setMatrixAt(i, m);
    }
    this.buildingInst.instanceMatrix.needsUpdate = true;

    // Setbacks / crowns
    for (let i = 0; i < this.setbackIndices.length; i++) {
      const b = this.buildings[this.setbackIndices[i]];
      p.set(b.x, b.h + b.setbackH * 0.5, b.z);
      s.set(b.w * b.setbackScale, b.setbackH, b.d * b.setbackScale);
      m.compose(p, q, s);
      this.setbackInst.setMatrixAt(i, m);
    }
    this.setbackInst.instanceMatrix.needsUpdate = true;

    // Antennas + beacon tips
    for (let i = 0; i < this.antennaIndices.length; i++) {
      const b = this.buildings[this.antennaIndices[i]];
      const topY = b.h + (b.hasSetback ? b.setbackH : 0);
      p.set(b.x, topY + b.antennaH * 0.5, b.z);
      s.set(1, b.antennaH, 1);
      m.compose(p, q, s);
      this.antennaInst.setMatrixAt(i, m);

      p.set(b.x, topY + b.antennaH + 0.4, b.z);
      s.set(1, 1, 1);
      m.compose(p, q, s);
      this.beaconInst.setMatrixAt(i, m);
    }
    this.antennaInst.instanceMatrix.needsUpdate = true;
    this.beaconInst.instanceMatrix.needsUpdate = true;

    // Bridges
    let pIdx = 0;
    let tIdx = 0;
    let lIdx = 0;
    for (let i = 0; i < this.bridges.length; i++) {
      const br = this.bridges[i];

      q.identity();
      p.set(0, br.deckY, br.z);
      s.set(1, 1, 1);
      m.compose(p, q, s);
      this.bridgeDeckInst.setMatrixAt(i, m);

      // Left & right pylons
      for (const side of [-1, 1]) {
        p.set(side * 42.5, br.deckY + 6, br.z);
        m.compose(p, q, s);
        this.bridgePylonInst.setMatrixAt(pIdx++, m);

        // 3 diagonal suspension stays
        for (let k = 0; k < 3; k++) {
          const spanOffset = 10 + k * 11;
          const midX = side * (42.5 - spanOffset * 0.52);
          const midY = br.deckY + 14.5 - k * 1.4;
          const angle = side * (0.36 + k * 0.24);
          e.set(0, 0, angle);
          q.setFromEuler(e);
          p.set(midX, midY, br.z);
          s.set(1, 0.85 + k * 0.26, 1);
          m.compose(p, q, s);
          this.bridgeTrussInst.setMatrixAt(tIdx++, m);
        }
      }

      // 8 warm railing lamps along deck
      q.identity();
      s.set(1, 1, 1);
      for (let k = 0; k < 8; k++) {
        const lx = -35 + k * 10;
        p.set(lx, br.deckY + 2.1, br.z + 5.2);
        m.compose(p, q, s);
        this.bridgeLampInst.setMatrixAt(lIdx++, m);
      }
    }
    this.bridgeDeckInst.instanceMatrix.needsUpdate = true;
    this.bridgePylonInst.instanceMatrix.needsUpdate = true;
    this.bridgeTrussInst.instanceMatrix.needsUpdate = true;
    this.bridgeLampInst.instanceMatrix.needsUpdate = true;

    // Clouds
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      e.set(0, c.rotY, c.rotZ);
      q.setFromEuler(e);
      p.set(c.x, c.y, c.z);
      s.set(c.sx, c.sy, c.sz);
      m.compose(p, q, s);
      this.cloudInst.setMatrixAt(i, m);
    }
    this.cloudInst.instanceMatrix.needsUpdate = true;
  }
}
