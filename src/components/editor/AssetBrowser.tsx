import { useRef, useState } from "react";
import { Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { extOf, SUPPORTED_EXT } from "@/engine/importer";
import { putModel } from "@/engine/modelStore";
import { uid } from "@/engine/storage";
import { SHAPE_KINDS, type ShapeKind } from "@/engine/types";
import { useEditorStore } from "@/state/editorStore";

type Tab = "terrain" | "objects";

export function AssetBrowser({ importSignal }: { importSignal: number }) {
  const scene = useEditorStore((s) => s.scene);
  const mode = useEditorStore((s) => s.mode);
  const activeTerrain = useEditorStore((s) => s.activeTerrain);
  const setActiveTerrain = useEditorStore((s) => s.setActiveTerrain);
  const activePropDef = useEditorStore((s) => s.activePropDef);
  const setActivePropDef = useEditorStore((s) => s.setActivePropDef);
  const setObjectTool = useEditorStore((s) => s.setObjectTool);
  const setMode = useEditorStore((s) => s.setMode);
  const addTerrainDef = useEditorStore((s) => s.addTerrainDef);
  const addPropDef = useEditorStore((s) => s.addPropDef);
  const removePropDef = useEditorStore((s) => s.removePropDef);

  const [tab, setTab] = useState<Tab>(mode === "objects" ? "objects" : "terrain");
  const [draftColor, setDraftColor] = useState("#7d8b9c");
  const [draftShape, setDraftShape] = useState<ShapeKind>("block");
  const [draftName, setDraftName] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  // Menu "Import model…" bumps this signal.
  const lastSignal = useRef(importSignal);
  if (lastSignal.current !== importSignal) {
    lastSignal.current = importSignal;
    fileInput.current?.click();
  }

  const onImport = async (file: File) => {
    const ext = extOf(file.name);
    if (!SUPPORTED_EXT.includes(ext as (typeof SUPPORTED_EXT)[number])) {
      toast.error(`Unsupported format .${ext}`, { description: "Use GLB, GLTF, FBX or OBJ." });
      return;
    }
    const buffer = await file.arrayBuffer();
    const modelId = uid();
    await putModel({ id: modelId, ext, name: file.name, buffer });
    const key = `model_${modelId.slice(0, 8)}`;
    addPropDef({
      key,
      label: file.name.replace(/\.[^.]+$/, ""),
      kind: "model",
      color: "#ffffff",
      shape: "block",
      size: 1,
      modelId,
      modelExt: ext,
    });
    setActivePropDef(key);
    setMode("objects");
    setObjectTool("place");
    setTab("objects");
    toast.success("Model imported", { description: "Materials converted to PBR." });
  };

  const createDefinition = () => {
    const key = `custom_${uid().slice(0, 6)}`;
    const label = draftName.trim() || (tab === "terrain" ? "Custom tile" : "Custom object");
    if (tab === "terrain") {
      addTerrainDef({
        key,
        label,
        color: draftColor,
        shape: draftShape,
        height: draftShape === "slab" ? 0.2 : 1,
        opacity: 1,
        solid: true,
      });
      setActiveTerrain(key);
    } else {
      addPropDef({ key, label, kind: "shape", color: draftColor, shape: draftShape, size: 1 });
      setActivePropDef(key);
    }
    setDraftName("");
  };

  const entries =
    tab === "terrain"
      ? scene.terrainOrder.map((key) => scene.terrain[key]).filter(Boolean)
      : scene.propOrder.map((key) => scene.propDefs[key]).filter(Boolean);

  return (
    <div className="panel-surface flex h-44 shrink-0 flex-col border-t">
      <div className="flex items-center gap-1 border-b px-2 py-1">
        {(["terrain", "objects"] as Tab[]).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              "rounded-sm px-2 py-1 text-[11px] font-medium capitalize text-muted-foreground hover:bg-accent",
              tab === id && "bg-accent text-accent-foreground",
            )}
          >
            {id === "terrain" ? "Terrain palette" : "Object library"}
          </button>
        ))}

        <div className="ml-auto flex items-center gap-1">
          <input
            ref={fileInput}
            type="file"
            accept=".glb,.gltf,.fbx,.obj"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void onImport(file);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex items-center gap-1 rounded-sm bg-panel-raised px-2 py-1 text-[11px] hover:bg-accent"
          >
            <Upload className="h-3 w-3" /> Import model
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5 overflow-y-auto p-2">
          {entries.map((entry) => {
            if (!entry) return null;
            const selected =
              tab === "terrain" ? entry.key === activeTerrain : entry.key === activePropDef;
            const isModel = "kind" in entry && entry.kind === "model";
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => {
                  if (tab === "terrain") {
                    setActiveTerrain(entry.key);
                    setMode("terrain");
                  } else {
                    setActivePropDef(entry.key);
                    setMode("objects");
                    setObjectTool("place");
                  }
                }}
                onDoubleClick={() => {
                  if (tab === "objects") removePropDef(entry.key);
                }}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-sm border bg-panel-raised p-1.5 transition-colors hover:border-primary",
                  selected && "border-primary ring-1 ring-primary",
                )}
              >
                <span
                  className="h-8 w-full rounded-sm border"
                  style={{
                    backgroundColor: isModel ? "transparent" : entry.color,
                    backgroundImage: isModel
                      ? "repeating-linear-gradient(45deg, oklch(0.35 0.02 258) 0 6px, oklch(0.28 0.02 258) 6px 12px)"
                      : undefined,
                  }}
                />
                <span className="w-full truncate text-center text-[10px]">{entry.label}</span>
              </button>
            );
          })}
        </div>

        <div className="w-52 shrink-0 space-y-1.5 border-l p-2">
          <span className="tool-label">New {tab === "terrain" ? "tile" : "object"}</span>
          <input
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            placeholder="Name"
            className="w-full rounded-sm bg-input px-2 py-1 text-[11px] outline-none focus:ring-1 focus:ring-ring"
          />
          <div className="flex gap-1">
            <input
              type="color"
              value={draftColor}
              onChange={(event) => setDraftColor(event.target.value)}
              className="h-7 w-9 rounded-sm border bg-input"
            />
            <select
              value={draftShape}
              onChange={(event) => setDraftShape(event.target.value as ShapeKind)}
              className="min-w-0 flex-1 rounded-sm bg-input px-1.5 text-[11px] capitalize outline-none"
            >
              {SHAPE_KINDS.map((shape) => (
                <option key={shape} value={shape}>
                  {shape}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={createDefinition}
            className="flex w-full items-center justify-center gap-1 rounded-sm bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground hover:brightness-110"
          >
            <Plus className="h-3 w-3" /> Add to library
          </button>
          {tab === "objects" && (
            <p className="text-[10px] leading-tight text-muted-foreground">
              Double-click a library entry to remove it.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
