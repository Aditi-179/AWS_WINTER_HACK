"use client";

import { useState } from "react";
import Image from "next/image";
import { Box, Map } from "lucide-react";

const views = [
  { name: "2D plan", icon: Map, src: "/preview-plan.jpg", alt: "Overhead plan of 24 tables in three rows with two wide aisles." },
  { name: "3D view", icon: Box, src: "/preview-hall.jpg", alt: "The same tables at guest height, facing the stage across the dance floor." },
];

export function HallPreview() {
  const [active, setActive] = useState(1);
  const view = views[active];
  return (
    <figure className="sample-hall">
      <figcaption>
        <span>Sample hall · 24 tables</span>
        <div role="group" aria-label="Sample hall view">
          {views.map(({ icon: Icon, name }, index) => (
            <button key={name} type="button" aria-pressed={active === index} onClick={() => setActive(index)}>
              <Icon size={16} aria-hidden />{name}
            </button>
          ))}
        </div>
      </figcaption>
      <div aria-live="polite">
        <Image src={view.src} width={1200} height={840} alt={view.alt} unoptimized />
      </div>
    </figure>
  );
}
