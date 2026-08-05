import type { CharacterDef, PropDef, SceneData, ShapeKind, TerrainDef } from "./types";

function terrain(
  key: string,
  label: string,
  color: string,
  shape: ShapeKind,
  height: number,
  opacity = 1,
  solid = true,
): TerrainDef {
  return { key, label, color, shape, height, opacity, solid };
}

function prop(
  key: string,
  label: string,
  color: string,
  shape: ShapeKind,
  size: number,
): PropDef {
  return { key, label, kind: "shape", color, shape, size };
}

export function defaultTerrain(): TerrainDef[] {
  return [
    terrain("grass", "Grass", "#4c9f4f", "slab", 0.2),
    terrain("sand", "Sand", "#e0c46a", "slab", 0.18),
    terrain("dirt", "Dirt", "#8d6e33", "block", 1),
    terrain("stone", "Rock", "#9aa1ab", "block", 1),
    terrain("brick", "Brick", "#b0503a", "block", 1),
    terrain("snow", "Snow", "#f1f5fb", "block", 1),
    terrain("water", "Water", "#38b6e8", "slab", 0.12, 0.72, false),
  ];
}

export function defaultProps(): PropDef[] {
  return [
    prop("tree", "Tree", "#2f7a33", "tree", 1.6),
    prop("flower", "Flower", "#ffd93d", "flower", 0.5),
    prop("rock", "Boulder", "#8d949e", "sphere", 0.7),
    prop("crate", "Crate", "#a9772f", "block", 0.8),
    prop("pillar", "Pillar", "#cbd2dc", "cylinder", 2),
    prop("cone", "Cone", "#e07a5f", "cone", 1),
  ];
}

export function basicCharacter(key: string, name: string, color: string): CharacterDef {
  return {
    key,
    name,
    kind: "basic",
    color,
    scale: 1,
    speed: 4.5,
    sprint: 8,
    jump: 7,
    gravity: 18,
    clips: [],
    animations: {},
    customAnims: [],
    hotkeys: {},
  };
}

export function defaultCharacters(): CharacterDef[] {
  return [basicCharacter("hero", "Hero", "#f2b544")];
}

export function emptyScene(): SceneData {
  const terrainMap: Record<string, TerrainDef> = {};
  const terrainOrder: string[] = [];
  for (const t of defaultTerrain()) {
    terrainMap[t.key] = t;
    terrainOrder.push(t.key);
  }
  const propMap: Record<string, PropDef> = {};
  const propOrder: string[] = [];
  for (const p of defaultProps()) {
    propMap[p.key] = p;
    propOrder.push(p.key);
  }

  const charMap: Record<string, CharacterDef> = {};
  const charOrder: string[] = [];
  for (const c of defaultCharacters()) {
    charMap[c.key] = c;
    charOrder.push(c.key);
  }

  const cells: Record<string, string> = {};
  for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) cells[`${r},${c}`] = "grass";

  return {
    floors: [{ name: "Floor 1", cells, rotations: {} }],
    props: [],
    terrain: terrainMap,
    terrainOrder,
    propDefs: propMap,
    propOrder,
    characters: charMap,
    characterOrder: charOrder,
    characterInstances: [],
  };
}
