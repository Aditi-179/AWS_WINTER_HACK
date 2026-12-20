"use client";

import React, { useState } from "react";
import { ArrowRight, Bot, CheckCircle2, Loader2, Send } from "lucide-react";
import type { ActivityStage } from "@/types/seating";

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
  onSubmitPrompt: (rawMessage: string) => void;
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
  onSubmitPrompt,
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
              RSVPs, cancellations and seating changes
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
        <p className="mb-2 text-xs text-stone-300">
          Try “remove G012”, “move G007 to T3”, “G008 needs a wheelchair”
          or “How many seats are free?”
        </p>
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
            aria-label="Send request"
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
      <details className="space-y-1.5">
        <summary className="cursor-pointer text-xs font-semibold text-[var(--orange-dark)]">
          Try an example
        </summary>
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
      </details>

      {/* Error Banner */}
      {errorMessage && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errorMessage}
        </div>
      )}
    </aside>
  );
}
