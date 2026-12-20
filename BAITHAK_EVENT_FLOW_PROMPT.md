# Implementation prompt for Baithak's event and seating workflow

## Objective

Act as the full-stack engineer responsible for Baithak, an Indian wedding seating planner. Implement the complete planner journey described below in the existing project. Start by tracing the current state, API contracts, solver, verification and approval paths. Present a short plan identifying the affected components and data migration, then implement and test the flow end to end.

The planner should be able to reopen a wedding, try a different layout or guest list, inspect the result in the hall, and decide whether to keep it. **The last approved plan must survive every action except a successful, explicitly confirmed replacement.** Retain its version in history even then.

## Target user flow

```mermaid
flowchart TD
    Open([Open Baithak]) --> Events[View stored events]
    Events -->|Select an event| Detail[Review event and approved plan]
    Events -->|Create event| New[Enter event details]
    New --> Detail
    Detail --> Customize{Customize seating}
    Customize -->|Use previous| Previous[Copy a saved configuration into a draft]
    Customize -->|New custom| Fresh[Configure a fresh hall in a draft]
    Previous --> Roster[Upload a guest list or reuse the saved roster]
    Fresh --> Roster
    Roster --> Check{Input and capacity checks pass?}
    Check -->|No| Fix[Review issues and edit the draft]
    Fix --> Roster
    Check -->|Yes| Run[Run seating optimization and verification]
    Run --> Result{Solver outcome}
    Result -->|Infeasible| Fix
    Result -->|Timeout or error| Retry[Keep draft and offer retry]
    Retry --> Run
    Result -->|Verified| Preview[Simulate proposed seating in 2D and 3D]
    Preview --> Decision{Planner decision}
    Decision -->|Deny| Denied[Show discarded notification]
    Denied --> Detail
    Decision -->|Approve| Confirm[Show confirmation popup with change summary]
    Confirm -->|Cancel| Preview
    Confirm -->|Confirm save| Store{Save new event version}
    Store -->|Failed or stale| Recover[Keep preview and offer recovery]
    Recover --> Preview
    Store -->|Succeeded| Success[Show saved notification and refresh event]
    Success --> Detail
```

## Existing system to preserve

- Work within Next.js, React, TypeScript, the existing styling system and Three.js venue. Keep the warm wedding aesthetic, existing guest legend, table inspection, accessibility markers, conflict highlights, top view and keyboard walkthrough.
- Inspect `frontend/src/app/page.tsx`, `frontend/src/lib/eventStore.ts`, `frontend/src/types/seating.ts` and the current floor map, scoreboard, Copilot and manual-entry components. Reuse their behavior where compatible. Keep Hinglish requests and structured relationship edits available within the selected event.
- Preserve the Python solver, Pydantic contracts, OR-Tools search, independent verification, local FastAPI service and configured AWS workflow. Check `backend/local_dev_server.py`, `backend/solver_lambda/`, `backend/explainer_lambda/` and `backend/infra/step_functions.asl.json` before extending them.
- Keep existing clients of `GET /init` and `POST /seating/solve` working. Preserve direct local responses and the AWS synchronous execution envelope. Structured guest imports and manual edits bypass natural-language parsing.
- Do not introduce another UI framework, an agent layer, authentication, cloud infrastructure or a deployment requirement for this feature. Use the existing browser persistence model for the first release. State clearly in the UI that events are saved in this browser.

## Screen and interaction requirements

### 1. Open Baithak and view stored events

Make **My Events** the landing screen. Read stored events before deciding what to display. Do not automatically generate the 400-guest demo on launch.

- Show event name, couple, date and venue when known, guest and table totals, last updated time and current approved version. Show **No approved plan** for an event that has never been approved.
- Sort by most recently updated. Provide search by event or couple name, keyboard-accessible event selection and a prominent **Create Event** action.
- When no events exist, explain how to start and offer **Create Event** and an optional **Try Demo**. Isolate demo data under its own event ID.
- Create a unique stable event ID independent of the display name. Save event metadata separately from seating approval so an empty event can be reopened without implying a plan was approved.
- Distinguish loading, empty storage and unreadable data. Never replace unreadable saved data with a blank list or a demo.

### 2. Select an event

Open an event-specific workspace with a way back to **My Events**. Restore the selected event's approved guests, tables, venue geometry, relationships and metrics. Show a clear event name and version throughout. If the selected event has no plan, guide the planner directly to customization.

Provide **Customize Seating**, **View Approved Plan** and **Version History** where applicable. An approved plan is viewable without running the solver again. Switching events must clear transient selections, solver messages and previews belonging to the previous event. Warn before leaving unsaved work.

### 3. Customize using a previous or new configuration

Present two explicit choices.

| Choice | Starting data | Expected behavior |
| --- | --- | --- |
| Use previous | Latest approved version by default, or a selected older version | Copy its venue, tables, rules, roster and assignments into an independent draft. Show the source version. |
| New custom | Fresh hall configuration within the selected event | Enter table count, capacities and supported venue and accessibility settings. Offer an empty roster or an explicit copy of the event roster. |

