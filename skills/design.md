# Baithak UI Design Guide

## Purpose

Use this guide when designing Baithak, a wedding event and seating-planning application. The product may have an editorial-style landing page, but it must lead directly into the real event-management and seating workflows rather than acting as a detached marketing site or static mockup.

## Product and audience

Baithak helps wedding planners create events, manage guest lists and family relationships, arrange banquet halls, review seating plans, compare changes, and approve a final arrangement. Events and plans are saved in the current browser.

Design for people who may be planning a large event under time pressure. Make the current event, plan status, guest and seat counts, and next useful action easy to find. Favor clear labels and predictable controls over decorative complexity.

## Visual direction

- **Style:** Contemporary editorial, warm, art-directed, and content-rich.
- **Character:** A refined planner’s notebook: strong headlines, generous margins, fine rules, paper-like surfaces, and carefully framed seating-plan visuals.
- **Editorial influence:** Use contrast, hierarchy, asymmetry, and layered compositions to make useful information feel curated. Keep the interface recognizable as a practical planning tool.
- **Avoid:** Generic Bootstrap layouts, a generic SaaS template, magazine-homepage sections, invented testimonials or pricing, decorative clutter, and print-style page-flip animations. A product landing page is welcome when it explains real Baithak capabilities and connects to the planner.
- **Language:** Write all user-facing copy in clear, natural, plain English. Use short, familiar phrases; avoid jargon, awkward phrasing, lorem ipsum, and AI-sounding promotional copy.

## Design tokens

Use the existing CSS custom properties in `frontend/src/app/globals.css` as the source of truth. Preserve or thoughtfully refine their names rather than introducing competing token systems.

| Purpose | Token / value | Guidance |
| --- | --- | --- |
| Main background | `--ivory: #FCF8E9` | Warm, quiet canvas for the planning workspace. |
| Elevated surface | `--surface: #FFFDF5` | Panels, forms, dialogs, and event cards. |
| Secondary surface | `--paper: #F6EFDE` | Subtle grouped areas and hover fills. |
| Main text | `--ink: #302B27` | Use instead of pure black for comfortable reading. |
| Secondary text | `--muted: #6C6259` | Supporting labels and descriptions; maintain readable contrast. |
| Brand accent | `--wine: #800000` | Primary actions, selected states, and restrained emphasis. |
| Brand hover | `--wine-hover: #600C17` | Hover and active feedback for wine-colored actions. |
| Decorative accent | `--gold: #B99A61` | Fine rules, small details, and premium emphasis; never use as a long-form text background. |
| Borders | `--line: #E6DAC6`, `--rule: #B5A68E` | Separate content without heavy card outlines. |
| Focus | `--focus: #000080` | Clearly visible keyboard focus. |
| Success | `--success: #205D47`, `--success-bg: #E7F1E6` | Approved, valid, or completed states. |
| Error | `--error: #922D35`, `--error-bg: #FFF0ED` | Errors and actionable warnings. |

Use white, charcoal, wine, gold, navy, emerald, and beige as a restrained editorial palette. Gold is decorative rather than a general-purpose surface. Reserve red and green for their semantic meanings where possible. Do not rely on color alone to communicate status.

## Typography

- **Display headings:** Cormorant Garamond (`--font-display`), already configured in the app. Use expressive serif typography for event names and section headings.
- **Body and controls:** Plus Jakarta Sans (`--font-sans`), already configured. Keep form labels, instructions, tables, and buttons highly legible.
- **Metadata and dense values:** JetBrains Mono (`--font-mono`) for compact identifiers or technical values only.
- Create hierarchy with size, weight, line length, and spacing. Keep body text comfortably readable; avoid making operational labels overly small or decorative.
- Reuse the fonts configured by `next/font` in `frontend/src/app/layout.tsx`; do not add remote font dependencies without a clear need.

## Layout and components

- Use CSS Grid and Flexbox to create intentional, slightly asymmetric layouts. Keep forms and action groups aligned and easy to scan.
- Center the main workspace in a comfortable reading width while allowing the floor map to use the available viewport.
- Use paper-like panels, fine borders, subtle shadows, and restrained corner rounding. Reserve stronger framing for the floor plan, important summaries, and dialogs.
- Give each screen a clear headline, concise context, and one visually primary action. Keep secondary actions discoverable without competing with it.
- Use inline SVG icons from the project's existing `lucide-react` dependency. Icons must have accessible names when meaningful and be hidden from assistive technology when decorative.
- Keep error, loading, empty, disabled, selected, and success states visually distinct and explicit.

