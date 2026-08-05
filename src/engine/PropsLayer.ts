import * as THREE from "three";
import { parseModel } from "./importer";
import { getModel } from "./modelStore";
import { buildShape } from "./shapes";
import type { PropInstance, SceneData } from "./types";

/**
 * Owns every placed object. Props are free-floating: they carry their own
 * transform and are additive on top of terrain, so placing one never clears
 * the ground beneath it.
 */
export class PropsLayer {
  readonly group = new THREE.Group();
  private nodes = new Map<string, THREE.Object3D>();
  private modelCache = new Map<string, THREE.Object3D>();
  private pending = new Set<string>();
  private onNeedsRender: () => void;

  constructor(onNeedsRender: () => void) {
    this.group.name = "Objects";
    this.onNeedsRender = onNeedsRender;
  }

  attach(parent: THREE.Object3D) {
    parent.add(this.group);
  }

  get pickTargets(): THREE.Object3D[] {
    return [this.group];
  }

  nodeFor(id: string) {
    return this.nodes.get(id) ?? null;
  }

  sync(scene: SceneData) {
    const alive = new Set(scene.props.map((p) => p.id));
    for (const [id, node] of this.nodes) {
      if (!alive.has(id)) {
        this.group.remove(node);
        this.nodes.delete(id);
      }
    }

    for (const prop of scene.props) {
      let node = this.nodes.get(prop.id);
      const def = scene.propDefs[prop.defKey];
      if (!def) continue;

      const wantSignature = `${prop.defKey}:${def.kind}:${def.modelId ?? ""}:${def.color}:${def.size}:${def.shape}`;
      if (node && node.userData['signature'] !== wantSignature) {
        this.group.remove(node);
        this.nodes.delete(prop.id);
        node = undefined;
      }

      if (!node) {
        node = new THREE.Group();
        node.userData = { type: "prop", propId: prop.id, signature: wantSignature };
        this.nodes.set(prop.id, node);
        this.group.add(node);

        if (def.kind === "model" && def.modelId) {
          void this.attachModel(node, def.modelId, def.size);
        } else {
          node.add(buildShape(def.shape, def.color, def.size));
        }
      }
      node.userData['propId'] = prop.id;
      this.applyTransform(node, prop);
    }
  }

  private applyTransform(node: THREE.Object3D, prop: PropInstance) {
    node.position.set(...prop.position);
    node.rotation.set(...prop.rotation);
    node.scale.set(...prop.scale);
  }

  private async attachModel(node: THREE.Object3D, modelId: string, size: number) {
    try {
      let template = this.modelCache.get(modelId);
      if (!template) {
        if (this.pending.has(modelId)) return;
        this.pending.add(modelId);
        const stored = await getModel(modelId);
        if (!stored) return;
        template = await parseModel(stored.buffer, stored.ext);
        this.modelCache.set(modelId, template);
        this.pending.delete(modelId);
      }
      const instance = template.clone(true);
      instance.scale.multiplyScalar(size);
      node.add(instance);
      this.onNeedsRender();
    } catch (error) {
      console.error("Failed to load imported model", error);
      this.pending.delete(modelId);
    }
  }

  /** Force a re-clone next sync, e.g. after re-importing the same slot. */
  invalidateModel(modelId: string) {
    this.modelCache.delete(modelId);
  }

  dispose() {
    this.nodes.clear();
    this.modelCache.clear();
    this.group.clear();
  }
}
