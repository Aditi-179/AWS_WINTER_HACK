import { guestColor, venueTheme as C } from "./venueTheme";
import type { Guest } from "@/types/seating";

// Inline SVG symbols keep the detailed place settings lightweight in large halls.
export function OverheadDefs() {
  return <>
    <radialGradient id="linen" cx=".36" cy=".31" r=".71">
      <stop stopColor="#fffdf4"/><stop offset=".82" stopColor={C.linen}/>
      <stop offset=".96" stopColor="#d7c5a8"/><stop offset="1" stopColor="#bba37e"/>
    </radialGradient>
    <radialGradient id="portrait" cx=".32" cy=".25" r=".76">
      <stop stopColor="#fffce9" stopOpacity=".46"/>
      <stop offset=".54" stopColor="#fffce9" stopOpacity="0"/>
      <stop offset="1" stopColor="#392316" stopOpacity=".39"/>
    </radialGradient>
    <radialGradient id="shade">
      <stop stopColor="#392112" stopOpacity=".56"/>
      <stop offset=".68" stopColor="#392112" stopOpacity=".3"/>
      <stop offset="1" stopColor="#392112" stopOpacity="0"/>
    </radialGradient>
    <pattern id="marbleTiles" width="28" height="28" patternUnits="userSpaceOnUse">
      <rect width="28" height="28" fill="#eadabe" stroke="#c9b492" strokeWidth=".55"/>
    </pattern>
    <g id="setting">
      <circle cx="19" cy=".45" r="3.25" fill={C.gold}/>
      <circle cx="19" r="3.1" fill={C.linenHighlight} stroke={C.marbleVein} strokeWidth=".4"/>
      <rect x="17.4" y="-1.1" width="3.4" height="2.2" rx=".3" fill={C.sage}/>
      <path d="M17 3.7h4M17 -3.7h4" stroke={C.gold} strokeWidth=".55"/>
    </g>
    <g id="flowers">
      <circle cy=".6" r="5.8" fill="#483623" opacity=".32"/>
      <circle r="5.5" fill={C.leafDark} stroke={C.gold} strokeWidth=".55"/>
      {[0,72,144,216,288].map(a=><g key={a} transform={`rotate(${a})`}>
        <ellipse cx="3" rx="2.1" ry="1.25" fill={C.leaf}/>
        <circle cx="2.9" cy="1.2" r="1.15" fill={C.flower}/>
      </g>)}
      <circle r="1.6" fill={C.rose}/>
    </g>
    <g id="diningChair">
      <rect x="-6.8" y="-6.2" width="13.7" height="12.4" rx="5" fill="url(#linen)" stroke={C.chairWood} strokeWidth=".6"/>
      <path d="M4 -5Q9 0 4 5" fill="none" stroke={C.linenHighlight} strokeWidth="2"/>
    </g>
    <g id="mobilityChair">
      <rect x="-7" y="-7.5" width="14" height="15" rx="2" fill={C.teal} stroke={C.wall}/>
      <path d="M-6 -8h12M-6 8h12" stroke={C.wall} strokeWidth="2.5" strokeLinecap="round"/>
    </g>
  </>;
}

export function OverheadSeat({guest,angle,moved,scale}:{
  guest?:Guest;angle:number;moved:boolean;scale:number;
}){
  return <g transform={`scale(${scale})`}>
    <ellipse cx="5" cy="5" rx="11" ry={guest?10:8} fill="url(#shade)"/>
    <g transform={`rotate(${angle*180/Math.PI})`}>
      <use href={guest?.needs_wheelchair?"#mobilityChair":"#diningChair"}/>
      {guest&&<>
        <ellipse cx="-1.8" rx="5.6" ry="7.4" fill="url(#linen)"/>
        <path d="M-2 -6.8Q-5 0 -2 6.8" stroke={C.teal} strokeWidth="1.25" fill="none"/>
      </>}
    </g>
    {guest&&<>
      <circle cx="1.7" cy="1.5" r="5.5" fill={C.wall} opacity=".23"/>
      <circle r="5.35" fill={guestColor(guest)}/>
      <circle r="5.35" fill="url(#portrait)" stroke={guest.avoid_guest_ids.length?"#b82831":"#67482955"} strokeWidth={guest.avoid_guest_ids.length?1.7:.5}/>
      {moved&&<circle r="8.1" fill="none" stroke={C.teal} strokeWidth="1.5"/>}
    </>}
  </g>
}
