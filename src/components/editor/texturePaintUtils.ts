import * as THREE from "three";

/* ======================================================================
   Brush state
   ====================================================================== */

export type BrushTool = "brush" | "eraser" | "fill" | "eyedropper" | "select";

export interface BrushSettings {
  tool: BrushTool;
  size: number;
  color: string;
  opacity: number;
  hardness: number;
}

export const DEFAULT_BRUSH: BrushSettings = {
  tool: "brush",
  size: 16,
  color: "#ffffff",
  opacity: 1.0,
  hardness: 0.8,
};

/* ======================================================================
   Texture slot keys
   ====================================================================== */

export type TextureSlotKey = "map" | "normalMap" | "roughnessMap" | "metalnessMap" | "emissiveMap";

export const TEXTURE_SLOTS: { key: TextureSlotKey; label: string; icon: string }[] = [
  { key: "map", label: "Diffuse", icon: "D" },
  { key: "normalMap", label: "Normal", icon: "N" },
  { key: "roughnessMap", label: "Rough", icon: "R" },
  { key: "metalnessMap", label: "Metal", icon: "M" },
  { key: "emissiveMap", label: "Emit", icon: "E" },
];

/* ======================================================================
   Paint history (undo/redo)
   ====================================================================== */

export interface PaintStroke {
  imageData: ImageData;
  slotKey: TextureSlotKey;
  meshName: string;
}

/* ======================================================================
   Canvas utilities
   ====================================================================== */

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

export function canvasToDataURL(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL("image/png");
}

export function dataURLToCanvas(dataURL: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const c = createCanvas(img.width, img.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      resolve(c);
    };
    img.onerror = reject;
    img.src = dataURL;
  });
}

export function cloneCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const c = createCanvas(canvas.width, canvas.height);
  c.getContext("2d")!.drawImage(canvas, 0, 0);
  return c;
}

/** Draw a brush stroke between two points on a canvas context */
export function strokeLine(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
  color: string,
  opacity: number,
  hardness: number,
  isEraser = false,
) {
  ctx.save();
  ctx.globalAlpha = opacity;

  if (isEraser) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,1)";
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = color;
  }

  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(1, size * 0.15);
  const steps = Math.max(1, Math.ceil(dist / step));

  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;

    if (hardness >= 0.99) {
      ctx.beginPath();
      ctx.arc(x, y, size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const r = size / 2;
      // Parse hex color to rgba for gradient
      const hc = color.replace("#", "");
      const rr = parseInt(hc.substring(0, 2), 16) || 0;
      const gg = parseInt(hc.substring(2, 4), 16) || 0;
      const bb = parseInt(hc.substring(4, 6), 16) || 0;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      const inner = Math.max(0, hardness);
      grad.addColorStop(0, `rgba(${rr},${gg},${bb},1)`);
      grad.addColorStop(inner, `rgba(${rr},${gg},${bb},1)`);
      grad.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(x - r, y - r, size, size);
    }
  }

  ctx.restore();
}

/** Flood-fill a canvas at the given pixel coordinate */
export function floodFill(
  canvas: HTMLCanvasElement,
  startX: number,
  startY: number,
  fillColor: string,
  tolerance = 32,
) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= w || sy < 0 || sy >= h) return;

  const idx = (sy * w + sx) * 4;
  const tr = data[idx] ?? 0, tg = data[idx + 1] ?? 0, tb = data[idx + 2] ?? 0, ta = data[idx + 3] ?? 0;

  const fc = hexToRGBA(fillColor);
  if (tr === fc.r && tg === fc.g && tb === fc.b && ta === fc.a) return;

  const stack: [number, number][] = [[sx, sy]];
  const visited = new Uint8Array(w * h);

  const match = (i: number) =>
    Math.abs((data[i] ?? 0) - tr) <= tolerance &&
    Math.abs((data[i + 1] ?? 0) - tg) <= tolerance &&
    Math.abs((data[i + 2] ?? 0) - tb) <= tolerance &&
    Math.abs((data[i + 3] ?? 0) - ta) <= tolerance;

  while (stack.length > 0) {
    const [cx, cy] = stack.pop()!;
    const pi = cy * w + cx;
    if (visited[pi]) continue;
    visited[pi] = 1;
    const ci = pi * 4;
    if (!match(ci)) continue;

    data[ci] = fc.r;
    data[ci + 1] = fc.g;
    data[ci + 2] = fc.b;
    data[ci + 3] = fc.a;

    if (cx > 0) stack.push([cx - 1, cy]);
    if (cx < w - 1) stack.push([cx + 1, cy]);
    if (cy > 0) stack.push([cx, cy - 1]);
    if (cy < h - 1) stack.push([cx, cy + 1]);
  }

  ctx.putImageData(imageData, 0, 0);
}

function hexToRGBA(hex: string) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return { r, g, b, a: 255 };
}

/* ======================================================================
   3D → UV mapping utilities
   ====================================================================== */

/**
 * Given a Three.js mesh and a UV coordinate (from raycast hit),
 * paint onto the corresponding texture canvas.
 */
export function paintAtUV(
  uv: THREE.Vector2,
  textureCanvas: HTMLCanvasElement,
  brush: BrushSettings,
  prevUV: THREE.Vector2 | null,
) {
  const w = textureCanvas.width;
  const h = textureCanvas.height;
  const ctx = textureCanvas.getContext("2d")!;

  const px = uv.x * w;
  const py = (1 - uv.y) * h;

  if (brush.tool === "fill") {
    floodFill(textureCanvas, px, py, brush.color);
    return;
  }

  if (prevUV) {
    const prevPx = prevUV.x * w;
    const prevPy = (1 - prevUV.y) * h;
    strokeLine(
      ctx,
      prevPx,
      prevPy,
      px,
      py,
      brush.size,
      brush.color,
      brush.opacity,
      brush.hardness,
      brush.tool === "eraser",
    );
  } else {
    strokeLine(
      ctx,
      px,
      py,
      px,
      py,
      brush.size,
      brush.color,
      brush.opacity,
      brush.hardness,
      brush.tool === "eraser",
    );
  }
}

/**
 * Extract the diffuse texture from a mesh as a data URL.
 * Returns a default checkerboard if no texture exists.
 */
export function extractMeshTexture(
  mesh: THREE.Mesh,
  slotKey: TextureSlotKey,
  defaultSize = 512,
): string {
  const mat = mesh.material as THREE.MeshStandardMaterial;
  if (!mat.isMeshStandardMaterial) return makeCheckerboard(defaultSize);

  const texture = mat[slotKey] as THREE.Texture | undefined;
  if (!texture?.image) return makeCheckerboard(defaultSize);

  try {
    const canvas = document.createElement("canvas");
    const img = texture.image as any;
    canvas.width = img.width ?? defaultSize;
    canvas.height = img.height ?? defaultSize;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return makeCheckerboard(defaultSize);
  }
}

/** Extract a Three.js Texture as a data URL string, or null if unavailable. */
export function textureToDataURL(texture: THREE.Texture | null | undefined): string | null {
  if (!texture?.image) return null;
  try {
    const canvas = document.createElement("canvas");
    const image = texture.image as any;
    if (!image.width || !image.height) return null;
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/** Generate a checkerboard pattern */
export function makeCheckerboard(size: number, checks = 8): string {
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d")!;
  const step = size / checks;
  for (let y = 0; y < checks; y++) {
    for (let x = 0; x < checks; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? "#3a3a4a" : "#2a2a3a";
      ctx.fillRect(x * step, y * step, step, step);
    }
  }
  return canvasToDataURL(c);
}
