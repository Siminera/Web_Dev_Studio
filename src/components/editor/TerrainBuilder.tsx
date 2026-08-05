import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { Plus, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { buildParts, buildShape, defaultPart, standardMaterial } from "@/engine/shapes";
import { extOf, parseModelRaw, SUPPORTED_EXT } from "@/engine/importer";
import { putModel } from "@/engine/modelStore";
import { uid } from "@/engine/storage";
import { SHAPE_KINDS, type PartDef, type ShapeKind } from "@/engine/types";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/state/editorStore";

type GizmoMode = "translate" | "rotate" | "scale";

export function TerrainBuilder({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const scene = useEditorStore((s) => s.scene);
  const updateTerrainDef = useEditorStore((s) => s.updateTerrainDef);
  const setTerrainParts = useEditorStore((s) => s.setTerrainParts);

  const [terrainKey, setTerrainKey] = useState<string | null>(null);
  const [selectedPartIdx, setSelectedPartIdx] = useState(-1);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>("translate");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const threeSceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orbitRef = useRef<OrbitControls | null>(null);
  const gizmoRef = useRef<TransformControls | null>(null);
  const partGroupRef = useRef<THREE.Group>(new THREE.Group());
  const partMeshesRef = useRef<THREE.Object3D[]>([]);
  const frameRef = useRef(0);

  const terrain = terrainKey ? scene.terrain[terrainKey] : null;
  const parts = terrain?.parts ?? [];

  // Initialize the Three.js scene
  useEffect(() => {
    if (!open || !canvasRef.current || !holderRef.current) return;

    const canvas = canvasRef.current;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    rendererRef.current = renderer;

    const threeScene = new THREE.Scene();
    threeScene.background = new THREE.Color("#10151b");
    threeSceneRef.current = threeScene;

    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100);
    camera.position.set(4, 4, 4);
    cameraRef.current = camera;

    const orbit = new OrbitControls(camera, canvas);
    orbit.enableDamping = true;
    orbit.target.set(0, 0.5, 0);
    orbit.mouseButtons = { LEFT: null as any, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    orbit.update();
    orbitRef.current = orbit;

    const gizmo = new TransformControls(camera, canvas);
    gizmo.setSpace("local");
    gizmo.addEventListener("dragging-changed", (e) => {
      orbit.enabled = !(e as unknown as { value: boolean }).value;
    });
    gizmo.addEventListener("objectChange", () => onGizmoChange());
    gizmoRef.current = gizmo;

    threeScene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.0);
    sun.position.set(3, 5, 3);
    threeScene.add(sun);
    threeScene.add(gizmo as unknown as THREE.Object3D);

    const group = partGroupRef.current;
    threeScene.add(group);

    // Grid
    const gs = 6;
    const gridMat = new THREE.LineBasicMaterial({ color: "#2a3340" });
    const gridLines = new THREE.Group();
    for (let i = -gs; i <= gs; i++) {
      gridLines.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(i - 0.5, 0, -gs),
            new THREE.Vector3(i - 0.5, 0, gs),
          ]),
          gridMat,
        ),
      );
      gridLines.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(-gs, 0, i - 0.5),
            new THREE.Vector3(gs, 0, i - 0.5),
          ]),
          gridMat,
        ),
      );
    }
    threeScene.add(gridLines);

    // Click to select parts
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(partMeshesRef.current, false);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0]!.object;
        while (obj && !obj.userData["partIdx"] && obj.parent) obj = obj.parent;
        const idx = obj?.userData["partIdx"] as number | undefined;
        if (idx != null) setSelectedPartIdx(idx);
      } else {
        setSelectedPartIdx(-1);
      }
    };
    canvas.addEventListener("click", onClick);

    // Resize
    const resize = () => {
      const rect = holderRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(holderRef.current);
    resize();

    // Animation loop
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      orbit.update();
      renderer.render(threeScene, camera);
    };
    loop();
    frameRef.current = raf;

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("click", onClick);
      gizmo.detach();
      orbit.dispose();
      renderer.dispose();
    };
  }, [open]);

  // Sync gizmo mode
  useEffect(() => {
    gizmoRef.current?.setMode(gizmoMode);
  }, [gizmoMode]);

  // Render parts when terrain changes
  const renderParts = useCallback(() => {
    const group = partGroupRef.current;
    while (group.children.length) group.children.pop();
    partMeshesRef.current = [];
    gizmoRef.current?.detach();

    if (!terrain) return;
    const partsList = terrain.parts ?? [];

    for (let i = 0; i < partsList.length; i++) {
      const part = partsList[i];
      if (!part) continue;
      const node = new THREE.Group();
      if (part.kind === "model" && part.modelId) {
        // Model parts are rendered asynchronously in the main engine;
        // here we just show a placeholder box
        const geo = new THREE.BoxGeometry(1, 1, 1);
        const mat = standardMaterial(part.color, part.opacity, part.roughness, part.metalness);
        node.add(new THREE.Mesh(geo, mat));
      } else {
        const shaped = buildShape(part.shape, part.color, 1, part.opacity);
        // Apply part material
        const mat = standardMaterial(part.color, part.opacity, part.roughness, part.metalness);
        shaped.traverse((n) => {
          const m = n as THREE.Mesh;
          if (m.isMesh) m.material = mat;
        });
        node.add(shaped);
      }
      node.position.set(...part.position);
      node.rotation.set(...part.rotation);
      node.scale.set(...part.scale);
      node.userData["partIdx"] = i;
      group.add(node);
      partMeshesRef.current.push(node);
    }

    // Re-select if valid
    if (selectedPartIdx >= 0 && selectedPartIdx < partsList.length) {
      const node = partMeshesRef.current[selectedPartIdx];
      if (node && gizmoRef.current) {
        gizmoRef.current.attach(node);
      }
    }
  }, [terrain, selectedPartIdx]);

  useEffect(() => {
    renderParts();
  }, [renderParts]);

  // When selecting a part, attach gizmo
  useEffect(() => {
    const node = selectedPartIdx >= 0 ? partMeshesRef.current[selectedPartIdx] : undefined;
    if (node && gizmoRef.current) {
      gizmoRef.current.attach(node);
    } else {
      gizmoRef.current?.detach();
    }
  }, [selectedPartIdx]);

  const mode = gizmoMode;

  function onGizmoChange() {
    if (selectedPartIdx < 0 || !terrain) return;
    const node = partMeshesRef.current[selectedPartIdx];
    if (!node) return;
    const part = parts[selectedPartIdx];
    if (!part) return;

    const patch: Partial<PartDef> = {};
    if (gizmoMode === "translate") {
      patch.position = [
        parseFloat(node.position.x.toFixed(3)),
        Math.max(0, parseFloat(node.position.y.toFixed(3))),
        parseFloat(node.position.z.toFixed(3)),
      ];
    } else if (gizmoMode === "rotate") {
      patch.rotation = [
        parseFloat(node.rotation.x.toFixed(3)),
        parseFloat(node.rotation.y.toFixed(3)),
        parseFloat(node.rotation.z.toFixed(3)),
      ];
    } else if (gizmoMode === "scale") {
      patch.scale = [
        parseFloat(node.scale.x.toFixed(3)),
        parseFloat(node.scale.y.toFixed(3)),
        parseFloat(node.scale.z.toFixed(3)),
      ];
    }

    const newParts = [...parts];
    newParts[selectedPartIdx] = { ...part, ...patch };
    setTerrainParts(terrainKey!, newParts);
  }

  function updatePart(idx: number, patch: Partial<PartDef>) {
    if (!terrain || idx < 0 || idx >= parts.length) return;
    const newParts = [...parts];
    newParts[idx] = { ...newParts[idx]!, ...patch };
    setTerrainParts(terrainKey!, newParts);
    // If shape or color changed on first part, update terrain def
    if (idx === 0) {
      const first = newParts[0]!;
      updateTerrainDef(terrainKey!, {
        shape: first.shape,
        color: first.color,
        opacity: first.opacity,
      });
    }
  }

  function addPart() {
    if (!terrain) return;
    const id = uid().slice(0, 8);
    const newParts = [...parts, defaultPart(id, "block", "#ffffff")];
    setTerrainParts(terrainKey!, newParts);
    setSelectedPartIdx(newParts.length - 1);
  }

  function removePart(idx: number) {
    if (!terrain || parts.length <= 1) return;
    const newParts = parts.filter((_, i) => i !== idx);
    setTerrainParts(terrainKey!, newParts);
    if (selectedPartIdx >= newParts.length) setSelectedPartIdx(newParts.length - 1);
  }

  async function importModelForPart(file: File, idx: number) {
    if (!terrain || idx < 0) return;
    const ext = extOf(file.name);
    if (!SUPPORTED_EXT.includes(ext as (typeof SUPPORTED_EXT)[number])) {
      toast.error("Unsupported format", { description: "Use GLB, GLTF, FBX or OBJ." });
      return;
    }
    const buffer = await file.arrayBuffer();
    const modelId = uid();
    await putModel({ id: modelId, ext, name: file.name, buffer });
    updatePart(idx, { kind: "model", modelId, modelExt: ext });
    toast.success(`Model attached to part ${idx + 1}`);
  }

  function createNewTerrain() {
    const name = prompt("New terrain name:", `Terrain ${scene.terrainOrder.length + 1}`);
    if (!name) return;
    const key = `custom_${uid().slice(0, 6)}`;
    const part = defaultPart(uid().slice(0, 8), "block", "#8d949e");
    const def = {
      key,
      label: name,
      color: part.color,
      shape: part.shape,
      height: 1,
      opacity: 1,
      solid: true,
      parts: [part],
    };
    useEditorStore.getState().addTerrainDef(def);
    setTerrainKey(key);
    setSelectedPartIdx(0);
  }

  // Auto-select first terrain if none selected
  useEffect(() => {
    if (open && !terrainKey && scene.terrainOrder.length > 0) {
      setTerrainKey(scene.terrainOrder[0]!);
    }
  }, [open, terrainKey, scene.terrainOrder]);

  if (!open) return null;

  const selectedPart = selectedPartIdx >= 0 ? parts[selectedPartIdx] ?? null : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-6 py-3">
        <div className="flex items-center gap-4">
          <span className="text-sm font-bold tracking-wide">Terrain 3D Builder</span>
          <div className="flex gap-1">
            {(["translate", "rotate", "scale"] as GizmoMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setGizmoMode(m)}
                className={cn(
                  "rounded-sm border px-2.5 py-1 text-[11px] capitalize transition-colors hover:border-primary",
                  gizmoMode === m && "bg-primary text-primary-foreground hover:bg-primary",
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="flex h-8 w-8 items-center justify-center rounded-md border text-muted-foreground hover:border-destructive hover:text-destructive"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="grid min-h-0 flex-1 grid-cols-[280px_1fr] overflow-hidden">
        {/* Left panel */}
        <div className="flex flex-col overflow-y-auto border-r">
          {/* Terrain picker */}
          <div className="border-b p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Terrain
              </span>
              <button
                type="button"
                onClick={createNewTerrain}
                className="rounded-sm bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/20"
              >
                + New
              </button>
            </div>
            <select
              value={terrainKey ?? ""}
              onChange={(e) => {
                setTerrainKey(e.target.value);
                setSelectedPartIdx(-1);
              }}
              className="w-full rounded-sm border bg-panel px-2 py-1.5 text-xs"
            >
              {scene.terrainOrder.map((key) => (
                <option key={key} value={key}>
                  {scene.terrain[key]?.label ?? key}
                </option>
              ))}
            </select>
          </div>

          {/* Parts list */}
          <div className="border-b p-4">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Parts ({parts.length})
            </div>
            <div className="max-h-48 space-y-0.5 overflow-y-auto">
              {parts.map((part, i) => (
                <div
                  key={part.id}
                  onClick={() => setSelectedPartIdx(i)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-sm border px-2 py-1.5 transition-colors hover:bg-accent",
                    i === selectedPartIdx && "border-primary bg-primary/10",
                  )}
                >
                  <span
                    className="h-4 w-4 shrink-0 rounded-sm border"
                    style={{ backgroundColor: part.color, opacity: part.opacity }}
                  />
                  <span className="flex-1 truncate text-[11px]">
                    Part {i + 1}
                    {part.kind === "model" && (
                      <span className="ml-1 text-[10px] text-primary">[model]</span>
                    )}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{part.shape}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-1">
              <button
                type="button"
                onClick={addPart}
                className="flex-1 rounded-sm border px-2 py-1 text-[11px] hover:border-primary"
              >
                <Plus className="mr-1 inline h-3 w-3" /> Add
              </button>
              <button
                type="button"
                onClick={() => removePart(selectedPartIdx)}
                disabled={selectedPartIdx < 0 || parts.length <= 1}
                className="flex-1 rounded-sm border px-2 py-1 text-[11px] text-destructive hover:border-destructive disabled:opacity-40"
              >
                <Trash2 className="mr-1 inline h-3 w-3" /> Remove
              </button>
            </div>
          </div>

          {/* Part properties */}
          {selectedPart && (
            <div className="p-4">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Properties — Part {selectedPartIdx + 1}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Color</span>
                  <input
                    type="color"
                    value={selectedPart.color}
                    onChange={(e) => updatePart(selectedPartIdx, { color: e.target.value })}
                    className="h-6 w-10 rounded-sm border bg-transparent"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Shape</span>
                  <select
                    value={selectedPart.shape}
                    onChange={(e) =>
                      updatePart(selectedPartIdx, { shape: e.target.value as ShapeKind })
                    }
                    className="flex-1 rounded-sm border bg-panel px-1.5 py-1 text-[11px]"
                  >
                    {SHAPE_KINDS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Opacity</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={selectedPart.opacity}
                    onChange={(e) =>
                      updatePart(selectedPartIdx, { opacity: parseFloat(e.target.value) })
                    }
                    className="flex-1 accent-primary"
                  />
                  <span className="w-8 text-right text-[10px]">
                    {selectedPart.opacity.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Collide</span>
                  <input
                    type="checkbox"
                    checked={selectedPart.collide}
                    onChange={(e) =>
                      updatePart(selectedPartIdx, { collide: e.target.checked })
                    }
                    className="accent-primary"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Roughness</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={selectedPart.roughness}
                    onChange={(e) =>
                      updatePart(selectedPartIdx, { roughness: parseFloat(e.target.value) })
                    }
                    className="flex-1 accent-primary"
                  />
                  <span className="w-8 text-right text-[10px]">
                    {selectedPart.roughness.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Metalness</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={selectedPart.metalness}
                    onChange={(e) =>
                      updatePart(selectedPartIdx, { metalness: parseFloat(e.target.value) })
                    }
                    className="flex-1 accent-primary"
                  />
                  <span className="w-8 text-right text-[10px]">
                    {selectedPart.metalness.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="w-16">Import</span>
                  <label className="cursor-pointer rounded-sm border px-2 py-0.5 text-[10px] hover:border-primary">
                    <input
                      type="file"
                      accept=".fbx,.glb,.gltf,.obj"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void importModelForPart(file, selectedPartIdx);
                      }}
                    />
                    <Upload className="mr-1 inline h-3 w-3" />
                    FBX / GLB / OBJ
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3D viewport */}
        <div ref={holderRef} className="relative bg-[#0a0e14]">
          <canvas ref={canvasRef} className="block h-full w-full" style={{ touchAction: "none" }} />
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-black/60 px-2.5 py-1.5 text-[11px] text-muted-foreground backdrop-blur-sm">
            Click part to select · Drag gizmo to move/rotate/scale
          </div>
        </div>
      </div>
    </div>
  );
}
