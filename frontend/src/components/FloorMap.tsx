"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Accessibility,
  Box,
  Flame,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Radar,
  ShieldAlert,
  ThermometerSnowflake,
  Wind,
  X,
} from "lucide-react";
import { ThreeFloorMap } from "@/components/ThreeFloorMap";
import type { Guest, MovedGuest, Table, VenueMetadata } from "@/types/seating";

interface FloorMapProps {
  tables: Table[];
  guests: Guest[];
  venue?: VenueMetadata;
  movedGuests: MovedGuest[];
  isPreviewMode: boolean;
}

const TABLE_RADIUS = 23;
const SEAT_RING_RADIUS = TABLE_RADIUS + 9;
const UNITS_PER_METER = 100 / 3;

const DEFAULT_VENUE: VenueMetadata = {
  stage: { x: 500, y: 40, width: 220, height: 70 },
  heaters: [
    { id: "H1", x: 200, y: 90 },
    { id: "H2", x: 800, y: 90 },
  ],
  doors: [
    { id: "D1", x: 400, y: 700 },
    { id: "D2", x: 600, y: 700 },
  ],
  windows: [
    { id: "W1", x: 0, y: 350 },
    { id: "W2", x: 1000, y: 350 },
  ],
  wheelchair_aisles: [
    { id: "A1", x: 40, y: 205, width: 920, height: 75 },
    { id: "A2", x: 40, y: 520, width: 920, height: 75 },
  ],
  size: { width: 1000, height: 700, units_per_meter: UNITS_PER_METER },
};

function getGuestDotColor(guest: Guest): string {
  if (guest.needs_wheelchair) return "#22d3ee";
  if (guest.is_elderly) return "#fbbf24";
  if (guest.is_flexible) return "#34d399";
  return "#e7e5e4";
}

function getPlacementReason(guest: Guest, table: Table): string {
  const reasons: string[] = [];
  if (guest.needs_wheelchair && table.wheelchair_accessible) {
    reasons.push("Aisle-accessible table (2 slot-units)");
  }
  if (guest.is_elderly && table.draught_risk <= 0.35) {
    reasons.push("Protected from cold entrance draught");
  }
  if (guest.prefers_warmth && table.warmth_score >= 7.5) {
    reasons.push("Near heater warm zone");
  }
  if (guest.avoid_guest_ids.length > 0) {
    reasons.push("Separated >= 250u from conflict uncle");
  }
  if (guest.is_pinned) {
    reasons.push("VIP Pinned");
  }
  if (reasons.length === 0) {
    reasons.push("Family cohesion & hall balance");
  }
  return reasons.join(" • ");
}

