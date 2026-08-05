import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Plus, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { basicCharacter } from "@/engine/defaults";
import { extOf, parseModelRaw, SUPPORTED_EXT } from "@/engine/importer";
import { buildBasicCharacter, buildModelCharacter, loadCharacterModel, invalidateCharacterModel } from "@/engine/characters";
import { putModel, putAnimClips, getAnimClips } from "@/engine/modelStore";
import { uid } from "@/engine/storage";
import {
  ANIM_STATES,
  type AnimState,
  type CharacterDef,
  type CustomAnim,
  type HotkeyBinding,
} from "@/engine/types";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/state/editorStore";

/* ======================================================================
   3D Preview
   ====================================================================== */

function CharacterPreview({ def }: { def: CharacterDef | null }) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<string>("idle");
  const stateRef = useRef(state);
  stateRef.current = state;
  const defRef = useRef(def);
  defRef.current = def;
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    const host = holder.current;
    if (!host || !def) return;
    let disposed = false;
    let frame = 0;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2f3a, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(3, 6, 4);
    scene.add(sun);
    scene.add(new THREE.GridHelper(8, 8, 0x3a4658, 0x222a36));

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(2.4, 2, 3);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = true;
    controls.mouseButtons = { LEFT: null as any, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

    const clock = new THREE.Clock();
    let mixer: THREE.AnimationMixer | null = null;
    let actions = new Map<string, THREE.AnimationAction>();
    let limbs: ReturnType<typeof buildBasicCharacter>["limbs"];

    const resize = () => {
      const w = host.offsetWidth || 1;
      const h = host.offsetHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();

    const mount = async () => {
      let rig = buildBasicCharacter(def.color, def.materials);
      if (def.kind === "model" && def.modelId) {
        const source = await loadCharacterModel(def.modelId);
        if (source) rig = buildModelCharacter(source, def);
      } else {
        rig.root.scale.setScalar(def.scale || 1);
      }
      if (disposed) return;
      scene.add(rig.root);
      mixer = rig.mixer;
      actions = rig.actions;
      limbs = rig.limbs;

      // Start idle animation in preview
      if (mixer && actions.has("idle")) {
        actions.get("idle")!.play();
      }
    };
    void mount();

    let time = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      time += dt;
      controls.update();
      const current = stateRef.current;
      const playingRef = (window as any).__charPreviewPlaying ?? true;
      if (mixer && defRef.current) {
        mixer.update(dt);
        if (playingRef) {
          const action = actions.get(current);
          if (action && !action.isRunning()) {
            for (const other of actions.values()) if (other !== action) other.stop();
            action.reset().play();
          }
        } else {
          for (const other of actions.values()) other.stop();
        }
      } else if (limbs && playingRef) {
        const swing = current === "idle" ? 0 : Math.sin(time * (current === "run" ? 12 : 7)) * 0.6;
        limbs.arms.forEach((a, i) => (a.rotation.x = i === 0 ? swing : -swing));
        limbs.legs.forEach((l, i) => (l.rotation.x = i === 0 ? -swing : swing));
      } else if (limbs) {
        limbs.arms.forEach((a) => (a.rotation.x = 0));
        limbs.legs.forEach((l) => (l.rotation.x = 0));
      }
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
   }, [def?.key, def?.animations, def?.customAnims, def?.hotkeys, def?.scale]);

  const togglePlay = () => {
    const next = !playing;
    setPlaying(next);
    (window as any).__charPreviewPlaying = next;
  };

  const handleStateClick = (s: string) => {
    if (state === s && playing) {
      setPlaying(false);
      (window as any).__charPreviewPlaying = false;
    } else {
      setState(s);
      setPlaying(true);
      (window as any).__charPreviewPlaying = true;
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      <div
        ref={holder}
        className="relative min-h-48 flex-1 overflow-hidden rounded-sm border bg-viewport"
      />
      <div className="flex gap-1">
        {ANIM_STATES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => handleStateClick(s)}
            className={cn(
              "flex-1 rounded-sm border px-2 py-1 text-[11px] capitalize hover:border-primary",
              state === s && playing && "border-primary bg-primary/15 text-primary",
            )}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="flex gap-1">
        <button
          type="button"
          onClick={togglePlay}
          className={cn(
            "flex-1 rounded-sm border px-2 py-1 text-[11px] hover:border-primary",
            playing ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground",
          )}
        >
          {playing ? "Stop" : "Play"}
        </button>
      </div>
    </div>
  );
}

