# Shaadi Seating 3D Venue Scene Design

**Status:** implementation brief  
**Scope:** the 3D venue presentation only. The seating model, solver, event state, 2D floor map, and their data flow remain authoritative and unchanged.

## Product intent

Make the 3D scene read as a polished venue-planning preview rather than a game board or engineering diagram. It should feel like an elegant Indian wedding reception hall at golden hour, while keeping the seating information legible and interactions restrained enough for a professional SaaS product.

The scene is an illustrative, procedural visualization, not a photorealistic architectural model. Use simple, well-proportioned geometry, warm indirect-feeling fill, coherent scale, and a quiet material palette. Do not add a new renderer, framework, asset pipeline, or seating workflow.

## Visual system

| Surface or state | Direction |
| --- | --- |
| Main floor | Honey-oak planks, subtle board-to-board value variation, narrow seams, satin rather than mirror gloss |
| Room shell | Warm charcoal-brown, approximately 0.3 world units thick, with a slim warm top trim |
| Table linen and chairs | Ivory and cream with enough value contrast to read against the oak |
| Stage and bar | Darker oak, crisp trim, pale linen/marble accents |
| Greenery and flowers | Sage/eucalyptus greens with ivory-white flowers; use sparingly at focal points |
| Metal and candlelight | Soft antique gold and warm amber, never saturated yellow |
| Interaction | Teal is reserved for hover, selection, and changed-plan feedback |
| Conflict | Muted warm red; clear but secondary to the seating plan |

Color values and key/ambient light intensities belong in `frontend/src/components/venueTheme.ts`. Prefer restrained roughness and modest emissive values. Avoid high-contrast black shadows, saturated UI-like outlines, excessive particle effects, or decorative motion that competes with the seating plan.

## Scene composition

The world is 40 by 28 units. Backend venue points are mapped from `venue.size` into world X/Z coordinates; preserve this transform so table placement remains data-driven.

1. **Hall and floor:** model the floor as a warm oak base with visible, consistent plank seams and subtle variation. Build the three visible perimeter walls and top wall as a thin, warm dark shell with a raised edge trim. Leave the top-center entrance opening clear.
2. **Windows and entrance:** place two tall framed windows on the entrance wall near its corners and one tall narrow window on each side wall. Give glazing a soft daylight tint without turning it into a luminous flat panel. Keep the paired entrance doors centered and frame them with restrained procedural white flowers and trailing greenery. Preserve a small opening in the left wall for the side door.
3. **Stage:** follow `venue.stage` for position and dimensions. Use a shallow chamfered platform around 0.4 units high, darker oak trim, and a low head table with floor-length cream linen, two couple chairs, a small floral runner, and a few warm candles. Keep the stage visually distinct without obscuring nearby data-driven tables.
4. **Dance floor:** place a slightly raised ivory marble-look square at the hall center with fine tile joints. Render a configurable couple monogram as floor-facing serif text with a restrained gold color and a small botanical flourish. `coupleNames` is optional because the event model currently has no couple-name field; default to `C & T` and do not change the model to add one.
5. **Guest tables:** render exactly the tables and seat capacities supplied by the existing `Table[]` data. Use a round cream-clothed table, a low green-and-white centerpiece, and one chair/place setting per capacity slot. Keep chairs, place settings, and guest tokens separate so empty and occupied seats remain distinguishable. Use instancing for repeated chair parts, plates, napkins, glasses, and light bulbs.
6. **Supporting decor:** add restrained potted topiary at corners/walls, a compact cream lounge group at the lower left, and a wood/marble buffet or bar at the lower right. These should frame the layout, not compete with table positions.
7. **Fairy lights:** use a small number of gentle catenary runs around the dance floor, with instanced warm bulbs. A few emissive sources can suggest glow; avoid a dense point-light-per-bulb design.

## Camera, lighting, and controls

