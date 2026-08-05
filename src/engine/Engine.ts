import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CharactersLayer } from "./CharactersLayer";
import { buildBasicCharacter, buildModelCharacter, loadCharacterModel } from "./characters";
import { PlayController } from "./PlayController";
import { PropsLayer } from "./PropsLayer";
import { TerrainLayer } from "./TerrainLayer";
import { FLOOR_HEIGHT, type EditorMode, type SceneData, type Vec3 } from "./types";

export interface PointerHit {
  cell: { row: number; col: number } | null;
  point: THREE.Vector3;
  propId: string | null;
}

export interface EngineCallbacks {
  onPointer?: (hit: PointerHit, phase: "down" | "drag") => void;
  onTransformEnd?: (propId: string, position: Vec3, rotation: Vec3, scale: Vec3) => void;
  onHover?: (hit: PointerHit) => void;
}

/**
 * The runtime. Owns the renderer, camera rigs and the two content layers
 * (terrain + objects). React never touches three.js objects directly.
 */
export class Engine {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly terrain = new TerrainLayer();
  readonly props: PropsLayer;
  readonly play: PlayController;
  readonly characters: CharactersLayer;
  /** Instance id the player controls in play mode. */
  playAsId: string | null = null;
  private lastScene: SceneData | null = null;

  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private gizmo: TransformControls;
  private grid: THREE.GridHelper;
  private cursor: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private clock = new THREE.Clock();
  private container: HTMLElement;
  private frame = 0;
  private painting = false;
  private mode: EditorMode = "terrain";
  private callbacks: EngineCallbacks = {};
  private resizeObserver: ResizeObserver;
  private editorCameraState = { position: new THREE.Vector3(18, 16, 22), target: new THREE.Vector3(8, 0, 8) };

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color("#0b0e13");
    this.scene.fog = new THREE.Fog("#0b0e13", 60, 160);

    // Image-based lighting makes imported PBR materials read correctly.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500);
    this.camera.position.copy(this.editorCameraState.position);

