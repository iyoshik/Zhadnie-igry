import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Avatar3DMorphKey, Avatar3DMorphValues } from '../types/rpg';
import { AVATAR_MORPH_KEYS } from '../utils/avatarMorphs';

export interface Avatar3DLoadStatus {
  phase: 'idle' | 'loading' | 'loaded' | 'error';
  message: string;
  detectedMorphKeys: Avatar3DMorphKey[];
  missingMorphKeys: Avatar3DMorphKey[];
  extraMorphKeys: string[];
  meshCount: number;
  rigName: string | null;
  boneCount: number;
  unweightedSkinnedConverted: number;
  hasAnimations: boolean;
  availableAnimations: string[];
  activeAnimation: string | null;
}

interface Avatar3DCanvasProps {
  modelUrl: string | null;
  modelBuffer: ArrayBuffer | null;
  modelLabel: string;
  isWaitingForSource?: boolean;
  waitingMessage?: string;
  morphValues: Avatar3DMorphValues;
  autoRotate: boolean;
  rotationSpeed: number;
  resetCameraSignal?: number;
  activeAnimation?: string | null;
  className?: string;
  onStatusChange?: (status: Avatar3DLoadStatus) => void;
  onFallbackTo2D?: () => void;
  onOpenFlowStudio?: () => void;
}

interface BoundMorphTarget {
  mesh: THREE.Mesh;
  index: number;
  key: Avatar3DMorphKey;
}

interface SceneSanitizeReport {
  meshCount: number;
  rigName: string | null;
  boneCount: number;
  unweightedSkinnedConverted: number;
}

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        disposeMaterial(m);
      }
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function disposeMaterial(mat: THREE.Material): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const val of Object.values(rec)) {
    if (val && val instanceof THREE.Texture) {
      val.dispose();
    }
  }
  mat.dispose();
}

function resolveMorphKeyMatch(
  dict: Record<string, number>,
  targetKey: Avatar3DMorphKey
): number | undefined {
  if (typeof dict[targetKey] === 'number') {
    return dict[targetKey];
  }
  const loweredTarget = targetKey.toLowerCase();
  for (const [rawName, idx] of Object.entries(dict)) {
    const normalized = rawName.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (normalized === loweredTarget) {
      return idx;
    }
  }
  return undefined;
}

/**
 * Checks whether a SkinnedMesh has usable skinIndex/skinWeight attributes and non-zero weights.
 * Blender rigs exported without vertex weights (or with zero weights) collapse to (0,0,0)
 * or crash WebGL skinning shaders unless safely converted to a regular Mesh.
 */
function hasValidSkinningWeights(skinned: THREE.SkinnedMesh): boolean {
  const skeleton = skinned.skeleton;
  if (!skeleton || !Array.isArray(skeleton.bones) || skeleton.bones.length === 0) {
    return false;
  }
  const geo = skinned.geometry;
  if (!geo) return false;

  const skinIndex = geo.getAttribute('skinIndex');
  const skinWeight = geo.getAttribute('skinWeight');
  if (!skinIndex || !skinWeight || skinIndex.count === 0 || skinWeight.count === 0) {
    return false;
  }

  const maxBoneIndex = skeleton.bones.length - 1;
  const sampleCount = skinWeight.count;
  // Scan up to 1500 evenly spaced vertices (fast on low-RAM CPU, accurate even on large meshes)
  const step = Math.max(1, Math.floor(sampleCount / 1500));
  let nonZeroCount = 0;

  for (let i = 0; i < sampleCount; i += step) {
    const w0 = skinWeight.getX(i);
    const w1 = skinWeight.getY(i);
    const w2 = skinWeight.getZ(i);
    const w3 = skinWeight.getW(i);
    const sum =
      (Number.isFinite(w0) ? w0 : 0) +
      (Number.isFinite(w1) ? w1 : 0) +
      (Number.isFinite(w2) ? w2 : 0) +
      (Number.isFinite(w3) ? w3 : 0);

    if (sum > 0.001) {
      const i0 = skinIndex.getX(i);
      if (Number.isFinite(i0) && i0 >= 0 && i0 <= maxBoneIndex) {
        nonZeroCount += 1;
      }
    }
  }

  return nonZeroCount > 0;
}

