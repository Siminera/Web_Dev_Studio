import { Box, ChevronRight, Layers, Trash2, Eraser } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/state/editorStore";

export function Hierarchy() {
  const scene = useEditorStore((s) => s.scene);
  const currentFloor = useEditorStore((s) => s.currentFloor);
  const setFloor = useEditorStore((s) => s.setFloor);
  const addFloor = useEditorStore((s) => s.addFloor);
  const removeFloor = useEditorStore((s) => s.removeFloor);
  const clearFloor = useEditorStore((s) => s.clearFloor);
  const selectedPropId = useEditorStore((s) => s.selectedPropId);
  const selectProp = useEditorStore((s) => s.selectProp);
  const deleteProp = useEditorStore((s) => s.deleteProp);
  const setMode = useEditorStore((s) => s.setMode);

  const propsOnFloor = scene.props.filter((p) => p.floor === currentFloor);

  return (
    <div className="panel-surface flex h-full w-56 shrink-0 flex-col border-r">
      <div className="flex items-center justify-between border-b px-2 py-1.5">
        <span className="tool-label">Hierarchy</span>
        <div className="flex gap-0.5">
          <button
            type="button"
            onClick={() => {
              if (Object.keys(scene.floors[currentFloor]?.cells ?? {}).length > 0) {
                if (confirm("Clear the entire floor?")) clearFloor();
              }
            }}
            title="Clear floor"
            className="rounded-sm px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <Eraser className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (scene.floors.length <= 1) return;
              if (confirm(`Delete floor ${currentFloor + 1}?`)) removeFloor(currentFloor);
            }}
            title="Delete floor"
            disabled={scene.floors.length <= 1}
            className="rounded-sm px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-destructive disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={addFloor}
            className="rounded-sm px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            + Floor
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {scene.floors.map((floor, index) => (
          <div key={index}>
            <button
              type="button"
              onClick={() => setFloor(index)}
              className={cn(
                "flex w-full items-center gap-1.5 px-2 py-1 text-left text-xs hover:bg-accent",
                currentFloor === index && "bg-accent text-accent-foreground",
              )}
            >
              <ChevronRight
                className={cn("h-3 w-3 transition-transform", currentFloor === index && "rotate-90")}
              />
              <Layers className="h-3 w-3 text-terrain" />
              <span className="truncate">{floor.name}</span>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                {Object.keys(floor.cells).length}
              </span>
            </button>

            {currentFloor === index &&
              propsOnFloor.map((prop) => (
                <div
                  key={prop.id}
                  className={cn(
                    "group flex items-center gap-1.5 py-1 pl-7 pr-2 text-xs hover:bg-accent",
                    selectedPropId === prop.id && "bg-primary/20 text-foreground",
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    onClick={() => {
                      setMode("objects");
                      selectProp(prop.id);
                    }}
                  >
                    <Box className="h-3 w-3 shrink-0 text-object" />
                    <span className="truncate">{prop.name}</span>
                  </button>
                  <button
                    type="button"
                    title="Delete"
                    onClick={() => deleteProp(prop.id)}
                    className="opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3 text-destructive" />
                  </button>
                </div>
              ))}

            {currentFloor === index && propsOnFloor.length === 0 && (
              <p className="py-1 pl-7 text-[11px] text-muted-foreground">No objects on this floor</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
