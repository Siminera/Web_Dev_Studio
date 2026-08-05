import * as THREE from "three";
import type { PartDef, ShapeKind } from "./types";

const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();

function box(w: number, h: number, d: number) {
  const k = `b${w}_${h}_${d}`;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(w, h, d));
  return geoCache.get(k)!;
}
function cyl(rt: number, rb: number, h: number, seg: number) {
  const k = `c${rt}_${rb}_${h}_${seg}`;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.CylinderGeometry(rt, rb, h, seg));
  return geoCache.get(k)!;
}
function sph(r: number) {
  const k = `s${r}`;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.SphereGeometry(r, 16, 12));
  return geoCache.get(k)!;
}

export function standardMaterial(color: string, opacity = 1, roughness = 0.82, metalness = 0.05) {
  const k = `${color}|${opacity}|${roughness}|${metalness}`;
  let m = matCache.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness,
      metalness,
      transparent: opacity < 1,
      opacity,
    });
    matCache.set(k, m);
  }
  return m;
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, y: number) {
  const m = new THREE.Mesh(geometry, material);
  m.position.y = y;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Builds a primitive shape whose base sits at y = 0 and which fits inside a
 * 1x1 cell footprint (scaled by `size` in height).
 */
export function buildShape(
  shape: ShapeKind,
  color: string,
  size: number,
  opacity = 1,
): THREE.Group {
  const group = new THREE.Group();
  const mat = standardMaterial(color, opacity);

  switch (shape) {
    case "slab":
      group.add(mesh(box(1, size, 1), mat, size / 2));
      break;
    case "block":
      group.add(mesh(box(1, size, 1), mat, size / 2));
      break;
    case "sphere":
      group.add(mesh(sph(size / 2), mat, size / 2));
      break;
    case "cone":
      group.add(mesh(cyl(0.001, 0.45, size, 20), mat, size / 2));
      break;
    case "cylinder":
      group.add(mesh(cyl(0.4, 0.4, size, 20), mat, size / 2));
      break;
    case "pyramid":
      group.add(mesh(cyl(0.001, 0.7, size, 4), mat, size / 2));
      break;
    case "tree": {
      const trunk = standardMaterial("#7a5230", opacity);
      group.add(mesh(cyl(0.09, 0.12, size * 0.45, 8), trunk, size * 0.22));
      group.add(mesh(cyl(0.001, 0.38, size * 0.5, 10), mat, size * 0.7));
      group.add(mesh(cyl(0.001, 0.28, size * 0.4, 10), mat, size * 0.98));
      break;
    }
    case "flower": {
      const stem = standardMaterial("#4c9f4f", opacity);
      group.add(mesh(cyl(0.02, 0.02, size * 0.7, 6), stem, size * 0.35));
      group.add(mesh(sph(size * 0.22), mat, size * 0.78));
      break;
    }
  }
  return group;
}

/** Visual height of a shape, used for stacking props on top of terrain. */
export function shapeHeight(shape: ShapeKind, size: number) {
  if (shape === "tree") return size * 1.2;
  return size;
}

/** Builds a tile from an authored multi-part terrain model. */
export function buildParts(parts: PartDef[], onModel?: (part: PartDef, node: THREE.Group) => void) {
  const group = new THREE.Group();
  for (const part of parts) {
    const node = new THREE.Group();
    if (part.kind === "model" && part.modelId) {
      onModel?.(part, node);
    } else {
      const material = standardMaterial(part.color, part.opacity, part.roughness, part.metalness);
      const shaped = buildShape(part.shape, part.color, 1, part.opacity);
      shaped.traverse((n) => {
        const m = n as THREE.Mesh;
        if (m.isMesh) m.material = material;
      });
      node.add(shaped);
    }
    node.position.set(...part.position);
    node.rotation.set(...part.rotation);
    node.scale.set(...part.scale);
    node.userData['partId'] = part.id;
    group.add(node);
  }
  return group;
}

/** Highest point of an authored tile, used for stacking and walking. */
export function partsHeight(parts: PartDef[]) {
  let top = 0;
  for (const part of parts) {
    if (part.collide === false) continue;
    const h = part.position[1] + part.scale[1];
    if (h > top) top = h;
  }
  return top;
}

export function defaultPart(id: string, shape: ShapeKind = "block", color = "#8d949e"): PartDef {
  return {
    id,
    kind: "shape",
    shape,
    color,
    opacity: 1,
    roughness: 0.82,
    metalness: 0.05,
    collide: true,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
}
