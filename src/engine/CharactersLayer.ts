import * as THREE from "three";
import {
  animateLimbs,
  buildBasicCharacter,
  buildModelCharacter,
  loadCharacterModel,
  playAnimation,
  type CharacterRig,
} from "./characters";
import { FLOOR_HEIGHT, type CharacterDef, type SceneData } from "./types";
import type { TerrainLayer } from "./TerrainLayer";

interface Entry {
  rig: CharacterRig;
  signature: string;
  def: CharacterDef;
}

/** Owns every character placed on the map (editor preview + play mode actor). */
export class CharactersLayer {
  readonly group = new THREE.Group();
  private entries = new Map<string, Entry>();
  private terrain: TerrainLayer;
  private pending = new Set<string>();
  private time = 0;
  private hidden = new Set<string>();

  constructor(terrain: TerrainLayer) {
    this.group.name = "Characters";
    this.terrain = terrain;
  }

  attach(parent: THREE.Object3D) {
    parent.add(this.group);
  }

  entryFor(id: string) {
    return this.entries.get(id) ?? null;
  }

  /** Hides an instance (used when it is being controlled in play mode). */
  setHidden(id: string | null) {
    this.hidden.clear();
    if (id) this.hidden.add(id);
    for (const [key, entry] of this.entries) entry.rig.root.visible = !this.hidden.has(key);
  }

  sync(scene: SceneData) {
    const alive = new Set(scene.characterInstances.map((c) => c.id));
    for (const [id, entry] of this.entries) {
      if (!alive.has(id)) {
        this.group.remove(entry.rig.root);
        this.entries.delete(id);
      }
    }

    for (const inst of scene.characterInstances) {
      const def = scene.characters[inst.defKey];
      if (!def) continue;
      const signature = `${def.kind}:${def.modelId ?? ""}:${def.color}:${def.scale}`;
      let entry = this.entries.get(inst.id);
      if (entry && entry.signature !== signature) {
        this.group.remove(entry.rig.root);
        this.entries.delete(inst.id);
        entry = undefined;
      }
      if (!entry) {
        if (def.kind === "model" && def.modelId) {
          this.spawnModel(inst.id, def, signature);
          // placeholder while the model streams in
          const rig = buildBasicCharacter(def.color);
          entry = { rig, signature: `${signature}:pending`, def };
        } else {
          entry = { rig: buildBasicCharacter(def.color), signature, def };
        }
        entry.rig.root.userData = { characterId: inst.id };
        this.entries.set(inst.id, entry);
        this.group.add(entry.rig.root);
      }
      entry.def = def;
      const x = inst.col + 0.5;
      const z = inst.row + 0.5;
      const y = Math.max(this.terrain.heightAt(x, z), inst.floor * FLOOR_HEIGHT);
      entry.rig.root.position.set(x, y, z);
      entry.rig.root.rotation.y = inst.rotation;
      entry.rig.root.visible = !this.hidden.has(inst.id);
      if (def.kind === "basic") entry.rig.root.scale.setScalar(def.scale || 1);
    }
  }

  private async spawnModel(id: string, def: CharacterDef, signature: string) {
    if (!def.modelId || this.pending.has(id)) return;
    this.pending.add(id);
    try {
      const source = await loadCharacterModel(def.modelId);
      if (!source) {
        console.warn(`[spawnModel] loadCharacterModel returned null for ${def.modelId}`);
        return;
      }
      console.log(`[spawnModel] loaded model, clips:`, source.clips.map(c => c.name));
      const rig = buildModelCharacter(source, def);
      rig.root.userData = { characterId: id };
      const old = this.entries.get(id);
      if (old) {
        rig.root.position.copy(old.rig.root.position);
        rig.root.rotation.copy(old.rig.root.rotation);
        this.group.remove(old.rig.root);
      }
      this.entries.set(id, { rig, signature, def });
      this.group.add(rig.root);
      playAnimation(rig, def, "idle");
    } finally {
      this.pending.delete(id);
    }
  }

  update(dt: number) {
    this.time += dt;
    for (const entry of this.entries.values()) {
      if (entry.rig.mixer) {
        entry.rig.mixer.update(dt);
        playAnimation(entry.rig, entry.def, "idle");
      } else {
        animateLimbs(entry.rig, 0, this.time);
      }
    }
  }

  dispose() {
    this.entries.clear();
    this.group.clear();
  }
}
