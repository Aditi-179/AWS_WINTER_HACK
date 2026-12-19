"use client";
import { useEffect, useState, useRef } from "react";
import { Flower2, Plus, CalendarDays } from "lucide-react";
import { createEvent, loadEvent, listEvents, type Wedding } from "@/lib/events";
import { Workspace } from "@/components/Workspace";
import "./planner.css";

export default function Home() {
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
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  }, []);
  async function open(id: string) {
    setBusy(true);
    setError("");
    try {
      setSelected(await loadEvent(id));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (selected)
    return (
      <Workspace
        key={selected.event.id}
        initial={selected}
        back={() => {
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
  return (
    <div className="app-shell">
      <header className="bar">
        <Flower2 /> <strong className="brand">Baithak</strong>
        <span>Saved in this browser</span>
      </header>
      <main className="desk">
        <div className="line">
          <h1>My Events</h1>
          {events && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => dialog.current?.showModal()}
            >
              <Plus size={16} /> Create Event
            </button>
          )}
        </div>
        {error && (
          <p role="alert">
            Could not read events. {error}{" "}
            <button onClick={refresh}>Retry</button>
          </p>
        )}
        {!events && !error && <p role="status">Reading saved events…</p>}
        {events?.length === 0 && (
          <section className="welcome">
            <Flower2 size={46} />
            <h2>Plan your first wedding</h2>
            <p>
              Create an event, choose a hall and bring your guest list. You can
              review every seat before saving.
            </p>
          </section>
        )}
        {!!events?.length && (
          <>
            <input
              type="search"
              aria-label="Search events"
              placeholder="Search by wedding or couple"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="cards">
              {visible?.map((w) => (
                <button
                  className="paper"
                  key={w.id}
                  disabled={busy}
                  onClick={() => open(w.id)}
                >
                  <strong>{w.name}</strong>
                  {w.couple}
                  <span>
                    <CalendarDays size={15} />{" "}
                    {[w.date, w.venue].filter(Boolean).join(" · ") ||
                      "Details pending"}
                  </span>
                  <span>
                    {w.guests} guests · {w.tables} tables
                  </span>
                  <b>
                    {w.latest === null
                      ? "No approved plan"
                      : "Approved v" + w.latest}
                  </b>
                  <small>Updated {new Date(w.updated).toLocaleString()}</small>
                </button>
              ))}
            </div>
            {!visible?.length && <p>No matching weddings.</p>}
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
              if (!get("name")) return setError("Enter an event name");
              setBusy(true);
              try {
                const event = await createEvent({
                  name: get("name"),
                  couple: get("couple"),
                  date: get("date"),
                  venue: get("venue"),
                });
                setSelected({ event, history: [] });
                setError("");
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <h2>Create Event</h2>
            {["name", "couple", "date", "venue"].map((k) => (
              <label key={k}>
                {k === "name" ? "Event name" : k}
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
              Create Event
            </button>
          </form>
        </dialog>
      </main>
    </div>
  );
}
