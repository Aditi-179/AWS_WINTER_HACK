"use client";
import { useEffect, useState, useRef } from "react";
import { Flower2, Plus, CalendarDays, ArrowUpRight, HardDrive, Search, MapPin, Users, Armchair } from "lucide-react";
import { createEvent, loadEvent, listEvents, type Wedding } from "@/lib/events";
import { Workspace } from "@/components/Workspace";
import Link from "next/link";

export default function Events() {
  const [routeKey, setRouteKey] = useState(0);
  const [events, setEvents] = useState<Wedding[]>(),
    [selected, setSelected] = useState<Awaited<ReturnType<typeof loadEvent>>>();
  const [error, setError] = useState(""),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  async function refresh() {
    setError("");
    try {
      setEvents(await listEvents());
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => {
    let active = true;
    let sequence = 0;
    async function restore() {
      const current = ++sequence;
      const id = new URLSearchParams(location.search).get("event");
      try {
        const data = id ? await loadEvent(id) : undefined;
        if (!active || current !== sequence) return;
        setSelected(data);
        setRouteKey(k => k + 1);
        if (!data) await refresh();
      } catch {
        if (!active || current !== sequence) return;
        setSelected(undefined);
        await refresh();
        setError("This saved event is unavailable in this browser.");
      }
    }
    void restore();
    window.addEventListener("popstate", restore);
    return () => { active = false; window.removeEventListener("popstate", restore); };
  }, []);
  async function open(id: string) {
    setBusy(true);
    setError("");
    try {
      const data = await loadEvent(id);
      window.history.pushState(null, '', '/events?event=' + encodeURIComponent(id));
      setSelected(data);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (selected)
    return (
      <Workspace
        key={selected.event.id + ':' + routeKey}
        initial={selected}
        back={() => {
          window.history.pushState(null, '', '/events');
          setSelected(undefined);
          setEvents(undefined);
          setSearch("");
          void refresh();
        }}
      />
    );
  const visible = events?.filter((w) =>
    (w.name + " " + w.couple)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const createButton = (
    <button className="primary create-event" disabled={busy}
      onClick={() => dialog.current?.showModal()}>
      <Plus size={18} aria-hidden /> Create Event
    </button>
  );
  return (
    <div className="app-shell dashboard">
      <header className="bar">
        <div className="masthead">
          <Flower2 aria-hidden="true" />
          <Link href="/" className="brand" aria-label="Baithak home">Baithak</Link>
          <span className="eyebrow">Wedding seating planner</span>
          <span className="storage"><HardDrive size={16} /> Saved in this browser</span>
        </div>
      </header>
      <main className="desk">
        <div className="line page-heading">
          <h1>My Events</h1>
          {!!events?.length && createButton}
        </div>
        {error && (
          <p role="alert">
            Could not open your events. {error}{" "}
            <button onClick={refresh}>Retry</button>
          </p>
        )}
        {!events && !error && <p role="status">Reading saved events…</p>}
        {events?.length === 0 && (
          <section className="welcome">
            <div>
              <span className="eyebrow">No events yet</span>
              <h2>Create your first event</h2>
              <p>Name the wedding, add your guest list and arrange the tables. You can preview the hall before you approve the plan.</p>
              {createButton}
            </div>
            <div className="illustration">
              <TableSketch />
              <Sprig /><Sprig />
            </div>
          </section>
        )}
        {!!events?.length && (
          <>
            <div className="index-tools">
              <span className="eyebrow" role="status">
                {visible?.length} {visible?.length === 1 ? "event" : "events"}
              </span>
              <label className="search"><Search size={17} />
              <input
              type="search"
              aria-label="Search events"
              placeholder="Search by event or couple"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
              </label>
            </div>
            <div className="cards">
              {visible?.map((w) => (
                <button
                  className="paper"
                  key={w.id}
                  disabled={busy}
                  onClick={() => open(w.id)}
                >
                  <span className="card-date">
                    <CalendarDays size={17} aria-hidden />
                    {w.date ? new Date(w.date + "T00:00:00").toLocaleDateString(undefined, {dateStyle: "long"}) : "Date to be confirmed"}
                    <ArrowUpRight size={21} aria-hidden />
                  </span>
                  <span className="identity">
                    <strong>{w.name}</strong>
                    {w.couple && <span>{w.couple}</span>}
                    {w.venue && <span className="location"><MapPin size={15} aria-hidden />{w.venue}</span>}
                  </span>
                  <span className="event-info">
                    <b className={w.latest === null ? "badge" : "badge approved"}>
                      {w.latest === null ? "No approved plan" : "Approved v" + w.latest}
                    </b>
                    <span><Users size={15} aria-hidden />{w.guests} guests</span>
                    <span><Armchair size={15} aria-hidden />{w.activeTables == null
                      ? `${w.tables} tables in hall` : `${w.activeTables}/${w.tables} tables in use`}</span>
                  </span>
                  <small>Updated {new Date(w.updated).toLocaleDateString(undefined, {dateStyle: "medium"})} at {new Date(w.updated).toLocaleTimeString(undefined, {timeStyle: "short"})}</small>
                </button>
              ))}
            </div>
            {!visible?.length && <p>No events match your search. Try another event or couple’s name.</p>}
          </>
        )}
        <dialog
          ref={dialog}
          aria-label="Create event"
          onClose={() => setError("")}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const data = new FormData(e.currentTarget);
              const get = (k: string) => String(data.get(k)).trim();
              if (!get("name")) return setError("Enter an event name.");
              setBusy(true);
              try {
                const event = await createEvent({
                  name: get("name"),
                  couple: get("couple"),
                  date: get("date"),
                  venue: get("venue"),
                });
                window.history.pushState(null, '', '/events?event=' + encodeURIComponent(event.id));
                setSelected({ event, history: [] });
                setError("");
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <span className="eyebrow">Wedding details</span>
            <h2>Create Event</h2>
            {["name", "couple", "date", "venue"].map((k) => (
              <label key={k}>
                {k === "name" ? "Event name" : k === "couple" ? "Couple’s names" : k === "date" ? "Wedding date" : "Venue"}
                {k !== "name" && <small>Optional</small>}
                <input
                  name={k}
                  required={k === "name"}
                  type={k === "date" ? "date" : "text"}
                />
              </label>
            ))}
            {error && <p role="alert">{error}</p>}
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>{" "}
            <button className="primary" disabled={busy}>
              {busy ? "Creating…" : "Create Event"}
            </button>
          </form>
        </dialog>
      </main>
    </div>
  );
}

function Sprig() {
  return (
    <svg aria-hidden="true" className="sprig" viewBox="0 0 135 160" fill="none" stroke="currentColor">
      <path d="M3 155Q24 64 121 14M11 130Q3 59 42 4M30 92Q67 51 124 61" />
      {[[17,108,15],[24,90,-8],[36,70,33],[54,60,10],[75,44,56],[94,29,27],[11,76,-16],[20,49,25],[33,25,15],[80,64,104],[96,60,62]].map(([x,y,r]) => (
        <g key={x} transform={`translate(${x} ${y}) rotate(${r})`}>
          <path d="M0 0Q-17 -10 0 -30Q15 -10 0 0Z" fill="currentColor" fillOpacity=".24" />
          <path d="M0 0V-26M0 -6L-5 -14M0 -12L5 -19" strokeWidth=".7" />
        </g>
      ))}
      {[[26,99],[60,49],[118,61],[115,17]].map(([x,y]) => (
        <g key={x} transform={`translate(${x} ${y})`} fill="var(--wine-hover)">
          {Array.from({length:8},(_,i)=><ellipse key={i} transform={`rotate(${45*i})`} cy="-7" rx="4" ry="7" />)}
          <circle r="4" fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

// A seating sketch for the empty event list, independent of live hall data.
function TableSketch() {
  return (
    <svg className="table-sketch" viewBox="-150 -150 300 300" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.3">
      {Array.from({length: 20}, (_, i) => (
        <g key={i} transform={`rotate(${18*i})`} stroke="var(--gold)" strokeWidth=".85">
          <path d="M-23 -140Q-7 -139 0 -149Q7 -139 23 -140" />
          <path d="M0 -143Q-14 -149 -16 -142Q-7 -139 0 -143M0 -143Q14 -149 16 -142Q7 -139 0 -143" />
        </g>
      ))}
      <circle r="141" strokeDasharray="1 5" />
      <circle r="103" fill="var(--surface)" />
      <circle r="98" />
      {Array.from({length: 10}, (_, i) => (
        <g key={i} transform={`rotate(${i * 36})`}>
          <rect x="-17" y="-132" width="34" height="23" rx="8" fill="var(--surface)" />
          <path d="M-17 -121 Q0 -130 17 -121 M-20 -86v25 M20 -86v25" />
          <circle cy="-74" r="15" />
          <circle cy="-74" r="11" />
          <path d="M0 -46 Q14 -36 0 -26 Q-14 -36 0 -46Z" fill="var(--paper)" />
          <circle cy="-51" r="2" fill="currentColor" />
        </g>
      ))}
      <g strokeWidth=".65">
        {Array.from({length: 12}, (_, i) => (
          <g key={i} transform={`rotate(${30*i})`}>
            <path d="M0 -10 Q-10 -16 0 -31 Q10 -16 0 -10" fill="var(--wine)" />
            <path d="M0 -12V-27" stroke="var(--gold)" />
          </g>
        ))}
        <circle r="12" fill="var(--paper)" />
        <circle r="8" fill="var(--gold)" />
      </g>
    </svg>
  );
}
