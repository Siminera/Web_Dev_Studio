import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { X, RotateCcw, Eye, PaintBucket, Plus, Lock, Image, Copy, ChevronDown, ChevronRight, Trash2, MousePointerClick, Box } from "lucide-react";
import { buildBasicCharacter, buildModelCharacter, loadCharacterModel } from "@/engine/characters";
import { parseModel } from "@/engine/importer";
import { getModel } from "@/engine/modelStore";
import type { CharacterDef, MaterialOverride } from "@/engine/types";
import type { TextureSlotKey } from "./texturePaintUtils";
import { TEXTURE_SLOTS, makeCheckerboard } from "./texturePaintUtils";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/state/editorStore";
import type { TextureManagerInitial } from "./TextureManager";

/* ======================================================================
   3D Material Sphere — Blender/Maya-style material ball icon
   ====================================================================== */

function MatSphere({ color, size = 14, className }: { color: string; size?: number; className?: string }) {
  const id = `ms-${color.replace("#", "")}-${size}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} style={{ flexShrink: 0 }}>
      <defs>
        <radialGradient id={id} cx="35%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="40%" stopColor={color} stopOpacity="1" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.5" />
        </radialGradient>
        <radialGradient id={`${id}-spec`} cx="30%" cy="25%" r="30%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="12" cy="12" r="10" fill={`url(#${id})`} stroke="#000" strokeOpacity="0.15" strokeWidth="0.5" />
      <circle cx="12" cy="12" r="10" fill={`url(#${id}-spec})`} />
    </svg>
  );
}

