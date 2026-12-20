"use client";

import React, { useState } from "react";
import { UserPlus, X } from "lucide-react";
import type { Guest, FamilyTags, Relationship, StructuredDelta } from "@/types/seating";

const labels: Record<Relationship, string> = {
  spouse: "Spouses", parent_child: "Parent and child", sibling: "Siblings",
  cousin: "Cousins", guardian: "Required guardian", caregiver: "Required caregiver",
};
const field = "mt-1 block w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100";

interface ManualFallbackModalProps {
  guests: Guest[];
  isOpen: boolean;
  isLoading: boolean;
  onClose: () => void;
  onSubmitDelta: (delta: StructuredDelta) => void;
}

export function ManualFallbackModal({
  guests,
  isOpen,
  isLoading,
  onClose,
  onSubmitDelta,
}: ManualFallbackModalProps) {
  const [familyName, setFamilyName] = useState("Kapoor");
  const [numGuests, setNumGuests] = useState(4);
  const [wheelchairCount, setWheelchairCount] = useState(0);
  const [elderlyCount, setElderlyCount] = useState(1);
  const [prefersWarmth, setPrefersWarmth] = useState(true);
  const [isFlexible, setIsFlexible] = useState(false);

  const [mode, setMode] = useState("add");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [kind, setKind] = useState<Relationship>("spouse");
  const [side, setSide] = useState<FamilyTags["side"] | "">("");
  const [branch, setBranch] = useState<NonNullable<FamilyTags["branch"]> | "">("");
  const guest = guests.find(g => g.guest_id === first);
  if (!isOpen) return null;
  const required = kind === "guardian" || kind === "caregiver";
  const isLinked = (other: Guest) => guest?.relationships?.[kind]?.includes(other.guest_id) ||
    (!required && other.relationships?.[kind]?.includes(first));
  const linked = guests.some(g => g.guest_id === second && isLinked(g));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    if (mode !== "add") {
      if (!guest) return;
      if (mode === "cancel") {
        onSubmitDelta({ remove_guest_ids: [first] });
      } else if (mode === "wheelchair") {
        onSubmitDelta({ update_guests: [{ guest_id: first, needs_wheelchair: !guest.needs_wheelchair }] });
      } else if (mode === "tags") {
        onSubmitDelta({ family_tags: [{ family_id: guest.family_id,
          tags: side ? { side, branch: branch || null } : null }] });
      } else if (first !== second && guests.some(g => g.guest_id === second)) {
        setSecond("");
        onSubmitDelta({ relationships: [{ guest_id: first, other_id: second, kind, remove: !!linked }] });
      }
      return;
    }
    if (!familyName.trim() || numGuests <= 0 || isLoading) return;

    const delta: StructuredDelta = {
      add_families: [
        {
          family_name: familyName.trim(),
          num_guests: numGuests,
          wheelchair_count: Math.min(wheelchairCount, numGuests),
          elderly_count: Math.min(elderlyCount, numGuests),
          prefers_warmth: prefersWarmth,
          is_flexible: isFlexible,
        },
      ],
    };
    onSubmitDelta(delta);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-modal-title"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-amber-500/25 bg-[#0b0f1a] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.8)]">
        <div className="flex items-center justify-between border-b border-stone-800 pb-3">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-amber-400" />
            <h2
              id="manual-modal-title"
              className="text-sm font-semibold text-stone-100"
            >
              Families and relationships
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <select aria-label="Action" className={field} value={mode}
          onChange={e => { setMode(e.target.value); setFirst(""); setSecond(""); }}>
          <option value="add">Add family</option>
          <option value="cancel">Cancel a guest’s RSVP</option>
          <option value="wheelchair">Change wheelchair requirement</option>
          <option value="link">Manage a relationship</option>
          <option value="tags">Set wedding side and family branch</option>
        </select>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode !== "add" ? (
            <div className="space-y-3 text-xs text-stone-300">
              <label className="block">
                {mode === "tags" ? "Choose any member of the family" : "Guest"}
                <select required className={field} value={first} onChange={e => {
                  const id = e.target.value;
                  setFirst(id);
                  setSecond("");
                  const tags = guests.find(g => g.guest_id === id)?.family_tags;
                  setSide(tags?.side ?? "");
                  setBranch(tags?.branch ?? "");
                }}>
                  <option value="">Choose guest</option>
                  {guests.map(g => <option key={g.guest_id} value={g.guest_id}>
                    {g.name} | {g.guest_id} | {g.family_id}
                  </option>)}
                </select>
              </label>
              {mode === "cancel" ? (
                <p>Preview removing this guest. Reassign required guardians or caregivers first.</p>
              ) : mode === "wheelchair" ? (
                <p>{guest?.needs_wheelchair ? "Change to a regular chair." : "Request a wheelchair space."}</p>
              ) : mode === "tags" ? <>
                <label className="block">Wedding side
                  <select className={field} value={side} onChange={e => {
                    setSide(e.target.value as typeof side); setBranch("");
                  }}>
                    <option value="">No side</option>
                    <option value="bride">Bride</option><option value="groom">Groom</option>
                  </select>
                </label>
                {side && <label className="block">Family branch
                  <select className={field} value={branch} onChange={e => setBranch(e.target.value as typeof branch)}>
                    <option value="">Unspecified</option>
                    <option value="maternal">Maternal</option><option value="paternal">Paternal</option>
                  </select>
                </label>}
                <p>Applies to everyone in {guest?.family_id ?? "the selected family"}.</p>
              </> : <>
                <label className="block">Relationship
                  <select className={field} value={kind} onChange={e => setKind(e.target.value as Relationship)}>
                    {Object.entries(labels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </label>
                <label className="block">{required ? "Their " + kind : "Relative"}
                  <select required className={field} value={second} onChange={e => setSecond(e.target.value)}>
                    <option value="">Choose another guest</option>
                    {guests.filter(g => g.guest_id !== first).map(g => <option key={g.guest_id} value={g.guest_id}>
                      {g.name} | {g.guest_id} {isLinked(g) ? "(linked)" : ""}
                    </option>)}
                  </select>
                </label>
                <p className="text-amber-200">{linked ? "Preview removing this relationship." :
                  required ? "Both guests must share a table." : "The solver will prefer seating them together."}</p>
              </>}
            </div>
          ) : <>
          <div>
            <label className="block text-xs font-medium text-stone-300 mb-1">
              Family Surname
            </label>
            <input
              type="text"
              required
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-stone-300 mb-1">
                Total Guests
              </label>
              <input
                type="number"
                min={1}
                max={10}
                value={numGuests}
                onChange={(e) => setNumGuests(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-2.5 py-2 text-xs text-stone-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-300 mb-1">
                Elderly
              </label>
              <input
                type="number"
                min={0}
                max={numGuests}
                value={elderlyCount}
                onChange={(e) => setElderlyCount(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-2.5 py-2 text-xs text-stone-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-300 mb-1">
                Wheelchairs
              </label>
              <input
                type="number"
                min={0}
                max={numGuests}
                value={wheelchairCount}
                onChange={(e) => setWheelchairCount(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-2.5 py-2 text-xs text-stone-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-5 pt-1 text-xs text-stone-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefersWarmth}
                onChange={(e) => setPrefersWarmth(e.target.checked)}
                className="rounded border-stone-700 bg-stone-950 text-amber-500"
              />
              Prefers Heater Warmth
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isFlexible}
                onChange={(e) => setIsFlexible(e.target.checked)}
                className="rounded border-stone-700 bg-stone-950 text-emerald-500"
              />
              Flexible Friends
            </label>
          </div>

          </>}
          <div className="flex justify-end gap-2 pt-3 border-t border-stone-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-700 bg-stone-900 hover:bg-stone-800 px-3.5 py-2 text-xs font-medium text-stone-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 px-4 py-2 text-xs font-semibold text-[#241f1c] disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? "Solving..." : mode === "link" && linked ? "Preview removal" : "Solve & Preview"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
