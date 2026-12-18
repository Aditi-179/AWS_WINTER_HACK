"use client";

import React, { useState } from "react";
import { UserPlus, X } from "lucide-react";
import type { StructuredDelta } from "@/types/seating";

interface ManualFallbackModalProps {
  isOpen: boolean;
  isLoading: boolean;
  onClose: () => void;
  onSubmitDelta: (delta: StructuredDelta) => void;
}

export function ManualFallbackModal({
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

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
      <div className="w-full max-w-md rounded-2xl border border-amber-500/25 bg-[#0b0f1a] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.8)]">
        <div className="flex items-center justify-between border-b border-stone-800 pb-3">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-amber-400" />
            <h2
              id="manual-modal-title"
              className="text-sm font-semibold text-stone-100"
            >
              Add Family (Manual Fallback Form)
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

        <p className="mt-2.5 text-xs text-stone-400">
          Bypasses the Hinglish AI parser and sends{" "}
          <code className="font-mono text-amber-300">structured_delta</code>{" "}
          directly to the OR-Tools solver.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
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
              className="rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 px-4 py-2 text-xs font-semibold text-stone-950 disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? "Solving..." : "Solve & Preview"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
