import { useEffect, useRef } from "react";
import { Engine, type PointerHit } from "@/engine/Engine";
import { useEditorStore } from "@/state/editorStore";

interface ViewportProps {
  onEngineReady: (engine: Engine | null) => void;
}

export function Viewport({ onEngineReady }: ViewportProps) {
  const holder = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);

  useEffect(() => {
    if (!holder.current) return;
    const engine = new Engine(holder.current);
    engineRef.current = engine;
    onEngineReady(engine);

    engine.setCallbacks({
      onPointer: (hit, phase) => handlePointer(engine, hit, phase),
      onTransformEnd: (propId, position, rotation, scale) => {
        useEditorStore.getState().updateProp(propId, { position, rotation, scale });
      },
    });

    const canvas = engine.getCanvas();

    const onKeyDown = (event: KeyboardEvent) => {
      const store = useEditorStore.getState();
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      if (store.mode === "play") {
        engine.play.onKey(event.code, true);
        // ESC exits play mode
        if (event.code === "Escape") {
          event.preventDefault();
          store.setMode("terrain");
          return;
        }
        return;
      }

      // P toggles play mode
      if (event.code === "KeyP" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        store.setMode("play");
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.code === "KeyZ") {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
      }
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyY") {
        event.preventDefault();
        store.redo();
      }
      if (event.code === "KeyQ") store.setObjectTool("select");
      if (event.code === "KeyW" && store.mode === "objects") store.setObjectTool("translate");
      if (event.code === "KeyE" && store.mode === "objects") store.setObjectTool("rotate");
      if (event.code === "KeyR" && store.mode === "objects") store.setObjectTool("scale");
      // Terrain tool shortcuts
      if (store.mode === "terrain") {
        if (event.code === "KeyB") store.setTerrainTool("paint");
        if (event.code === "KeyG") store.setTerrainTool("fill");
        if (event.code === "KeyX") store.setTerrainTool("erase");
      }
      if ((event.code === "Delete" || event.code === "Backspace") && store.selectedPropId) {
        store.deleteProp(store.selectedPropId);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const store = useEditorStore.getState();
      if (store.mode === "play") engine.play.onKey(event.code, false);
    };

    // Mouse-look + scroll zoom in play mode
    const onPointerDown = (event: PointerEvent) => {
      if (useEditorStore.getState().mode !== "play") return;
      if (event.button !== 0) return;
      engine.play.onPointerDown(event.clientX, event.clientY);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (useEditorStore.getState().mode !== "play") return;
      engine.play.onPointerMove(event.clientX, event.clientY);
    };

    const onPointerUp = () => {
      if (useEditorStore.getState().mode === "play") engine.play.onPointerUp();
    };

    const onWheel = (event: WheelEvent) => {
      if (useEditorStore.getState().mode !== "play") return;
      event.preventDefault();
      engine.play.onWheel(event.deltaY);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    if (canvas) {
      canvas.addEventListener("pointerdown", onPointerDown);
      canvas.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerup", onPointerUp);
      canvas.addEventListener("pointerleave", onPointerUp);
      canvas.addEventListener("wheel", onWheel, { passive: false });
    }

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      if (canvas) {
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
        canvas.removeEventListener("pointerleave", onPointerUp);
        canvas.removeEventListener("wheel", onWheel);
      }
      onEngineReady(null);
      engine.dispose();
      engineRef.current = null;
    };
  }, [onEngineReady]);

  return <div ref={holder} className="relative h-full w-full bg-viewport [&>canvas]:block" />;
}

function handlePointer(engine: Engine, hit: PointerHit, phase: "down" | "drag") {
  const store = useEditorStore.getState();

  if (store.mode === "terrain") {
    if (!hit.cell) return;
    const { row, col } = hit.cell;
    if (phase === "down") store.beginStroke();
    switch (store.terrainTool) {
      case "paint":
        store.paintCell(row, col, store.activeTerrain);
        break;
      case "erase":
        store.paintCell(row, col, null);
        break;
      case "fill":
        if (phase === "down") store.fillFrom(row, col, store.activeTerrain);
        break;
      case "rotate":
        if (phase === "down") store.rotateCell(row, col);
        break;
    }
    return;
  }

  if (store.placingCharacter && phase === "down" && hit.cell) {
    const activeKey = useEditorStore.getState().activeCharacter;
    if (activeKey) {
      store.placeCharacter(activeKey, hit.cell.row, hit.cell.col);
    }
    return;
  }

  if (store.mode === "objects" && phase === "down") {
    if (store.objectTool === "place" && store.activePropDef && hit.cell) {
      // Props sit on top of terrain — the ground underneath is untouched.
      const x = hit.cell.col + 0.5;
      const z = hit.cell.row + 0.5;
      const y = engine.terrain.heightAt(x, z);
      store.addProp(store.activePropDef, [x, y, z]);
      return;
    }
    store.selectProp(hit.propId);
  }
}
