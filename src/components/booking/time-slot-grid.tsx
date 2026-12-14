"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import type { Slot } from "@/lib/booking/engine";
import { pickHour, slotRows, type HourRange } from "@/lib/booking/slots";
import { formatMinutes } from "@/lib/format";
import { cn } from "@/lib/utils";

const inRange = (range: HourRange | null, minute: number) => !!range && minute >= range.start && minute < range.start + range.slots * 60;

/**
 * The day's one-hour slots as a grid of boxes (6:00 AM … 11:00 PM), in order. The customer picks
 * the hours themselves by clicking boxes: one click selects an hour, clicking another free hour
 * extends the booking to it (every hour in between must be free), and clicking the first or last
 * selected hour removes it. See `pickHour` for the exact rules. Hovering a free box previews what
 * a click would select.
 */
export function TimeSlotGrid({
  slots,
  closeMinute,
  selection,
  max,
  onChange,
  disabled,
}: {
  /** One-hour availability of the court for the day (or every playing day of a rental). */
  slots: Slot[];
  closeMinute: number;
  selection: HourRange | null;
  /** Most slots in one booking (1 for a monthly plan's daily slot). */
  max: number;
  onChange: (selection: HourRange | null) => void;
  disabled?: boolean;
}) {
  const rows = slotRows(slots, 60, closeMinute);
  const [hover, setHover] = useState<number | null>(null);
  const hovered = hover !== null && !inRange(selection, hover) ? pickHour(rows, selection, hover, max) : null;
  const free = rows.filter((r) => r.startable).length;

  return (
    <div>
      <p className="mb-3 text-xs text-subtle">
        <span className="font-semibold text-ink">{free}</span> of {rows.length} hours free
        {max > 1 ? " · Tap a slot to select it, then tap more slots to add hours. Tap the first or last selected slot to remove it." : " · Tap a slot to select it."}
      </p>
      <ol aria-label="Time slots" className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-4 sm:gap-2.5 xl:grid-cols-6">
        {rows.map((row) => {
          const selected = inRange(selection, row.startMinute);
          const preview = !selected && inRange(hovered, row.startMinute);
          const enabled = (row.startable || selected) && !disabled;
          const freeHour = row.state === "AVAILABLE";
          const status = selected ? "Selected" : row.startable ? "Available" : (row.label ?? (row.blockedBy === "PAST_CLOSING" ? "Closed" : "Unavailable"));
          return (
            <li key={row.startMinute}>
              <button
                type="button"
                data-start={row.startMinute}
                disabled={!enabled}
                aria-pressed={row.startable || selected ? selected : undefined}
                aria-label={`${formatMinutes(row.startMinute)} to ${formatMinutes(row.endMinute)}, ${selected ? "selected" : row.startable ? "available" : status}`}
                onClick={() => (enabled ? onChange(pickHour(rows, selection, row.startMinute, max)) : undefined)}
                onMouseEnter={() => setHover(enabled ? row.startMinute : null)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(enabled ? row.startMinute : null)}
                onBlur={() => setHover(null)}
                className={cn(
                  "relative flex h-full min-h-[4.75rem] w-full flex-col justify-between rounded-xl border-2 px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                  selected && "border-sun bg-sun text-white shadow-[0_8px_18px_-10px_var(--color-sun)]",
                  !selected && preview && "border-sun bg-sun-soft",
                  !selected && !preview && enabled && "border-success/40 bg-white hover:-translate-y-px hover:border-sun hover:shadow-[var(--shadow-card)]",
                  !selected && !enabled && "cursor-not-allowed border-transparent bg-paper text-subtle",
                  !selected && row.state === "HELD" && "border-dashed border-warning/60 bg-warning-soft",
                  (row.state === "BLOCKED" || row.state === "MAINTENANCE") && !selected && "hatched",
                )}
              >
                <span className="flex items-start justify-between gap-1">
                  <span className={cn("tabular text-[0.98rem] leading-tight font-bold", !freeHour && !selected && "line-through decoration-1")}>{formatMinutes(row.startMinute)}</span>
                  {selected ? <Check aria-hidden className="size-4 shrink-0" strokeWidth={3} /> : null}
                </span>
                <span className={cn("tabular text-[0.72rem]", selected ? "text-white/85" : "text-muted")}>to {formatMinutes(row.endMinute)}</span>
                <span
                  className={cn(
                    "mt-1 truncate text-[0.7rem] font-semibold tracking-wide uppercase",
                    selected ? "text-white" : row.startable ? "text-success" : row.state === "HELD" ? "text-warning" : "text-subtle",
                  )}
                >
                  {status}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** What each kind of box looks like, with a word on holds. */
export function SlotLegend({ holdMinutes }: { holdMinutes: number }) {
  const item = (cls: string, label: string) => (
    <li className="flex items-center gap-2">
      <span aria-hidden className={cn("size-3.5 shrink-0 rounded-[4px] border-2", cls)} />
      {label}
    </li>
  );
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
        {item("border-success/40 bg-white", "Available")}
        {item("border-sun bg-sun", "Selected")}
        {item("border-dashed border-warning/60 bg-warning-soft", "On hold")}
        {item("border-transparent bg-line", "Booked / closed / past")}
      </ul>
      <p className="text-xs text-subtle">A slot on hold is being paid for by someone else. It frees up if they don&apos;t finish within {holdMinutes} minutes.</p>
    </div>
  );
}
