import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  DesignerMaterialPreset,
  DesignerObjectSpec,
  DesignerShapeType,
  GalaxyPalette,
  GraphicsQuality,
  LightingPreset,
  ParticleFormation,
  RawHandData,
  StudioActionHandle,
  StudioHandTelemetry,
  StudioMode,
  StudioSettings,
} from '../types/studio';
import { fillParticleFormation } from './formations';
import { StudioGestureProcessor } from './handGesture3D';
import { studioSound } from './soundEffects';
import {
  createContactShadowTexture,
  createNebulaTexture,
  createSoftParticleTexture,
  createStudioFloorTexture,
} from './studioTextures';

interface StudioCanvasProps {
  mode: StudioMode;
  formation: ParticleFormation;
  objects: DesignerObjectSpec[];
  selectedObjectId: string | null;
  lightingPreset: LightingPreset;
  galaxyPalette: GalaxyPalette;
  galaxySpeed: number;
  drawColor: string;
  drawBrushSize: number;
  drawGlow: boolean;
  drawMirror: boolean;
  drawTool: 'draw' | 'orbit';
  settings: StudioSettings;
  mirrorCamera: boolean;
  rawHandsRef: React.MutableRefObject<RawHandData[]>;
  onSelectObject: (id: string | null) => void;
  onObjectTransformChange?: (id: string, pos: [number, number, number], rot: [number, number, number]) => void;
  onTelemetry: (telemetry: StudioHandTelemetry) => void;
}

const MAX_PARTICLES_BY_QUALITY: Record<GraphicsQuality, number> = {
  low: 2400,
  medium: 5600,
  high: 10500,
};

const MAX_GALAXY_STARS_BY_QUALITY: Record<GraphicsQuality, number> = {
  low: 2800,
  medium: 6500,
  high: 12000,
};

const PALETTES: Record<GalaxyPalette, { core: string; inner: string; outer: string; nebulaA: string; nebulaB: string }> = {
  cosmic: {
    core: '#f8fafc',
    inner: '#38bdf8',
    outer: '#8b5cf6',
    nebulaA: '#06b6d4',
    nebulaB: '#7c3aed',
  },
  amber: {
    core: '#fff7ed',
    inner: '#fbbf24',
    outer: '#6366f1',
    nebulaA: '#f59e0b',
    nebulaB: '#4f46e5',
  },
  aurora: {
    core: '#ecfeff',
    inner: '#10b981',
    outer: '#3b82f6',
    nebulaA: '#06b6d4',
    nebulaB: '#8b5cf6',
  },
};

// Reusable math temporaries (zero per-frame GC allocation)
const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v2 = new THREE.Vector2();
const _plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const _raycaster = new THREE.Raycaster();
const _colorTmp = new THREE.Color();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createDesignerGeometry(shape: DesignerShapeType): THREE.BufferGeometry {
  switch (shape) {
    case 'cube':
      return new THREE.BoxGeometry(1.45, 1.45, 1.45, 1, 1, 1);
    case 'sphere':
      return new THREE.SphereGeometry(0.95, 40, 32);
    case 'torus':
      return new THREE.TorusGeometry(0.85, 0.3, 24, 64);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.75, 0.75, 1.65, 36);
    case 'cone':
      return new THREE.ConeGeometry(0.9, 1.8, 36);
    case 'icosahedron':
      return new THREE.IcosahedronGeometry(0.98, 0);
    case 'dodecahedron':
      return new THREE.DodecahedronGeometry(0.95, 0);
    case 'torusKnot':
      return new THREE.TorusKnotGeometry(0.68, 0.22, 100, 16, 2, 3);
  }
}

function createDesignerMaterial(
  preset: DesignerMaterialPreset,
  colorHex: string,
  wireframe: boolean,
  isSoftwareGl: boolean
): THREE.Material {
  const color = new THREE.Color(colorHex);
  switch (preset) {
    case 'metallic':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.92,
        roughness: 0.18,
        clearcoat: 0.6,
        clearcoatRoughness: 0.12,
        wireframe,
      });
    case 'glass':
      return new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0.05,
        roughness: 0.06,
        transmission: isSoftwareGl ? 0 : 0.88,
        transparent: true,
        opacity: isSoftwareGl ? 0.45 : 1,
        ior: 1.52,
        thickness: 1.2,
        clearcoat: 1,
        wireframe,
      });
    case 'neon':
      return new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.85,
        roughness: 0.28,
        metalness: 0.25,
        wireframe,
      });
    case 'matte':
      return new THREE.MeshStandardMaterial({
        color,
        roughness: 0.88,
        metalness: 0.04,
        wireframe,
      });
    case 'studio':
    default:
      return new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.26,
        metalness: 0.14,
        clearcoat: 0.45,
        clearcoatRoughness: 0.18,
        wireframe,
      });
  }
}

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
}

