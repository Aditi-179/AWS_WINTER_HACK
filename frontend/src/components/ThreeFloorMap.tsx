"use client";

import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, type ThreeEvent, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { CanvasTexture, PCFShadowMap, type Group } from "three";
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

const UNIT_SCALE = 1;
const SEAT_RING_RADIUS = 34;

function toWorld(x: number, y: number): [number, number, number] {
  return [x - 500, 14, y - 350];
}

function guestColor(guest: Guest): string {
  if (guest.needs_wheelchair) return "#22d3ee";
  if (guest.is_elderly) return "#fbbf24";
  if (guest.is_flexible) return "#34d399";
  if (guest.avoid_guest_ids.length > 0) return "#fb7185";
  return "#e7e5e4";
}

function GuestToken({
  guest,
  position,
  isMoved,
}: {
  guest: Guest;
  position: [number, number, number];
  isMoved: boolean;
}) {
  const ref = useRef<Group>(null);

  useFrame((_, delta) => {
    if (!ref.current) return;
    const speed = 1 - Math.pow(0.001, delta);
    ref.current.position.x += (position[0] - ref.current.position.x) * speed;
    ref.current.position.y += (position[1] - ref.current.position.y) * speed;
    ref.current.position.z += (position[2] - ref.current.position.z) * speed;
  });

  return (
    <group ref={ref} position={[position[0], position[1], position[2]]}>
      {isMoved && (
        <mesh position={[0, 1.5, 0]}>
          <sphereGeometry args={[7.8, 24, 24]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.28} />
        </mesh>
      )}
      <mesh castShadow>
        <sphereGeometry args={[guest.needs_wheelchair ? 6 : 5.2, 24, 24]} />
        <meshStandardMaterial
          color={guestColor(guest)}
          emissive={guestColor(guest)}
          emissiveIntensity={isMoved ? 0.8 : 0.18}
          roughness={0.38}
        />
      </mesh>
      {guest.avoid_guest_ids.length > 0 && (
        <mesh position={[0, 0, 0]}>
          <torusGeometry args={[7.2, 0.9, 8, 28]} />
          <meshBasicMaterial color="#ef4444" />
        </mesh>
      )}
    </group>
  );
}

