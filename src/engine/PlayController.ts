import * as THREE from "three";
import { animateLimbs, buildBasicCharacter, playAnimation, type CharacterRig } from "./characters";
import type { CharacterDef, HotkeyBinding } from "./types";
import type { TerrainLayer } from "./TerrainLayer";

/** Third person play mode: WASD + space, gravity, terrain collision, mouse-look, scroll zoom. */
export class PlayController {
  readonly avatar: THREE.Group;
  private rig: CharacterRig;
  private def: CharacterDef | null = null;
  private keys = new Set<string>();
  private velocityY = 0;
  private yaw = 0;
  private time = 0;
  private terrain: TerrainLayer;
  private active = false;

  /** Camera-orbit state: yaw/pitch around the player, distance from the target. */
  private camYaw = Math.PI;
  private camPitch = 0.45;
  private camDist = 7;
  private looking = false;
  private lookStartX = 0;
  private lookStartY = 0;
  private lookStartYaw = 0;
  private lookStartPitch = 0;
  private readonly MIN_PITCH = 0.08;
  private readonly MAX_PITCH = 1.35;
  private readonly MIN_DIST = 2.5;
  private readonly MAX_DIST = 24;

  /** Hotkey override state */
  private hotkeyOverride: HotkeyBinding | null = null;
  private hotkeyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(terrain: TerrainLayer) {
    this.terrain = terrain;
    this.rig = buildBasicCharacter("#f2b544");
    this.avatar = new THREE.Group();
    this.avatar.name = "Player";
    this.avatar.add(this.rig.root);
    this.avatar.visible = false;
  }

  attach(parent: THREE.Object3D) {
    parent.add(this.avatar);
  }

  /** Swap in the character the user chose to play as. */
  setCharacter(rig: CharacterRig, def: CharacterDef) {
    this.avatar.clear();
    this.rig = rig;
    this.def = def;
    this.avatar.add(rig.root);
  }

  get character() {
    return this.def;
  }

  start(spawn: THREE.Vector3) {
    this.active = true;
    this.avatar.visible = true;
    this.avatar.position.copy(spawn);
    this.velocityY = 0;
    this.keys.clear();
    this.looking = false;
  }

  stop() {
    this.active = false;
    this.avatar.visible = false;
    this.keys.clear();
    this.looking = false;
    this.clearHotkeyOverride();
  }

  get isActive() {
    return this.active;
  }

  onKey(code: string, down: boolean) {
    if (down) {
      this.keys.add(code);
      this.handleHotkeyDown(code);
    } else {
      this.keys.delete(code);
      this.handleHotkeyUp(code);
    }
  }

  private handleHotkeyDown(code: string) {
    if (!this.def) return;
    const binding = this.def.hotkeys[code];
    if (!binding) return;
    const clipName = binding.anim;
    if (!clipName || !this.rig.mixer) return;

    this.clearHotkeyOverride();
    this.hotkeyOverride = binding;

    // Find the action: could be a standard clip or a custom anim
    const action = this.rig.actions.get(clipName);
    if (!action) return;

    // Fade out all other actions
    for (const [name, a] of this.rig.actions) {
      if (name !== clipName && a.isRunning()) a.fadeOut(0.15);
    }

    action.reset().fadeIn(0.15);
    if (binding.loop) {
      action.setLoop(THREE.LoopRepeat, Infinity);
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      const dur = action.getClip().duration * 1000;
      this.hotkeyTimer = setTimeout(() => {
        this.clearHotkeyOverride();
        // Restore movement-based animation
        if (this.def) this.applyMovementAnimation();
      }, dur + 100);
    }
    action.play();
  }

  private handleHotkeyUp(code: string) {
    if (!this.hotkeyOverride) return;
    if (this.hotkeyOverride.code === code && !this.hotkeyOverride.loop) {
      this.clearHotkeyOverride();
      this.applyMovementAnimation();
    }
  }

  private clearHotkeyOverride() {
    if (this.hotkeyTimer) {
      clearTimeout(this.hotkeyTimer);
      this.hotkeyTimer = null;
    }
    this.hotkeyOverride = null;
  }