/* ======================================================================
   Helpers
   ====================================================================== */

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function textureToDataURL(texture: THREE.Texture | null | undefined): string | null {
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

const textureCache = new Map<string, THREE.Texture>();
function loadTextureFromDataURL(dataURL: string, srgb = true): THREE.Texture {
  const cached = textureCache.get(dataURL);
  if (cached) return cached;
  const tex = new THREE.Texture();
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  const img = document.createElement("img");
  img.crossOrigin = "anonymous";
  img.src = dataURL;
  img.onload = () => { tex.image = img; tex.needsUpdate = true; };
  textureCache.set(dataURL, tex);
  return tex;
}

interface MeshInfo {
  name: string;
  color: string;
  roughness: number;
  metalness: number;
  map?: string;
  normalMap?: string;
  roughnessMap?: string;
  metalnessMap?: string;
  emissiveMap?: string;
}

let materialCounter = 0;
function nextMatName() { return `Material.${String(++materialCounter).padStart(3, "0")}`; }

/* ======================================================================
   3D Preview — click to select mesh, click again to select face group
   ====================================================================== */

function MaterialPreview({
  modelId, modelKind, color, materials, revision, activeMesh, onSelectMesh, activeFaceGroup, onSelectFaceGroup,
}: {
  modelId: string; modelKind: "character" | "prop"; color: string;
  materials: Record<string, MaterialOverride[]> | undefined; revision: number;
  activeMesh: string | null; onSelectMesh: (name: string | null) => void;
  activeFaceGroup: number | null; onSelectFaceGroup: (matIndex: number | null) => void;
  }) {
  const holder = useRef<HTMLDivElement>(null);

  // Refs to avoid re-mounting the scene on selection/material changes
  const activeMeshRef = useRef(activeMesh);
  const activeFaceGroupRef = useRef(activeFaceGroup);
  const materialsRef = useRef(materials);
  activeMeshRef.current = activeMesh;
  activeFaceGroupRef.current = activeFaceGroup;
  materialsRef.current = materials;
  const updateHighlightRef = useRef<(m: string | null, fg: number | null) => void>(() => {});
  const applyOverridesRef = useRef<() => void>(() => {});
  const rootObjRef = useRef<THREE.Object3D | null>(null);

  useEffect(() => {
    const host = holder.current;
    if (!host) return;
    let disposed = false;
    let frame = 0;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1e28);
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2f3a, 0.8));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(3, 6, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x8899bb, 0.6);
    fill.position.set(-3, 4, 0);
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
    controls.mouseButtons = { LEFT: null as any, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

    let controlsDragging = false;
    controls.addEventListener("start", () => { controlsDragging = true; });
    controls.addEventListener("end", () => { controlsDragging = false; });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const resize = () => {
      const w = host.offsetWidth || 1; const h = host.offsetHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const obs = new ResizeObserver(resize);
    obs.observe(host);

      const applyOverrides = (mat: THREE.Material, o?: MaterialOverride) => {
        if (!o) return;
        const m = mat as THREE.MeshStandardMaterial;
        if (!m.isMeshStandardMaterial) return;
        if (o.color) m.color.set(o.color);
        if (o.roughness != null) m.roughness = o.roughness;
        if (o.metalness != null) m.metalness = o.metalness;
        const texKeys: (keyof MaterialOverride)[] = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap"];
        for (const key of texKeys) {
          if (!(key in o)) continue; // skip keys not declared — keep original texture
          const val = o[key] as string | undefined;
          (m as any)[key] = val ? loadTextureFromDataURL(val, key === "map" || key === "emissiveMap") : null;
        }
        m.needsUpdate = true;
      };

    // Refs for meshes
    const originalEmissives = new Map<THREE.Mesh, THREE.Color>();
    let rootObj: THREE.Object3D | null = null;

    const updateHighlight = (meshName: string | null, _faceGroup: number | null) => {
      const root = rootObjRef.current;
      if (!root) return;
      root.traverse((child) => {
        const m = child as THREE.Mesh;
        if (!m.isMesh || !m.material) return;
        const mat = Array.isArray(m.material) ? m.material[0] as THREE.MeshStandardMaterial : m.material as THREE.MeshStandardMaterial;
        if (!mat?.isMeshStandardMaterial) return;
        const orig = originalEmissives.get(m);
        if (orig) { mat.emissive.copy(orig); mat.emissiveIntensity = 1; }
        originalEmissives.delete(m);
      });
      if (!meshName) return;
      root.traverse((child) => {
        const m = child as THREE.Mesh;
        if (!m.isMesh || m.name !== meshName) return;
        const mat = Array.isArray(m.material) ? m.material[0] as THREE.MeshStandardMaterial : m.material as THREE.MeshStandardMaterial;
        if (!mat?.isMeshStandardMaterial) return;
        if (!originalEmissives.has(m)) originalEmissives.set(m, mat.emissive.clone());
        mat.emissive.set(0xffff00);
        mat.emissiveIntensity = 0.5;
      });
    };
    updateHighlightRef.current = updateHighlight;

    const applyAllOverrides = () => {
      const root = rootObjRef.current;
      if (!root) return;
      const mats = materialsRef.current;
      root.traverse((child) => {
        const m = child as THREE.Mesh;
        if (!m.isMesh || !m.name) return;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (!mat.isMeshStandardMaterial) return;
        const slots = mats?.[m.name];
        if (slots && slots.length > 0) applyOverrides(mat, slots[0]);
      });
    };
    applyOverridesRef.current = applyAllOverrides;

    const onClick = (e: MouseEvent) => {
      if (controlsDragging) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const root = rootObjRef.current;
      const hits = root ? raycaster.intersectObject(root, true) : [];
      const meshHit = hits.find((h) => (h.object as THREE.Mesh).isMesh && (h.object as THREE.Mesh).name);
      if (!meshHit) { onSelectMesh(null); onSelectFaceGroup(null); return; }
      const mesh = meshHit.object as THREE.Mesh;
      const curActive = activeMeshRef.current;
      if (mesh.name !== curActive) {
        onSelectMesh(mesh.name);
        onSelectFaceGroup(null);
      } else if (meshHit.face) {
        const geo = mesh.geometry;
        const triIdx = (meshHit as any).faceIndex ?? -1;
        const groups = geo.groups;
        let matIdx = 0;
        for (const g of groups) {
          if (triIdx * 3 >= g.start && triIdx * 3 < g.start + g.count) { matIdx = g.materialIndex ?? 0; break; }
        }
        const curFg = activeFaceGroupRef.current;
        onSelectFaceGroup(curActive && curFg === matIdx ? null : matIdx);
      }
    };

    let pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos.x = e.clientX;
      pointerDownPos.y = e.clientY;
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("click", onClick);

    const mount = async () => {
      let root: THREE.Object3D;
      if (modelKind === "character") {
        let rig = buildBasicCharacter(color);
        const source = await loadCharacterModel(modelId);
        if (source) {
          const def: CharacterDef = {
            key: "", name: "", kind: "model", color, scale: 1, speed: 4, sprint: 8, jump: 8, gravity: 20,
            modelId, clips: [], animations: {}, customAnims: [], hotkeys: {}, materials: materialsRef.current ?? {},
          };
          rig = buildModelCharacter(source, def);
        }
        root = rig.root;
      } else {
        const stored = await getModel(modelId);
        if (!stored || disposed) return;
        root = await parseModel(stored.buffer, stored.ext);
      }
      rootObj = root;
      rootObjRef.current = root;
      if (!disposed) scene.add(root);
      applyAllOverrides();
      updateHighlight(activeMeshRef.current, activeFaceGroupRef.current);
    };
    void mount();

    const loop = () => { frame = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
    loop();

    return () => {
      disposed = true; cancelAnimationFrame(frame); obs.disconnect();
      rootObjRef.current = null;
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("click", onClick);
      controls.dispose(); renderer.dispose(); renderer.domElement.remove();
    };
  }, [modelId, modelKind, color]);

  // Re-apply material overrides when they change (without re-mounting)
  useEffect(() => {
    applyOverridesRef.current();
  }, [materials, revision]);

  // Update highlight on selection changes (without re-mounting)
  useEffect(() => {
    updateHighlightRef.current(activeMeshRef.current, activeFaceGroupRef.current);
  }, [activeMesh, activeFaceGroup]);

  return <div ref={holder} className="relative min-h-48 flex-1 overflow-hidden rounded-md border border-border/50 bg-viewport" />;
}

/* ======================================================================
   Main Component
   ====================================================================== */

interface ModelEntry {
  key: string; name: string; kind: "character" | "prop";
  modelId: string; color: string; materials?: Record<string, MaterialOverride[]>;
}

export function MaterialManager({
  open, onOpenChange, onOpenTextures,
}: {
  open: boolean; onOpenChange: (open: boolean) => void;
  onOpenTextures?: (initial: TextureManagerInitial) => void;
}) {
  const scene = useEditorStore((s) => s.scene);
  const updateCharacterDef = useEditorStore((s) => s.updateCharacterDef);
  const updatePropDef = useEditorStore((s) => s.updatePropDef);

  const models = useMemo<ModelEntry[]>(() => {
    const entries: ModelEntry[] = [];
    for (const key of scene.characterOrder) {
      const def = scene.characters[key];
      if (def?.kind === "model" && def.modelId) {
        const e: ModelEntry = { key, name: def.name, kind: "character", modelId: def.modelId, color: def.color };
        if (def.materials) e.materials = def.materials;
        entries.push(e);
      }
    }
    for (const key of scene.propOrder) {
      const def = scene.propDefs[key];
      if (def?.kind === "model" && def.modelId) {
        const e: ModelEntry = { key, name: def.label, kind: "prop", modelId: def.modelId, color: def.color };
        if (def.materials) e.materials = def.materials;
        entries.push(e);
      }
    }
    return entries;
  }, [scene.characterOrder, scene.characters, scene.propOrder, scene.propDefs]);

  const [selected, setSelected] = useState<ModelEntry | null>(null);
  const [meshes, setMeshes] = useState<MeshInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [expandedMeshes, setExpandedMeshes] = useState<Set<string>>(new Set());
  const [expandedMats, setExpandedMats] = useState<Set<string>>(new Set());
  const [activeMesh, setActiveMesh] = useState<string | null>(null);
  const [activeFaceGroup, setActiveFaceGroup] = useState<number | null>(null);
  // Standalone material library — materials you create from scratch, assignable to any mesh
  const [libMats, setLibMats] = useState<MaterialOverride[]>([]);
  const [expandedLib, setExpandedLib] = useState<Set<number>>(new Set());
  const [assigningIdx, setAssigningIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!selected) { setMeshes([]); return; }
    setActiveMesh(null);
    setActiveFaceGroup(null);
    let cancelled = false;
    setLoading(true);
    const load = async () => {
      const discovered: MeshInfo[] = [];
      const seen = new Set<string>();
      const processMesh = (mesh: THREE.Mesh) => {
        if (!mesh.isMesh || !mesh.name || seen.has(mesh.name)) return;
        seen.add(mesh.name);
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const info: MeshInfo = {
          name: mesh.name,
          color: "#" + mat.color.getHexString(),
          roughness: mat.roughness,
          metalness: mat.metalness,
        };
        // Extract original textures (read-only reference)
        for (const { key } of TEXTURE_SLOTS) {
          (info as any)[key] = textureToDataURL((mat as any)[key]) ?? undefined;
        }
        discovered.push(info);
      };
      if (selected.kind === "character") {
        const source = await loadCharacterModel(selected.modelId);
        if (cancelled || !source) { setLoading(false); return; }
        source.object.traverse((child) => processMesh(child as THREE.Mesh));
      } else {
        const stored = await getModel(selected.modelId);
        if (cancelled || !stored) { setLoading(false); return; }
        const obj = await parseModel(stored.buffer, stored.ext);
        obj.traverse((child) => processMesh(child as THREE.Mesh));
      }
      setMeshes(discovered);
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [selected?.key, selected?.modelId]);

  /** Commit material array change for a mesh */
  const commitMaterials = useCallback((meshName: string, slots: MaterialOverride[]) => {
    if (!selected) return;
    const materials = { ...(selected.materials ?? {}), [meshName]: slots };
    if (selected.kind === "character") updateCharacterDef(selected.key, { materials });
    else updatePropDef(selected.key, { materials });
    setSelected({ ...selected, materials });
    setRevision((r) => r + 1);
  }, [selected, updateCharacterDef, updatePropDef]);

  /** Add first material to a mesh (copies from original) */
  const createFirstMaterial = useCallback((mesh: MeshInfo) => {
    if (!selected) return;
    const mat: MaterialOverride = { name: nextMatName(), color: mesh.color, roughness: mesh.roughness, metalness: mesh.metalness };
    for (const { key } of TEXTURE_SLOTS) {
      const orig = mesh[key as keyof MeshInfo] as string | undefined;
      if (orig) (mat as any)[key] = orig;
    }
    commitMaterials(mesh.name, [mat]);
    // Auto-expand
    setExpandedMeshes((prev) => new Set(prev).add(mesh.name));
    setExpandedMats((prev) => new Set(prev).add(`${mesh.name}:0`));
  }, [selected, commitMaterials]);

  /** Create a material from scratch (default gray) on a mesh */
  const createFromScratch = useCallback((meshName: string) => {
    if (!selected) return;
    const mat: MaterialOverride = { name: nextMatName(), color: "#808080", roughness: 0.5, metalness: 0 };
    const existing = selected.materials?.[meshName] ?? [];
    const slots = [...existing, mat];
    commitMaterials(meshName, slots);
    setExpandedMeshes((prev) => new Set(prev).add(meshName));
    setExpandedMats((prev) => new Set(prev).add(`${meshName}:${slots.length - 1}`));
  }, [selected, commitMaterials]);

  /** Add a new blank material slot to a mesh */
  const addMaterialSlot = useCallback((meshName: string) => {
    if (!selected) return;
    const existing = selected.materials?.[meshName] ?? [];
    const mat: MaterialOverride = { name: nextMatName(), color: "#cccccc", roughness: 0.5, metalness: 0 };
    const slots = [...existing, mat];
    commitMaterials(meshName, slots);
    setExpandedMats((prev) => new Set(prev).add(`${meshName}:${slots.length - 1}`));
  }, [selected, commitMaterials]);

  /** Update a specific material slot */
  const updateMaterialSlot = useCallback((meshName: string, matIndex: number, patch: Partial<MaterialOverride>) => {
    if (!selected) return;
    const existing = selected.materials?.[meshName] ?? [];
    const slots = existing.map((m, i) => i === matIndex ? { ...m, ...patch } : m);
    commitMaterials(meshName, slots);
  }, [selected, commitMaterials]);

  /** Remove a specific material slot */
  const removeMaterialSlot = useCallback((meshName: string, matIndex: number) => {
    if (!selected) return;
    const existing = selected.materials?.[meshName] ?? [];
    const slots = existing.filter((_, i) => i !== matIndex);
    commitMaterials(meshName, slots);
  }, [selected, commitMaterials]);

  /** Remove all material slots for a mesh */
  const resetMeshMaterials = useCallback((meshName: string) => {
    if (!selected) return;
    commitMaterials(meshName, []);
  }, [selected, commitMaterials]);

  /** Reset all materials for the selected model */
  const resetAll = useCallback(() => {
    if (!selected) return;
    if (selected.kind === "character") updateCharacterDef(selected.key, { materials: {} });
    else updatePropDef(selected.key, { materials: {} });
    setSelected({ ...selected, materials: {} });
    setRevision((r) => r + 1);
  }, [selected, updateCharacterDef, updatePropDef]);

  /** Add a texture override for a slot — creates a blank canvas */
  const addTexture = useCallback((meshName: string, matIndex: number, slotKey: TextureSlotKey) => {
    if (!selected) return;
    const blank = makeCheckerboard(512);
    const existing = selected.materials?.[meshName] ?? [];
    const slots = existing.map((m, i) => i === matIndex ? { ...m, [slotKey]: blank } : m);
    commitMaterials(meshName, slots);
    onOpenTextures?.({ modelKey: selected.key, modelKind: selected.kind, meshName, slotKey });
  }, [selected, commitMaterials, onOpenTextures]);

  /** Import texture from file */
  const importTexture = useCallback(async (meshName: string, matIndex: number, slotKey: TextureSlotKey, file: File) => {
    if (!selected) return;
    const dataURL = await fileToDataURL(file);
    const existing = selected.materials?.[meshName] ?? [];
    const slots = existing.map((m, i) => i === matIndex ? { ...m, [slotKey]: dataURL } : m);
    commitMaterials(meshName, slots);
  }, [selected, commitMaterials]);

  /** Open TextureManager to edit an existing texture */
  const editTexture = useCallback((meshName: string, slotKey: TextureSlotKey) => {
    if (!selected) return;
    onOpenTextures?.({ modelKey: selected.key, modelKind: selected.kind, meshName, slotKey });
  }, [selected, onOpenTextures]);

  /** Remove a texture override from a material slot */
  const removeTexture = useCallback((meshName: string, matIndex: number, slotKey: string) => {
    if (!selected) return;
    const existing = selected.materials?.[meshName] ?? [];
    const slots = existing.map((m, i) => {
      if (i !== matIndex) return m;
      const copy = { ...m };
      delete (copy as any)[slotKey];
      return copy;
    });
    commitMaterials(meshName, slots);
  }, [selected, commitMaterials]);

  /** Assign the selected face group (material index) to a material slot */
  const assignFaceGroup = useCallback((meshName: string, matIndex: number) => {
    if (!selected || activeFaceGroup == null) return;
    // Store the assignment: face group matIndex → material slot matIndex
    // This is stored in the materials data for reference
    const existing = selected.materials?.[meshName] ?? [];
    if (!existing[matIndex]) return;
    setActiveFaceGroup(null);
    setRevision((r) => r + 1);
  }, [selected, activeFaceGroup]);

  /* ---- Material Library (standalone, no mesh needed) ---- */
  const createLibMat = useCallback(() => {
    const mat: MaterialOverride = { name: nextMatName(), color: "#808080", roughness: 0.5, metalness: 0 };
    setLibMats((prev) => [...prev, mat]);
    setExpandedLib((prev) => new Set(prev).add(libMats.length));
  }, [libMats.length]);

  const updateLibMat = useCallback((idx: number, patch: Partial<MaterialOverride>) => {
    setLibMats((prev) => prev.map((m, i) => i === idx ? { ...m, ...patch } : m));
  }, []);

  const removeLibMat = useCallback((idx: number) => {
    setLibMats((prev) => prev.filter((_, i) => i !== idx));
    setAssigningIdx(null);
  }, []);

  /** Push a library material onto a mesh */
  const assignLibMat = useCallback((meshName: string) => {
    if (!selected || assigningIdx == null) return;
    const lib = libMats[assigningIdx];
    if (!lib) return;
    const existing = selected.materials?.[meshName] ?? [];
    commitMaterials(meshName, [...existing, { ...lib }]);
    setAssigningIdx(null);
    setExpandedMeshes((prev) => new Set(prev).add(meshName));
  }, [selected, assigningIdx, libMats, commitMaterials]);

  const totalOverrideCount = useMemo(() => {
    if (!selected?.materials) return 0;
    let count = 0;
    for (const slots of Object.values(selected.materials)) {
      count += slots.length;
    }
    return count;
  }, [selected?.materials]);

  const toggleMesh = (name: string) => setExpandedMeshes((prev) => {
    const next = new Set(prev);
    next.has(name) ? next.delete(name) : next.add(name);
    return next;
  });

  const handleSelectMesh = useCallback((meshName: string | null) => {
    setActiveMesh(meshName);
    setActiveFaceGroup(null);
    if (meshName) {
      setExpandedMeshes((prev) => new Set(prev).add(meshName));
    }
  }, []);

  const handleSelectFaceGroup = useCallback((matIndex: number | null) => {
    setActiveFaceGroup(matIndex);
  }, []);

  const toggleMat = (key: string) => setExpandedMats((prev) => {
    const next = new Set(prev);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-6 py-3">
        <div className="flex items-center gap-3">
          <span className="text-sm font-bold tracking-wide">Material Manager</span>
          {selected && (
            <span className="text-[10px] text-muted-foreground">
              {selected.name} · {meshes.length} mesh{meshes.length !== 1 ? "es" : ""}
              {totalOverrideCount > 0 && ` · ${totalOverrideCount} material${totalOverrideCount !== 1 ? "s" : ""}`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {selected && totalOverrideCount > 0 && (
            <button type="button" onClick={resetAll}
              className="flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px] text-muted-foreground hover:border-destructive hover:text-destructive">
              <RotateCcw className="h-3 w-3" /> Reset All
            </button>
          )}
          <button type="button" onClick={() => onOpenChange(false)}
            className="flex h-8 w-8 items-center justify-center rounded-md border text-muted-foreground hover:border-destructive hover:text-destructive">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[240px_1fr_320px] overflow-hidden">
        {/* LEFT: Model list */}
        <div className="flex flex-col overflow-y-auto border-r bg-panel/50">
          <div className="p-3">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Scene Models</div>
            {models.length === 0 && <p className="text-[11px] text-muted-foreground leading-relaxed">No imported models.</p>}
            <div className="space-y-1">
              {models.map((m) => {
                const isSelected = selected?.key === m.key && selected?.kind === m.kind;
                const matCount = m.materials ? Object.values(m.materials).reduce((a, b) => a + b.length, 0) : 0;
                return (
                  <div key={`${m.kind}_${m.key}`}>
                    <button type="button" onClick={() => setSelected(m)}
                      className={cn("flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors hover:border-primary",
                        isSelected ? "border-primary bg-primary/10 text-primary" : "border-transparent")}>
                      <Box className="h-3.5 w-3.5 shrink-0" style={{ color: m.color }} />
                      <span className="truncate flex-1 font-medium">{m.name}</span>
                      {matCount > 0 && <span className="text-[9px] text-primary">{matCount}</span>}
                    </button>
                    {isSelected && !loading && meshes.length > 0 && (
                      <div className="ml-3 mt-1 space-y-0.5 border-l border-border/30 pl-2">
                         {meshes.map((mesh) => {
                           const slotCount = m.materials?.[mesh.name]?.length ?? 0;
                           const isExpanded = expandedMeshes.has(mesh.name);
                           const isActive = activeMesh === mesh.name;
                           const handleMeshClick = (e: React.MouseEvent) => {
                             e.preventDefault();
                             if (isActive && activeFaceGroup != null) setActiveFaceGroup(null);
                             else setActiveMesh(mesh.name);
                             toggleMesh(mesh.name);
                           };
                           return (
                             <button key={mesh.name} type="button" onClick={handleMeshClick}
                               className={cn("flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-[10px] transition-colors",
                                 isActive ? "border border-primary/50 bg-primary/5 text-primary" : "text-muted-foreground hover:text-foreground")}>
                               {isExpanded ? <ChevronDown className="h-2.5 w-2.5 shrink-0" /> : <ChevronRight className="h-2.5 w-2.5 shrink-0" />}
                                <Box className="h-2.5 w-2.5 shrink-0" style={{ color: mesh.color }} />
                               <span className="truncate">{mesh.name}</span>
                               {slotCount > 0 && <span className="ml-auto text-[8px] text-primary">{slotCount}</span>}
                             </button>
                           );
                         })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* CENTER: 3D Preview */}
        <div className="flex flex-col p-4">
          {selected ? (
            <>
              <MaterialPreview modelId={selected.modelId} modelKind={selected.kind} color={selected.color}
                materials={selected.materials ?? undefined} revision={revision}
                activeMesh={activeMesh} onSelectMesh={handleSelectMesh}
                activeFaceGroup={activeFaceGroup} onSelectFaceGroup={handleSelectFaceGroup} />
              <div className="mt-1.5 flex items-center gap-1.5 text-[9px] text-muted-foreground/50">
                <MousePointerClick className="h-2.5 w-2.5" />
                {!activeMesh ? "Click a mesh to select" : activeFaceGroup == null ? "Click again to select face group" : "Click a material slot → Assign"}
              </div>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border/50">
              <Eye className="h-8 w-8 text-muted-foreground/30" />
              <p className="text-[11px] text-muted-foreground">Select a model to preview</p>
            </div>
          )}
        </div>

        {/* RIGHT: Material editor — Blender/Maya style */}
        <div className="flex flex-col overflow-y-auto border-l bg-panel/50">
          <div className="p-4">
            {/* Material Library — works without selecting a model */}
            <div className="mb-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Material Library</span>
                <button type="button" onClick={createLibMat}
                  className="flex items-center gap-0.5 rounded-sm border border-border/50 px-1.5 py-0.5 text-[9px] text-muted-foreground hover:border-primary/50 hover:text-primary">
                  <Plus className="h-2.5 w-2.5" /> New Material
                </button>
              </div>
              {libMats.length === 0 ? (
                <div className="rounded-md border border-dashed border-border/50 p-4 text-center">
                  <p className="text-[10px] text-muted-foreground/60">No materials yet. Click "New Material" to start.</p>
                </div>
              ) : (
                <div className="space-y-1">
                  {libMats.map((mat, idx) => {
                    const libKey = `lib_${idx}`;
                    const libExpanded = expandedLib.has(idx);
                    const isAssigning = assigningIdx === idx;
                    return (
                      <div key={idx} className={cn("rounded-md border bg-background/50 overflow-hidden",
                        isAssigning ? "border-primary/50" : "border-border/50")}>
                        <button type="button" onClick={() => setExpandedLib((prev) => {
                          const next = new Set(prev);
                          next.has(idx) ? next.delete(idx) : next.add(idx);
                          return next;
                        })}
                          className="flex w-full items-center gap-2 px-2 py-1.5 hover:bg-muted/30 transition-colors">
                          {libExpanded ? <ChevronDown className="h-2.5 w-2.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />}
                          <MatSphere color={mat.color ?? "#808080"} size={14} />
                          <input type="text" value={mat.name ?? ""}
                            onChange={(e) => updateLibMat(idx, { name: e.target.value })}
                            onClick={(e) => e.stopPropagation()}
                            className="min-w-0 flex-1 bg-transparent text-[10px] font-medium text-foreground outline-none placeholder:text-muted-foreground/40"
                            placeholder="Material name" />
                          {selected && (
                            <button type="button"
                              onClick={(e) => { e.stopPropagation(); setAssigningIdx(isAssigning ? null : idx); }}
                              className={cn("flex items-center gap-0.5 rounded-sm border px-1.5 py-0.5 text-[8px] font-medium",
                                isAssigning ? "border-primary bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-primary/50 hover:text-primary")}>
                              <MousePointerClick className="h-2 w-2" /> Assign
                            </button>
                          )}
                          <button type="button"
                            onClick={(e) => { e.stopPropagation(); removeLibMat(idx); }}
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/40 hover:text-destructive">
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </button>

                        {libExpanded && (
                          <div className="px-3 pb-2 pt-1 space-y-2 border-t border-border/30">
                            <div className="flex items-center gap-2">
                              <input type="color" value={mat.color ?? "#808080"}
                                onChange={(e) => updateLibMat(idx, { color: e.target.value })}
                                className="h-6 w-8 cursor-pointer rounded border border-border/50 bg-transparent" />
                              <span className="text-[10px] text-muted-foreground">Base Color</span>
                            </div>
                            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] text-muted-foreground">Rough</span>
                                <div className="flex items-center gap-1">
                                  <input type="range" min={0} max={1} step={0.01}
                                    value={mat.roughness ?? 0.5}
                                    onChange={(e) => updateLibMat(idx, { roughness: Number(e.target.value) })}
                                    className="w-16 h-1 accent-primary" />
                                  <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">
                                    {(mat.roughness ?? 0.5).toFixed(2)}</span>
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] text-muted-foreground">Metal</span>
                                <div className="flex items-center gap-1">
                                  <input type="range" min={0} max={1} step={0.01}
                                    value={mat.metalness ?? 0}
                                    onChange={(e) => updateLibMat(idx, { metalness: Number(e.target.value) })}
                                    className="w-16 h-1 accent-primary" />
                                  <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">
                                    {(mat.metalness ?? 0).toFixed(2)}</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Assign mode: click a mesh in the list */}
                        {isAssigning && selected && meshes.length > 0 && (
                          <div className="border-t border-primary/30 bg-primary/5 px-2 py-1.5">
                            <p className="text-[9px] text-primary/70 mb-1">Click a mesh to assign:</p>
                            <div className="flex flex-wrap gap-1">
                              {meshes.map((m) => (
                                <button key={m.name} type="button" onClick={() => assignLibMat(m.name)}
                                  className="flex items-center gap-1 rounded-sm border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[9px] text-primary hover:bg-primary/20">
                                  <Box className="h-2 w-2 shrink-0" style={{ color: m.color }} />
                                  <span className="truncate max-w-[80px]">{m.name}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Per-mesh materials */}
            <div className="border-t border-border/30 pt-3">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {selected ? "Mesh Materials" : "Select a model to assign"}
              </div>
            {!selected && (
              <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border/50 p-6">
                <p className="text-[11px] text-muted-foreground text-center">Select a model from the list.</p>
              </div>
            )}
            {selected && loading && (
              <div className="flex items-center gap-2 rounded-md border border-dashed border-border/50 p-6">
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                <span className="text-[11px] text-muted-foreground">Loading…</span>
              </div>
            )}
            {selected && !loading && meshes.length === 0 && (
              <div className="rounded-md border border-dashed border-border/50 p-6">
                <p className="text-[11px] text-muted-foreground text-center">No named meshes found.</p>
              </div>
            )}
            {selected && !loading && meshes.length > 0 && (
              <div className="space-y-3">
                {activeMesh && (
                  <div className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-1.5">
                    <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                    <span className="text-[10px] font-medium text-primary truncate flex-1">Selected: {activeMesh}</span>
                    {activeFaceGroup != null && <span className="text-[9px] text-primary/70">· Face group #{activeFaceGroup}</span>}
                    <button type="button" onClick={() => { setActiveMesh(null); setActiveFaceGroup(null); }}
                      className="text-[10px] text-muted-foreground hover:text-foreground">clear</button>
                  </div>
                )}
                {meshes.filter((m) => !activeMesh || m.name === activeMesh).map((mesh) => {
                  const meshSlots = selected.materials?.[mesh.name] ?? [];
                  const hasMaterials = meshSlots.length > 0;
                  const meshExpanded = expandedMeshes.has(mesh.name);

                  return (
                    <div key={mesh.name} className="rounded-md border border-border/50 bg-background/50 overflow-hidden">
                      {/* Mesh header */}
                      <div className="flex items-center gap-2 px-3 py-2 border-b border-border/30 bg-muted/20">
                        <button type="button" onClick={() => toggleMesh(mesh.name)}
                          className="flex items-center gap-1 text-foreground hover:text-primary">
                          {meshExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                           <Box className="h-3 w-3 shrink-0" style={{ color: mesh.color }} />
                        </button>
                        <span className="text-[11px] font-medium text-foreground truncate flex-1">{mesh.name}</span>
                        {hasMaterials ? (
                          <div className="flex items-center gap-1">
                            <span className="text-[9px] text-muted-foreground">{meshSlots.length} slot{meshSlots.length !== 1 ? "s" : ""}</span>
                            <button type="button" onClick={() => addMaterialSlot(mesh.name)}
                              className="flex h-5 w-5 items-center justify-center rounded border border-border/50 text-[10px] text-muted-foreground hover:border-primary/50 hover:text-primary"
                              title="Add material slot">
                              <Plus className="h-3 w-3" />
                            </button>
                            <button type="button" onClick={() => resetMeshMaterials(mesh.name)}
                              className="flex h-5 w-5 items-center justify-center rounded border border-border/50 text-[10px] text-muted-foreground hover:border-destructive hover:text-destructive"
                              title="Remove all material slots">
                              <Trash2 className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => createFromScratch(mesh.name)}
                              className="flex items-center gap-0.5 rounded-sm border border-border/50 px-1.5 py-0.5 text-[9px] text-muted-foreground hover:border-primary/50 hover:text-primary"
                              title="Create blank material from scratch">
                              <Plus className="h-2.5 w-2.5" /> New
                            </button>
                            <button type="button" onClick={() => createFirstMaterial(mesh)}
                              className="flex items-center gap-0.5 rounded-sm border border-border/50 px-1.5 py-0.5 text-[9px] text-muted-foreground hover:border-primary/50 hover:text-primary"
                              title="Copy original material as override">
                              <Copy className="h-2.5 w-2.5" /> From Mesh
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Material slots — collapsible groups */}
                      {meshExpanded && hasMaterials && (
                        <div className="divide-y divide-border/30">
                          {meshSlots.map((mat, matIdx) => {
                            const matKey = `${mesh.name}:${matIdx}`;
                            const matExpanded = expandedMats.has(matKey);
                            const hasAnyTex = TEXTURE_SLOTS.some(({ key }) => !!(mat as any)[key]);

                            return (
                              <div key={matIdx}>
                                {/* Material group header */}
                                <button type="button" onClick={() => toggleMat(matKey)}
                                  className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-muted/30 transition-colors">
                                  {matExpanded ? <ChevronDown className="h-2.5 w-2.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />}
                                  <MatSphere color={mat.color ?? "#cccccc"} size={14} />
                                  <input type="text" value={mat.name ?? ""}
                                    onChange={(e) => updateMaterialSlot(mesh.name, matIdx, { name: e.target.value })}
                                    onClick={(e) => e.stopPropagation()}
                                    className="min-w-0 flex-1 bg-transparent text-[10px] font-medium text-foreground outline-none placeholder:text-muted-foreground/40"
                                    placeholder="Material name" />
                                  {hasAnyTex && <span className="text-[8px] text-primary">T</span>}
                                  {activeFaceGroup != null && (
                                    <button type="button"
                                      onClick={(e) => { e.stopPropagation(); assignFaceGroup(mesh.name, matIdx); }}
                                      className="flex items-center gap-0.5 rounded-sm border border-primary/50 bg-primary/10 px-1.5 py-0.5 text-[8px] font-medium text-primary hover:bg-primary/20">
                                      <MousePointerClick className="h-2 w-2" /> Assign
                                    </button>
                                  )}
                                  <button type="button"
                                    onClick={(e) => { e.stopPropagation(); removeMaterialSlot(mesh.name, matIdx); }}
                                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/40 hover:text-destructive">
                                    <Trash2 className="h-2.5 w-2.5" />
                                  </button>
                                </button>

                                {/* Material properties — expandable */}
                                {matExpanded && (
                                  <div className="px-3 pb-2 pt-1 space-y-2">
                                    {/* Color */}
                                    <div className="flex items-center gap-2">
                                      <input type="color" value={mat.color ?? "#cccccc"}
                                        onChange={(e) => updateMaterialSlot(mesh.name, matIdx, { color: e.target.value })}
                                        className="h-6 w-8 cursor-pointer rounded border border-border/50 bg-transparent" />
                                      <span className="text-[10px] text-muted-foreground">Base Color</span>
                                    </div>

                                    {/* Roughness / Metalness */}
                                    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-[10px] text-muted-foreground">Rough</span>
                                        <div className="flex items-center gap-1">
                                          <input type="range" min={0} max={1} step={0.01}
                                            value={mat.roughness ?? 0.5}
                                            onChange={(e) => updateMaterialSlot(mesh.name, matIdx, { roughness: Number(e.target.value) })}
                                            className="w-16 h-1 accent-primary" />
                                          <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">
                                            {(mat.roughness ?? 0.5).toFixed(2)}</span>
                                        </div>
                                      </div>
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-[10px] text-muted-foreground">Metal</span>
                                        <div className="flex items-center gap-1">
                                          <input type="range" min={0} max={1} step={0.01}
                                            value={mat.metalness ?? 0}
                                            onChange={(e) => updateMaterialSlot(mesh.name, matIdx, { metalness: Number(e.target.value) })}
                                            className="w-16 h-1 accent-primary" />
                                          <span className="w-6 text-right text-[9px] font-mono text-muted-foreground">
                                            {(mat.metalness ?? 0).toFixed(2)}</span>
                                        </div>
                                      </div>
                                    </div>

                                    {/* Texture slots */}
                                    <div className="space-y-1">
                                      {TEXTURE_SLOTS.map(({ key: texKey, label, icon }) => {
                                        const hasTex = !!(mat as any)[texKey];
                                        const hasOriginal = !!mesh[texKey as keyof MeshInfo];

                                        return (
                                          <div key={texKey} className="flex items-center gap-2">
                                            <span className={cn(
                                              "flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[8px] font-bold",
                                              hasTex ? "border-primary/50 bg-primary/10 text-primary"
                                                : hasOriginal ? "border-muted-foreground/20 bg-muted/30 text-muted-foreground/50"
                                                  : "border-border/50 text-muted-foreground/30",
                                            )}>
                                              {hasTex ? icon : hasOriginal ? <Lock className="h-2.5 w-2.5" /> : icon}
                                            </span>

                                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                              {hasTex ? (
                                                <>
                                                  <img src={(mat as any)[texKey]} alt={label}
                                                    className="h-5 w-5 shrink-0 rounded-sm border border-primary/30 object-cover" />
                                                  <span className="text-[10px] truncate flex-1">
                                                    <span className="text-muted-foreground">{label}</span>
                                                    <span className="ml-1 text-primary/60">(override)</span>
                                                  </span>
                                                </>
                                              ) : hasOriginal ? (
                                                <>
                                                  <img src={mesh[texKey as keyof MeshInfo] as string} alt={label}
                                                    className="h-5 w-5 shrink-0 rounded-sm border border-border/50 object-cover opacity-60" />
                                                  <span className="text-[10px] truncate flex-1">
                                                    <span className="text-muted-foreground">{label}</span>
                                                    <span className="ml-1 text-muted-foreground/40">(original)</span>
                                                  </span>
                                                </>
                                              ) : (
                                                <span className="text-[10px] text-muted-foreground/40 flex-1">{label}</span>
                                              )}
                                            </div>

                                            <div className="flex shrink-0 items-center gap-1">
                                              {hasTex ? (
                                                <>
                                                  <button type="button" onClick={() => editTexture(mesh.name, texKey)}
                                                    className="flex items-center gap-0.5 rounded-sm border border-primary/30 px-1.5 py-0.5 text-[9px] font-medium text-primary hover:bg-primary/10">
                                                    <PaintBucket className="h-2.5 w-2.5" /> Edit
                                                  </button>
                                                  <label className="flex h-5 w-5 cursor-pointer items-center justify-center rounded border border-border/50 text-[9px] text-muted-foreground/40 hover:border-primary/50 hover:text-muted-foreground"
                                                    title={`Replace ${label} from file`}>
                                                    <input type="file" accept="image/*" hidden
                                                      onChange={async (e) => {
                                                        const file = e.target.files?.[0]; e.target.value = "";
                                                        if (file) await importTexture(mesh.name, matIdx, texKey, file);
                                                      }} />
                                                    +
                                                  </label>
                                                  <button type="button"
                                                    onClick={() => removeTexture(mesh.name, matIdx, texKey)}
                                                    className="flex h-5 w-5 items-center justify-center rounded border border-border/50 text-[10px] text-muted-foreground/40 hover:border-destructive hover:text-destructive"
                                                    title="Remove override">
                                                    ×
                                                  </button>
                                                </>
                                              ) : hasOriginal ? (
                                                <button type="button" onClick={() => addTexture(mesh.name, matIdx, texKey)}
                                                  className="flex items-center gap-0.5 rounded-sm border border-border/50 px-1.5 py-0.5 text-[9px] text-muted-foreground hover:border-primary/50 hover:text-primary">
                                                  <Plus className="h-2.5 w-2.5" /> Add
                                                </button>
                                              ) : (
                                                <button type="button" onClick={() => addTexture(mesh.name, matIdx, texKey)}
                                                  className="flex items-center gap-0.5 rounded-sm border border-border/50 px-1.5 py-0.5 text-[9px] text-muted-foreground hover:border-primary/50 hover:text-primary">
                                                  <Plus className="h-2.5 w-2.5" /> Add
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
