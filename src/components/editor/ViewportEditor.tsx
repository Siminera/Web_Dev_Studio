import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildBasicCharacter, buildModelCharacter, loadCharacterModel } from "@/engine/characters";
import { parseModel } from "@/engine/importer";
import { getModel } from "@/engine/modelStore";
import type { CharacterDef, MaterialOverride } from "@/engine/types";
import type { BrushSettings, TextureSlotKey } from "./texturePaintUtils";
import { canvasToDataURL, dataURLToCanvas, paintAtUV } from "./texturePaintUtils";

/* ======================================================================
   3D Viewport Texture Painter — uses shared textureDataURL from parent
   ====================================================================== */

export type ViewportSelectMode = "paint" | "face" | "uvGroups";

interface ViewportEditorProps {
  modelId: string;
  modelKind: "character" | "prop";
  color: string;
  materials: Record<string, MaterialOverride[]> | undefined;
  meshName: string;
  slotKey: TextureSlotKey;
  brush: BrushSettings;
  textureDataURL: string;
  onCommit: (dataURL: string) => void;
  selectMode: ViewportSelectMode;
  selectedFaces: Set<number>;
  onSelectedFacesChange: (faces: Set<number>) => void;
  maskEnabled: boolean;
  maskDataURL: string;
  onMaskChange: (dataURL: string) => void;
  onMeshUVs?: (uvs: { uvs: Float32Array; index: Uint32Array | null; count: number; groups?: { materialIndex: number; faces: number[]; color: string }[] } | null) => void;
}

export interface ViewportEditorHandle {
  fillFaces: () => void;
}

