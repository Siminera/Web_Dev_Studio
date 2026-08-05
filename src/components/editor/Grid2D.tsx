import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Target, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/state/editorStore";

const BASE_CELL_PX = 28;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 3;

function colLabel(c: number): string {
  const n = ((c % 26) + 26) % 26;
  return String.fromCharCode(65 + n);
}

export function Grid2D() {
  const scene = useEditorStore((s) => s.scene);
  const currentFloor = useEditorStore((s) => s.currentFloor);
  const mode = useEditorStore((s) => s.mode);
  const terrainTool = useEditorStore((s) => s.terrainTool);
  const activeTerrain = useEditorStore((s) => s.activeTerrain);
  const beginStroke = useEditorStore((s) => s.beginStroke);
  const paintCell = useEditorStore((s) => s.paintCell);
  const fillFrom = useEditorStore((s) => s.fillFrom);
  const rotateCell = useEditorStore((s) => s.rotateCell);
  const placingCharacter = useEditorStore((s) => s.placingCharacter);
  const placeCharacter = useEditorStore((s) => s.placeCharacter);
  const activePropDef = useEditorStore((s) => s.activePropDef);
  const selectProp = useEditorStore((s) => s.selectProp);
  const selectedPropId = useEditorStore((s) => s.selectedPropId);
  const addProp = useEditorStore((s) => s.addProp);

  const wrapRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [cols, setCols] = useState(32);
  const [rows, setRows] = useState(24);
  const [panX, setPanX] = useState(-16);
  const [panY, setPanY] = useState(-12);
  const [hoverCell, setHoverCell] = useState<{ r: number; c: number } | null>(null);
  const isPanning = useRef(false);
  const panStart = useRef({ x: 0, y: 0, px: 0, py: 0 });
  const painting = useRef(false);

  const effectivePx = BASE_CELL_PX * zoom;
  const floor = scene.floors[currentFloor];
  const cells = floor?.cells ?? {};

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCols(Math.max(4, Math.ceil(rect.width / effectivePx)));
        setRows(Math.max(4, Math.ceil(rect.height / effectivePx)));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [effectivePx]);

  const terrainColor = useCallback(
    (row: number, col: number) => {
      const key = `${row},${col}`;
      const defKey = cells[key];
      if (!defKey) return null;
      const def = scene.terrain[defKey];
      return def?.color ?? null;
    },
    [cells, scene.terrain],
  );

  const charMarkers = useMemo(() => {
    const markers: Array<{ row: number; col: number; isPlayer: boolean; color: string; kind: "char" }> = [];
    for (const inst of scene.characterInstances) {
      if (inst.floor !== currentFloor) continue;
      const def = scene.characters[inst.defKey];
      markers.push({
        row: inst.row,
        col: inst.col,
        isPlayer: inst.id === useEditorStore.getState().playAsId,
        color: def?.color ?? "#fff",
        kind: "char",
      });
    }
    return markers;
  }, [scene.characterInstances, scene.characters, currentFloor]);

  const propMarkers = useMemo(() => {
    const markers: Array<{ row: number; col: number; color: string; id: string; name: string; kind: "prop" }> = [];
    for (const prop of scene.props) {
      if (prop.floor !== currentFloor) continue;
      const def = scene.propDefs[prop.defKey];
      markers.push({
        row: Math.floor(prop.position[2]),
        col: Math.floor(prop.position[0]),
        color: def?.color ?? "#aaa",
        id: prop.id,
        name: prop.name,
        kind: "prop",
      });
    }
    return markers;
  }, [scene.props, scene.propDefs, currentFloor]);

  const allMarkers = [...charMarkers, ...propMarkers];
  const markerMap = useMemo(() => {
    const m = new Map<string, (typeof allMarkers)[0]>();
    for (const marker of allMarkers) m.set(`${marker.row},${marker.col}`, marker);
    return m;
  }, [allMarkers]);

  function paintAt(vr: number, vc: number) {
    const r = panY + vr;
    const c = panX + vc;
    if (placingCharacter) {
      placeCharacter(useEditorStore.getState().activeCharacter ?? "", r, c);
      return;
    }
    if (mode === "terrain") {
      switch (terrainTool) {
        case "paint": paintCell(r, c, activeTerrain); break;
        case "erase": paintCell(r, c, null); break;
        case "fill": fillFrom(r, c, activeTerrain); break;
        case "rotate": rotateCell(r, c); break;
      }
    }
  }

  function handleClick(r: number, c: number) {
    if (placingCharacter) return;
    if (mode === "objects") {
      const key = `${r},${c}`;
      const marker = markerMap.get(key);
      if (marker?.kind === "prop") {
        selectProp(marker.id);
      } else if (activePropDef) {
        const x = c + 0.5;
        const z = r + 0.5;
        addProp(activePropDef, [x, 0, z]);
      } else {
        selectProp(null);
      }
    }
  }

  function coordLabel(r: number, c: number): string {
    const key = `${r},${c}`;
    const defKey = cells[key];
    const terrainDef = defKey ? scene.terrain[defKey] : null;
    const marker = markerMap.get(key);
    const label = colLabel(c) + r;
    if (marker?.kind === "prop") return `${label}: ${marker.name}`;
    if (marker?.kind === "char") return `${label}: ${marker.isPlayer ? "Player" : "Character"}`;
    return `${label}: ${terrainDef?.label ?? "empty"}`;
  }

  const isTerrain = mode === "terrain";

  function handleWheel(e: React.WheelEvent) {
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const cellX = panX + Math.floor(mouseX / effectivePx);
    const cellY = panY + Math.floor(mouseY / effectivePx);

    const delta = -e.deltaY * 0.002;
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * (1 + delta)));
    const newEffectivePx = BASE_CELL_PX * newZoom;

    const newPanX = cellX - Math.floor(mouseX / newEffectivePx);
    const newPanY = cellY - Math.floor(mouseY / newEffectivePx);

    setZoom(newZoom);
    setPanX(newPanX);
    setPanY(newPanY);
  }

  function zoomIn() {
    setZoom((z) => Math.min(MAX_ZOOM, z * 1.25));
  }

  function zoomOut() {
    setZoom((z) => Math.max(MIN_ZOOM, z / 1.25));
  }

  return (
    <div data-grid-panel className="relative flex h-full flex-col overflow-hidden border-r bg-panel" style={{ width: 400, flexShrink: 0 }}>
      <div
        ref={wrapRef}
        className={cn(
          "relative flex-1 overflow-hidden",
          placingCharacter && "cursor-crosshair",
        )}
        onMouseDown={(e) => {
          if (e.button === 1 || e.button === 2) {
            e.preventDefault();
            isPanning.current = true;
            panStart.current = { x: e.clientX, y: e.clientY, px: panX, py: panY };
          } else if (e.button === 0) {
            if (!isTerrain && !placingCharacter && mode !== "objects") return;
            const rect = e.currentTarget.getBoundingClientRect();
            const vc = Math.floor((e.clientX - rect.left) / effectivePx);
            const vr = Math.floor((e.clientY - rect.top) / effectivePx);
            const r = panY + vr;
            const c = panX + vc;
            if (isTerrain || placingCharacter) {
              painting.current = true;
              beginStroke();
              paintAt(vr, vc);
            } else {
              handleClick(r, c);
            }
          }
        }}
        onMouseMove={(e) => {
          if (isPanning.current) {
            const dx = e.clientX - panStart.current.x;
            const dy = e.clientY - panStart.current.y;
            setPanX(panStart.current.px - Math.round(dx / effectivePx));
            setPanY(panStart.current.py - Math.round(dy / effectivePx));
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const vc = Math.floor((e.clientX - rect.left) / effectivePx);
          const vr = Math.floor((e.clientY - rect.top) / effectivePx);
          setHoverCell({ r: panY + vr, c: panX + vc });
          if (painting.current) paintAt(vr, vc);
        }}
        onMouseUp={() => { isPanning.current = false; painting.current = false; }}
        onMouseLeave={() => { isPanning.current = false; painting.current = false; setHoverCell(null); }}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
      >
        <div
          className="grid gap-px"
          style={{
            gridTemplateColumns: `repeat(${cols}, ${effectivePx}px)`,
            gridTemplateRows: `repeat(${rows}, ${effectivePx}px)`,
            width: cols * effectivePx,
            height: rows * effectivePx,
          }}
        >
          {Array.from({ length: rows * cols }, (_, i) => {
            const vr = Math.floor(i / cols);
            const vc = i % cols;
            const wr = panY + vr;
            const wc = panX + vc;
            const tColor = isTerrain ? terrainColor(wr, wc) : null;
            const marker = markerMap.get(`${wr},${wc}`);
            const isSelected = marker?.kind === "prop" && marker.id === selectedPropId;
            return (
              <div
                key={`${vr}-${vc}`}
                className="relative cursor-pointer transition-colors"
                style={{
                  width: effectivePx,
                  height: effectivePx,
                  background: tColor ?? (isTerrain ? "#141a24" : "#1a1e2a"),
                  outline: isSelected ? "2px solid #3b82f6" : undefined,
                  outlineOffset: "-1px",
                }}
              >
                {marker?.kind === "char" && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[14px] text-white drop-shadow-[0_0_3px_#000]">
                    {marker.isPlayer ? "◉" : "●"}
                  </span>
                )}
                {marker?.kind === "prop" && (
                  <span
                    className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-bold drop-shadow-[0_0_4px_#000]"
                    style={{ color: marker.color }}
                  >
                    {marker.name.charAt(0)}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="absolute bottom-2 right-2 z-10 flex gap-1">
          <button
            type="button"
            onClick={zoomOut}
            className="flex h-8 w-8 items-center justify-center rounded-full border bg-panel text-muted-foreground shadow-md hover:border-primary hover:text-primary"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={zoomIn}
            className="flex h-8 w-8 items-center justify-center rounded-full border bg-panel text-muted-foreground shadow-md hover:border-primary hover:text-primary"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              let minR = Infinity, maxR = -Infinity, minC = Infinity, maxC = -Infinity;
              for (const key of Object.keys(cells)) {
                const parts = key.split(",");
                const r = Number(parts[0]);
                const c = Number(parts[1]);
                if (r < minR) minR = r;
                if (r > maxR) maxR = r;
                if (c < minC) minC = c;
                if (c > maxC) maxC = c;
              }
              if (minR < Infinity) {
                setPanX(Math.round((minC + maxC) / 2 - Math.floor(cols / 2)));
                setPanY(Math.round((minR + maxR) / 2 - Math.floor(rows / 2)));
              }
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full border bg-panel text-muted-foreground shadow-md hover:border-primary hover:text-primary"
            title="Center view"
          >
            <Target className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex h-6 shrink-0 items-center border-t bg-panel px-2 font-mono text-[11px] text-muted-foreground">
        {hoverCell ? coordLabel(hoverCell.r, hoverCell.c) : "Hover a cell"}
      </div>
    </div>
  );
}
