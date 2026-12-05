import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Avatar3DMorphKey, Avatar3DMorphValues } from '../types/rpg';
import { AVATAR_MORPH_KEYS } from '../utils/avatarMorphs';

export interface Avatar3DLoadStatus {
  phase: 'idle' | 'loading' | 'loaded' | 'fallback' | 'error';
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
  onStatusChange?: (status: Avatar3DLoadStatus) => void;
}

interface BoundMorphTarget {
  mesh: THREE.Mesh;
  index: number;
  key: Avatar3DMorphKey;
}

interface FallbackMannequinParts {
  root: THREE.Group;
  chest: THREE.Mesh;
  backUpper: THREE.Mesh;
  belly: THREE.Mesh;
  waist: THREE.Mesh;
  shoulderL: THREE.Mesh;
  shoulderR: THREE.Mesh;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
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

function createFallbackMannequin(): FallbackMannequinParts {
  const root = new THREE.Group();
  root.name = 'fallback_mannequin';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.35,
    roughness: 0.52,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xd4af37,
    metalness: 0.65,
    roughness: 0.32,
  });
  const shortsMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.15,
    roughness: 0.78,
  });

  // Head & neck
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), bodyMat);
  head.position.set(0, 1.66, 0);
  root.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.09, 12), bodyMat);
  neck.position.set(0, 1.52, 0);
  root.add(neck);

  // Chest
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 0.2), bodyMat);
  chest.position.set(0, 1.33, 0.01);
  root.add(chest);

  // Upper back / lats
  const backUpper = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.12), accentMat);
  backUpper.position.set(0, 1.33, -0.06);
  root.add(backUpper);

  // Core / Waist & Belly
  const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.14, 0.26, 14), bodyMat);
  waist.position.set(0, 1.07, 0);
  root.add(waist);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), bodyMat);
  belly.position.set(0, 1.04, 0.05);
  root.add(belly);

  // Pelvis / dark shorts
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.17, 0.2, 14), shortsMat);
  pelvis.position.set(0, 0.87, 0);
  root.add(pelvis);

  // Shoulders
  const shoulderGeo = new THREE.SphereGeometry(0.075, 12, 10);
  const shoulderL = new THREE.Mesh(shoulderGeo, accentMat);
  shoulderL.position.set(-0.23, 1.41, 0);
  root.add(shoulderL);

  const shoulderR = new THREE.Mesh(shoulderGeo.clone(), accentMat);
  shoulderR.position.set(0.23, 1.41, 0);
  root.add(shoulderR);

  // Arms
  const armGeo = new THREE.CapsuleGeometry(0.052, 0.44, 6, 10);
  const armL = new THREE.Mesh(armGeo, bodyMat);
  armL.position.set(-0.27, 1.12, 0);
  armL.rotation.z = 0.14;
  root.add(armL);

  const armR = new THREE.Mesh(armGeo.clone(), bodyMat);
  armR.position.set(0.27, 1.12, 0);
  armR.rotation.z = -0.14;
  root.add(armR);

  // Legs
  const legGeo = new THREE.CapsuleGeometry(0.072, 0.64, 6, 10);
  const legL = new THREE.Mesh(legGeo, shortsMat);
  legL.position.set(-0.105, 0.41, 0);
  root.add(legL);

  const legR = new THREE.Mesh(legGeo.clone(), shortsMat);
  legR.position.set(0.105, 0.41, 0);
  root.add(legR);

  return {
    root,
    chest,
    backUpper,
    belly,
    waist,
    shoulderL,
    shoulderR,
    armL,
    armR,
    legL,
    legR,
  };
}