/* ======================================================================
   Helpers
   ====================================================================== */

function pickClips(clips: string[]): Partial<Record<AnimState, string>> {
  const out: Partial<Record<AnimState, string>> = {};
  const idle = clips.find((c) => /idle/i.test(c)) ?? clips[0];
  const walk = clips.find((c) => /walk/i.test(c));
  const run = clips.find((c) => /run|sprint/i.test(c));
  const jump = clips.find((c) => /jump/i.test(c));
  if (idle) out.idle = idle;
  if (walk) out.walk = walk;
  if (run) out.run = run;
  if (jump) out.jump = jump;
  return out;
}

/* ======================================================================
   Main Component — Full-screen modal
   ====================================================================== */

export function CharacterManager({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const scene = useEditorStore((s) => s.scene);
  const activeCharacter = useEditorStore((s) => s.activeCharacter);
  const setActiveCharacter = useEditorStore((s) => s.setActiveCharacter);
  const addCharacterDef = useEditorStore((s) => s.addCharacterDef);
  const updateCharacterDef = useEditorStore((s) => s.updateCharacterDef);
  const removeCharacterDef = useEditorStore((s) => s.removeCharacterDef);
  const setPlacingCharacter = useEditorStore((s) => s.setPlacingCharacter);
  const removeCharacterInstance = useEditorStore((s) => s.removeCharacterInstance);
  const playAsId = useEditorStore((s) => s.playAsId);
  const setPlayAsId = useEditorStore((s) => s.setPlayAsId);
  const fileInput = useRef<HTMLInputElement>(null);
  const animFileInput = useRef<HTMLInputElement>(null);
  const [hotkeyRecording, setHotkeyRecording] = useState<string | null>(null);

  const def = activeCharacter ? (scene.characters[activeCharacter] ?? null) : null;
  const instances = useMemo(
    () => scene.characterInstances.filter((c) => !activeCharacter || c.defKey === activeCharacter),
    [scene.characterInstances, activeCharacter],
  );

  const onImport = async (file: File) => {
    const ext = extOf(file.name);
    if (!SUPPORTED_EXT.includes(ext as (typeof SUPPORTED_EXT)[number])) {
      toast.error(`Unsupported format .${ext}`, { description: "Use GLB, GLTF, FBX or OBJ." });
      return;
    }
    const buffer = await file.arrayBuffer();
    const modelId = uid();
    await putModel({ id: modelId, ext, name: file.name, buffer });
    const source = await loadCharacterModel(modelId);
    const clips = source?.clips.map((c) => c.name) ?? [];
    const key = `char_${modelId.slice(0, 8)}`;
    addCharacterDef({
      ...basicCharacter(key, file.name.replace(/\.[^.]+$/, ""), "#ffffff"),
      kind: "model",
      modelId,
      modelExt: ext,
      clips,
      animations: pickClips(clips),
      customAnims: [],
      hotkeys: {},
    });
    toast.success(`Imported ${file.name}`, {
      description: clips.length ? `${clips.length} animation clip(s) found` : "No animations found",
    });
  };

  /* ---- Per-state animation file import ---- */
  const onAnimImport = async (file: File, state: AnimState) => {
    if (!def) return;
    const ext = extOf(file.name);
    if (!SUPPORTED_EXT.includes(ext as (typeof SUPPORTED_EXT)[number])) {
      toast.error("Unsupported format", { description: "Use GLB, GLTF or FBX for animations." });
      return;
    }
    const buffer = await file.arrayBuffer();
    const result = await parseModelRaw(buffer, ext);
    if (!result.clips.length) {
      toast.warning("No animations found in file");
      return;
    }
    const firstClip = result.clips[0]!;
    // Use filename as clip name to avoid collisions (most FBX exports share "ArmatureAction")
    const clipName = file.name.replace(/\.[^.]+$/, "");
    // Rename clips to use filename
    for (const clip of result.clips) {
      clip.name = clip === firstClip ? clipName : `${clipName}_${clip.name}`;
    }
    const newClips = [...new Set([...def.clips, ...result.clips.map((c) => c.name)])];
    const animations = { ...def.animations, [state]: clipName };
    // Persist clip data in IndexedDB so loadCharacterModel can merge it
    if (def.modelId) {
      const existing = await getAnimClips(def.modelId);
      const merged = existing.filter((e) => e.name !== clipName);
      merged.push({ name: clipName, clip: firstClip.toJSON() });
      await putAnimClips(def.modelId, merged);
      invalidateCharacterModel(def.modelId);
    }
    updateCharacterDef(def.key, { clips: newClips, animations });
    toast.success(`Animation imported for ${state}`, { description: clipName });
  };

  /* ---- Custom animation import ---- */
  const onCustomAnimImport = async (file: File) => {
    if (!def) return;
    const ext = extOf(file.name);
    if (!SUPPORTED_EXT.includes(ext as (typeof SUPPORTED_EXT)[number])) {
      toast.error("Unsupported format");
      return;
    }
    const buffer = await file.arrayBuffer();
    const result = await parseModelRaw(buffer, ext);
    if (!result.clips.length) {
      toast.warning("No animations found");
      return;
    }
    const name = file.name.replace(/\.[^.]+$/, "");
    const newAnims: CustomAnim[] = [
      ...(def.customAnims ?? []),
      ...result.clips.map((clip) => ({ name: `${name}_${clip.name}`, clip: clip.toJSON() })),
    ];
    updateCharacterDef(def.key, { customAnims: newAnims });
    toast.success(`Imported ${result.clips.length} custom animation(s)`);
  };

  /* ---- Hotkey management ---- */
  const addHotkey = () => {
    if (!def) return;
    const id = `hotkey_${Date.now()}`;
    const hotkeys = {
      ...def.hotkeys,
      [id]: { code: "", display: "Click to set", anim: "idle", loop: false },
    };
    updateCharacterDef(def.key, { hotkeys });
  };

  const updateHotkey = (id: string, patch: Partial<HotkeyBinding>) => {
    if (!def) return;
    const existing = def.hotkeys[id];
    if (!existing) return;
    const hotkeys = { ...def.hotkeys, [id]: { ...existing, ...patch } };
    updateCharacterDef(def.key, { hotkeys });
  };

  const removeHotkey = (id: string) => {
    if (!def) return;
    const hotkeys = { ...def.hotkeys };
    delete hotkeys[id];
    updateCharacterDef(def.key, { hotkeys });
  };

  const startHotkeyRecord = (id: string) => {
    setHotkeyRecording(id);
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      updateHotkey(id, { code: e.code, display: e.key.toUpperCase() });
      setHotkeyRecording(null);
      document.removeEventListener("keydown", handler, true);
    };
    document.addEventListener("keydown", handler, true);
  };

  const removeCustomAnim = (index: number) => {
    if (!def) return;
    const newAnims = [...(def.customAnims ?? [])];
    newAnims.splice(index, 1);
    updateCharacterDef(def.key, { customAnims: newAnims });
  };

  /* All anim names for hotkey selector */
  const allAnimNames = useMemo(() => {
    if (!def) return [];
    const names: string[] = [...ANIM_STATES];
    for (const a of def.customAnims ?? []) names.push(a.name);
    return names;
  }, [def]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-6 py-3">
        <span className="text-sm font-bold tracking-wide">Character Manager</span>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="flex h-8 w-8 items-center justify-center rounded-md border text-muted-foreground hover:border-destructive hover:text-destructive"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body: 3-column layout */}
      <div className="grid min-h-0 flex-1 grid-cols-[280px_1fr_260px] overflow-hidden">
        {/* LEFT: Library + Animations + Properties + Custom Anims + Hotkeys */}
        <div className="flex flex-col overflow-y-auto border-r">
          {/* Library */}
          <Section title="Library">
            <div className="flex gap-1 mb-2">
              <button
                type="button"
                onClick={() =>
                  addCharacterDef(
                    basicCharacter(
                      `char_${uid().slice(0, 6)}`,
                      `Character ${scene.characterOrder.length + 1}`,
                      "#7ec4ff",
                    ),
                  )
                }
                className="flex-1 rounded-sm border px-2 py-1 text-[11px] hover:border-primary"
              >
                <Plus className="mr-1 inline h-3 w-3" /> New
              </button>
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex-1 rounded-sm border px-2 py-1 text-[11px] hover:border-primary"
              >
                <Upload className="mr-1 inline h-3 w-3" /> Import
              </button>
            </div>
            <div className="max-h-48 space-y-0.5 overflow-y-auto">
              {scene.characterOrder.map((key) => {
                const c = scene.characters[key];
                if (!c) return null;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveCharacter(key)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-sm border px-2 py-1.5 text-left text-xs hover:border-primary",
                      key === activeCharacter && "border-primary bg-primary/10",
                    )}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-full border"
                      style={{ background: c.color }}
                    />
                    <span className="truncate">{c.name}</span>
                    <span className="ml-auto text-[10px] text-muted-foreground">{c.kind}</span>
                  </button>
                );
              })}
            </div>
          </Section>

          {/* Per-state Animation Import */}
          {def?.kind === "model" && (
            <Section title="Animation States">
              <div className="space-y-1.5">
                {ANIM_STATES.map((state) => (
                  <div key={state} className="flex items-center gap-2">
                    <span className="w-12 text-[11px] capitalize text-muted-foreground">
                      {state}
                    </span>
                    <select
                      value={def.animations[state] ?? ""}
                      onChange={(e) => {
                        const animations = { ...def.animations };
                        if (e.target.value) animations[state] = e.target.value;
                        else delete animations[state];
                        updateCharacterDef(def.key, { animations });
                      }}
                      className="flex-1 rounded-sm border bg-panel px-1 py-1 text-[11px] text-foreground"
                    >
                      <option value="">— none —</option>
                      {def.clips.map((clip) => (
                        <option key={clip} value={clip}>
                          {clip}
                        </option>
                      ))}
                    </select>
                    <label className="cursor-pointer rounded-sm border px-1.5 py-0.5 text-[10px] hover:border-primary">
                      <input
                        type="file"
                        accept=".glb,.gltf,.fbx"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void onAnimImport(file, state);
                        }}
                      />
                      Import
                    </label>
                    <span className="w-16 truncate text-right text-[10px] text-muted-foreground">
                      {def.animations[state] ?? "none"}
                    </span>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* Properties */}
          {def && (
            <Section title="Properties">
              <div className="space-y-1.5">
                <PropRow label="Name">
                  <input
                    value={def.name}
                    onChange={(e) => updateCharacterDef(def.key, { name: e.target.value })}
                    className="w-full rounded-sm border bg-panel px-2 py-1 text-xs text-foreground"
                  />
                </PropRow>
                <PropRow label="Color">
                  <input
                    type="color"
                    value={def.color}
                    onChange={(e) => updateCharacterDef(def.key, { color: e.target.value })}
                    className="h-6 w-10 rounded-sm border bg-transparent"
                  />
                </PropRow>
                {(
                  [
                    ["scale", "Scale", 0.1, 5, 0.1],
                    ["speed", "Walk Spd", 0.5, 20, 0.5],
                    ["sprint", "Run Spd", 0.5, 30, 0.5],
                    ["jump", "Jump", 0, 25, 0.5],
                    ["gravity", "Gravity", 1, 60, 1],
                  ] as const
                ).map(([field, label, min, max, step]) => (
                  <PropRow key={field} label={label}>
                    <input
                      type="number"
                      min={min}
                      max={max}
                      step={step}
                      value={def[field]}
                      onChange={(e) =>
                        updateCharacterDef(def.key, { [field]: Number(e.target.value) })
                      }
                      className="w-20 rounded-sm border bg-panel px-2 py-1 text-xs text-foreground"
                    />
                  </PropRow>
                ))}
              </div>
            </Section>
          )}

          {/* Custom Animations */}
          {def && (
            <Section title="Custom Animations">
              <label className="mb-2 inline-block cursor-pointer rounded-sm border px-2 py-1 text-[11px] hover:border-primary">
                <input
                  type="file"
                  accept=".glb,.gltf,.fbx"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void onCustomAnimImport(file);
                  }}
                />
                <Upload className="mr-1 inline h-3 w-3" /> Import Anim
              </label>
              <div className="space-y-0.5">
                {(def.customAnims ?? []).length === 0 && (
                  <p className="text-[10px] text-muted-foreground">No custom animations yet.</p>
                )}
                {(def.customAnims ?? []).map((anim, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px]"
                  >
                    <span className="flex-1 truncate">{anim.name}</span>
                    <button
                      type="button"
                      onClick={() => removeCustomAnim(i)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* Hotkeys */}
          {def && (
            <Section title="Hotkeys">
              <div className="space-y-1">
                {Object.entries(def.hotkeys ?? {}).map(([id, binding]) => (
                  <div
                    key={id}
                    className="flex items-center gap-1 rounded-sm border px-1.5 py-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => startHotkeyRecord(id)}
                      className={cn(
                        "min-w-[52px] rounded-sm border px-1.5 py-0.5 text-center font-mono text-[10px]",
                        hotkeyRecording === id
                          ? "border-destructive text-destructive animate-pulse"
                          : "border-border text-primary hover:border-primary",
                      )}
                    >
                      {hotkeyRecording === id ? "Press..." : binding.display || "Set"}
                    </button>
                    <select
                      value={binding.anim}
                      onChange={(e) => updateHotkey(id, { anim: e.target.value })}
                      className="flex-1 rounded-sm border bg-panel px-1 py-0.5 text-[10px]"
                    >
                      {allAnimNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-0.5 text-[10px] text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={binding.loop}
                        onChange={(e) => updateHotkey(id, { loop: e.target.checked })}
                        className="accent-primary"
                      />
                      Loop
                    </label>
                    <button
                      type="button"
                      onClick={() => removeHotkey(id)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={addHotkey}
                className="mt-2 w-full rounded-sm border px-2 py-1 text-[11px] hover:border-primary"
              >
                <Plus className="mr-1 inline h-3 w-3" /> Add Hotkey
              </button>
            </Section>
          )}

          {/* Delete */}
          {def && (
            <div className="p-4">
              <button
                type="button"
                onClick={() => {
                  removeCharacterDef(def.key);
                  onOpenChange(false);
                }}
                className="w-full rounded-sm border border-destructive/50 px-2 py-1.5 text-[11px] text-destructive hover:border-destructive hover:bg-destructive/10"
              >
                <Trash2 className="mr-1 inline h-3 w-3" /> Delete Character
              </button>
            </div>
          )}
        </div>

        {/* CENTER: 3D Preview */}
        <div className="flex flex-col gap-4 p-5">
          <div className="h-full w-full">
            <CharacterPreview def={def} />
          </div>
        </div>

        {/* RIGHT: Placed instances */}
        <div className="flex flex-col overflow-y-auto border-l">
          <Section title={`Placed (${instances.length})`}>
            {def && (
              <button
                type="button"
                onClick={() => {
                  setPlacingCharacter(true);
                  onOpenChange(false);
                  toast.info("Click a cell on the map to place the character");
                }}
                className="mb-2 w-full rounded-sm bg-primary px-2 py-1.5 text-[11px] font-medium text-primary-foreground hover:brightness-110"
              >
                Place on Map
              </button>
            )}
            {instances.length === 0 && (
              <p className="text-[11px] text-muted-foreground">
                Nothing placed yet. Select a character and click Place on Map.
              </p>
            )}
            <div className="space-y-0.5">
              {instances.map((inst) => (
                <div key={inst.id} className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPlayAsId(inst.id)}
                    className={cn(
                      "flex-1 rounded-sm border px-1.5 py-1 text-left hover:border-primary",
                      playAsId === inst.id && "border-primary bg-primary/10 text-primary",
                    )}
                  >
                    ({inst.row},{inst.col}){playAsId === inst.id && " · play as"}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeCharacterInstance(inst.id)}
                    className="rounded-sm border p-1 text-destructive hover:border-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </Section>

          <div className="p-3 text-[11px] leading-relaxed text-muted-foreground">
            Press <b className="text-foreground">Play</b> or <b className="text-foreground">P</b> to
            control. <b className="text-foreground">WASD</b> move,{" "}
            <b className="text-foreground">Shift</b> sprint,{" "}
            <b className="text-foreground">Space</b> jump, drag to look.
          </div>
        </div>
      </div>

      {/* Hidden file inputs */}
      <input
        ref={fileInput}
        type="file"
        accept=".glb,.gltf,.fbx,.obj"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void onImport(file);
        }}
      />
    </div>
  );
}

/* ======================================================================
   Small helper components
   ====================================================================== */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b p-4">
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </div>
      {children}
    </div>
  );
}

function PropRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
      <span className="w-20 shrink-0">{label}</span>
      {children}
    </div>
  );
}
