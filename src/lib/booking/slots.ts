/**
 * The unified slot list: one row per hour of the booking day (6 AM – 7 AM … 11 PM – 12 AM), in
 * order, and which rows can start a booking of the chosen length. Pure and shared (the booking
 * UI uses it; the server re-checks every booking with the same engine and the database).
 *
 * A booking of N hours starting at a row needs that row and the next N − 1 rows to be free and
 * to end by closing time. So with 1:00 PM – 3:00 PM booked, 2:00 PM can't start anything; the
 * next booking starts at 3:00 PM.
 */
import type { Slot, SlotState } from "./engine";

export type SlotRow = {
  /** The hour this row stands for: [startMinute, startMinute + 60). */
  startMinute: number;
  endMinute: number;
  /** The state of this hour on its own (from the one-hour availability). */
  state: SlotState;
  /** Why this hour isn't free ("Booked", a closure reason, …); null when it is free. */
  label: string | null;
  /** A booking of the chosen length can start here. */
  startable: boolean;
  /** Why a free hour can't start a booking of the chosen length (e.g. the next hour is booked). */
  blockedBy: "NEXT_TAKEN" | "PAST_CLOSING" | null;
};

const STATE_LABEL: Record<SlotState, string> = {
  AVAILABLE: "Available",
  BOOKED: "Booked",
  HELD: "On hold",
  MAINTENANCE: "Maintenance",
  BLOCKED: "Closed",
  PAST: "Past",
};

export function stateLabel(slot: Pick<Slot, "state" | "label">): string {
  if (slot.state === "PAST") return "Past";
  return slot.label ?? STATE_LABEL[slot.state];
}

/**
 * Rows for the hours of a day, given each hour's one-hour availability, for bookings of
 * `duration` minutes (any whole number of hours). `hourSlots` must be the one-hour slots of one court and day.
 */
export function slotRows(hourSlots: readonly Slot[], duration: number, closeMinute: number): SlotRow[] {
  const sorted = [...hourSlots].sort((a, b) => a.startMinute - b.startMinute);
  const byStart = new Map(sorted.map((s) => [s.startMinute, s]));
  return sorted.map((slot) => {
    const free = slot.state === "AVAILABLE";
    let blockedBy: SlotRow["blockedBy"] = null;
    if (free) {
      if (slot.startMinute + duration > closeMinute) blockedBy = "PAST_CLOSING";
      else {
        for (let m = slot.startMinute + 60; m < slot.startMinute + duration; m += 60) {
          if (byStart.get(m)?.state !== "AVAILABLE") {
            blockedBy = "NEXT_TAKEN";
            break;
          }
        }
      }
    }
    return {
      startMinute: slot.startMinute,
      endMinute: slot.startMinute + 60,
      state: slot.state,
      label: free ? null : stateLabel(slot),
      startable: free && blockedBy === null,
      blockedBy,
    };
  });
}

/** The hours covered by a booking starting at `start` (e.g. 1 PM and 2 PM for 1–3 PM). */
export function coveredHours(start: number | null, duration: number): number[] {
  if (start === null) return [];
  const out: number[] = [];
  for (let m = start; m < start + duration; m += 60) out.push(m);
  return out;
}

/** True when a booking of `duration` can start at `start` given the rows. */
export function canStartAt(rows: readonly SlotRow[], start: number | null): boolean {
  return start !== null && rows.some((r) => r.startMinute === start && r.startable);
}

/**
 * The most consecutive one-hour slots that can be booked in one go on this court and day: the
 * longest run of free hours in a row, ending by closing time. 0 when nothing is free. The slot
 * quantity selector never goes above it.
 */
export function longestFreeRun(hourSlots: readonly Slot[], closeMinute: number): number {
  const sorted = [...hourSlots].sort((a, b) => a.startMinute - b.startMinute);
  let best = 0;
  let run = 0;
  let prevEnd: number | null = null;
  for (const slot of sorted) {
    const free = slot.state === "AVAILABLE" && slot.startMinute + 60 <= closeMinute;
    run = free ? (prevEnd === slot.startMinute ? run + 1 : 1) : 0;
    prevEnd = free ? slot.startMinute + 60 : null;
    best = Math.max(best, run);
  }
  return best;
}
