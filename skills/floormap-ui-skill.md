# SKILL: Interactive 44-Table Floor Map UI (Next.js + Framer Motion)

Read before implementing `frontend/src/components/FloorMap.tsx`.

## 1. SVG Canvas (`viewBox="0 0 1000 700"`)
- Render venue landmarks clearly:
  - Stage / Mandap (top center)
  - 2 Heaters (`H1`, `H2`) with warm amber glow
  - 2 Cold Entrance Doors (`D1`, `D2`) + 2 Side Cold Windows
  - 2 Wide Wheelchair Aisles (dashed lane markers)

## 2. Smooth Seat Gliding Architecture
- Compute every guest's absolute `(gx, gy)` coordinate on the `1000 × 700` SVG instead of nesting inside table `<g>` groups:
  - `gx = table.x + (R + 9) * Math.cos(theta)`
  - `gy = table.y + (R + 9) * Math.sin(theta)`
- Render each guest as `<motion.circle key={guest.guest_id} animate={{ cx: gx, cy: gy }} transition={{ type: "spring", stiffness: 120, damping: 18 }} />`.
- **Result:** Switching between committed state and proposed state makes moved guests smoothly glide across the hall!

## 3. Required V1 Overlays & Controls
1. **Thermal / Draught Toggle:** Colors tables amber (`warmth_score >= 7.5`) vs. icy blue (`draught_risk >= 0.45`) with animated cold-air arrows at doors.
2. **Uncle Conflict Radar Toggle:** Renders dashed SVG `<line>` between conflict pairs with a midpoint distance badge (`"24.2m — SAFE"`).
3. **Preview Approval Banner:** Shows moved guests + `[Approve Plan]` + `[Undo]`.
4. **Infeasible Card:** Displays exact bottleneck + 2 clickable trade-off option buttons that trigger `/seating/solve` with `override_options`.