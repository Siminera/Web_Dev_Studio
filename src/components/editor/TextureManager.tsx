import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X, PaintBucket, Box, Plus, Trash2, MousePointer, Layers, Paintbrush, PaintRoller } from "lucide-react";
import { loadCharacterModel } from "@/engine/characters";
import { parseModel } from "@/engine/importer";
import { getModel } from "@/engine/modelStore";
import type { CharacterDef, MaterialOverride } from "@/engine/types";
import { useEditorStore } from "@/state/editorStore";
import { CanvasEditor } from "./CanvasEditor";
import { ViewportEditor, type ViewportEditorHandle, type ViewportSelectMode } from "./ViewportEditor";
import { DEFAULT_BRUSH, TEXTURE_SLOTS, makeCheckerboard, type BrushSettings, type BrushTool, type TextureSlotKey } from "./texturePaintUtils";
import { cn } from "@/lib/utils";
import * as THREE from "three";

interface MeshInfo { name: string; color: string; }
interface ModelEntry { key: string; name: string; kind: "character" | "prop"; modelId: string; color: string; materials?: Record<string, MaterialOverride[]>; }

const BRUSH_TOOLS: { tool: BrushTool; label: string; icon: string }[] = [
  { tool: "brush", label: "Brush", icon: "B" },
  { tool: "select", label: "Select", icon: "S" },
  { tool: "eraser", label: "Eraser", icon: "E" },
  { tool: "fill", label: "Fill", icon: "F" },
  { tool: "eyedropper", label: "Pick", icon: "P" },
];

export interface TextureManagerInitial {
  modelKey?: string;
  modelKind?: "character" | "prop";
  meshName?: string;
  slotKey?: TextureSlotKey;
}