/**
 * Normalizes a parsed GLTF scene so meshes with missing skinning weights, missing normals,
 * or missing default morphTargetInfluences render reliably alongside YoshikRig skeletons.
 */
function sanitizeGltfSceneForSafeRendering(root: THREE.Object3D): SceneSanitizeReport {
  let rigName: string | null = null;
  let boneCount = 0;
  let unweightedSkinnedConverted = 0;
  const replacements: Array<{ parent: THREE.Object3D; oldObj: THREE.SkinnedMesh; newObj: THREE.Mesh }> = [];

  root.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      boneCount += 1;
      if (!rigName && obj.parent && !(obj.parent as THREE.Bone).isBone && obj.parent.name) {
        rigName = obj.parent.name;
      }
    } else if (!rigName && /rig|armature|skeleton/i.test(obj.name)) {
      rigName = obj.name;
    }

    const maybeSkinned = obj as THREE.SkinnedMesh;
    if (maybeSkinned.isSkinnedMesh) {
      if (!hasValidSkinningWeights(maybeSkinned)) {
        const geo = maybeSkinned.geometry;
        if (geo) {
          if (geo.getAttribute('skinIndex')) geo.deleteAttribute('skinIndex');
          if (geo.getAttribute('skinWeight')) geo.deleteAttribute('skinWeight');
        }
        const safeMat =
          maybeSkinned.material ||
          new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6, metalness: 0.1 });
        const staticMesh = new THREE.Mesh(geo, safeMat);
        staticMesh.name = maybeSkinned.name;
        staticMesh.position.copy(maybeSkinned.position);
        staticMesh.quaternion.copy(maybeSkinned.quaternion);
        staticMesh.scale.copy(maybeSkinned.scale);
        staticMesh.visible = maybeSkinned.visible;
        staticMesh.frustumCulled = false;

        if (maybeSkinned.morphTargetDictionary) {
          staticMesh.morphTargetDictionary = { ...maybeSkinned.morphTargetDictionary };
          const dictLen = Object.keys(maybeSkinned.morphTargetDictionary).length;
          staticMesh.morphTargetInfluences =
            Array.isArray(maybeSkinned.morphTargetInfluences) &&
            maybeSkinned.morphTargetInfluences.length >= dictLen
              ? [...maybeSkinned.morphTargetInfluences]
              : new Array<number>(dictLen).fill(0);
        }

        if (maybeSkinned.parent) {
          replacements.push({ parent: maybeSkinned.parent, oldObj: maybeSkinned, newObj: staticMesh });
        }
        unweightedSkinnedConverted += 1;
      } else {
        maybeSkinned.frustumCulled = false;
        try {
          maybeSkinned.skeleton.update();
        } catch {
          // Ignore skeleton update edge cases on exotic rigs
        }
      }
    }
  });

  for (const { parent, oldObj, newObj } of replacements) {
    while (oldObj.children.length > 0) {
      newObj.add(oldObj.children[0]);
    }
    parent.add(newObj);
    parent.remove(oldObj);
  }

  let meshCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCount += 1;

    if (!mesh.material) {
      mesh.material = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.6,
        metalness: 0.1,
      });
    }

    if (mesh.geometry && !mesh.geometry.getAttribute('normal')) {
      try {
        mesh.geometry.computeVertexNormals();
      } catch {
        // Ignore if geometry has no position attribute
      }
    }

    if (mesh.morphTargetDictionary) {
      mesh.frustumCulled = false;
      const expectedLen = Object.keys(mesh.morphTargetDictionary).length;
      if (!mesh.morphTargetInfluences || mesh.morphTargetInfluences.length < expectedLen) {
        mesh.updateMorphTargets();
      }
    }
  });

  return {
    meshCount,
    rigName,
    boneCount,
    unweightedSkinnedConverted,
  };
}

