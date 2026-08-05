import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BrushSettings } from "./texturePaintUtils";
import {
  canvasToDataURL,
  createCanvas,
  dataURLToCanvas,
  floodFill,
  strokeLine,
} from "./texturePaintUtils";

function pointInTriangle(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(hasNeg && hasPos);
}

/* ======================================================================
   2D Canvas Texture Editor
   ====================================================================== */

 interface CanvasEditorProps {
  textureDataURL: string;
  brush: BrushSettings;
  onCommit: (dataURL: string) => void;
  selectedFaces?: Set<number>;
  meshUVData?: { uvs: Float32Array; index: Uint32Array | null; count: number; groups?: { materialIndex: number; faces: number[]; color: string }[] } | null;
  selectMode?: string;
  showUVWireframe?: boolean;
  onSelectedFacesChange?: (faces: Set<number>) => void;
}

export function CanvasEditor({ textureDataURL, brush, onCommit, selectedFaces, meshUVData, selectMode = "paint", showUVWireframe = false, onSelectedFacesChange }: CanvasEditorProps) {
  const displayRef = useRef<HTMLCanvasElement>(null);
   const textureRef = useRef<HTMLCanvasElement | null>(null);
   const undoStack = useRef<ImageData[]>([]);
   const redoStack = useRef<ImageData[]>([]);
   const skipStackClearRef = useRef(false);
   const isDrawing = useRef(false);
   const lastPos = useRef<{ x: number; y: number } | null>(null);
   const onCommitRef = useRef(onCommit);
   onCommitRef.current = onCommit;
   const brushRef = useRef(brush);
   brushRef.current = brush;

   // Face selection mask for clipping painting to selected faces
 const faceMaskRef = useRef<HTMLCanvasElement | null>(null);
    const prePaintCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const clipCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const [textureReady, setTextureReady] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const isPanning = useRef(false);
  const panStart = useRef({ x: 0, y: 0 });
  const panSnapshot = useRef({ x: 0, y: 0 });
  const faceSelectStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => { panRef.current = pan; }, [pan]);

  const redraw = useCallback(() => {
    const display = displayRef.current;
    const tex = textureRef.current;
    if (!display || !tex) return;
    const ctx = display.getContext("2d")!;
    const w = display.width;
    const h = display.height;
    if (w === 0 || h === 0) return;
    const z = zoomRef.current;
    const p = panRef.current;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(z, z);

    // Checkerboard background
    const checks = 16;
    const step = tex.width / checks;
    for (let y = 0; y < checks; y++) {
      for (let x = 0; x < checks; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#2a2a3a" : "#222230";
        ctx.fillRect(x * step, y * step, step, step);
      }
    }

    ctx.drawImage(tex, 0, 0);

    // Draw UV group wireframes when toggle is on
    if (showUVWireframe && meshUVData?.groups && meshUVData.groups.length > 0) {
      const { uvs, index, count, groups } = meshUVData;
      const tw = tex.width;
      const th = tex.height;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1 / z;
      for (const g of groups) {
        ctx.strokeStyle = g.color;
        for (const fi of g.faces) {
          let a: number, b: number, c: number;
          if (index) {
            a = index[fi * 3] ?? 0;
            b = index[fi * 3 + 1] ?? 0;
            c = index[fi * 3 + 2] ?? 0;
          } else {
            a = fi * 3; b = fi * 3 + 1; c = fi * 3 + 2;
          }
          if (a >= count || b >= count || c >= count) continue;
          const ax = (uvs[a * 2] ?? 0) * tw, ay = (1 - (uvs[a * 2 + 1] ?? 0)) * th;
          const bx = (uvs[b * 2] ?? 0) * tw, by = (1 - (uvs[b * 2 + 1] ?? 0)) * th;
          const cx = (uvs[c * 2] ?? 0) * tw, cy = (1 - (uvs[c * 2 + 1] ?? 0)) * th;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.lineTo(cx, cy);
          ctx.closePath();
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    // UV wireframe overlay for selected faces (shown in Face or UV Groups mode)
    if (selectedFaces && selectedFaces.size > 0 && meshUVData && (selectMode === "face" || selectMode === "uvGroups")) {
      ctx.lineWidth = 1 / z;
      const { uvs, index, count } = meshUVData;
      const tw = tex.width;
      const th = tex.height;

      // Find which group the selected faces belong to and draw all group faces
      if (meshUVData.groups && meshUVData.groups.length > 0) {
        // Find selected group(s)
        const selectedGroupFaces = new Set<number>();
        const groupColorMap = new Map<number, string>();
        for (const fi of selectedFaces) {
          for (const g of meshUVData.groups) {
            if (g.faces.includes(fi)) {
              for (const gf of g.faces) selectedGroupFaces.add(gf);
              groupColorMap.set(g.materialIndex, g.color);
            }
          }
        }
        // Draw group faces colored by material group
        if (selectedGroupFaces.size > 0) {
          ctx.globalAlpha = 0.25;
          for (const fi of selectedGroupFaces) {
            let a: number, b: number, c: number;
            if (index) {
              a = index[fi * 3] ?? 0;
              b = index[fi * 3 + 1] ?? 0;
              c = index[fi * 3 + 2] ?? 0;
            } else {
              a = fi * 3; b = fi * 3 + 1; c = fi * 3 + 2;
            }
            if (a >= count || b >= count || c >= count) continue;
            // Find which group this face belongs to
            let faceColor = "#6688ff";
            for (const g of meshUVData.groups) {
              if (g.faces.includes(fi)) { faceColor = g.color; break; }
            }
            ctx.strokeStyle = faceColor;
            const ax = (uvs[a * 2] ?? 0) * tw, ay = (1 - (uvs[a * 2 + 1] ?? 0)) * th;
            const bx = (uvs[b * 2] ?? 0) * tw, by = (1 - (uvs[b * 2 + 1] ?? 0)) * th;
            const cx = (uvs[c * 2] ?? 0) * tw, cy = (1 - (uvs[c * 2 + 1] ?? 0)) * th;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.lineTo(cx, cy);
            ctx.closePath();
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }

      // Draw selected faces in bright green
      ctx.strokeStyle = "#00ff88";
      ctx.globalAlpha = 0.9;
      for (const fi of selectedFaces) {
        let a: number, b: number, c: number;
        if (index) {
          a = index[fi * 3] ?? 0;
          b = index[fi * 3 + 1] ?? 0;
          c = index[fi * 3 + 2] ?? 0;
        } else {
          a = fi * 3;
          b = fi * 3 + 1;
          c = fi * 3 + 2;
        }
        if (a >= count || b >= count || c >= count) continue;
        const ax = (uvs[a * 2] ?? 0) * tw, ay = (1 - (uvs[a * 2 + 1] ?? 0)) * th;
        const bx = (uvs[b * 2] ?? 0) * tw, by = (1 - (uvs[b * 2 + 1] ?? 0)) * th;
        const cx = (uvs[c * 2] ?? 0) * tw, cy = (1 - (uvs[c * 2 + 1] ?? 0)) * th;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.lineTo(cx, cy);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }, [selectedFaces, meshUVData, zoom, pan, selectMode, showUVWireframe]);

  // Rebuild face mask canvas from selectedFaces
  useEffect(() => {
    const tex = textureRef.current;
    if (!selectedFaces || selectedFaces.size === 0 || !meshUVData || !tex) {
      faceMaskRef.current = null;
      return;
    }

    const { uvs, index, count, groups } = meshUVData;
    const tw = tex.width;
    const th = tex.height;
    // Mask canvas needs alpha: true for transparent background
    const mask = document.createElement("canvas");
    mask.width = tw;
    mask.height = th;
    const ctx = mask.getContext("2d", { alpha: true })!;
    ctx.clearRect(0, 0, tw, th);
    ctx.fillStyle = "#ffffff";

    const facesToCheck: number[] = [];
    if (groups && groups.length > 0) {
      for (const fi of selectedFaces) {
        for (const g of groups) {
          if (g.faces.includes(fi)) {
            for (const gf of g.faces) facesToCheck.push(gf);
          }
        }
      }
    } else {
      facesToCheck.push(...selectedFaces);
    }

    for (const fi of facesToCheck) {
      let a: number, b: number, c: number;
      if (index) {
        a = index[fi * 3] ?? 0;
        b = index[fi * 3 + 1] ?? 0;
        c = index[fi * 3 + 2] ?? 0;
      } else {
        a = fi * 3; b = fi * 3 + 1; c = fi * 3 + 2;
      }
      if (a >= count || b >= count || c >= count) continue;
      const ax = (uvs[a * 2] ?? 0) * tw, ay = (1 - (uvs[a * 2 + 1] ?? 0)) * th;
      const bx = (uvs[b * 2] ?? 0) * tw, by = (1 - (uvs[b * 2 + 1] ?? 0)) * th;
      const cx = (uvs[c * 2] ?? 0) * tw, cy = (1 - (uvs[c * 2 + 1] ?? 0)) * th;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.fill();
    }

    faceMaskRef.current = mask;
  }, [selectedFaces, meshUVData]);

  // Clip painted result through face mask
  const clipToFaceMask = useCallback(() => {
    const pre = prePaintCanvasRef.current;
    const mask = faceMaskRef.current;
    const tex = textureRef.current;
    if (!pre || !mask || !tex) return;
    const w = tex.width, h = tex.height;

    let clip = clipCanvasRef.current;
    if (!clip || clip.width !== w || clip.height !== h) {
      clip = document.createElement("canvas");
      clip.width = w;
      clip.height = h;
      clipCanvasRef.current = clip;
    }
    const cctx = clip.getContext("2d")!;
    cctx.clearRect(0, 0, w, h);
    cctx.drawImage(tex, 0, 0);

    const ctx = tex.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(clip, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(pre, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }, []);

  // Load texture — runs when textureDataURL changes (including initial mount)
  const loadedURL = useRef<string | null>(null);
  useEffect(() => {
    if (loadedURL.current === textureDataURL && textureRef.current) return;
    loadedURL.current = textureDataURL;

    if (!textureDataURL) {
      const blank = createCanvas(512, 512);
      textureRef.current = blank;
      if (!skipStackClearRef.current) {
        undoStack.current = [];
        redoStack.current = [];
      }
      skipStackClearRef.current = false;
      redraw();
      setTextureReady(true);
      return;
    }

    let cancelled = false;
    dataURLToCanvas(textureDataURL)
      .then((canvas) => {
        if (cancelled) return;
        textureRef.current = canvas;
        if (!skipStackClearRef.current) {
          undoStack.current = [];
          redoStack.current = [];
        }
        skipStackClearRef.current = false;
        redraw();
        setTextureReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = createCanvas(512, 512);
        textureRef.current = fallback;
        if (!skipStackClearRef.current) {
          undoStack.current = [];
          redoStack.current = [];
        }
        skipStackClearRef.current = false;
        redraw();
        setTextureReady(true);
      });
    return () => { cancelled = true; };
  }, [textureDataURL, redraw]);

   // Redraw when redraw callback changes (e.g., selectedFaces, meshUVData, zoom, pan)
   useEffect(() => {
     redraw();
   }, [redraw]);

   // Resize display canvas
  useEffect(() => {
    const display = displayRef.current;
    if (!display) return;
    const host = display.parentElement;
    if (!host) return;
    const resize = () => {
      display.width = host.clientWidth;
      display.height = host.clientHeight;
      redraw();
    };
    resize();
    const obs = new ResizeObserver(resize);
    obs.observe(host);
    return () => obs.disconnect();
  }, [redraw]);

  const saveUndo = useCallback(() => {
    const tex = textureRef.current;
    if (!tex) return;
    const ctx = tex.getContext("2d")!;
    undoStack.current.push(ctx.getImageData(0, 0, tex.width, tex.height));
    if (undoStack.current.length > 50) undoStack.current.shift();
    redoStack.current = [];
  }, []);

  const commitStroke = useCallback(() => {
    const tex = textureRef.current;
    if (!tex) return;
    onCommitRef.current(canvasToDataURL(tex));
  }, []);

  const screenToTexture = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const display = displayRef.current;
      const tex = textureRef.current;
      if (!display || !tex) return null;
      const rect = display.getBoundingClientRect();
      const dx = clientX - rect.left;
      const dy = clientY - rect.top;
      const z = zoomRef.current;
      const p = panRef.current;
      const tx = (dx - p.x) / z;
      const ty = (dy - p.y) / z;
      if (tx < 0 || ty < 0 || tx >= tex.width || ty >= tex.height) return null;
      return { x: tx, y: ty };
    },
    [],
  );

  const findFaceAtScreenPos = useCallback(
    (clientX: number, clientY: number): number | null => {
      if (!meshUVData) return null;
      const pos = screenToTexture(clientX, clientY);
      if (!pos) return null;
      const tex = textureRef.current!;
      const uvX = pos.x / tex.width;
      const uvY = 1 - pos.y / tex.height;
      const { uvs, index, count, groups } = meshUVData;

      if (groups && groups.length > 0) {
        for (const g of groups) {
          for (const fi of g.faces) {
            const a = index ? (index[fi * 3] ?? 0) : fi * 3;
            const b = index ? (index[fi * 3 + 1] ?? 0) : fi * 3 + 1;
            const c = index ? (index[fi * 3 + 2] ?? 0) : fi * 3 + 2;
            if (a >= count || b >= count || c >= count) continue;
            const ax = uvs[a * 2] ?? 0, ay = uvs[a * 2 + 1] ?? 0;
            const bx = uvs[b * 2] ?? 0, by = uvs[b * 2 + 1] ?? 0;
            const cx = uvs[c * 2] ?? 0, cy = uvs[c * 2 + 1] ?? 0;
            if (pointInTriangle(uvX, uvY, ax, ay, bx, by, cx, cy)) return fi;
          }
        }
      } else {
        const numFaces = count / 3;
        for (let fi = 0; fi < numFaces; fi++) {
          const a = index ? (index[fi * 3] ?? 0) : fi * 3;
          const b = index ? (index[fi * 3 + 1] ?? 0) : fi * 3 + 1;
          const c = index ? (index[fi * 3 + 2] ?? 0) : fi * 3 + 2;
          if (a >= count || b >= count || c >= count) continue;
          const ax = uvs[a * 2] ?? 0, ay = uvs[a * 2 + 1] ?? 0;
          const bx = uvs[b * 2] ?? 0, by = uvs[b * 2 + 1] ?? 0;
          const cx = uvs[c * 2] ?? 0, cy = uvs[c * 2 + 1] ?? 0;
          if (pointInTriangle(uvX, uvY, ax, ay, bx, by, cx, cy)) return fi;
        }
      }
      return null;
    },
    [screenToTexture, meshUVData],
  );

  const handleFaceSelect = useCallback(
    (e: React.PointerEvent) => {
      const faceIdx = findFaceAtScreenPos(e.clientX, e.clientY);
      if (faceIdx === null) return;

      const newSelected = new Set<number>(selectedFaces);
      if (e.shiftKey || e.ctrlKey) {
        if (newSelected.has(faceIdx)) {
          newSelected.delete(faceIdx);
        } else {
          newSelected.add(faceIdx);
        }
       } else {
         if (newSelected.has(faceIdx)) {
           newSelected.delete(faceIdx);
         } else {
           newSelected.clear();
           newSelected.add(faceIdx);
         }
       }
      onSelectedFacesChange?.(newSelected);
    },
    [findFaceAtScreenPos, selectedFaces, onSelectedFacesChange],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      const target = e.target as HTMLElement;
      if (e.button === 1) {
        isPanning.current = true;
        panStart.current = { x: e.clientX, y: e.clientY };
        panSnapshot.current = { ...panRef.current };
        target.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;

      // Face selection mode in 2D canvas
      if (selectMode === "face" && brushRef.current.tool === "select") {
        faceSelectStart.current = { x: e.clientX, y: e.clientY };
        handleFaceSelect(e);
        target.setPointerCapture(e.pointerId);
        return;
      }

      const pos = screenToTexture(e.clientX, e.clientY);
      if (!pos) return;

        const b = brushRef.current;
        if (b.tool === "select") return;
        isDrawing.current = true;
        lastPos.current = pos;
        saveUndo();

        const tex = textureRef.current!;
        const ctx = tex.getContext("2d")!;

        // Save pre-paint state for face mask clipping
        const mask = faceMaskRef.current;
        if (mask) {
          const pre = createCanvas(tex.width, tex.height);
          pre.getContext("2d")!.drawImage(tex, 0, 0);
          prePaintCanvasRef.current = pre;
        } else {
          prePaintCanvasRef.current = null;
        }

       if (b.tool === "fill") {
         floodFill(tex, pos.x, pos.y, b.color);
         if (faceMaskRef.current && prePaintCanvasRef.current) {
           clipToFaceMask();
         }
         prePaintCanvasRef.current = null;
         redraw();
         commitStroke();
         isDrawing.current = false;
         return;
       }

      if (b.tool === "eyedropper") {
        const pixel = ctx.getImageData(Math.floor(pos.x), Math.floor(pos.y), 1, 1).data;
        const hex = "#" + [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0].map((v) => v.toString(16).padStart(2, "0")).join("");
        target.dispatchEvent(new CustomEvent("color-pick", { detail: hex, bubbles: true }));
        isDrawing.current = false;
        return;
      }

      strokeLine(ctx, pos.x, pos.y, pos.x, pos.y, b.size, b.color, b.opacity, b.hardness, b.tool === "eraser");
      redraw();
      target.setPointerCapture(e.pointerId);
    },
    [screenToTexture, saveUndo, redraw, commitStroke, selectMode, handleFaceSelect, clipToFaceMask],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (isPanning.current) {
        setPan({
          x: panSnapshot.current.x + (e.clientX - panStart.current.x),
          y: panSnapshot.current.y + (e.clientY - panStart.current.y),
        });
        return;
      }

      // Face selection drag in 2D canvas
      if (faceSelectStart.current && selectMode === "face" && brushRef.current.tool === "select") {
        handleFaceSelect(e);
        return;
      }

      if (!isDrawing.current) return;

      const pos = screenToTexture(e.clientX, e.clientY);
      if (!pos || !lastPos.current) return;

      const b = brushRef.current;
      const tex = textureRef.current!;
      const ctx = tex.getContext("2d")!;

      strokeLine(ctx, lastPos.current.x, lastPos.current.y, pos.x, pos.y, b.size, b.color, b.opacity, b.hardness, b.tool === "eraser");

      // Apply face mask clipping if active
      if (faceMaskRef.current && prePaintCanvasRef.current) {
        clipToFaceMask();
      }

      lastPos.current = pos;
      redraw();
    },
    [screenToTexture, redraw, selectMode, handleFaceSelect, clipToFaceMask],
  );

  const handlePointerUp = useCallback(() => {
    if (isPanning.current) { isPanning.current = false; return; }
    faceSelectStart.current = null;
    if (isDrawing.current) {
      isDrawing.current = false;
      lastPos.current = null;
      // Apply face mask clipping for the final segment
      if (faceMaskRef.current && prePaintCanvasRef.current) {
        clipToFaceMask();
      }
      prePaintCanvasRef.current = null;
      commitStroke();
    }
  }, [commitStroke]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setZoom((z) => Math.min(10, Math.max(0.1, z * delta)));
  }, []);

  // Native wheel listener to ensure non-passive (React's onWheel is passive)
  useEffect(() => {
    const el = displayRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      setZoom((z) => Math.min(10, Math.max(0.1, z * delta)));
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

   const handleUndo = useCallback(() => {
     const tex = textureRef.current;
     if (!tex || undoStack.current.length === 0) return;
     const ctx = tex.getContext("2d")!;
     redoStack.current.push(ctx.getImageData(0, 0, tex.width, tex.height));
     ctx.putImageData(undoStack.current.pop()!, 0, 0);
     redraw();
   }, [redraw]);

   const handleRedo = useCallback(() => {
     const tex = textureRef.current;
     if (!tex || redoStack.current.length === 0) return;
     const ctx = tex.getContext("2d")!;
     undoStack.current.push(ctx.getImageData(0, 0, tex.width, tex.height));
     ctx.putImageData(redoStack.current.pop()!, 0, 0);
     redraw();
   }, [redraw]);

  const handleClear = useCallback(() => {
    const tex = textureRef.current;
    if (!tex) return;
    saveUndo();
    tex.getContext("2d")!.clearRect(0, 0, tex.width, tex.height);
    redraw();
    commitStroke();
  }, [saveUndo, redraw, commitStroke]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "z") {
        e.preventDefault();
        e.shiftKey ? handleRedo() : handleUndo();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleUndo, handleRedo]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-md border border-border/50 bg-viewport">
      <div className="flex items-center gap-2 border-b border-border/50 px-3 py-1.5">
        <button type="button" onClick={handleUndo} className="rounded-sm border border-border/50 px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-accent disabled:opacity-30">Undo</button>
        <button type="button" onClick={handleRedo} className="rounded-sm border border-border/50 px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-accent disabled:opacity-30">Redo</button>
        <button type="button" onClick={handleClear} className="rounded-sm border border-border/50 px-2 py-0.5 text-[10px] text-muted-foreground hover:border-destructive hover:text-destructive">Clear</button>
        <div className="flex-1" />
        <span className="text-[9px] font-mono text-muted-foreground/60">{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} className="rounded-sm border border-border/50 px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-accent">Reset View</button>
      </div>
      <div className="relative min-h-0 flex-1 cursor-crosshair" onContextMenu={(e) => e.preventDefault()}>
        <canvas
          ref={displayRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onWheel={handleWheel}
          className="absolute inset-0"
          style={{ imageRendering: zoom > 2 ? "pixelated" : "auto" }}
        />
      </div>
    </div>
  );
}
