"use client";

export function WeaponIcon({ id, className = "w-24 h-8", color = "currentColor" }: { id: string | null; className?: string; color?: string }) {
  if (!id) return null;
  const paths: Record<string, string> = {
    m4a1: "M4 13h18l3-3h30l4-1h24v3H68v3h-9l-2 10h-6l1-10H37l-3 9h-5l2-9H20l-4 4H4v-6zm79-3h11v2H83v-2zm-44-3h14v2H39V7z",
    ak103: "M3 15l15-3h36l2-2h28v3h10v2H64l-3 2c2 5 5 8 7 10l-5 2c-4-3-7-7-8-12H36l-3 8h-5l2-8H18L3 20v-5z",
    acrx: "M4 12h19l2-2h34l3-1h24v3h8v2H65l-1 10h-6l1-10H36l-3 9h-5l2-9H19l-5 5H4v-7zm32-5h18v2H36V7z",
    mp5k: "M14 13h12l2-2h32l12 1v4H58l3 10h-5l-4-10H36l-3 8h-5l2-8H14v-3zm58-1h9v2h-9v-2z",
    vector: "M14 12h14l2-2h34v5l-8 1-4 11h-6l2-10-4-1v-1H35l-3 8h-5l2-8H14v-3zm50-1h10v3H64v-3z",
    m870: "M4 16l18-3h26l2-1h44v3H52v2h32v2H48l-2-2H32l-3 7h-5l2-7-22 4v-5z",
    mk14: "M3 14h18l3-2h34l4-1h33v2H66v3h-9v8h-6v-8H35l-3 8h-5l2-8H18L3 19v-5zm35-6h16v3H38V8z",
    ax50: "M2 13h20l2-2h32l3-1h37v3h-4v2h-4v-2H60v3h-7v6h-6v-6H34l-3 8h-5l2-8H19l-3 3H2v-6zm31-7h24v3H33V6z",
    m249: "M3 13h18l3-3h34l4 1h30v3H62v3h-5v10H45V17h-9l-3 8h-5l2-8H18l-4 3H3v-7z",
    x16: "M28 10h38v6H46l-4 11h-9l4-11h-9v-6zm38 1h4v3h-4v-3z",
  };
  return (
    <svg viewBox="0 0 98 30" className={className} fill={color} aria-hidden="true">
      <path d={paths[id] ?? paths.m4a1} />
    </svg>
  );
}
