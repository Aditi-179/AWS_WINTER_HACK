"use client";

import React, { useState } from "react";
import {
  AlertOctagon,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Loader2,
  Send,
  Sparkles,
  Undo2,
  Wrench,
} from "lucide-react";
import type {
  ActivityStage,
  InfeasibleDetails,
  OverrideOptions,
  SolveResponse,
} from "@/types/seating";

export const DEMO_PRESETS = [
  {
    id: "verma-rsvp",
    label: "Late Hinglish RSVP (+5, Dadi WC)",
    prompt: "Verma family aa rahi hai, 5 log, dadi wheelchair pe hain.",
    badge: "Repair",
  },
  {
    id: "uncle-feud",
    label: "Keep Sharma & Verma Uncles Apart",
    prompt: "Sharma Uncle aur Verma Uncle ko alag rakhna.",
    badge: "Conflict",
  },
  {
    id: "impossible-wc",
    label: "6 More Wheelchairs Arrived!",
    prompt: "6 more guests on wheelchairs just arrived!",
    badge: "Impossible Test",
  },
] as const;

interface CopilotSidebarProps {
  activityStage: ActivityStage;
  isLoading: boolean;
  errorMessage: string | null;
  proposal: SolveResponse | null;
  infeasible: {
    explanation: string;
    details: InfeasibleDetails;
    lastRawMessage: string | null;
  } | null;
  onSubmitPrompt: (rawMessage: string) => void;
  onApprovePlan: () => void;
  onDiscardPlan: () => void;
  onApplyTradeoff: (overridePayload: OverrideOptions) => void;
}

const STEPS: Array<{ key: ActivityStage; label: string }> = [
  { key: "reading", label: "Reading RSVP" },
  { key: "solving", label: "Solving Seats" },
  { key: "verifying", label: "Verifying Rules" },
];