## Product screens and existing functionality

The redesign must fit the current product rather than replacing it with a new product concept:

1. **Landing page:** Explain the product in plain English, show a clear hero with a “Get started” action, and follow it with feature highlights grounded in existing functionality. Make the primary action enter the existing create-event or event-selection flow; do not create a duplicate onboarding flow.
2. **Events dashboard:** Create an event, search saved events by event or couple name, open an event, and show a useful empty state when no events exist.
3. **Event overview:** Show event details, the current approved plan, plan history, and actions to view or reuse a saved version.
4. **Hall setup and seating draft:** Start from a saved plan or create a hall with 4–80 tables. Support guest imports, guest search, table capacity and accessibility settings, assignments, and pinned guests.
5. **Guest and family management:** Preserve CSV import review and the existing family, relationship, RSVP, accessibility, wedding-side, and family-branch actions.
6. **Planning assistance:** Keep Planner Copilot and manual fallback actions available where they currently appear.
7. **Plan preview and approval:** Show proposed changes and plan metrics; keep compare, edit, discard, approve, and chair-swap confirmation flows understandable.
8. **Floor map:** Preserve the existing 2D and 3D views, overview and focus-table modes, zoom and fit controls, table inspection, venue details, and guest-status visualization.
9. **Feedback and recovery:** Keep loading feedback, save errors, infeasible-plan explanations, retry actions, and available trade-off options clear and accessible.

Do not hide important actions behind decorative elements or change the meaning of approved, proposed, or unsaved plans.

## Motion and interaction

- Use brief, predictable transitions, generally 200–300 ms, for hover, focus, selection, and panel changes.
- Keep plan and workspace transitions subtle: a short fade or restrained slide can convey a change of state. Do not imitate a physical magazine page turn or add elaborate 3D transitions to navigation.
- Preserve any useful existing guest-movement animations in the seating map. Avoid adding motion that obscures a plan or delays an action.
- Interactive elements need clear hover, focus-visible, active, and disabled states. Use a pointer cursor for clickable controls.
- Respect `prefers-reduced-motion`; functionality must remain complete with animation disabled.

## Responsive behavior and accessibility

- Support narrow phones, tablets, and desktop screens without horizontal page overflow.
- Stack multi-column content on small screens. Keep primary actions, forms, dialogs, tables, and map controls usable at touch sizes.
- For the floor plan, provide practical zoom, fit, and inspection controls on mobile instead of shrinking the entire hall to an unreadable size.
- Use semantic headings, buttons, labels, and landmarks. Associate form labels with their controls and keep validation messages beside the relevant field or form.
- Ensure complete keyboard access, visible focus, meaningful accessible names, and sufficient text and control contrast.

## Implementation boundaries

- The frontend is a Next.js App Router application using React, TypeScript, Tailwind CSS, CSS, Framer Motion, and `lucide-react`.
- Before changing a component, inspect its current state, props, styles, and callers. Follow the repository's existing patterns and read applicable `AGENTS.md` instructions.
- Treat the current frontend behavior, data model, local browser storage, API contracts, seating solver, validation rules, and accessibility behavior as requirements to preserve.
- Keep visual changes focused. Do not rewrite backend logic, replace working components with static mockups, fabricate data, add unrelated dependencies, or remove supported workflows.
- Reuse the existing CSS variables and components where practical. Do not create conflicting token definitions or broad CSS overrides that make later maintenance difficult.
- Verify the changed frontend with the available lint, type-check, build, and relevant tests. Resolve regressions introduced by the redesign.

## Done means

- The actual Baithak screens have a consistent, distinctive editorial look that fits wedding planning.
- The landing page explains real product value and its “Get started” action connects to the existing event workflow.
- All existing workflows still work and the interface clearly communicates saved, proposed, approved, loading, and error states.
- The UI uses clear, natural English and remains accessible and responsive.
- Relevant lint, type-check, build, and tests pass, or any pre-existing blockers are clearly identified.