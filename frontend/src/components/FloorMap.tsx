"use client";

import React, { useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Accessibility,
  Box, ChevronDown,
  Flame,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  ZoomIn, ZoomOut, Radar,
  ShieldAlert,
  ThermometerSnowflake,
  Wind,
  X,
} from "lucide-react";
import { OverheadDefs, OverheadSeat } from "./OverheadVenue";
import { venueTheme as C } from "./venueTheme";
import { ThreeFloorMap } from "@/components/ThreeFloorMap";
import { checkMove, explainSeat, riskLimit, warmTarget } from "@/lib/climate";
import { seatingSetup, tablePlaces, layoutActiveTables, tableUsage } from "@/lib/roster";
import type { Guest, MovedGuest, Table, VenueMetadata } from "@/types/seating";

interface FloorMapProps {
  previousPlan?: { tables: Table[]; guests: Guest[] };
  climatePreview?: boolean;
  tables: Table[];
  guests: Guest[];
  venue?: VenueMetadata;
  movedGuests: MovedGuest[];
  isPreviewMode: boolean;
}

const TABLE_RADIUS = 23;
const SEAT_RING_RADIUS = TABLE_RADIUS + 9;
const UNITS_PER_METER = 100 / 3;

export const DEFAULT_VENUE: VenueMetadata = {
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


function SeatExplanation({ guest, table, guests, tables, counts, reason }: {
  guest: Guest;
  table: Table;
  guests: Guest[];
  tables: Map<string, Table>;
  counts: Map<string, number>;
  reason?: string;
}) {
  const [choice, setChoice] = useState("");
  const target = tables.get(choice);
  const blocked = target && checkMove(guest, target, guests, tables);
  return (
    <details className="seat-evidence">
      <summary>Why this seat?</summary>
      {explainSeat(guest, table, guests, tables).map((note, index) => <p key={index}>{note}</p>)}
      {reason && <p>{reason}</p>}
      <label>
        Check a move for {guest.name} alone
        <select value={choice} onChange={e => setChoice(e.target.value)}>
          <option value="">Compare another table</option>
          {Array.from(tables.values()).filter(t => t !== table).map(t =>
            <option key={t.table_id} value={t.table_id}>{t.label}{!counts.has(t.table_id) && " · in reserve"}</option>)}
        </select>
      </label>
      {target && blocked && <p role="status">
        {blocked.length ? blocked.join(" ") : "Fits with everyone else in place."}{" "}
        Warmth {target.warmth_score}/10 · Draught risk {Math.round(target.draught_risk * 100)}%.
      </p>}
    </details>
  );
}

export function FloorMap({
  previousPlan,
  climatePreview = false,
  tables,
  guests,
  venue = DEFAULT_VENUE,
  movedGuests,
  isPreviewMode,
}: FloorMapProps) {
  const [viewMode, setViewMode] = useState<"2d" | "3d">(isPreviewMode || climatePreview ? "2d" : "3d");
  const [replay, setReplay] = useState(0);
  const [zoom, setZoom] = useState(1);
  const viewport = React.useRef<HTMLDivElement>(null);
  const center = React.useRef({ x: 0.5, y: 0.5 });
  function changeZoom(next: number) {
    const el = viewport.current;
    if (!el) return;
    center.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    };
    setZoom(next);
  }
  React.useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    el.scrollLeft = center.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [zoom, viewMode]);
  const reduceMotion = useReducedMotion();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const fullscreenButton = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (!isFullscreen) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsFullscreen(false);
        fullscreenButton.current?.focus();
      }
    };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [isFullscreen]);
  const [thermalView, setThermalView] = useState(climatePreview);
  const [uncleRadar, setUncleRadar] = useState(false);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  const { active: occupied, counts } = useMemo(() => tableUsage(tables, guests), [tables, guests]);
  const active = useMemo(() => layoutActiveTables(tables, occupied), [tables, occupied]);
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
    const people = new Map(guests.map(g => [g.guest_id, g]));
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
          const other = people.get(id);
          add(g.guest_id, label + " · " + (other?.name ?? id) + " · " + (other?.current_table_id ?? "unseated"));
          add(id, role + " · " + g.name + " · " + (g.current_table_id ?? "unseated"));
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

  const overhead = useMemo(() => {
    let spacing = 82;
    for (const t of active) {
      for (const other of active) {
        if (t !== other) spacing = Math.min(spacing, Math.hypot(t.x-other.x,t.y-other.y));
      }
    }
    const scale = Math.min(1, spacing / 82);
    const settings = active.map(table => {
      const guests = guestsByTable.get(table.table_id) ?? [];
      const places = tablePlaces(table, guests);
      const seatScale = Math.min(1, 11 / table.max_slot_units);
      return {table, guests, places, seatScale};
    });
    return {scale,settings};
  },[active,guestsByTable]);

  const origins = useMemo(() => {
    const seats = new Map<string, { x: number; y: number }>();
    if (!previousPlan) return seats;
    const grouped = new Map<string, Guest[]>();
    for (const guest of previousPlan.guests) {
      if (!guest.current_table_id) continue;
      const group = grouped.get(guest.current_table_id) ?? [];
      group.push(guest);
      grouped.set(guest.current_table_id, group);
    }
    let spacing = 82;
    const previousTables = layoutActiveTables(previousPlan.tables, tableUsage(previousPlan.tables, previousPlan.guests).active);
    for (const a of previousTables) for (const b of previousTables) {
      if (a !== b) spacing = Math.min(spacing, Math.hypot(a.x-b.x, a.y-b.y));
    }
    const radius = SEAT_RING_RADIUS * spacing / 82;
    for (const table of previousTables) {
      const group = grouped.get(table.table_id) ?? [];
      group.sort((a,b) => a.guest_id.localeCompare(b.guest_id));
      for (const {guest,angle} of tablePlaces(table, group)) {
        if (guest) seats.set(guest.guest_id, {
          x: table.x + radius * Math.cos(angle), y: table.y + radius * Math.sin(angle),
        });
      }
    }
    return seats;
  }, [previousPlan]);

  const conflictLines = useMemo(() => {
    if (!uncleRadar) return [];
    const guestMap = new Map<string, Guest>();
    for (const g of guests) guestMap.set(g.guest_id, g);

    const positions = new Map(active.map(t => [t.table_id, t]));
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
          x1: positions.get(t1.table_id)!.x,
          y1: positions.get(t1.table_id)!.y,
          x2: positions.get(t2.table_id)!.x,
          y2: positions.get(t2.table_id)!.y,
          safe,
          label: `${meters}m — ${safe ? "SAFE" : "CONFLICT"}`,
        });
      }
    }
    return lines;
  }, [uncleRadar, guests, tableMap, active]);

  const selectedTable = selectedTableId && counts.has(selectedTableId)
    ? tableMap.get(selectedTableId) ?? null
    : null;
  const selectedGuests = selectedTable
    ? guestsByTable.get(selectedTable.table_id) ?? []
    : [];
  const setup = seatingSetup(selectedTable ? [selectedTable] : [], selectedGuests);
  const selectedUsedUnits = selectedGuests.reduce(
    (sum, g) => sum + g.seat_units,
    0
  );

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 flex flex-col bg-[var(--surface)]"
          : "plan-map relative flex flex-col overflow-hidden bg-[var(--surface)]"
      }
    >
      {/* Map Toolbar */}
      <div className="map-strip relative z-20">
        <div className="map-tools pointer-events-auto flex items-center gap-1 max-sm:[&_button]:px-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)]/95 p-2 shadow-lg backdrop-blur">
          {/* Map mode */}
          {isPreviewMode && viewMode === "2d" && (movedGuests.length ? (
            <button type="button" disabled={!!reduceMotion} onClick={() => setReplay(n => n + 1)}>
              Replay seating
            </button>
          ) : <span className="px-2 text-xs">No guests changed tables</span>)}
          <div className="inline-flex items-center rounded-xl border border-stone-700/80 bg-stone-900/90 p-0.5">
            <button
              type="button"
              aria-label="2D View"
              aria-pressed={viewMode === "2d"}
              onClick={() => {
                setViewMode("2d");
                setIsFullscreen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                viewMode === "2d"
                  ? "bg-[var(--wine)] text-[var(--surface)]"
                  : "text-stone-300 hover:text-stone-100"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              2D<span className="max-sm:sr-only"> View</span>
            </button>
            <button
              type="button"
              aria-label="3D View"
              aria-pressed={viewMode === "3d"}
              onClick={() => setViewMode("3d")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                viewMode === "3d"
                  ? "bg-[var(--wine)] text-[var(--surface)]"
                  : "text-stone-300 hover:text-stone-100"
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              3D<span className="max-sm:sr-only"> View</span>
            </button>
          </div>

          {viewMode === "3d" && (
            <button
              type="button"
              ref={fullscreenButton}
              onClick={() => setIsFullscreen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                isFullscreen
                  ? "bg-[var(--wine)] border-[var(--wine)] text-white"
                  : "bg-stone-900/90 border-stone-700/80 text-stone-200 hover:bg-stone-800"
              }`}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="max-sm:sr-only">Exit full screen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="max-sm:sr-only">Full screen</span>
                </>
              )}
            </button>
          )}

          <details className="relative group"><summary className="cursor-pointer list-none rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-xs font-semibold">Layers {thermalView || uncleRadar ? "on" : ""} <ChevronDown size={15} aria-hidden /></summary><div className="absolute right-0 top-full z-30 mt-2 flex min-w-56 flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 shadow-xl">
          <button
            type="button"
            onClick={() => setThermalView((v) => !v)}
            aria-pressed={thermalView}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
              thermalView
                ? "bg-amber-500/20 border-amber-400/60 text-[var(--wine)] shadow-[0_0_16px_rgba(245,158,11,0.2)]"
                : "bg-stone-900/90 border-stone-700/80 text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            }`}
          >
            <ThermometerSnowflake className="h-3.5 w-3.5" />
            Warmth and draughts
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
            Guest conflicts
          </button>
          </div></details>
        </div>

        {/* Legend */}
        <div className="map-key" role="group" aria-label="Guest legend">
          {thermalView && <>
            <span><b style={{backgroundColor:C.thermalWarm}} className="inline-block size-3 rounded-full" /> Warm</span>
            <span><b style={{backgroundColor:C.thermalCool}} className="inline-block size-3 rounded-full" /> Draught</span>
          </>}
          <span className="inline-flex items-center gap-1.5">
            <span style={{backgroundColor:C.guestElderly}} className="h-2.5 w-2.5 rounded-full border border-black/25" />
            Elderly
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span style={{backgroundColor:C.guestWheelchair}} className="h-2.5 w-2.5 rounded-full border border-black/25" />
            Wheelchair (2 units)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-stone-200 ring-2 ring-rose-500" />
            Guest conflict
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span style={{backgroundColor:C.guestFlexible}} className="h-2.5 w-2.5 rounded-full border border-black/25" />
            Flexible
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span style={{backgroundColor:C.guestGeneral}} className="h-2.5 w-2.5 rounded-full border border-black/25" />
            General
          </span>
        </div>
      </div>

      {/* 3D Walkthrough or 2D SVG Canvas */}
      <div
        style={{backgroundColor:C.canvasBackdrop}}
        className={`venue-canvas relative w-full ${
          viewMode === "3d"
            ? isFullscreen
              ? "flex-1 min-h-0"
              : "flex-1 min-h-[520px]"
            : "flex-1 min-h-0 p-2 sm:p-3"
        }`}
      >
        {viewMode === "3d" ? (
          <div className="h-full w-full overflow-hidden">
            <ThreeFloorMap
              tables={active}
              layoutTables={active}
              guests={guests}
              venue={venue}
              movedGuests={movedGuests}
              isPreviewMode={isPreviewMode}
              thermalView={thermalView}
              uncleRadar={uncleRadar}
              selectedTableId={selectedTable?.table_id ?? null}
              onSelectTable={setSelectedTableId}
            />
          </div>
        ) : (
          <>
          <div className="zoom-tools absolute bottom-3 right-3 z-10 flex">
            <button aria-label="Zoom out" className="px-3 disabled:opacity-40" disabled={zoom===1} onClick={()=>changeZoom(zoom-.5)}><ZoomOut size={17}/></button>
            <button aria-label="Fit venue" className="px-2 text-xs font-semibold" onClick={()=>changeZoom(1)}>{zoom===1?"Fit":Math.round(zoom*100)+"% · Fit"}</button>
            <button aria-label="Zoom in" className="px-3 disabled:opacity-40" disabled={zoom===4} onClick={()=>changeZoom(zoom+.5)}><ZoomIn size={17}/></button>
          </div>
          <div ref={viewport} className="h-full overflow-auto">
          <svg style={{width:zoom*100+"%",height:zoom*100+"%"}}
            viewBox="0 0 1000 700"
            className="block select-none"
            role="group"
            aria-label={`Baithak banquet floor map, ${active.length} of ${tables.length} tables in use`}
          >
          <defs>
            <OverheadDefs />
            <pattern id="parquet" width="128" height="24" patternUnits="userSpaceOnUse">
              <rect width="128" height="12" fill={C.woodLight} />
              <rect x="64" width="64" height="12" fill={C.woodAlt} />
              <path d="M0 0H128 M0 12H128 M64 0V12 M24 12V24 M88 12V24" stroke={C.woodSeam} strokeWidth="0.8"/>
            </pattern>
            <radialGradient id="stageGlow" cx="50%" cy="0%" r="70%">
              <stop offset="0%" stopColor={C.amber} stopOpacity="0.22" />
              <stop offset="100%" stopColor={C.amber} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="heaterGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={C.amber} stopOpacity="0.48" />
              <stop offset="60%" stopColor="#d97706" stopOpacity="0.14" />
              <stop offset="100%" stopColor={C.amber} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="coldGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={C.guestWheelchair} stopOpacity="0.38" />
              <stop offset="100%" stopColor={C.guestWheelchair} stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Timber flooring */}
          <rect
            x={8}
            y={8}
            width={984}
            height={684}
            rx={18}
            fill={C.wood}
            stroke={C.darkWood}
            strokeWidth={2}
          />
          <rect
            x={10}
            y={10}
            width={980}
            height={680}
            rx={16}
            fill="url(#parquet)" opacity={0.42}
          />
          <ellipse cx={500} cy={45} rx={360} ry={130} fill="url(#stageGlow)" />

          <rect x="388" y="240" width="224" height="220" fill="url(#marbleTiles)" stroke={C.gold} strokeWidth="2" />
          <g transform="translate(500 350)" opacity=".65">
            {Array.from({length:12},(_,i)=><ellipse key={i} transform={`rotate(${i*30})`} cy="-13" rx="5" ry="14" fill="none" stroke={C.gold}/>)}
          </g>
          {/* Wheelchair Wide Aisles */}
          {venue.wheelchair_aisles.map((aisle) => (
            <g key={aisle.id ?? `${aisle.x}-${aisle.y}`}>
              <rect
                x={aisle.x}
                y={aisle.y}
                width={aisle.width}
                height={aisle.height}
                rx={10}
                fill={C.windowGlass}
                fillOpacity={0.38}
                stroke={C.teal}
                strokeOpacity={0.28}
                strokeWidth={1.2}
                strokeDasharray="8 6"
              />
              <text
                x={aisle.x + 14}
                y={aisle.y + 18}
                fill="#205451"
                fillOpacity={1}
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
              fill={C.darkWood}
              fillOpacity={0.9}
              stroke={C.amber}
              strokeWidth={1.6}
            />
            <rect
              x={venue.stage.x - venue.stage.width / 2 + 4}
              y={14}
              width={venue.stage.width - 8}
              height={46}
              rx={9}
              fill="none"
              stroke={C.gold}
              strokeOpacity={0.9}
              strokeWidth={0.8}
            />
            <text
              x={venue.stage.x}
              y={42}
              textAnchor="middle"
              fill={C.linenHighlight}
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
                opacity={(venue.climate?.[h.id] ?? 100) / 100}
              />
              <circle
                cx={h.x}
                cy={h.y}
                r={15}
                fill={C.darkWood}
                stroke={C.gold}
                strokeWidth={1.5}
              />
              <text
                x={h.x}
                y={h.y + 4}
                textAnchor="middle"
                fill={C.linenHighlight}
                fontSize={10}
                fontWeight={700}
              >
                {h.id}{venue.climate?.[h.id] === 0 && " off"}
              </text>
            </g>
          ))}

          {/* Cold Doors D1, D2 */}
          {venue.doors.map((d) => (
            <g key={d.id}>
              {thermalView && (
                <circle cx={d.x} cy={d.y - 30} r={1.2 * (venue.climate?.[d.id] ?? 100)} fill="url(#coldGlow)" />
              )}
              <rect
                x={d.x - 42}
                y={681}
                width={84}
                height={15}
                rx={5}
                fill={C.windowGlass}
                stroke={C.guestWheelchair}
                strokeWidth={1.4}
              />
              <text
                x={d.x}
                y={674}
                textAnchor="middle"
                fill={C.wall}
                fontSize={12}
                fontWeight={700}
                letterSpacing={1}
              >
                DOOR {d.id}
              </text>
              {thermalView && venue.climate?.[d.id] !== 0 && (
                <motion.path
                  d={`M ${d.x} 674 L ${d.x} 634 M ${d.x - 7} 644 L ${d.x} 634 L ${d.x + 7} 644`}
                  stroke={C.guestWheelchair}
                  strokeWidth={2}
                  fill="none"
                  strokeLinecap="round"
                  initial={reduceMotion ? false : { opacity: 0.3, y: 8 }}
                  animate={reduceMotion ? { opacity: 1, y: 0 } : { opacity: [0.3, 1, 0.3], y: [8, -6, 8] }}
                  transition={reduceMotion ? { duration: 0 } : { repeat: Infinity, duration: 2.2 }}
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
                  <circle cx={w.x} cy={w.y} r={1.05 * (venue.climate?.[w.id] ?? 100)} fill="url(#coldGlow)" />
                )}
                <rect
                  x={rectX}
                  y={w.y - 36}
                  width={10}
                  height={72}
                  rx={3}
                  fill={C.windowGlass}
                  stroke={C.guestWheelchair}
                  strokeWidth={1.2}
                />
                <text
                  x={textX}
                  y={w.y + 4}
                  textAnchor={isLeft ? "start" : "end"}
                  fill={C.wall}
                  fontSize={9}
                  fontWeight={700}
                >
                  {w.id}
                </text>
              </g>
            );
          })}

          {overhead.settings.map(({table,guests:seated,places,seatScale})=>{
            const selected=selectedTableId===table.table_id;
            const tint=thermalView?(table.draught_risk>riskLimit?C.thermalCool:table.warmth_score>=warmTarget?C.thermalWarm:null):null;
            const used=seated.reduce((sum,g)=>sum+g.seat_units,0);
            const toggle=()=>setSelectedTableId(selected?null:table.table_id);
            return <g key={table.table_id} transform={`translate(${table.x} ${table.y}) scale(${overhead.scale})`}
              className="cursor-pointer group" role="button" tabIndex={0} aria-pressed={selected}
              aria-label={`${table.table_id}, ${used} of ${table.max_slot_units} units used`}
              onClick={toggle} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();toggle()}}}>
              <circle r="40" fill={tint ?? "transparent"} fillOpacity=".38"
                stroke={tint ?? "none"} strokeWidth="2"/>
              <circle cx="5" cy="6" r="33" fill="url(#shade)" pointerEvents="none"/>
              <circle cy="2" r={TABLE_RADIUS} fill={C.woodSeam}/>
              <circle r={TABLE_RADIUS} fill="url(#linen)" stroke={table.wheelchair_accessible?C.teal:C.gold} strokeWidth={table.wheelchair_accessible?1.8:.8}/>
              {tint&&<circle r="22" fill={tint} opacity=".9"/>}
              {places.map(({angle,guest},i)=><use key={guest?.guest_id??i} href="#setting" transform={`rotate(${angle*180/Math.PI}) translate(19 0) scale(${seatScale}) translate(-19 0)`}/>)}
              <use href="#flowers"/>
              <text y="-6.5" textAnchor="middle" fontWeight="700" fontSize="10" fill={C.wall}>{table.table_id}</text>
              <text y="13.3" textAnchor="middle" fontWeight="700" fontSize="8" fill={C.leafDark}>{used}/{table.max_slot_units}u</text>
              <circle r="25" fill="none" className="group-hover:opacity-100 group-focus:opacity-100" opacity={selected?1:0} stroke="var(--wine)" strokeWidth="2"/>
            </g>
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
                    fill={C.linenHighlight}
                    stroke={line.safe ? "#10b981" : "#ef4444"}
                    strokeWidth={1.2}
                  />
                  <text
                    x={midX}
                    y={midY + 3.5}
                    textAnchor="middle"
                    fill={line.safe ? C.leafDark : C.conflict}
                    fontSize={9}
                    fontWeight={700}
                  >
                    {line.label}
                  </text>
                </g>
              );
            })}

          {overhead.settings.flatMap(({table,places,seatScale})=>places.map(({guest,angle},index)=>{
            const radius=SEAT_RING_RADIUS*overhead.scale;
            const x=table.x+radius*Math.cos(angle);
            const y=table.y+radius*Math.sin(angle);
            const start = isPreviewMode && guest && !reduceMotion
              ? origins.get(guest.guest_id) ?? venue.doors[0] ?? { x: 500, y: 690 }
              : false;
            return <motion.g key={guest?"guest-"+guest.guest_id+"-"+replay:"empty-"+table.table_id+"-"+index}
              initial={start && {x:start.x,y:start.y}} animate={{x,y}}
              transition={start ? {duration:2, delay:0.35, ease:"easeInOut"} : {duration:0}}
              pointerEvents="none">
              <OverheadSeat guest={guest} angle={angle} scale={seatScale*overhead.scale}
                moved={!!guest&&isPreviewMode&&movedIdSet.has(guest.guest_id)} />
            </motion.g>
          }))}
          </svg>
          </div>
          </>
        )}

        {/* Bottom hint */}
        {!active.length ? (
          <p role="status" className="absolute bottom-5 left-4 right-4 mx-auto w-fit rounded-xl bg-[var(--surface)] px-4 py-2 text-sm shadow">
            No guests seated. All {tables.length} tables are in reserve.
          </p>
        ) : !selectedTable && (
          <div className="pointer-events-none absolute bottom-5 left-6 max-sm:hidden rounded-full bg-stone-950/80 border border-stone-800/80 px-3 py-1 text-[10px] text-stone-400 backdrop-blur">
            Select a table to see guests, warmth and draught risk.
          </div>
        )}

        {/* Clickable Table Inspector Drawer */}
        {selectedTable && (
          <div role="region" aria-label={`Guests at ${selectedTable.label}`} className="table-inspector absolute right-5 top-5 z-30 max-h-[90%] overflow-auto w-80 max-w-[calc(100%-2.5rem)] rounded-2xl border border-amber-500/30 bg-[var(--surface)] backdrop-blur-xl p-4 shadow-lg">
            <div className="flex items-start justify-between gap-2 border-b border-stone-800 pb-2.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-stone-50">
                    {selectedTable.label}{" "}
                    <span className="font-mono text-[var(--wine)]">
                      ({selectedTable.table_id})
                    </span>
                  </h3>
                  {selectedTable.wheelchair_accessible && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-200 border border-cyan-500/30">
                      <Accessibility className="h-3 w-3" />
                      Wheelchair limit · {selectedTable.max_wheelchairs}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  Area · <span className="text-stone-200">{selectedTable.zone.replaceAll("_", " ")}</span> •{" "}
                  <span className="font-mono">
                    {selectedUsedUnits}/{selectedTable.max_slot_units}
                  </span>{" "}
                  seat units
                </p>
                <p className="mt-1 text-xs text-stone-200">
                  {setup.wheelchairs} wheelchair spaces used · {setup.standard} regular chairs ({setup.vacant} vacant)
                </p>
                {setup.returned > 0 && <p className="mt-1 text-xs text-sky-200">
                  Includes {setup.returned} chairs in unused wheelchair space.
                </p>}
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
                  <Flame className="h-3 w-3 text-[var(--wine)]" />
                  Warmth
                </div>
                <div className="mt-0.5 font-semibold font-mono text-[var(--wine)]">
                  {selectedTable.warmth_score.toFixed(1)} / 10
                </div>
              </div>
              <div className="rounded-xl bg-stone-950/75 border border-stone-800/80 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-stone-400">
                  <Wind className="h-3 w-3 text-sky-400" />
                  Draught risk
                </div>
                <div className="mt-0.5 font-semibold font-mono text-sky-300">
                  {Math.round(selectedTable.draught_risk * 100)}%
                </div>
              </div>
            </div>

            <div className="mt-3">
              <div className="text-[10px] font-semibold uppercase tracking-widest text-stone-400 mb-1.5">
                Seated guests ({selectedGuests.length})
              </div>
              <div className="inspector-guests">
                {selectedGuests.length === 0 ? (
                  <p className="text-xs text-stone-500 italic">
                    No guests seated at this table.
                  </p>
                ) : (
                  selectedGuests.map((g) => (
                    <div
                      key={g.guest_id}
                      className="inspector-guest"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-stone-100 break-words">
                          {g.name}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {g.is_pinned && <span className="badge">Pinned</span>}
                          {g.needs_wheelchair && (
                            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                              Wheelchair · 2 units
                            </span>
                          )}
                          {g.is_elderly && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-[var(--wine)]">
                              Elderly
                            </span>
                          )}
                          {g.avoid_guest_ids.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200">
                              <ShieldAlert className="h-2.5 w-2.5" />
                              Conflict
                            </span>
                          )}
                          {g.is_flexible && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">
                              Flexible
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 text-[10px] text-stone-400">
                        <SeatExplanation guest={g} table={selectedTable} guests={guests} tables={tableMap} counts={counts}
                          reason={movedGuests.find(m => m.guest_id === g.guest_id && m.from_table_id)?.reason} />
                        {g.family_tags && <p className="capitalize">{[g.family_tags.side, g.family_tags.branch].filter(Boolean).join(" / ")}</p>}
                        {Array.from(relationshipNotes.get(g.guest_id) ?? []).map(note => (
                          <p key={note} className="text-[var(--wine)]">{note}</p>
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