function applyMorphsToFallback(parts: FallbackMannequinParts, m: Avatar3DMorphValues): void {
  const mass = 0.88 + m.weight_mass * 0.34;
  const fat = m.body_fat;
  const train = m.training_progress;

  parts.chest.scale.set(
    mass * (0.94 + m.muscle_chest * 0.28 + train * 0.08),
    1 + train * 0.06,
    0.92 + m.muscle_chest * 0.38 + fat * 0.2
  );
  parts.backUpper.scale.set(
    mass * (0.92 + m.muscle_back * 0.42 + train * 0.1),
    1 + m.muscle_back * 0.08,
    0.9 + m.muscle_back * 0.32
  );

  const shoulderScale = 0.88 + m.muscle_shoulders * 0.42 + train * 0.12 + m.weight_mass * 0.12;
  const shoulderX = 0.215 + m.muscle_back * 0.045 + m.muscle_chest * 0.025 + m.weight_mass * 0.02;
  parts.shoulderL.position.x = -shoulderX;
  parts.shoulderR.position.x = shoulderX;
  parts.shoulderL.scale.setScalar(shoulderScale);
  parts.shoulderR.scale.setScalar(shoulderScale);

  const armThick = 0.86 + m.muscle_arms * 0.45 + m.weight_mass * 0.18 + fat * 0.1;
  parts.armL.position.x = -(shoulderX + 0.045);
  parts.armR.position.x = shoulderX + 0.045;
  parts.armL.scale.set(armThick, 1, armThick);
  parts.armR.scale.set(armThick, 1, armThick);

  const waistWidth = 0.86 + m.weight_mass * 0.25 + fat * 0.38 - m.muscle_core * 0.08;
  const waistDepth = 0.84 + m.weight_mass * 0.22 + fat * 0.45 + m.muscle_core * 0.06;
  parts.waist.scale.set(waistWidth, 1, waistDepth);

  const bellyScale = 0.62 + fat * 0.85 + m.weight_mass * 0.22 - m.muscle_core * 0.14;
  parts.belly.scale.set(
    Math.max(0.45, bellyScale),
    Math.max(0.55, 0.72 + fat * 0.5),
    Math.max(0.4, bellyScale * (0.85 + fat * 0.45))
  );
  parts.belly.position.z = 0.02 + fat * 0.06;

  const legThick = 0.88 + m.muscle_legs * 0.36 + m.weight_mass * 0.2 + fat * 0.12;
  parts.legL.scale.set(legThick, 1, legThick);
  parts.legR.scale.set(legThick, 1, legThick);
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
  onStatusChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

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
  const fallbackPartsRef = useRef<FallbackMannequinParts | null>(null);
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

    // Art Deco pedestal base disc + golden ring
    const pedestalGroup = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.82, 0.08, 32),
      new THREE.MeshStandardMaterial({
        color: 0x0b1224,
        metalness: 0.45,
        roughness: 0.55,
      })
    );
    disc.position.y = -0.04;
    pedestalGroup.add(disc);

    const goldRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.74, 0.014, 10, 48),
      new THREE.MeshStandardMaterial({
        color: 0xd4af37,
        metalness: 0.78,
        roughness: 0.25,
      })
    );
    goldRing.rotation.x = Math.PI / 2;
    goldRing.position.y = 0.005;
    pedestalGroup.add(goldRing);
    scene.add(pedestalGroup);

    // Fallback mannequin (shown until a real .glb loads)
    const fallback = createFallbackMannequin();
    scene.add(fallback.root);
    fallbackPartsRef.current = fallback;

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

      // Drive fallback mannequin when visible
      const fb = fallbackPartsRef.current;
      if (fb && fb.root.visible) {
        applyMorphsToFallback(fb, curr);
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
      if (autoRotateRef.current && rotationSpeedRef.current > 0) {
        const spin = dt * rotationSpeedRef.current * 0.85;
        if (activeModelGroupRef.current) {
          activeModelGroupRef.current.rotation.y += spin;
        } else if (fb && fb.root.visible) {
          fb.root.rotation.y += spin;
        }
      }

      controls.update();

      try {
        renderer.render(scene, camera);
      } catch (renderErr) {
        // Recover cleanly to fallback mannequin if an exotic GLB triggers a draw error
        if (activeModelGroupRef.current) {
          scene.remove(activeModelGroupRef.current);
          disposeObject3D(activeModelGroupRef.current);
          activeModelGroupRef.current = null;
          boundMorphsRef.current = [];
          mixerRef.current = null;
          clipsRef.current = [];
          activeActionRef.current = null;
          activeAnimationNameRef.current = null;
          if (fb) fb.root.visible = true;
          onStatusChangeRef.current?.({
            phase: 'fallback',
            message: `Фолбэк-режим: ошибка рендера загруженной модели (${
              renderErr instanceof Error ? renderErr.message : 'WebGL draw error'
            }).`,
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
      if (fallbackPartsRef.current) {
        scene.remove(fallbackPartsRef.current.root);
        disposeObject3D(fallbackPartsRef.current.root);
        fallbackPartsRef.current = null;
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
    if (fallbackPartsRef.current) {
      fallbackPartsRef.current.root.rotation.y = 0;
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

    const showFallback = (message: string) => {
      clearLoadedModel();
      if (fallbackPartsRef.current) {
        fallbackPartsRef.current.root.visible = true;
      }
      onStatusChangeRef.current?.({
        phase: 'fallback',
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

      if (fallbackPartsRef.current) {
        fallbackPartsRef.current.root.visible = false;
      }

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
            showFallback(
              `Файл «${modelUrl.trim()}» пока не найден (${res.status}). Показан интерактивный 3D-манекен — выберите yoshik_avatar.glb с устройства, Google Диска или положите его в public/models/yoshik_avatar.glb.`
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
            showFallback(
              `По пути «${modelUrl.trim()}» нет корректного .glb файла. Показан интерактивный 3D-манекен — выберите yoshik_avatar.glb с устройства или Google Диска.`
            );
            return;
          }
          bufferToParse = fetchedBuf;
        } else {
          showFallback(
            '3D-модель ещё не выбрана. Показан интерактивный 3D-манекен — загрузите yoshik_avatar.glb с устройства, Google Диска или укажите путь.'
          );
          return;
        }

        if (cancelled || !bufferToParse) return;

        // Validate binary GLB magic header before parsing so corrupt files fall back cleanly
        const header = new Uint8Array(bufferToParse.slice(0, 4));
        const hasGlbHeader =
          header.length === 4 &&
          header[0] === 0x67 &&
          header[1] === 0x6c &&
          header[2] === 0x54 &&
          header[3] === 0x46;
        if (!hasGlbHeader) {
          showFallback(
            `Файл «${modelLabel}» не является бинарным .glb (неверный заголовок glTF). Показан безопасный 3D-манекен.`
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
            : 'Не удалось загрузить .glb модель — включён безопасный 3D-фолбэк.';
        showFallback(`Фолбэк-режим: ${msg}`);
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [isWaitingForSource, modelBuffer, modelLabel, modelUrl, waitingMessage, webglError]);

  if (webglError) {
    return (
      <div className="w-full h-[360px] sm:h-[420px] rounded-xl border border-amber-500/40 bg-[#050914] p-4 flex flex-col items-center justify-center text-center gap-2">
        <div className="text-sm font-bold text-[#f5d77f]">Безопасный режим без WebGL</div>
        <p className="text-xs text-slate-300 max-w-sm leading-relaxed">{webglError}</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="w-full h-[360px] sm:h-[430px] rounded-xl overflow-hidden bg-[radial-gradient(circle_at_50%_38%,rgba(212,175,55,0.14),rgba(5,9,20,0.98)_72%)] border border-[#d4af37]/40 cursor-grab active:cursor-grabbing"
      aria-label="Интерактивный 3D-аватар (вращение мышью или касанием)"
    />
  );
};
