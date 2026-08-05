import { useEditorStore } from "@/state/editorStore";

export function StatusBar({ saved }: { saved: string }) {
  const scene = useEditorStore((s) => s.scene);
  const currentFloor = useEditorStore((s) => s.currentFloor);
  const mode = useEditorStore((s) => s.mode);
  const floor = scene.floors[currentFloor];

  return (
    <div className="chrome-surface flex h-6 shrink-0 items-center gap-4 border-t px-3 font-mono text-[10px] text-muted-foreground">
      <span className="capitalize text-foreground">{mode}</span>
      <span>tiles {floor ? Object.keys(floor.cells).length : 0}</span>
      <span>objects {scene.props.length}</span>
      <span>floors {scene.floors.length}</span>
      <span className="ml-auto">{saved}</span>
    </div>
  );
}
