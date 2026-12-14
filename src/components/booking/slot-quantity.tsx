"use client";

import { Minus, Plus, Tag } from "lucide-react";
import { formatDuration, formatMoney } from "@/lib/format";
import { formatPercent, type PriceQuote } from "@/lib/offers";
import { cn } from "@/lib/utils";

/**
 * "Select number of slots": a [−] N [+] stepper for hourly bookings. Each slot is one hour;
 * the box shows the duration and the total for that many consecutive slots (a cumulative
 * package price, with the offer discount when one applies). `max` is the longest run of free
 * consecutive hours on the chosen court and date, so the stepper never offers more than can be
 * booked. The server recomputes the price and discount when the slot is held.
 */
export function SlotQuantitySelector({
  slots,
  max,
  quote,
  active,
  loading,
  onChange,
  onActivate,
}: {
  slots: number;
  /** Most consecutive slots bookable (0 = nothing free; null = still loading). */
  max: number | null;
  /** Price breakdown for `slots` (null until the court is known). */
  quote: PriceQuote | null;
  /** False while a monthly plan is chosen: the box is shown dimmed with a way back to hourly. */
  active: boolean;
  loading: boolean;
  onChange: (slots: number) => void;
  onActivate: () => void;
}) {
  const limit = max ?? slots;
  const canDecrease = active && slots > 1;
  const canIncrease = active && max !== null && slots < max;
  const stepButton = "grid size-12 shrink-0 place-items-center rounded-xl border-2 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 sm:size-14";

  return (
    <div
      role="group"
      aria-label="Number of slots"
      className={cn(
        "max-w-xl rounded-2xl border-2 p-4 transition-[border-color,box-shadow] duration-200 sm:p-5",
        active ? "border-sun bg-white shadow-[0_10px_24px_-14px_var(--color-sun)]" : "border-line bg-white",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p id="slot-qty-label" className="eyebrow text-[0.7rem] text-subtle">
          Select number of slots
        </p>
        {!active ? (
          <button type="button" onClick={onActivate} className="text-sm font-semibold text-neon-ink underline-offset-4 hover:underline">
            Book by the hour instead
          </button>
        ) : null}
      </div>

      <div className={cn("mt-3 flex items-center gap-3 sm:gap-4", !active && "opacity-50")}>
        <button
          type="button"
          aria-label="Remove one slot"
          disabled={!canDecrease}
          onClick={() => onChange(slots - 1)}
          className={cn(stepButton, "border-line bg-paper text-ink enabled:hover:border-ink/40")}
        >
          <Minus aria-hidden className="size-5" strokeWidth={2.5} />
        </button>
        <div className="flex min-w-0 flex-1 flex-col items-center rounded-xl border border-line bg-paper/60 py-2">
          <output aria-labelledby="slot-qty-label" aria-live="polite" data-testid="slot-count" className="display tabular text-[2.4rem] leading-none sm:text-[2.8rem]">
            {slots}
          </output>
          <span className="mt-1 text-xs font-medium text-muted">{slots === 1 ? "slot · 1 hour" : `slots · ${slots} hours`}</span>
        </div>
        <button
          type="button"
          aria-label="Add one slot"
          disabled={!canIncrease}
          onClick={() => onChange(slots + 1)}
          className={cn(stepButton, "border-sun bg-sun text-white enabled:hover:bg-sun/90")}
        >
          <Plus aria-hidden className="size-5" strokeWidth={2.5} />
        </button>
      </div>

      {active ? (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line text-sm">
            <div className="bg-white px-4 py-3">
              <dt className="text-xs text-subtle">Selected duration</dt>
              <dd className="mt-0.5 font-bold" data-testid="slot-duration">
                {formatDuration(slots * 60)}
              </dd>
            </div>
            <div className="bg-white px-4 py-3">
              <dt className="text-xs text-subtle">Total amount</dt>
              <dd className="mt-0.5" data-testid="slot-total">
                {quote ? (
                  quote.offer ? (
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="tabular text-lg font-extrabold text-ink">{formatMoney(quote.total)}</span>
                      <s className="tabular text-xs text-subtle">{formatMoney(quote.subtotal)}</s>
                    </span>
                  ) : (
                    <span className="tabular text-lg font-extrabold text-ink">{formatMoney(quote.subtotal)}</span>
                  )
                ) : (
                  <span className="text-subtle">—</span>
                )}
              </dd>
            </div>
          </dl>
          {quote?.offer ? (
            <p className="mt-3 flex items-center gap-2 rounded-xl bg-sun-soft px-3 py-2 text-sm font-semibold text-ink">
              <Tag aria-hidden className="size-4 shrink-0 text-neon-ink" />
              <span>
                {quote.offer.name} ({formatPercent(quote.offer.discountBps)} OFF) applied: you save {formatMoney(quote.discount)}
              </span>
            </p>
          ) : null}
          <p className="mt-3 text-xs text-muted">
            {loading && max === null
              ? "Checking how many consecutive hours are free…"
              : max === 0
                ? "No free hours on this court and date. Try another date or court."
                : `Up to ${limit} consecutive ${limit === 1 ? "hour is" : "hours are"} free on this court and date. Prices are for the whole booking, not per slot.`}
          </p>
        </>
      ) : null}
    </div>
  );
}
