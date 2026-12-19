# Skill: Shaadi Seating Venue Scene

Use this guide when modifying the 3D wedding venue visualization in `frontend/src/components/ThreeFloorMap.tsx`, its theme, camera, or hover/selection feedback.

## Product boundary

- This is a polished venue-planning SaaS preview, not a game or an architectural CAD tool.
- The 3D scene is presentational. Keep the existing table/guest/venue types, solver behavior, selection ownership, and prop data flow unchanged.
- Read `docs/VENUE_SCENE_DESIGN.md` before changing scene composition or visual tokens.
- Do not add a framework, 3D renderer, external model/texture asset, or post-processing dependency without explicit approval.
- Preserve the existing 2D map and its controls.

## Before editing

1. Read `frontend/AGENTS.md` and the design brief.
2. Inspect `ThreeFloorMap.tsx`, `FloorMap.tsx`, and `frontend/src/types/seating.ts`.
3. Check `git status` before touching scene files; preserve unrelated or user-owned edits.
4. Confirm the installed versions/dependencies in `frontend/package.json`. This project already uses React Three Fiber, Drei, and Three.js.

## Visual requirements

- Use the centralized values in `frontend/src/components/venueTheme.ts` for color and key/ambient light settings; do not scatter palette literals through the scene.
- Maintain the warm oak, cream/ivory, sage/eucalyptus, soft gold/amber palette. Reserve teal for hover, selection, and changed-plan feedback; use muted warm red for conflicts.
- Model room, stage, windows, linens, centerpieces, table settings, lights, lounge, and bar with lightweight procedural geometry. Keep the decorative composition subordinate to live seating data.
- Use `venue.size` to transform source table/stage coordinates; do not hardcode a demo table count or change source table positions to make decor fit.
- Use `Table.max_slot_units` to render capacity and seats. Keep chairs, place settings, and occupied-guest markers separate.
- Couple initials may be configurable through the existing optional prop. Do not add couple-name fields to the event or seating models.

## Rendering and performance

- Reuse geometry/materials where practical and use `InstancedMesh` for repeated chairs, place settings, and bulbs.
- Update instance matrices/colors through the existing R3F lifecycle and set `instanceMatrix.needsUpdate` / `instanceColor.needsUpdate` when mutating them.
- Avoid one point light, React component, or unique material per bulb/guest. Keep shadows bounded and disable optional shadows/lights in low-quality mode.
- Preserve ACES tone mapping, canvas DPR `[1, 2]`, and responsive `Canvas` sizing.
- Do not claim a 60 FPS guarantee without measuring it on representative hardware. Prefer comparing draw calls and frame time with default and dense layouts.
- Avoid adding bloom, ambient-occlusion, particle, or texture systems unless a measured visual need justifies their cost and dependencies.

## Interaction and data safety

- Hover/selection should be subtle and reversible: teal halo, teal table response, compact seat-count tooltip, selected ring, and leader line.
- Keep the selected table controlled by the parent. Do not duplicate or mutate authoritative seating state inside the scene.
- Preserve thermal view, conflict arcs, guest category tokens, proposal highlighting, focus/orbit/walk controls, and low-quality mode.
- Do not add drag-to-seat behavior or new seating actions as a visual-only change.
- Restore the normal cursor when a table hover ends and avoid leaking global listeners or controls on unmount.

## Validation

From `frontend`, run:

1. `npx tsc --noEmit`
2. `npm run lint`
3. `npm run build` if the targeted checks pass and runtime changes warrant a full build.

Manually inspect `Top view`, `Overview`, `Focus table`, hover/selection, thermal/conflict overlays, walk-through, low-quality mode, and both default and dense table layouts. Check that the existing 2D map and seating inspector still receive the same data.
