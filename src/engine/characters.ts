import * as THREE from "three";
import { parseModelRaw, normalizeSkeleton, parseClipFromJSON, reconstructClipFromJSON } from "./importer";
import { getModel, getAnimClips } from "./modelStore";
import type { CharacterDef, MaterialOverride } from "./types";

/** Load a data-URL string into a THREE.Texture (module-level cache). */
const textureCache = new Map<string, THREE.Texture>();
function loadTextureFromDataURL(dataURL: string, srgb = true): THREE.Texture {
  const cached = textureCache.get(dataURL);
  if (cached) return cached;
  const tex = new THREE.Texture();
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = dataURL;
  img.onload = () => {
    tex.image = img;
    tex.needsUpdate = true;
  };
  textureCache.set(dataURL, tex);
  return tex;
}

export interface CharacterRig {
  root: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  limbs?: { arms: THREE.Object3D[]; legs: THREE.Object3D[] };
  height: number;
}

/** The built-in blocky character with animatable arms and legs. */
export function buildBasicCharacter(
  color: string,
  materials?: Record<string, MaterialOverride[]>,
): CharacterRig {
  const bodyColor = materials?.["body"]?.[0]?.color ?? color;
  const skinColor = materials?.["skin"]?.[0]?.color ?? "#f0c9a0";
  const bodyRoughness = materials?.["body"]?.[0]?.roughness ?? 0.7;
  const bodyMetalness = materials?.["body"]?.[0]?.metalness ?? 0.05;
  const skinRoughness = materials?.["skin"]?.[0]?.roughness ?? 0.7;
  const skinMetalness = materials?.["skin"]?.[0]?.metalness ?? 0.05;

  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: bodyRoughness, metalness: bodyMetalness });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: skinRoughness, metalness: skinMetalness });
  const legMat = new THREE.MeshStandardMaterial({ color: "#39445a", roughness: 0.7, metalness: 0.05 });

  const root = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.6, 0.28), bodyMat);
  torso.name = "body";
  torso.position.y = 0.95;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skinMat);
  head.name = "skin";
  head.position.y = 1.44;

  const arms: THREE.Object3D[] = [];
  const legs: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const armPivot = new THREE.Group();
    armPivot.position.set(side * 0.32, 1.2, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.16), bodyMat);
    arm.name = "body";
    arm.position.y = -0.26;
    armPivot.add(arm);
    arms.push(armPivot);

    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.13, 0.66, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.64, 0.19), legMat);
    leg.name = "legs";
    leg.position.y = -0.32;
    legPivot.add(leg);
    legs.push(legPivot);
  }

  root.add(torso, head, ...arms, ...legs);
  root.traverse((n) => {
    const m = n as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });

  return { root, mixer: null, actions: new Map(), limbs: { arms, legs }, height: 1.6 };
}

const modelCache = new Map<string, { object: THREE.Object3D; clips: THREE.AnimationClip[] }>();

/** Exact port of legacy cloneSkinnedGroup. */
function cloneSkinnedGroup(src: THREE.Object3D): THREE.Object3D {
  const clone = src.clone(true);
  const boneMap = new Map<THREE.Object3D, THREE.Object3D>();
  const origBones: THREE.Bone[] = [];
  const clonedBones: THREE.Bone[] = [];
  src.traverse((c) => {
    if ((c as THREE.Bone).isBone) origBones.push(c as THREE.Bone);
  });
  clone.traverse((c) => {
    if ((c as THREE.Bone).isBone) clonedBones.push(c as THREE.Bone);
  });
  for (let i = 0; i < origBones.length; i++) {
    if (clonedBones[i]) boneMap.set(origBones[i]!, clonedBones[i]!);
  }
  clone.updateMatrixWorld(true);
  clone.traverse((child) => {
    if (!(child as THREE.SkinnedMesh).isSkinnedMesh) return;
    const mesh = child as THREE.SkinnedMesh;
    if (!mesh.skeleton) return;
    const newBones = mesh.skeleton.bones.map((b) => boneMap.get(b) || b);
    const newInverses: THREE.Matrix4[] = [];
    for (const b of newBones) {
      b.updateMatrixWorld(true);
      newInverses.push(new THREE.Matrix4().copy(b.matrixWorld).invert());
    }
    mesh.bind(new THREE.Skeleton(newBones, newInverses));
  });
  return clone;
}

/** Sanitize a filename to use as a clip name. */
function sanitizeClipName(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_\- ]/g, "_");
}

export async function loadCharacterModel(modelId: string) {
  let entry = modelCache.get(modelId);
  if (!entry) {
    const stored = await getModel(modelId);
    if (!stored) return null;
    const parsed = await parseModelRaw(stored.buffer, stored.ext);
    // Rename clips based on filename (mirrors how legacy stores clip names)
    const baseName = sanitizeClipName(stored.name);
    if (parsed.clips.length === 1) {
      parsed.clips[0]!.name = baseName;
    } else {
      parsed.clips.forEach((clip, i) => {
        clip.name = parsed.clips.length === 1 ? baseName : `${baseName}_${i + 1}`;
      });
    }

    // Merge separately-imported animation clips from IndexedDB
    const extraClipData = await getAnimClips(modelId);
    if (extraClipData.length > 0) {
      const existingNames = new Set(parsed.clips.map((c) => c.name));
      for (const ac of extraClipData) {
        try {
          const clip = reconstructClipFromJSON(ac.clip);
          if (existingNames.has(clip.name)) {
            const idx = parsed.clips.findIndex((c) => c.name === clip.name);
            if (idx >= 0) parsed.clips[idx] = clip;
          } else {
            parsed.clips.push(clip);
          }
        } catch {
          // skip malformed clip
        }
      }
    }

    normalizeSkeleton(parsed.object);
    entry = { object: parsed.object, clips: parsed.clips };
    modelCache.set(modelId, entry);
  }
  return entry;
}

