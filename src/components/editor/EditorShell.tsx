import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { AssetBrowser } from "./AssetBrowser";
import { CharacterManager } from "./CharacterManager";
import { MaterialManager } from "./MaterialManager";
import { TextureManager, type TextureManagerInitial } from "./TextureManager";
import { EngineContext } from "./EngineContext";
import { Grid2D } from "./Grid2D";
import { Hierarchy } from "./Hierarchy";
import { Inspector } from "./Inspector";
import { MenuBar } from "./MenuBar";
import { StatusBar } from "./StatusBar";
import { TerrainBuilder } from "./TerrainBuilder";
import { Toolbar } from "./Toolbar";
import { Viewport } from "./Viewport";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Engine } from "@/engine/Engine";
import { commitScene, currentVersion, forkVersion, switchVersion } from "@/engine/storage";
import type { Project } from "@/engine/types";
import { useEditorStore } from "@/state/editorStore";
import { cn } from "@/lib/utils";

export function EditorShell({ project: initialProject }: { project: Project }) {
  const router = useRouter();
  const [engine, setEngine] = useState<Engine | null>(null);
  const [project, setProject] = useState(initialProject);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [terrainBuilderOpen, setTerrainBuilderOpen] = useState(false);
  const [characterManagerOpen, setCharacterManagerOpen] = useState(false);
  const [materialManagerOpen, setMaterialManagerOpen] = useState(false);
  const [textureManagerOpen, setTextureManagerOpen] = useState(false);
  const [textureManagerInitial, setTextureManagerInitial] = useState<TextureManagerInitial | undefined>(undefined);
  const [importSignal, setImportSignal] = useState(0);
  const [saved, setSaved] = useState("saved");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const init = useEditorStore((s) => s.init);
  const scene = useEditorStore((s) => s.scene);
  const mode = useEditorStore((s) => s.mode);
  const currentFloor = useEditorStore((s) => s.currentFloor);
  const gridVisible = useEditorStore((s) => s.gridVisible);
  const selectedPropId = useEditorStore((s) => s.selectedPropId);
  const objectTool = useEditorStore((s) => s.objectTool);
  const dirty = useEditorStore((s) => s.dirty);

  const version = useMemo(() => currentVersion(project), [project]);

  useEffect(() => {
    init(project.id, `${project.name} · ${version.name}`, version.data);
  }, [init, project, version]);

  useEffect(() => {
    engine?.sync(scene);
  }, [engine, scene]);

  useEffect(() => {
    engine?.setMode(mode);
  }, [engine, mode]);

  useEffect(() => {
    engine?.setActiveFloor(currentFloor);
  }, [engine, currentFloor]);

  useEffect(() => {
    engine?.setGridVisible(gridVisible);
  }, [engine, gridVisible, mode]);

  useEffect(() => {
    if (!engine) return;
    const gizmoMode =
      objectTool === "rotate" ? "rotate" : objectTool === "scale" ? "scale" : "translate";
    const usesGizmo = ["translate", "rotate", "scale"].includes(objectTool);
    engine.attachGizmo(usesGizmo ? selectedPropId : null, gizmoMode);
  }, [engine, selectedPropId, objectTool, mode, scene]);

  // Autosave into the active version.
  useEffect(() => {
    if (!dirty) return;
    setSaved("saving…");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      commitScene(project.id, useEditorStore.getState().scene);
      setSaved(`saved ${new Date().toLocaleTimeString()}`);
    }, 600);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [dirty, project.id]);

  const handleSave = useCallback(() => {
    commitScene(project.id, useEditorStore.getState().scene);
    setSaved(`saved ${new Date().toLocaleTimeString()}`);
    toast.success("Scene saved");
  }, [project.id]);

  const handleFork = useCallback(() => {
    const next = forkVersion(
      project.id,
      `v${project.versions.length + 1}`,
      project.creator,
      useEditorStore.getState().scene,
    );
    if (next) {
      setProject({ ...next });
      toast.success("Forked to a new version");
    }
  }, [project]);

  return (
    <EngineContext.Provider value={engine}>
      <div className="relative flex h-screen w-full flex-col overflow-hidden bg-background">
        <MenuBar
          onSave={handleSave}
          onFork={handleFork}
          onOpenVersions={() => setVersionsOpen(true)}
          onImportModel={() => setImportSignal((n) => n + 1)}
        />
        <Toolbar onCustomize={() => setTerrainBuilderOpen(true)} onCharacters={() => setCharacterManagerOpen(true)} onMaterials={() => setMaterialManagerOpen(true)} onTextures={() => setTextureManagerOpen(true)} />
        <div className="flex min-h-0 flex-1">
          <Hierarchy />
          <div className="flex min-w-0 flex-1">
            {/* 2D Grid panel */}
            <Grid2D />
            {/* Resize handle */}
            <ResizeHandle />
            {/* 3D Viewport */}
            <div className="min-w-0 flex-1">
              <Viewport onEngineReady={setEngine} />
            </div>
          </div>
          <Inspector />
        </div>
        <AssetBrowser importSignal={importSignal} />
        <StatusBar saved={saved} />
        <TerrainBuilder open={terrainBuilderOpen} onOpenChange={setTerrainBuilderOpen} />
        <CharacterManager open={characterManagerOpen} onOpenChange={setCharacterManagerOpen} />
        <MaterialManager
          open={materialManagerOpen}
          onOpenChange={setMaterialManagerOpen}
          onOpenTextures={(initial) => {
            setMaterialManagerOpen(false);
            setTextureManagerInitial(initial);
            setTextureManagerOpen(true);
          }}
        />
        <TextureManager
          open={textureManagerOpen}
          onOpenChange={setTextureManagerOpen}
          initial={textureManagerInitial}
        />

      </div>

      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Version history</DialogTitle>
            <DialogDescription>
              Each fork keeps its own terrain and objects. Switching loads that snapshot.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {project.versions.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  const next = switchVersion(project.id, entry.id);
                  if (next) setProject({ ...next });
                  setVersionsOpen(false);
                  void router.invalidate();
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-sm border px-2 py-1.5 text-left text-xs hover:border-primary",
                  entry.id === project.currentVersionId && "border-primary bg-primary/10",
                )}
              >
                <span>
                  {entry.name}
                  <span className="ml-2 text-[10px] text-muted-foreground">by {entry.creator}</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleDateString()}
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </EngineContext.Provider>
  );
}

/** Draggable handle between the 2D grid and 3D viewport panels. */
function ResizeHandle() {
  const [dragging, setDragging] = useState(false);
  const startX = useRef(0);
  const startWidth = useRef(0);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const dx = e.clientX - startX.current;
      const gridEl = (e.currentTarget as Document).querySelector("[data-grid-panel]");
      if (gridEl) {
        const newWidth = Math.max(250, Math.min(startWidth.current + dx, window.innerWidth * 0.5));
        gridEl.setAttribute("style", `width:${newWidth}px;flex-shrink:0`);
      }
    };
    const onUp = () => setDragging(false);
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  return (
    <div
      className="group relative w-1.5 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary"
      onMouseDown={(e) => {
        e.preventDefault();
        setDragging(true);
        startX.current = e.clientX;
        const gridEl = e.currentTarget.previousElementSibling;
        if (gridEl) startWidth.current = gridEl.getBoundingClientRect().width;
      }}
    >
      <div className="absolute left-1/2 top-1/2 h-12 w-px -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </div>
  );
}
