import { create } from "zustand";
import { commitScene } from "@/engine/storage";
import { migrateScene } from "@/engine/types";
import type {
  CharacterDef,
  CharacterInstance,
  EditorMode,
  ObjectTool,
  PartDef,
  PropDef,
  PropInstance,
  SceneData,
  TerrainDef,
  TerrainTool,
  Vec3,
} from "@/engine/types";
import { uid } from "@/engine/storage";

const MAX_HISTORY = 80;

function clone(data: SceneData): SceneData {
  return JSON.parse(JSON.stringify(data)) as SceneData;
}

interface EditorState {
  projectId: string;
  projectName: string;
  scene: SceneData;
  mode: EditorMode;
  terrainTool: TerrainTool;
  objectTool: ObjectTool;
  activeTerrain: string;
  activePropDef: string | null;
  selectedPropId: string | null;
  currentFloor: number;
  gridVisible: boolean;
  past: SceneData[];
  future: SceneData[];
  dirty: number;

  init: (projectId: string, projectName: string, scene: SceneData) => void;
  setMode: (mode: EditorMode) => void;
  setTerrainTool: (tool: TerrainTool) => void;
  setObjectTool: (tool: ObjectTool) => void;
  setActiveTerrain: (key: string) => void;
  setActivePropDef: (key: string | null) => void;
  selectProp: (id: string | null) => void;
  setFloor: (index: number) => void;
  toggleGrid: () => void;

  beginStroke: () => void;
  paintCell: (row: number, col: number, key: string | null) => void;
  fillFrom: (row: number, col: number, key: string | null) => void;
  rotateCell: (row: number, col: number) => void;

  addProp: (defKey: string, position: Vec3) => void;
  updateProp: (id: string, patch: Partial<PropInstance>) => void;
  deleteProp: (id: string) => void;
  duplicateProp: (id: string) => void;

  activeCharacter: string | null;
  placingCharacter: boolean;
  playAsId: string | null;

  setActiveCharacter: (key: string | null) => void;
  setPlacingCharacter: (placing: boolean) => void;
  setPlayAsId: (id: string | null) => void;
  addCharacterDef: (def: CharacterDef) => void;
  updateCharacterDef: (key: string, patch: Partial<CharacterDef>) => void;
  removeCharacterDef: (key: string) => void;
  placeCharacter: (defKey: string, row: number, col: number) => void;
  updateCharacterInstance: (id: string, patch: Partial<CharacterInstance>) => void;
  removeCharacterInstance: (id: string) => void;

  updateTerrainDef: (key: string, patch: Partial<TerrainDef>) => void;
  removeTerrainDef: (key: string) => void;
  setTerrainParts: (key: string, parts: PartDef[]) => void;
  addTerrainDef: (def: TerrainDef) => void;
  addPropDef: (def: PropDef) => void;
  updatePropDef: (key: string, patch: Partial<PropDef>) => void;
  removePropDef: (key: string) => void;

  addFloor: () => void;
  removeFloor: (index: number) => void;
  clearFloor: () => void;
  renameFloor: (index: number, name: string) => void;

  undo: () => void;
  redo: () => void;
  persist: () => void;
}

