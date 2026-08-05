import * as THREE from "three";

/**
 * Imported models arrive with wildly inconsistent materials: FBX exports use
 * legacy Phong/Lambert with black speculars, OBJ files often have no material
 * at all, and texture maps come in with the wrong color space. This normalizes
 * everything to PBR standard materials so imports render like native content.
 */
export function normalizeMaterials(root: THREE.Object3D) {
  root.traverse((child) => {
    const meshChild = child as THREE.Mesh;
    if (!meshChild.isMesh) return;

    meshChild.castShadow = true;
    meshChild.receiveShadow = true;
    if (meshChild.geometry && !meshChild.geometry.attributes['normal']) {
      meshChild.geometry.computeVertexNormals();
    }

    const source = meshChild.material;
    if (!source) {
      meshChild.material = new THREE.MeshStandardMaterial({
        color: 0xcccccc,
        roughness: 0.75,
        metalness: 0.05,
      });
      return;
    }

    const list = Array.isArray(source) ? source : [source];
    const converted = list.map((m) => convertMaterial(m as THREE.Material));
    meshChild.material = Array.isArray(source) ? converted : converted[0]!;
  });
}

const TEXTURE_KEYS = [
  "map",
  "emissiveMap",
  "specularMap",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "alphaMap",
] as const;

function hasImageData(tex: THREE.Texture): boolean {
  const img = tex.image;
  if (!img) return false;
  if (img instanceof HTMLImageElement || img instanceof HTMLCanvasElement || img instanceof ImageBitmap) return true;
  const anyImg = img as any;
  if (anyImg.width && anyImg.height) return true;
  return false;
}

function convertMaterial(material: THREE.Material): THREE.Material {
  const any = material as unknown as Record<string, unknown>;

  // Fix color space on every texture before anything else.
  for (const key of TEXTURE_KEYS) {
    const tex = any[key] as THREE.Texture | undefined;
    if (!tex) continue;
    if (key === "map" || key === "emissiveMap") tex.colorSpace = THREE.SRGBColorSpace;
    else tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    const std = material as THREE.MeshStandardMaterial;
    // Fully-metal-with-no-env reads as pure black; soften it.
    if (std.metalness > 0.9 && !std.metalnessMap) std.metalness = 0.6;
    if (std.roughness === 0 && !std.roughnessMap) std.roughness = 0.4;
    std.side = std.transparent ? THREE.DoubleSide : THREE.FrontSide;
    std.needsUpdate = true;
    return std;
  }

  const color = (any['color'] as THREE.Color | undefined)?.clone() ?? new THREE.Color(0xcccccc);
  // Legacy exporters frequently write a black diffuse with the real color in
  // the texture; keep it white so the texture shows through.
  if (any['map'] && color.r + color.g + color.b < 0.05) color.setRGB(1, 1, 1);

  const std = new THREE.MeshStandardMaterial({
    color,
    map: (any['map'] as THREE.Texture) ?? null,
    normalMap: (any['normalMap'] as THREE.Texture) ?? null,
    aoMap: (any['aoMap'] as THREE.Texture) ?? null,
    alphaMap: (any['alphaMap'] as THREE.Texture) ?? null,
    emissive: (any['emissive'] as THREE.Color) ?? new THREE.Color(0x000000),
    emissiveMap: (any['emissiveMap'] as THREE.Texture) ?? null,
    transparent: Boolean(any['transparent']),
    opacity: typeof any['opacity'] === "number" ? (any['opacity'] as number) : 1,
    vertexColors: Boolean(any['vertexColors']),
    roughness: 0.75,
    metalness: 0.05,
    side: any['side'] === THREE.DoubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  std.name = material.name;
  material.dispose();
  return std;
}

/** Center a model on origin and scale it so its largest axis is `target` units. */
export function fitToUnitSize(object: THREE.Object3D, target = 1) {
  const boxed = new THREE.Box3().setFromObject(object);
  const size = boxed.getSize(new THREE.Vector3());
  const center = boxed.getCenter(new THREE.Vector3());
  const max = Math.max(size.x, size.y, size.z) || 1;
  const scale = target / max;

  const wrapper = new THREE.Group();
  object.position.sub(center);
  object.position.y += size.y / 2;
  object.scale.setScalar(1);
  wrapper.add(object);
  wrapper.scale.setScalar(scale);
  return wrapper;
}