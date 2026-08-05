import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { fitToUnitSize, normalizeMaterials } from "./materials";

export const SUPPORTED_EXT = ["glb", "gltf", "fbx", "obj"] as const;

export function extOf(filename: string) {
  return filename.split(".").pop()?.toLowerCase() ?? "";
}

export interface ParsedModel {
  object: THREE.Object3D;
  clips: THREE.AnimationClip[];
}

/**
 * Normalizes an imported model's skeleton by finding bones by NAME in the hierarchy
 * and rebinding with preserved original boneInverses. Mirrors legacy normalizeImportedGroup.
 * This is CRITICAL for Mixamo/skinned models to animate correctly.
 * Scales to targetHeight (default 1.7) so boneInverses match final render scale.
 */
export function normalizeSkeleton(
  root: THREE.Object3D,
  targetHeight = 1.7,
): { cx: number; cz: number } {
  const savedP = root.position.clone();
  const savedQ = root.quaternion.clone();
  const savedS = root.scale.clone();
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  root.scale.set(1, 1, 1);
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  root.position.copy(savedP);
  root.quaternion.copy(savedQ);
  root.scale.copy(savedS);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 0.01);
  const sc = targetHeight / maxDim;
  root.scale.setScalar(sc);
  root.position.set(0, 0, 0);
  root.updateMatrixWorld(true);

  root.traverse((child) => {
    const mesh = child as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
    const bones: THREE.Bone[] = [];
    const inv: THREE.Matrix4[] = [];
    for (let i = 0; i < mesh.skeleton.bones.length; i++) {
      const b = mesh.skeleton.bones[i];
      if (!b) continue;
      let found: THREE.Object3D | null = null;
      root.traverse((c) => {
        if ((c as THREE.Bone).isBone && c.name === b.name && !found) found = c;
      });
      bones.push((found || b) as THREE.Bone);
      const origInv = mesh.skeleton.boneInverses[i];
      if (origInv) inv.push(origInv);
    }
    mesh.bind(new THREE.Skeleton(bones, inv));
  });

  return { cx: center.x * sc, cz: center.z * sc };
}

/** Parses a model and keeps its animation clips and rig intact (no re-fit). */
export async function parseModelRaw(buffer: ArrayBuffer, ext: string): Promise<ParsedModel> {
  const manager = new THREE.LoadingManager();
  let object: THREE.Object3D;
  let clips: THREE.AnimationClip[] = [];

  if (ext === "glb" || ext === "gltf") {
    const gltf = await new GLTFLoader(manager).parseAsync(buffer, "");
    object = gltf.scene;
    clips = gltf.animations ?? [];
  } else if (ext === "fbx") {
    const fbx = new FBXLoader(manager).parse(buffer, "");
    object = fbx;
    clips = fbx.animations ?? [];
  } else if (ext === "obj") {
    object = new OBJLoader(manager).parse(new TextDecoder().decode(buffer));
  } else {
    throw new Error(`Unsupported model format: .${ext}`);
  }

  normalizeMaterials(object);
  return { object, clips };
}

/**
 * Create fresh track instances from an AnimationClip to break references
 * to original bone objects. Each track's constructor is preserved so
 * QuaternionKeyframeTrack, VectorKeyframeTrack, etc. are recreated correctly.
 * Without this, mixer tracks retain references to bones from the source
 * object, not the clone.
 */
export function parseClipFromJSON(clip: THREE.AnimationClip): THREE.AnimationClip {
  const parsed = new THREE.AnimationClip(clip.name, clip.duration);
  parsed.tracks = clip.tracks.map((t) => {
    const Ctor = t.constructor as any;
    return new Ctor(t.name, new Float32Array(t.times), new Float32Array(t.values), t.getInterpolation());
  });
  return parsed;
}

export function reconstructClipFromJSON(json: any): THREE.AnimationClip {
  const trackTypes: Record<string, any> = {
    VectorKeyframeTrack: THREE.VectorKeyframeTrack,
    QuaternionKeyframeTrack: THREE.QuaternionKeyframeTrack,
    NumberKeyframeTrack: THREE.NumberKeyframeTrack,
    StringKeyframeTrack: THREE.StringKeyframeTrack,
    BooleanKeyframeTrack: THREE.BooleanKeyframeTrack,
  };
  const clip = new THREE.AnimationClip(json.name || "", json.duration || 0);
  clip.tracks = (json.tracks || []).map((t: any) => {
    const Ctor = trackTypes[t.type] || THREE.KeyframeTrack;
    return new Ctor(t.name, t.times, t.values, t.interpolation ?? THREE.InterpolateLinear);
  });
  return clip;
}

export async function parseModel(buffer: ArrayBuffer, ext: string): Promise<THREE.Object3D> {
  const { object } = await parseModelRaw(buffer, ext);
  return fitToUnitSize(object, 1);
}

/**
 * Extract a texture to a data-URL string so it can be serialized into the
 * CharacterDef JSON and persisted. Returns null if the texture is missing.
 */
export function textureToDataURL(texture: THREE.Texture | null | undefined): string | null {
  if (!texture?.image) return null;
  const canvas = document.createElement("canvas");
  const image = texture.image as any;
  canvas.width = image.width ?? 256;
  canvas.height = image.height ?? 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/**
 * Extract material properties from a MeshStandardMaterial into a serializable object.
 */
export function extractMaterialInfo(mat: THREE.Material): Record<string, any> {
  const info: Record<string, any> = {};
  if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    const m = mat as THREE.MeshStandardMaterial;
    info["color"] = "#" + m.color.getHexString();
    info["roughness"] = m.roughness;
    info["metalness"] = m.metalness;
    info["map"] = textureToDataURL(m.map);
    info["normalMap"] = textureToDataURL(m.normalMap);
    info["roughnessMap"] = textureToDataURL(m.roughnessMap);
    info["metalnessMap"] = textureToDataURL(m.metalnessMap);
    info["emissiveMap"] = textureToDataURL(m.emissiveMap);
  }
  return info;
}