  /** Restore the animation based on current movement state. */
  private applyMovementAnimation() {
    if (!this.def) return;
    const ground = this.terrain.heightAt(this.avatar.position.x, this.avatar.position.z);
    const grounded = Math.abs(this.avatar.position.y - ground) < 0.06;
    const moving = this.keys.has("KeyW") || this.keys.has("KeyS") || this.keys.has("KeyA") || this.keys.has("KeyD");
    const sprinting = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const state = !grounded ? "jump" : moving ? (sprinting ? "run" : "walk") : "idle";
    playAnimation(this.rig, this.def, state);
  }

  /** Called from pointerdown on the canvas while in play mode. */
  onPointerDown(clientX: number, clientY: number) {
    if (!this.active) return;
    this.looking = true;
    this.lookStartX = clientX;
    this.lookStartY = clientY;
    this.lookStartYaw = this.camYaw;
    this.lookStartPitch = this.camPitch;
  }

  /** Called from pointermove while in play mode. */
  onPointerMove(clientX: number, clientY: number) {
    if (!this.active || !this.looking) return;
    const dx = clientX - this.lookStartX;
    const dy = clientY - this.lookStartY;
    this.camYaw = this.lookStartYaw - dx * 0.006;
    this.camPitch = Math.max(
      this.MIN_PITCH,
      Math.min(this.MAX_PITCH, this.lookStartPitch + dy * 0.004),
    );
  }

  /** Called from pointerup / pointerleave while in play mode. */
  onPointerUp() {
    this.looking = false;
  }

  /** Called from wheel on the canvas while in play mode. */
  onWheel(deltaY: number) {
    if (!this.active) return;
    this.camDist = Math.max(this.MIN_DIST, Math.min(this.MAX_DIST, this.camDist + deltaY * 0.008));
  }

  update(dt: number, camera: THREE.PerspectiveCamera) {
    if (!this.active) return;
    this.time += dt;

    const def = this.def;
    const walkSpeed = def?.speed ?? 4.5;
    const sprintSpeed = def?.sprint ?? 8;
    const jumpPower = def?.jump ?? 7;
    const gravity = def?.gravity ?? 18;

    // Movement direction relative to the camera yaw (not the camera direction itself,
    // so the player always moves in screen-relative directions even when looking around).
    const forward = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const move = new THREE.Vector3();
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) move.add(forward);
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) move.sub(forward);
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) move.add(right);
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) move.sub(right);

    const sprinting = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const speed = sprinting ? sprintSpeed : walkSpeed;
    const moving = move.lengthSq() > 0;
    if (moving) {
      move.normalize().multiplyScalar(speed * dt);
      this.avatar.position.x += move.x;
      this.avatar.position.z += move.z;
      // Smooth rotation toward movement direction
      const targetYaw = Math.atan2(move.x, move.z);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 12);
      this.avatar.rotation.y = this.yaw;
    }

    const ground = this.terrain.heightAt(this.avatar.position.x, this.avatar.position.z);
    const grounded = Math.abs(this.avatar.position.y - ground) < 0.06;
    this.velocityY -= gravity * dt;
    if (this.keys.has("Space") && grounded) this.velocityY = jumpPower;
    this.avatar.position.y += this.velocityY * dt;
    if (this.avatar.position.y <= ground) {
      this.avatar.position.y = ground;
      this.velocityY = 0;
    }

    // Animation
    const state = !grounded ? "jump" : moving ? (sprinting ? "run" : "walk") : "idle";
    if (this.rig.mixer) {
      this.rig.mixer.update(dt);
      if (def) playAnimation(this.rig, def, state);
    } else {
      animateLimbs(this.rig, moving ? speed : 0, this.time);
    }

    // Chase camera with mouse-look orbit
    const target = this.avatar.position.clone().add(new THREE.Vector3(0, 1.3, 0));
    const offset = new THREE.Vector3(
      Math.sin(this.camYaw) * Math.cos(this.camPitch) * this.camDist,
      Math.sin(this.camPitch) * this.camDist,
      Math.cos(this.camYaw) * Math.cos(this.camPitch) * this.camDist,
    );
    const desired = target.clone().add(offset);
    camera.position.lerp(desired, Math.min(1, dt * 8));
    camera.lookAt(target);
  }
}
