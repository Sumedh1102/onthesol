"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import type { Slot } from "@/lib/booking/engine";
import { coveredHours, slotRows, type SlotRow } from "@/lib/booking/slots";
import { formatDuration, formatMinutes, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** "1:00 PM – 2:00 PM"; the end of the day reads "12:00 AM". */
const range = (start: number, end: number) => `${formatMinutes(start)} – ${formatMinutes(end)}`;

function rowNote(row: SlotRow, duration: number): string {
  if (row.blockedBy === "NEXT_TAKEN") return duration > 120 ? `Not ${duration / 60} free hours in a row` : "Next hour unavailable";
  if (row.blockedBy === "PAST_CLOSING") return `${formatDuration(duration)} would run past closing`;
  return row.label ?? "";
}

/**
 * The day's slots as ONE chronological list (6:00 AM – 7:00 AM … 11:00 PM – 12:00 AM), no
 * morning/afternoon/evening split. Each row is one hour; the chosen number of slots decides how
 * many consecutive rows a booking takes. Clicking a start time selects the whole booking: for
 * three slots, 9:00 AM selects 9–10, 10–11 and 11–12 together as one 9:00 AM – 12:00 PM block.
 * A start time is only enabled when every hour it needs is free and the booking ends by closing.
 */
export function TimeSlotList({
  slots,
  duration,
  price,
  closeMinute,
  selected,
  onSelect,
  disabled,
}: {
  /** One-hour availability of the court for the day (or every playing day of a rental). */
  slots: Slot[];
  /** Booking length in minutes (a whole number of hours). */
  duration: number;
  /** Final price of a booking of this length (or plan), shown on start times. */
  price: number;
  closeMinute: number;
  selected: number | null;
  onSelect: (start: number) => void;
  disabled?: boolean;
}) {
  const rows = slotRows(slots, duration, closeMinute);
  const chosen = new Set(coveredHours(selected !== null && rows.some((r) => r.startMinute === selected && r.startable) ? selected : null, duration));
  const [preview, setPreview] = useState<number | null>(null);
  const previewed = new Set(duration > 60 && preview !== null && !chosen.has(preview) ? coveredHours(preview, duration) : []);
  const firstChosen = chosen.size ? Math.min(...chosen) : null;
  const lastChosen = chosen.size ? Math.max(...chosen) : null;
  const free = rows.filter((r) => r.startable).length;

  return (
    <div>
      <p className="mb-3 flex flex-wrap items-baseline justify-between gap-2 text-xs text-subtle">
        <span>
          <span className="font-semibold text-ink">{free}</span> of {rows.length} start times free{duration > 60 ? ` for ${formatDuration(duration)}` : ""}
        </span>
        {duration > 60 ? <span>Pick a start time: the following {duration === 120 ? "hour is" : `${duration / 60 - 1} hours are`} added automatically.</span> : null}
      </p>
      <ol aria-label="Time slots" className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-white">
        {rows.map((row) => {
          const isChosen = chosen.has(row.startMinute);
          const isStart = row.startMinute === firstChosen;
          const isLast = row.startMinute === lastChosen;
          const isPreview = previewed.has(row.startMinute);
          const enabled = row.startable && !disabled;
          const freeHour = row.state === "AVAILABLE";
          const end = row.startMinute + duration;
          const label = row.startable
            ? `${formatMinutes(row.startMinute)} to ${formatMinutes(end)}, ${formatMoney(price)}, available${isChosen && !isStart ? ", included in your selection" : ""}`
            : `${formatMinutes(row.startMinute)} to ${formatMinutes(row.endMinute)}, ${isChosen ? "included in your selection" : rowNote(row, duration)}`;
          return (
            <li key={row.startMinute} className={cn("border-line", !isLast || !isChosen ? "border-b last:border-b-0" : "")}>
              <button
                type="button"
                data-start={row.startMinute}
                disabled={!enabled}
                aria-pressed={row.startable ? isStart : undefined}
                aria-label={label}
                onClick={() => (enabled ? onSelect(row.startMinute) : undefined)}
                onMouseEnter={() => setPreview(enabled ? row.startMinute : null)}
                onMouseLeave={() => setPreview(null)}
                onFocus={() => setPreview(enabled ? row.startMinute : null)}
                onBlur={() => setPreview(null)}
                className={cn(
                  "relative flex min-h-[3.25rem] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors duration-150 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink",
                  isChosen && "bg-sun text-white",
                  isChosen && !isStart && "border-t border-white/25",
                  !isChosen && isPreview && "bg-sun-soft",
                  !isChosen && !isPreview && enabled && "hover:bg-sun-soft",
                  !isChosen && !enabled && "cursor-not-allowed",
                  !isChosen && !freeHour && "bg-paper/70 text-subtle",
                  !isChosen && freeHour && !row.startable && "text-subtle",
                  (row.state === "BLOCKED" || row.state === "MAINTENANCE") && !isChosen && "hatched",
                )}
              >
                {/* Left rail: green for free, orange when chosen, grey otherwise. */}
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-y-0 left-0 w-1",
                    isChosen ? "bg-white/70" : row.startable ? "bg-success" : row.state === "HELD" ? "bg-warning" : freeHour ? "bg-line-strong" : "bg-transparent",
                  )}
                />
                <span className={cn("tabular text-[0.98rem] font-semibold", !freeHour && !isChosen && "line-through decoration-1")}>{range(row.startMinute, row.endMinute)}</span>
                <span className="flex shrink-0 items-center gap-2 text-right text-xs sm:text-sm">
                  {isChosen ? (
                    isStart ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <Check aria-hidden className="size-4" strokeWidth={3} />
                        {chosen.size > 1 ? `${range(firstChosen!, firstChosen! + duration)} · ${formatDuration(duration)}` : "Selected"}
                      </span>
                    ) : (
                      <span className="font-medium text-white/85">Included · {formatDuration(duration)} booking</span>
                    )
                  ) : row.startable ? (
                    <span className="text-muted">
                      {duration > 60 ? <span className="hidden sm:inline">until {formatMinutes(end)} · </span> : null}
                      <span className="tabular font-bold text-ink">{formatMoney(price)}</span>
                    </span>
                  ) : (
                    <StatePill row={row} note={rowNote(row, duration)} />
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function StatePill({ row, note }: { row: SlotRow; note: string }) {
  const tone =
    row.state === "BOOKED"
      ? "bg-ink/10 text-ink"
      : row.state === "HELD"
        ? "border border-dashed border-warning/60 bg-warning-soft text-warning"
        : row.state === "BLOCKED" || row.state === "MAINTENANCE"
          ? "border border-dashed border-line-strong bg-white text-muted"
          : row.state === "PAST"
            ? "text-subtle"
            : "bg-paper text-muted";
  return <span className={cn("max-w-[11rem] truncate rounded-full px-2.5 py-0.5 text-[0.72rem] font-semibold sm:max-w-[16rem]", tone)}>{note}</span>;
}

/** What each kind of row looks like, with a word on holds. */
export function SlotLegend({ holdMinutes }: { holdMinutes: number }) {
  const item = (cls: string, label: string) => (
    <li className="flex items-center gap-2">
      <span aria-hidden className={cn("h-3.5 w-1.5 shrink-0 rounded-full", cls)} />
      {label}
    </li>
  );
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
        {item("bg-success", "Available")}
        {item("bg-sun", "Selected")}
        {item("bg-warning", "On hold")}
        {item("bg-ink/25", "Booked / closed / past")}
      </ul>
      <p className="text-xs text-subtle">A slot on hold is being paid for by someone else. It frees up if they don&apos;t finish within {holdMinutes} minutes.</p>
    </div>
  );
}
