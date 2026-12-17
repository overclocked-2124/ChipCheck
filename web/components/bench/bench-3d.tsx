"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ViewHelper } from "three/addons/helpers/ViewHelper.js";
import { toDuty, type ChannelDef, type NanoPin, type Trial } from "@/lib/contract";
import { addHardware } from "./hardware-3d";
import { addSignals } from "./signals-3d";
import { createFlow } from "./flow-3d";
import { createGlow } from "./glow-3d";
import { createPinLabels } from "./pin-labels";
import { addLaboratory } from "./laboratory-3d";
import { PAGE_SECONDS, SCREENS, drawPiScreen, emptyPi, type PiData } from "./pi-screen";

type View = "bench" | "nano" | "controller" | "pi" | "left" | "right";
type Props = {
  view: View;
  viewRevision: number;
  outputPin: NanoPin;
  channels: readonly ChannelDef[];
  trial?: Trial;
  inspectedPin: NanoPin | null;
  running: boolean;
  reducedMotion: boolean;
  /** What the Pi's TFT shows: the same pages as raspberry_code/pi_screen.py, drawn on the 3D screen. */
  piData?: PiData;
  fallback: React.ReactNode;
  onFallback: () => void;
  onInspect: (pin: NanoPin | null) => void;
};

type Hover = { x: number; y: number; pin?: NanoPin; kind: string; label?: string; point: THREE.Vector3 };

const FOCUS: Record<View, THREE.Vector3> = {
  bench: new THREE.Vector3(140, 9, 115),
  nano: new THREE.Vector3(162, 15, 132),
  controller: new THREE.Vector3(160, 13, 30),
  pi: new THREE.Vector3(51, 12, 189),
  left: new THREE.Vector3(25, 10, 72),
  right: new THREE.Vector3(270, 10, 110),
};

// Bounds include the cables and camera so each preset fits its whole assembly.
const BOUNDS: Record<View, [number, number, number, number, number, number]> = {
  bench: [-46, 300, -1, 42, 0, 240],
  nano: [140, 184, 8, 36, 101, 162],
  controller: [126, 193, 5, 36, 0, 60],
  pi: [-17, 120, 0, 30, 151, 227],
  left: [-30, 46, 0, 25, 9, 134],
  right: [240, 284, 0, 25, 43, 177],
};

function fitPreset(camera: THREE.PerspectiveCamera, controls: OrbitControls, view: View) {
  const target = FOCUS[view];
  const direction = new THREE.Vector3(50, 210, 385).normalize();
  const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right).normalize();
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const [x0, x1, y0, y1, z0, z1] = BOUNDS[view];
  let distance = 0;
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
    const relative = new THREE.Vector3(x, y, z).sub(target);
    distance = Math.max(distance, relative.dot(direction) + Math.max(
      Math.abs(relative.dot(right)) * 1.12 / (tan * Math.max(camera.aspect, 0.1)),
      Math.abs(relative.dot(up)) * 1.12 / tan,
    ));
  }
  controls.target.copy(target);
  camera.position.copy(target).addScaledVector(direction, distance);
  controls.update();
}

function addContactShadows(group: THREE.Group) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d");
  if (!context) return;
  const gradient = context.createRadialGradient(64, 64, 24, 64, 64, 64);
  gradient.addColorStop(0, "rgba(0,0,0,0.7)");
  gradient.addColorStop(0.68, "rgba(0,0,0,0.34)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.65, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const footprints = [
    [159.5, 144.5, 111, 187], [159.5, 28.5, 71, 71],
    [25.5, 39.5, 48, 68], [25.5, 103.5, 48, 68],
    [261.5, 73.5, 48, 68], [261.5, 145.5, 48, 68],
    [61, 188, 108, 80], [-4, 179, 31, 31],
  ];
  for (const [x, z, width, depth] of footprints) {
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(width!, depth!), material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(x!, 0.15, z!);
    group.add(shadow);
  }
}