    const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x2a2f3a, 1.1);
    const sun = new THREE.DirectionalLight(0xffffff, 2.1);
    sun.position.set(20, 34, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -50;
    sun.shadow.camera.right = 50;
    sun.shadow.camera.top = 50;
    sun.shadow.camera.bottom = -50;
    this.scene.add(hemi, sun);

    this.grid = new THREE.GridHelper(200, 200, 0x3a4658, 0x222a36);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.5;
    this.grid.position.y = 0.002;
    this.scene.add(this.grid);

    this.cursor = new THREE.Mesh(
      new THREE.BoxGeometry(1.02, 0.04, 1.02),
      new THREE.MeshBasicMaterial({ color: 0x59a5ff, transparent: true, opacity: 0.75 }),
    );
    this.cursor.visible = false;
    this.scene.add(this.cursor);

    this.terrain.attach(this.scene);
    this.props = new PropsLayer(() => this.requestRender());
    this.props.attach(this.scene);
    this.play = new PlayController(this.terrain);
    this.play.attach(this.scene);
    this.characters = new CharactersLayer(this.terrain);
    this.characters.attach(this.scene);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.copy(this.editorCameraState.target);

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.addEventListener("dragging-changed", (event) => {
      this.controls.enabled = !(event as unknown as { value: boolean }).value;
      if (!(event as unknown as { value: boolean }).value) this.emitTransform();
    });
    const helper = this.gizmo.getHelper();
    helper.visible = false;
    this.scene.add(helper);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.bindPointer();
    this.loop();
  }

  setCallbacks(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
  }

  setMode(mode: EditorMode) {
    if (mode === this.mode) return;
    if (this.mode !== "play" && mode === "play") {
      this.editorCameraState.position.copy(this.camera.position);
      this.editorCameraState.target.copy(this.controls.target);
    }
    this.mode = mode;
    this.gizmo.getHelper().visible = false;
    this.gizmo.detach();

    if (mode === "play") {
      this.controls.enabled = false;
      this.cursor.visible = false;
      this.grid.visible = false;
      void this.startPlay();
    } else {
      this.play.stop();
      this.characters.setHidden(null);
      this.controls.enabled = true;
      this.camera.position.copy(this.editorCameraState.position);
      this.controls.target.copy(this.editorCameraState.target);
    }
  }

  setGridVisible(visible: boolean) {
    if (this.mode !== "play") this.grid.visible = visible;
  }

  setActiveFloor(floor: number) {
    this.terrain.setActiveFloor(floor);
    this.grid.position.y = floor * FLOOR_HEIGHT + 0.002;
  }

  sync(scene: SceneData) {
    this.lastScene = scene;
    this.terrain.sync(scene);
    this.props.sync(scene);
    this.characters.sync(scene);
  }

  /** Spawns the chosen character (or a default one) and hands control to the player. */
  private async startPlay() {
    const scene = this.lastScene;
    const instance =
      scene?.characterInstances.find((c) => c.id === this.playAsId) ??
      scene?.characterInstances[0] ??
      null;
    const def = instance ? scene?.characters[instance.defKey] ?? null : null;

    if (def) {
      if (def.kind === "model" && def.modelId) {
        const source = await loadCharacterModel(def.modelId);
        this.play.setCharacter(
          source ? buildModelCharacter(source, def) : buildBasicCharacter(def.color),
          def,
        );
      } else {
        const rig = buildBasicCharacter(def.color);
        rig.root.scale.setScalar(def.scale || 1);
        this.play.setCharacter(rig, def);
      }
    }

    this.characters.setHidden(instance?.id ?? null);
    const x = instance ? instance.col + 0.5 : 8.5;
    const z = instance ? instance.row + 0.5 : 8.5;
    this.play.start(new THREE.Vector3(x, this.terrain.heightAt(x, z), z));
  }

  attachGizmo(propId: string | null, mode: "translate" | "rotate" | "scale") {
    const node = propId ? this.props.nodeFor(propId) : null;
    if (!node || this.mode !== "objects") {
      this.gizmo.detach();
      this.gizmo.getHelper().visible = false;
      return;
    }
    this.gizmo.setMode(mode);
    this.gizmo.attach(node);
    this.gizmo.getHelper().visible = true;
  }

  focusOn(position: Vec3) {
    this.controls.target.set(...position);
    this.camera.position.set(position[0] + 8, position[1] + 7, position[2] + 8);
  }

  /** Returns the raw canvas element so external code can attach event listeners. */
  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  screenshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.gizmo.dispose();
    this.controls.dispose();
    this.terrain.dispose();
    this.characters.dispose();
    this.props.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private emitTransform() {
    const object = this.gizmo.object;
    if (!object) return;
    const propId = object.userData['propId'] as string | undefined;
    if (!propId) return;
    this.callbacks.onTransformEnd?.(
      propId,
      [object.position.x, object.position.y, object.position.z],
      [object.rotation.x, object.rotation.y, object.rotation.z],
      [object.scale.x, object.scale.y, object.scale.z],
    );
  }

  private bindPointer() {
    const el = this.renderer.domElement;

    const updatePointer = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    };

    el.addEventListener("pointerdown", (event) => {
      if (this.mode === "play" || event.button !== 0 || this.gizmo.dragging) return;
      updatePointer(event);
      const hit = this.pick();
      if (!hit) return;
      this.painting = true;
      this.callbacks.onPointer?.(hit, "down");
    });

    el.addEventListener("pointermove", (event) => {
      if (this.mode === "play") return;
      updatePointer(event);
      const hit = this.pick();
      if (!hit) {
        this.cursor.visible = false;
        return;
      }
      if (hit.cell && this.mode === "terrain") {
        this.cursor.visible = true;
        this.cursor.position.set(hit.cell.col + 0.5, this.grid.position.y + 0.01, hit.cell.row + 0.5);
      } else {
        this.cursor.visible = false;
      }
      this.callbacks.onHover?.(hit);
      if (this.painting && !this.gizmo.dragging) this.callbacks.onPointer?.(hit, "drag");
    });

    const end = () => {
      this.painting = false;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointerleave", () => {
      end();
      this.cursor.visible = false;
    });
  }

  private pick(): PointerHit | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const propHits = this.raycaster.intersectObjects(this.props.pickTargets, true);
    let propId: string | null = null;
    if (propHits.length) {
      let node: THREE.Object3D | null = propHits[0]!.object;
      while (node && !node.userData['propId']) node = node.parent;
      propId = (node?.userData['propId'] as string) ?? null;
    }

    const terrainHits = this.raycaster.intersectObjects(this.terrain.pickTargets, true);
    const nearest = terrainHits[0] ?? propHits[0];
    if (!nearest) return null;

    const point = nearest.point.clone();
    const cell = { row: Math.floor(point.z), col: Math.floor(point.x) };
    return { cell, point, propId };
  }

  private requestRender() {
    // The loop runs continuously; hook exists for async content arrival.
  }

  private resize() {
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.characters.update(dt);
    if (this.mode === "play") this.play.update(dt, this.camera);
    else this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
