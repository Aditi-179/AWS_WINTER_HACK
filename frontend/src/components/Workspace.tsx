import { useState, useRef, useEffect } from "react";
import { ArrowLeft, Users, History, CheckCircle2, LoaderCircle, Armchair, AlertCircle, Download } from "lucide-react";
import { approve, loadEvent, type Plan } from "@/lib/events";
import { downloadPlanExport } from "@/lib/planExport";
import {
  layout,
  solveSeatingPlan,
  applyOverrideOptionsToTables,
} from "@/lib/eventStore";
import { check, setupChanges, layoutActiveTables, tableUsage } from "@/lib/roster";
import type {
  SolveResponse,
  StructuredDelta,
  OverrideOptions,
} from "@/types/seating";
import { DraftEditor, fullHall, type Draft } from "./DraftEditor";
import { ManualFallbackModal } from "./ManualFallbackModal";
import { FloorMap } from "./FloorMap";
import { TopScoreboard } from "./TopScoreboard";
import { Simulation, type Scenario } from "./Simulation";
import { exposure } from "@/lib/climate";

type Change = {
  delta: StructuredDelta | null;
  options?: OverrideOptions;
  arrivalId?: string;
  scenario?: Scenario;
};
const empty: Change = { delta: null };
export function Workspace({
  initial,
  back,
}: {
  initial: Awaited<ReturnType<typeof loadEvent>>;
  back: () => void;
}) {
  const [{ event, history }, setData] = useState(initial);
  const latest = history[0] as Plan | undefined;
  const [lab, setLab] = useState(new URLSearchParams(location.search).get('view') === 'simulation');
  const [draft, setDraft] = useState<Draft>(),
    [view, setView] = useState<Plan | undefined>(() => history.find(p => String(p.version) === new URLSearchParams(location.search).get('plan'))),
    [simulation, setSimulation] = useState<Plan>();
  const [manual, setManual] = useState(false),
    [compare, setCompare] = useState(false);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [exportBusy, setExportBusy] = useState<"png" | "csv" | "">("");
  const [exportError, setExportError] = useState("");
  const [failed, setFailed] = useState<SolveResponse>(),
    [last, setLast] = useState(empty),
    [saveError, setSaveError] = useState("");
  const [swap, setSwap] = useState<{
    plan: Plan;
    changes: ReturnType<typeof setupChanges>;
    routes: string[];
  }>();
  const [customCount, setCustomCount] = useState<string>();
  const newCount = customCount ?? "44";
  const [source, setSource] = useState(event.latest),
    [reset, setReset] = useState(0);
  const confirmation = useRef<HTMLDialogElement>(null),
    lock = useRef(false),
    revision = useRef(0);
  const chosen = history.find((p) => p.version === source) ?? latest;
  const map = simulation ? (compare ? latest : simulation) : view;
  const approvedTables = latest && tableUsage(latest.tables, latest.guests);
  const proposedTables = simulation && tableUsage(simulation.tables, simulation.guests);
  const opened = proposedTables?.active.filter(t => !approvedTables?.counts.has(t.table_id)) ?? [];
  const cleared = approvedTables?.active.filter(t => !proposedTables?.counts.has(t.table_id)) ?? [];
  async function exportCurrent(format: "png" | "csv") {
    if (!map || exportBusy) return;
    setExportBusy(format);
    setExportError("");
    try {
      await downloadPlanExport(map, event.name, map === simulation ? "proposed" : "approved", format);
      setNotice(format === "png" ? "Seating image downloaded." : "Guest list downloaded.");
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : "Could not export this plan.");
    } finally {
      setExportBusy("");
    }
  }
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (draft) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [draft]);
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  function route(plan?: Plan, scenario = false) {
    const url = new URL(location.href);
    url.searchParams.delete("plan");
    url.searchParams.delete("view");
    if (plan) url.searchParams.set("plan", String(plan.version));
    if (scenario) url.searchParams.set("view", "simulation");
    if (url.href !== location.href) window.history.pushState(null, "", url);
  }
  function openPlan(plan?: Plan) {
    route(plan);
    setNotice("");
    setExportError("");
    setView(plan);
  }
  function update(next?: Draft, scenario = false) {
    route(undefined, scenario);
    setLab(false);
    revision.current++;
    setDraft(next);
    setSimulation(undefined);
    setSwap(undefined);
    setView(undefined);
    setCompare(false);
    setFailed(undefined);
    setError("");
    setNotice("");
    setSaveError("");
    setExportError("");
    setLast(empty);
  }
  function copy(p: Plan): Draft {
    return structuredClone({
      event_id: event.id,
      version: event.latest ?? 0,
      tables: p.tables,
      guests: p.guests,
      venue: p.venue,
      source: p.version,
      importName: p.importName,
    });
  }
  async function rebuild(n: number) {
    if (lock.current) return;
    lock.current = true;
    setBusy("Loading hall…");
    setError("");
    try {
      const hall = await layout(n);
      update({
        ...hall,
        event_id: event.id,
        version: event.latest ?? 0,
        guests: draft?.guests ?? [],
        importName: draft?.importName,
        source: draft?.source ?? null,
      });
    } catch (e) {
      setError(String(e));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  async function solve(change: Change, checkedDraft?: Draft) {
    if (lock.current) return;
    const scenario = change.scenario;
    const current = scenario && latest
      ? { ...copy(latest), tables: scenario.tables, venue: scenario.venue }
      : checkedDraft ?? draft ?? (latest && copy(latest));
    if (!current) return;
    const d = fullHall(current);
    setManual(false);
    update(current, !!scenario);
    setLab(!!scenario);
    const id = revision.current;
    setLast(change);
    window.scrollTo(0, 0);
    const configured = applyOverrideOptionsToTables(
      d.tables,
      change.options ?? null,
    );
    const activeIds = new Set(d.guests.map(g => g.guest_id));
    const retired = new Set<string>();
    for (const plan of history) {
      for (const guest of plan.guests) {
        if (!activeIds.has(guest.guest_id)) retired.add(guest.guest_id);
      }
    }
    lock.current = true;
    setBusy("Finding seats and verifying rules…");
    try {
      const started = performance.now();
      const res = await solveSeatingPlan({
        event_id: event.id,
        current_tables: d.tables,
        current_guests: d.guests,
        // Pins in a new roster are constraints, not a previously seated hall.
        mode: d.guests.some(g => g.current_table_id && (!g.is_pinned || d.source != null))
          ? "repair" : "initial",
        structured_delta: change.delta ?? {},
        override_options: change.options ?? {},
        allow_chair_swaps: true,
        arrival_id: change.arrivalId,
        retired_guest_ids: [...retired],
        prior_assignments: Object.fromEntries(
          (latest?.guests ?? []).map(g => [g.guest_id, g.current_table_id]),
        ),
      });
      if (id !== revision.current) return;
      const requestMs = Math.round(performance.now() - started);
      if (res.status === "INFEASIBLE") {
        setFailed(res);
        setError(res.explanation);
        return;
      }
      const tables = configured.map(t => {
        const count = res.wheelchair_changes?.[t.table_id];
        if (count === undefined) return t;
        if (!t.wheelchair_accessible || count <= t.max_wheelchairs ||
            count > (t.wheelchair_limit ?? Math.floor(t.max_slot_units / 2))) {
          throw Error("Invalid proposed wheelchair setup at " + t.table_id);
        }
        return { ...t, max_wheelchairs: count };
      });
      if (
        res.status !== "FEASIBLE" ||
        !res.verified ||
        !res.metrics ||
        res.metrics.total_guests !== res.updated_guests.length ||
        (!res.updated_guests.length && !change.delta?.remove_guest_ids) ||
        res.updated_guests.some((g) => !g.current_table_id) ||
        (res.updated_guests.length > 0 && check(res.updated_guests, tables).errors.length)
      )
        throw Error(
          "Could not verify this plan. Review guest rules and retry.",
        );
      const old = new Map(latest?.guests.map((g) => [g.guest_id, g]));
      const reasons = new Map(res.moved_guests.map(m => [m.guest_id, m.reason]));
      const moves = res.updated_guests
        .filter(
          (g) => old.get(g.guest_id)?.current_table_id !== g.current_table_id,
        )
        .map((g) => ({
          guest_id: g.guest_id,
          name: g.name,
          from_table_id: old.get(g.guest_id)?.current_table_id ?? null,
          to_table_id: g.current_table_id!,
          reason: reasons.get(g.guest_id) ?? "",
        }));
      const seated = new Set(res.updated_guests.map(g => g.guest_id));
      const removed = (latest?.guests ?? [])
        .filter(g => !seated.has(g.guest_id))
        .map((g) => g.name + " · " + g.guest_id);
      verifiedRevision.current = id;
      const { venueTables, ...planDraft } = d;
      const plan: Plan = {
        ...planDraft,
        tables,
        guests: res.updated_guests,
        version: (event.latest ?? 0) + 1,
        approvedAt: null,
        verification: { solveMs: res.solve_time_ms, requestMs },
        scenario: scenario?.description,
        metrics: res.metrics,
        moves,
        removed,
        summary: res.explanation,
      };
      const changes = setupChanges(
        venueTables ?? configured,
        plan.guests,
        d.source === null ? undefined : latest?.guests,
      );
      const routes = venueTables
        ? tables.filter((t, i) => t.wheelchair_accessible && !venueTables[i].wheelchair_accessible)
          .map(t => t.table_id)
        : [];
      if (changes.length || routes.length) setSwap({ plan, changes, routes });
      else {
        setLab(false);
        setSimulation(plan);
      }
    } catch (e) {
      if (id === revision.current) setError(String(e));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  const verifiedRevision = useRef(-1);
  async function handleSave() {
    if (
      !simulation ||
      lock.current ||
      simulation.event_id !== event.id ||
      verifiedRevision.current !== revision.current ||
      !draft ||
      simulation.version !== (event.latest ?? 0) + 1
    )
      return;
    lock.current = true;
    setBusy("Saving…");
    try {
      const plan = { ...simulation, approvedAt: new Date().getTime() };
      const updated = await approve(plan, event.latest);
      confirmation.current?.close();
      setData({ event: updated, history: [plan, ...history] });
      setSource(plan.version);
      update();
      setNotice("Version " + plan.version + " saved in this browser.");
    } catch (e) {
      setSaveError(String(e));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  function proposalDraft() {
    if (!simulation || !draft) return draft;
    const original = new Map(
      draft.guests.map((g) => [g.guest_id, g.current_table_id]),
    );
    return {
      ...fullHall(draft),
      tables: simulation.tables,
      guests: simulation.guests.map((g) => ({
        ...g,
        current_table_id: g.is_pinned
          ? g.current_table_id
          : (original.get(g.guest_id) ?? null),
      })),
    };
  }
  const moved = simulation?.moves.filter((m) => m.from_table_id).length ?? 0;
  const previous = history.find((p) => p.version === draft?.source);
  const simulationTab = lab || !!simulation?.scenario;
  function openDashboard(openLab: boolean) {
    if (!view && !simulation && !draft && lab === openLab) return;
    if ((draft || simulation) && !confirm("Leave this view and discard your unsaved work?")) return;
    update(undefined, openLab);
    setLab(openLab);
  }
  function openFamilyEditor() {
    if (simulation) {
      if (!confirm("Edit this proposal as a draft? Generate a new preview after making changes.")) return;
      update(proposalDraft());
    } else if (view && view !== latest) update(copy(view));
    else if (lab) update();
    setManual(true);
  }
  const [expanded, setExpanded] = useState(false);
  const impact = simulation?.scenario && latest && !compare
    ? {
        before: exposure(latest.guests, simulation.tables),
        after: exposure(simulation.guests, simulation.tables),
      } : null;
  return (
    <div className={map ? "app-shell workspace viewing-plan" : "app-shell workspace"}>
      <header className="bar">
        <button
          disabled={!!busy}
          onClick={() => {
            if (!draft || confirm("Leave and discard unsaved work?")) back();
          }}
        >
          <ArrowLeft size={16} aria-hidden /> My Events
        </button>
        <strong className="brand">{event.name}</strong>
        <span>
          {event.latest === null
            ? "No approved plan"
            : "Approved v" + event.latest}{" "}
          · Saved in this browser
        </span>
          <nav aria-label="Event dashboard" className="scenario-tabs">
            <button disabled={!!busy} aria-pressed={!simulationTab}
              onClick={() => openDashboard(false)}>Overview</button>
            <button disabled={!!busy} aria-pressed={simulationTab}
              onClick={() => openDashboard(true)}>Simulation</button>
          </nav>
              <button disabled={!!busy || (!draft && !latest)} onClick={openFamilyEditor}>
                <Users size={16} aria-hidden /> Families & relationships
              </button>
      </header>
      {notice && (
        <p role="status" className="flash">
          <CheckCircle2 size={18} aria-hidden /> {notice}
        </p>
      )}
      {busy && (
        <p role="status" className="flash loading">
          <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden /> {busy}
        </p>
      )}
      {map ? (
        <>
          <div className={"bar plan-bar" + (expanded ? " expanded" : "")}>
            <button className="mobile-actions" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Plan actions</button>
            {simulation ? (
              <>
                <strong className="badge">{simulation.scenario ? "Simulation" : "Proposed plan"} · Unsaved</strong>
                {latest && (
                  <button aria-pressed={compare} onClick={() => setCompare(!compare)}>
                    {compare ? "Show proposed" : "Show approved"}
                  </button>
                )}
                <button onClick={() => update(proposalDraft())}>
                  Edit Draft
                </button>
                <button
                  onClick={() => {
                    update();
                    setNotice(
                      "Proposal discarded. Your approved plan is unchanged.",
                    );
                  }}
                >
                  Deny / Discard
                </button>
                <button
                  className="primary approve-action"
                  disabled={compare}
                  onClick={() => confirmation.current?.showModal()}
                >
                  Approve Plan
                </button>
              </>
            ) : (
              <>
                <button onClick={() => openPlan(undefined)}>
                  Event overview
                </button>
                <button onClick={() => update(copy(map))}>
                  Customize Seating
                </button>
              </>
            )}
            {map.importName && <span className="roster-source">Imported · {map.importName}</span>}
            <button disabled={!!exportBusy} onClick={() => void exportCurrent("png")}>
              <Download size={15} aria-hidden /> {exportBusy === "png" ? "Preparing image…" : "Download image"}
            </button>
            <button disabled={!!exportBusy} onClick={() => void exportCurrent("csv")}>
              <Download size={15} aria-hidden /> {exportBusy === "csv" ? "Preparing list…" : "Download guest list"}
            </button>
            <TopScoreboard plan={map} proposed={map === simulation} />
            {impact && simulation && (
              <div className="scenario-result">
                <strong>{simulation.scenario}</strong>
                <span>Older guests in draughts · {impact.before.draught} → {impact.after.draught}</span>
                <span>Unmet warmth requests · {impact.before.cold} → {impact.after.cold}</span>
                <span>Existing guests moved · {moved}</span>
              </div>
            )}
          </div>
          {exportError && <p role="alert" className="flash">{exportError}</p>}
          <FloorMap
            key={map === simulation ? "preview" : map.version}
            tables={map.tables}
            guests={map.guests}
            venue={map.venue}
            movedGuests={map.moves}
            isPreviewMode={map === simulation}
            previousPlan={map === simulation ? latest : undefined}
            climatePreview={!!simulation?.scenario || !!map.venue?.climate}
          />
        </>
      ) : (
        <main className="desk">
          {error && (
            <section role="alert">
              <AlertCircle size={22} aria-hidden />
              {failed && <p>Solver time · {failed.solve_time_ms} ms</p>}
              {failed && (
                <h3>
                  {failed.infeasible_details?.bottleneck === "WHEELCHAIR_CAPACITY"
                    ? "The hall needs more wheelchair spaces."
                    : failed.infeasible_details?.bottleneck === "SEAT_CAPACITY"
                      ? "The hall needs more seats."
                      : "Some seating requirements conflict."}
                </h3>
              )}
              {error}
              {error.includes("This RSVP is already") && (
                <button disabled={!!busy} onClick={() =>
                  solve({ ...last, arrivalId: crypto.randomUUID() })
                }>Preview as a separate arrival</button>
              )}
              {failed?.infeasible_details?.options
                .filter(
                  (o) =>
                    o.override_payload.release_pins?.length ||
                    o.override_payload.convert_tables_for_wheelchair?.length ||
                    o.override_payload.double_wheelchair_tables?.length,
                )
                .map((o) => (
                  <button
                    key={o.option_id}
                    disabled={!!busy}
                    onClick={() => {
                      const moves = Object.entries(o.recommended_tables ?? {});
                      if (!moves.length) {
                        void solve({ ...last, options: { ...last.options, ...o.override_payload } });
                        return;
                      }
                      const moved = new Set(moves.map(([id]) => id));
                      const delta = last.delta ?? {};
                      void solve({
                        ...last,
                        delta: {
                          ...delta,
                          pin_guests: [
                            ...(delta.pin_guests ?? []).filter(pin => !moved.has(pin.guest_id)),
                            ...moves.map(([guest_id, table_id]) => ({ guest_id, table_id })),
                          ],
                          unpin_guest_ids: delta.unpin_guest_ids?.filter(id => !moved.has(id)),
                        },
                      });
                    }}
                  >
                    {o.title} · {o.impact}
                  </button>
                ))}
              {failed ? (
                !!failed.infeasible_details?.options.length &&
                  <p>Choose an option to preview it. Your approved plan stays unchanged until you save.</p>
              ) : (
                draft && (
                  <button onClick={() => solve(last)}>Try again</button>
                )
              )}
            </section>
          )}
          {lab ? latest ? (
            <Simulation plan={latest} busy={!!busy}
              clearError={() => { setError(""); setFailed(undefined); }}
              run={scenario => solve({ scenario, delta: scenario.delta })} />
          ) : (
            <section>
              <h2>Start with an approved plan</h2>
              <p>Set up the hall and approve your first seating plan to simulate emergencies.</p>
              <button className="primary" onClick={() => update()}>Set up seating</button>
            </section>
          ) : <fieldset disabled={!!busy}>
            {!draft ? (
              <>
                <div className="event-summary">
                  <span className="eyebrow">Event overview</span>
                  <h1>{event.name}</h1>
                  {(event.couple || event.date || event.venue) && (
                    <p>{[event.couple, event.date && new Date(event.date + "T00:00:00")
                      .toLocaleDateString(undefined, {dateStyle: "long"}), event.venue]
                      .filter(Boolean).join(" · ")}</p>
                  )}
                </div>
                {latest && (
                  <section className="approved-plan">
                    {latest.venue && <svg className="plan-thumbnail" viewBox={`0 0 ${latest.venue.size.width} ${latest.venue.size.height}`} aria-hidden="true">
                      {latest && approvedTables && layoutActiveTables(latest.tables, approvedTables.active).map(table => (
                        <g key={table.table_id} transform={`translate(${table.x} ${table.y})`}>
                          <circle r="30" stroke="currentColor" strokeWidth="8" strokeDasharray="8 8" fill="none" />
                          <circle r="21" fill="currentColor"/>
                        </g>
                      ))}
                    </svg>}
                    <span className="badge approved"><CheckCircle2 size={16} aria-hidden /> Approved</span>
                    <h2>Seating plan · Version {latest.version}</h2>
                    <p>
                      {event.guests} guests · {approvedTables?.active.length} of {latest.tables.length} tables in use
                    </p>
                    {latest.importName && <p className="roster-source">Imported · {latest.importName}</p>}
                    <button className="primary" onClick={() => openPlan(latest)}>
                      View Approved Plan
                    </button>
                    <details>
                      <summary>Version History</summary>
                      {history.map((p) => (
                        <div key={p.version} className="line">
                          <span>
                            v{p.version} ·{" "}
                            {p.approvedAt
                              ? new Date(p.approvedAt).toLocaleString()
                              : "Migrated"}{" "}
                            ·{" "}
                            {p.source === null
                              ? "New layout"
                              : "From v" + p.source}
                          </span>
                          <button onClick={() => openPlan(p)}>
                            View v{p.version}
                          </button>
                          <button onClick={() => update(copy(p))}>
                            Use v{p.version}
                          </button>
                        </div>
                      ))}
                    </details>
                  </section>
                )}
                <h2>Customize seating</h2>
                <div className="columns setup-options">
                  <section className="saved-option" data-available={!!latest}>
                    <History size={23} aria-hidden />
                    <h3>Start from a saved plan</h3>
                    {latest ? (
                      <label>
                        Choose a version
                        <select
                          value={source ?? ""}
                          onChange={(e) => setSource(Number(e.target.value))}
                        >
                          {history.map((p) => (
                            <option key={p.version} value={p.version}>
                              Version {p.version}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <p>Once you approve a plan, you can reuse its hall and guest list here.</p>
                    )}
                    <button
                      disabled={!chosen}
                      onClick={() => chosen && update(copy(chosen))}
                    >
                      Use previous
                    </button>
                  </section>
                  <section className="new-option">
                    <Armchair size={23} aria-hidden />
                    <h3>Set up a new hall</h3>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        rebuild(
                          Number(new FormData(e.currentTarget).get("count")),
                        );
                      }}
                    >
                      <label>
                        Number of tables (4–80)
                        <input
                          name="count"
                          type="number"
                          required
                          min={4}
                          max={80}
                          value={newCount}
                          onChange={(e) => setCustomCount(e.target.value)}
                        />
                      </label>
                      <p role="status" className="capacity-readout">
                        {Number.isInteger(+newCount) &&
                        +newCount >= 4 &&
                        +newCount <= 80
                          ? <><strong>{+newCount * 10}</strong> seat units · 10 per table</>
                          : "Enter 4 to 80 tables."}
                      </p>
                      <button className={latest ? "" : "primary"}>Create seating draft</button>
                    </form>
                  </section>
                </div>
              </>
            ) : (
              <>
                <span className="eyebrow">Unsaved draft</span>
                <div className="line">
                  <h2>
                    {previous ? "Edit seating from version " + previous.version : "Hall and guest list"}
                  </h2>
                  <button
                    onClick={() => {
                      if (confirm("Reset this draft?")) {
                        setReset(reset + 1);
                        if (previous) update(copy(previous));
                        else update();
                      }
                    }}
                  >
                    Reset Draft
                  </button>
                  <button
                    onClick={() => {
                      if (confirm("Discard unsaved draft?")) update();
                    }}
                  >
                    Cancel draft
                  </button>
                </div>
                <DraftEditor
                  key={reset}
                  draft={draft}
                  customHall={customCount !== undefined}
                  change={update}
                  saved={(previous ?? latest)?.guests}
                  generate={(checkedDraft) => solve(empty, checkedDraft)}
                  savedName={(previous ?? latest)?.importName}
                  manual={() => setManual(true)}
                />
              </>
            )}
          </fieldset>}
        </main>
      )}
      {manual && (
        <Overlay
          label="Families and relationships"
          close={() => setManual(false)}
        >
          <ManualFallbackModal
            guests={(draft ?? latest)?.guests ?? []}
            isOpen
            isLoading={!!busy}
            onClose={() => setManual(false)}
            onSubmitDelta={(delta) => solve({ delta })}
          />
        </Overlay>
      )}
      {swap && (
        <SwapDialog
          changes={swap.changes}
          routes={swap.routes}
          cancel={() => {
            setSwap(undefined);
            setNotice(
              "Swap cancelled. Your draft and approved seating are unchanged.",
            );
          }}
          allow={() => {
            if (revision.current !== verifiedRevision.current) return;
            setLab(false);
            setSimulation(swap.plan);
            setSwap(undefined);
          }}
        />
      )}
      <dialog
        ref={confirmation}
        aria-label="Confirm approval"
        onCancel={(e) => {
          if (lock.current) e.preventDefault();
        }}
      >
        <span className="eyebrow">Confirm approval</span>
        <h2>
          Save version {simulation?.version} of {event.name}?
        </h2>
        {proposedTables && (
          <p>
            {proposedTables.active.length} tables in use · {proposedTables.reserve.length} in reserve
            {latest && opened.length > 0 && <><br />Set up {opened.map(t => t.table_id).join(", ")}.</>}
            {latest && cleared.length > 0 && <><br />Clear {cleared.map(t => t.table_id).join(", ")}.</>}
          </p>
        )}
        {!!last.options?.release_pins?.length && (
          <p><strong>This version removes the table pins for {last.options.release_pins.join(", ")}.</strong></p>
        )}
        <p>
          {moved} existing guests will move ·{" "}
          {(simulation?.moves.length ?? 0) - moved} added ·{" "}
          {simulation?.removed.length} removed. All proposed table and guest
          settings will be saved.
        </p>
        {saveError && (
          <>
            <p role="alert">{saveError}</p>
            <button
              disabled={!!busy}
              onClick={async () => {
                if (lock.current) return;
                lock.current = true;
                setBusy("Reloading event…");
                try {
                  const data = await loadEvent(event.id);
                  setData(data);
                  setSource(data.event.latest);
                  confirmation.current?.close();
                  update(proposalDraft());
                  setNotice(
                    "The latest plan is open. Review your draft and generate seating again.",
                  );
                } catch (e) {
                  setSaveError(String(e));
                } finally {
                  lock.current = false;
                  setBusy("");
                }
              }}
            >
              Reload and reapply draft
            </button>
          </>
        )}
        <button disabled={!!busy} onClick={() => confirmation.current?.close()}>
          Back to preview
        </button>{" "}
        <button disabled={!!busy} className="primary" onClick={handleSave}>
          {saveError ? "Retry Save" : "Confirm & Save"}
        </button>
      </dialog>
    </div>
  );
}

function SwapDialog({
  changes,
  routes,
  allow,
  cancel,
}: {
  changes: ReturnType<typeof setupChanges>;
  routes: string[];
  allow: () => void;
  cancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const add = changes.reduce((n, c) => n + Math.max(0, c.after - c.before), 0);
  const release = changes.reduce(
    (n, c) => n + Math.max(0, c.before - c.after),
    0,
  );
  return (
    <dialog ref={ref} aria-labelledby="swap-title" onCancel={cancel}>
      <span className="eyebrow">Wheelchair access</span>
      <h2 id="swap-title">Allow automatic chair swap?</h2>
      {routes.length > 0 && (
        <p className="setup-note">
          <strong>Confirm step-free access to {routes.join(", ")}.</strong>
          Only allow this layout if the venue has accessible routes and enough
          clearance at these tables. Otherwise cancel and restore the venue settings.
        </p>
      )}
      {release > 0 && (
        <p>
          Replace {release} unused wheelchair{" "}
          {release === 1 ? "space" : "spaces"} with{" "}
          <b>{release * 2} regular chairs</b>.
        </p>
      )}
      {add > 0 && (
        <p>
          Remove {add * 2} regular chairs to make room for{" "}
          <b>
            {add} wheelchair {add === 1 ? "space" : "spaces"}
          </b>
          .
        </p>
      )}
      <div className="max-h-[32vh] overflow-auto text-sm">
        {changes.map((c) => (
          <div
            key={c.id}
            className="flex justify-between border-b border-stone-800 py-2"
          >
            <strong>{c.id}</strong>
            <span>
              {c.before} → {c.after} wheelchair spaces
            </span>
          </div>
        ))}
      </div>
      {changes.some((c) => c.after > c.limit && !routes.includes(c.id)) && (
        <p className="rounded-lg bg-[var(--sky-light)] p-3">
          This exceeds the configured wheelchair limit at{" "}
          {changes
            .filter((c) => c.after > c.limit && !routes.includes(c.id))
            .map((c) => c.id)
            .join(", ")}
          . Allow only if the venue can provide the extra clearance at these
          tables.
        </p>
      )}
      <p>
        Allow the swap to preview the new seating. Your approved plan stays the same until you save.
      </p>
      <button onClick={cancel}>Cancel</button>{" "}
      <button className="primary" onClick={allow}>
        Allow swap
      </button>
    </dialog>
  );
}

function Overlay({
  label,
  close,
  children,
}: {
  label: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="overlay" aria-label={label} ref={ref} onCancel={close}>
      {children}
    </dialog>
  );
}
