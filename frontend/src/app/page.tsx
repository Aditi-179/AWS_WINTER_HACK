"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Loader2, SlidersHorizontal, X } from "lucide-react";
import { CopilotSidebar } from "@/components/CopilotSidebar";
import { FloorMap } from "@/components/FloorMap";
import { ManualFallbackModal } from "@/components/ManualFallbackModal";
import { TopScoreboard } from "@/components/TopScoreboard";
import {
  applyOverrideOptionsToTables,
  clearEventState,
  computeEventMetrics,
  fetchInitialEventState,
  loadSavedEventState,
  resolveLocalConflictDelta,
  saveEventState,
  solveSeatingPlan,
} from "@/lib/eventStore";
import type {
  ActivityStage,
  EventState,
  InfeasibleDetails,
  Metrics,
  MovedGuest,
  OverrideOptions,
  SolveResponse,
  StructuredDelta,
} from "@/types/seating";

interface AppliedChangeSummary {
  version: number;
  explanation: string;
  solveTimeMs: number;
  movedGuests: MovedGuest[];
  metrics: Metrics | null;
}

interface PendingInfeasible {
  explanation: string;
  details: InfeasibleDetails;
  lastRawMessage: string | null;
  lastStructuredDelta: StructuredDelta | null;
}

export default function BaithakDashboardPage() {
  const [eventState, setEventState] = useState<EventState | null>(null);
  const [proposal, setProposal] = useState<SolveResponse | null>(null);
  const [pendingOverrides, setPendingOverrides] =
    useState<OverrideOptions | null>(null);
  const [infeasible, setInfeasible] = useState<PendingInfeasible | null>(null);
  const [activityStage, setActivityStage] = useState<ActivityStage>("idle");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isCustomizeModalOpen, setIsCustomizeModalOpen] = useState(false);
  const [customTablesInput, setCustomTablesInput] = useState(44);
  const [customGuestsInput, setCustomGuestsInput] = useState(400);
  const [appliedSummary, setAppliedSummary] =
    useState<AppliedChangeSummary | null>(null);

  const loadInitial = useCallback(
    async (
      forceReset = false,
      customCounts?: { numTables: number; numGuests: number }
    ) => {
      setIsLoading(true);
      setErrorMessage(null);
      setProposal(null);
      setPendingOverrides(null);
      setInfeasible(null);
      setAppliedSummary(null);
      setActivityStage("idle");
      try {
        if (forceReset || customCounts) {
          clearEventState();
        } else {
          const saved = loadSavedEventState();
          if (saved) {
            setEventState(saved);
            setCustomTablesInput(saved.tables.length);
            setCustomGuestsInput(saved.guests.length);
            setIsLoading(false);
            return;
          }
        }
        const fresh = await fetchInitialEventState(
          customCounts?.numTables,
          customCounts?.numGuests
        );
        setEventState(fresh);
        setCustomTablesInput(fresh.tables.length);
        setCustomGuestsInput(fresh.guests.length);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not connect to Baithak backend."
        );
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadInitial(false), 0);
    return () => window.clearTimeout(timer);
  }, [loadInitial]);

  const runSolve = useCallback(
    async ({
      rawMessage,
      structuredDelta,
      overrideOptions,
    }: {
      rawMessage: string | null;
      structuredDelta: StructuredDelta | null;
      overrideOptions?: OverrideOptions;
    }) => {
      if (!eventState) return;
      setIsLoading(true);
      setErrorMessage(null);
      setInfeasible(null);
      setActivityStage("reading");

      try {
        // Resolve local Hinglish uncle-conflict phrasing if structuredDelta isn't set
        const resolvedDelta =
          structuredDelta ??
          (rawMessage
            ? resolveLocalConflictDelta(rawMessage, eventState.guests)
            : null);

        setActivityStage("solving");
        const response = await solveSeatingPlan({
          event_id: eventState.event_id,
          mode: "repair",
          raw_message: rawMessage,
          structured_delta: resolvedDelta,
          current_tables: eventState.tables,
          current_guests: eventState.guests,
          override_options: overrideOptions ?? {},
        });

        setActivityStage("verifying");

        if (response.status === "FEASIBLE" && !response.verified) {
          throw new Error("Seating verification failed. Please review the guest rules.");
        }
        if (response.status === "FEASIBLE") {
          setProposal(response);
          setPendingOverrides(overrideOptions ?? null);
          setActivityStage("ready");
        } else {
          setProposal(null);
          setPendingOverrides(null);
          setActivityStage("infeasible");
          if (response.infeasible_details) {
            setInfeasible({
              explanation: response.explanation,
              details: response.infeasible_details,
              lastRawMessage: rawMessage,
              lastStructuredDelta: resolvedDelta,
            });
          } else {
            setErrorMessage(response.explanation || "Request is infeasible.");
          }
        }
      } catch (err) {
        setActivityStage("error");
        setErrorMessage(
          err instanceof Error ? err.message : "Solver request failed."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [eventState]
  );

  const handleSubmitPrompt = useCallback(
    (rawMessage: string) => {
      void runSolve({ rawMessage, structuredDelta: null });
    },
    [runSolve]
  );

  const handleManualDeltaSubmit = useCallback(
    (delta: StructuredDelta) => {
      setIsManualModalOpen(false);
      void runSolve({ rawMessage: null, structuredDelta: delta });
    },
    [runSolve]
  );

  const handleApplyTradeoff = useCallback(
    (overridePayload: OverrideOptions) => {
      if (!infeasible) return;
      void runSolve({
        rawMessage: infeasible.lastRawMessage,
        structuredDelta: infeasible.lastStructuredDelta,
        overrideOptions: overridePayload,
      });
    },
    [infeasible, runSolve]
  );

  const handleApprovePlan = useCallback(() => {
    if (!eventState || !proposal || proposal.status !== "FEASIBLE") return;
    const nextTables = applyOverrideOptionsToTables(
      eventState.tables,
      pendingOverrides
    );
    const nextVersion = eventState.version + 1;
    const nextState: EventState = {
      ...eventState,
      version: nextVersion,
      tables: nextTables,
      guests: proposal.updated_guests,
    };
    setEventState(nextState);
    saveEventState(nextState);
    setAppliedSummary({
      version: nextVersion,
      explanation: proposal.explanation,
      solveTimeMs: proposal.solve_time_ms,
      movedGuests: proposal.moved_guests,
      metrics: proposal.metrics,
    });
    setProposal(null);
    setPendingOverrides(null);
    setInfeasible(null);
    setActivityStage("idle");
  }, [eventState, pendingOverrides, proposal]);

  const handleDiscardPlan = useCallback(() => {
    setProposal(null);
    setPendingOverrides(null);
    setActivityStage("idle");
  }, []);

  const displayedTables = useMemo(() => {
    if (!eventState) return [];
    return applyOverrideOptionsToTables(eventState.tables, pendingOverrides);
  }, [eventState, pendingOverrides]);

  const displayedGuests = useMemo(() => {
    if (!eventState) return [];
    if (proposal && proposal.status === "FEASIBLE") {
      return proposal.updated_guests;
    }
    return eventState.guests;
  }, [eventState, proposal]);

  const activeMetrics = useMemo(() => {
    if (proposal?.metrics) return proposal.metrics;
    if (!eventState) {
      return {
        total_guests: 0,
        happiness_score: 0,
        stability_percent: 100,
        moved_existing_count: 0,
        uncle_conflicts: 0,
        wheelchair_violations: 0,
        elderly_in_draught: 0,
      };
    }
    return computeEventMetrics(displayedTables, displayedGuests);
  }, [displayedGuests, displayedTables, eventState, proposal]);

  const wheelchairCount = useMemo(
    () => displayedGuests.filter((g) => g.needs_wheelchair).length,
    [displayedGuests]
  );

  return (
    <div className="min-h-screen text-stone-100 flex flex-col">
      <TopScoreboard
        eventId={eventState?.event_id ?? "sharma-winter-2026"}
        tableCount={displayedTables.length || 44}
        metrics={activeMetrics}
        wheelchairCount={wheelchairCount}
        isPreviewMode={Boolean(proposal && proposal.status === "FEASIBLE")}
        isLoading={isLoading}
        onResetDemo={() => void loadInitial(true)}
        onOpenManualModal={() => setIsManualModalOpen(true)}
        onOpenCustomizeHall={() => {
          setCustomTablesInput(displayedTables.length || 44);
          setCustomGuestsInput(displayedGuests.length || 400);
          setIsCustomizeModalOpen(true);
        }}
      />

      <main className="mx-auto w-full max-w-[1920px] flex-1 p-3 sm:p-4">
        {!eventState ? (
          <div className="flex h-[70vh] flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center">
            {errorMessage ? (
              <>
                <p className="text-sm font-medium text-rose-300">
                  {errorMessage}
                </p>
                <button
                  type="button"
                  onClick={() => void loadInitial(true)}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  Retry Connection
                </button>
              </>
            ) : (
              <>
                <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
                <p className="text-sm text-slate-300">
                  Loading 44 tables &amp; 400 guests from OR-Tools solver...
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
            <div className="lg:col-span-8 xl:col-span-9">
              <FloorMap
                tables={displayedTables}
                guests={displayedGuests}
                venue={eventState.venue}
                movedGuests={proposal?.moved_guests ?? appliedSummary?.movedGuests ?? []}
                isPreviewMode={Boolean(
                  proposal && proposal.status === "FEASIBLE"
                )}
              />
            </div>

            <div className="lg:col-span-4 xl:col-span-3">
              <CopilotSidebar
                activityStage={activityStage}
                isLoading={isLoading}
                errorMessage={errorMessage}
                proposal={proposal}
                infeasible={infeasible}
                onSubmitPrompt={handleSubmitPrompt}
                onApprovePlan={handleApprovePlan}
                onDiscardPlan={handleDiscardPlan}
                onApplyTradeoff={handleApplyTradeoff}
              />
            </div>
          </div>
        )}
      </main>

      <ManualFallbackModal
        guests={eventState?.guests ?? []}
        isOpen={isManualModalOpen}
        isLoading={isLoading}
        onClose={() => setIsManualModalOpen(false)}
        onSubmitDelta={handleManualDeltaSubmit}
      />

      {/* Customize Hall Modal (Custom Table & Guest Counts) */}
      {isCustomizeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-sky-500/35 bg-[#0b111e] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-800 pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-stone-100">
                  Customize Banquet Hall
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsCustomizeModalOpen(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 cursor-pointer"
                aria-label="Close customize hall modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setIsCustomizeModalOpen(false);
                void loadInitial(true, {
                  numTables: customTablesInput,
                  numGuests: customGuestsInput,
                });
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-stone-300 mb-1">
                  Number of Tables (4 – 80)
                </label>
                <input
                  type="number"
                  min={4}
                  max={80}
                  value={customTablesInput}
                  onChange={(e) => {
                    const val = Math.max(4, Math.min(80, Number(e.target.value) || 4));
                    setCustomTablesInput(val);
                    if (customGuestsInput > val * 10) {
                      setCustomGuestsInput(val * 9);
                    }
                  }}
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-300 mb-1">
                  Guests Attending (1 – {customTablesInput * 10})
                </label>
                <input
                  type="number"
                  min={1}
                  max={customTablesInput * 10}
                  value={customGuestsInput}
                  onChange={(e) =>
                    setCustomGuestsInput(
                      Math.max(
                        1,
                        Math.min(customTablesInput * 10, Number(e.target.value) || 1)
                      )
                    )
                  }
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 focus:border-sky-400 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-stone-400">
                  Max hall capacity: {customTablesInput * 10} slot-units (10 per
                  table; wheelchair guests use 2 units).
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                  Quick Presets
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: "Intimate (12T / 90G)", t: 12, g: 90 },
                    { label: "Medium (24T / 200G)", t: 24, g: 200 },
                    { label: "Default (44T / 400G)", t: 44, g: 400 },
                    { label: "Grand (60T / 540G)", t: 60, g: 540 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setCustomTablesInput(p.t);
                        setCustomGuestsInput(p.g);
                      }}
                      className="rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1.5 text-[11px] font-medium text-stone-300 hover:border-sky-400/50 hover:text-sky-200 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCustomizeModalOpen(false)}
                  className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="rounded-xl bg-sky-500 hover:bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition disabled:opacity-50 cursor-pointer"
                >
                  Generate &amp; Optimize Hall
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Solution Applied Pop-up Explaining What Changed */}
      {appliedSummary && (
        <div className="fixed bottom-5 right-5 z-50 w-[420px] max-w-[calc(100vw-2.5rem)] rounded-2xl border border-emerald-400/45 bg-[#0b111e]/95 p-4 shadow-[0_24px_60px_rgba(0,0,0,0.8)] backdrop-blur-xl">
          <div className="flex items-start justify-between gap-2 border-b border-stone-800 pb-2.5">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-emerald-200">
                  Solution Applied (Plan v{appliedSummary.version})
                </h3>
                <p className="text-[10.5px] text-stone-400">
                  Verified &amp; saved in {appliedSummary.solveTimeMs} ms
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAppliedSummary(null)}
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 cursor-pointer"
              aria-label="Dismiss changes popup"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-2.5 text-xs leading-relaxed text-stone-200">
            {appliedSummary.explanation}
          </p>

          {appliedSummary.metrics && (
            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">
              <span className="rounded-md bg-amber-500/15 border border-amber-400/30 px-2 py-0.5 font-mono text-amber-200">
                Happiness: {appliedSummary.metrics.happiness_score}%
              </span>
              <span className="rounded-md bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 font-mono text-emerald-200">
                Stability: {appliedSummary.metrics.stability_percent.toFixed(1)}%
              </span>
              <span className="rounded-md bg-stone-800/90 border border-stone-700 px-2 py-0.5 font-mono text-stone-200">
                Changes: {appliedSummary.movedGuests.length}
              </span>
            </div>
          )}

          <div className="mt-3">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-stone-400 mb-1.5">
              What Changed ({appliedSummary.movedGuests.length})
            </div>
            {appliedSummary.movedGuests.length === 0 ? (
              <div className="rounded-xl border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs text-stone-400">
                All existing guests stayed at their original tables.
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                {appliedSummary.movedGuests.map((m) => (
                  <div
                    key={`${m.guest_id}-${m.to_table_id}`}
                    className="rounded-xl border border-stone-800/90 bg-stone-950/85 px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-stone-100 truncate">
                        {m.name}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] shrink-0">
                        <span className="text-stone-400">
                          {m.from_table_id ?? "New"}
                        </span>
                        <ArrowRight className="h-3 w-3 text-emerald-400" />
                        <span className="font-semibold text-emerald-300">
                          {m.to_table_id}
                        </span>
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-stone-400">
                      {m.reason}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