export function CopilotSidebar({
  activityStage,
  isLoading,
  errorMessage,
  proposal,
  infeasible,
  onSubmitPrompt,
  onApprovePlan,
  onDiscardPlan,
  onApplyTradeoff,
}: CopilotSidebarProps) {
  const [input, setInput] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;
    onSubmitPrompt(trimmed);
  };

  const activeIdx = STEPS.findIndex((s) => s.key === activityStage);
  const allDone = activityStage === "ready";

  return (
    <aside className="flex flex-col gap-3.5 rounded-2xl border border-amber-500/20 bg-[#0b0f19]/90 backdrop-blur-xl p-4 shadow-[0_24px_60px_rgba(0,0,0,0.55)] h-full">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-stone-800/80 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.15)]">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-stone-100">
              Planner Copilot
            </h2>
            <p className="text-[11px] text-stone-400">
              Hinglish RSVP &amp; OR-Tools Repair
            </p>
          </div>
        </div>
      </div>

      {/* Live Activity Strip */}
      <div className="rounded-xl border border-stone-800/90 bg-stone-950/75 p-2.5">
        <div className="flex items-center justify-between gap-1 text-[10.5px]">
          {STEPS.map((step, idx) => {
            const isCurrent = activityStage === step.key;
            const isCompleted =
              allDone || (activeIdx > idx && activeIdx !== -1);
            return (
              <React.Fragment key={step.key}>
                <div
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
                    isCurrent
                      ? "bg-amber-500/20 text-amber-200 border border-amber-400/30"
                      : isCompleted
                      ? "text-emerald-300"
                      : "text-stone-500"
                  }`}
                >
                  {isCurrent ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : isCompleted ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-stone-600" />
                  )}
                  <span className="truncate">{step.label}</span>
                </div>
                {idx < STEPS.length - 1 && (
                  <ArrowRight className="h-3 w-3 text-stone-600 shrink-0" />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Hinglish Chat Form */}
      <form onSubmit={handleSubmit} className="space-y-2">
        <label
          htmlFor="hinglish-input"
          className="block text-[10px] font-semibold uppercase tracking-widest text-stone-400"
        >
          Ask Copilot (English / Hinglish)
        </label>
        <div className="flex gap-2">
          <input
            id="hinglish-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. Verma family aa rahi hai, 5 log..."
            disabled={isLoading}
            className="flex-1 rounded-xl border border-stone-700/80 bg-stone-950/80 px-3 py-2 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-400 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 px-3.5 py-2 text-xs font-semibold text-stone-950 shadow-[0_0_15px_rgba(245,158,11,0.25)] transition disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </div>
      </form>

      {/* 3 One-Click Demo Presets */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-widest text-stone-400">
          One-Click Demo Presets
        </div>
        <div className="flex flex-col gap-1.5">
          {DEMO_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={isLoading}
              onClick={() => {
                setInput(preset.prompt);
                onSubmitPrompt(preset.prompt);
              }}
              className="group flex items-center justify-between gap-2 rounded-xl border border-stone-800/90 bg-stone-950/70 hover:border-amber-400/45 hover:bg-stone-900/90 px-3 py-2.5 text-left transition disabled:opacity-50 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-stone-200 group-hover:text-amber-200 truncate">
                  {preset.label}
                </div>
                <div className="text-[11px] text-stone-400 truncate mt-0.5">
                  &ldquo;{preset.prompt}&rdquo;
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  preset.id === "impossible-wc"
                    ? "bg-rose-500/15 text-rose-200 border border-rose-500/35"
                    : "bg-amber-500/15 text-amber-200 border border-amber-500/35"
                }`}
              >
                {preset.badge}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errorMessage}
        </div>
      )}

      {/* Before/After Proposal Card */}
      {proposal && proposal.status === "FEASIBLE" && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-amber-400/45 bg-gradient-to-b from-amber-500/15 to-amber-500/5 p-3.5 shadow-[0_0_24px_rgba(245,158,11,0.12)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
              <Sparkles className="h-4 w-4 text-amber-300" />
              Proposed Seating Plan
            </div>
            <span className="rounded-full bg-stone-950/85 px-2.5 py-0.5 text-[10px] font-mono text-emerald-300 border border-emerald-500/30">
              {proposal.solve_time_ms}ms • Verified
            </span>
          </div>

          <p className="text-xs text-stone-200 leading-relaxed">
            {proposal.explanation}
          </p>

          {proposal.metrics && (
            <div className="flex items-center justify-between rounded-xl bg-stone-950/75 px-3 py-1.5 text-[11px] text-stone-300">
              <span>
                Stability:{" "}
                <strong className="font-mono text-emerald-300">
                  {proposal.metrics.stability_percent.toFixed(1)}%
                </strong>
              </span>
              <span>
                Moved:{" "}
                <strong className="font-mono text-amber-300">
                  {proposal.moved_guests.length}
                </strong>
              </span>
            </div>
          )}

          {/* Moved Guests List */}
          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
            {proposal.moved_guests.length === 0 ? (
              <div className="text-[11px] text-stone-400 italic">
                No guests needed to move.
              </div>
            ) : (
              proposal.moved_guests.map((m) => (
                <div
                  key={m.guest_id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-stone-950/80 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-medium text-stone-200 truncate">
                    {m.name}
                  </span>
                  <span className="shrink-0 font-mono text-amber-300">
                    {m.from_table_id ?? "NEW"} → {m.to_table_id}
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Approve / Undo Buttons */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={onApprovePlan}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 px-3 py-2 text-xs font-semibold text-stone-950 transition cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              Approve Plan
            </button>
            <button
              type="button"
              onClick={onDiscardPlan}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 hover:bg-stone-800 px-3 py-2 text-xs font-medium text-stone-200 transition cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo / Discard
            </button>
          </div>
        </div>
      )}

      {/* Infeasible Alert Card */}
      {infeasible && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-rose-500/50 bg-rose-950/40 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200">
              <AlertOctagon className="h-4 w-4 text-rose-400" />
              INFEASIBLE: {infeasible.details.bottleneck}
            </div>
            <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[10px] font-mono text-rose-200 border border-rose-500/40">
              {infeasible.details.required} needed vs{" "}
              {infeasible.details.available} max
            </span>
          </div>

          <p className="text-xs text-rose-100/90 leading-relaxed">
            {infeasible.explanation}
          </p>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-rose-300">
              <Wrench className="h-3 w-3" />
              Click a Trade-Off Option to Re-Solve
            </div>
            {infeasible.details.options.map((opt) => (
              <button
                key={opt.option_id}
                type="button"
                disabled={isLoading}
                onClick={() => onApplyTradeoff(opt.override_payload)}
                className="w-full rounded-xl border border-rose-500/40 bg-stone-950/85 hover:border-amber-400/60 hover:bg-stone-900 p-2.5 text-left transition disabled:opacity-50 cursor-pointer"
              >
                <div className="text-xs font-semibold text-amber-300">
                  {opt.title}
                </div>
                <div className="mt-0.5 text-[11px] text-stone-300">
                  {opt.impact}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
