"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PointerLockControls } from "three/examples/jsm/controls/PointerLockControls.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import {
  Eye,
  Footprints,
  MapPin,
  Navigation,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Guest, MovedGuest, Table, VenueMetadata } from "@/types/seating";

interface ThreeFloorMapProps {
  tables: Table[];
  guests: Guest[];
  venue: VenueMetadata;
  movedGuests: MovedGuest[];
  isPreviewMode: boolean;
  thermalView: boolean;
  uncleRadar: boolean;
  selectedTableId: string | null;
  onSelectTable: (tableId: string | null) => void;
}

type CameraMode = "orbit" | "walk" | "autowalk" | "fly";

const HALL_W = 40;
const HALL_D = 28;
const TABLE_RADIUS = 0.92;

function disposeGroupChildren(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material?.dispose();
        }
      }
    });
  }
}

export function ThreeFloorMap({
  tables,
  guests,
  venue,
  movedGuests,
  isPreviewMode,
  thermalView,
  uncleRadar,
  selectedTableId,
  onSelectTable,
}: ThreeFloorMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelsLayerRef = useRef<HTMLDivElement | null>(null);

  const [cameraMode, setCameraMode] = useState<CameraMode>("orbit");
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [aimedTableId, setAimedTableId] = useState<string | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(false);

  // Refs for mutable state accessed inside the animation loop
  const activeModeRef = useRef<CameraMode>("orbit");
  const flyTargetRef = useRef<THREE.Vector3 | null>(null);
  const flyLookAtRef = useRef<THREE.Vector3 | null>(null);
  const autoWalkTRef = useRef<number>(0);

  const tablesRef = useRef<Table[]>(tables);
  const guestsByTableRef = useRef<Map<string, Guest[]>>(new Map());
  const selectedTableIdRef = useRef<string | null>(selectedTableId);
  const uncleRadarRef = useRef<boolean>(uncleRadar);
  const onSelectTableRef = useRef(onSelectTable);

  // Scene object refs
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orbitControlsRef = useRef<OrbitControls | null>(null);
  const pointerControlsRef = useRef<PointerLockControls | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);

  const tablesGroupRef = useRef<THREE.Group | null>(null);
  const guestsGroupRef = useRef<THREE.Group | null>(null);
  const radarGroupRef = useRef<THREE.Group | null>(null);
  const thermalGroupRef = useRef<THREE.Group | null>(null);
  const selectionRingRef = useRef<THREE.Mesh | null>(null);
  const tableInstRef = useRef<THREE.InstancedMesh | null>(null);
  const radarMidpointsRef = useRef<
    Array<{ pos: THREE.Vector3; text: string; safe: boolean }>
  >([]);
  const autoWalkCurveRef = useRef<THREE.CatmullRomCurve3 | null>(null);

  // Coordinate helpers: map 1000x700 backend space -> 40m x 28m 3D hall
  const venueW = venue.size?.width || 1000;
  const venueH = venue.size?.height || 700;
  const scaleX = HALL_W / venueW;
  const scaleZ = HALL_D / venueH;

  const toWorld = useCallback(
    (x: number, y: number): [number, number] => [
      (x - venueW / 2) * scaleX,
      (y - venueH / 2) * scaleZ,
    ],
    [scaleX, scaleZ, venueH, venueW]
  );

  const guestsByTable = useMemo(() => {
    const grouped = new Map<string, Guest[]>();
    for (const g of guests) {
      if (!g.current_table_id) continue;
      const arr = grouped.get(g.current_table_id) ?? [];
      arr.push(g);
      grouped.set(g.current_table_id, arr);
    }
    for (const arr of grouped.values()) {
      arr.sort((a, b) => a.guest_id.localeCompare(b.guest_id));
    }
    return grouped;
  }, [guests]);

  const movedIdSet = useMemo(
    () => new Set(movedGuests.map((m) => m.guest_id)),
    [movedGuests]
  );

  // Keep refs synced
  useEffect(() => {
    tablesRef.current = tables;
  }, [tables]);

  useEffect(() => {
    guestsByTableRef.current = guestsByTable;
  }, [guestsByTable]);

  useEffect(() => {
    selectedTableIdRef.current = selectedTableId;
  }, [selectedTableId]);

  useEffect(() => {
    uncleRadarRef.current = uncleRadar;
  }, [uncleRadar]);

  useEffect(() => {
    onSelectTableRef.current = onSelectTable;
  }, [onSelectTable]);

  // Find a wheelchair-accessible table for quick fly-to / auto-walk destination
  const primaryWheelchairTable = useMemo(() => {
    const wcGuest = guests.find((g) => g.needs_wheelchair && g.current_table_id);
    if (wcGuest?.current_table_id) {
      const found = tables.find((t) => t.table_id === wcGuest.current_table_id);
      if (found) return found;
    }
    return tables.find((t) => t.wheelchair_accessible) ?? tables[0] ?? null;
  }, [guests, tables]);

  const switchMode = useCallback((mode: CameraMode) => {
    activeModeRef.current = mode;
    setCameraMode(mode);
    flyTargetRef.current = null;

    const orbit = orbitControlsRef.current;
    const pointer = pointerControlsRef.current;
    const cam = cameraRef.current;

    if (mode === "orbit") {
      if (orbit) orbit.enabled = true;
      if (pointer?.isLocked) pointer.unlock();
    } else if (mode === "walk") {
      if (orbit) orbit.enabled = false;
      if (cam) {
        if (cam.position.y > 4) cam.position.set(0, 1.65, 11.5);
        cam.position.y = 1.65;
      }
    } else if (mode === "autowalk") {
      if (orbit) orbit.enabled = false;
      if (pointer?.isLocked) pointer.unlock();
      autoWalkTRef.current = 0;
    }
  }, []);

  const flyToTable = useCallback(
    (tableId: string) => {
      const t = tablesRef.current.find((tb) => tb.table_id === tableId);
      if (!t) return;
      const [wx, wz] = toWorld(t.x, t.y);
      switchMode("orbit");
      flyTargetRef.current = new THREE.Vector3(wx + 1.4, 1.65, wz + 2.6);
      flyLookAtRef.current = new THREE.Vector3(wx, 0.95, wz);
      activeModeRef.current = "fly";
      setCameraMode("fly");
      onSelectTableRef.current(t.table_id);
    },
    [switchMode, toWorld]
  );

  // Build auto-walk curve dynamically toward primary wheelchair table
  useEffect(() => {
    const dest = primaryWheelchairTable;
    const [dx, dz] = dest ? toWorld(dest.x, dest.y) : [-8, -6];
    autoWalkCurveRef.current = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.65, 13.0),
      new THREE.Vector3(0, 1.65, 7.5),
      new THREE.Vector3(0, 1.65, 0.0),
      new THREE.Vector3(dx * 0.55, 1.65, dz * 0.55),
      new THREE.Vector3(dx + 1.4, 1.65, dz + 2.6),
    ]);
  }, [primaryWheelchairTable, toWorld]);

  // -------------------------------------------------------------------------
  // 1. INITIALIZE THREE.JS SCENE, REFLECTIVE MARBLE HALL, HEATERS, PARTICLES
  // -------------------------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 620;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    scene.fog = new THREE.FogExp2(0x070b14, 0.014);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 120);
    camera.position.set(0, 18, 22);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // Ambient + Directional lights
    scene.add(new THREE.AmbientLight(0x94a3b8, 0.65));
    const dirLight = new THREE.DirectionalLight(0xe2e8f0, 0.6);
    dirLight.position.set(8, 24, 10);
    dirLight.castShadow = true;
    scene.add(dirLight);

    // Reflective Mirror Layer underneath translucent dark marble floor
    const floorReflector = new Reflector(new THREE.PlaneGeometry(HALL_W, HALL_D), {
      clipBias: 0.003,
      textureWidth: 512,
      textureHeight: 512,
      color: 0x334155,
    });
    floorReflector.rotation.x = -Math.PI / 2;
    floorReflector.position.y = 0.0;
    scene.add(floorReflector);

    const marbleOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(HALL_W, HALL_D),
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.18,
        metalness: 0.25,
        transparent: true,
        opacity: 0.72,
      })
    );
    marbleOverlay.rotation.x = -Math.PI / 2;
    marbleOverlay.position.y = 0.01;
    marbleOverlay.receiveShadow = true;
    scene.add(marbleOverlay);

    const grid = new THREE.GridHelper(40, 20, 0x334155, 0x1e293b);
    grid.position.y = 0.02;
    scene.add(grid);

    // Hall Walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.8,
    });
    const makeWall = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number
    ) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      m.position.set(x, y, z);
      scene.add(m);
    };
    makeWall(HALL_W, 6, 0.4, 0, 3, -HALL_D / 2);
    makeWall(HALL_W, 6, 0.4, 0, 3, HALL_D / 2);
    makeWall(0.4, 6, HALL_D, -HALL_W / 2, 3, 0);
    makeWall(0.4, 6, HALL_D, HALL_W / 2, 3, 0);

    // Stage / Mandap from venue.stage
    const [sx, sz] = toWorld(venue.stage.x, venue.stage.y);
    const stageW = Math.max(6, venue.stage.width * scaleX);
    const stageD = Math.max(2.6, venue.stage.height * scaleZ);
    const stage = new THREE.Mesh(
      new THREE.BoxGeometry(stageW, 0.7, stageD),
      new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.4 })
    );
    stage.position.set(sx, 0.35, sz);
    scene.add(stage);

    const mandapCanopy = new THREE.Mesh(
      new THREE.BoxGeometry(stageW - 0.4, 0.2, stageD - 0.3),
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0x78350f,
        emissiveIntensity: 0.5,
      })
    );
    mandapCanopy.position.set(sx, 4.2, sz);
    scene.add(mandapCanopy);

    const pillarGeo = new THREE.CylinderGeometry(0.14, 0.16, 4.0, 12);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      metalness: 0.6,
      roughness: 0.3,
    });
    for (const px of [sx - stageW / 2 + 0.4, sx + stageW / 2 - 0.4]) {
      for (const pz of [sz - stageD / 2 + 0.25, sz + stageD / 2 - 0.25]) {
        const pillar = new THREE.Mesh(pillarGeo, pillarMat);
        pillar.position.set(px, 2.1, pz);
        scene.add(pillar);
      }
    }

    // Wheelchair Aisles (Glowing Carpet Runners)
    const aisleMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0369a1,
      emissiveIntensity: 0.35,
      roughness: 0.6,
    });
    venue.wheelchair_aisles.forEach((aisle) => {
      const [ax, az] = toWorld(
        aisle.x + aisle.width / 2,
        aisle.y + aisle.height / 2
      );
      const runner = new THREE.Mesh(
        new THREE.PlaneGeometry(aisle.width * scaleX, aisle.height * scaleZ),
        aisleMat
      );
      runner.rotation.x = -Math.PI / 2;
      runner.position.set(ax, 0.025, az);
      scene.add(runner);
    });

    // Center aisle runner connecting entrance to stage
    const centerAisle = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 23), aisleMat);
    centerAisle.rotation.x = -Math.PI / 2;
    centerAisle.position.set(0, 0.024, 1.5);
    scene.add(centerAisle);

    // Heaters
    const thermalGroup = new THREE.Group();
    thermalGroupRef.current = thermalGroup;
    scene.add(thermalGroup);

    venue.heaters.forEach((h) => {
      const [hx, hz] = toWorld(h.x, h.y);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.25, 2.5, 12),
        new THREE.MeshStandardMaterial({
          color: 0x78350f,
          metalness: 0.7,
          roughness: 0.3,
        })
      );
      pole.position.set(hx, 1.25, hz);
      scene.add(pole);

      const coil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.28, 0.55, 16),
        new THREE.MeshStandardMaterial({
          color: 0xffedd5,
          emissive: 0xff6b00,
          emissiveIntensity: 3.2,
        })
      );
      coil.position.set(hx, 2.55, hz);
      scene.add(coil);

      const hat = new THREE.Mesh(
        new THREE.ConeGeometry(0.75, 0.35, 16),
        new THREE.MeshStandardMaterial({
          color: 0xb45309,
          metalness: 0.8,
          roughness: 0.2,
        })
      );
      hat.position.set(hx, 3.05, hz);
      scene.add(hat);

      const light = new THREE.PointLight(0xff8c32, 32, 22, 1.5);
      light.position.set(hx, 2.6, hz);
      scene.add(light);
    });

    // Cold Draught Doors & Windows + Particle System
    const draughtSources: Array<{ pos: THREE.Vector3; dir: THREE.Vector3 }> = [];
    venue.doors.forEach((d) => {
      const [dx, dz] = toWorld(d.x, d.y);
      const clampedZ = THREE.MathUtils.clamp(dz, -HALL_D / 2 + 0.3, HALL_D / 2 - 0.3);
      const pos = new THREE.Vector3(dx, 1.4, clampedZ);
      const dir = new THREE.Vector3(0, -0.05, clampedZ > 0 ? -1 : 1);
      draughtSources.push({ pos, dir });

      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 2.8, 0.25),
        new THREE.MeshStandardMaterial({
          color: 0x0284c7,
          emissive: 0x38bdf8,
          emissiveIntensity: 0.9,
        })
      );
      frame.position.copy(pos);
      scene.add(frame);
    });

    venue.windows.forEach((w) => {
      const [wx, wz] = toWorld(w.x, w.y);
      const clampedX = THREE.MathUtils.clamp(wx, -HALL_W / 2 + 0.3, HALL_W / 2 - 0.3);
      const pos = new THREE.Vector3(clampedX, 1.8, wz);
      const dir = new THREE.Vector3(clampedX < 0 ? 1 : -1, -0.05, 0);
      draughtSources.push({ pos, dir });

      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 2.8, 3.2),
        new THREE.MeshStandardMaterial({
          color: 0x0284c7,
          emissive: 0x38bdf8,
          emissiveIntensity: 0.9,
        })
      );
      frame.position.copy(pos);
      scene.add(frame);
    });

    const PARTICLE_COUNT = 650;
    const pPositions = new Float32Array(PARTICLE_COUNT * 3);
    const pVelocities: number[] = [];
    const pOrigins: Array<{ pos: THREE.Vector3; dir: THREE.Vector3 }> = [];

    if (draughtSources.length > 0) {
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const src = draughtSources[i % draughtSources.length];
        pOrigins.push(src);
        const spread = (Math.random() - 0.5) * 3.0;
        pPositions[i * 3] =
          src.pos.x + (src.dir.z !== 0 ? spread : src.dir.x * Math.random() * 8);
        pPositions[i * 3 + 1] = 0.3 + Math.random() * 2.2;
        pPositions[i * 3 + 2] =
          src.pos.z + (src.dir.x !== 0 ? spread : src.dir.z * Math.random() * 8);
        pVelocities.push(0.03 + Math.random() * 0.04);
      }
    }

    const draughtGeo = new THREE.BufferGeometry();
    draughtGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
    const draughtPoints = new THREE.Points(
      draughtGeo,
      new THREE.PointsMaterial({
        color: 0x7dd3fc,
        size: 0.14,
        transparent: true,
        opacity: 0.72,
      })
    );
    scene.add(draughtPoints);

    // Dynamic groups
    const tablesGroup = new THREE.Group();
    const guestsGroup = new THREE.Group();
    const radarGroup = new THREE.Group();
    tablesGroupRef.current = tablesGroup;
    guestsGroupRef.current = guestsGroup;
    radarGroupRef.current = radarGroup;
    scene.add(tablesGroup, guestsGroup, radarGroup);

    // Selected table floor ring
    const selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(1.15, 1.32, 36),
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
      })
    );
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.position.y = 0.045;
    selectionRing.visible = false;
    selectionRingRef.current = selectionRing;
    scene.add(selectionRing);

    // Controls
    const orbitControls = new OrbitControls(camera, renderer.domElement);
    orbitControls.enableDamping = true;
    orbitControls.maxPolarAngle = Math.PI / 2 - 0.04;
    orbitControls.maxDistance = 42;
    orbitControlsRef.current = orbitControls;

    const pointerControls = new PointerLockControls(camera, renderer.domElement);
    pointerControlsRef.current = pointerControls;

    const onLock = () => setIsPointerLocked(true);
    const onUnlock = () => setIsPointerLocked(false);
    pointerControls.addEventListener("lock", onLock);
    pointerControls.addEventListener("unlock", onUnlock);

    // Keyboard WASD + E-to-Inspect state
    const keys = { w: false, a: false, s: false, d: false };
    let aimedTableIdLocal: string | null = null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeModeRef.current !== "walk") return;
      if (e.code === "KeyW" || e.code === "ArrowUp") keys.w = true;
      if (e.code === "KeyS" || e.code === "ArrowDown") keys.s = true;
      if (e.code === "KeyA" || e.code === "ArrowLeft") keys.a = true;
      if (e.code === "KeyD" || e.code === "ArrowRight") keys.d = true;
      if (e.code === "KeyE" && aimedTableIdLocal) {
        onSelectTableRef.current(aimedTableIdLocal);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "KeyW" || e.code === "ArrowUp") keys.w = false;
      if (e.code === "KeyS" || e.code === "ArrowDown") keys.s = false;
      if (e.code === "KeyA" || e.code === "ArrowLeft") keys.a = false;
      if (e.code === "KeyD" || e.code === "ArrowRight") keys.d = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    // Click raycasting on tables
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onCanvasClick = (e: MouseEvent) => {
      const tableInst = tableInstRef.current;
      if (!tableInst) return;

      // In First-Person Walk mode while pointer-locked, raycast from the center crosshair!
      if (activeModeRef.current === "walk" && pointerControls.isLocked) {
        mouse.set(0, 0);
        raycaster.setFromCamera(mouse, camera);
        const hits = raycaster.intersectObject(tableInst);
        if (hits.length > 0 && hits[0].instanceId !== undefined) {
          const clicked = tablesRef.current[hits[0].instanceId];
          if (clicked) {
            onSelectTableRef.current(clicked.table_id);
          }
        }
        return;
      }

      const moveDist = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y
      );
      if (moveDist > 6) return; // Ignore orbit drags

      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObject(tableInst);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const clicked = tablesRef.current[hits[0].instanceId];
        if (clicked) {
          const [wx, wz] = toWorld(clicked.x, clicked.y);
          if (activeModeRef.current !== "walk") {
            activeModeRef.current = "fly";
            setCameraMode("fly");
            flyTargetRef.current = new THREE.Vector3(wx + 1.4, 1.65, wz + 2.6);
            flyLookAtRef.current = new THREE.Vector3(wx, 0.95, wz);
          }
          onSelectTableRef.current(clicked.table_id);
        }
      }
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("click", onCanvasClick);

    const resolveCollisions = () => {
      camera.position.x = THREE.MathUtils.clamp(camera.position.x, -19.2, 19.2);
      camera.position.z = THREE.MathUtils.clamp(camera.position.z, -13.2, 13.2);
      camera.position.y = 1.65;

      const minR = TABLE_RADIUS + 0.72;
      for (const t of tablesRef.current) {
        const [tx, tz] = toWorld(t.x, t.y);
        const dx = camera.position.x - tx;
        const dz = camera.position.z - tz;
        const d = Math.hypot(dx, dz);
        if (d < minR && d > 0.001) {
          camera.position.x = tx + (dx / d) * minR;
          camera.position.z = tz + (dz / d) * minR;
        }
      }
    };

    const projVec = new THREE.Vector3();
    const updateLabels = () => {
      const layer = labelsLayerRef.current;
      if (!layer) return;

      const w = container.clientWidth;
      const h = container.clientHeight;
      const camPos = camera.position;
      const fragments: string[] = [];

      for (const t of tablesRef.current) {
        const [tx, tz] = toWorld(t.x, t.y);
        const dist = Math.hypot(camPos.x - tx, camPos.z - tz);
        const isSelected = selectedTableIdRef.current === t.table_id;
        if (dist < 6.8 || isSelected) {
          projVec.set(tx, 1.75, tz).project(camera);
          if (projVec.z < 1) {
            const sx2d = (projVec.x * 0.5 + 0.5) * w;
            const sy2d = (-projVec.y * 0.5 + 0.5) * h;
            const seated = guestsByTableRef.current.get(t.table_id) ?? [];
            const topNames = seated
              .slice(0, 2)
              .map((g) => g.name)
              .join(", ");
            const isCold = t.draught_risk > 0.55;
            fragments.push(
              `<div style="position:absolute;left:${sx2d.toFixed(1)}px;top:${sy2d.toFixed(
                1
              )}px;transform:translate(-50%,-100%);background:rgba(15,23,42,0.88);border:1px solid ${
                isCold ? "rgba(56,189,248,0.65)" : "rgba(251,191,36,0.45)"
              };border-radius:8px;padding:4px 8px;font-size:10.5px;white-space:nowrap;color:#f8fafc;box-shadow:0 4px 14px rgba(0,0,0,0.5);">` +
                `<b>${t.table_id}</b> • Warmth ${t.warmth_score.toFixed(1)}/10 ${
                  t.wheelchair_accessible ? "♿" : ""
                }` +
                (topNames
                  ? `<br/><span style="color:#cbd5e1">${topNames}</span>`
                  : "") +
                `</div>`
            );
          }
        }
      }

      if (uncleRadarRef.current) {
        for (const rm of radarMidpointsRef.current) {
          projVec.copy(rm.pos).project(camera);
          if (projVec.z < 1) {
            const sx2d = (projVec.x * 0.5 + 0.5) * w;
            const sy2d = (-projVec.y * 0.5 + 0.5) * h;
            fragments.push(
              `<div style="position:absolute;left:${sx2d.toFixed(1)}px;top:${sy2d.toFixed(
                1
              )}px;transform:translate(-50%,-100%);background:${
                rm.safe ? "rgba(6,78,59,0.9)" : "rgba(69,10,10,0.9)"
              };border:1px solid ${
                rm.safe ? "rgba(52,211,153,0.85)" : "rgba(248,113,113,0.85)"
              };border-radius:8px;padding:4px 8px;font-size:10.5px;white-space:nowrap;color:#f8fafc;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,0.5);">${
                rm.text
              }</div>`
            );
          }
        }
      }

      layer.innerHTML = fragments.join("");
    };

    // ResizeObserver for responsive container
    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (cw === 0 || ch === 0) return;
      camera.aspect = cw / ch;
      camera.updateProjectionMatrix();
      renderer.setSize(cw, ch);
    });
    resizeObserver.observe(container);

    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);

      // Animate cold draught particles
      if (draughtSources.length > 0) {
        const posArr = draughtGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < PARTICLE_COUNT; i++) {
          const src = pOrigins[i];
          const v = pVelocities[i];
          posArr[i * 3] += src.dir.x * v;
          posArr[i * 3 + 1] += src.dir.y * v;
          posArr[i * 3 + 2] += src.dir.z * v;

          const traveled = Math.hypot(
            posArr[i * 3] - src.pos.x,
            posArr[i * 3 + 2] - src.pos.z
          );
          if (traveled > 8.5) {
            const spread = (Math.random() - 0.5) * 3.0;
            posArr[i * 3] = src.pos.x + (src.dir.z !== 0 ? spread : 0);
            posArr[i * 3 + 1] = 0.3 + Math.random() * 2.2;
            posArr[i * 3 + 2] = src.pos.z + (src.dir.x !== 0 ? spread : 0);
          }
        }
        draughtGeo.attributes.position.needsUpdate = true;
      }

      // Camera mode updates
      const mode = activeModeRef.current;
      if (mode === "walk" && pointerControls.isLocked) {
        const speed = 5.2 * dt;
        if (keys.w) pointerControls.moveForward(speed);
        if (keys.s) pointerControls.moveForward(-speed);
        if (keys.d) pointerControls.moveRight(speed);
        if (keys.a) pointerControls.moveRight(-speed);
        resolveCollisions();

        // Check if crosshair is aiming at a table so user knows they can click / press E
        if (tableInstRef.current) {
          mouse.set(0, 0);
          raycaster.setFromCamera(mouse, camera);
          const hits = raycaster.intersectObject(tableInstRef.current);
          const hitId =
            hits.length > 0 && hits[0].instanceId !== undefined && hits[0].distance < 10
              ? tablesRef.current[hits[0].instanceId]?.table_id ?? null
              : null;
          if (hitId !== aimedTableIdLocal) {
            aimedTableIdLocal = hitId;
            setAimedTableId(hitId);
          }
        }
      } else {
        if (aimedTableIdLocal !== null) {
          aimedTableIdLocal = null;
          setAimedTableId(null);
        }
      }

      if (mode === "walk" && pointerControls.isLocked) {
        // Handled above
      } else if (mode === "fly" && flyTargetRef.current && flyLookAtRef.current) {
        camera.position.lerp(flyTargetRef.current, 0.08);
        orbitControls.target.lerp(flyLookAtRef.current, 0.08);
        orbitControls.update();
        if (camera.position.distanceTo(flyTargetRef.current) < 0.08) {
          activeModeRef.current = "orbit";
          setCameraMode("orbit");
        }
      } else if (mode === "autowalk" && autoWalkCurveRef.current) {
        autoWalkTRef.current += dt * 0.085;
        if (autoWalkTRef.current >= 1) {
          autoWalkTRef.current = 1;
          activeModeRef.current = "orbit";
          setCameraMode("orbit");
          orbitControls.enabled = true;
        } else {
          const pos = autoWalkCurveRef.current.getPointAt(autoWalkTRef.current);
          const look = autoWalkCurveRef.current.getPointAt(
            Math.min(1, autoWalkTRef.current + 0.05)
          );
          camera.position.copy(pos);
          camera.lookAt(look.x, 1.35, look.z);
          orbitControls.target.set(look.x, 1.35, look.z);
        }
      } else {
        orbitControls.update();
      }

      updateLabels();
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("click", onCanvasClick);
      pointerControls.removeEventListener("lock", onLock);
      pointerControls.removeEventListener("unlock", onUnlock);
      pointerControls.dispose();
      orbitControls.dispose();
      floorReflector.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // Only run once on mount for the WebGL context
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------------------------------------------------------------------------
  // 2. UPDATE TABLES, CHAIRS, SEATED PEOPLE & WHEELCHAIR RINGS (INSTANCED!)
  // -------------------------------------------------------------------------
  useEffect(() => {
    const tablesGroup = tablesGroupRef.current;
    const guestsGroup = guestsGroupRef.current;
    if (!tablesGroup || !guestsGroup) return;

    disposeGroupChildren(tablesGroup);
    disposeGroupChildren(guestsGroup);

    if (tables.length === 0) return;

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    // A) Instanced Round Tables + Golden Rims
    const tableInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS * 0.88, 0.76, 24),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }),
      tables.length
    );
    tableInst.castShadow = true;
    tableInst.receiveShadow = true;
    tableInstRef.current = tableInst;

    const rimInst = new THREE.InstancedMesh(
      new THREE.TorusGeometry(TABLE_RADIUS, 0.035, 8, 28),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        metalness: 0.65,
        roughness: 0.25,
      }),
      tables.length
    );

    tables.forEach((t, i) => {
      const [wx, wz] = toWorld(t.x, t.y);
      dummy.position.set(wx, 0.38, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      tableInst.setMatrixAt(i, dummy.matrix);

      if (thermalView) {
        if (t.warmth_score >= 7.5) {
          tmpColor.setHex(0xd97706);
        } else if (t.draught_risk >= 0.45) {
          tmpColor.setHex(0x0284c7);
        } else {
          tmpColor.setHex(0x334155);
        }
      } else {
        const wNorm = Math.max(0, Math.min(1, (t.warmth_score - 2) / 8));
        tmpColor.setRGB(
          0.22 + wNorm * 0.45,
          0.2 + wNorm * 0.22,
          0.34 - wNorm * 0.14
        );
      }
      tableInst.setColorAt(i, tmpColor);

      dummy.position.set(wx, 0.76, wz);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      rimInst.setMatrixAt(i, dummy.matrix);
    });

    tableInst.instanceMatrix.needsUpdate = true;
    if (tableInst.instanceColor) tableInst.instanceColor.needsUpdate = true;
    rimInst.instanceMatrix.needsUpdate = true;
    tablesGroup.add(tableInst, rimInst);

    // B) Instanced Chairs + Seated Torsos + Heads
    const seatedGuests: Array<{
      guest: Guest;
      table: Table;
      seatIdx: number;
      headcount: number;
    }> = [];

    tables.forEach((t) => {
      const seated = guestsByTable.get(t.table_id) ?? [];
      seated.forEach((g, idx) => {
        seatedGuests.push({
          guest: g,
          table: t,
          seatIdx: idx,
          headcount: seated.length,
        });
      });
    });

    if (seatedGuests.length > 0) {
      const chairInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.36, 0.46, 0.36),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 }),
        seatedGuests.length
      );
      const torsoInst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.14, 0.17, 0.52, 10),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }),
        seatedGuests.length
      );
      const headInst = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.125, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.6 }),
        seatedGuests.length
      );

      const wcRingGeo = new THREE.RingGeometry(0.68, 0.78, 32);
      const wcRingMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
      });
      const wheelGeo = new THREE.TorusGeometry(0.24, 0.03, 8, 20);
      const wheelMat = new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        emissive: 0x0891b2,
        emissiveIntensity: 0.6,
      });
      const movedHaloGeo = new THREE.RingGeometry(0.28, 0.36, 20);
      const movedHaloMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      });

      seatedGuests.forEach(({ guest, table, seatIdx, headcount }, idx) => {
        const [tx, tz] = toWorld(table.x, table.y);
        const angle = (seatIdx / Math.max(1, headcount)) * Math.PI * 2;
        const dist = TABLE_RADIUS + 0.42;
        const sx = tx + Math.cos(angle) * dist;
        const sz = tz + Math.sin(angle) * dist;

        // Chair
        dummy.position.set(sx, 0.24, sz);
        dummy.rotation.set(0, -angle + Math.PI / 2, 0);
        dummy.updateMatrix();
        chairInst.setMatrixAt(idx, dummy.matrix);

        // Torso
        dummy.position.set(sx, 0.68, sz);
        dummy.updateMatrix();
        torsoInst.setMatrixAt(idx, dummy.matrix);

        if (guest.needs_wheelchair) {
          tmpColor.setHex(0x22d3ee); // Cyan
        } else if (guest.avoid_guest_ids.length > 0) {
          tmpColor.setHex(0xef4444); // Red (Conflict Uncle)
        } else if (guest.is_elderly) {
          tmpColor.setHex(0xfbbf24); // Gold
        } else if (guest.is_flexible) {
          tmpColor.setHex(0x34d399); // Emerald
        } else {
          tmpColor.setHex(0xcbd5e1); // General
        }
        torsoInst.setColorAt(idx, tmpColor);

        // Head
        dummy.position.set(sx, 1.06, sz);
        dummy.updateMatrix();
        headInst.setMatrixAt(idx, dummy.matrix);

        // 3D Wheelchair + 1.5m Turning-Circle Ring
        if (guest.needs_wheelchair) {
          const ring = new THREE.Mesh(wcRingGeo, wcRingMat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(sx, 0.035, sz);
          guestsGroup.add(ring);

          for (const side of [-0.22, 0.22]) {
            const w = new THREE.Mesh(wheelGeo, wheelMat);
            w.position.set(
              sx + Math.cos(angle + Math.PI / 2) * side,
              0.28,
              sz + Math.sin(angle + Math.PI / 2) * side
            );
            w.rotation.y = -angle;
            guestsGroup.add(w);
          }
        }

        // Moved guest highlight in Preview Mode
        if (isPreviewMode && movedIdSet.has(guest.guest_id)) {
          const halo = new THREE.Mesh(movedHaloGeo, movedHaloMat);
          halo.rotation.x = -Math.PI / 2;
          halo.position.set(sx, 1.32, sz);
          guestsGroup.add(halo);
        }
      });

      chairInst.instanceMatrix.needsUpdate = true;
      torsoInst.instanceMatrix.needsUpdate = true;
      if (torsoInst.instanceColor) torsoInst.instanceColor.needsUpdate = true;
      headInst.instanceMatrix.needsUpdate = true;
      guestsGroup.add(chairInst, torsoInst, headInst);
    }
  }, [guestsByTable, isPreviewMode, movedIdSet, tables, thermalView, toWorld]);

  // -------------------------------------------------------------------------
  // 3. UPDATE THERMAL AURA RINGS
  // -------------------------------------------------------------------------
  useEffect(() => {
    const thermalGroup = thermalGroupRef.current;
    if (!thermalGroup) return;
    disposeGroupChildren(thermalGroup);

    venue.heaters.forEach((h) => {
      const [hx, hz] = toWorld(h.x, h.y);
      const warmRing = new THREE.Mesh(
        new THREE.RingGeometry(0.8, 7.5, 40),
        new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: thermalView ? 0.24 : 0.1,
          side: THREE.DoubleSide,
        })
      );
      warmRing.rotation.x = -Math.PI / 2;
      warmRing.position.set(hx, 0.03, hz);
      thermalGroup.add(warmRing);
    });
  }, [thermalView, toWorld, venue.heaters]);

  // -------------------------------------------------------------------------
  // 4. UPDATE UNCLE CONFLICT LASER ARCS (QuadraticBezierCurve3)
  // -------------------------------------------------------------------------
  useEffect(() => {
    const radarGroup = radarGroupRef.current;
    if (!radarGroup) return;
    disposeGroupChildren(radarGroup);
    radarMidpointsRef.current = [];

    if (!uncleRadar) return;

    const guestMap = new Map(guests.map((g) => [g.guest_id, g]));
    const tableMap = new Map(tables.map((t) => [t.table_id, t]));
    const seen = new Set<string>();
    const unitsPerMeter = venue.size?.units_per_meter || 100 / 3;

    for (const g of guests) {
      for (const otherId of g.avoid_guest_ids) {
        const key =
          g.guest_id < otherId
            ? `${g.guest_id}:${otherId}`
            : `${otherId}:${g.guest_id}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const other = guestMap.get(otherId);
        if (!g.current_table_id || !other?.current_table_id) continue;
        const t1 = tableMap.get(g.current_table_id);
        const t2 = tableMap.get(other.current_table_id);
        if (!t1 || !t2) continue;

        const distUnits = Math.hypot(t1.x - t2.x, t1.y - t2.y);
        const safe = t1.table_id !== t2.table_id && distUnits >= 250;
        const meters = (distUnits / unitsPerMeter).toFixed(1);

        const [x1, z1] = toWorld(t1.x, t1.y);
        const [x2, z2] = toWorld(t2.x, t2.y);

        const p0 = new THREE.Vector3(x1, 1.3, z1);
        const p2 = new THREE.Vector3(x2, 1.3, z2);
        const mid = p0.clone().add(p2).multiplyScalar(0.5);
        mid.y = 6.2;

        const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
        const pts = curve.getPoints(50);
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const lineMat = new THREE.LineDashedMaterial({
          color: safe ? 0x34d399 : 0xf87171,
          dashSize: 0.6,
          gapSize: 0.35,
        });
        const line = new THREE.Line(lineGeo, lineMat);
        line.computeLineDistances();
        radarGroup.add(line);

        radarMidpointsRef.current.push({
          pos: mid,
          safe,
          text: `${meters}m apart — ${safe ? "SAFE ✅" : "CONFLICT ⚠️"}`,
        });
      }
    }
  }, [guests, tables, toWorld, uncleRadar, venue.size]);

  // -------------------------------------------------------------------------
  // 5. UPDATE SELECTED TABLE RING
  // -------------------------------------------------------------------------
  useEffect(() => {
    const ring = selectionRingRef.current;
    if (!ring) return;
    if (!selectedTableId) {
      ring.visible = false;
      return;
    }
    const t = tables.find((tb) => tb.table_id === selectedTableId);
    if (!t) {
      ring.visible = false;
      return;
    }
    const [wx, wz] = toWorld(t.x, t.y);
    ring.position.set(wx, 0.045, wz);
    ring.visible = true;
  }, [selectedTableId, tables, toWorld]);

  // -------------------------------------------------------------------------
  // 6. SPATIAL WEB AUDIO (THREE.PositionalAudio)
  // -------------------------------------------------------------------------
  const handleToggleAudio = () => {
    if (audioEnabled || !cameraRef.current || !sceneRef.current) return;
    setAudioEnabled(true);

    const listener = new THREE.AudioListener();
    cameraRef.current.add(listener);
    const ctx = listener.context;

    const createFilteredNoise = () => {
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0,
        b1 = 0,
        b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2) * 0.25;
      }
      return buf;
    };

    const windSound = new THREE.PositionalAudio(listener);
    windSound.setBuffer(createFilteredNoise());
    windSound.setRefDistance(3);
    windSound.setMaxDistance(16);
    windSound.setLoop(true);
    windSound.setVolume(0.7);
    windSound.play();
    const windAnchor = new THREE.Object3D();
    windAnchor.position.set(0, 1.5, 13.5);
    windAnchor.add(windSound);
    sceneRef.current.add(windAnchor);

    const chatterSound = new THREE.PositionalAudio(listener);
    chatterSound.setBuffer(createFilteredNoise());
    chatterSound.setRefDistance(4);
    chatterSound.setMaxDistance(18);
    chatterSound.setLoop(true);
    chatterSound.setVolume(0.45);
    chatterSound.play();
    const chatterAnchor = new THREE.Object3D();
    chatterAnchor.position.set(0, 1.5, -5.0);
    chatterAnchor.add(chatterSound);
    sceneRef.current.add(chatterAnchor);
  };

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-[#070b14]">
      {/* 3D WebGL Mount */}
      <div ref={containerRef} className="h-full w-full" />

      {/* Floating 3D Proximity & Radar Labels */}
      <div
        ref={labelsLayerRef}
        className="pointer-events-none absolute inset-0 overflow-hidden z-10"
      />

      {/* First-Person Crosshair + Aimed Table Prompt */}
      {cameraMode === "walk" && isPointerLocked && (
        <>
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/85 shadow" />
          <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-slate-700/80 bg-slate-950/85 px-3.5 py-1.5 text-[11px] text-slate-200 backdrop-blur">
            {aimedTableId ? (
              <span>
                Aiming at <b className="text-amber-300">{aimedTableId}</b> •{" "}
                <b className="text-sky-300">Click</b> or press{" "}
                <b className="text-sky-300">[E]</b> to inspect guests •{" "}
                <span className="text-slate-400">[ESC] for cursor</span>
              </span>
            ) : (
              <span>
                <b>WASD</b> to walk • Aim at any table &amp; <b>Click / [E]</b>{" "}
                to inspect guests • <b>[ESC]</b> for cursor
              </span>
            )}
          </div>
        </>
      )}

      {/* First-Person Click-to-Lock Banner (non-blocking top-center when unlocked) */}
      {cameraMode === "walk" && !isPointerLocked && (
        <button
          type="button"
          onClick={() => pointerControlsRef.current?.lock()}
          className="absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-xl border border-sky-400/70 bg-slate-900/92 px-4 py-2.5 text-center shadow-2xl backdrop-blur cursor-pointer hover:bg-slate-800/95"
        >
          <div className="text-xs font-bold text-sky-400">
            First-Person Walk Paused — Click here to lock mouse &amp; walk
          </div>
          <div className="mt-0.5 text-[11px] text-slate-300">
            <b>W A S D</b> to walk • <b>Click / [E]</b> on a table to inspect
            guests • <b>[ESC]</b> to free cursor
          </div>
        </button>
      )}

      {/* Top-Left 3D Walkthrough Controls */}
      <div className="pointer-events-auto absolute left-3 top-3 z-20 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-700/60 bg-slate-950/80 p-1.5 backdrop-blur-md shadow-xl">
        <button
          type="button"
          onClick={() => {
            switchMode("orbit");
            flyTargetRef.current = new THREE.Vector3(0, 18, 22);
            flyLookAtRef.current = new THREE.Vector3(0, 0, 0);
            activeModeRef.current = "fly";
            setCameraMode("fly");
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
            cameraMode === "orbit" || cameraMode === "fly"
              ? "bg-amber-500 text-slate-950 shadow"
              : "bg-slate-900 text-slate-200 hover:bg-slate-800"
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          1. Bird&apos;s-Eye Orbit
        </button>

        <button
          type="button"
          onClick={() => switchMode("walk")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
            cameraMode === "walk"
              ? "bg-sky-500 text-slate-950 shadow"
              : "bg-slate-900 text-sky-200 hover:bg-slate-800 border border-sky-500/30"
          }`}
        >
          <Footprints className="h-3.5 w-3.5" />
          2. First-Person Walk (WASD)
        </button>

        <button
          type="button"
          onClick={() => switchMode("autowalk")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
            cameraMode === "autowalk"
              ? "bg-amber-500 text-slate-950 shadow"
              : "bg-slate-900 text-slate-200 hover:bg-slate-800"
          }`}
        >
          <Navigation className="h-3.5 w-3.5" />
          3. Auto-Walk Aisle
        </button>

        {tables.length > 0 && (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-cyan-200 border border-cyan-500/30">
            <MapPin className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
            <select
              aria-label="Fly to table"
              value={selectedTableId ?? ""}
              onChange={(e) => {
                if (e.target.value) flyToTable(e.target.value);
              }}
              className="bg-transparent text-[11px] font-semibold text-cyan-200 focus:outline-none cursor-pointer"
            >
              <option value="" className="bg-slate-900 text-slate-300">
                Fly to Table...
              </option>
              {tables.map((t) => (
                <option
                  key={t.table_id}
                  value={t.table_id}
                  className="bg-slate-900 text-slate-100"
                >
                  {t.table_id} {t.wheelchair_accessible ? "♿" : ""} • {t.zone}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="button"
          onClick={handleToggleAudio}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
            audioEnabled
              ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/40"
              : "bg-slate-900 text-slate-300 hover:bg-slate-800"
          }`}
        >
          {audioEnabled ? (
            <Volume2 className="h-3.5 w-3.5" />
          ) : (
            <VolumeX className="h-3.5 w-3.5" />
          )}
          {audioEnabled ? "Spatial Audio: ON" : "Spatial Audio"}
        </button>
      </div>
    </div>
  );
}
