## Wedding hall 3D view

The 3D view now renders a warm reception hall with procedural wood flooring, windows, floral entry, raised head table, marble dance floor, fairy lights, plants, lounge, bar, and decorated banquet seating. Tables, seat capacities, occupied seats, thermal colors, and conflict arcs still come from the existing seating model. **Top view** shows the plan, **Overview** shows the whole hall at an angle, and **Focus table** frames a selected table. **Perspective / Walk hall** is the eye-level first-person view: click the on-screen prompt to start walking, use WASD or arrow keys to move, and hold Shift to move faster. **Capture mouse** enables pointer-locked mouse look when supported; press E or click while aiming at a table to inspect it, and press Esc to release the mouse. The camera stops at walls, the stage, and tables. **Low quality** turns off shadows and extra lights.

Edit `src/components/venueTheme.ts` to adjust the palette and light intensities. The `ThreeFloorMap` component accepts an optional `coupleNames` pair for the dance floor initials (default `C & T`). No couple names are currently stored in the event data, so the default is used until names are supplied by a caller.

The visual direction and scene constraints are documented in [`../docs/VENUE_SCENE_DESIGN.md`](../docs/VENUE_SCENE_DESIGN.md); contributor guidance for future scene work is in [`../skills/venue-scene-skill.md`](../skills/venue-scene-skill.md).

The current 44-table demo places tables through the hall center; its data positions take precedence over the decorative dance floor. Custom table counts from the hall controls use the same scene, with table furniture scaled for dense layouts. Both 2D and 3D use the same live table and guest props. In 3D, occupied heads use the 2D legend colors (elderly yellow, wheelchair cyan, flexible green, general ivory), with a red ring for conflicts. During a proposal and after it is applied, affected 3D tables and moved guests get teal highlights; the existing inspector remains the source for guest details and seating actions.

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
