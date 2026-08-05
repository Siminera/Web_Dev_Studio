import { Copy, Trash2 } from "lucide-react";
import { useEditorStore } from "@/state/editorStore";
import type { Vec3 } from "@/engine/types";

function NumberRow({
  label,
  value,
  step = 0.1,
  onChange,
}: {
  label: string;
  value: Vec3;
  step?: number;
  onChange: (next: Vec3) => void;
}) {
  const axes = ["X", "Y", "Z"] as const;
  return (
    <div className="px-2 py-1.5">
      <span className="tool-label">{label}</span>
      <div className="mt-1 grid grid-cols-3 gap-1">
        {axes.map((axis, index) => (
          <label key={axis} className="flex items-center gap-1 rounded-sm bg-input px-1.5 py-1">
            <span className="font-mono text-[10px] text-muted-foreground">{axis}</span>
            <input
              type="number"
              step={step}
              value={Number((value[index] ?? 0).toFixed(3))}
              onChange={(event) => {
                const next = [...value] as Vec3;
                next[index] = Number(event.target.value);
                onChange(next);
              }}
              className="w-full min-w-0 bg-transparent font-mono text-[11px] outline-none"
            />
          </label>
        ))}
      </div>
    </div>
  );
}

export function Inspector() {
  const scene = useEditorStore((s) => s.scene);
  const selectedPropId = useEditorStore((s) => s.selectedPropId);
  const updateProp = useEditorStore((s) => s.updateProp);
  const deleteProp = useEditorStore((s) => s.deleteProp);
  const duplicateProp = useEditorStore((s) => s.duplicateProp);
  const activeTerrain = useEditorStore((s) => s.activeTerrain);
  const mode = useEditorStore((s) => s.mode);

  const prop = scene.props.find((p) => p.id === selectedPropId) ?? null;
  const terrainDef = scene.terrain[activeTerrain];

  return (
    <div className="panel-surface flex h-full w-64 shrink-0 flex-col border-l">
      <div className="border-b px-2 py-1.5">
        <span className="tool-label">Inspector</span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {mode === "objects" && prop && (
          <>
            <div className="flex items-center gap-1 border-b px-2 py-2">
              <input
                value={prop.name}
                onChange={(event) => updateProp(prop.id, { name: event.target.value })}
                className="min-w-0 flex-1 rounded-sm bg-input px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-ring"
              />
              <button
                type="button"
                title="Duplicate"
                onClick={() => duplicateProp(prop.id)}
                className="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Delete"
                onClick={() => deleteProp(prop.id)}
                className="rounded-sm p-1 text-destructive hover:bg-accent"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="px-2 pt-2 font-mono text-[10px] text-muted-foreground">
              source: {scene.propDefs[prop.defKey]?.label ?? prop.defKey}
              {scene.propDefs[prop.defKey]?.kind === "model" ? " (imported)" : ""}
            </p>

            <NumberRow
              label="Position"
              value={prop.position}
              onChange={(position) => updateProp(prop.id, { position })}
            />
            <NumberRow
              label="Rotation (rad)"
              value={prop.rotation}
              step={0.05}
              onChange={(rotation) => updateProp(prop.id, { rotation })}
            />
            <NumberRow
              label="Scale"
              value={prop.scale}
              step={0.05}
              onChange={(scale) => updateProp(prop.id, { scale })}
            />
          </>
        )}

        {mode === "objects" && !prop && (
          <p className="p-3 text-[11px] leading-relaxed text-muted-foreground">
            Nothing selected. Pick <strong className="text-foreground">Place</strong> and click the
            ground to drop an object — terrain underneath is never replaced.
          </p>
        )}

        {mode === "terrain" && terrainDef && (
          <div className="space-y-2 p-2">
            <div className="flex items-center gap-2">
              <span
                className="h-6 w-6 rounded-sm border"
                style={{ backgroundColor: terrainDef.color }}
              />
              <span className="text-xs font-medium">{terrainDef.label}</span>
            </div>
            <dl className="space-y-1 font-mono text-[11px] text-muted-foreground">
              <div className="flex justify-between">
                <dt>shape</dt>
                <dd className="text-foreground">{terrainDef.shape}</dd>
              </div>
              <div className="flex justify-between">
                <dt>height</dt>
                <dd className="text-foreground">{terrainDef.height}</dd>
              </div>
              <div className="flex justify-between">
                <dt>opacity</dt>
                <dd className="text-foreground">{terrainDef.opacity}</dd>
              </div>
              <div className="flex justify-between">
                <dt>collision</dt>
                <dd className="text-foreground">{terrainDef.solid ? "solid" : "pass-through"}</dd>
              </div>
            </dl>
          </div>
        )}

        {mode === "play" && (
          <div className="space-y-2 p-3 text-[11px] leading-relaxed text-muted-foreground">
            <p className="text-foreground">Runtime active</p>
            <p>WASD / arrows to move, Shift to sprint, Space to jump.</p>
            <p>Switch back to Terrain or Objects to keep editing.</p>
          </div>
        )}
      </div>
    </div>
  );
}