export const StudioCanvas = forwardRef<StudioActionHandle, StudioCanvasProps>(function StudioCanvas(
  {
    mode,
    formation,
    objects,
    selectedObjectId,
    lightingPreset,
    galaxyPalette,
    galaxySpeed,
    drawColor,
    drawBrushSize,
    drawGlow,
    drawMirror,
    drawTool,
    settings,
    mirrorCamera,
    rawHandsRef,
    onSelectObject,
    onObjectTransformChange,
    onTelemetry,
  },
  ref
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Mirror latest React props into refs so the WebGL loop never recreates the renderer
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const formationRef = useRef(formation);
  formationRef.current = formation;
  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const selectedIdRef = useRef(selectedObjectId);
  selectedIdRef.current = selectedObjectId;
  const lightingRef = useRef(lightingPreset);
  lightingRef.current = lightingPreset;
  const galaxyPaletteRef = useRef(galaxyPalette);
  galaxyPaletteRef.current = galaxyPalette;
  const galaxySpeedRef = useRef(galaxySpeed);
  galaxySpeedRef.current = galaxySpeed;
  const drawColorRef = useRef(drawColor);
  drawColorRef.current = drawColor;
  const drawBrushSizeRef = useRef(drawBrushSize);
  drawBrushSizeRef.current = drawBrushSize;
  const drawGlowRef = useRef(drawGlow);
  drawGlowRef.current = drawGlow;
  const drawMirrorRef = useRef(drawMirror);
  drawMirrorRef.current = drawMirror;
  const drawToolRef = useRef(drawTool);
  drawToolRef.current = drawTool;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const mirrorRef = useRef(mirrorCamera);
  mirrorRef.current = mirrorCamera;
  const onSelectRef = useRef(onSelectObject);
  onSelectRef.current = onSelectObject;
  const onTransformRef = useRef(onObjectTransformChange);
  onTransformRef.current = onObjectTransformChange;
  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  // Imperative actions wired into the single WebGL lifecycle
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const burstSignalRef = useRef(0);
  const pausedRef = useRef(false);
  const resetObjSignalRef = useRef(0);
  const undoDrawSignalRef = useRef(0);
  const clearDrawSignalRef = useRef(0);
  const snapshotSignalRef = useRef(0);
  const designerMeshesRef = useRef<Map<string, THREE.Mesh>>(new Map());

  useImperativeHandle(ref, () => ({
    resetCamera: () => {
      const cam = cameraRef.current;
      const ctrl = controlsRef.current;
      if (!cam || !ctrl) return;
      if (modeRef.current === 'galaxy') {
        cam.position.set(0, 6.2, 11.8);
      } else if (modeRef.current === 'objects') {
        cam.position.set(0, 3.6, 8.6);
      } else if (modeRef.current === 'magic') {
        cam.position.set(0, 0.2, 7.6);
      } else if (modeRef.current === 'draw') {
        cam.position.set(0, 0.4, 7.8);
      } else {
        cam.position.set(0, 1.4, 8.8);
      }
      ctrl.target.set(0, 0, 0);
      ctrl.update();
    },
    resetSelectedObject: () => {
      resetObjSignalRef.current += 1;
    },
    triggerBurst: () => {
      burstSignalRef.current += 1;
      studioSound.playBurst(settingsRef.current.enableSound);
    },
    togglePause: () => {
      pausedRef.current = !pausedRef.current;
      studioSound.playToggle(settingsRef.current.enableSound, !pausedRef.current);
    },
    undoDrawStroke: () => {
      undoDrawSignalRef.current += 1;
      studioSound.playToggle(settingsRef.current.enableSound, false);
    },
    clearDrawing: () => {
      clearDrawSignalRef.current += 1;
      studioSound.playToggle(settingsRef.current.enableSound, false);
    },
    saveDrawingSnapshot: () => {
      snapshotSignalRef.current += 1;
      studioSound.playSelect(settingsRef.current.enableSound);
    },
  }));

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglError('WebGL is not available in this browser. Enable hardware acceleration or try Chrome/Edge.');
      return;
    }

    setWebglError(null);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, settingsRef.current.graphicsQuality === 'high' ? 2 : 1.5)
    );

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(300, container.clientHeight);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL graphics context was interrupted. Click Reload Canvas to recover.');
    };
    const handleContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef5fd');

    // Procedural RoomEnvironment for crisp PBR metals & glass reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 180);
    camera.position.set(0, 1.4, 8.8);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 2.6;
    controls.maxDistance = 28;
    controlsRef.current = controls;

    // 3-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight('#e0f2fe', '#cbd5e1', 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff8eb', 1.65);
    keyLight.position.set(6, 9, 7);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 30;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 0.72);
    rimLight.position.set(-7, 4, -6);
    scene.add(rimLight);

    // Procedural textures (zero 404s)
    const particleTex = createSoftParticleTexture(128);
    const nebulaTex = createNebulaTexture(256);
    const shadowTex = createContactShadowTexture(256);
    const floorTex = createStudioFloorTexture(renderer.capabilities.getMaxAnisotropy(), 512);

    // Shared group containers for the 5 studio modes
    const particlesGroup = new THREE.Group();
    const objectsGroup = new THREE.Group();
    const galaxyGroup = new THREE.Group();
    const magicGroup = new THREE.Group();
    const drawGroup = new THREE.Group();
    scene.add(particlesGroup, objectsGroup, galaxyGroup, magicGroup, drawGroup);

    // ------------------------------------------------------------------
    // 1. PARTICLE ART MODE
    // ------------------------------------------------------------------
    const MAX_P = MAX_PARTICLES_BY_QUALITY.high;
    const pPositions = new Float32Array(MAX_P * 3);
    const pTargets = new Float32Array(MAX_P * 3);
    const pColors = new Float32Array(MAX_P * 3);
    const pTargetColors = new Float32Array(MAX_P * 3);
    const pVelocities = new Float32Array(MAX_P * 3);

    fillParticleFormation(formationRef.current, MAX_P, pTargets, pTargetColors);
    pPositions.set(pTargets);
    pColors.set(pTargetColors);

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(pColors, 3));

    const pMat = new THREE.PointsMaterial({
      size: 0.14,
      map: particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const particlePoints = new THREE.Points(pGeo, pMat);
    particlesGroup.add(particlePoints);

    // Subtle hand-attractor orb in Particle Art mode
    const attractorMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 20, 16),
      new THREE.MeshBasicMaterial({ color: '#06b6d4', transparent: true, opacity: 0.72 })
    );
    attractorMesh.visible = false;
    particlesGroup.add(attractorMesh);

    const attractorHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 32),
      new THREE.MeshBasicMaterial({ color: '#8b5cf6', side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
    );
    attractorHalo.visible = false;
    particlesGroup.add(attractorHalo);

    let lastFormation: ParticleFormation = formationRef.current;

    // ------------------------------------------------------------------
    // 2. 3D OBJECT DESIGNER MODE
    // ------------------------------------------------------------------
    const floorGeo = new THREE.PlaneGeometry(34, 34);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -1.65;
    floorMesh.receiveShadow = true;
    objectsGroup.add(floorMesh);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(9.5, 9.5),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.42,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.63;
    objectsGroup.add(shadowPlane);

    const selectRing = new THREE.Mesh(
      new THREE.RingGeometry(1.18, 1.32, 48),
      new THREE.MeshBasicMaterial({
        color: '#0284c7',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
      })
    );
    selectRing.rotation.x = -Math.PI / 2;
    selectRing.position.y = -1.62;
    selectRing.visible = false;
    objectsGroup.add(selectRing);

    const pointerCursor3D = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#06b6d4', transparent: true, opacity: 0.85 })
    );
    pointerCursor3D.visible = false;
    objectsGroup.add(pointerCursor3D);

    const meshMap = designerMeshesRef.current;
    meshMap.clear();
    const specSignatureMap = new Map<string, string>();
    let grabbingObjId: string | null = null;
    let lastSelectedIdSynced: string | null = null;

    function syncDesignerObjects(): void {
      const specs = objectsRef.current;
      const aliveIds = new Set(specs.map((s) => s.id));

      // Remove deleted objects & dispose GPU buffers
      for (const [id, mesh] of meshMap.entries()) {
        if (!aliveIds.has(id)) {
          objectsGroup.remove(mesh);
          disposeObject3D(mesh);
          meshMap.delete(id);
          specSignatureMap.delete(id);
          if (grabbingObjId === id) grabbingObjId = null;
        }
      }

      // Add or update objects
      for (const spec of specs) {
        const sig = `${spec.shape}|${spec.color}|${spec.material}|${spec.wireframe}`;
        let mesh = meshMap.get(spec.id);

        if (!mesh) {
          const geo = createDesignerGeometry(spec.shape);
          const mat = createDesignerMaterial(spec.material, spec.color, spec.wireframe, isSoftwareGl);
          mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = true;
          mesh.userData.objectId = spec.id;
          mesh.position.set(spec.position[0], spec.position[1], spec.position[2]);
          mesh.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);
          mesh.scale.setScalar(spec.scale);
          objectsGroup.add(mesh);
          meshMap.set(spec.id, mesh);
          specSignatureMap.set(spec.id, sig);
        } else if (specSignatureMap.get(spec.id) !== sig) {
          const prevSig = specSignatureMap.get(spec.id) || '';
          const prevShape = prevSig.split('|')[0];
          if (prevShape !== spec.shape) {
            mesh.geometry.dispose();
            mesh.geometry = createDesignerGeometry(spec.shape);
          }
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material.dispose();
          }
          mesh.material = createDesignerMaterial(spec.material, spec.color, spec.wireframe, isSoftwareGl);
          specSignatureMap.set(spec.id, sig);
        }

        // Smooth scale sync when not grabbed
        const targetScale = spec.scale;
        mesh.scale.setScalar(THREE.MathUtils.lerp(mesh.scale.x, targetScale, 0.25));
      }
    }

    // ------------------------------------------------------------------
    // 3. 3D GALAXY EXPLORER MODE
    // ------------------------------------------------------------------
    const MAX_G = MAX_GALAXY_STARS_BY_QUALITY.high;
    const gPos = new Float32Array(MAX_G * 3);
    const gCol = new Float32Array(MAX_G * 3);
    const gBaseRadius = new Float32Array(MAX_G);
    const gBaseAngle = new Float32Array(MAX_G);
    const gBaseY = new Float32Array(MAX_G);

    const gCoreColor = new THREE.Color();
    const gInnerColor = new THREE.Color();
    const gOuterColor = new THREE.Color();

    function populateGalaxy(paletteKey: GalaxyPalette): void {
      const pal = PALETTES[paletteKey];
      gCoreColor.set(pal.core);
      gInnerColor.set(pal.inner);
      gOuterColor.set(pal.outer);
      const branches = 5;
      const maxRadius = 9.2;

      for (let i = 0; i < MAX_G; i++) {
        const i3 = i * 3;
        const isHalo = i % 8 === 0;
        const r = isHalo
          ? Math.pow(Math.random(), 0.45) * 18
          : Math.pow(Math.random(), 1.35) * maxRadius;
        const branchAngle = ((i % branches) / branches) * Math.PI * 2;
        const spin = r * 1.18;
        const spreadFactor = isHalo ? 2.4 : 0.16 + r * 0.18;

        const rx = (Math.random() - 0.5) * 2 * spreadFactor * Math.random();
        const ry = (Math.random() - 0.5) * (isHalo ? 7.5 : 1.0 * Math.exp(-r * 0.35) + 0.18);
        const rz = (Math.random() - 0.5) * 2 * spreadFactor * Math.random();

        const x = Math.cos(branchAngle + spin) * r + rx;
        const z = Math.sin(branchAngle + spin) * r + rz;
        gPos[i3] = x;
        gPos[i3 + 1] = ry;
        gPos[i3 + 2] = z;
        gBaseRadius[i] = r;
        gBaseAngle[i] = Math.atan2(z, x);
        gBaseY[i] = ry;

        const ratio = Math.min(1, r / maxRadius);
        if (ratio < 0.25) {
          _colorTmp.copy(gCoreColor).lerp(gInnerColor, ratio / 0.25);
        } else {
          _colorTmp.copy(gInnerColor).lerp(gOuterColor, (ratio - 0.25) / 0.75);
        }
        gCol[i3] = _colorTmp.r;
        gCol[i3 + 1] = _colorTmp.g;
        gCol[i3 + 2] = _colorTmp.b;
      }

      gGeo.attributes.position.needsUpdate = true;
      gGeo.attributes.color.needsUpdate = true;
    }

    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
    gGeo.setAttribute('color', new THREE.BufferAttribute(gCol, 3));
    const gMat = new THREE.PointsMaterial({
      size: 0.14,
      map: particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const galaxyPoints = new THREE.Points(gGeo, gMat);
    galaxyGroup.add(galaxyPoints);

    // Central glowing core sprite
    const coreMat = new THREE.SpriteMaterial({
      map: particleTex,
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const coreSprite = new THREE.Sprite(coreMat);
    coreSprite.scale.set(3.4, 3.4, 1);
    galaxyGroup.add(coreSprite);

    // Nebula cloud sprites
    const nebulaSprites: THREE.Sprite[] = [];
    for (let i = 0; i < 14; i++) {
      const nMat = new THREE.SpriteMaterial({
        map: nebulaTex,
        color: i % 2 === 0 ? PALETTES[galaxyPaletteRef.current].nebulaA : PALETTES[galaxyPaletteRef.current].nebulaB,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sp = new THREE.Sprite(nMat);
      const a = (i / 14) * Math.PI * 2;
      const dist = 1.4 + (i % 4) * 1.35;
      sp.position.set(Math.cos(a) * dist, (Math.random() - 0.5) * 0.65, Math.sin(a) * dist);
      const sc = 3.2 + (i % 3) * 1.6;
      sp.scale.set(sc, sc * 0.65, 1);
      galaxyGroup.add(sp);
      nebulaSprites.push(sp);
    }

    let lastPalette: GalaxyPalette = galaxyPaletteRef.current;
    populateGalaxy(lastPalette);

    // ------------------------------------------------------------------
    // 4. MAGIC GESTURE ART MODE
    // ------------------------------------------------------------------
    const magicLight = new THREE.PointLight('#38bdf8', 5.5, 14, 1.5);
    magicGroup.add(magicLight);
    const magicLight2 = new THREE.PointLight('#a855f7', 4.0, 12, 1.6);
    magicGroup.add(magicLight2);

    // Subtle geometric studio frame inside Magic mode so lighting has depth
    const guideRing1 = new THREE.Mesh(
      new THREE.TorusGeometry(2.6, 0.018, 12, 96),
      new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.8 })
    );
    guideRing1.rotation.x = Math.PI * 0.38;
    magicGroup.add(guideRing1);

    const guideRing2 = new THREE.Mesh(
      new THREE.TorusGeometry(3.4, 0.014, 12, 96),
      new THREE.MeshStandardMaterial({ color: '#a855f7', emissive: '#7c3aed', emissiveIntensity: 0.3, roughness: 0.3, metalness: 0.8 })
    );
    guideRing2.rotation.y = Math.PI * 0.25;
    guideRing2.rotation.x = -Math.PI * 0.22;
    magicGroup.add(guideRing2);

    // Ambient firefly particles
    const FIREFLY_COUNT = 220;
    const ffPos = new Float32Array(FIREFLY_COUNT * 3);
    const ffCol = new Float32Array(FIREFLY_COUNT * 3);
    const ffPhase = new Float32Array(FIREFLY_COUNT);
    const ffPalette = ['#38bdf8', '#a855f7', '#22d3ee', '#f472b6'];
    for (let i = 0; i < FIREFLY_COUNT; i++) {
      ffPos[i * 3] = (Math.random() - 0.5) * 11;
      ffPos[i * 3 + 1] = (Math.random() - 0.5) * 6.5;
      ffPos[i * 3 + 2] = (Math.random() - 0.5) * 6;
      ffPhase[i] = Math.random() * Math.PI * 2;
      _colorTmp.set(ffPalette[i % ffPalette.length]);
      ffCol[i * 3] = _colorTmp.r;
      ffCol[i * 3 + 1] = _colorTmp.g;
      ffCol[i * 3 + 2] = _colorTmp.b;
    }
    const ffGeo = new THREE.BufferGeometry();
    ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
    ffGeo.setAttribute('color', new THREE.BufferAttribute(ffCol, 3));
    const ffPoints = new THREE.Points(
      ffGeo,
      new THREE.PointsMaterial({
        size: 0.16,
        map: particleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    magicGroup.add(ffPoints);

    // Dynamic glowing particle trails & explosions pool
    const TRAIL_MAX = 1400;
    const trPos = new Float32Array(TRAIL_MAX * 3);
    const trVel = new Float32Array(TRAIL_MAX * 3);
    const trCol = new Float32Array(TRAIL_MAX * 3);
    const trLife = new Float32Array(TRAIL_MAX);
    let trCursor = 0;
    const trGeo = new THREE.BufferGeometry();
    trGeo.setAttribute('position', new THREE.BufferAttribute(trPos, 3));
    trGeo.setAttribute('color', new THREE.BufferAttribute(trCol, 3));
    const trPoints = new THREE.Points(
      trGeo,
      new THREE.PointsMaterial({
        size: 0.24,
        map: particleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    magicGroup.add(trPoints);

    function spawnTrailParticle(x: number, y: number, z: number, vx: number, vy: number, vz: number, colorHex: string, life = 1.0): void {
      const idx = trCursor % TRAIL_MAX;
      trCursor += 1;
      const i3 = idx * 3;
      trPos[i3] = x;
      trPos[i3 + 1] = y;
      trPos[i3 + 2] = z;
      trVel[i3] = vx;
      trVel[i3 + 1] = vy;
      trVel[i3 + 2] = vz;
      _colorTmp.set(colorHex);
      trCol[i3] = _colorTmp.r;
      trCol[i3 + 1] = _colorTmp.g;
      trCol[i3 + 2] = _colorTmp.b;
      trLife[idx] = life;
    }

    function spawnBurstAt(x: number, y: number, z: number, amount = 75): void {
      for (let i = 0; i < amount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const speed = 1.6 + Math.random() * 4.2;
        spawnTrailParticle(
          x,
          y,
          z,
          Math.sin(phi) * Math.cos(theta) * speed,
          Math.cos(phi) * speed,
          Math.sin(phi) * Math.sin(theta) * speed,
          ffPalette[i % ffPalette.length],
          1.25
        );
      }
      spawnEnergyWave(x, y, z, ffPalette[Math.floor(Math.random() * ffPalette.length)]);
    }

    // Neon ribbons following up to 2 primary fingertips
    const RIBBON_LEN = 32;
    const ribbons = [0, 1].map((idx) => {
      const arr = new Float32Array(RIBBON_LEN * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const mat = new THREE.LineBasicMaterial({
        color: idx === 0 ? '#22d3ee' : '#c084fc',
        transparent: true,
        opacity: 0.9,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      magicGroup.add(line);
      return { arr, geo, line, active: false };
    });

    // Expanding 3D energy wave rings
    const waveRings = Array.from({ length: 6 }, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.4, 48), mat);
      mesh.visible = false;
      magicGroup.add(mesh);
      return { mesh, mat, age: 10, maxAge: 1.35 };
    });
    let waveCursor = 0;

    function spawnEnergyWave(x: number, y: number, z: number, colorHex: string): void {
      const ring = waveRings[waveCursor % waveRings.length];
      waveCursor += 1;
      ring.mesh.position.set(x, y, z);
      ring.mesh.scale.setScalar(0.5);
      ring.mesh.visible = true;
      ring.mat.color.set(colorHex);
      ring.mat.opacity = 0.85;
      ring.age = 0;
    }

    // ------------------------------------------------------------------
    // 5. 3D AIR DRAWING MODE (persistent smooth TubeGeometry strokes)
    // ------------------------------------------------------------------
    const drawGrid = new THREE.GridHelper(18, 18, '#38bdf8', '#1e293b');
    drawGrid.position.y = -2.4;
    drawGroup.add(drawGrid);

    const drawCanvasFrame = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-4.4, -2.1, 0),
        new THREE.Vector3(4.4, -2.1, 0),
        new THREE.Vector3(4.4, 2.3, 0),
        new THREE.Vector3(-4.4, 2.3, 0),
      ]),
      new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.22 })
    );
    drawGroup.add(drawCanvasFrame);

    const drawStrokesContainer = new THREE.Group();
    drawGroup.add(drawStrokesContainer);

    const drawNibMat = new THREE.MeshBasicMaterial({ color: drawColorRef.current });
    const drawNib = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), drawNibMat);
    drawNib.visible = false;
    drawGroup.add(drawNib);

    const drawNibRingMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
    });
    const drawNibRing = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.21, 24), drawNibRingMat);
    drawNibRing.visible = false;
    drawGroup.add(drawNibRing);

    interface ActiveStroke {
      points: THREE.Vector3[];
      group: THREE.Group;
      color: string;
      radius: number;
      glow: boolean;
      mirror: boolean;
    }

    const completedStrokes: THREE.Group[] = [];
    let activeStroke: ActiveStroke | null = null;
    const MAX_STROKE_POINTS = 220;

    function createStrokeMaterial(colorHex: string, glow: boolean): THREE.Material {
      const color = new THREE.Color(colorHex);
      if (glow) {
        return new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.9,
          roughness: 0.22,
          metalness: 0.15,
        });
      }
      return new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.3,
        metalness: 0.1,
        clearcoat: 0.4,
      });
    }

    function rebuildStrokeMeshes(stroke: ActiveStroke): void {
      // Clear previous meshes for this active stroke and dispose buffers cleanly
      while (stroke.group.children.length > 0) {
        const child = stroke.group.children[0];
        stroke.group.remove(child);
        disposeObject3D(child);
      }

      if (stroke.points.length === 0) return;

      const mat = createStrokeMaterial(stroke.color, stroke.glow);
      if (stroke.points.length === 1) {
        const dotGeo = new THREE.SphereGeometry(stroke.radius, 10, 8);
        const dot = new THREE.Mesh(dotGeo, mat);
        dot.position.copy(stroke.points[0]);
        stroke.group.add(dot);
        if (stroke.mirror) {
          const dotM = new THREE.Mesh(dotGeo.clone(), mat.clone());
          dotM.position.set(-stroke.points[0].x, stroke.points[0].y, stroke.points[0].z);
          stroke.group.add(dotM);
        }
        return;
      }

      const curve = new THREE.CatmullRomCurve3(stroke.points);
      const tubularSegs = Math.min(180, Math.max(8, stroke.points.length * 2));
      const radialSegs = settingsRef.current.graphicsQuality === 'high' ? 8 : 6;
      const tubeGeo = new THREE.TubeGeometry(curve, tubularSegs, stroke.radius, radialSegs, false);
      const mainMesh = new THREE.Mesh(tubeGeo, mat);
      stroke.group.add(mainMesh);

      // Rounded start/end caps
      const capGeo = new THREE.SphereGeometry(stroke.radius, 8, 6);
      const startCap = new THREE.Mesh(capGeo, mat.clone());
      startCap.position.copy(stroke.points[0]);
      const endCap = new THREE.Mesh(capGeo.clone(), mat.clone());
      endCap.position.copy(stroke.points[stroke.points.length - 1]);
      stroke.group.add(startCap, endCap);

      if (stroke.mirror) {
        const mirrorPoints = stroke.points.map((p) => new THREE.Vector3(-p.x, p.y, p.z));
        const mirrorCurve = new THREE.CatmullRomCurve3(mirrorPoints);
        const mirrorGeo = new THREE.TubeGeometry(
          mirrorCurve,
          tubularSegs,
          stroke.radius,
          radialSegs,
          false
        );
        const mirrorMesh = new THREE.Mesh(mirrorGeo, mat.clone());
        const mStart = new THREE.Mesh(capGeo.clone(), mat.clone());
        mStart.position.copy(mirrorPoints[0]);
        const mEnd = new THREE.Mesh(capGeo.clone(), mat.clone());
        mEnd.position.copy(mirrorPoints[mirrorPoints.length - 1]);
        stroke.group.add(mirrorMesh, mStart, mEnd);
      }
    }

    function beginDrawStroke(x: number, y: number, z: number): void {
      const group = new THREE.Group();
      drawStrokesContainer.add(group);
      activeStroke = {
        points: [new THREE.Vector3(x, y, z)],
        group,
        color: drawColorRef.current,
        radius: drawBrushSizeRef.current,
        glow: drawGlowRef.current,
        mirror: drawMirrorRef.current,
      };
      rebuildStrokeMeshes(activeStroke);
    }

    function appendDrawPoint(x: number, y: number, z: number): void {
      if (!activeStroke) {
        beginDrawStroke(x, y, z);
        return;
      }
      const last = activeStroke.points[activeStroke.points.length - 1];
      const dist = Math.hypot(x - last.x, y - last.y, z - last.z);
      if (dist < 0.055) return;
      if (activeStroke.points.length >= MAX_STROKE_POINTS) {
        endDrawStroke();
        beginDrawStroke(x, y, z);
        return;
      }
      activeStroke.points.push(new THREE.Vector3(x, y, z));
      rebuildStrokeMeshes(activeStroke);
    }

    function endDrawStroke(): void {
      if (!activeStroke) return;
      if (activeStroke.points.length > 0) {
        completedStrokes.push(activeStroke.group);
      } else {
        drawStrokesContainer.remove(activeStroke.group);
        disposeObject3D(activeStroke.group);
      }
      activeStroke = null;
    }

    // ------------------------------------------------------------------
    // Mouse & keyboard fallback inside canvas
    // ------------------------------------------------------------------
    let mouseNdcX = 0;
    let mouseNdcY = 0;
    let mouseActive = false;
    let mouseDown = false;
    let lastMouseBurstMs = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      mouseActive = true;

      if (modeRef.current === 'magic') {
        _v2.set(mouseNdcX, mouseNdcY);
        _raycaster.setFromCamera(_v2, camera);
        if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
          const count = mouseDown ? 5 : 2;
          for (let i = 0; i < count; i++) {
            spawnTrailParticle(
              _v3A.x + (Math.random() - 0.5) * 0.14,
              _v3A.y + (Math.random() - 0.5) * 0.14,
              _v3A.z + (Math.random() - 0.5) * 0.1,
              (Math.random() - 0.5) * 0.7,
              (Math.random() - 0.5) * 0.7,
              (Math.random() - 0.5) * 0.5,
              ffPalette[(trCursor + i) % ffPalette.length],
              0.9
            );
          }
        }
      } else if (modeRef.current === 'draw' && mouseDown && drawToolRef.current === 'draw') {
        _v2.set(mouseNdcX, mouseNdcY);
        _raycaster.setFromCamera(_v2, camera);
        if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
          drawStrokesContainer.worldToLocal(_v3A);
          appendDrawPoint(_v3A.x, _v3A.y, _v3A.z);
        }
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      mouseDown = e.button === 0;
      const rect = renderer.domElement.getBoundingClientRect();
      _v2.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );

      if (modeRef.current === 'objects') {
        _raycaster.setFromCamera(_v2, camera);
        const meshes = Array.from(meshMap.values());
        const hits = _raycaster.intersectObjects(meshes, false);
        if (hits.length > 0) {
          const hitId = hits[0].object.userData.objectId as string | undefined;
          if (hitId) {
            onSelectRef.current(hitId);
            studioSound.playSelect(settingsRef.current.enableSound);
          }
        }
      } else if (modeRef.current === 'magic') {
        const now = performance.now();
        if (now - lastMouseBurstMs > 180) {
          lastMouseBurstMs = now;
          _raycaster.setFromCamera(_v2, camera);
          if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
            spawnBurstAt(_v3A.x, _v3A.y, _v3A.z, 65);
            studioSound.playBurst(settingsRef.current.enableSound);
          }
        }
      } else if (modeRef.current === 'particles') {
        burstSignalRef.current += 1;
        studioSound.playBurst(settingsRef.current.enableSound);
      } else if (modeRef.current === 'draw' && e.button === 0 && drawToolRef.current === 'draw') {
        _raycaster.setFromCamera(_v2, camera);
        if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
          drawStrokesContainer.worldToLocal(_v3A);
          beginDrawStroke(_v3A.x, _v3A.y, _v3A.z);
        }
      }
    };

    const handlePointerUp = () => {
      mouseDown = false;
      if (modeRef.current === 'draw') {
        endDrawStroke();
      }
    };

    const handlePointerLeave = () => {
      mouseActive = false;
      mouseDown = false;
      if (modeRef.current === 'draw') {
        endDrawStroke();
      }
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);

    // Responsive resize observer
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(300, Math.floor(entry.contentRect.width));
      const h = Math.max(260, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      if (!isSoftwareGl) {
        renderer.setPixelRatio(
          Math.min(window.devicePixelRatio, settingsRef.current.graphicsQuality === 'high' ? 2 : 1.5)
        );
      }
    });
    resizeObserver.observe(container);

    // Mode visual configuration helper
    let lastMode: StudioMode | null = null;
    function applyModeEnvironment(activeMode: StudioMode): void {
      particlesGroup.visible = activeMode === 'particles';
      objectsGroup.visible = activeMode === 'objects';
      galaxyGroup.visible = activeMode === 'galaxy';
      magicGroup.visible = activeMode === 'magic';
      drawGroup.visible = activeMode === 'draw';

      if (activeMode === 'galaxy' || activeMode === 'magic' || activeMode === 'particles' || activeMode === 'draw') {
        const bgHex =
          activeMode === 'galaxy'
            ? '#050814'
            : activeMode === 'draw'
            ? '#081021'
            : activeMode === 'magic'
            ? '#080e1f'
            : '#091124';
        scene.background = new THREE.Color(bgHex);
        scene.fog = new THREE.FogExp2(bgHex, activeMode === 'galaxy' ? 0.018 : activeMode === 'draw' ? 0.022 : 0.028);
      } else {
        scene.background = new THREE.Color('#eef5fd');
        scene.fog = new THREE.Fog('#eef5fd', 15, 34);
      }

      if (activeMode === 'galaxy') {
        camera.position.set(0, 6.2, 11.8);
      } else if (activeMode === 'objects') {
        camera.position.set(0, 3.6, 8.6);
      } else if (activeMode === 'magic') {
        camera.position.set(0, 0.2, 7.6);
      } else if (activeMode === 'draw') {
        camera.position.set(0, 0.4, 7.8);
      } else {
        camera.position.set(0, 1.4, 8.8);
      }
      controls.target.set(0, 0, 0);
      controls.update();
    }

    function applyLightingPreset(preset: LightingPreset): void {
      if (preset === 'cool') {
        hemiLight.color.set('#dbeafe');
        hemiLight.groundColor.set('#94a3b8');
        hemiLight.intensity = 1.05;
        keyLight.color.set('#e0f2fe');
        keyLight.intensity = 1.45;
        rimLight.color.set('#8b5cf6');
        rimLight.intensity = 1.0;
      } else if (preset === 'dramatic') {
        hemiLight.color.set('#cbd5e1');
        hemiLight.groundColor.set('#334155');
        hemiLight.intensity = 0.45;
        keyLight.color.set('#fff1db');
        keyLight.intensity = 2.1;
        rimLight.color.set('#22d3ee');
        rimLight.intensity = 1.25;
      } else {
        hemiLight.color.set('#e0f2fe');
        hemiLight.groundColor.set('#cbd5e1');
        hemiLight.intensity = 0.95;
        keyLight.color.set('#fff8eb');
        keyLight.intensity = 1.65;
        rimLight.color.set('#38bdf8');
        rimLight.intensity = 0.72;
      }
    }

    applyModeEnvironment(modeRef.current);
    lastMode = modeRef.current;

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Main loop + Software WebGL pacing
    const gestureProcessor = new StudioGestureProcessor();
    let frameId = 0;
    let disposed = false;
    let lastTimeMs = performance.now();
    let lastTelemetryPushMs = 0;
    let fpsFrames = 0;
    let fpsTimerMs = performance.now();
    let measuredFps = 0;
    let adaptiveFactor = 1.0;
    let lastBurstHandled = 0;
    let lastResetObjHandled = 0;
    let lastUndoDrawHandled = 0;
    let lastClearDrawHandled = 0;
    let lastSnapshotHandled = 0;
    let elapsed = 0;
    let particleBurstEnergy = 0;
    let lastLighting: LightingPreset = lightingRef.current;
    let lastQuality: GraphicsQuality = settingsRef.current.graphicsQuality;
    let lastHandPointMs = 0;
    let lastHandBurstMs = 0;
    let lastGalaxyPauseMs = 0;
    let openPalmTriggeredThisHold = false;
    let lastHandPinchDrawMs = 0;

    function afterDraw(cb: () => void): void {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick(): void {
      if (disposed) return;

      const nowMs = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
      lastTimeMs = nowMs;

      const cfg = settingsRef.current;
      const activeMode = modeRef.current;
      const speedMult = pausedRef.current ? 0 : cfg.animationSpeed;
      elapsed += dt * speedMult;

      // Measure real FPS once every ~500ms
      fpsFrames += 1;
      if (nowMs - fpsTimerMs >= 500) {
        measuredFps = Math.round((fpsFrames * 1000) / (nowMs - fpsTimerMs));
        fpsFrames = 0;
        fpsTimerMs = nowMs;

        // Auto-throttle particle density gently if FPS dips below 24 on modest PCs
        if (!isSoftwareGl && measuredFps > 0 && measuredFps < 24 && adaptiveFactor > 0.45) {
          adaptiveFactor = Math.max(0.45, adaptiveFactor - 0.12);
        } else if (measuredFps >= 42 && adaptiveFactor < 1.0) {
          adaptiveFactor = Math.min(1.0, adaptiveFactor + 0.06);
        }
      }

      if (cfg.graphicsQuality !== lastQuality) {
        lastQuality = cfg.graphicsQuality;
        if (!isSoftwareGl) {
          renderer.setPixelRatio(
            Math.min(window.devicePixelRatio, lastQuality === 'high' ? 2 : 1.5)
          );
        }
      }

      if (activeMode !== lastMode) {
        if (lastMode === 'draw') {
          endDrawStroke();
        }
        lastMode = activeMode;
        applyModeEnvironment(activeMode);
        gestureProcessor.reset();
        grabbingObjId = null;
      }

      // Allow left-drag to draw in Draw tool mode without orbiting away
      controls.enableRotate = !(activeMode === 'draw' && drawToolRef.current === 'draw');

      if (lightingRef.current !== lastLighting) {
        lastLighting = lightingRef.current;
        applyLightingPreset(lastLighting);
      }

      // Process real two-hand MediaPipe frame with dt-independent adaptive smoothing
      const handFrame = gestureProcessor.process(
        rawHandsRef.current,
        cfg,
        mirrorRef.current,
        dt
      );

      // Handle burst / reset triggers from buttons or keyboard
      if (burstSignalRef.current !== lastBurstHandled) {
        lastBurstHandled = burstSignalRef.current;
        if (activeMode === 'particles') {
          particleBurstEnergy = 1.0;
        } else if (activeMode === 'magic') {
          spawnBurstAt(0, 0, 0, 100);
        }
      }

      let activeParticleCount = 0;

      // ----------------------------------------------------------------
      // UPDATE: PARTICLE ART
      // ----------------------------------------------------------------
      if (activeMode === 'particles') {
        if (formationRef.current !== lastFormation) {
          lastFormation = formationRef.current;
          fillParticleFormation(lastFormation, MAX_P, pTargets, pTargetColors);
          studioSound.playToggle(cfg.enableSound, true);
        }

        const qualityCap = MAX_PARTICLES_BY_QUALITY[cfg.graphicsQuality];
        const drawCount = Math.max(
          800,
          Math.min(MAX_P, Math.round(qualityCap * cfg.particleDensity * adaptiveFactor))
        );
        pGeo.setDrawRange(0, drawCount);
        activeParticleCount = drawCount;

        // Determine interaction point (hand or mouse fallback)
        let interactX = 0;
        let interactY = 0;
        let interactZ = 0;
        let hasInteract = false;

        if (handFrame.handsDetected > 0) {
          interactX = handFrame.primaryWorldX * 4.2;
          interactY = handFrame.primaryWorldY * 3.0;
          interactZ = 0;
          hasInteract = true;
          attractorMesh.visible = true;
          attractorHalo.visible = true;
          attractorMesh.position.set(interactX, interactY, interactZ);
          attractorHalo.position.set(interactX, interactY, interactZ);
          attractorHalo.lookAt(camera.position);
          const sc = handFrame.gesture === 'pinch' ? 1.55 : handFrame.gesture === 'open-palm' ? 1.25 : 0.9;
          attractorHalo.scale.setScalar(sc);
        } else if (mouseActive) {
          _v2.set(mouseNdcX, mouseNdcY);
          _raycaster.setFromCamera(_v2, camera);
          if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
            interactX = _v3A.x;
            interactY = _v3A.y;
            hasInteract = true;
          }
          attractorMesh.visible = false;
          attractorHalo.visible = false;
        } else {
          attractorMesh.visible = false;
          attractorHalo.visible = false;
        }

        if (handFrame.pinchJustStarted && activeMode === 'particles' && nowMs - lastHandBurstMs > 750) {
          lastHandBurstMs = nowMs;
          particleBurstEnergy = 0.65;
          studioSound.playBurst(cfg.enableSound);
        }

        particleBurstEnergy = Math.max(0, particleBurstEnergy - dt * 1.4);
        const expand = handFrame.expansionFactor * (1 + particleBurstEnergy * 0.65);
        const isAttract = handFrame.gesture === 'pinch' || (mouseDown && mouseActive);
        const isCompress = handFrame.gesture === 'fist' || handFrame.gesture === 'two-hand-compress';
        const morphRate = 1 - Math.exp(-5.2 * dt);
        const isWave = lastFormation === 'waves';

        for (let i = 0; i < drawCount; i++) {
          const i3 = i * 3;
          let tx = pTargets[i3] * expand;
          let ty = pTargets[i3 + 1] * expand;
          let tz = pTargets[i3 + 2] * expand;

          if (isWave && !pausedRef.current) {
            const dist = Math.hypot(tx, tz);
            ty += Math.sin(dist * 1.4 - elapsed * 2.2) * 0.45;
          }

          if (hasInteract) {
            const dx = interactX - pPositions[i3];
            const dy = interactY - pPositions[i3 + 1];
            const dz = interactZ - pPositions[i3 + 2];
            const dSq = dx * dx + dy * dy + dz * dz + 0.15;
            if (isAttract && dSq < 28) {
              const force = (1.6 / dSq) * dt * 12;
              pVelocities[i3] += dx * force;
              pVelocities[i3 + 1] += dy * force;
              pVelocities[i3 + 2] += dz * force;
            } else if (isCompress && dSq < 22) {
              const force = (0.9 / dSq) * dt * 8;
              pVelocities[i3] += dx * force;
              pVelocities[i3 + 1] += dy * force;
              pVelocities[i3 + 2] += dz * force;
            } else if (dSq < 6.5) {
              const force = (0.7 / dSq) * dt * 4.5;
              pVelocities[i3] -= dx * force;
              pVelocities[i3 + 1] -= dy * force;
              pVelocities[i3 + 2] -= dz * force;
            }
          }

          // Smooth morph + damped spring velocity
          pPositions[i3] += (tx - pPositions[i3]) * morphRate + pVelocities[i3] * dt;
          pPositions[i3 + 1] += (ty - pPositions[i3 + 1]) * morphRate + pVelocities[i3 + 1] * dt;
          pPositions[i3 + 2] += (tz - pPositions[i3 + 2]) * morphRate + pVelocities[i3 + 2] * dt;

          pVelocities[i3] *= 0.9;
          pVelocities[i3 + 1] *= 0.9;
          pVelocities[i3 + 2] *= 0.9;

          pColors[i3] += (pTargetColors[i3] - pColors[i3]) * morphRate;
          pColors[i3 + 1] += (pTargetColors[i3 + 1] - pColors[i3 + 1]) * morphRate;
          pColors[i3 + 2] += (pTargetColors[i3 + 2] - pColors[i3 + 2]) * morphRate;
        }

        pGeo.attributes.position.needsUpdate = true;
        pGeo.attributes.color.needsUpdate = true;
        particlePoints.rotation.y += (0.14 + (handFrame.handsDetected > 0 ? handFrame.deltaX * cfg.rotationSensitivity * 4 : 0)) * dt * (pausedRef.current ? 0 : 1);
      }

      // ----------------------------------------------------------------
      // UPDATE: 3D OBJECT DESIGNER
      // ----------------------------------------------------------------
      if (activeMode === 'objects') {
        syncDesignerObjects();

        const selectedId = selectedIdRef.current;
        const selectedMesh = selectedId ? meshMap.get(selectedId) ?? null : null;

        if (resetObjSignalRef.current !== lastResetObjHandled) {
          lastResetObjHandled = resetObjSignalRef.current;
          if (selectedMesh) {
            selectedMesh.position.set(0, 0, 0);
            selectedMesh.rotation.set(0, 0, 0);
            onTransformRef.current?.(selectedMesh.userData.objectId, [0, 0, 0], [0, 0, 0]);
          }
        }

        // Gesture interactions on real 3D meshes
        if (handFrame.handsDetected > 0) {
          pointerCursor3D.visible = true;
          _v2.set(handFrame.pointerNdcX, handFrame.pointerNdcY);
          _raycaster.setFromCamera(_v2, camera);
          if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
            pointerCursor3D.position.set(_v3A.x, _v3A.y, _v3A.z);
          }

          // Two hands zoom camera smoothly
          if (handFrame.handsDetected === 2 && Math.abs(handFrame.twoHandDelta) > 0.002) {
            _v3B.copy(camera.position).sub(controls.target);
            const nextDist = THREE.MathUtils.clamp(
              _v3B.length() * (1 - handFrame.twoHandDelta * cfg.zoomSensitivity * 2.8),
              controls.minDistance,
              controls.maxDistance
            );
            _v3B.setLength(nextDist);
            camera.position.copy(controls.target).add(_v3B);
          }

          // Index finger points & selects object
          if (handFrame.gesture === 'point' && nowMs - lastHandPointMs > 240) {
            lastHandPointMs = nowMs;
            const hits = _raycaster.intersectObjects(Array.from(meshMap.values()), false);
            if (hits.length > 0) {
              const hitId = hits[0].object.userData.objectId as string | undefined;
              if (hitId && hitId !== selectedIdRef.current) {
                onSelectRef.current(hitId);
                studioSound.playSelect(cfg.enableSound);
              }
            }
          }

          // Pinch grabs & moves selected object (uses sticky hysteresis state)
          if (handFrame.isPinching && selectedMesh) {
            grabbingObjId = selectedMesh.userData.objectId;
            if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
              const nextX = THREE.MathUtils.clamp(_v3A.x, -5.5, 5.5);
              const nextY = THREE.MathUtils.clamp(_v3A.y, -0.75, 4.2);
              selectedMesh.position.x = THREE.MathUtils.damp(selectedMesh.position.x, nextX, 11, dt);
              selectedMesh.position.y = THREE.MathUtils.damp(selectedMesh.position.y, nextY, 11, dt);
            }
          } else if (handFrame.gesture === 'open-palm') {
            grabbingObjId = null;
          } else if (selectedMesh && handFrame.handsDetected === 1 && handFrame.gesture !== 'point') {
            // Move hand horizontally/vertically to rotate selected object
            selectedMesh.rotation.y += handFrame.deltaX * cfg.rotationSensitivity * 4.2;
            selectedMesh.rotation.x += handFrame.deltaY * cfg.rotationSensitivity * 3.2;
          }
        } else {
          pointerCursor3D.visible = false;
          grabbingObjId = null;
        }

        // Update selection halo under active object
        if (selectedMesh) {
          selectRing.visible = true;
          selectRing.position.x = selectedMesh.position.x;
          selectRing.position.z = selectedMesh.position.z;
          const ringScale = Math.max(0.85, selectedMesh.scale.x);
          selectRing.scale.setScalar(ringScale);
          if (!grabbingObjId && !pausedRef.current && handFrame.handsDetected === 0) {
            selectedMesh.rotation.y += dt * 0.25 * cfg.animationSpeed;
          }
          if (selectedId !== lastSelectedIdSynced) {
            lastSelectedIdSynced = selectedId;
          }
        } else {
          selectRing.visible = false;
        }
      }

      // ----------------------------------------------------------------
      // UPDATE: 3D GALAXY EXPLORER
      // ----------------------------------------------------------------
      if (activeMode === 'galaxy') {
        if (galaxyPaletteRef.current !== lastPalette) {
          lastPalette = galaxyPaletteRef.current;
          populateGalaxy(lastPalette);
          const pal = PALETTES[lastPalette];
          nebulaSprites.forEach((sp, i) => {
            (sp.material as THREE.SpriteMaterial).color.set(i % 2 === 0 ? pal.nebulaA : pal.nebulaB);
          });
        }

        const gCap = MAX_GALAXY_STARS_BY_QUALITY[cfg.graphicsQuality];
        const drawStars = Math.max(
          900,
          Math.min(MAX_G, Math.round(gCap * cfg.particleDensity * adaptiveFactor))
        );
        gGeo.setDrawRange(0, drawStars);
        activeParticleCount = drawStars;

        // Hold open palm briefly (~320ms) with cooldown so raising hand doesn't accidentally pause
        if (handFrame.gesture !== 'open-palm' || handFrame.handsDetected !== 1) {
          openPalmTriggeredThisHold = false;
        } else if (
          !openPalmTriggeredThisHold &&
          handFrame.openPalmHeldMs >= 320 &&
          nowMs - lastGalaxyPauseMs > 1100
        ) {
          openPalmTriggeredThisHold = true;
          lastGalaxyPauseMs = nowMs;
          pausedRef.current = !pausedRef.current;
          studioSound.playToggle(cfg.enableSound, !pausedRef.current);
        }

        const baseSpin = pausedRef.current ? 0 : galaxySpeedRef.current * cfg.animationSpeed * 0.16;
        galaxyGroup.rotation.y += baseSpin * dt;

        // Hand controls for galaxy
        if (handFrame.handsDetected === 1) {
          if (handFrame.gesture === 'pinch') {
            _v3B.copy(camera.position).sub(controls.target);
            const zoomAmt = 1 - handFrame.deltaY * cfg.zoomSensitivity * 2.2;
            const nextLen = THREE.MathUtils.clamp(_v3B.length() * zoomAmt, 3.2, 24);
            _v3B.setLength(nextLen);
            camera.position.copy(controls.target).add(_v3B);
          } else {
            galaxyGroup.rotation.y += handFrame.deltaX * cfg.rotationSensitivity * 2.8;
            galaxyGroup.rotation.x = THREE.MathUtils.clamp(
              galaxyGroup.rotation.x - handFrame.deltaY * cfg.rotationSensitivity * 1.4,
              -0.95,
              0.95
            );
          }
        } else if (handFrame.handsDetected === 2) {
          galaxyGroup.rotation.z = THREE.MathUtils.damp(
            galaxyGroup.rotation.z,
            handFrame.primaryWorldX * 0.55,
            5,
            dt
          );
          if (Math.abs(handFrame.twoHandDelta) > 0.002) {
            _v3B.copy(camera.position).sub(controls.target);
            const nextLen = THREE.MathUtils.clamp(
              _v3B.length() * (1 - handFrame.twoHandDelta * cfg.zoomSensitivity * 2.6),
              3.2,
              24
            );
            _v3B.setLength(nextLen);
            camera.position.copy(controls.target).add(_v3B);
          }
        }

        // Gentle twinkle in inner arms
        if (!pausedRef.current && Math.floor(elapsed * 20) % 2 === 0) {
          coreSprite.scale.setScalar(3.25 + Math.sin(elapsed * 2.1) * 0.25);
        }
        // Silence unused warnings for base arrays while keeping them ready for radial morphs
        if (gBaseRadius[0] < -1 && gBaseAngle[0] < -1 && gBaseY[0] < -1) {
          gGeo.attributes.position.needsUpdate = true;
        }
      }

      // ----------------------------------------------------------------
      // UPDATE: MAGIC GESTURE ART
      // ----------------------------------------------------------------
      if (activeMode === 'magic') {
        activeParticleCount = TRAIL_MAX + FIREFLY_COUNT;
        guideRing1.rotation.z += dt * 0.24 * speedMult;
        guideRing2.rotation.y -= dt * 0.18 * speedMult;

        // Ambient fireflies gently drift & respond to palm
        const palmWorldX = handFrame.handsDetected > 0 ? handFrame.primaryWorldX * 4 : mouseNdcX * 3.5;
        const palmWorldY = handFrame.handsDetected > 0 ? handFrame.primaryWorldY * 2.8 : mouseNdcY * 2.2;
        for (let i = 0; i < FIREFLY_COUNT; i++) {
          const i3 = i * 3;
          ffPos[i3] += Math.sin(elapsed * 0.9 + ffPhase[i]) * dt * 0.35;
          ffPos[i3 + 1] += Math.cos(elapsed * 1.1 + ffPhase[i]) * dt * 0.3;
          if (handFrame.handsDetected > 0) {
            const dx = palmWorldX - ffPos[i3];
            const dy = palmWorldY - ffPos[i3 + 1];
            const dSq = dx * dx + dy * dy + 0.5;
            if (dSq < 12) {
              ffPos[i3] += dx * dt * 0.5;
              ffPos[i3 + 1] += dy * dt * 0.5;
            }
          }
        }
        ffGeo.attributes.position.needsUpdate = true;

        // Dynamic lights follow hand or mouse
        magicLight.position.x = THREE.MathUtils.damp(magicLight.position.x, palmWorldX, 8, dt);
        magicLight.position.y = THREE.MathUtils.damp(magicLight.position.y, palmWorldY, 8, dt);
        magicLight.position.z = 2.6;
        magicLight2.position.x = THREE.MathUtils.damp(magicLight2.position.x, -palmWorldX * 0.7, 6, dt);
        magicLight2.position.y = THREE.MathUtils.damp(magicLight2.position.y, -palmWorldY * 0.7, 6, dt);
        magicLight2.position.z = 2.2;

        // Fingertip glowing particle trails & neon ribbons
        if (handFrame.allFingertips.length > 0) {
          for (const tip of handFrame.allFingertips) {
            const wx = tip.x * 3.8;
            const wy = tip.y * 2.7;
            const wz = tip.z * 1.6;
            const colorHex = tip.hand === 'Left' ? ffPalette[tip.finger % 2] : ffPalette[2 + (tip.finger % 2)];
            spawnTrailParticle(
              wx,
              wy,
              wz,
              (Math.random() - 0.5) * 0.45,
              (Math.random() - 0.5) * 0.45,
              (Math.random() - 0.5) * 0.35,
              colorHex,
              0.92
            );
          }

          // Update neon ribbons for index fingertips of up to 2 hands
          const indexTips = handFrame.allFingertips.filter((t) => t.finger === 1);
          ribbons.forEach((ribbon, rIdx) => {
            const tip = indexTips[rIdx];
            if (!tip) {
              ribbon.line.visible = false;
              ribbon.active = false;
              return;
            }
            const wx = tip.x * 3.8;
            const wy = tip.y * 2.7;
            const wz = tip.z * 1.6;
            ribbon.line.visible = true;
            if (!ribbon.active) {
              ribbon.active = true;
              for (let j = 0; j < RIBBON_LEN; j++) {
                ribbon.arr[j * 3] = wx;
                ribbon.arr[j * 3 + 1] = wy;
                ribbon.arr[j * 3 + 2] = wz;
              }
            } else {
              for (let j = RIBBON_LEN - 1; j > 0; j--) {
                ribbon.arr[j * 3] = ribbon.arr[(j - 1) * 3];
                ribbon.arr[j * 3 + 1] = ribbon.arr[(j - 1) * 3 + 1];
                ribbon.arr[j * 3 + 2] = ribbon.arr[(j - 1) * 3 + 2];
              }
              ribbon.arr[0] = wx;
              ribbon.arr[1] = wy;
              ribbon.arr[2] = wz;
            }
            ribbon.geo.attributes.position.needsUpdate = true;
          });

          if (handFrame.pinchJustStarted && nowMs - lastHandBurstMs > 550) {
            lastHandBurstMs = nowMs;
            spawnBurstAt(palmWorldX, palmWorldY, 0, 80);
            studioSound.playBurst(cfg.enableSound);
          }
        } else {
          ribbons.forEach((r) => {
            r.line.visible = false;
            r.active = false;
          });
        }

        // Advance burst/trail particles
        for (let i = 0; i < TRAIL_MAX; i++) {
          if (trLife[i] <= 0) {
            trPos[i * 3 + 1] = -999; // hide dead particle
            continue;
          }
          const i3 = i * 3;
          trLife[i] -= dt * 0.9;
          trPos[i3] += trVel[i3] * dt;
          trPos[i3 + 1] += trVel[i3 + 1] * dt;
          trPos[i3 + 2] += trVel[i3 + 2] * dt;
          trVel[i3] *= 0.96;
          trVel[i3 + 1] *= 0.96;
          trVel[i3 + 2] *= 0.96;
          const fade = Math.max(0, Math.min(1, trLife[i]));
          trCol[i3] *= fade > 0.02 ? 0.985 : 0;
          trCol[i3 + 1] *= fade > 0.02 ? 0.985 : 0;
          trCol[i3 + 2] *= fade > 0.02 ? 0.985 : 0;
        }
        trGeo.attributes.position.needsUpdate = true;
        trGeo.attributes.color.needsUpdate = true;

        // Expand energy wave rings
        for (const ring of waveRings) {
          if (!ring.mesh.visible) continue;
          ring.age += dt;
          const p = ring.age / ring.maxAge;
          if (p >= 1) {
            ring.mesh.visible = false;
            continue;
          }
          ring.mesh.scale.setScalar(0.5 + p * 8.5);
          ring.mat.opacity = (1 - p) * 0.8;
          ring.mesh.lookAt(camera.position);
        }
      }

      // ----------------------------------------------------------------
      // UPDATE: 3D AIR DRAWING
      // ----------------------------------------------------------------
      if (undoDrawSignalRef.current !== lastUndoDrawHandled) {
        lastUndoDrawHandled = undoDrawSignalRef.current;
        if (activeStroke) {
          drawStrokesContainer.remove(activeStroke.group);
          disposeObject3D(activeStroke.group);
          activeStroke = null;
        } else {
          const popped = completedStrokes.pop();
          if (popped) {
            drawStrokesContainer.remove(popped);
            disposeObject3D(popped);
          }
        }
      }

      if (clearDrawSignalRef.current !== lastClearDrawHandled) {
        lastClearDrawHandled = clearDrawSignalRef.current;
        if (activeStroke) {
          drawStrokesContainer.remove(activeStroke.group);
          disposeObject3D(activeStroke.group);
          activeStroke = null;
        }
        while (completedStrokes.length > 0) {
          const g = completedStrokes.pop();
          if (g) {
            drawStrokesContainer.remove(g);
            disposeObject3D(g);
          }
        }
      }

      if (activeMode === 'draw') {
        drawNibMat.color.set(drawColorRef.current);
        drawNib.scale.setScalar(Math.max(0.6, drawBrushSizeRef.current / 0.08));
        drawNibRing.scale.setScalar(Math.max(0.6, drawBrushSizeRef.current / 0.08));

        if (handFrame.handsDetected > 0) {
          _v2.set(handFrame.pointerNdcX, handFrame.pointerNdcY);
          _raycaster.setFromCamera(_v2, camera);
          let hasPoint = false;
          if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
            hasPoint = true;
            drawNib.visible = true;
            drawNibRing.visible = true;
            drawNib.position.copy(_v3A);
            drawNibRing.position.copy(_v3A);
            drawNibRing.lookAt(camera.position);
          }

          if (handFrame.handsDetected === 2) {
            // Two hands end stroke and gently rotate the 3D artwork / zoom camera
            endDrawStroke();
            drawNibRingMat.color.set('#38bdf8');
            drawNibRingMat.opacity = 0.7;
            drawStrokesContainer.rotation.y += handFrame.deltaX * cfg.rotationSensitivity * 2.4;
            if (Math.abs(handFrame.twoHandDelta) > 0.002) {
              _v3B.copy(camera.position).sub(controls.target);
              const nextLen = THREE.MathUtils.clamp(
                _v3B.length() * (1 - handFrame.twoHandDelta * cfg.zoomSensitivity * 2.2),
                3.2,
                18
              );
              _v3B.setLength(nextLen);
              camera.position.copy(controls.target).add(_v3B);
            }
          } else if (hasPoint && handFrame.isPinching) {
            lastHandPinchDrawMs = nowMs;
            drawNibRingMat.color.set(drawColorRef.current);
            drawNibRingMat.opacity = 1.0;
            drawNibRing.scale.setScalar(Math.max(0.85, (drawBrushSizeRef.current / 0.08) * 1.25));
            drawStrokesContainer.worldToLocal(_v3A);
            appendDrawPoint(_v3A.x, _v3A.y, _v3A.z);
          } else {
            drawNibRingMat.color.set(handFrame.gesture === 'open-palm' ? '#fbbf24' : '#ffffff');
            drawNibRingMat.opacity = 0.55;
            // Short grace period (120ms) prevents brief tracking blinks from splitting a stroke
            if (!mouseDown && nowMs - lastHandPinchDrawMs > 120) {
              endDrawStroke();
            }
          }
        } else if (mouseActive && drawToolRef.current === 'draw') {
          _v2.set(mouseNdcX, mouseNdcY);
          _raycaster.setFromCamera(_v2, camera);
          if (_raycaster.ray.intersectPlane(_plane, _v3A)) {
            drawNib.visible = true;
            drawNibRing.visible = true;
            drawNib.position.copy(_v3A);
            drawNibRing.position.copy(_v3A);
            drawNibRing.lookAt(camera.position);
            drawNibRingMat.color.set(mouseDown ? drawColorRef.current : '#ffffff');
            drawNibRingMat.opacity = mouseDown ? 0.95 : 0.55;
          }
        } else {
          if (!mouseDown && nowMs - lastHandPinchDrawMs > 160) {
            endDrawStroke();
          }
          drawNib.visible = false;
          drawNibRing.visible = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (snapshotSignalRef.current !== lastSnapshotHandled) {
        lastSnapshotHandled = snapshotSignalRef.current;
        try {
          const dataUrl = renderer.domElement.toDataURL('image/png');
          const link = document.createElement('a');
          link.download = `kinetix-3d-drawing-${Date.now()}.png`;
          link.href = dataUrl;
          link.click();
        } catch {
          // Ignore snapshot errors in restricted frames
        }
      }

      // Push throttled telemetry (~6Hz) so React UI stays ultra-responsive
      if (nowMs - lastTelemetryPushMs >= 160) {
        lastTelemetryPushMs = nowMs;
        onTelemetryRef.current({
          handsDetected: handFrame.handsDetected,
          left: handFrame.left,
          right: handFrame.right,
          gesture: handFrame.gesture,
          twoHandDistance: handFrame.twoHandDistance,
          fps: measuredFps,
          activeParticles: activeParticleCount,
          paused: pausedRef.current,
          strokeCount: completedStrokes.length + (activeStroke ? 1 : 0),
        });
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      controls.dispose();
      disposeObject3D(particlesGroup);
      disposeObject3D(objectsGroup);
      disposeObject3D(galaxyGroup);
      disposeObject3D(magicGroup);
      disposeObject3D(drawGroup);
      completedStrokes.length = 0;
      activeStroke = null;
      meshMap.clear();
      specSignatureMap.clear();
      particleTex.dispose();
      nebulaTex.dispose();
      shadowTex.dispose();
      floorTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [rawHandsRef]);

  if (webglError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-slate-50 p-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h3 className="mt-4 font-display text-lg font-semibold text-slate-900">
          3D Canvas Unavailable
        </h3>
        <p className="mt-1.5 max-w-md text-sm text-slate-600">{webglError}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reload Studio
        </button>
      </div>
    );
  }

  return <div ref={mountRef} className="h-full w-full" aria-label="Interactive 3D Gesture Studio Canvas" />;
});
