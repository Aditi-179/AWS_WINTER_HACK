---

### File 5: `docs/V2_BAITHAK_ROADMAP.md` (Remembered V2 Product Plan)

```markdown
# V2_BAITHAK_ROADMAP.md — Full "Baithak" Product Upgrade

**DO NOT BUILD UNTIL V1 IS 100% WORKING AND TESTED.**
Once the V1 prototype is complete and demo-ready, upgrade it into **Baithak** (multi-device, responsive PWA wedding-tech product) in this order:

## V2 Upgrade Step 1: Shared Multi-Device State (DynamoDB)
- Create 1 Amazon DynamoDB table: `BaithakEvents` (Partition Key: `event_id`).
- Add `state_lambda` with 2 routes:
  - `GET /event/{eventId}` → returns `{ event_id, version, tables, guests, last_explanation }`.
  - `POST /event/{eventId}/approve` → atomically writes approved `tables` + `guests` and increments `version`.
- Update `frontend/src/lib/eventStore.ts` to read/commit via these endpoints and poll every `3s` on mobile views.

## V2 Upgrade Step 2: Desktop Planner Studio Enhancements (`/`)
1. **CSV Guest Upload (`PapaParse`):**
   - Allow uploading custom `.csv` guest lists (`name, family_id, is_elderly, needs_wheelchair, prefers_warmth, avoid_name`) + a `"Download Sample 400-Guest CSV"` button.
2. **Zone Paint Brushes:**
   - Add quick toolbar brushes (`🔥 Heater Warm`, `❄️ Cold Draught`, `♿ Wheelchair Aisle`, `Standard`)—clicking any table toggles its properties and recalculates local `warmth_score` / `draught_risk`.
3. **VIP Pinning UI:**
   - Add a `📌 Pin Guest / Lock Table` toggle inside the Table Inspector (`guest.is_pinned = true` is ALREADY supported by the V1 OR-Tools solver!).
4. **Live QR Code Badge:**
   - Render a scannable QR code (`qrcode.react`) in the top bar pointing to `https://<amplify-domain>/find/sharma-winter-2026`.

## V2 Upgrade Step 3: Mobile View 1 — Usher Gate Mode (`/gate/[eventId]`)
- Mobile-first UI for the coordinator standing at the wedding entrance:
  - Big thumb-friendly **"Log Walk-In Family"** form & Hinglish quick-send (hits the exact same Step Functions `/seating/solve` pipeline!).
  - Live arrival notification showing where the newly approved family should be escorted (`"Escort Verma Family (5) → Table 2, Left of Stage"`).
  - Walk-in check-in toggle (`checked_in: true`) for arriving guests.

## V2 Upgrade Step 4: Mobile View 2 — Guest QR Finder (`/find/[eventId]`)
- Zero-friction guest lookup page opened by scanning the entrance QR code (no app download):
  - Search bar (`"Enter your name or family..."`) with instant fuzzy match.
  - Displays: **Table Number**, **Zone** (*Warm Heater Zone / Wheelchair Accessible*), **Tablemates**, and a **simplified mobile mini-map** pulsing at their table with plain-English walking directions from the Main Entrance.
  - Auto-refreshes when `version` increments in DynamoDB so newly approved late guests appear live on judges' phones.

## V2 Upgrade Step 5: PWA Polish
- Add `public/manifest.json`, app icons, and mobile viewport meta tags so **Baithak** can be added to a phone's home screen as an installable PWA.