export function FloorMap({
  tables,
  guests,
  venue = DEFAULT_VENUE,
  movedGuests,
  isPreviewMode,
}: FloorMapProps) {
  const [viewMode, setViewMode] = useState<"2d" | "3d">("3d");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [thermalView, setThermalView] = useState(false);
  const [uncleRadar, setUncleRadar] = useState(false);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  const tableMap = useMemo(() => {
    const map = new Map<string, Table>();
    for (const t of tables) map.set(t.table_id, t);
    return map;
  }, [tables]);

  const movedIdSet = useMemo(
    () => new Set(movedGuests.map((m) => m.guest_id)),
    [movedGuests]
  );

  const relationshipNotes = useMemo(() => {
    const names = new Map(guests.map(g => [g.guest_id, g.name]));
    const notes = new Map<string, Set<string>>();
    function add(id: string, note: string) {
      if (!notes.has(id)) notes.set(id, new Set());
      notes.get(id)?.add(note);
    }
    for (const g of guests) {
      for (const [kind, ids] of Object.entries(g.relationships ?? {})) {
        const label = kind.replace("_", " / ");
        const role = kind === "guardian" || kind === "caregiver" ? label + " for" : label;
        for (const id of ids) {
          add(g.guest_id, label + " - " + (names.get(id) ?? id));
          add(id, role + " - " + g.name);
        }
      }
    }
    return notes;
  }, [guests]);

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

  const guestPositions = useMemo(() => {
    const items: Array<{ guest: Guest; gx: number; gy: number }> = [];
    for (const [tableId, seated] of guestsByTable.entries()) {
      const table = tableMap.get(tableId);
      if (!table) continue;
      const count = seated.length;
      seated.forEach((guest, idx) => {
        const theta = (2 * Math.PI * idx) / Math.max(1, count) - Math.PI / 2;
        const gx = table.x + SEAT_RING_RADIUS * Math.cos(theta);
        const gy = table.y + SEAT_RING_RADIUS * Math.sin(theta);
        items.push({ guest, gx, gy });
      });
    }
    return items;
  }, [guestsByTable, tableMap]);

  const conflictLines = useMemo(() => {
    if (!uncleRadar) return [];
    const guestMap = new Map<string, Guest>();
    for (const g of guests) guestMap.set(g.guest_id, g);

    const seen = new Set<string>();
    const lines: Array<{
      key: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      safe: boolean;
      label: string;
    }> = [];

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
        const meters = (distUnits / UNITS_PER_METER).toFixed(1);
        const safe = t1.table_id !== t2.table_id && distUnits >= 250;

        lines.push({
          key,
          x1: t1.x,
          y1: t1.y,
          x2: t2.x,
          y2: t2.y,
          safe,
          label: `${meters}m — ${safe ? "SAFE" : "CONFLICT"}`,
        });
      }
    }
    return lines;
  }, [uncleRadar, guests, tableMap]);

  const selectedTable = selectedTableId
    ? tableMap.get(selectedTableId) ?? null
    : null;
  const selectedGuests = selectedTable
    ? guestsByTable.get(selectedTable.table_id) ?? []
    : [];
  const selectedUsedUnits = selectedGuests.reduce(
    (sum, g) => sum + g.seat_units,
    0
  );

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 flex flex-col bg-[#070b14]"
          : "relative flex flex-col overflow-hidden bg-[#0b0f19]"
      }
    >
      {/* Map Toolbar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-4">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)]/95 p-2 shadow-lg backdrop-blur">
          {/* 2D / 3D View Toggle */}
          <div className="inline-flex items-center rounded-xl border border-stone-700/80 bg-stone-900/90 p-0.5">
            <button
              type="button"
              onClick={() => {
                setViewMode("2d");
                setIsFullscreen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                viewMode === "2d"
                  ? "bg-amber-500 text-stone-950 shadow-[0_0_12px_rgba(245,158,11,0.3)]"
                  : "text-stone-300 hover:text-stone-100"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              2D View
            </button>
            <button
              type="button"
              onClick={() => setViewMode("3d")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                viewMode === "3d"
                  ? "bg-amber-500 text-stone-950 shadow-[0_0_12px_rgba(245,158,11,0.3)]"
                  : "text-stone-300 hover:text-stone-100"
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              3D View
            </button>
          </div>

          {viewMode === "3d" && (
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                isFullscreen
                  ? "bg-sky-500/20 border-sky-400/60 text-sky-200 shadow-[0_0_16px_rgba(56,189,248,0.2)]"
                  : "bg-stone-900/90 border-stone-700/80 text-stone-200 hover:bg-stone-800"
              }`}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  Exit Full World
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  Full 3D World
                </>
              )}
            </button>
          )}

          <details className="relative group"><summary className="cursor-pointer list-none rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-xs font-semibold">Layers {thermalView || uncleRadar ? "• active" : "⌄"}</summary><div className="absolute left-0 top-full z-30 mt-2 flex min-w-56 flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 shadow-xl">
          <button
            type="button"
            onClick={() => setThermalView((v) => !v)}
            aria-pressed={thermalView}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
              thermalView
                ? "bg-amber-500/20 border-amber-400/60 text-amber-200 shadow-[0_0_16px_rgba(245,158,11,0.2)]"
                : "bg-stone-900/90 border-stone-700/80 text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            }`}
          >
            <ThermometerSnowflake className="h-3.5 w-3.5" />
            Thermal / Draught View
          </button>

          <button
            type="button"
            onClick={() => setUncleRadar((v) => !v)}
            aria-pressed={uncleRadar}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
              uncleRadar
                ? "bg-rose-500/20 border-rose-400/60 text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.2)]"
                : "bg-stone-900/90 border-stone-700/80 text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            }`}
          >
            <Radar className="h-3.5 w-3.5" />
            Uncle Conflict Radar
          </button>
          </div></details>
        </div>

        {/* Legend */}
        <div className="pointer-events-auto hidden flex-wrap items-center gap-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface)]/95 px-3 py-2 text-[11px] text-stone-300 shadow-lg backdrop-blur xl:flex">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#fbbf24] shadow-[0_0_6px_rgba(251,191,36,0.6)]" />
            Elderly
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#22d3ee] shadow-[0_0_6px_rgba(34,211,238,0.6)]" />
            Wheelchair (2u)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-stone-200 ring-2 ring-rose-500" />
            Conflict Uncle
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#34d399]" />
            Flexible
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#e7e5e4]" />
            General
          </span>
        </div>
      </div>

      {/* 3D Walkthrough or 2D SVG Canvas */}
      <div
        className={`venue-canvas relative w-full bg-[#070a12] ${
          viewMode === "3d"
            ? isFullscreen
              ? "flex-1 min-h-0"
              : "h-[calc(100dvh-130px)] min-h-[520px]"
            : "p-2 sm:p-3"
        }`}
      >
        {viewMode === "3d" ? (
          <div className="h-full w-full overflow-hidden">
            <ThreeFloorMap
              tables={tables}
              guests={guests}
              venue={venue}
              movedGuests={movedGuests}
              isPreviewMode={isPreviewMode}
              thermalView={thermalView}
              uncleRadar={uncleRadar}
              selectedTableId={selectedTableId}
              onSelectTable={setSelectedTableId}
            />
          </div>
        ) : (
          <svg
            viewBox="0 0 1000 700"
            className="w-full h-auto block select-none max-sm:mt-16"
            role="img"
            aria-label={`Baithak ${tables.length}-table banquet floor map`}
          >
          <defs>
            <pattern
              id="hallDotGrid"
              width="24"
              height="24"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="12" cy="12" r="0.8" fill="#1e293b" opacity="0.65" />
            </pattern>
            <radialGradient id="stageGlow" cx="50%" cy="0%" r="70%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="heaterGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.48" />
              <stop offset="60%" stopColor="#d97706" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="coldGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Hall Floor & Subtle Blueprint Grid */}
          <rect
            x={8}
            y={8}
            width={984}
            height={684}
            rx={18}
            fill="#090d18"
            stroke="#292524"
            strokeWidth={2}
          />
          <rect
            x={10}
            y={10}
            width={980}
            height={680}
            rx={16}
            fill="url(#hallDotGrid)"
          />
          <ellipse cx={500} cy={45} rx={360} ry={130} fill="url(#stageGlow)" />

          {/* Wheelchair Wide Aisles */}
          {venue.wheelchair_aisles.map((aisle) => (
            <g key={aisle.id ?? `${aisle.x}-${aisle.y}`}>
              <rect
                x={aisle.x}
                y={aisle.y}
                width={aisle.width}
                height={aisle.height}
                rx={10}
                fill="#0d1526"
                fillOpacity={0.7}
                stroke="#06b6d4"
                strokeOpacity={0.28}
                strokeWidth={1.2}
                strokeDasharray="8 6"
              />
              <text
                x={aisle.x + 14}
                y={aisle.y + 18}
                fill="#22d3ee"
                fillOpacity={0.6}
                fontSize={9.5}
                fontWeight={600}
                letterSpacing={1.4}
              >
                WHEELCHAIR AISLE ({aisle.id})
              </text>
            </g>
          ))}

          {/* Stage / Mandap */}
          <g>
            <rect
              x={venue.stage.x - venue.stage.width / 2}
              y={10}
              width={venue.stage.width}
              height={54}
              rx={12}
              fill="#291206"
              fillOpacity={0.9}
              stroke="#f59e0b"
              strokeWidth={1.6}
            />
            <rect
              x={venue.stage.x - venue.stage.width / 2 + 4}
              y={14}
              width={venue.stage.width - 8}
              height={46}
              rx={9}
              fill="none"
              stroke="#fbbf24"
              strokeOpacity={0.35}
              strokeWidth={0.8}
            />
            <text
              x={venue.stage.x}
              y={42}
              textAnchor="middle"
              fill="#fef3c7"
              fontSize={13}
              fontWeight={700}
              letterSpacing={2.5}
            >
              STAGE / MANDAP
            </text>
          </g>

          {/* Heaters H1, H2 */}
          {venue.heaters.map((h) => (
            <g key={h.id}>
              <circle
                cx={h.x}
                cy={h.y}
                r={thermalView ? 165 : 95}
                fill="url(#heaterGlow)"
              />
              <circle
                cx={h.x}
                cy={h.y}
                r={15}
                fill="#451a03"
                stroke="#fbbf24"
                strokeWidth={1.5}
              />
              <text
                x={h.x}
                y={h.y + 4}
                textAnchor="middle"
                fill="#fef3c7"
                fontSize={10}
                fontWeight={700}
              >
                {h.id}
              </text>
            </g>
          ))}

          {/* Cold Doors D1, D2 */}
          {venue.doors.map((d) => (
            <g key={d.id}>
              {thermalView && (
                <circle cx={d.x} cy={d.y - 30} r={120} fill="url(#coldGlow)" />
              )}
              <rect
                x={d.x - 42}
                y={681}
                width={84}
                height={15}
                rx={5}
                fill="#082f49"
                stroke="#38bdf8"
                strokeWidth={1.4}
              />
              <text
                x={d.x}
                y={674}
                textAnchor="middle"
                fill="#7dd3fc"
                fontSize={9.5}
                fontWeight={700}
                letterSpacing={1}
              >
                COLD DOOR {d.id}
              </text>
              {thermalView && (
                <motion.path
                  d={`M ${d.x} 674 L ${d.x} 634 M ${d.x - 7} 644 L ${d.x} 634 L ${d.x + 7} 644`}
                  stroke="#38bdf8"
                  strokeWidth={2}
                  fill="none"
                  strokeLinecap="round"
                  initial={{ opacity: 0.3, y: 8 }}
                  animate={{ opacity: [0.3, 1, 0.3], y: [8, -6, 8] }}
                  transition={{ repeat: Infinity, duration: 2.2 }}
                />
              )}
            </g>
          ))}

          {/* Cold Windows W1, W2 */}
          {venue.windows.map((w) => {
            const isLeft = w.x < 500;
            const rectX = isLeft ? 4 : 986;
            const textX = isLeft ? 19 : 981;
            return (
              <g key={w.id}>
                {thermalView && (
                  <circle cx={w.x} cy={w.y} r={105} fill="url(#coldGlow)" />
                )}
                <rect
                  x={rectX}
                  y={w.y - 36}
                  width={10}
                  height={72}
                  rx={3}
                  fill="#082f49"
                  stroke="#38bdf8"
                  strokeWidth={1.2}
                />
                <text
                  x={textX}
                  y={w.y + 4}
                  textAnchor={isLeft ? "start" : "end"}
                  fill="#7dd3fc"
                  fontSize={9}
                  fontWeight={700}
                >
                  {w.id}
                </text>
              </g>
            );
          })}

          {/* 44 Round Tables */}
          {tables.map((table) => {
            const seated = guestsByTable.get(table.table_id) ?? [];
            const usedUnits = seated.reduce((acc, g) => acc + g.seat_units, 0);
            const isSelected = selectedTableId === table.table_id;

            let fill = "#161d2f";
            let stroke = table.wheelchair_accessible ? "#06b6d4" : "#44403c";

            if (thermalView) {
              if (table.warmth_score >= 7.5) {
                fill = "#78350f";
                stroke = "#fbbf24";
              } else if (table.draught_risk >= 0.45) {
                fill = "#0c4a6e";
                stroke = "#38bdf8";
              } else {
                fill = "#161d2f";
                stroke = "#57534e";
              }
            }

            return (
              <g
                key={table.table_id}
                onClick={() =>
                  setSelectedTableId((prev) =>
                    prev === table.table_id ? null : table.table_id
                  )
                }
                className="cursor-pointer group"
              >
                {table.wheelchair_accessible && !thermalView && (
                  <circle
                    cx={table.x}
                    cy={table.y}
                    r={TABLE_RADIUS + 3.5}
                    fill="none"
                    stroke="#22d3ee"
                    strokeOpacity={0.35}
                    strokeWidth={1.2}
                    strokeDasharray="3 3"
                  />
                )}

                <circle
                  cx={table.x}
                  cy={table.y}
                  r={TABLE_RADIUS}
                  fill={fill}
                  stroke={isSelected ? "#fbbf24" : stroke}
                  strokeWidth={isSelected ? 2.8 : 1.5}
                />

                {/* Subtle inner linen ring */}
                <circle
                  cx={table.x}
                  cy={table.y}
                  r={TABLE_RADIUS - 4}
                  fill="none"
                  stroke="#ffffff"
                  strokeOpacity={0.07}
                  strokeWidth={0.8}
                />

                <text
                  x={table.x}
                  y={table.y - 2}
                  textAnchor="middle"
                  fill="#fafaf9"
                  fontSize={9.5}
                  fontWeight={700}
                >
                  {table.table_id}
                </text>
                <text
                  x={table.x}
                  y={table.y + 10}
                  textAnchor="middle"
                  fill="#a8a29e"
                  fontSize={7.8}
                  fontWeight={500}
                >
                  {usedUnits}/{table.max_slot_units}u
                </text>
              </g>
            );
          })}

          {/* Uncle Conflict Radar Lines */}
          {uncleRadar &&
            conflictLines.map((line) => {
              const midX = (line.x1 + line.x2) / 2;
              const midY = (line.y1 + line.y2) / 2;
              return (
                <g key={line.key} pointerEvents="none">
                  <line
                    x1={line.x1}
                    y1={line.y1}
                    x2={line.x2}
                    y2={line.y2}
                    stroke={line.safe ? "#10b981" : "#ef4444"}
                    strokeWidth={2}
                    strokeDasharray="6 5"
                    strokeOpacity={0.85}
                  />
                  <rect
                    x={midX - 44}
                    y={midY - 10}
                    width={88}
                    height={20}
                    rx={10}
                    fill="#070a12"
                    stroke={line.safe ? "#10b981" : "#ef4444"}
                    strokeWidth={1.2}
                  />
                  <text
                    x={midX}
                    y={midY + 3.5}
                    textAnchor="middle"
                    fill={line.safe ? "#6ee7b7" : "#fca5a5"}
                    fontSize={9}
                    fontWeight={700}
                  >
                    {line.label}
                  </text>
                </g>
              );
            })}

          {/* Absolute-Positioned Guest Dots (<motion.circle> glides smoothly!) */}
          {guestPositions.map(({ guest, gx, gy }) => {
            const isMoved = isPreviewMode && movedIdSet.has(guest.guest_id);
            const hasConflict = guest.avoid_guest_ids.length > 0;
            const dotColor = getGuestDotColor(guest);

            return (
              <motion.circle
                key={guest.guest_id}
                initial={false}
                animate={{
                  cx: gx,
                  cy: gy,
                  r: guest.needs_wheelchair ? 5.2 : isMoved ? 5 : 4,
                }}
                transition={{ type: "spring", stiffness: 120, damping: 18 }}
                fill={dotColor}
                stroke={
                  isMoved
                    ? "#ffffff"
                    : hasConflict
                    ? "#ef4444"
                    : "#070a12"
                }
                strokeWidth={isMoved ? 2 : hasConflict ? 1.8 : 0.9}
                className="pointer-events-none"
              >
                <title>
                  {guest.name} ({guest.current_table_id})
                </title>
              </motion.circle>
            );
          })}
          </svg>
        )}

        {/* Bottom hint */}
        {!selectedTable && (
          <div className="pointer-events-none absolute bottom-5 left-6 rounded-full bg-stone-950/80 border border-stone-800/80 px-3 py-1 text-[10px] text-stone-400 backdrop-blur">
            Click any table to inspect seated guests, warmth &amp; draught score
          </div>
        )}

        {/* Clickable Table Inspector Drawer */}
        {selectedTable && (
          <div className="absolute right-5 top-5 z-30 max-h-[90%] overflow-auto w-80 max-w-[calc(100%-2.5rem)] rounded-2xl border border-amber-500/30 bg-[#0b0f1a]/95 backdrop-blur-xl p-4 shadow-[0_20px_50px_rgba(0,0,0,0.75)]">
            <div className="flex items-start justify-between gap-2 border-b border-stone-800 pb-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-stone-50">
                    {selectedTable.label}{" "}
                    <span className="font-mono text-amber-300">
                      ({selectedTable.table_id})
                    </span>
                  </h3>
                  {selectedTable.wheelchair_accessible && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-200 border border-cyan-500/30">
                      <Accessibility className="h-3 w-3" />
                      Max {selectedTable.max_wheelchairs} WC
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  Zone: <span className="text-stone-200">{selectedTable.zone}</span> •{" "}
                  <span className="font-mono">
                    {selectedUsedUnits}/{selectedTable.max_slot_units}
                  </span>{" "}
                  slot-units
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTableId(null)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 cursor-pointer"
                aria-label="Close table inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-stone-950/75 border border-stone-800/80 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-stone-400">
                  <Flame className="h-3 w-3 text-amber-400" />
                  Warmth Score
                </div>
                <div className="mt-0.5 font-semibold font-mono text-amber-300">
                  {selectedTable.warmth_score.toFixed(1)} / 10
                </div>
              </div>
              <div className="rounded-xl bg-stone-950/75 border border-stone-800/80 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-stone-400">
                  <Wind className="h-3 w-3 text-sky-400" />
                  Draught Risk
                </div>
                <div className="mt-0.5 font-semibold font-mono text-sky-300">
                  {Math.round(selectedTable.draught_risk * 100)}%
                </div>
              </div>
            </div>

            <div className="mt-3">
              <div className="text-[10px] font-semibold uppercase tracking-widest text-stone-400 mb-1.5">
                Seated Guests ({selectedGuests.length})
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                {selectedGuests.length === 0 ? (
                  <p className="text-xs text-stone-500 italic">
                    No guests seated at this table.
                  </p>
                ) : (
                  selectedGuests.map((g) => (
                    <div
                      key={g.guest_id}
                      className="rounded-xl bg-stone-950/85 border border-stone-800/80 px-2.5 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium text-stone-100 truncate">
                          {g.name}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {g.needs_wheelchair && (
                            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                              WC 2u
                            </span>
                          )}
                          {g.is_elderly && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                              Elderly
                            </span>
                          )}
                          {g.avoid_guest_ids.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200">
                              <ShieldAlert className="h-2.5 w-2.5" />
                              Uncle
                            </span>
                          )}
                          {g.is_flexible && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">
                              Flex
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 text-[10px] text-stone-400">
                        {getPlacementReason(g, selectedTable)}
                        {g.family_tags && <p className="capitalize">{[g.family_tags.side, g.family_tags.branch].filter(Boolean).join(" / ")}</p>}
                        {Array.from(relationshipNotes.get(g.guest_id) ?? []).map(note => (
                          <p key={note} className="text-amber-200">{note}</p>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