- Start in a high three-quarter view that shows the complete hall. Keep the existing `Top view`, `Overview`, `Focus table`, and walk-through modes available; animate camera changes rather than snapping.
- Orbit controls use damping, a minimum zoom that prevents clipping into the scene, a maximum zoom that still frames the room, and a polar-angle limit that prevents going underneath the floor.
- Use ACES filmic tone mapping and clamp device pixel ratio to 2. Prefer a warm directional key from the window side and a cream hemisphere fill. Use soft shadows with bounded shadow maps; low quality disables shadows and optional point lights.
- Keep ambient, key, and emissive values centralized in the venue theme. Small emissive elements may suggest candle and fairy-light glow. Do not add post-processing or another dependency just to obtain bloom; first validate that restrained emissive geometry is enough at the target device budget.
- R3F `Canvas` already handles responsive sizing and uses `dpr={[1, 2]}`. Keep the canvas inside its existing responsive container and avoid fixed-pixel camera assumptions.

## Interaction and information hierarchy

- Hovering a table uses the existing pointer events to show a compact tooltip with its label and occupied/capacity count. Add a soft teal floor halo and a restrained linen tint; use the pointer cursor.
- Selecting a table keeps the existing inspector and side-panel flow. Show a stronger, gently pulsing teal ring and a dashed leader to the panel, without changing selected-table state ownership.
- Changed tables/guests in a proposal or applied plan may use the same teal accent at lower intensity. Preserve thermal coloring, conflict visualization, and guest category tokens.
- Conflict arcs remain a planning aid and should be thin, muted red, and legible without dominating a top view.
- The 3D view visualizes the seating supplied by props. It must not create or mutate guests, tables, seat assignments, solver payloads, or event state. Do not introduce drag-to-seat behavior unless the product data flow is separately designed and approved.
- Interaction transitions should feel quick and calm (roughly 200–300 ms); avoid game-like score effects, loud pulses, or gratuitous animation.

## Component boundaries

Keep the scene in the existing React Three Fiber/Three.js stack and retain clear, locally defined scene components:

- `Hall`, `Floor`, and `Window` for room shell and finish
- `Stage` and `DanceFloor` for focal areas and monogram
- `RoundTable`, `Chair`, `PlaceSetting`, `Centerpiece`, and guest tokens for data-driven seating
- `FairyLights`, `Plants`, `LoungeCorner`, and `Bar` for decoration
- `Lighting`, `CameraRig`, and walk-through controls for scene environment and navigation

Keep palette and numeric light settings in the one theme file. Prefer shared geometry/materials and instanced repeated props over a mesh/material allocation per guest. Keep `Table`, `Guest`, `EventState`, and venue types unchanged.

## Implementation sequence

1. Confirm baseline edits and preserve existing behavior and data flow.
2. Centralize visual tokens and finalize the room composition using procedural geometry.
3. Refine seating geometry and interaction states while retaining current table and guest props.
4. Validate TypeScript, lint, build, and the 3D/2D view controls.
5. Compare a top-view screenshot against the supplied wedding-hall reference where available; inspect dense table layouts as well as the default event.

## Verification checklist

- The top view shows warm planks, room edges/windows/entry, stage/head table, ivory dance floor/monogram, lights, round tables/chairs/centerpieces, plants, lounge, and bar.
- Table positions and chair counts respond to the same input props as before; no seating types or solver code change.
- Hover, selection, tooltip, leader line, thermal view, conflict view, focus camera, walk mode, and low-quality mode still work.
- More than the demo table count remains data-driven; repeated props use instancing and the low-quality path is usable.
- The scene remains legible at narrow viewport sizes and device pixel ratios above 2 are clamped.

## References consulted

- [Three.js `WebGLRenderer`](https://threejs.org/docs/pages/WebGLRenderer.html) — output color space, renderer configuration, and tone-mapping context.
- [Three.js `MeshStandardMaterial`](https://threejs.org/docs/pages/MeshStandardMaterial.html) — physically based roughness and emissive material properties.
- [Three.js `InstancedMesh`](https://threejs.org/docs/pages/InstancedMesh.html) — repeated mesh transforms, instance-color updates, and resource lifecycle.
- [React Three Fiber `Canvas`](https://r3f.docs.pmnd.rs/api/canvas) — shadows, DPR, and responsive canvas configuration.
- [React Three Fiber performance guidance](https://r3f.docs.pmnd.rs/advanced/scaling-performance) — resource reuse, instancing, and render-loop cost.
- Repository implementation and constraints: `frontend/src/components/ThreeFloorMap.tsx`, `frontend/src/components/FloorMap.tsx`, and `frontend/src/types/seating.ts`.