Disable **Use previous** with an explanation if no saved version exists. Allow editing before import. Show available seat units and accessible positions as settings change. Keep the original snapshot immutable. Never call a global storage reset during customization. Replace destructive reset behavior in this journey with **Reset Draft**.

If table IDs change, identify invalid pins and obsolete assignments. Ask the planner to remap or release invalid pins. Never silently remove them. Preserve event identity when starting a new configuration. A different wedding requires **Create Event**.

### 4. Upload and review the guest list

Provide drag-and-drop, a file picker and a downloadable UTF-8 CSV template. Require a roster before solving. Allow **Use saved guest list** when a roster already exists. CSV is the required import format. Support XLSX only if there is an appropriate maintained reader already available or a clear need for it.

Use a proper CSV parser that supports quoted commas, Unicode names and blank lines. Show accepted formats, file size and row limits before upload. Treat all cell values as data. Do not evaluate formulas or send guest files to a language model.

Use the following CSV contract and map it to the existing guest model. Keep optional columns optional.

| Columns | Meaning |
| --- | --- |
| `guest_id`, `name`, `family_id` | Required stable identifiers and display name. Names may repeat. |
| `is_elderly`, `needs_wheelchair`, `prefers_warmth`, `is_flexible` | Validated boolean attributes. Let the backend derive seat units. |
| `is_pinned`, `current_table_id` | A pinned guest needs a valid table. Validate other supplied assignments against the draft. |
| `avoid_guest_ids` | Semicolon-separated guest IDs for existing separation rules. |
| `spouse_ids`, `parent_child_ids`, `sibling_ids`, `cousin_ids` | Semicolon-separated references mapped to the matching relationship keys. |
| `guardian_ids`, `caregiver_ids` | Required companions listed on the dependent guest's row. |
| `side`, `branch` | Optional bride or groom side and maternal or paternal branch. A branch requires a side. |

Example import for a family with a child and a wheelchair user:

```csv
guest_id,name,family_id,needs_wheelchair,spouse_ids,guardian_ids,caregiver_ids,side,branch
G001,Asha Rao,F01,false,G002,,,bride,maternal
G002,Ravi Rao,F01,false,G001,,,bride,maternal
G003,Tara Rao,F01,false,,G001,,bride,maternal
G004,Leela Rao,F01,true,,,G002,bride,maternal
```

Read the entire file before resolving references so later rows can be referenced. For an existing roster, offer **Replace roster** and **Merge by guest ID** with an explicit review of additions, updates and removals. For merges, preserve omitted columns and document how to intentionally clear a field. Never guess a match by name or surname.

Show an import preview with row numbers, validation messages and totals for guests, families, wheelchair users and required seat units. Let the planner correct the file and re-upload without losing the draft. Apply changes only to the draft after confirmation.

### 5. Verify feasibility before optimization

Show a **Check Feasibility** action and run inexpensive deterministic checks before enabling **Generate Seating**. Share backend validation logic wherever possible. If a server preflight route is necessary, wire it consistently for local and AWS use. Never rely solely on browser checks.

Check at least the following.

- Required fields, unique guest and table IDs, valid types, valid relationship references and no self-links.
- Total seat units against capacity. A wheelchair user consumes two units. Also check accessible tables and their individual wheelchair limits.
- Pin eligibility, pinned capacity, invalid references and separation conflicts involving pinned guests.
- Connected groups of required guardians and caregivers. Each group must fit at an eligible table, satisfy all pins and contain no pair required to sit apart.
- Contradictory family tags, duplicates and removed companions. Explain which rows or guests need attention. Deduplicate reciprocal preferences.

Separate blocking errors from warnings. Give actionable messages such as “The roster requires 102 seat units. This hall provides 100. Add two seat units or revise the roster.” Link each issue to the relevant input step.

Report **Ready to optimize** when these checks pass. Passing preliminary checks does not prove that a complete assignment exists. Invalidate validation and any previous simulation whenever the draft changes.

### 6. Apply the seating algorithm

Send the current draft and selected event ID through the existing solve contract. Use initial mode for fresh seating and repair mode when preserving valid existing assignments. For a historical draft, identify the source version separately from the latest approved version against which the change will be saved.

- Reuse the current greedy construction, CP-SAT search, large-hall improvement, local repair and recovery paths. Keep time budgets and existing solver weights. Do not implement a second solver in the browser.
- Enforce every hard rule, including accessibility, table capacity, pinned seats, conflict distance and required companions. Keep spouses, parent-child pairs, siblings, cousins, family cohesion, side, branch, warmth and stability as weighted preferences.
- Present meaningful progress such as **Checking guest list**, **Finding seats** and **Verifying plan** only when observable. Avoid fabricated percentages. Prevent duplicate submissions and ignore stale results from older drafts or other events.
- Show a simulation only for a feasible, independently verified response. A failed verification, timeout or transport failure must never become an approvable plan.
- For proven infeasibility, show the bottleneck and supported corrective actions. Offer a trade-off only if the app can apply and persist it. Recheck and solve again after a change. If no option is available, guide the planner back to the relevant draft step.
- Preserve the draft on transient failure. Offer retry without re-uploading. Keep the AWS payload within the existing workflow budget by excluding files, historical versions and unrelated events.