/**
 * Computes a bounding box strictly from visible mesh geometries so stray rig helpers,
 * empties, or unweighted bones never skew framing or produce Infinity/NaN bounds.
 */
function computeSafeMeshBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const combined = new THREE.Box3();
  const tempBox = new THREE.Box3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox();
    }
    if (mesh.geometry.boundingBox && !mesh.geometry.boundingBox.isEmpty()) {
      tempBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      if (
        Number.isFinite(tempBox.min.x) &&
        Number.isFinite(tempBox.min.y) &&
        Number.isFinite(tempBox.min.z) &&
        Number.isFinite(tempBox.max.x) &&
        Number.isFinite(tempBox.max.y) &&
        Number.isFinite(tempBox.max.z)
      ) {
        combined.union(tempBox);
      }
    }
  });

  if (combined.isEmpty()) {
    try {
      combined.setFromObject(root);
    } catch {
      combined.set(new THREE.Vector3(-0.4, 0, -0.3), new THREE.Vector3(0.4, 1.8, 0.3));
    }
  }

  return combined;
}

export const Avatar3DCanvas: React.FC<Avatar3DCanvasProps> = ({
  modelUrl,
  modelBuffer,
  modelLabel,
  isWaitingForSource = false,
  waitingMessage,
  morphValues,
  autoRotate,
  rotationSpeed,
  resetCameraSignal = 0,
  activeAnimation = null,
  className,
  onStatusChange,
  onFallbackTo2D,
  onOpenFlowStudio,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingModel, setIsLoadingModel] = useState<boolean>(true);
  const [retryNonce, setRetryNonce] = useState<number>(0);

  const morphValuesRef = useRef<Avatar3DMorphValues>(morphValues);
  morphValuesRef.current = morphValues;

  const autoRotateRef = useRef<boolean>(autoRotate);
  autoRotateRef.current = autoRotate;

  const rotationSpeedRef = useRef<number>(rotationSpeed);
  rotationSpeedRef.current = rotationSpeed;

  const requestedAnimationRef = useRef<string | null>(activeAnimation);
  requestedAnimationRef.current = activeAnimation;

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const activeModelGroupRef = useRef<THREE.Object3D | null>(null);
  const boundMorphsRef = useRef<BoundMorphTarget[]>([]);
  const currentMorphsRef = useRef<Avatar3DMorphValues>({ ...morphValues });
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const clipsRef = useRef<THREE.AnimationClip[]>([]);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const activeAnimationNameRef = useRef<string | null>(null);

  // Initialize lightweight Three.js scene once while mounted
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      const errMsg =
        'WebGL недоступен в текущем браузере/драйвере — используется текстовая телеметрия морфов.';
      setWebglError(errMsg);
      onStatusChangeRef.current?.({
        phase: 'error',
        message: errMsg,
        detectedMorphKeys: [],
        missingMorphKeys: [...AVATAR_MORPH_KEYS],
        extraMorphKeys: [],
        meshCount: 0,
        rigName: null,
        boneCount: 0,
        unweightedSkinnedConverted: 0,
        hasAnimations: false,
        availableAnimations: [],
        activeAnimation: null,
      });
      return;
    }

    setWebglError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const width = Math.max(240, container.clientWidth);
    const height = Math.max(300, container.clientHeight);
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 40);
    camera.position.set(0, 1.25, 3.35);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 6.0;
    controls.maxPolarAngle = Math.PI * 0.58;
    controls.minPolarAngle = Math.PI * 0.18;
    controls.target.set(0, 0.95, 0);
    controls.update();
    controlsRef.current = controls;

    // Lightweight 3-point Art Deco studio lighting (no shadow maps to preserve low-end GPU/RAM)
    const hemiLight = new THREE.HemisphereLight(0xfef3c7, 0x1e293b, 1.25);
    hemiLight.position.set(0, 4, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    keyLight.position.set(2.4, 3.6, 2.8);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xd4af37, 0.8);
    rimLight.position.set(-2.5, 2.2, -2.6);
    scene.add(rimLight);

    // Emerald-Bronze Art Deco pedestal base disc + golden ring (NO primitive mannequin)
    const pedestalGroup = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.82, 0.08, 32),
      new THREE.MeshStandardMaterial({
        color: 0x0e291e,
        metalness: 0.45,
        roughness: 0.55,
      })
    );
    disc.position.y = -0.04;
    pedestalGroup.add(disc);

    const goldRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.74, 0.014, 10, 48),
      new THREE.MeshStandardMaterial({
        color: 0xc88a3b,
        metalness: 0.78,
        roughness: 0.25,
      })
    );
    goldRing.rotation.x = Math.PI / 2;
    goldRing.position.y = 0.005;
    pedestalGroup.add(goldRing);
    scene.add(pedestalGroup);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('Контекст WebGL был сброшен системой. Переключите вкладку для восстановления.');
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(200, Math.round(entry.contentRect.width));
      const h = Math.max(260, Math.round(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let disposed = false;
    let lastTime = performance.now();

    const animate = (now: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(animate);
      if (document.hidden) {
        lastTime = now;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Smoothly interpolate active morph values for fluid real-time updates
      const targetMorphs = morphValuesRef.current;
      const curr = currentMorphsRef.current;
      const alpha = Math.min(1, dt * 10);
      for (const key of AVATAR_MORPH_KEYS) {
        const target = Number.isFinite(targetMorphs[key]) ? targetMorphs[key] : 0;
        const next = curr[key] + (target - curr[key]) * alpha;
        curr[key] = Math.abs(target - next) < 0.0005 ? target : next;
      }

      // Drive loaded GLB morphTargetInfluences
      const bound = boundMorphsRef.current;
      if (bound.length > 0) {
        for (let i = 0; i < bound.length; i += 1) {
          const item = bound[i];
          const influences = item.mesh.morphTargetInfluences;
          if (influences && item.index < influences.length) {
            influences[item.index] = curr[item.key];
          }
        }
      }

      // Advance optional GLB animation mixer safely
      if (mixerRef.current) {
        try {
          mixerRef.current.update(dt);
        } catch {
          mixerRef.current = null;
        }
      }

      // Gentle auto-rotation
      if (autoRotateRef.current && rotationSpeedRef.current > 0 && activeModelGroupRef.current) {
        const spin = dt * rotationSpeedRef.current * 0.85;
        activeModelGroupRef.current.rotation.y += spin;
      }

      controls.update();

      try {
        renderer.render(scene, camera);
      } catch (renderErr) {
        if (activeModelGroupRef.current) {
          scene.remove(activeModelGroupRef.current);
          disposeObject3D(activeModelGroupRef.current);
          activeModelGroupRef.current = null;
          boundMorphsRef.current = [];
          mixerRef.current = null;
          clipsRef.current = [];
          activeActionRef.current = null;
          activeAnimationNameRef.current = null;
          const errMsg = `Ошибка WebGL-рендера модели: ${
            renderErr instanceof Error ? renderErr.message : 'WebGL draw error'
          }`;
          setLoadError(errMsg);
          setIsLoadingModel(false);
          onStatusChangeRef.current?.({
            phase: 'error',
            message: errMsg,
            detectedMorphKeys: [],
            missingMorphKeys: [...AVATAR_MORPH_KEYS],
            extraMorphKeys: [],
            meshCount: 0,
            rigName: null,
            boneCount: 0,
            unweightedSkinnedConverted: 0,
            hasAnimations: false,
            availableAnimations: [],
            activeAnimation: null,
          });
        }
      }
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      controls.dispose();

      if (activeModelGroupRef.current) {
        scene.remove(activeModelGroupRef.current);
        disposeObject3D(activeModelGroupRef.current);
        activeModelGroupRef.current = null;
      }
      scene.remove(pedestalGroup);
      disposeObject3D(pedestalGroup);

      boundMorphsRef.current = [];
      mixerRef.current = null;
      clipsRef.current = [];
      activeActionRef.current = null;
      activeAnimationNameRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;

      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Reset camera on demand
  useEffect(() => {
    if (resetCameraSignal <= 0) return;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (camera && controls) {
      camera.position.set(0, 1.25, 3.35);
      controls.target.set(0, 0.95, 0);
      controls.update();
    }
    if (activeModelGroupRef.current) {
      activeModelGroupRef.current.rotation.y = 0;
    }
  }, [resetCameraSignal]);

  // Smoothly switch embedded GLB animation clip without reloading the model
  useEffect(() => {
    const mixer = mixerRef.current;
    const clips = clipsRef.current;
    if (!mixer || clips.length === 0) return;

    const targetName = activeAnimation?.trim() || null;
    const matched =
      (targetName
        ? clips.find((c) => c.name === targetName) ??
          clips.find((c) => c.name.toLowerCase() === targetName.toLowerCase())
        : undefined) ??
      clips.find((c) => /idle/i.test(c.name)) ??
      clips[0];

    if (!matched || matched.name === activeAnimationNameRef.current) return;

    try {
      const nextAction = mixer.clipAction(matched);
      nextAction.enabled = true;
      nextAction.setEffectiveTimeScale(1);
      nextAction.setEffectiveWeight(1);
      nextAction.reset().play();

      const prevAction = activeActionRef.current;
      if (prevAction && prevAction !== nextAction) {
        prevAction.crossFadeTo(nextAction, 0.25, false);
      }

      activeActionRef.current = nextAction;
      activeAnimationNameRef.current = matched.name;
    } catch {
      // Ignore animation switch edge cases
    }
  }, [activeAnimation]);

  // Load or swap GLB model whenever modelBuffer or modelUrl changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || webglError) return;

    if (isWaitingForSource) {
      onStatusChangeRef.current?.({
        phase: 'loading',
        message: waitingMessage || `Восстановление модели (${modelLabel})...`,
        detectedMorphKeys: [],
        missingMorphKeys: [...AVATAR_MORPH_KEYS],
        extraMorphKeys: [],
        meshCount: 0,
        rigName: null,
        boneCount: 0,
        unweightedSkinnedConverted: 0,
        hasAnimations: false,
        availableAnimations: [],
        activeAnimation: null,
      });
      return;
    }

    let cancelled = false;
    const abortController = new AbortController();

    const clearLoadedModel = () => {
      if (activeModelGroupRef.current && sceneRef.current) {
        sceneRef.current.remove(activeModelGroupRef.current);
        disposeObject3D(activeModelGroupRef.current);
        activeModelGroupRef.current = null;
      }
      boundMorphsRef.current = [];
      mixerRef.current = null;
      clipsRef.current = [];
      activeActionRef.current = null;
      activeAnimationNameRef.current = null;
    };

    const reportLoadError = (message: string) => {
      clearLoadedModel();
      setLoadError(message);
      setIsLoadingModel(false);
      onStatusChangeRef.current?.({
        phase: 'error',
        message,
        detectedMorphKeys: [],
        missingMorphKeys: [...AVATAR_MORPH_KEYS],
        extraMorphKeys: [],
        meshCount: 0,
        rigName: null,
        boneCount: 0,
        unweightedSkinnedConverted: 0,
        hasAnimations: false,
        availableAnimations: [],
        activeAnimation: null,
      });
    };

    const mountParsedGltf = (gltf: { scene: THREE.Group; animations: THREE.AnimationClip[] }) => {
      if (cancelled || !sceneRef.current) {
        disposeObject3D(gltf.scene);
        return;
      }

      clearLoadedModel();

      const wrapper = new THREE.Group();
      const root = gltf.scene;
      wrapper.add(root);

      // Harden unweighted SkinnedMeshes, missing normals, and morphTargetInfluences BEFORE bounds/render
      const sanitizeReport = sanitizeGltfSceneForSafeRendering(root);

      // Normalize scale and ground model neatly on y = 0 using safe mesh-only bounds
      const box = computeSafeMeshBounds(root);
      const size = new THREE.Vector3();
      box.getSize(size);

      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const targetHeight = 1.82;
      const rawScale = size.y > 0.001 ? targetHeight / size.y : targetHeight / maxDim;
      const scale = Number.isFinite(rawScale) && rawScale > 0 ? Math.min(100, Math.max(0.001, rawScale)) : 1;
      root.scale.setScalar(scale);

      const scaledBox = computeSafeMeshBounds(root);
      const scaledCenter = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);
      if (Number.isFinite(scaledCenter.x)) root.position.x -= scaledCenter.x;
      if (Number.isFinite(scaledCenter.z)) root.position.z -= scaledCenter.z;
      if (Number.isFinite(scaledBox.min.y)) root.position.y -= scaledBox.min.y;

      // Discover all morphTargetDictionary entries safely across every mesh in the GLB
      const bound: BoundMorphTarget[] = [];
      const detectedSet = new Set<Avatar3DMorphKey>();
      const extraSet = new Set<string>();

      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;

        const dict = mesh.morphTargetDictionary;
        const influences = mesh.morphTargetInfluences;
        if (dict && influences) {
          for (const key of AVATAR_MORPH_KEYS) {
            const idx = resolveMorphKeyMatch(dict, key);
            if (idx !== undefined && idx >= 0 && idx < influences.length) {
              bound.push({ mesh, index: idx, key });
              detectedSet.add(key);
              influences[idx] = currentMorphsRef.current[key];
            }
          }
          for (const rawKey of Object.keys(dict)) {
            const normalized = rawKey.trim().toLowerCase().replace(/[\s-]+/g, '_');
            if (!AVATAR_MORPH_KEYS.includes(normalized as Avatar3DMorphKey)) {
              extraSet.add(rawKey);
            }
          }
        }
      });

      // Play requested or default Idle animation if the GLB ships with embedded clips (only when valid rig exists)
      let hasAnimations = false;
      let availableAnimations: string[] = [];
      let activeAnimName: string | null = null;
      if (
        Array.isArray(gltf.animations) &&
        gltf.animations.length > 0 &&
        sanitizeReport.unweightedSkinnedConverted === 0
      ) {
        hasAnimations = true;
        availableAnimations = gltf.animations.map((clip) => clip.name);
        try {
          const mixer = new THREE.AnimationMixer(root);
          const req = requestedAnimationRef.current?.trim() || null;
          const initialClip =
            (req
              ? gltf.animations.find((clip) => clip.name === req) ??
                gltf.animations.find((clip) => clip.name.toLowerCase() === req.toLowerCase())
              : undefined) ??
            gltf.animations.find((clip) => /idle/i.test(clip.name)) ??
            gltf.animations[0];
          if (initialClip) {
            const action = mixer.clipAction(initialClip);
            action.play();
            mixerRef.current = mixer;
            clipsRef.current = gltf.animations;
            activeActionRef.current = action;
            activeAnimationNameRef.current = initialClip.name;
            activeAnimName = initialClip.name;
          }
        } catch {
          mixerRef.current = null;
          clipsRef.current = [];
          activeActionRef.current = null;
          activeAnimationNameRef.current = null;
          hasAnimations = false;
          availableAnimations = [];
          activeAnimName = null;
        }
      }

      setLoadError(null);
      setIsLoadingModel(false);

      sceneRef.current.add(wrapper);
      activeModelGroupRef.current = wrapper;
      boundMorphsRef.current = bound;

      const detectedMorphKeys = AVATAR_MORPH_KEYS.filter((k) => detectedSet.has(k));
      const missingMorphKeys = AVATAR_MORPH_KEYS.filter((k) => !detectedSet.has(k));

      const rigNote = sanitizeReport.rigName
        ? ` · скелет ${sanitizeReport.rigName}${sanitizeReport.boneCount > 0 ? ` (${sanitizeReport.boneCount} костей)` : ''}`
        : sanitizeReport.boneCount > 0
          ? ` · скелет (${sanitizeReport.boneCount} костей)`
          : '';
      const skinFallbackNote =
        sanitizeReport.unweightedSkinnedConverted > 0
          ? ' · меш без весов скининга безопасно переведён в статичный рендер с сохранением морфов'
          : '';

      const statusText =
        detectedMorphKeys.length === AVATAR_MORPH_KEYS.length
          ? `Модель «${modelLabel}» загружена · все ${AVATAR_MORPH_KEYS.length}/9 Shape Keys активны${rigNote}${skinFallbackNote}`
          : detectedMorphKeys.length > 0
            ? `Модель «${modelLabel}» загружена · активно ${detectedMorphKeys.length}/9 Shape Keys (отсутствующие пропущены)${rigNote}${skinFallbackNote}`
            : `Модель «${modelLabel}» загружена без целевых Shape Keys (отображение работает в безопасном режиме)${rigNote}${skinFallbackNote}`;

      onStatusChangeRef.current?.({
        phase: 'loaded',
        message: statusText,
        detectedMorphKeys,
        missingMorphKeys,
        extraMorphKeys: Array.from(extraSet).slice(0, 12),
        meshCount: sanitizeReport.meshCount,
        rigName: sanitizeReport.rigName,
        boneCount: sanitizeReport.boneCount,
        unweightedSkinnedConverted: sanitizeReport.unweightedSkinnedConverted,
        hasAnimations,
        availableAnimations,
        activeAnimation: activeAnimName,
      });
    };

    const loader = new GLTFLoader();

    void (async () => {
      setLoadError(null);
      setIsLoadingModel(true);
      onStatusChangeRef.current?.({
        phase: 'loading',
        message: `Загрузка 3D-модели (${modelLabel})...`,
        detectedMorphKeys: [],
        missingMorphKeys: [...AVATAR_MORPH_KEYS],
        extraMorphKeys: [],
        meshCount: 0,
        rigName: null,
        boneCount: 0,
        unweightedSkinnedConverted: 0,
        hasAnimations: false,
        availableAnimations: [],
        activeAnimation: null,
      });

      try {
        let bufferToParse: ArrayBuffer | null = null;

        if (modelBuffer && modelBuffer.byteLength > 0) {
          // Clone buffer slice so Three.js parser does not detach our cached IndexedDB buffer
          bufferToParse = modelBuffer.slice(0);
        } else if (modelUrl && modelUrl.trim().length > 0) {
          const res = await fetch(modelUrl.trim(), { signal: abortController.signal });
          if (!res.ok) {
            reportLoadError(
              `Не удалось загрузить 3D-аватар «${modelUrl.trim()}» (HTTP ${res.status}). Проверьте наличие public/models/yoshik_avatar.glb или выберите файл вручную.`
            );
            return;
          }
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          const fetchedBuf = await res.arrayBuffer();
          if (cancelled) return;

          // Guard against SPA HTML fallback returning index.html for missing /models/*.glb paths
          const magic = new Uint8Array(fetchedBuf.slice(0, 4));
          const isGlbMagic =
            magic.length === 4 &&
            magic[0] === 0x67 && // g
            magic[1] === 0x6c && // l
            magic[2] === 0x54 && // T
            magic[3] === 0x46;   // F
          const looksLikeHtml = contentType.includes('text/html');

          if (looksLikeHtml || !isGlbMagic) {
            reportLoadError(
              `По пути «${modelUrl.trim()}» нет валидного бинарного .glb (сигнатура glTF отсутствует). Выберите yoshik_avatar.glb с устройства, пересоберите его на GPU в Colab (TRELLIS.2) или используйте живой 2D-Хаб.`
            );
            return;
          }
          bufferToParse = fetchedBuf;
        } else {
          reportLoadError(
            'Источник 3D-модели yoshik_avatar.glb не задан. Нажмите «Повторить» или выберите файл .glb.'
          );
          return;
        }

        if (cancelled || !bufferToParse) return;

        // Validate binary GLB magic header before parsing so corrupt files report a clear error
        const header = new Uint8Array(bufferToParse.slice(0, 4));
        const hasGlbHeader =
          header.length === 4 &&
          header[0] === 0x67 &&
          header[1] === 0x6c &&
          header[2] === 0x54 &&
          header[3] === 0x46;
        if (!hasGlbHeader) {
          reportLoadError(
            `Файл «${modelLabel}» не является бинарным .glb (неверный заголовок glTF). Загрузите корректный .glb, сгенерируйте модель в Colab (TRELLIS.2) или вернитесь в живой 2D-режим.`
          );
          return;
        }

        await new Promise<void>((resolve, reject) => {
          loader.parse(
            bufferToParse!,
            '',
            (gltf) => {
              mountParsedGltf(gltf);
              resolve();
            },
            (err) => {
              reject(err instanceof Error ? err : new Error('Не удалось разобрать .glb модель.'));
            }
          );
        });
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить .glb модель.';
        reportLoadError(`Ошибка загрузки 3D-модели: ${msg}`);
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [isWaitingForSource, modelBuffer, modelLabel, modelUrl, retryNonce, waitingMessage, webglError]);

  if (webglError) {
    return (
      <div
        className={`w-full rounded-xl border border-amber-500/40 bg-[#081711] p-4 flex flex-col items-center justify-center text-center gap-2 ${
          className || 'h-[360px] sm:h-[420px]'
        }`}
      >
        <div className="text-sm font-bold text-[#E6B566]">WebGL недоступен</div>
        <p className="text-xs text-[#CFE2D7] max-w-sm leading-relaxed">{webglError}</p>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full rounded-xl overflow-hidden bg-[radial-gradient(circle_at_50%_38%,rgba(200,138,59,0.16),rgba(8,23,17,0.98)_72%)] border border-[#C88A3B]/45 ${
        className || 'h-[360px] sm:h-[430px]'
      }`}
    >
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Интерактивный 3D-аватар yoshik_avatar.glb (вращение мышью или касанием)"
      />

      {isLoadingModel && !loadError && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#081711]/70 backdrop-blur-[2px] gap-2 px-4 text-center">
          <div className="w-7 h-7 rounded-full border-2 border-[#C88A3B]/40 border-t-[#E6B566] animate-spin" />
          <div className="text-xs font-mono text-[#E6B566]">
            Загрузка {modelLabel}...
          </div>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#081711]/94 backdrop-blur-sm p-5 text-center gap-3">
          <div className="text-base font-display font-bold text-[#E6B566]">
            3D-модель недоступна — живой 2D-Хаб работает из коробки
          </div>
          <p className="text-xs text-[#CFE2D7] max-w-md leading-relaxed">{loadError}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="btn-3d-gold min-h-[38px] px-4 rounded-lg text-xs font-bold"
            >
              Повторить загрузку
            </button>
            {onFallbackTo2D && (
              <button
                type="button"
                onClick={onFallbackTo2D}
                className="btn-3d-surface min-h-[38px] px-3.5 rounded-lg text-xs font-semibold text-[#E6B566]"
              >
                Вернуться в живой 2D-Хаб
              </button>
            )}
            {onOpenFlowStudio && (
              <button
                type="button"
                onClick={onOpenFlowStudio}
                className="btn-3d-surface min-h-[38px] px-3.5 rounded-lg text-xs font-semibold text-[#34D399]"
              >
                Colab · TRELLIS.2 / Flow →
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
