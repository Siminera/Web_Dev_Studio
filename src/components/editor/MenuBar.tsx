import { Link } from "@tanstack/react-router";
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarTrigger,
} from "@/components/ui/menubar";
import { useEditorStore } from "@/state/editorStore";

interface MenuBarProps {
  onSave: () => void;
  onFork: () => void;
  onOpenVersions: () => void;
  onImportModel: () => void;
}

export function MenuBar({ onSave, onFork, onOpenVersions, onImportModel }: MenuBarProps) {
  const projectName = useEditorStore((s) => s.projectName);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const addFloor = useEditorStore((s) => s.addFloor);
  const gridVisible = useEditorStore((s) => s.gridVisible);
  const toggleGrid = useEditorStore((s) => s.toggleGrid);

  return (
    <div className="chrome-surface flex h-9 shrink-0 items-center gap-2 border-b px-2">
      <Link
        to="/"
        className="rounded-sm px-2 py-1 font-mono text-[11px] font-bold tracking-widest text-primary hover:bg-accent"
      >
        FORGE
      </Link>
      <Menubar className="h-7 border-0 bg-transparent p-0 shadow-none">
        <MenubarMenu>
          <MenubarTrigger className="h-7 px-2 text-xs">File</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={onSave}>Save scene</MenubarItem>
            <MenubarItem onSelect={onFork}>Fork as new version</MenubarItem>
            <MenubarItem onSelect={onOpenVersions}>Version history…</MenubarItem>
            <MenubarSeparator />
            <MenubarItem asChild>
              <Link to="/">Back to projects</Link>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
        <MenubarMenu>
          <MenubarTrigger className="h-7 px-2 text-xs">Edit</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={undo}>Undo ⌘Z</MenubarItem>
            <MenubarItem onSelect={redo}>Redo ⇧⌘Z</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
        <MenubarMenu>
          <MenubarTrigger className="h-7 px-2 text-xs">Add</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={addFloor}>New floor</MenubarItem>
            <MenubarItem onSelect={onImportModel}>Import model…</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
        <MenubarMenu>
          <MenubarTrigger className="h-7 px-2 text-xs">View</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={toggleGrid}>
              {gridVisible ? "Hide grid" : "Show grid"}
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
      <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground">
        {projectName}
      </span>
    </div>
  );
}
