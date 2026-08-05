export type Vec3 = [number, number, number];

export type ShapeKind =
  | "slab"
  | "block"
  | "sphere"
  | "cone"
  | "cylinder"
  | "pyramid"
  | "tree"
  | "flower";

export const SHAPE_KINDS: ShapeKind[] = [
  "slab",
  "block",
  "sphere",
  "cone",
  "cylinder",
  "pyramid",
  "tree",
  "flower",
];

/** One piece of a multi-part terrain model, editable in the Customize builder. */
export interface PartDef {
  id: string;
  kind: "shape" | "model";
  shape: ShapeKind;
  color: string;
  opacity: number;
  roughness: number;
  metalness: number;
  collide: boolean;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  modelId?: string;
  modelExt?: string;
  /** Per-mesh material slots keyed by mesh name. Each mesh can have multiple materials. */
  materials?: Record<string, MaterialOverride[]>;
}

/** A paintable ground material. Terrain lives on the grid, one entry per cell. */
export interface TerrainDef {
  key: string;
  label: string;
  color: string;
  shape: ShapeKind;
  height: number;
  opacity: number;
  solid: boolean;
  /** When present, the tile is rendered from these parts instead of `shape`. */
  parts?: PartDef[];
}

/** A placeable object. Props float above terrain and never replace it. */
export interface PropDef {
  key: string;
  label: string;
  /** "shape" = primitive built in-engine, "model" = imported mesh from IndexedDB */
  kind: "shape" | "model";
  color: string;
  shape: ShapeKind;
  size: number;
  /** IndexedDB key for imported models */
  modelId?: string;
  modelExt?: string;
  /** Per-mesh material slots keyed by mesh name. Each mesh can have multiple materials. */
  materials?: Record<string, MaterialOverride[]>;
}

export interface PropInstance {
  id: string;
  defKey: string;
  name: string;
  floor: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export type AnimState = "idle" | "walk" | "run" | "jump";
export const ANIM_STATES: AnimState[] = ["idle", "walk", "run", "jump"];

/** A named custom animation clip (imported from a separate file). */
export interface CustomAnim {
  name: string;
  /** Serialized THREE.AnimationClip JSON */
  clip: object;
}

/** A single material definition (like a Blender/Maya material slot). */
export interface MaterialOverride {
  /** Display name, e.g. "Material.001" */
  name?: string;
  color?: string;
  roughness?: number;
  metalness?: number;
  /** Texture maps stored as data-URL strings. */
  map?: string;
  normalMap?: string;
  roughnessMap?: string;
  metalnessMap?: string;
  emissiveMap?: string;
}

/** A keyboard hotkey that triggers an animation during play mode. */
export interface HotkeyBinding {
  /** e.g. "KeyF", "Digit1" */
  code: string;
  /** Display label, e.g. "F" */
  display: string;
  /** Animation state or custom animation name to play */
  anim: string;
  /** Whether to loop the animation */
  loop: boolean;
}

/** A playable character: either a built-in blocky rig or an imported model. */
export interface CharacterDef {
  key: string;
  name: string;
  kind: "basic" | "model";
  color: string;
  scale: number;
  speed: number;
  sprint: number;
  jump: number;
  gravity: number;
  modelId?: string;
  modelExt?: string;
  /** Clip names available on the imported model. */
  clips: string[];
  /** anim state -> clip name */
  animations: Partial<Record<AnimState, string>>;
  /** Named custom animations imported from separate files. */
  customAnims: CustomAnim[];
  /** Keyboard hotkey bindings for play mode. */
  hotkeys: Record<string, HotkeyBinding>;
  /** Per-mesh material slots keyed by mesh name. Each mesh can have multiple materials. */
  materials?: Record<string, MaterialOverride[]>;
}

export interface CharacterInstance {
  id: string;
  defKey: string;
  floor: number;
  /** grid cell */
  row: number;
  col: number;
  rotation: number;
}

export interface FloorData {
  name: string;
  /** "row,col" -> terrain key */
  cells: Record<string, string>;
  /** "row,col" -> y rotation in radians */
  rotations: Record<string, number>;
}

export interface SceneData {
  floors: FloorData[];
  props: PropInstance[];
  terrain: Record<string, TerrainDef>;
  terrainOrder: string[];
  propDefs: Record<string, PropDef>;
  propOrder: string[];
  characters: Record<string, CharacterDef>;
  characterOrder: string[];
  characterInstances: CharacterInstance[];
}

export interface ProjectVersion {
  id: string;
  parentId: string | null;
  name: string;
  creator: string;
  createdAt: number;
  data: SceneData;
}

export interface Project {
  id: string;
  name: string;
  creator: string;
  createdAt: number;
  updatedAt: number;
  versions: ProjectVersion[];
  currentVersionId: string;
}

export type EditorMode = "terrain" | "objects" | "play";
export type TerrainTool = "paint" | "fill" | "erase" | "rotate";
export type ObjectTool = "select" | "place" | "translate" | "rotate" | "scale";

export const CELL = 1;
export const FLOOR_HEIGHT = 2;

/** Fills in fields added after a scene was first saved. */
export function migrateScene(scene: SceneData): SceneData {
  const migrated = {
    ...scene,
    characters: scene.characters ?? {},
    characterOrder: scene.characterOrder ?? [],
    characterInstances: scene.characterInstances ?? [],
  };

  const migrateMaterials = (mats?: Record<string, any>): Record<string, MaterialOverride[]> | undefined => {
    if (!mats) return undefined;
    const out: Record<string, MaterialOverride[]> = {};
    for (const [meshName, val] of Object.entries(mats)) {
      if (Array.isArray(val)) {
        out[meshName] = val;
      } else if (val && typeof val === "object") {
        // Old format: single MaterialOverride → wrap in array
        out[meshName] = [val as MaterialOverride];
      }
    }
    return out;
  };

  // Migrate character defs to include new fields
  for (const key of Object.keys(migrated.characters)) {
    const c = migrated.characters[key];
    if (c) {
      if (!c.customAnims) c.customAnims = [];
      if (!c.hotkeys) c.hotkeys = {};
      c.materials = migrateMaterials(c.materials) ?? {};
    }
  }

  // Migrate prop defs
  const propDefs = migrated.propDefs ?? (migrated as any).propDefs ?? {};
  for (const key of Object.keys(propDefs)) {
    const p = propDefs[key];
    if (p?.materials) {
      const migrated_mats = migrateMaterials(p.materials);
      if (migrated_mats) p.materials = migrated_mats;
    }
  }
  migrated.propDefs = propDefs;

  return migrated;
}