export const useEditorStore = create<EditorState>((set, get) => {
  /** Snapshot current scene for undo, then apply a mutation. */
  const mutate = (fn: (scene: SceneData) => void, record = true) => {
    const state = get();
    const next = clone(state.scene);
    fn(next);
    set({
      scene: next,
      past: record ? [...state.past, state.scene].slice(-MAX_HISTORY) : state.past,
      future: record ? [] : state.future,
      dirty: state.dirty + 1,
    });
  };

  return {
    projectId: "",
    projectName: "",
      scene: {
      floors: [],
      props: [],
      terrain: {},
      terrainOrder: [],
      propDefs: {},
      propOrder: [],
      characters: {},
      characterOrder: [],
      characterInstances: [],
    },
    mode: "terrain",
    terrainTool: "paint",
    objectTool: "select",
    activeTerrain: "grass",
    activePropDef: null,
    selectedPropId: null,
    currentFloor: 0,
    gridVisible: true,
    activeCharacter: null,
    placingCharacter: false,
    playAsId: null,
    past: [],
    future: [],
    dirty: 0,

    init: (projectId, projectName, rawScene) => {
      const scene = migrateScene(rawScene);
      set({
        projectId,
        projectName,
        scene,
        past: [],
        future: [],
        currentFloor: 0,
        selectedPropId: null,
        activeTerrain: scene.terrainOrder[0] ?? "grass",
        activePropDef: scene.propOrder[0] ?? null,
        activeCharacter: scene.characterOrder[0] ?? null,
        placingCharacter: false,
        playAsId: scene.characterInstances[0]?.id ?? null,
        dirty: 0,
      });
    },

    setMode: (mode) => set({ mode, selectedPropId: mode === "objects" ? get().selectedPropId : null }),
    setTerrainTool: (terrainTool) => set({ terrainTool }),
    setObjectTool: (objectTool) => set({ objectTool }),
    setActiveTerrain: (activeTerrain) => set({ activeTerrain }),
    setActivePropDef: (activePropDef) => set({ activePropDef }),
    selectProp: (selectedPropId) => set({ selectedPropId }),
    setFloor: (currentFloor) => set({ currentFloor }),
    toggleGrid: () => set({ gridVisible: !get().gridVisible }),

    beginStroke: () => set((s) => ({ past: [...s.past, clone(s.scene)].slice(-MAX_HISTORY), future: [] })),

    paintCell: (row, col, key) =>
      mutate((scene) => {
        const floor = scene.floors[get().currentFloor];
        if (!floor) return;
        const k = `${row},${col}`;
        if (key === null) {
          delete floor.cells[k];
          delete floor.rotations[k];
        } else {
          floor.cells[k] = key;
        }
      }, false),

    fillFrom: (row, col, key) =>
      mutate((scene) => {
        const floor = scene.floors[get().currentFloor];
        if (!floor) return;
        const target = floor.cells[`${row},${col}`] ?? null;
        if (target === key) return;
        const seen = new Set<string>();
        const queue: Array<[number, number]> = [[row, col]];
        let guard = 0;
        while (queue.length && guard++ < 20000) {
          const [r, c] = queue.pop()!;
          const k = `${r},${c}`;
          if (seen.has(k)) continue;
          seen.add(k);
          const value = floor.cells[k] ?? null;
          if (value !== target) continue;
          if (key === null) delete floor.cells[k];
          else floor.cells[k] = key;
          queue.push([r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]);
        }
      }),

    rotateCell: (row, col) =>
      mutate((scene) => {
        const floor = scene.floors[get().currentFloor];
        if (!floor) return;
        const k = `${row},${col}`;
        if (!floor.cells[k]) return;
        floor.rotations[k] = ((floor.rotations[k] ?? 0) + Math.PI / 2) % (Math.PI * 2);
      }),

    addProp: (defKey, position) => {
      const id = uid();
      const def = get().scene.propDefs[defKey];
      mutate((scene) => {
        scene.props.push({
          id,
          defKey,
          name: def?.label ?? "Object",
          floor: get().currentFloor,
          position,
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        });
      });
      set({ selectedPropId: id });
    },

    updateProp: (id, patch) =>
      mutate((scene) => {
        const prop = scene.props.find((p) => p.id === id);
        if (prop) Object.assign(prop, patch);
      }),

    deleteProp: (id) => {
      mutate((scene) => {
        scene.props = scene.props.filter((p) => p.id !== id);
      });
      if (get().selectedPropId === id) set({ selectedPropId: null });
    },

    duplicateProp: (id) => {
      const source = get().scene.props.find((p) => p.id === id);
      if (!source) return;
      const copy: PropInstance = {
        ...source,
        id: uid(),
        position: [source.position[0] + 1, source.position[1], source.position[2]],
      };
      mutate((scene) => {
        scene.props.push(copy);
      });
      set({ selectedPropId: copy.id });
    },

    setActiveCharacter: (activeCharacter) => set({ activeCharacter }),
    setPlacingCharacter: (placingCharacter) => set({ placingCharacter }),
    setPlayAsId: (playAsId) => set({ playAsId }),

    addCharacterDef: (def) => {
      mutate((scene) => {
        scene.characters[def.key] = def;
        if (!scene.characterOrder.includes(def.key)) scene.characterOrder.push(def.key);
      });
      set({ activeCharacter: def.key });
    },

    updateCharacterDef: (key, patch) =>
      mutate((scene) => {
        const def = scene.characters[key];
        if (def) Object.assign(def, patch);
      }),

    removeCharacterDef: (key) =>
      mutate((scene) => {
        delete scene.characters[key];
        scene.characterOrder = scene.characterOrder.filter((k) => k !== key);
        scene.characterInstances = scene.characterInstances.filter((c) => c.defKey !== key);
      }),

    placeCharacter: (defKey, row, col) => {
      const id = uid();
      mutate((scene) => {
        scene.characterInstances.push({
          id,
          defKey,
          floor: get().currentFloor,
          row,
          col,
          rotation: 0,
        });
      });
      set({ playAsId: get().playAsId ?? id, placingCharacter: false });
    },

    updateCharacterInstance: (id, patch) =>
      mutate((scene) => {
        const inst = scene.characterInstances.find((c) => c.id === id);
        if (inst) Object.assign(inst, patch);
      }),

    removeCharacterInstance: (id) => {
      mutate((scene) => {
        scene.characterInstances = scene.characterInstances.filter((c) => c.id !== id);
      });
      if (get().playAsId === id) set({ playAsId: null });
    },

    updateTerrainDef: (key, patch) =>
      mutate((scene) => {
        const def = scene.terrain[key];
        if (def) Object.assign(def, patch);
      }),

    removeTerrainDef: (key) =>
      mutate((scene) => {
        delete scene.terrain[key];
        scene.terrainOrder = scene.terrainOrder.filter((k) => k !== key);
        for (const floor of scene.floors) {
          for (const cellKey of Object.keys(floor.cells)) {
            if (floor.cells[cellKey] === key) {
              delete floor.cells[cellKey];
              delete floor.rotations[cellKey];
            }
          }
        }
      }),

    setTerrainParts: (key, parts) =>
      mutate((scene) => {
        const def = scene.terrain[key];
        if (def) def.parts = parts;
      }),

    addTerrainDef: (def) =>
      mutate((scene) => {
        scene.terrain[def.key] = def;
        if (!scene.terrainOrder.includes(def.key)) scene.terrainOrder.push(def.key);
      }),

    addPropDef: (def) =>
      mutate((scene) => {
        scene.propDefs[def.key] = def;
        if (!scene.propOrder.includes(def.key)) scene.propOrder.push(def.key);
      }),

    updatePropDef: (key, patch) =>
      mutate((scene) => {
        const def = scene.propDefs[key];
        if (def) Object.assign(def, patch);
      }),

    removePropDef: (key) =>
      mutate((scene) => {
        delete scene.propDefs[key];
        scene.propOrder = scene.propOrder.filter((k) => k !== key);
        scene.props = scene.props.filter((p) => p.defKey !== key);
      }),

    addFloor: () =>
      mutate((scene) => {
        scene.floors.push({ name: `Floor ${scene.floors.length + 1}`, cells: {}, rotations: {} });
      }),

    removeFloor: (index: number) => {
      const { scene, currentFloor } = get();
      if (scene.floors.length <= 1) return;
      mutate((scene) => {
        scene.floors.splice(index, 1);
      });
      const newFloor = Math.min(currentFloor, get().scene.floors.length - 1);
      set({ currentFloor: newFloor });
    },

    clearFloor: () =>
      mutate((scene) => {
        const floor = scene.floors[get().currentFloor];
        if (!floor) return;
        floor.cells = {};
        floor.rotations = {};
      }),

    renameFloor: (index, name) =>
      mutate((scene) => {
        const floor = scene.floors[index];
        if (floor) floor.name = name;
      }),

    undo: () => {
      const { past, scene, future } = get();
      const previous = past[past.length - 1];
      if (!previous) return;
      set({
        scene: previous,
        past: past.slice(0, -1),
        future: [scene, ...future].slice(0, MAX_HISTORY),
        dirty: get().dirty + 1,
      });
    },

    redo: () => {
      const { past, scene, future } = get();
      const next = future[0];
      if (!next) return;
      set({
        scene: next,
        past: [...past, scene].slice(-MAX_HISTORY),
        future: future.slice(1),
        dirty: get().dirty + 1,
      });
    },

    persist: () => {
      const { projectId, scene } = get();
      if (projectId) commitScene(projectId, scene);
    },
  };
});
