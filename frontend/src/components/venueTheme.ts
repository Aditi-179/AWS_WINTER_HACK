import type { Guest } from "@/types/seating";

export const venueTheme = {
  wall: "#42352f",
  wallEdge: "#b29a7d",
  trim: "#a98b69",
  wood: "#bd8759",
  woodLight: "#c99567",
  woodAlt: "#b67d50",
  darkWood: "#77533a",
  woodSeam: "#8e6949",
  linen: "#f2ece1",
  linenHighlight: "#fffaf1",
  linenFold: "#e5d9c8",
  marble: "#eee9df",
  marbleVein: "#d8cebf",
  gold: "#b99a61",
  sage: "#829783",
  eucalyptus: "#a1b09d",
  leaf: "#526f58",
  leafDark: "#3d5d46",
  flower: "#fffaf1",
  rose: "#f1ddd5",
  amber: "#f2c982",
  candle: "#ffe0a2",
  wire: "#8f795e",
  pot: "#b5a58f",
  windowFrame: "#fffaf0",
  windowGlass: "#e3ece7",
  chairWood: "#87694b",
  teal: "#248d88",
  conflict: "#b76559",
  guestWheelchair: "#7fa7b0",
  guestElderly: "#c49e5d",
  guestFlexible: "#78917a",
  guestGeneral: "#e5e2db",
  thermalCool: "#a9c2c3",
  thermalWarm: "#e8c5a1",
  daylight: "#fff3d8",
  canvasBackdrop: "#dfcfb8",
  ambient: 1.05,
  fill: 0.3,
  sun: 1.8,
  fairy: 1.5,
  candleGlow: 0.45,
} as const;

export function guestColor(guest?: Guest | null) {
  if (guest?.needs_wheelchair) return venueTheme.guestWheelchair;
  if (guest?.is_elderly) return venueTheme.guestElderly;
  if (guest?.is_flexible) return venueTheme.guestFlexible;
  return venueTheme.guestGeneral;
}
