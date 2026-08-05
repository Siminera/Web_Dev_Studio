import {
  Boxes,
  Brush,
  Eraser,
  Move3d,
  MousePointer2,
  PaintBucket,
  Play,
  Plus,
  Redo2,
  Rotate3d,
  RotateCw,
  Scale3d,
  Settings2,
  Square,
  Undo2,
  User,
  Palette,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/state/editorStore";
import type { EditorMode } from "@/engine/types";

function ToolButton({
  active,
  onClick,
  title,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
        active && "bg-primary text-primary-foreground hover:bg-primary",
      )}
    >
      {children}
    </button>
  );
}

const MODES: Array<{ id: EditorMode; label: string; icon: React.ReactNode }> = [
  { id: "terrain", label: "Terrain", icon: <Square className="h-3.5 w-3.5" /> },
  { id: "objects", label: "Objects", icon: <Boxes className="h-3.5 w-3.5" /> },
  { id: "play", label: "Play", icon: <Play className="h-3.5 w-3.5" /> },
];

export function Toolbar({ onCustomize, onCharacters, onMaterials, onTextures }: { onCustomize?: () => void; onCharacters?: () => void; onMaterials?: () => void; onTextures?: () => void }) {
  const mode = useEditorStore((s) => s.mode);
  const setMode = useEditorStore((s) => s.setMode);
  const terrainTool = useEditorStore((s) => s.terrainTool);
  const setTerrainTool = useEditorStore((s) => s.setTerrainTool);
  const objectTool = useEditorStore((s) => s.objectTool);
  const setObjectTool = useEditorStore((s) => s.setObjectTool);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);

  return (
    <div className="chrome-surface flex h-10 shrink-0 items-center gap-1 border-b px-2">
      <div className="flex items-center gap-0.5 rounded-sm bg-panel p-0.5">
        <ToolButton active={false} onClick={undo} title="Undo">
          <Undo2 className={cn("h-3.5 w-3.5", !canUndo && "opacity-40")} />
        </ToolButton>
        <ToolButton active={false} onClick={redo} title="Redo">
          <Redo2 className={cn("h-3.5 w-3.5", !canRedo && "opacity-40")} />
        </ToolButton>
      </div>

      <div className="mx-1 h-5 w-px bg-border" />

      {mode === "terrain" && (
        <div className="flex items-center gap-0.5 rounded-sm bg-panel p-0.5">
          <ToolButton active={terrainTool === "paint"} onClick={() => setTerrainTool("paint")} title="Paint (B)">
            <Brush className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={terrainTool === "fill"} onClick={() => setTerrainTool("fill")} title="Flood fill">
            <PaintBucket className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={terrainTool === "erase"} onClick={() => setTerrainTool("erase")} title="Erase tile">
            <Eraser className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={terrainTool === "rotate"} onClick={() => setTerrainTool("rotate")} title="Rotate tile">
            <RotateCw className="h-3.5 w-3.5" />
          </ToolButton>
          <div className="mx-0.5 h-5 w-px bg-border" />
          <ToolButton active={false} onClick={() => onCustomize?.()} title="Customize terrain in 3D">
            <Settings2 className="h-3.5 w-3.5" />
          </ToolButton>
        </div>
      )}

      {mode === "objects" && (
        <div className="flex items-center gap-0.5 rounded-sm bg-panel p-0.5">
          <ToolButton active={objectTool === "select"} onClick={() => setObjectTool("select")} title="Select (Q)">
            <MousePointer2 className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={objectTool === "place"} onClick={() => setObjectTool("place")} title="Place object">
            <Plus className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={objectTool === "translate"} onClick={() => setObjectTool("translate")} title="Move (W)">
            <Move3d className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={objectTool === "rotate"} onClick={() => setObjectTool("rotate")} title="Rotate (E)">
            <Rotate3d className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton active={objectTool === "scale"} onClick={() => setObjectTool("scale")} title="Scale (R)">
            <Scale3d className="h-3.5 w-3.5" />
          </ToolButton>
        </div>
      )}

      <div className="mx-auto flex items-center gap-0.5 rounded-sm bg-panel p-0.5">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setMode(item.id)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-sm px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
              mode === item.id && "bg-primary text-primary-foreground hover:bg-primary",
            )}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
        <div className="mx-0.5 h-5 w-px bg-border" />
        <button
          type="button"
          onClick={() => onCharacters?.()}
          className="flex h-7 items-center gap-1.5 rounded-sm px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <User className="h-3.5 w-3.5" />
          Characters
        </button>
        <button
          type="button"
          onClick={() => onMaterials?.()}
          className="flex h-7 items-center gap-1.5 rounded-sm px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Palette className="h-3.5 w-3.5" />
          Materials
        </button>
        <button
          type="button"
          onClick={() => onTextures?.()}
          className="flex h-7 items-center gap-1.5 rounded-sm px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <PaintBucket className="h-3.5 w-3.5" />
          Textures
        </button>
      </div>

      <span className="tool-label pr-1">
        {mode === "play" ? "WASD · Space · Shift" : `${mode} mode`}
      </span>
    </div>
  );
}