export function Bench3D({ view, viewRevision, outputPin, channels, trial, inspectedPin, running, reducedMotion, piData, fallback, onFallback, onInspect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const runtime = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; group: THREE.Group; resize: ResizeObserver; interactive: THREE.Mesh[]; flow: ReturnType<typeof createFlow>; glow: ReturnType<typeof createGlow>; labels: ReturnType<typeof createPinLabels>; refresh: () => void; repaintPi: () => void } | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const pinned = useRef(false);
  const pinnedTarget = useRef<{ pin?: NanoPin; kind: string } | null>(null);
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  const piRef = useRef<PiData>(piData ?? emptyPi());
  piRef.current = piData ?? emptyPi();
  const data = useRef({ outputPin, channels, trial, inspectedPin });
  data.current = { outputPin, channels, trial, inspectedPin };
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      setAvailable(false);
      onFallback();
      return;
    }
    setAvailable(true);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false; // the orientation ball draws into the same canvas after the scene
    renderer.domElement.className = "absolute inset-0 h-full w-full touch-none outline-none";
    renderer.domElement.setAttribute("aria-label", "Interactive 3D electronics bench. Drag to orbit above the table, scroll to zoom.");
    renderer.domElement.tabIndex = 0;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = null;
    scene.add(new THREE.HemisphereLight(0xeaf3ff, 0x343d50, 1.3));
    const key = new THREE.DirectionalLight(0xfff2d7, 2); key.position.set(-130, 250, 185); scene.add(key);
    const fill = new THREE.DirectionalLight(0x9acbff, 0.85); fill.position.set(250, 110, -170); scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.65); rim.position.set(80, 170, 300); scene.add(rim);
    const disposeLaboratory = addLaboratory(scene);
    const group = new THREE.Group(); scene.add(group);
    addHardware(group);
    addSignals(group);
    addContactShadows(group);
    // Hardware shares materials. Clone interactive ones so one pin never changes another.
    const interactive: THREE.Mesh[] = [];
    group.traverse(object => {
      if (!(object instanceof THREE.Mesh) || !object.userData.pin) return;
      object.material = Array.isArray(object.material) ? object.material.map(material => material.clone()) : object.material.clone();
      interactive.push(object);
    });
    const flow = createFlow(group, interactive);
    const glow = createGlow(group, interactive);
    const camera = new THREE.PerspectiveCamera(37, 1, 2, 6500);
    camera.position.set(410, 340, 500);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(FOCUS.bench);
    // Orbit stays above the table. Zoom remains centered on the selected assembly.
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.9;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.enablePan = false;
    controls.zoomToCursor = false;
    controls.minDistance = 20;
    controls.maxDistance = 1500;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.PI / 2 - 0.12;
    controls.minAzimuthAngle = -Infinity;
    controls.maxAzimuthAngle = Infinity;
    const labels = createPinLabels(el, group, interactive, camera, data.current.outputPin);
    function cameraChanged() { labels.update(); draw(); }
    controls.addEventListener("change", cameraChanged);
    let frame = 0;
    let animate = false;
    // Orientation ball, top right: shows which way the bench faces, and a tap on an axis turns the view to it.
    const helper = new ViewHelper(camera, renderer.domElement);
    helper.setLabels("X", "Y", "Z");
    helper.location = { top: 6, right: 6, bottom: 0, left: null };
    helper.center = controls.target;
    function draw() {
      renderer.clear();
      renderer.render(scene, camera);
      helper.render(renderer);
    }
    // While the camera is still gliding (inertia, ball turn, reset) keep updating until it settles.
    let glide = 0;
    let settle = 0;
    let lastGlide = 0;
    function glideStep(now: number) {
      glide = 0;
      const dt = Math.min(0.05, (now - (lastGlide || now)) / 1000);
      lastGlide = now;
      if (helper.animating) helper.update(dt);
      const moved = controls.update();
      settle = moved || helper.animating ? 0 : settle + 1;
      if (settle < 4) glide = requestAnimationFrame(glideStep); else lastGlide = 0;
    }
    function kick() { settle = 0; if (!glide) glide = requestAnimationFrame(glideStep); }
    controls.addEventListener("start", kick);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    // The Pi display. It pages itself like the real one (every PAGE_SECONDS), a click moves on early, and it is only
    // repainted when the page, the data or the running blink changes, at most four times a second.
    const pi = group.userData.pi as { ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture; display: THREE.Mesh } | undefined;
    let hold: { page: number; until: number } | null = null;
    let shownPage = 0;
    let piKey = "";
    let piLast: PiData | null = null;
    const piPaint = (force = false) => {
      if (!pi) return false;
      // The same wall-clock rule as pi_screen.py (page = epoch seconds / interval), so this screen turns pages together
      // with the real one. A click picks a page by hand and holds it for 20 s, then it falls back into step.
      const now = performance.now() / 1000, d = piRef.current;
      if (hold && Date.now() > hold.until) hold = null;
      const synced = Math.floor(Date.now() / 1000 / PAGE_SECONDS) % SCREENS.length;
      const page = hold ? hold.page : synced;
      const blink = d.status === "RUNNING" && !reducedRef.current ? Math.floor(now * 3) : 0;
      shownPage = page;
      const key = `${page}|${blink}`;
      if (!force && key === piKey && d === piLast) return false;
      piKey = key; piLast = d;
      drawPiScreen(pi.ctx, d, page, now);
      pi.texture.needsUpdate = true;
      return true;
    };
    piPaint(true);
    const piTimer = window.setInterval(() => { if (visible && !document.hidden && piPaint()) draw(); }, 250);
    const piClick = (event: MouseEvent): boolean => {
      if (!pi) return false;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      if (!raycaster.intersectObject(pi.display, false).length) return false;
      hold = { page: (shownPage + 1) % SCREENS.length, until: Date.now() + 20000 };
      piPaint(true);
      draw();
      return true;
    };
    // Double-tap or double-click the bench to bring the whole view back.
    function resetView() {
      const from = { p: camera.position.clone(), t: controls.target.clone() };
      fitPreset(camera, controls, viewRef.current);
      const to = { p: camera.position.clone(), t: controls.target.clone() };
      camera.position.copy(from.p); controls.target.copy(from.t);
      const begin = performance.now();
      const tween = (now: number) => {
        const k = Math.min(1, (now - begin) / 380), e = 1 - Math.pow(1 - k, 3);
        camera.position.lerpVectors(from.p, to.p, e);
        controls.target.lerpVectors(from.t, to.t, e);
        controls.update();
        if (k < 1) requestAnimationFrame(tween);
      };
      requestAnimationFrame(tween);
    }
    // Animation runs at 30 fps and only while the bench is on screen; the eye cannot tell, and the GPU gets half the work.
    let lastDraw = 0;
    let visible = true;
    function step(now: number) {
      frame = 0;
      if (!visible || document.hidden) { animate = true; return; }
      if (now - lastDraw < 32) { frame = requestAnimationFrame(step); return; }
      lastDraw = now;
      const flowActive = flow.tick(now / 1000);
      const glowActive = glow.tick(now / 1000);
      draw();
      animate = flowActive || glowActive;
      if (animate) frame = requestAnimationFrame(step);
    }
    const watch = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible && animate && !frame) frame = requestAnimationFrame(step);
    });
    watch.observe(el);
    function refresh() {
      // Update both systems at the same timestamp before drawing.
      const now = performance.now();
      const flowActive = flow.tick(now / 1000);
      const glowActive = glow.tick(now / 1000);
      draw();
      animate = flowActive || glowActive;
      if (animate && !frame) frame = requestAnimationFrame(step);
      if (!animate && frame) { cancelAnimationFrame(frame); frame = 0; }
    }
    const resize = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      labels.resize(rect.width, rect.height);
      fitPreset(camera, controls, viewRef.current);
      labels.update();
      draw();
    });
    resize.observe(el);

    const projectHit = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(interactive, false)[0];
      if (!hit) return null;
      const meta = hit.object.userData as { pin?: NanoPin; kind?: string; label?: string; colorName?: string };
      const geometry = (hit.object as THREE.Mesh).geometry;
      let kind = meta.kind ?? "part";
      if (meta.colorName) kind = "led";
      else if (kind === "wire" && !(geometry instanceof THREE.TubeGeometry)) kind = "connector";
      else if (kind === "led" && geometry instanceof THREE.CylinderGeometry) {
        const radius = geometry.parameters.radiusTop;
        kind = radius < 0.3 ? "lead" : radius < 1.1 ? "resistor" : "led";
      }
      const point = hit.point.clone().project(camera);
      return { x: (point.x + 1) * rect.width / 2, y: (1 - point.y) * rect.height / 2, pin: meta.pin, kind, label: meta.label, point: hit.point.clone() } satisfies Hover;
    };
    let moveFrame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) {
        if (downAt && Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]) > 5) clearHover();
        return;
      }
      if (pinned.current) return;
      cancelAnimationFrame(moveFrame);
      moveFrame = requestAnimationFrame(() => {
        const found = projectHit(event);
        setHover(found);
        onInspect(found?.pin ?? null);
      });
    };
    const onLeave = () => { cancelAnimationFrame(moveFrame); if (!pinned.current) { setHover(null); onInspect(null); } };
    let downAt: [number, number] | null = null;
    const onDown = (event: PointerEvent) => { downAt = [event.clientX, event.clientY]; };
    const onClick = (event: PointerEvent) => {
      if (helper.handleClick(event)) { downAt = null; kick(); return; }
      if (!(downAt && Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]) > 5) && piClick(event)) { downAt = null; return; }
      if (downAt && Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]) > 5) { downAt = null; return; }
      downAt = null;
      const found = projectHit(event);
      if (!found) { pinned.current = false; pinnedTarget.current = null; setHover(null); onInspect(null); return; }
      if (pinned.current && pinnedTarget.current?.pin === found.pin && pinnedTarget.current?.kind === found.kind) {
        pinned.current = false; pinnedTarget.current = null; setHover(null); onInspect(null); return;
      }
      pinned.current = true;
      pinnedTarget.current = found;
      setHover(found);
      onInspect(found.pin ?? null);
    };
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("click", onClick);
    const onDouble = (event: MouseEvent) => { if (!projectHit(event as PointerEvent)) resetView(); };
    renderer.domElement.addEventListener("dblclick", onDouble);
    const clearHover = () => { pinned.current = false; pinnedTarget.current = null; setHover(null); onInspect(null); };
    renderer.domElement.addEventListener("wheel", clearHover, { passive: true });
    runtime.current = { renderer, scene, camera, controls, group, resize, interactive, flow, glow, labels, refresh, repaintPi: () => { if (piPaint()) draw(); } };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      resize.disconnect();
      cancelAnimationFrame(moveFrame);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("click", onClick);
      renderer.domElement.removeEventListener("dblclick", onDouble);
      cancelAnimationFrame(glide);
      window.clearInterval(piTimer);
      controls.removeEventListener("start", kick);
      helper.dispose();
      renderer.domElement.removeEventListener("wheel", clearHover);
      controls.removeEventListener("change", cameraChanged);
      labels.dispose();
      controls.dispose();
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse(object => {
        if (object instanceof THREE.Mesh) {
          geometries.add(object.geometry);
          const mats = Array.isArray(object.material) ? object.material : [object.material];
          mats.forEach(material => materials.add(material));
        }
      });
      const textures = new Set<THREE.Texture>();
      flow.dispose();
      glow.dispose();
      disposeLaboratory();
      materials.forEach(material => {
        const map = (material as THREE.MeshBasicMaterial).map;
        if (map) textures.add(map);
        material.dispose();
      });
      textures.forEach(texture => texture.dispose());
      geometries.forEach(geometry => geometry.dispose());
      renderer.dispose();
      renderer.domElement.remove();
      runtime.current = null;
    };
    // Initialized once; live inputs are read from data.current below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The SVG remains navigable on devices without WebGL.
  useEffect(() => {
    if (available !== false) return;
    const svg = host.current?.querySelector("svg");
    if (!svg) return;
    let drag: { x: number; y: number; box: number[] } | null = null;
    const box = () => (svg.getAttribute("viewBox") ?? "0 0 930 600").split(/[ ,]+/).map(Number);
    const write = (values: number[]) => svg.setAttribute("viewBox", values.join(" "));
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect(), [x = 0, y = 0, w = 930, h = 600] = box();
      const scale = Math.max(80 / w, Math.min(2000 / w, Math.exp(event.deltaY * 0.0015)));
      const px = (event.clientX - rect.left) / rect.width, py = (event.clientY - rect.top) / rect.height;
      write([x + w * px * (1 - scale), y + h * py * (1 - scale), w * scale, h * scale]);
    };
    const down = (event: PointerEvent) => { drag = { x: event.clientX, y: event.clientY, box: box() }; svg.setPointerCapture(event.pointerId); };
    const move = (event: PointerEvent) => {
      if (!drag) return;
      const rect = svg.getBoundingClientRect();
      const [x = 0, y = 0, w = 930, h = 600] = drag.box;
      write([x - (event.clientX - drag.x) * w / rect.width, y - (event.clientY - drag.y) * h / rect.height, w, h]);
    };
    const up = () => { drag = null; };
    svg.style.touchAction = "none";
    svg.addEventListener("wheel", wheel, { passive: false });
    svg.addEventListener("pointerdown", down);
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
    return () => {
      svg.removeEventListener("wheel", wheel);
      svg.removeEventListener("pointerdown", down);
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
    };
  }, [available, outputPin]);

  // Presets deliberately reapply even when the selected key is unchanged.
  useEffect(() => {
    const state = runtime.current;
    if (!state) return;
    pinned.current = false;
    pinnedTarget.current = null;
    setHover(null);
    onInspect(null);
    fitPreset(state.camera, state.controls, view);
    state.labels.update();
    state.renderer.render(state.scene, state.camera);
  }, [view, viewRevision, available, onInspect]);

  useEffect(() => {
    runtime.current?.labels.setOutputPin(outputPin);
  }, [outputPin, available]);

  // Trace every tagged part of the selected route without modifying LED lens materials.
  useEffect(() => {
    const state = runtime.current;
    if (!state) return;
    state.interactive.forEach(object => {
      const meta = object.userData as { pin?: NanoPin; kind?: string; colorName?: string };
      if (!meta.pin || meta.colorName) return;
      const materialList = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materialList) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        type Base = { color: THREE.Color; emissive: THREE.Color; intensity: number; opacity: number; transparent: boolean; depthWrite: boolean };
        if (!object.userData.__benchMaterialBase) object.userData.__benchMaterialBase = {
          color: material.color.clone(), emissive: material.emissive.clone(), intensity: material.emissiveIntensity,
          opacity: material.opacity, transparent: material.transparent, depthWrite: material.depthWrite,
        };
        const base = object.userData.__benchMaterialBase as Base;
        const matching = inspectedPin === meta.pin;
        const faded = meta.kind === "wire" && Boolean(inspectedPin) && !matching;
        material.color.copy(base.color);
        material.emissive.copy(base.emissive);
        material.emissiveIntensity = base.intensity;
        if (matching) {
          if (meta.kind === "wire") {
            material.color.set(0x004bd1);
            material.emissive.set(0x003aa6);
            material.emissiveIntensity = 0.55;
          } else {
            material.color.lerp(new THREE.Color(0x8ddcff), 0.55);
            material.emissive.set(0x00638a);
            material.emissiveIntensity = 0.45;
          }
        }
        const transparent = faded || base.transparent;
        if (material.transparent !== transparent) { material.transparent = transparent; material.needsUpdate = true; }
        material.opacity = faded ? 0.2 : base.opacity;
        material.depthWrite = faded ? false : base.depthWrite;
      }
    });
  }, [inspectedPin, available]);

  useEffect(() => {
    const state = runtime.current;
    if (!state) return;
    state.flow.update(trial, outputPin, inspectedPin, running, reducedMotion);
    state.glow.update(trial, outputPin, inspectedPin, running, reducedMotion);
    state.refresh();
  }, [trial, channels, outputPin, inspectedPin, running, reducedMotion, available]);

  useEffect(() => { runtime.current?.repaintPi(); }, [piData, available]);

  useEffect(() => {
    if (pinned.current && pinnedTarget.current?.pin !== inspectedPin) {
      pinned.current = false;
      pinnedTarget.current = null;
      setHover(null);
    }
  }, [inspectedPin]);

  // A card selection supersedes any previously pinned canvas tooltip.
  useEffect(() => {
    if (hover && hover.pin !== inspectedPin) {
      pinned.current = false;
      pinnedTarget.current = null;
      setHover(null);
    }
  }, [inspectedPin, hover]);

  const pin = hover?.pin;
  const volts = pin ? (trial?.applied ?? trial?.requested)?.[pin] : undefined;
  const identity = hover?.kind === "led" ? "LED" : hover?.kind === "wire" ? "Wire"
    : hover?.kind === "pin" ? "Header" : hover?.kind === "connector" ? "Connector"
    : hover?.kind === "resistor" ? "Resistor" : hover?.kind === "lead" ? "Lead" : "Part";
  const detail = pin === outputPin ? (trial?.output_working === true ? "Lit" : trial?.output_working === false ? "Dark" : "Waiting") : volts === undefined ? "Waiting" : `${volts.toFixed(2)} V · ${toDuty(volts)}/255 PWM`;

  return <div ref={host} className="relative h-[clamp(26rem,62vw,42rem)] min-h-[26rem] w-full overflow-hidden" data-bench-3d>
    {available === false && <div className="absolute inset-0 bg-background-primary-default">{fallback}</div>}
    {available !== false && <>
      <p className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-full border border-white/15 bg-[#121a26]/80 px-3 py-1.5 text-[11px] text-white/75">Drag to orbit · pinch or scroll to zoom · double-tap to reset · tap a part for details</p>
      {hover && <div className="pointer-events-none absolute z-10 max-w-56 rounded-lg border border-white/20 bg-[#121a26]/95 px-3 py-2 text-xs text-white shadow-xl" style={{
        left: hover.x + (hover.x > (host.current?.clientWidth ?? 700) / 2 ? -14 : 14),
        transform: hover.x > (host.current?.clientWidth ?? 700) / 2 ? "translateX(-100%)" : undefined,
        top: hover.y > 95 ? hover.y - 90 : hover.y + 24,
      }}>
        <span className="font-semibold">{pin ? `${pin} · ${pin === outputPin ? "Output" : "Input"} · ${identity}` : hover.label ?? identity}</span>
        {pin && <span className="mt-1 block text-white/70">{detail}</span>}
      </div>}
    </>}
  </div>;
}
