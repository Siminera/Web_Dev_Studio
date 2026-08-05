import * as THREE from "three";
import { buildParts, buildShape, partsHeight } from "./shapes";
import { parseModel } from "./importer";
import { getModel } from "./modelStore";
import { FLOOR_HEIGHT, type SceneData } from "./types";

export interface CellHit {
  row: number;
  col: number;
  floor: number;
}

/**
 * Owns every terrain tile. Terrain is grid-bound: exactly one tile per cell per
 * floor. Props are handled by PropsLayer and never touch this data.
 */
export class TerrainLayer {
  readonly group = new THREE.Group();
  /** Invisible plane used to pick empty cells. */
  private readonly pickPlane: THREE.Mesh;
  private heights = new Map<string, number>();
  private signature = "";
  private partModels = new Map<string, THREE.Object3D>();

  constructor() {
    this.group.name = "Terrain";
    const geometry = new THREE.PlaneGeometry(400, 400);
    const material = new THREE.MeshBasicMaterial({ visible: false });
    this.pickPlane = new THREE.Mesh(geometry, material);
    this.pickPlane.rotation.x = -Math.PI / 2;
    this.pickPlane.name = "TerrainPickPlane";
  }

  get pickTargets(): THREE.Object3D[] {
    return [this.group, this.pickPlane];
  }

  attach(parent: THREE.Object3D) {
    parent.add(this.group);
    parent.add(this.pickPlane);
  }

  setActiveFloor(floor: number) {
    this.pickPlane.position.y = floor * FLOOR_HEIGHT;
  }

  sync(scene: SceneData, force = false) {
    const signature = JSON.stringify(
      scene.floors.map((f) => [f.cells, f.rotations]),
    ) + JSON.stringify(scene.terrain);
    if (!force && signature === this.signature) return;
    this.signature = signature;

    this.clear();
    this.heights.clear();

    scene.floors.forEach((floor, floorIndex) => {
      const baseY = floorIndex * FLOOR_HEIGHT;
      for (const key of Object.keys(floor.cells)) {
        const defKey = floor.cells[key]!;
        const def = scene.terrain[defKey];
        if (!def) continue;
        const [rowStr, colStr] = key.split(",");
        const row = Number(rowStr);
        const col = Number(colStr);

        const usesParts = Boolean(def.parts && def.parts.length);
        const tile = usesParts
          ? buildParts(def.parts!, (part, node) => void this.attachPartModel(part.modelId!, node))
          : buildShape(def.shape, def.color, def.height, def.opacity);
        tile.position.set(col + 0.5, baseY, row + 0.5);
        tile.rotation.y = floor.rotations[key] ?? 0;
        tile.userData = { type: "terrain", row, col, floor: floorIndex };
        this.group.add(tile);

        const top = baseY + (usesParts ? partsHeight(def.parts!) : def.height);
        const prev = this.heights.get(key) ?? -Infinity;
        if (top > prev) this.heights.set(key, top);
      }
    });
  }

  private async attachPartModel(modelId: string, node: THREE.Group) {
    try {
      let template = this.partModels.get(modelId);
      if (!template) {
        const stored = await getModel(modelId);
        if (!stored) return;
        template = await parseModel(stored.buffer, stored.ext);
        this.partModels.set(modelId, template);
      }
      node.add(template.clone(true));
    } catch (error) {
      console.error("Failed to load terrain part model", error);
    }
  }

  /** Surface height at a world position, used for stacking props and walking. */
  heightAt(x: number, z: number) {
    const col = Math.floor(x);
    const row = Math.floor(z);
    return this.heights.get(`${row},${col}`) ?? 0;
  }

  cellFromPoint(point: THREE.Vector3): CellHit {
    return { row: Math.floor(point.z), col: Math.floor(point.x), floor: 0 };
  }

  private clear() {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      child.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry?.dispose?.();
      });
    }
  }

  dispose() {
    this.clear();
    this.pickPlane.geometry.dispose();
  }
}