export function TextureManager({ open, onOpenChange, initial }: {
  open: boolean; onOpenChange: (open: boolean) => void; initial?: TextureManagerInitial | undefined;
}) {
  const scene = useEditorStore((s) => s.scene);
  const updateCharacterDef = useEditorStore((s) => s.updateCharacterDef);
  const updatePropDef = useEditorStore((s) => s.updatePropDef);

  const models = useMemo<ModelEntry[]>(() => {
    const e: ModelEntry[] = [];
    for (const k of scene.characterOrder) { const d = scene.characters[k]; if (d?.kind === "model" && d.modelId) { const m: ModelEntry = { key: k, name: d.name, kind: "character", modelId: d.modelId, color: d.color }; if (d.materials) m.materials = d.materials; e.push(m); } }
    for (const k of scene.propOrder) { const d = scene.propDefs[k]; if (d?.kind === "model" && d.modelId) { const m: ModelEntry = { key: k, name: d.label, kind: "prop", modelId: d.modelId, color: d.color }; if (d.materials) m.materials = d.materials; e.push(m); } }
    return e;
  }, [scene.characterOrder, scene.characters, scene.propOrder, scene.propDefs]);

  const [selectedModel, setSelectedModel] = useState<ModelEntry | null>(null);
  const [selectedMesh, setSelectedMesh] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<TextureSlotKey>("map");
  const [brush, setBrush] = useState<BrushSettings>({ ...DEFAULT_BRUSH });
  const [meshes, setMeshes] = useState<MeshInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [textureDataURL, setTextureDataURL] = useState("");
  // Face selection & mask state
   const [selectMode, setSelectMode] = useState<ViewportSelectMode>("paint");
   const [selectedFaces, setSelectedFaces] = useState<Set<number>>(new Set());
   const [showUVWireframe, setShowUVWireframe] = useState(false);
  const [maskEnabled, setMaskEnabled] = useState(false);
  const [maskDataURL, setMaskDataURL] = useState("");
  const [meshUVData, setMeshUVData] = useState<{ uvs: Float32Array; index: Uint32Array | null; count: number; groups?: { materialIndex: number; faces: number[]; color: string }[] } | null>(null);
  const viewportRef = useRef<ViewportEditorHandle>(null);

  useEffect(() => {
    if (!open || !initial) return;
    const { modelKey, modelKind, meshName, slotKey } = initial;
    if (modelKey && modelKind) {
      const entry = models.find((m) => m.key === modelKey && m.kind === modelKind);
      if (entry) { setSelectedModel(entry); setSelectedMesh(meshName ?? ""); setSelectedSlot(slotKey ?? "map"); void discoverMeshes(entry); }
    } else if (meshName) { setSelectedMesh(meshName); if (slotKey) setSelectedSlot(slotKey); }
    else if (slotKey) setSelectedSlot(slotKey);
  }, [open]);

  const discoverMeshes = useCallback(async (entry: ModelEntry) => {
    setLoading(true);
    const d: MeshInfo[] = []; const seen = new Set<string>();
    const proc = (mesh: THREE.Mesh) => { if (!mesh.isMesh || !mesh.name || seen.has(mesh.name)) return; seen.add(mesh.name); d.push({ name: mesh.name, color: "#" + (mesh.material as THREE.MeshStandardMaterial).color.getHexString() }); };
    if (entry.kind === "character") { const s = await loadCharacterModel(entry.modelId); if (s) s.object.traverse((c) => proc(c as THREE.Mesh)); }
    else { const st = await getModel(entry.modelId); if (st) { const o = await parseModel(st.buffer, st.ext); o.traverse((c) => proc(c as THREE.Mesh)); } }
    setMeshes(d);
    if (d.length > 0 && !d.find((m) => m.name === selectedMesh)) setSelectedMesh(d[0]!.name);
    setLoading(false);
  }, [selectedMesh]);

  const selectModel = useCallback((entry: ModelEntry) => { setSelectedModel(entry); setMeshes([]); setSelectedMesh(""); void discoverMeshes(entry); }, [discoverMeshes]);

  const meshesWithOverride = useMemo(() => meshes.filter((m) => !!selectedModel?.materials?.[m.name]?.[0]?.[selectedSlot]), [meshes, selectedModel?.materials, selectedSlot]);

  useEffect(() => {
    if (!selectedModel || !selectedMesh) { setTextureDataURL(""); return; }
    setTextureDataURL(selectedModel.materials?.[selectedMesh]?.[0]?.[selectedSlot] ?? "");
    setSelectedFaces(new Set());
    setMaskEnabled(false);
    setMaskDataURL("");
    setMeshUVData(null);
  }, [selectedMesh, selectedSlot]);

  const handleCommit = useCallback((dataURL: string) => {
    if (!selectedModel || !selectedMesh) return;
    if (!selectedModel.materials?.[selectedMesh]?.[0]?.[selectedSlot]) return;
    setTextureDataURL(dataURL);
    const existing = selectedModel.materials?.[selectedMesh] ?? [];
    const first = { ...(existing[0] ?? {}), [selectedSlot]: dataURL };
    const slots = [first, ...existing.slice(1)];
    const materials = { ...(selectedModel.materials ?? {}), [selectedMesh]: slots };
    if (selectedModel.kind === "character") updateCharacterDef(selectedModel.key, { materials }); else updatePropDef(selectedModel.key, { materials });
    setSelectedModel({ ...selectedModel, materials });
  }, [selectedModel, selectedMesh, selectedSlot, updateCharacterDef, updatePropDef]);

  const addTexture = useCallback((meshName: string, slotKey: TextureSlotKey) => {
    if (!selectedModel) return;
    const blank = makeCheckerboard(512);
    const existing = selectedModel.materials?.[meshName] ?? [];
    if (existing.length === 0) {
      const mat: MaterialOverride = { name: "Material.001", [slotKey]: blank };
      const materials = { ...(selectedModel.materials ?? {}), [meshName]: [mat] };
      if (selectedModel.kind === "character") updateCharacterDef(selectedModel.key, { materials }); else updatePropDef(selectedModel.key, { materials });
      setSelectedModel({ ...selectedModel, materials });
    } else {
      const first = { ...existing[0], [slotKey]: blank };
      const slots = [first, ...existing.slice(1)];
      const materials = { ...(selectedModel.materials ?? {}), [meshName]: slots };
      if (selectedModel.kind === "character") updateCharacterDef(selectedModel.key, { materials }); else updatePropDef(selectedModel.key, { materials });
      setSelectedModel({ ...selectedModel, materials });
    }
    setSelectedMesh(meshName); setSelectedSlot(slotKey); setTextureDataURL(blank);
  }, [selectedModel, updateCharacterDef, updatePropDef]);

  const removeTexture = useCallback((meshName: string, slotKey: TextureSlotKey) => {
    if (!selectedModel) return;
    const existing = selectedModel.materials?.[meshName] ?? [];
    if (existing.length === 0) return;
    const first = { ...existing[0] }; delete (first as any)[slotKey];
    const slots = [first, ...existing.slice(1)];
    const materials = { ...(selectedModel.materials ?? {}), [meshName]: slots };
    if (selectedModel.kind === "character") updateCharacterDef(selectedModel.key, { materials }); else updatePropDef(selectedModel.key, { materials });
    setSelectedModel({ ...selectedModel, materials }); setTextureDataURL("");
  }, [selectedModel, updateCharacterDef, updatePropDef]);

  const hasModel = !!selectedModel && !!selectedMesh;
  const hasOverride = !!selectedModel?.materials?.[selectedMesh]?.[0]?.[selectedSlot];

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex items-center justify-between border-b px-6 py-3">
        <div className="flex items-center gap-3">
          <PaintBucket className="h-4 w-4 text-primary" />
          <span className="text-sm font-bold tracking-wide">Texture Manager</span>
          {hasModel && hasOverride && <span className="text-[10px] text-muted-foreground">{selectedModel!.name} / {selectedMesh} / {TEXTURE_SLOTS.find((s) => s.key === selectedSlot)?.label}</span>}
        </div>
        <button type="button" onClick={() => onOpenChange(false)} className="flex h-8 w-8 items-center justify-center rounded-md border text-muted-foreground hover:border-destructive hover:text-destructive"><X className="h-4 w-4" /></button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[240px_1fr_260px] overflow-hidden">
        {/* LEFT */}
        <div className="flex flex-col overflow-y-auto border-r bg-panel/50">
          <div className="p-3">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Models</div>
            <div className="space-y-0.5 mb-4">
              {models.map((m) => (
                <button key={`${m.kind}_${m.key}`} type="button" onClick={() => selectModel(m)}
                  className={cn("flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors hover:border-primary",
                    selectedModel?.key === m.key && selectedModel?.kind === m.kind ? "border-primary bg-primary/10 text-primary" : "border-transparent")}>
                  <span className="h-3 w-3 shrink-0 rounded-full border border-white/10" style={{ background: m.color }} />
                  <span className="truncate flex-1 font-medium">{m.name}</span>
                </button>
              ))}
            </div>
            {selectedModel && (
              <>
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Painted Meshes</div>
                {meshesWithOverride.length === 0 && <p className="text-[11px] text-muted-foreground text-center p-2">No painted textures yet.</p>}
                <div className="space-y-0.5">
                  {meshesWithOverride.map((mesh) => (
                    <button key={mesh.name} type="button" onClick={() => setSelectedMesh(mesh.name)}
                      className={cn("flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[11px] transition-colors hover:border-primary",
                        selectedMesh === mesh.name ? "border-primary bg-primary/10 text-primary" : "border-transparent")}>
                      <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: mesh.color }} />
                      <span className="truncate font-medium">{mesh.name}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* CENTER */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {hasModel && hasOverride ? (
            <>
              <div className="flex min-w-0 flex-1 flex-col border-r border-border/50">
                <div className="flex items-center gap-1.5 border-b border-border/50 px-3 py-1.5">
                   <PaintBucket className="h-3 w-3 text-primary" /><span className="text-[10px] font-semibold text-muted-foreground">2D Canvas</span>
                   {meshUVData && (
                     <button type="button"
                       onClick={() => setShowUVWireframe(!showUVWireframe)}
                       className={cn("ml-auto rounded-sm border px-2 py-0.5 text-[9px] transition-colors",
                         showUVWireframe ? "border-primary bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-primary hover:text-primary")}>
                       {showUVWireframe ? "Hide" : "Show"} UV Wireframe
                     </button>
                   )}
                </div>
                <div className="min-h-0 flex-1">
                   <CanvasEditor key={`2d_${selectedMesh}_${selectedSlot}`} textureDataURL={textureDataURL} brush={brush} onCommit={handleCommit}
                     selectedFaces={selectedFaces} meshUVData={meshUVData} selectMode={selectMode} showUVWireframe={showUVWireframe}
                     onSelectedFacesChange={setSelectedFaces} />
                </div>
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center gap-1.5 border-b border-border/50 px-3 py-1.5">
                  <Box className="h-3 w-3 text-primary" /><span className="text-[10px] font-semibold text-muted-foreground">3D Viewport</span>
                </div>
                <div className="min-h-0 flex-1">
                  <ViewportEditor ref={viewportRef} key={`3d_${selectedMesh}_${selectedSlot}`} modelId={selectedModel!.modelId} modelKind={selectedModel!.kind}
                    color={selectedModel!.color} materials={selectedModel!.materials} meshName={selectedMesh} slotKey={selectedSlot}
                    brush={brush} textureDataURL={textureDataURL} onCommit={handleCommit}
                    selectMode={selectMode} selectedFaces={selectedFaces} onSelectedFacesChange={setSelectedFaces}
                    maskEnabled={maskEnabled} maskDataURL={maskDataURL} onMaskChange={setMaskDataURL}
                    onMeshUVs={setMeshUVData} />
                </div>
              </div>
            </>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3">
              <PaintBucket className="h-8 w-8 text-muted-foreground/30" />
              <p className="text-[11px] text-muted-foreground text-center max-w-[200px] leading-relaxed">
                {hasModel && !hasOverride ? "No painted texture for this mesh. Add one from Material Manager." : "Select a model and painted mesh to edit."}
              </p>
            </div>
          )}
        </div>

        {/* RIGHT */}
        <div className="flex flex-col overflow-y-auto border-l bg-panel/50">
          <div className="p-4 space-y-4">
            <div>
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Brush</div>
              <div className="grid grid-cols-5 gap-1 mb-3">
                {BRUSH_TOOLS.map(({ tool, label, icon }) => (
                  <button key={tool} type="button" onClick={() => setBrush((b) => ({ ...b, tool }))}
                    className={cn("flex flex-col items-center gap-0.5 rounded-md border px-1 py-2 text-[10px] transition-colors",
                      brush.tool === tool ? "border-primary bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-primary/50")}>
                    <span className="text-sm font-bold">{icon}</span><span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 mb-2">
                <input type="color" value={brush.color} onChange={(e) => setBrush((b) => ({ ...b, color: e.target.value }))} className="h-7 w-10 cursor-pointer rounded border border-border/50 bg-transparent" />
                <div className="flex-1">
                  <label className="text-[10px] text-muted-foreground">Size</label>
                  <div className="flex items-center gap-1">
                    <input type="range" min={1} max={128} value={brush.size} onChange={(e) => setBrush((b) => ({ ...b, size: Number(e.target.value) }))} className="flex-1 h-1 accent-primary" />
                    <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">{brush.size}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 mb-2">
                <span className="w-5 text-[10px] text-muted-foreground">a</span>
                <div className="flex-1"><div className="flex items-center gap-1">
                  <input type="range" min={0} max={1} step={0.01} value={brush.opacity} onChange={(e) => setBrush((b) => ({ ...b, opacity: Number(e.target.value) }))} className="flex-1 h-1 accent-primary" />
                  <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">{brush.opacity.toFixed(2)}</span>
                </div></div>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-5 text-[10px] text-muted-foreground">H</span>
                <div className="flex-1"><div className="flex items-center gap-1">
                  <input type="range" min={0} max={1} step={0.01} value={brush.hardness} onChange={(e) => setBrush((b) => ({ ...b, hardness: Number(e.target.value) }))} className="flex-1 h-1 accent-primary" />
                  <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">{brush.hardness.toFixed(2)}</span>
                </div></div>
              </div>
            </div>

            {/* Selection & Mask Tools */}
            <div>
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Select & Mask</div>
              <div className="space-y-2">
                {/* Mode selector */}
                <div className="grid grid-cols-3 gap-1">
                   <button type="button" onClick={() => { setSelectMode("paint"); setBrush(b => ({ ...b, tool: "brush" })); }}
                     className={cn("flex flex-col items-center gap-0.5 rounded-md border px-1 py-1.5 text-[9px] transition-colors",
                       selectMode === "paint" ? "border-primary bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-primary/50")}>
                     <Paintbrush className="h-3 w-3" /><span>Paint</span>
                   </button>
                   <button type="button" onClick={() => { const goingToFace = selectMode !== "face"; setSelectMode(goingToFace ? "face" : "paint"); setBrush(b => ({ ...b, tool: goingToFace ? "select" : "brush" })); }}
                     className={cn("flex flex-col items-center gap-0.5 rounded-md border px-1 py-1.5 text-[9px] transition-colors",
                       selectMode === "face" ? "border-primary bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-primary/50")}>
                     <MousePointer className="h-3 w-3" /><span>Face</span>
                   </button>
                   <button type="button" onClick={() => { const goingToUV = selectMode !== "uvGroups"; setSelectMode(goingToUV ? "uvGroups" : "paint"); setBrush(b => ({ ...b, tool: goingToUV ? "select" : "brush" })); }}
                     className={cn("flex flex-col items-center gap-0.5 rounded-md border px-1 py-1.5 text-[9px] transition-colors",
                       selectMode === "uvGroups" ? "border-primary bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-primary/50")}>
                     <Layers className="h-3 w-3" /><span>UV Groups</span>
                   </button>
                </div>

                {/* Face selection info — visible when faces are selected */}
                {selectedFaces.size > 0 && (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-primary">{selectedFaces.size} face{selectedFaces.size !== 1 ? "s" : ""} selected</span>
                      <button type="button" onClick={() => { setSelectedFaces(new Set()); }}
                        className="text-[9px] text-muted-foreground hover:text-foreground">clear</button>
                    </div>
                    <button type="button" onClick={() => viewportRef.current?.fillFaces()}
                      className="flex w-full items-center gap-1.5 rounded-md border border-border/50 px-2 py-1.5 text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary">
                      <PaintRoller className="h-3 w-3" /> Fill Selected
                    </button>
                  </>
                )}

                {selectedFaces.size === 0 && selectMode === "face" && (
                  <p className="text-[9px] text-muted-foreground/60 leading-relaxed">Click faces on the mesh to select them. Brush paints only on selected faces.</p>
                )}

                {selectedFaces.size === 0 && selectMode === "uvGroups" && (
                  <p className="text-[9px] text-muted-foreground/60 leading-relaxed">Click on the mesh to select material groups. Brush paints only on selected groups.</p>
                )}

                {selectedFaces.size > 0 && selectMode === "paint" && (
                  <p className="text-[9px] text-muted-foreground/60 leading-relaxed">Painting restricted to selected groups.</p>
                )}

                {/* Mask toggle */}
                <button type="button" onClick={() => setMaskEnabled(!maskEnabled)}
                  className={cn("flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-[10px] transition-colors",
                    maskEnabled ? "border-orange-500 bg-orange-500/10 text-orange-400" : "border-border/50 text-muted-foreground hover:border-orange-500/50")}>
                  <span className="h-2 w-2 rounded-full" style={{ background: maskEnabled ? "#f97316" : "#666" }} />
                  {maskEnabled ? "Masking (draw to mask)" : "Enable Mask"}
                </button>
                {maskEnabled && (
                  <p className="text-[9px] text-muted-foreground/60 leading-relaxed">Draw on the 3D viewport to mask areas. Masked areas won't be painted.</p>
                )}
              </div>
            </div>

            <div>
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Texture Slot</div>
              <div className="space-y-1">
                {TEXTURE_SLOTS.map(({ key, label, icon }) => {
                  const hasOv = !!selectedModel?.materials?.[selectedMesh]?.[0]?.[key];
                  return (
                    <div key={key} className="flex items-center">
                      <button type="button" onClick={() => setSelectedSlot(key)}
                        className={cn("flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-[11px] transition-colors",
                          selectedSlot === key ? "border-primary bg-primary/10 text-primary" : "border-transparent text-muted-foreground hover:border-primary/50")}>
                        <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[8px] font-bold",
                          hasOv ? "border-primary/50 bg-primary/10 text-primary" : "border-border/50 text-muted-foreground/40")}>{icon}</span>
                        <span className="flex-1 text-left font-medium">{label}</span>
                        {hasOv && <img src={selectedModel!.materials![selectedMesh]![0]![key]! as string} alt="" className="h-5 w-5 rounded-sm border border-border/50 object-cover" />}
                      </button>
                      {hasOv && hasModel && (
                        <button type="button" onClick={() => removeTexture(selectedMesh, key)}
                          className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground/40 hover:text-destructive" title="Remove override">
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