### 7. Simulate the proposed result and approve or deny

Label the workspace **Simulation · Unsaved**. Render the proposed assignments and proposed table overrides from the same data in 2D and 3D. Allow the planner to switch between approved and proposed plans without mutating either. Hide comparison when there is no prior plan.

Show who moved, previous and proposed tables, reasons when available, new and removed guests, capacity use, accessibility, stability and unresolved soft preferences. Highlight moved guests in the hall. Keep the existing controls for table selection, guest details, bird's-eye view and perspective walkthrough. Compare only like-for-like scores.

Keep two prominent actions available.

- **Approve Plan** opens a confirmation popup naming the event, proposed version and number of changes. Provide **Confirm & Save** and **Back to Simulation**. Opening the popup must not write data.
- **Deny / Discard** removes the unsaved proposal and pending overrides. Show “Proposal discarded. Your approved plan is unchanged.” Return to the event overview. For an event without an approved plan, keep the event available for setup. Offer **Edit Draft** separately for a planner who wants to revise and rerun.

### 8. Notify and persist safely

Use the confirmation popup before writing. Show a success notification only after persistence succeeds. Example confirmation text is “Save version 4 of Asha and Ravi's wedding? Eight existing guests will move.” Example success text is “Version 4 saved in this browser.” Make dialogs keyboard accessible, restore focus on close and announce status updates to assistive technology.

On confirmation, verify that the proposal still matches the selected event, current draft revision and latest approved base version. Prevent double-clicks from creating duplicate versions. Reject a stale save if another tab has approved a newer plan. Offer to reload and reapply the draft.

Store an immutable snapshot with the event ID, version, approval timestamp, source version, venue, effective tables after overrides, updated guests and relationships, verified metrics and change summary. Refresh the event list and selected event after saving. Do not retain raw uploaded files or send personal data to logs.

Design persistence behind a small event repository with operations to list, create, load, read history and approve a version. Prefer browser IndexedDB transactions for multi-event history and atomic version checks if the existing single localStorage record is insufficient. Do not silently swallow write failures. On storage failure, preserve the prior approved version and keep the simulation open with **Retry Save**.

Migrate the existing `baithak_v1_event_state` record into the event collection once. Preserve its ID, version and assignments. Make migration idempotent, verify the copy before marking migration complete and leave the original recoverable if migration fails. Do not invent earlier versions.

## Implementation sequence

1. Trace existing initialization, storage, proposal and approval paths. Identify where current reset or error handling could lose an approved plan.
2. Add the event repository, legacy migration and event dashboard. Verify event isolation and reload behavior.
3. Add draft customization, CSV template, import review and preflight checks.
4. Connect validated drafts to existing solver and verification paths. Handle infeasibility, timeouts and late responses.
5. Connect simulation, comparison, denial, confirmation, atomic approval, notifications and history.
6. Run automated tests and exercise the complete user flow in a browser. Document how to run the feature and any remaining limitations.

## Acceptance tests

| Scenario | Expected outcome |
| --- | --- |
| First launch with no saved event | Empty dashboard with Create Event and optional demo. No automatic demo solve. |
| Existing single-event installation | The original event appears exactly once after repeated reloads, with assignments intact. |
| Two weddings with overlapping guest IDs | Selecting, editing and approving one wedding leaves the other unchanged. |
| Use previous or new custom, then cancel | The approved event and its history remain unchanged. |
| Upload the four-row example | Four guests require five seat units. Required companion pairs share tables in every verified proposal. |
| Invalid CSV, missing guardian or conflicting pins | Show actionable issues and block generation until corrected. |
| Preflight passes but no global solution exists | Explain the conflict and allow revision. No approval or storage occurs. |
| Solve timeout or verification failure | Preserve draft and previous plan. Offer retry without showing an approvable result. |
| Switch 2D and 3D during simulation | The same guests, moves, relationships and table assignments appear in both views. |
| Deny or cancel confirmation | Denial discards the proposal. Canceling confirmation returns to the preview. Neither creates a version. |
| Approve twice rapidly, then reload | Exactly one new version is saved and restored with all guest and table changes. |
| Storage failure, stale tab or late solver response | No overwrite, misleading success message or cross-event proposal. Provide an actionable recovery path. |
| Large hall | Exercise the existing 400-guest scenario and 800-guest workflow payload regression. Report measured timing and payload size. |

## Required handoff

Return a concise implementation summary, changed files, migration behavior, test results and any open limitations. Include screenshots of the event list, import review, feasibility error, simulation and approval popup. Distinguish locally tested functionality from AWS deployment. Do not claim an untested deployment or a guaranteed globally optimal seating plan.
