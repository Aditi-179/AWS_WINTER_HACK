# Codex Prompt: Build Baithak’s Landing Page

Read `skills/design.md` and follow it as the visual source of truth. Build a polished, responsive landing-page experience for Baithak that leads into the application's existing wedding event and seating-planning flow.

Before editing, inspect the current frontend, repository instructions (including applicable `AGENTS.md` files), routes, and working-tree changes. Build on the current implementation. Do not discard, overwrite, or revert existing user changes.

## What Baithak does

Baithak helps couples and wedding planners create events, manage guest lists and family relationships, arrange banquet halls, review seating plans, and approve a final arrangement. Events and plans are saved in the current browser.

This landing page is the front door to a real application, not a standalone magazine mockup. Keep the current events dashboard and workspace reachable and working. Do not invent testimonials, subscription plans, customer numbers, articles, or capabilities that are not in the project.

## Page structure

1. **Header:** Show the Baithak identity and simple navigation links that lead to the page's feature section and planner. Include a clear “Get started” action.
2. **Hero:** Create an editorial, memorable headline about planning a wedding seating arrangement with care. Add a short, natural-English explanation, a primary “Get started” button, and an optional secondary link such as “Explore the planner.” Use a distinctive visual composition inspired by the seating plan: for example, an elegant illustrated banquet-table arrangement, framed plan detail, or an existing map preview. Avoid generic stock-photo hero layouts.
3. **Features:** Directly below the hero, show three concise feature highlights based only on existing capabilities:
   - Organize guests and family relationships, including guest-list import.
   - Arrange and explore the hall with the existing interactive 2D and 3D seating views.
   - Review proposed seat changes and approve a plan with confidence.
   Use an asymmetric editorial layout rather than three identical generic cards. Use real project icons or inline SVG; never use emoji.
4. **How it works (optional):** If it improves clarity, show a short three-step path using the real workflow: create an event, add guests and arrange tables, review and approve the plan.
5. **Planner entry:** Keep the existing event list, search, create-event dialog, empty state, and event-opening behavior accessible as the actual application area. Do not replace them with a decorative call-to-action or static screenshot.
6. **Footer:** Keep it restrained and useful. Link only to real page sections or existing destinations; do not add dead privacy, terms, social, or SEO links.

## Connect “Get started” to the current flow

Make the primary hero action work with the existing app instead of adding a second onboarding system:

- If no events exist, open the existing Create Event dialog so the user can begin immediately.
- If saved events exist, take the user to the existing event list and make the create/open choices clear. Do not silently create an event or skip event selection.
- Reuse existing state, actions, dialogs, and navigation wherever possible. Keep the normal “Create Event” action available in the planner area.
- Ensure the CTA works with a keyboard and has a meaningful accessible name.

Do not break existing direct access to an event workspace, loading and error feedback, or the behavior when returning from a workspace.

## Visual style

Use the contemporary editorial direction in `skills/design.md`: warm paper-like surfaces, expressive serif display headings, readable sans-serif body and control text, generous spacing, deliberate asymmetry, fine rules, and carefully framed visuals. Keep wine red as the primary accent and use gold sparingly. Reuse the current CSS variables and fonts in `frontend/src/app/globals.css` and `frontend/src/app/layout.tsx`; do not introduce a competing design system or unnecessary remote font dependency.

Write every user-facing sentence in **clear, natural, plain English**. Keep the copy warm, concise, and specific to Baithak. Avoid jargon, awkward phrasing, lorem ipsum, and familiar AI marketing clichés.

## Animation and interaction

Create polished motion that adds delight without getting in the way:

- Animate the hero illustration with a short, tasteful entrance, such as a staged reveal of table shapes or seating details.
- Reveal hero text and feature content with a subtle opacity and vertical movement; stagger feature reveals slightly.
- Add refined hover and pressed states to buttons, feature highlights, and planner entry points.
- Use the project's existing Framer Motion setup if it fits the current component patterns. Prefer `transform` and `opacity` animations; avoid layout-shifting effects, excessive parallax, scroll-jacking, autoplay video, and heavy animation libraries.
- Respect `prefers-reduced-motion` and ensure the page is fully usable when animations are disabled.
- Keep the seating map interactive and readable. Do not use an elaborate page-flip transition.

## Requirements

- Keep all existing event, guest, family, hall, plan-preview, approval, storage, and seating-solver behavior intact.
- Do not replace real product functionality with mock data, screenshots, or dead buttons.
- Make the experience work on mobile, tablet, and desktop with no horizontal page overflow. Keep controls touch-friendly and the planner usable on small screens.
- Preserve semantic HTML, keyboard navigation, visible focus, screen-reader support, and sufficient contrast.
- Reuse the current Next.js App Router, React, TypeScript, Tailwind CSS, CSS, Framer Motion, and `lucide-react` setup. Do not add a dependency unless it is essential.
- Update metadata appropriately for the real product if needed. Do not claim features or destinations that do not exist.

## Verify

Run the relevant frontend lint, type-check, build, and tests available in the repository. Fix regressions introduced by the landing page and report any pre-existing failures clearly. In your final response, summarize the landing page and describe how its “Get started” button reaches the existing planner flow.