function BillboardBadge({
  primary,
  secondary,
  borderColor = "#57534e",
  bgColor = "#090d18",
  primaryColor = "#f5f5f4",
  secondaryColor = "#fcd34d",
  position,
  scale = [42, 22, 1],
  onClick,
}: {
  primary: string;
  secondary?: string;
  borderColor?: string;
  bgColor?: string;
  primaryColor?: string;
  secondaryColor?: string;
  position: [number, number, number];
  scale?: [number, number, number];
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 192;
    canvas.height = secondary ? 96 : 64;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const w = canvas.width;
      const h = canvas.height;
      const r = 18;
      ctx.fillStyle = bgColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(4, 4, w - 8, h - 8, r);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = primaryColor;
      ctx.font = "bold 28px monospace";
      ctx.fillText(primary, w / 2, secondary ? h * 0.36 : h / 2);

      if (secondary) {
        ctx.fillStyle = secondaryColor;
        ctx.font = "600 22px monospace";
        ctx.fillText(secondary, w / 2, h * 0.72);
      }
    }
    const tex = new CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, [bgColor, borderColor, primary, primaryColor, secondary, secondaryColor]);

  useEffect(() => {
    return () => texture.dispose();
  }, [texture]);

  return (
    <sprite position={position} scale={scale} onClick={onClick}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

function TableObject({
  table,
  guests,
  selected,
  thermalView,
  onSelect,
}: {
  table: Table;
  guests: Guest[];
  selected: boolean;
  thermalView: boolean;
  onSelect: () => void;
}) {
  const [x, , z] = toWorld(table.x, table.y);
  const usedUnits = guests.reduce((sum, guest) => sum + guest.seat_units, 0);

  let tabletop = "#1b2438";
  let edge = table.wheelchair_accessible ? "#22d3ee" : "#57534e";
  if (thermalView) {
    if (table.warmth_score >= 7.5) {
      tabletop = "#78350f";
      edge = "#fbbf24";
    } else if (table.draught_risk >= 0.45) {
      tabletop = "#0c4a6e";
      edge = "#38bdf8";
    } else {
      tabletop = "#1b2438";
      edge = "#57534e";
    }
  }

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    onSelect();
  };

  return (
    <group position={[x, 0, z]} onClick={handleClick}>
      {table.wheelchair_accessible && (
        <mesh position={[0, 0.8, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[31, 35, 48]} />
          <meshBasicMaterial
            color="#22d3ee"
            transparent
            opacity={thermalView ? 0.18 : 0.5}
            side={2}
          />
        </mesh>
      )}
      {selected && (
        <mesh position={[0, 1, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[36, 40, 48]} />
          <meshBasicMaterial color="#fbbf24" side={2} />
        </mesh>
      )}
      <mesh position={[0, 12, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[30, 32, 14, 48]} />
        <meshStandardMaterial
          color={tabletop}
          emissive={selected ? "#6b4b10" : "#000000"}
          emissiveIntensity={selected ? 0.35 : 0}
          metalness={0.15}
          roughness={0.62}
        />
      </mesh>
      <mesh position={[0, 4, 0]} castShadow>
        <cylinderGeometry args={[5.5, 8, 10, 32]} />
        <meshStandardMaterial color="#292524" roughness={0.7} />
      </mesh>
      <mesh position={[0, 19.3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[26, 29, 48]} />
        <meshBasicMaterial color={edge} transparent opacity={0.95} side={2} />
      </mesh>
      <BillboardBadge
        primary={table.table_id}
        secondary={`${usedUnits}/${table.max_slot_units}u`}
        borderColor={selected ? "#fbbf24" : "#57534e"}
        position={[0, 34, 0]}
        scale={[38, 19, 1]}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
      />
    </group>
  );
}

function Scene({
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
  const guestsByTable = useMemo(() => {
    const grouped = new Map<string, Guest[]>();
    for (const guest of guests) {
      if (!guest.current_table_id) continue;
      const seated = grouped.get(guest.current_table_id) ?? [];
      seated.push(guest);
      grouped.set(guest.current_table_id, seated);
    }
    for (const seated of grouped.values()) {
      seated.sort((a, b) => a.guest_id.localeCompare(b.guest_id));
    }
    return grouped;
  }, [guests]);

  const tableMap = useMemo(
    () => new Map(tables.map((table) => [table.table_id, table])),
    [tables]
  );

  const movedIdSet = useMemo(
    () => new Set(movedGuests.map((guest) => guest.guest_id)),
    [movedGuests]
  );

  const conflictLines = useMemo(() => {
    if (!uncleRadar) return [];
    const guestMap = new Map(guests.map((guest) => [guest.guest_id, guest]));
    const seen = new Set<string>();
    const lines: Array<{
      key: string;
      start: [number, number, number];
      end: [number, number, number];
      safe: boolean;
      label: string;
      midpoint: [number, number, number];
    }> = [];

    for (const guest of guests) {
      for (const otherId of guest.avoid_guest_ids) {
        const key =
          guest.guest_id < otherId
            ? `${guest.guest_id}:${otherId}`
            : `${otherId}:${guest.guest_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const other = guestMap.get(otherId);
        if (!guest.current_table_id || !other?.current_table_id) continue;
        const first = tableMap.get(guest.current_table_id);
        const second = tableMap.get(other.current_table_id);
        if (!first || !second) continue;
        const distance = Math.hypot(first.x - second.x, first.y - second.y);
        const safe = first.table_id !== second.table_id && distance >= 250;
        const start = toWorld(first.x, first.y);
        const end = toWorld(second.x, second.y);
        lines.push({
          key,
          start,
          end,
          safe,
          label: `${(distance / (100 / 3)).toFixed(1)}m - ${safe ? "SAFE" : "CONFLICT"}`,
          midpoint: [
            (start[0] + end[0]) / 2,
            38,
            (start[2] + end[2]) / 2,
          ],
        });
      }
    }
    return lines;
  }, [guests, tableMap, uncleRadar]);

  return (
    <>
      <color attach="background" args={["#070a12"]} />
      <fog attach="fog" args={["#070a12", 900, 1250]} />
      <ambientLight intensity={1.15} />
      <hemisphereLight args={["#fde68a", "#0f172a", 1.1]} />
      <directionalLight
        position={[180, 420, 220]}
        intensity={2}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
      />
      <pointLight position={[-300, 180, -260]} intensity={900} distance={900} color="#f59e0b" />
      <pointLight position={[300, 180, -260]} intensity={900} distance={900} color="#f59e0b" />

      <mesh position={[0, -5, 0]} receiveShadow>
        <boxGeometry args={[1000, 8, 700]} />
        <meshStandardMaterial color="#0a1020" roughness={0.88} metalness={0.08} />
      </mesh>
      <gridHelper args={[1000, 40, "#334155", "#1e293b"]} position={[0, 0, 0]} />

      {venue.wheelchair_aisles.map((aisle) => {
        const [x, , z] = toWorld(aisle.x + aisle.width / 2, aisle.y + aisle.height / 2);
        return (
          <mesh key={aisle.id ?? `${aisle.x}-${aisle.y}`} position={[x, 1, z]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[aisle.width, aisle.height]} />
            <meshBasicMaterial color="#0891b2" transparent opacity={0.08} side={2} />
          </mesh>
        );
      })}

      <group>
        <mesh position={[0, 34, -350 + 40]} castShadow>
          <boxGeometry args={[220, 68, 90]} />
          <meshStandardMaterial color="#32170a" emissive="#8a4a12" emissiveIntensity={0.18} roughness={0.5} />
        </mesh>
        <mesh position={[0, 71, -350 + 40]}>
          <boxGeometry args={[205, 4, 76]} />
          <meshBasicMaterial color="#fbbf24" />
        </mesh>
      </group>

      {venue.heaters.map((heater) => {
        const [x, , z] = toWorld(heater.x, heater.y);
        return (
          <group key={heater.id} position={[x, 0, z]}>
            {thermalView && (
              <mesh position={[0, 3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[72, 150, 48]} />
                <meshBasicMaterial color="#f59e0b" transparent opacity={0.12} side={2} />
              </mesh>
            )}
            <mesh position={[0, 13, 0]} castShadow>
              <cylinderGeometry args={[16, 16, 26, 32]} />
              <meshStandardMaterial color="#451a03" emissive="#f59e0b" emissiveIntensity={0.55} />
            </mesh>
          </group>
        );
      })}

      {venue.doors.map((door) => {
        const [x, , z] = toWorld(door.x, door.y);
        return (
          <mesh key={door.id} position={[x, 10, z]} castShadow>
            <boxGeometry args={[84, 20, 12]} />
            <meshStandardMaterial
              color="#082f49"
              emissive="#38bdf8"
              emissiveIntensity={thermalView ? 0.55 : 0.18}
            />
          </mesh>
        );
      })}

      {tables.map((table) => (
        <TableObject
          key={table.table_id}
          table={table}
          guests={guestsByTable.get(table.table_id) ?? []}
          selected={selectedTableId === table.table_id}
          thermalView={thermalView}
          onSelect={() =>
            onSelectTable(selectedTableId === table.table_id ? null : table.table_id)
          }
        />
      ))}

      {guests.map((guest) => {
        if (!guest.current_table_id) return null;
        const table = tableMap.get(guest.current_table_id);
        if (!table) return null;
        const seated = guestsByTable.get(table.table_id) ?? [];
        const index = seated.findIndex((item) => item.guest_id === guest.guest_id);
        const theta = (2 * Math.PI * index) / Math.max(1, seated.length) - Math.PI / 2;
        const [tableX, , tableZ] = toWorld(table.x, table.y);
        const position: [number, number, number] = [
          tableX + SEAT_RING_RADIUS * Math.cos(theta),
          28,
          tableZ + SEAT_RING_RADIUS * Math.sin(theta),
        ];
        return (
          <GuestToken
            key={guest.guest_id}
            guest={guest}
            position={position}
            isMoved={isPreviewMode && movedIdSet.has(guest.guest_id)}
          />
        );
      })}

      {conflictLines.map((line) => (
        <group key={line.key}>
          <Line
            points={[line.start, line.end]}
            color={line.safe ? "#10b981" : "#ef4444"}
            lineWidth={2}
            dashed
            dashSize={12}
            gapSize={8}
          />
          <BillboardBadge
            primary={line.label}
            bgColor={line.safe ? "#022c22" : "#4c0519"}
            borderColor={line.safe ? "#10b981" : "#ef4444"}
            primaryColor={line.safe ? "#a7f3d0" : "#fecdd3"}
            position={line.midpoint}
            scale={[92, 22, 1]}
          />
        </group>
      ))}

      <OrbitControls
        makeDefault
        target={[0, 0, 0]}
        minDistance={500}
        maxDistance={1200}
        minPolarAngle={0.25}
        maxPolarAngle={Math.PI / 2.05}
        enablePan
        dampingFactor={0.07}
      />
    </>
  );
}

export function ThreeFloorMap(props: ThreeFloorMapProps) {
  return (
    <Canvas
      shadows={{ type: PCFShadowMap }}
      dpr={[1, 1.75]}
      camera={{ position: [0, 720, 720], fov: 42, near: 1, far: 1800 }}
      gl={{ antialias: true, alpha: false }}
      onPointerMissed={() => props.onSelectTable(null)}
    >
      <Scene {...props} />
    </Canvas>
  );
}
