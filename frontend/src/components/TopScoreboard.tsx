"use client";

import React from "react";
import {
  Accessibility,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import type { Metrics } from "@/types/seating";

interface TopScoreboardProps {
  eventId: string;
  tableCount: number;
  metrics: Metrics;
  wheelchairCount: number;
  isPreviewMode: boolean;
  isLoading: boolean;
  onResetDemo: () => void;
  onOpenManualModal: () => void;
  onOpenCustomizeHall: () => void;
}

export function TopScoreboard({
  eventId,
  tableCount,
  metrics,
  wheelchairCount,
  isPreviewMode,
  isLoading,
  onResetDemo,
  onOpenManualModal,
  onOpenCustomizeHall,
}: TopScoreboardProps) {
  const unclesSafe = metrics.uncle_conflicts === 0;
  const wheelchairsCleared = metrics.wheelchair_violations === 0;

  return (
    <header className="sticky top-0 z-30 w-full border-b border-amber-500/15 bg-[#0b0e16]/85 backdrop-blur-xl px-4 py-3 shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
      <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-3.5">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400/25 via-amber-500/10 to-transparent border border-amber-400/40 text-amber-300 font-display text-xl font-bold shadow-[0_0_20px_rgba(245,158,11,0.18)]">
            बै
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold tracking-wide text-stone-50 leading-none">
                Baithak
              </h1>
              <span className="rounded-full bg-stone-900/90 px-2.5 py-0.5 text-[10px] font-mono tracking-wider text-amber-200/80 border border-amber-500/25">
                {eventId}
              </span>
              {isPreviewMode && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200 border border-amber-400/50 shadow-[0_0_12px_rgba(245,158,11,0.25)] animate-pulse">
                  <Sparkles className="h-3 w-3 text-amber-300" />
                  Preview Mode
                </span>
              )}
            </div>
            <p className="text-[11px] text-stone-400 mt-0.5 tracking-wide">
              Winter Shaadi Seating Orchestrator • {tableCount}-Table Banquet Hall
            </p>
          </div>
        </div>

        {/* Live KPI Strip */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Total Seated */}
          <div className="flex items-center gap-2.5 rounded-xl bg-stone-900/70 border border-stone-800/90 px-3.5 py-1.5 shadow-inner">
            <Users className="h-4 w-4 text-stone-400" />
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-widest text-stone-400">
                Seated
              </div>
              <div className="text-sm font-semibold font-mono text-stone-50 tabular-nums">
                {metrics.total_guests}
              </div>
            </div>
          </div>

          {/* Happiness % */}
          <div className="flex items-center gap-2.5 rounded-xl bg-stone-900/70 border border-amber-500/20 px-3.5 py-1.5 shadow-inner">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-widest text-stone-400">
                Happiness
              </div>
              <div className="text-sm font-semibold font-mono text-amber-300 tabular-nums">
                {metrics.happiness_score}%
              </div>
            </div>
          </div>

          {/* Stability % */}
          <div className="flex items-center gap-2.5 rounded-xl bg-stone-900/70 border border-emerald-500/20 px-3.5 py-1.5 shadow-inner">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-widest text-stone-400">
                Stability
              </div>
              <div className="text-sm font-semibold font-mono text-emerald-300 tabular-nums">
                {metrics.stability_percent.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Uncles Safe Badge */}
          <div
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              unclesSafe
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                : "bg-rose-500/15 border-rose-500/45 text-rose-200"
            }`}
          >
            {unclesSafe ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-400" />
            )}
            <span>
              {unclesSafe
                ? "Uncles Safe (0)"
                : `${metrics.uncle_conflicts} Uncle Conflict`}
            </span>
          </div>

          {/* Wheelchairs Cleared Badge */}
          <div
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              wheelchairsCleared
                ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-200"
                : "bg-rose-500/15 border-rose-500/45 text-rose-200"
            }`}
          >
            <Accessibility className="h-4 w-4 text-cyan-400" />
            <span>
              {wheelchairsCleared
                ? `Wheelchairs Cleared (${wheelchairCount})`
                : `${metrics.wheelchair_violations} WC Violation`}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenCustomizeHall}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 px-3.5 py-2 text-xs font-semibold text-sky-200 transition disabled:opacity-50 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-sky-300" />
            Customize Hall
          </button>
          <button
            type="button"
            onClick={onOpenManualModal}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 px-3.5 py-2 text-xs font-semibold text-amber-200 transition disabled:opacity-50 cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5 text-amber-300" />
            Family & Relationships
          </button>
          <button
            type="button"
            onClick={onResetDemo}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900/90 hover:bg-stone-800 border border-stone-700/80 px-3.5 py-2 text-xs font-medium text-stone-300 transition disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo
          </button>
        </div>
      </div>
    </header>
  );
}