export const ViewportEditor = forwardRef<ViewportEditorHandle, ViewportEditorProps>(function ViewportEditor({
  modelId,
  modelKind,
  color,
  materials,
  meshName,
  slotKey,
  brush,
  textureDataURL,
  onCommit,
  selectMode,
  selectedFaces,
  onSelectedFacesChange,
  maskEnabled,
  maskDataURL,
  onMaskChange,
  onMeshUVs,
}: ViewportEditorProps, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const brushRef = useRef(brush);
  brushRef.current = brush;
  const textureDataURLRef = useRef(textureDataURL);
  textureDataURLRef.current = textureDataURL;
  const materialsRef = useRef(materials);
  materialsRef.current = materials;
  const selectModeRef = useRef(selectMode);
  selectModeRef.current = selectMode;
  const selectedFacesRef = useRef(selectedFaces);
  selectedFacesRef.current = selectedFaces;
  const maskEnabledRef = useRef(maskEnabled);
  maskEnabledRef.current = maskEnabled;
  const maskDataURLRef = useRef(maskDataURL);
  maskDataURLRef.current = maskDataURL;

  const textureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveTextureRef = useRef<THREE.CanvasTexture | null>(null);
  const prevUVRef = useRef<THREE.Vector2 | null>(null);
  const isDrawing = useRef(false);
  const undoStack = useRef<ImageData[]>([]);
  const redoStack = useRef<ImageData[]>([]);
  const meshRef = useRef<THREE.Mesh | null>(null);
  const slotKeyRef = useRef(slotKey);
  slotKeyRef.current = slotKey;
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceMaskRef = useRef<HTMLCanvasElement | null>(null);
  const meshUVDataLocalRef = useRef<{ uvs: Float32Array; index: Uint32Array | null; count: number } | null>(null);
  const prePaintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clipCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Face highlight wireframe
  const highlightRef = useRef<THREE.LineSegments | null>(null);
  // Full mesh wireframe for face/group mode
  const meshWireframeRef = useRef<THREE.LineSegments | null>(null);
  const updateWireframeRef = useRef<((mode: string) => void) | null>(null);
  const updateHighlightRef = useRef<((faces: Set<number>) => void) | null>(null);
  const rebuildFaceMaskRef = useRef<(() => void) | null>(null);

  useImperativeHandle(ref, () => ({
    fillFaces: () => {
      const tex = textureCanvasRef.current;
      if (!tex) return;
      const ctx = tex.getContext("2d")!;
      undoStack.current.push(ctx.getImageData(0, 0, tex.width, tex.height));
      if (undoStack.current.length > 50) undoStack.current.shift();
      redoStack.current = [];

      const mask = faceMaskRef.current;
      if (mask && mask.width === tex.width && mask.height === tex.height) {
        // Save original texture
        const pre = document.createElement("canvas");
        pre.width = tex.width; pre.height = tex.height;
        pre.getContext("2d")!.drawImage(tex, 0, 0);

        // Fill entire canvas with color
        ctx.fillStyle = brushRef.current.color;
        ctx.globalAlpha = brushRef.current.opacity;
        ctx.fillRect(0, 0, tex.width, tex.height);
        ctx.globalAlpha = 1;

        // Clip to face mask - keep color only where mask is opaque
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask, 0, 0);
        ctx.globalCompositeOperation = "destination-over";
        ctx.drawImage(pre, 0, 0);
        ctx.globalCompositeOperation = "source-over";
      } else {
        // No face mask - fill entire canvas
        ctx.fillStyle = brushRef.current.color;
        ctx.globalAlpha = brushRef.current.opacity;
        ctx.fillRect(0, 0, tex.width, tex.height);
        ctx.globalAlpha = 1;
      }

      liveTextureRef.current!.needsUpdate = true;
      onCommitRef.current(canvasToDataURL(tex));
    },
  }), []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let frame = 0;

    // --- Renderer ---
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    host.appendChild(canvas);

    // --- Scene ---
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1e28);

    const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x2a2f3a, 0.8);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
    keyLight.position.set(3, 6, 4);
    keyLight.castShadow = true;
    scene.add(keyLight);
    const fill = new THREE.DirectionalLight(0x8899bb, 0.6);
    fill.position.set(-3, 4, -2);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.4);
    rim.position.set(0, 2, -5);
    scene.add(rim);
    scene.add(new THREE.GridHelper(8, 8, 0x2a3040, 0x222830));

    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.set(2.4, 2, 3);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.mouseButtons = { LEFT: null as any, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    // Brush preview sphere
    const previewGeo = new THREE.SphereGeometry(0.02, 16, 16);
    const previewMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthTest: false });
    const previewMesh = new THREE.Mesh(previewGeo, previewMat);
    previewMesh.visible = false;
    previewMesh.renderOrder = 999;
    scene.add(previewMesh);

    const resize = () => {
      const w = host.offsetWidth || 1;
      const h = host.offsetHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const resizeObs = new ResizeObserver(resize);
    resizeObs.observe(host);

        const applyOverrides = (mat: THREE.Material, override?: MaterialOverride) => {
          if (!override) return;
          const m = mat as THREE.MeshStandardMaterial;
          if (!m.isMeshStandardMaterial) return;
          if (override.color) m.color.set(override.color);
          if (override.roughness != null) m.roughness = override.roughness;
          if (override.metalness != null) m.metalness = override.metalness;
          if (override.map) m.map = createTextureFromDataURL(override.map);
          if (override.normalMap) m.normalMap = createTextureFromDataURL(override.normalMap);
          if (override.roughnessMap) m.roughnessMap = createTextureFromDataURL(override.roughnessMap);
          if (override.metalnessMap) m.metalnessMap = createTextureFromDataURL(override.metalnessMap);
          if (override.emissiveMap) m.emissiveMap = createTextureFromDataURL(override.emissiveMap);
          m.alphaTest = 0;
          m.transparent = false;
          m.depthWrite = true;
          m.needsUpdate = true;
        };

    // --- Load model ---
    let targetMesh: THREE.Mesh | null = null;

    const mount = async () => {
      let root: THREE.Object3D;
      if (modelKind === "character") {
        let rig = buildBasicCharacter(color);
        const source = await loadCharacterModel(modelId);
        if (source) {
          const def: CharacterDef = {
            key: "", name: "", kind: "model", color, scale: 1, speed: 4, sprint: 8, jump: 8, gravity: 20,
            modelId, clips: [], animations: {}, customAnims: [], hotkeys: {}, materials: materials ?? {},
          };
          rig = buildModelCharacter(source, def);
        }
        root = rig.root;
      } else {
        const stored = await getModel(modelId);
        if (!stored || disposed) return;
        root = await parseModel(stored.buffer, stored.ext);
      }

      if (materialsRef.current) {
        root.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          applyOverrides(mesh.material as THREE.Material, materialsRef.current?.[mesh.name]?.[0]);
        });
      }

      // Find target mesh
      root.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh && mesh.name === meshName) {
          targetMesh = mesh;
          meshRef.current = mesh;
        }
      });

      // Emit UV data for 2D overlay
      if (onMeshUVs && targetMesh) {
        emitGroupUVs();
      } else if (onMeshUVs) {
        onMeshUVs(null);
      }

      // Show wireframe if in face/group mode
      updateMeshWireframe(selectModeRef.current);

      // Create paint canvas from the shared textureDataURL
      if (targetMesh) {
        const url = textureDataURLRef.current;
        if (url) {
          const texCanvas = await dataURLToCanvas(url);
          textureCanvasRef.current = texCanvas;
          undoStack.current = [];
          redoStack.current = [];

          // Init mask canvas
          const maskCanvas = document.createElement("canvas");
          maskCanvas.width = texCanvas.width;
          maskCanvas.height = texCanvas.height;
          const maskCtx = maskCanvas.getContext("2d")!;
          maskCtx.fillStyle = "#ffffff";
          maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
          maskCanvasRef.current = maskCanvas;

          // If we have a maskDataURL, load it
          if (maskDataURLRef.current) {
            try {
              const maskImg = await dataURLToCanvas(maskDataURLRef.current);
              maskCtx.drawImage(maskImg, 0, 0, maskCanvas.width, maskCanvas.height);
            } catch { /* ignore */ }
          }

           // Apply as live CanvasTexture on the mesh
           const liveTexture = new THREE.CanvasTexture(texCanvas);
           liveTexture.colorSpace = THREE.SRGBColorSpace;
           liveTexture.needsUpdate = true;
           liveTextureRef.current = liveTexture;
           const mat = targetMesh.material as THREE.MeshStandardMaterial;
           const sk = slotKeyRef.current;
            if (sk === "map") mat.map = liveTexture;
            else if (sk === "normalMap") mat.normalMap = liveTexture;
            else if (sk === "roughnessMap") mat.roughnessMap = liveTexture;
            else if (sk === "metalnessMap") mat.metalnessMap = liveTexture;
            else if (sk === "emissiveMap") mat.emissiveMap = liveTexture;
             mat.color.set(0x888888);
             mat.transparent = false;
             mat.depthWrite = true;
             mat.needsUpdate = true;
        } else {
          // No texture data - ensure base material is visible (clear any CanvasTexture)
          const mat = targetMesh.material as THREE.MeshStandardMaterial;
          mat.needsUpdate = true;
        }
      }

      if (disposed) return;
      scene.add(root);
    };
    void mount();

    // --- Face highlight wireframe (only visible in select/uvGroups mode) ---
    const updateHighlight = (faces: Set<number>) => {
      if (highlightRef.current) {
        scene.remove(highlightRef.current);
        highlightRef.current.geometry.dispose();
        (highlightRef.current.material as THREE.Material).dispose();
        highlightRef.current = null;
      }
      if (faces.size === 0 || !targetMesh) return;
      if (selectModeRef.current !== "face" && selectModeRef.current !== "uvGroups") return;
      targetMesh.updateMatrixWorld(true);
      const worldMat = targetMesh.matrixWorld;
      const vA = new THREE.Vector3();
      const geo = targetMesh.geometry;
      const index = geo.index;
      const pos = geo.getAttribute("position");
      const verts: number[] = [];
      const addVert = (vi: number) => {
        vA.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(worldMat);
        verts.push(vA.x, vA.y, vA.z);
      };
      for (const fi of faces) {
        let a: number, b: number, c: number;
        if (index) {
          a = index.getX(fi * 3);
          b = index.getX(fi * 3 + 1);
          c = index.getX(fi * 3 + 2);
        } else {
          a = fi * 3; b = fi * 3 + 1; c = fi * 3 + 2;
        }
        addVert(a); addVert(b);
        addVert(b); addVert(c);
        addVert(c); addVert(a);
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      const lineMat = new THREE.LineBasicMaterial({ color: 0x00ff88, linewidth: 2, depthTest: false });
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      lines.renderOrder = 998;
      scene.add(lines);
      highlightRef.current = lines;
    };
    updateHighlightRef.current = updateHighlight;

    // --- Full mesh wireframe for face/uvGroups mode ---
    const GROUP_COLORS = [0x4488ff, 0xff6644, 0x44ff88, 0xff44cc, 0xffcc44, 0x44ccff, 0xcc44ff, 0x88ff44, 0xff8844, 0x44ffcc];
    const updateMeshWireframe = (mode: string) => {
      if (meshWireframeRef.current) {
        scene.remove(meshWireframeRef.current);
        meshWireframeRef.current.geometry.dispose();
        (meshWireframeRef.current.material as THREE.Material).dispose();
        meshWireframeRef.current = null;
      }
      const showWireframe = mode === "face" || mode === "uvGroups";
      if (showWireframe && targetMesh) {
        targetMesh.updateMatrixWorld(true);
        const worldMat = targetMesh.matrixWorld;
        const vA = new THREE.Vector3();
        const geo = targetMesh.geometry;
        const index = geo.index;
        const pos = geo.getAttribute("position");
        const verts: number[] = [];
        const colors: number[] = [];
        const groups = geo.groups;
        const useGroupColors = mode === "uvGroups" && groups.length > 0;

        const getGroupColor = (triIdx: number): number => {
          const triStart = triIdx * 3;
          for (let gi = 0; gi < groups.length; gi++) {
            const g = groups[gi]!;
            if (triStart >= g.start && triStart < g.start + g.count) {
              return GROUP_COLORS[(g.materialIndex ?? gi) % GROUP_COLORS.length]!;
            }
          }
          return 0x4488ff;
        };

        const pushVert = (vi: number, col: number) => {
          vA.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(worldMat);
          verts.push(vA.x, vA.y, vA.z);
          const r = ((col >> 16) & 0xff) / 255;
          const g = ((col >> 8) & 0xff) / 255;
          const b = (col & 0xff) / 255;
          colors.push(r, g, b);
        };

        if (index) {
          for (let i = 0; i < index.count; i += 3) {
            const triIdx = i / 3;
            const col = useGroupColors ? getGroupColor(triIdx) : 0x4488ff;
            const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
            pushVert(a, col); pushVert(b, col);
            pushVert(b, col); pushVert(c, col);
            pushVert(c, col); pushVert(a, col);
          }
        } else {
          for (let i = 0; i < pos.count; i += 3) {
            const triIdx = i / 3;
            const col = useGroupColors ? getGroupColor(triIdx) : 0x4488ff;
            pushVert(i, col); pushVert(i + 1, col);
            pushVert(i + 1, col); pushVert(i + 2, col);
            pushVert(i + 2, col); pushVert(i, col);
          }
        }
        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
        if (useGroupColors) {
          lineGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
        }
        const lineMat = useGroupColors
          ? new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6, depthTest: true })
          : new THREE.LineBasicMaterial({ color: 0x4488ff, transparent: true, opacity: 0.3, depthTest: true });
        const lines = new THREE.LineSegments(lineGeo, lineMat);
        lines.renderOrder = 500;
        scene.add(lines);
        meshWireframeRef.current = lines;
      }
    };
    updateWireframeRef.current = updateMeshWireframe;

    // Also emit group UV data for 2D overlay
    const emitGroupUVs = () => {
      if (!onMeshUVs || !targetMesh) return;
      const geo = targetMesh.geometry;
      const uvAttr = geo.getAttribute("uv") as THREE.BufferAttribute | undefined;
      if (!uvAttr) { onMeshUVs(null); return; }
      const indexAttr = geo.index;
      meshUVDataLocalRef.current = {
        uvs: new Float32Array(uvAttr.array),
        index: indexAttr ? new Uint32Array(indexAttr.array) : null,
        count: uvAttr.count,
      };
      const groups = geo.groups;
      const groupData: { materialIndex: number; faces: number[]; color: string }[] = [];
    if (groups.length > 0) {
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi]!;
        const faces: number[] = [];
        for (let tri = g.start / 3; tri < (g.start + g.count) / 3; tri++) {
          faces.push(tri);
        }
        const hex = GROUP_COLORS[(g.materialIndex ?? gi) % GROUP_COLORS.length]!;
        const colorStr = "#" + hex.toString(16).padStart(6, "0");
        groupData.push({ materialIndex: g.materialIndex ?? 0, faces, color: colorStr });
      }
    } else {
      // Fallback: create a single group with all faces
      const faceCount = geo.index ? geo.index.count / 3 : uvAttr.count / 3;
      const faces: number[] = [];
      for (let i = 0; i < faceCount; i++) faces.push(i);
      groupData.push({ materialIndex: 0, faces, color: "#4488ff" });
    }
    onMeshUVs({
      uvs: new Float32Array(uvAttr.array),
      index: indexAttr ? new Uint32Array(indexAttr.array) : null,
      count: uvAttr.count,
      groups: groupData,
    });
     };

     // Rebuild face selection mask — fills selected face UV triangles on a canvas
    const rebuildFaceMask = () => {
      const faces = selectedFacesRef.current;
      const uvData = meshUVDataLocalRef.current;
      const tex = textureCanvasRef.current;
      if (!uvData || !tex) { faceMaskRef.current = null; return; }
      if (faces.size === 0) { faceMaskRef.current = null; return; }
      const mask = document.createElement("canvas");
      mask.width = tex.width;
      mask.height = tex.height;
       const ctx = mask.getContext("2d")!;
       ctx.clearRect(0, 0, mask.width, mask.height);
       ctx.fillStyle = "#ffffff";
       const { uvs, index, count } = uvData;
      const tw = mask.width;
      const th = mask.height;
      for (const fi of faces) {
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
    };
     rebuildFaceMaskRef.current = rebuildFaceMask;

     // Rebuild face mask now if faces were already selected before UV data was available
     if (selectedFacesRef.current.size > 0 && textureCanvasRef.current) {
       rebuildFaceMask();
     }

     const getTriIndex = (hit: THREE.Intersection): number => {
      const fi = (hit as any).faceIndex;
      return typeof fi === "number" ? fi : -1;
    };

    const isUVInSelectedFace = (uv: THREE.Vector2, hit: THREE.Intersection): boolean => {
      const faces = selectedFacesRef.current;
      if (faces.size === 0) return true;
      return faces.has(getTriIndex(hit));
    };

    // Check mask at UV
     const isMasked = (uv: THREE.Vector2): boolean => {
       if (!maskEnabledRef.current) return false;
       const mc = maskCanvasRef.current;
       if (!mc) return false;
       const ctx = mc.getContext("2d")!;
       const px = Math.floor(uv.x * mc.width);
       const py = Math.floor((1 - uv.y) * mc.height);
       const pixel = ctx.getImageData(px, py, 1, 1).data;
       return (pixel[0] ?? 255) < 128; // dark = masked
     };

     // Composite painted result through face mask so brush only affects selected faces
     const clipToFaceMask = () => {
       const pre = prePaintCanvasRef.current;
       const mask = faceMaskRef.current;
       const tex = textureCanvasRef.current;
       if (!pre || !mask || !tex) return;
       const w = tex.width, h = tex.height;
       let clip = clipCanvasRef.current;
       if (!clip || clip.width !== w || clip.height !== h) {
         clip = document.createElement("canvas");
         clip.width = w; clip.height = h;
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
     };

    // Pointer events
    const getHit = (e: PointerEvent): THREE.Intersection | null => {
      if (!host || !targetMesh) return null;
      const rect = host.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(targetMesh, true);
      return hits.length > 0 ? hits[0]! : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const hit = getHit(e);
      if (!hit) return;
      const uv = hit.uv;
      const mode = selectModeRef.current;
      const tool: string = brushRef.current.tool;

      // Select tool — neutral cursor or face selection
      if (tool === "select") {
        if (mode === "face") {
          const fi = getTriIndex(hit);
          if (fi < 0) return;
          const next = new Set(selectedFacesRef.current);
          if (next.has(fi)) next.delete(fi); else next.add(fi);
          onSelectedFacesChange(next);
          updateHighlight(next);
        }
        return;
      }

      // UV Groups selection mode
      if (mode === "uvGroups") {
        const fi = getTriIndex(hit);
        if (fi < 0 || !targetMesh) return;
        const geo = targetMesh.geometry;
        const groups = geo.groups;
        const index = geo.index;
        let matIdx = 0;
        const triStart = fi * 3;
        for (const g of groups) {
          if (triStart >= g.start && triStart < g.start + g.count) {
            matIdx = g.materialIndex ?? 0;
            break;
          }
        }
        // Select all faces belonging to this group
        const next = new Set(selectedFacesRef.current);
        const groupTriStart = groups.find((g) => (g.materialIndex ?? 0) === matIdx)?.start ?? 0;
        const groupTriEnd = groupTriStart + (groups.find((g) => (g.materialIndex ?? 0) === matIdx)?.count ?? 0);
        for (let tri = groupTriStart / 3; tri < groupTriEnd / 3; tri++) {
          if (next.has(tri)) next.delete(tri); else next.add(tri);
        }
        onSelectedFacesChange(next);
        updateHighlight(next);
        return;
      }

      // Mask painting mode
      if (maskEnabledRef.current && mode === "paint") {
        if (!uv || !maskCanvasRef.current) return;
        isDrawing.current = true;
        prevUVRef.current = uv;
        const mc = maskCanvasRef.current;
        const ctx = mc.getContext("2d")!;
        const px = uv.x * mc.width;
        const py = (1 - uv.y) * mc.height;
        const r = brushRef.current.size * 0.3;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = brushRef.current.tool === "eraser" ? "#ffffff" : "#000000";
        ctx.fill();
        return;
      }

      // Paint mode
      if (!uv || !textureCanvasRef.current) return;
      if (!isUVInSelectedFace(uv, hit)) return;
      if (isMasked(uv)) return;

      isDrawing.current = true;
      prevUVRef.current = uv;

      const ctx = textureCanvasRef.current.getContext("2d")!;
      undoStack.current.push(ctx.getImageData(0, 0, textureCanvasRef.current.width, textureCanvasRef.current.height));
      if (undoStack.current.length > 50) undoStack.current.shift();
      redoStack.current = [];

      // Save original if face mask active
      if (faceMaskRef.current && textureCanvasRef.current) {
        const c = document.createElement("canvas");
        c.width = textureCanvasRef.current.width;
        c.height = textureCanvasRef.current.height;
        c.getContext("2d")!.drawImage(textureCanvasRef.current, 0, 0);
        prePaintCanvasRef.current = c;
      } else {
        prePaintCanvasRef.current = null;
      }

      paintAtUV(uv, textureCanvasRef.current, brushRef.current, null);

      liveTextureRef.current!.needsUpdate = true;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!host || !targetMesh) return;
      if (brushRef.current.tool === "select") { previewMesh.visible = false; return; }
      const hit = getHit(e);
      if (hit) {
        previewMesh.position.copy(hit.point);
        previewMesh.scale.setScalar(brushRef.current.size * 0.003);
        previewMesh.visible = true;
      } else {
        previewMesh.visible = false;
      }

      if (!isDrawing.current || !hit) return;
      const uv = hit.uv;
      if (!uv || !textureCanvasRef.current) return;

      // Mask painting while dragging
      if (maskEnabledRef.current && selectModeRef.current === "paint") {
        const mc = maskCanvasRef.current;
        if (mc) {
          const ctx = mc.getContext("2d")!;
          const px = uv.x * mc.width;
          const py = (1 - uv.y) * mc.height;
          const r = brushRef.current.size * 0.3;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = brushRef.current.tool === "eraser" ? "#ffffff" : "#000000";
          ctx.fill();
        }
        return;
      }

       if (!isUVInSelectedFace(uv, hit)) return;
       if (isMasked(uv)) return;

       paintAtUV(uv, textureCanvasRef.current, brushRef.current, prevUVRef.current);
       prevUVRef.current = uv;
       clipToFaceMask();
       liveTextureRef.current!.needsUpdate = true;
     };

     const onPointerUp = () => {
       if (!isDrawing.current) return;
       isDrawing.current = false;
        prevUVRef.current = null;
        clipToFaceMask();
        prePaintCanvasRef.current = null;
        liveTextureRef.current!.needsUpdate = true;
        if (maskEnabledRef.current && maskCanvasRef.current) {
          onMaskChange(canvasToDataURL(maskCanvasRef.current));
        } else if (textureCanvasRef.current) {
          onCommitRef.current(canvasToDataURL(textureCanvasRef.current));
        }
      };

    host.addEventListener("pointerdown", onPointerDown);
    host.addEventListener("pointermove", onPointerMove);
    host.addEventListener("pointerup", onPointerUp);
    host.addEventListener("pointerleave", onPointerUp);

    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointerleave", onPointerUp);
      resizeObs.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      if (highlightRef.current) {
        highlightRef.current.geometry.dispose();
        (highlightRef.current.material as THREE.Material).dispose();
      }
      onMeshUVs?.(null);
      if (meshWireframeRef.current) {
        meshWireframeRef.current.geometry.dispose();
        (meshWireframeRef.current.material as THREE.Material).dispose();
      }
    };
  }, [modelId, modelKind, color, meshName, slotKey, onMeshUVs]);

   // Sync texture when parent provides a new textureDataURL (e.g. after undo in 2D)
   const prevURLRef = useRef(textureDataURL);
   useEffect(() => {
     if (textureDataURL !== prevURLRef.current) {
       prevURLRef.current = textureDataURL;
       textureDataURLRef.current = textureDataURL;
       const url = textureDataURL;
       const tex = textureCanvasRef.current;
       const live = liveTextureRef.current;
       const mesh = meshRef.current;
       if (!tex || !live) return;
       if (url) {
         dataURLToCanvas(url).then((newCanvas) => {
           const ctx = tex.getContext("2d")!;
           ctx.clearRect(0, 0, tex.width, tex.height);
           tex.width = newCanvas.width;
           tex.height = newCanvas.height;
           ctx.drawImage(newCanvas, 0, 0);
            live.image = tex;
            live.needsUpdate = true;
                if (mesh) {
                  const mat = mesh.material as THREE.MeshStandardMaterial;
         mat.color.set(0x888888);
                   mat.transparent = false;
                   mat.depthWrite = true;
                   mat.needsUpdate = true;
                }
         }).catch(() => {});
       } else {
         // Texture cleared - clear canvas texture so base material shows
         if (mesh) {
           const mat = mesh.material as THREE.MeshStandardMaterial;
           const sk = slotKeyRef.current;
           if (sk === "map") mat.map = null;
           else if (sk === "normalMap") mat.normalMap = null;
           else if (sk === "roughnessMap") mat.roughnessMap = null;
           else if (sk === "metalnessMap") mat.metalnessMap = null;
           else if (sk === "emissiveMap") mat.emissiveMap = null;
           mat.needsUpdate = true;
         }
       }
     }
   }, [textureDataURL]);

  // Sync highlight when selectedFaces changes from parent
  const prevFacesRef = useRef(selectedFaces);
  useEffect(() => {
    if (selectedFaces !== prevFacesRef.current) {
      prevFacesRef.current = selectedFaces;
      selectedFacesRef.current = selectedFaces;
      rebuildFaceMaskRef.current?.();
    }
  }, [selectedFaces]);

  // Sync wireframe overlay and highlight when selectMode changes
  const prevModeRef = useRef(selectMode);
  useEffect(() => {
    if (selectMode !== prevModeRef.current) {
      prevModeRef.current = selectMode;
      updateWireframeRef.current?.(selectMode);
      updateHighlightRef.current?.(selectedFacesRef.current);
    }
  }, [selectMode]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-md border border-border/50 bg-viewport">
      <div ref={hostRef} className="relative min-h-0 flex-1 cursor-crosshair" />
    </div>
  );
});

function createTextureFromDataURL(dataURL: string): THREE.Texture {
  const tex = new THREE.Texture();
  tex.colorSpace = THREE.SRGBColorSpace;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = dataURL;
  img.onload = () => { tex.image = img; tex.needsUpdate = true; };
  return tex;
}
