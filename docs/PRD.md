---

### File 2: `docs/PRD.md` (Product Requirements Specification)

```markdown
# PRD / PRS — Baithak (Shaadi Seating Solver)

## 1. Product Vision
**Baithak** is an intelligent winter-wedding seating orchestrator.
- **V1 (Hackathon Core Prototype):** Solves the 400-guest winter seating problem end-to-end—protecting grandparents from cold entrance draughts, reserving wheelchair clearance, keeping feuding uncles apart, managing warm-table scarcity, and minimally adjusting seats on last-minute Hinglish RSVPs or walk-ins.
- **V2 (Product Upgrade — see `V2_BAITHAK_ROADMAP.md`):** Expands V1 into a dual-view SaaS product with Desktop Planner Studio (CSV upload, zone painting, VIP pinning) + Mobile Usher Gate Mode + Scannable Guest QR Finder synced via DynamoDB.

## 2. V1 Core Features (Build First)

### F1: Interactive 2D Banquet Floor Map (Main Canvas)
- Displays **44 round tables** (`T1`–`T44`) on a `1000 × 700` virtual hall layout:
  - **Stage / Mandap** at top center.
  - **2 Heaters (`H1`, `H2`)** creating scarce warm zones near top-left & top-right.
  - **2 Main Doors (`D1`, `D2`)** at bottom + **2 Cold Windows** on left/right creating winter draught zones.
  - **2 Wide Wheelchair Aisles** servicing **10 accessible tables**.
- **Color-Coded Seat Dots:** Gold = Elderly, Cyan = Wheelchair (2 slot-units), Red Ring = Conflict-flagged Uncle, Emerald/Slate = General/Flexible guests.
- **Table Inspector:** Clicking any table opens a detail card showing seated guests, Warmth Score (`0–10`), Draught Risk (`0–1`), Wheelchair Accessibility, and placement rationale.

### F2: Visual Diagnostic Toggles
1. **Thermal & Draught View:** Colors tables warm amber (heaters) vs. icy blue (cold draughts) + subtle wind indicators at doors so judges immediately understand warm-table scarcity.
2. **Uncle Conflict Radar:** Draws dashed lines across the hall connecting feuding pairs with distance in meters (`e.g., 24.2m — SAFE ✅`).

### F3: Planner Copilot (Hinglish Input + Live Activity Strip)
- Natural-language chat input supporting English and Hinglish + **3 One-Click Demo Presets** + **Manual "Add Family" Fallback Form**.
- **Live Activity Strip** tracks Step Functions execution:
  `Reading RSVP → Solving Seats (OR-Tools) → Verifying Rules → Ready for Approval`

### F4: Before / After Glide Preview & Approve / Undo
- Proposed updates never overwrite committed seats silently.
- Moved guests **glide smoothly** from old tables to new tables in Preview Mode.
- Sidebar lists exact moves (`Rohan: T2 → T36`) + Stability % (`98.75% undisturbed`) + **`[Approve Plan]`** and **`[Undo / Discard]`** buttons.

### F5: Impossible Request Handling ("Knowing When to Say No")
- When requested wheelchairs or seats exceed physical safety limits, the system **refuses cleanly**, explains the exact bottleneck, and offers **2 clickable trade-off options** (e.g., converting 3 aisle-adjacent tables to wheelchair-accessible by removing 2 chairs each).

## 3. V1 Acceptance Criteria (Stage Demo Script)
1. **Initial Hall:** 400 guests seated across 44 tables (`0` uncle conflicts, `100%` elderly safe from high draught, `6` wheelchairs on accessible tables).
2. **Visual Proof:** Thermal View & Uncle Radar toggles work cleanly.
3. **Late Hinglish RSVP:** Submit *"Verma family aa rahi hai, 5 log, dadi wheelchair pe hain."* → `<= 10` flexible guests glide to new tables → Click **Approve** → `405` guests seated.
4. **Impossible Request:** Submit *"6 more guests on wheelchairs just arrived."* → Returns `INFEASIBLE` (`13 needed vs 10 max`), explains why, and shows 2 trade-off buttons (clicking an option solves it!).
5. **Fallback Form:** Adding a family via the manual modal succeeds without calling the AI parser.