export function invalidateCharacterModel(modelId: string) {
  modelCache.delete(modelId);
}

/**
 * Builds a character rig from an imported skinned model.
 * Exact port of the legacy renderCharacters pattern:
 *   cloneSkinnedGroup → find SkinnedMesh → AnimationMixer(mesh) → clipAction(parseClipFromJSON)
 */
export function buildModelCharacter(
  source: { object: THREE.Object3D; clips: THREE.AnimationClip[] },
  def: CharacterDef,
): CharacterRig {
  const clone = cloneSkinnedGroup(source.object);

  // Find the SkinnedMesh in the clone
  let skinnedMesh: THREE.SkinnedMesh | null = null;
  clone.traverse((child) => {
    if ((child as THREE.SkinnedMesh).isSkinnedMesh && !skinnedMesh)
      skinnedMesh = child as THREE.SkinnedMesh;
  });

  // Center vertically
  const box = new THREE.Box3().setFromObject(clone);
  clone.position.y -= box.min.y;
  clone.traverse((n: THREE.Object3D) => {
    const m = n as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });

  const root = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(clone);
  root.add(inner);

  // Legacy: mixer is always created on the mesh, not the group
  const mixerRoot = skinnedMesh || clone;
  const mixer = new THREE.AnimationMixer(mixerRoot);
  const actions = new Map<string, THREE.AnimationAction>();

  // Create actions — match legacy exactly:
  //   mixer.clipAction(parseClipFromJSON(clips[0]))
  // Strip root-bone position tracks (Hips.position etc.) that lift the character off the ground
  const stripRootPos = (clip: THREE.AnimationClip): THREE.AnimationClip => {
    const c = clip.clone();
    c.tracks = c.tracks.filter((t) => {
      const n = t.name.toLowerCase();
      return !(n.includes("hips") && t.name.endsWith(".position"));
    });
    return c;
  };
  for (const state of ["idle", "walk", "run", "jump"] as const) {
    const clipName = def.animations[state];
    if (!clipName) continue;
    const clip = source.clips.find((c) => c.name === clipName);
    if (clip) {
      try {
        actions.set(state, mixer.clipAction(stripRootPos(parseClipFromJSON(clip))));
      } catch {
        // legacy wraps in try/catch — silently ignore
      }
    }
  }

  // Fallback: use first clip for idle
  if (!actions.has("idle") && source.clips.length > 0) {
    try {
      actions.set("idle", mixer.clipAction(stripRootPos(parseClipFromJSON(source.clips[0]!))));
    } catch {
      // silently ignore
    }
  }

  root.scale.setScalar(def.scale || 1);

  // Apply material overrides (first material slot per mesh)
  if (def.materials) {
    clone.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const slots = def.materials![mesh.name];
      if (!slots || slots.length === 0) return;
      const override = slots[0]; // Apply first material slot
      if (!override) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (override.color) mat.color.set(override.color);
      if (override.roughness != null) mat.roughness = override.roughness;
      if (override.metalness != null) mat.metalness = override.metalness;
      const texKeys: (keyof MaterialOverride)[] = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap"];
      for (const key of texKeys) {
        if (!(key in override)) continue; // skip keys not declared — keep original texture
        const newVal = override[key] as string | undefined;
        if (newVal) {
          if (!textureCache.has(newVal)) textureCache.set(newVal, loadTextureFromDataURL(newVal, key === "map" || key === "emissiveMap"));
          (mat as any)[key] = textureCache.get(newVal);
        } else {
          (mat as any)[key] = null;
        }
      }
      mat.needsUpdate = true;
    });
  }

  return { root, mixer, actions, height: 1.7 * (def.scale || 1) };
}

/** Procedural walk cycle for the built-in character. */
export function animateLimbs(rig: CharacterRig, speed: number, time: number) {
  if (!rig.limbs) return;
  const swing = speed > 0.1 ? Math.sin(time * (6 + speed)) * Math.min(0.9, 0.25 + speed * 0.09) : 0;
  rig.limbs.arms.forEach((a, i) => {
    a.rotation.x = i === 0 ? swing : -swing;
  });
  rig.limbs.legs.forEach((l, i) => {
    l.rotation.x = i === 0 ? -swing : swing;
  });
}

/** Starts the clip mapped to an animation state. */
export function playAnimation(rig: CharacterRig, def: CharacterDef, state: string) {
  if (!rig.mixer) return;
  const action = rig.actions.get(state);
  if (!action) return;
  if (action.isRunning()) return;
  for (const other of rig.actions.values()) {
    if (other !== action) other.stop();
  }
  action.reset().play();
}
