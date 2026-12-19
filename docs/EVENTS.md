# Baithak events

Run the local API in backend with `.venv\Scripts\python.exe -m uvicorn local_dev_server:app --port 8000` and the Next app in frontend with `npm.cmd run dev`. Restart an older API after pulling the change. Visit http://localhost:3000. The browser origin, including its port, determines which weddings appear.

1. Create an event, then choose New custom or copy a version. A fresh hall uses GET /init with layout_only=true and num_tables. It does not create guests or run the solver.
2. Download the CSV header. Supply guest_id, name and family_id for every record. Use stable text IDs, UTF-8, comma delimiters, double quotes around values containing commas, and semicolons within link fields. CSV limits are 1 MiB and 800 guests. Merge preserves missing columns and clears optional fields with explicitly blank cells. Replace omits absent IDs. Check both ends of reciprocal preferences when removing a link.
3. Confirm the roster into the draft. Check Feasibility checks local constraints. Generate Seating calls POST /seating/solve for the authoritative solution and verification. Use Plan details to inspect moves relative to the latest approved version. Solver stability refers to the supplied starting assignments.
4. Approve Plan opens a confirmation. Only Confirm & Save commits a version. Drafts and simulations live in memory. Leaving the workspace discards them. Reset Draft returns a previous draft to its source or a fresh draft to setup.

IndexedDB database baithak-events stores metadata and immutable snapshots keyed by event ID and version. The first successful list operation reads baithak_v1_event_state, copies its only available version, checks the copy and marks migration in one transaction. The original localStorage item remains intact. No historical approval time is inferred. The latest version check and both approval writes share a transaction. On stale saves, reload and reapply retains the proposed roster for review. It does not automatically merge concurrent edits. Browser storage can be lost if the site data is cleared.

## Checks

From backend run `.venv\Scripts\python.exe -m pytest tests -q`. From frontend run `npm.cmd run lint`, `npx.cmd tsc --noEmit`, `npm.cmd run build` and `node --experimental-strip-types --test tests/roster.test.mjs` with Node 22.19 or equivalent. For the isolated Chrome test install the test runner with `npm.cmd install --prefix .checks --no-save --ignore-scripts playwright-core`. Start both services and run `node tests/events.mjs` from frontend. This uses a temporary browser profile, exercises the local API and writes screenshots to docs/screens.

Measured locally using the same pin repair and compact JSON serialization as test_large_repair_workflow_fits_state_limit. Times are single observations in milliseconds. Sizes are bytes at the workflow request, solver output and explainer output.

| Guests | Initial | Repair with explanation | Request | Solver | Explainer |
| --- | --- | --- | --- | --- | --- |
| 400 | 141 | 148 | 99,910 | 105,442 | 92,094 |
| 800 | 251 | 154 | 198,326 | 209,052 | 183,915 |

These are local handler measurements. Long names, dense relationships and large movement reports can increase payloads beyond the Step Functions limit. No AWS deployment was performed.
