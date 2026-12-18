"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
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
  OverrideOptions,
  SolveResponse,
  StructuredDelta,
} from "@/types/seating";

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

  const loadInitial = useCallback(async (forceReset = false) => {
    setIsLoading(true);
    setErrorMessage(null);
    setProposal(null);
    setPendingOverrides(null);
    setInfeasible(null);
    setActivityStage("idle");
    try {
      if (forceReset) {
        clearEventState();
      } else {
        const saved = loadSavedEventState();
        if (saved) {
          setEventState(saved);
          setIsLoading(false);
          return;
        }
      }
      const fresh = await fetchInitialEventState();
      setEventState(fresh);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Could not connect to Baithak backend."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial(false);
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
    const nextState: EventState = {
      ...eventState,
      version: eventState.version + 1,
      tables: nextTables,
      guests: proposal.updated_guests,
    };
    setEventState(nextState);
    saveEventState(nextState);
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
        metrics={activeMetrics}
        wheelchairCount={wheelchairCount}
        isPreviewMode={Boolean(proposal && proposal.status === "FEASIBLE")}
        isLoading={isLoading}
        onResetDemo={() => void loadInitial(true)}
        onOpenManualModal={() => setIsManualModalOpen(true)}
      />

      <main className="mx-auto w-full max-w-[1640px] flex-1 p-4 sm:p-5">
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
                movedGuests={proposal?.moved_guests ?? []}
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
        isOpen={isManualModalOpen}
        isLoading={isLoading}
        onClose={() => setIsManualModalOpen(false)}
        onSubmitDelta={handleManualDeltaSubmit}
      />
    </div>
  );
}
