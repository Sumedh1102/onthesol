"use client";

import { ArrowRight, CalendarClock, Clock, Info, Lock, RefreshCw, Sparkles, Tag } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/field";
import { Button, Spinner } from "@/components/ui/button";
import { PICKLEBALL_NOTICE, sportContent } from "@/content/sports";
import { priceForDuration } from "@/lib/booking/engine";
import { hourlyBookingWindow } from "@/lib/booking/window";
import { MONTHLY_OPENS_DAYS_BEFORE, MONTHLY_PLANS, monthlyPlanPrice, planLabel } from "@/lib/booking/monthly";
import { HOURLY_PLAN as HOURLY, planParam, samePlan, type Plan } from "@/lib/booking/plan";
import { describeHours, maxSlotsFor, slotLabel, slotsOf, type BookingHours, type Duration } from "@/lib/booking/rules";
import { canStartAt, slotRows, type HourRange } from "@/lib/booking/slots";
import { MIN_OFFER_SLOTS, offerValueLabel, quoteBooking, undiscounted, type OfferSummary, type PriceQuote } from "@/lib/offers";
import { formatDate, formatDuration, formatMinutes, formatMoney, formatMonth, formatPeriod, formatTimeRange } from "@/lib/format";
import { hourlyPricingLabel } from "@/lib/pricing";
import { addDays, diffDays } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { PublicCourt, PublicSport } from "@/server/queries/public";
import type { HourlyAvailability, MonthlyAvailability } from "@/server/services/bookings";
import { api, ApiError } from "./api";
import { CheckoutDialog, type CheckoutSelection } from "./checkout-dialog";
import { ComingSoonBadge } from "./coming-soon-badge";
import { DateSelector } from "./date-selector";
import { useBookingSelection } from "./selection-context";
import { SportIcon } from "./sport-icon";
import { SlotLegend, TimeSlotGrid } from "./time-slot-grid";

function StepBlock({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section id={`booking-step-${n}`} aria-labelledby={`step-${n}`} className="scroll-mt-28 border-t border-line pt-7 first:border-t-0 first:pt-0">
      <div className="mb-4 flex items-center gap-3">
        <span aria-hidden className="tabular grid size-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-bold text-white">
          {n}
        </span>
        <h3 id={`step-${n}`} className="display text-[1.3rem] sm:text-[1.45rem]">
          <span className="sr-only">Step {n}: </span>
          {title}
        </h3>
      </div>
      {hint ? <div className="-mt-1 mb-4 text-sm text-muted">{hint}</div> : null}
      {children}
    </section>
  );
}

/** Option card classes: white, or orange-tinted with an orange ring when selected. */
const option = (active: boolean) =>
  cn(
    "rounded-[var(--radius-card)] border text-left transition-[background-color,border-color,box-shadow,transform] duration-200 disabled:cursor-not-allowed disabled:opacity-60",
    active ? "border-sun bg-sun-soft shadow-[0_0_0_1px_var(--color-sun)]" : "border-line bg-white enabled:hover:-translate-y-px enabled:hover:border-ink/30 enabled:hover:shadow-[var(--shadow-card)]",
  );

function Radio({ active }: { active: boolean }) {
  return (
    <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full border-2", active ? "border-sun" : "border-line-strong")}>
      {active ? <span className="size-2 rounded-full bg-sun" /> : null}
    </span>
  );
}

/** Free slots on a court, with a status dot. */
function Availability({ court, count, loading, where }: { court: PublicCourt; count: number | undefined; loading: boolean; where: string }) {
  const [dot, text] =
    court.status === "MAINTENANCE"
      ? ["bg-line-strong", "Closed for maintenance"]
      : count === undefined
        ? ["bg-line-strong", loading ? "Checking availability…" : "—"]
        : count === 0
          ? ["bg-danger", `Fully booked ${where}`]
          : [count <= 3 ? "bg-warning" : "bg-success", `${count} ${count === 1 ? "slot" : "slots"} free ${where}`];
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} />
      {text}
    </span>
  );
}

/** Under the hourly slot grid: what's selected and what it costs (the server recomputes the price). */
function SelectionSummary({ picked, quote, offer }: { picked: HourRange | null; quote: PriceQuote | null; offer?: OfferSummary | null }) {
  if (!picked) {
    return <p className="mt-4 rounded-xl border border-dashed border-line-strong px-4 py-3 text-sm text-muted">No slots selected yet. Tap a free slot to start.</p>;
  }
  const minutes = picked.slots * 60;
  return (
    <div data-testid="slot-selection" className="mt-4 rounded-xl border-2 border-sun bg-white p-4">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <dt className="text-xs text-subtle">Selected time</dt>
          <dd className="tabular mt-0.5 font-bold" data-testid="slot-time">
            {formatMinutes(picked.start)} – {formatMinutes(picked.start + minutes)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-subtle">Slots</dt>
          <dd className="mt-0.5 font-bold" data-testid="slot-duration">
            {slotLabel(picked.slots)} · {formatDuration(minutes)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-subtle">Total amount</dt>
          <dd className="mt-0.5" data-testid="slot-total">
            {quote ? (
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="tabular text-lg font-extrabold text-ink">{formatMoney(quote.total)}</span>
                {quote.offer ? <s className="tabular text-xs text-subtle">{formatMoney(quote.subtotal)}</s> : null}
              </span>
            ) : (
              <span className="text-subtle">—</span>
            )}
          </dd>
          {quote ? (
            <dd className="tabular mt-0.5 text-xs text-muted" data-testid="slot-rate">
              {hourlyPricingLabel(quote.subtotal, picked.slots)}
            </dd>
          ) : null}
        </div>
      </dl>
      {quote?.offer ? (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-sun-soft px-3 py-2 text-sm font-semibold text-ink">
          <Tag aria-hidden className="size-4 shrink-0 text-neon-ink" />
          <span>
            {quote.offer.name} ({offerValueLabel(quote.offer)} from the 2nd hour) applied: you save {formatMoney(quote.discount)}
          </span>
        </p>
      ) : offer && picked.slots < MIN_OFFER_SLOTS ? (
        <p data-testid="offer-hint" className="mt-3 flex items-center gap-2 rounded-lg bg-paper px-3 py-2 text-sm text-ink">
          <Tag aria-hidden className="size-4 shrink-0 text-neon-ink" />
          <span>
            Book {MIN_OFFER_SLOTS} or more hours together to get {offer.name} ({offerValueLabel(offer)} from the 2nd hour).
          </span>
        </p>
      ) : null}
    </div>
  );
}

/** A sport that can't be booked yet (no court open). */
export function SportComingSoon({ name }: { name: string }) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-[var(--radius-card)] border border-dashed border-line-strong bg-paper p-5 sm:flex-row sm:items-center sm:p-6">
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-white text-neon-ink">
        <Sparkles aria-hidden className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="display text-[1.25rem]">{name} is coming soon</span>
          <ComingSoonBadge />
        </p>
        <p className="mt-1 text-sm text-muted">Online booking opens once its courts and prices are announced by the academy. Please check back soon or contact us.</p>
      </div>
    </div>
  );
}

export function BookingWizard({
  courts,
  sports: sportList,
  today,
  lastDate,
  holdMinutes,
  hours,
  paymentsEnabled,
  initialCourtSlug,
  initialSportSlug,
  initialPlan = null,
  fixedSport = null,
}: {
  courts: PublicCourt[];
  /** Every sport on the website, in database order (sports without an open court are "coming soon"). */
  sports: PublicSport[];
  today: string;
  lastDate: string;
  holdMinutes: number;
  hours: BookingHours;
  paymentsEnabled: boolean;
  initialCourtSlug: string | null;
  initialSportSlug: string | null;
  initialPlan?: Plan | null;
  /** On a sport's own booking page: the sport is fixed and its step is left out. */
  fixedSport?: string | null;
}) {
  const listed = useMemo(() => courts.filter((c) => c.status !== "INACTIVE"), [courts]);
  const sports = useMemo(
    () =>
      sportList.map((s) => {
        const open = listed.filter((c) => c.sport.slug === s.slug && c.status === "ACTIVE");
        return { ...s, from: open.length ? Math.min(...open.map((c) => c.price1h)) : null };
      }),
    [sportList, listed],
  );

  const bookableOf = useCallback((sportSlug: string) => listed.filter((c) => c.sport.slug === sportSlug && c.status === "ACTIVE"), [listed]);
  /** A sport's court chosen automatically: its only bookable court, if it has exactly one. */
  const autoCourt = useCallback((sportSlug: string) => {
    const open = bookableOf(sportSlug);
    return open.length === 1 ? open[0]! : null;
  }, [bookableOf]);

  const initialCourt = listed.find((c) => c.slug === initialCourtSlug && c.status === "ACTIVE" && (!fixedSport || c.sport.slug === fixedSport)) ?? null;
  const initialSport = fixedSport ?? initialCourt?.sport.slug ?? initialSportSlug;
  const [sport, setSport] = useState<string | null>(initialSport);
  const [courtId, setCourtId] = useState<string | null>(initialCourt?.id ?? (initialSport ? (autoCourt(initialSport)?.id ?? null) : null));
  // Late in the evening every slot today has started: open on tomorrow instead.
  const [date, setDate] = useState(() => (courts.some((c) => c.remainingToday > 0) || lastDate <= today ? today : addDays(today, 1)));
  const [plan, setPlan] = useState<Plan>(initialPlan ?? HOURLY);
  const [start, setStart] = useState<number | null>(null);
  const [data, setData] = useState<HourlyAvailability | null>(null);
  const [monthly, setMonthly] = useState<MonthlyAvailability | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const slotsRef = useRef<HTMLDivElement>(null);
  // Hourly bookings for next month open 3 days before it starts (the server enforces the same rule).
  const nextMonthHint = useMemo(() => {
    const { nextMonth } = hourlyBookingWindow(today);
    return nextMonth.isOpen ? undefined : `Bookings for ${formatMonth(nextMonth.startDate)} open on ${formatDate(nextMonth.opensOn, "long")}.`;
  }, [today]);

  const sportInfo = sports.find((s) => s.slug === sport) ?? null;
  const sportCourts = useMemo(() => listed.filter((c) => c.sport.slug === sport), [listed, sport]);
  const court = listed.find((c) => c.id === courtId && c.status === "ACTIVE") ?? null;
  const isMonthly = plan.kind === "monthly";
  const months = plan.kind === "monthly" ? plan.months : null;
  const duration: Duration = plan.kind === "hourly" ? plan.duration : 60;
  const slotCount = slotsOf(duration);
  const canLoad = !!sport && !!sportInfo && !sportInfo.comingSoon;

  const resetSlot = () => {
    setStart(null);
    setNotice(null);
  };

  // A "Book" link elsewhere on the same page (home page): select a court, sport or booking type.
  const { request } = useBookingSelection();
  useEffect(() => {
    if (!request) return;
    if (request.kind === "type") {
      setPlan(request.slug === "monthly" ? { kind: "monthly", months: 1 } : HOURLY);
      resetSlot();
      return;
    }
    if (fixedSport) return;
    if (request.kind === "court") {
      const c = listed.find((x) => x.slug === request.slug && x.status === "ACTIVE");
      if (!c) return;
      setSport(c.sport.slug);
      setCourtId(c.id);
    } else {
      setSport(request.slug);
      setCourtId(autoCourt(request.slug)?.id ?? null);
    }
    resetSlot();
  }, [request?.nonce]); // only when a new request arrives

  // On a sport page, keep the chosen court and plan in the address so a reload keeps them.
  useEffect(() => {
    if (!fixedSport) return;
    const url = new URL(window.location.href);
    const c = listed.find((x) => x.id === courtId);
    if (c) url.searchParams.set("court", c.slug);
    else url.searchParams.delete("court");
    const planValue = planParam(plan);
    if (planValue === null) url.searchParams.delete("plan");
    else url.searchParams.set("plan", planValue);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [fixedSport, courtId, plan, listed]);

  // Live availability for every court of the chosen sport: one request feeds the court list and
  // the slot list. Hourly bookings use the one-hour grid; two-hour starts are derived from it.
  useEffect(() => {
    if (!canLoad) return;
    const ctrl = new AbortController();
    setLoading(true);
    setLoadError(null);
    const url = isMonthly ? `/api/availability/monthly?months=${months}&sport=${sport}` : `/api/availability?date=${date}&duration=60&sport=${sport}`;
    api<HourlyAvailability | MonthlyAvailability>(url, { signal: ctrl.signal })
      .then((res) => {
        if (isMonthly) setMonthly(res as MonthlyAvailability);
        else setData(res as HourlyAvailability);
        setLoading(false);
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setLoadError(err instanceof ApiError ? err.message : "Couldn't load availability.");
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [canLoad, sport, date, months, isMonthly, reloadKey]);

  // Keep availability fresh while the visitor is choosing (paused in the background / during checkout).
  useEffect(() => {
    if (!canLoad || checkoutOpen) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    }, 45_000);
    return () => clearInterval(t);
  }, [canLoad, checkoutOpen]);

  const freshHourly = !isMonthly && data && data.date === date && data.duration === 60 ? data : null;
  const freshMonthly = isMonthly && monthly && monthly.months === months ? monthly : null;
  const period = freshMonthly?.period ?? null;
  const courtAvail = isMonthly ? freshMonthly?.courts.find((c) => c.courtId === courtId) : freshHourly?.courts.find((c) => c.courtId === courtId);
  const slots = useMemo(() => courtAvail?.slots ?? [], [courtAvail]);
  const rows = useMemo(() => slotRows(slots, duration, hours.closeMinute), [slots, duration, hours.closeMinute]);
  const hourRows = useMemo(() => slotRows(slots, 60, hours.closeMinute), [slots, hours.closeMinute]);
  const startOk = canStartAt(rows, start);
  const monthlyPrice = court && months ? monthlyPlanPrice(court.monthly, months) : null;
  const hourlyAvail = !isMonthly ? (courtAvail as HourlyAvailability["courts"][number] | undefined) : undefined;
  // The hours the customer has clicked: one unbroken run (a monthly plan's daily slot is one hour).
  const picked: HourRange | null = start !== null && startOk ? { start, slots: isMonthly ? 1 : slotCount } : null;
  // The price shown: the court's package price for the slots less the best offer on that date
  // (offers need 2+ slots booked together)
  // (hourly), or the server's plan price (monthly). The server computes the amount actually
  // charged either way, with the same functions.
  const quote: PriceQuote | null = court
    ? isMonthly
      ? (() => {
          const p = (courtAvail as MonthlyAvailability["courts"][number] | undefined)?.price ?? monthlyPrice;
          return p === null ? null : undiscounted(p);
        })()
      : quoteBooking({ subtotal: priceForDuration(court, duration), firstHourPrice: priceForDuration(court, 60), slots: slotCount }, hourlyAvail?.offers ?? [])
    : null;
  const price = quote?.total ?? null;
  // The offer a 2-hour booking would get: shown as a hint while only one hour is selected.
  const offerHint =
    court && !isMonthly && hourlyAvail?.offers.length
      ? quoteBooking({ subtotal: priceForDuration(court, 120), firstHourPrice: priceForDuration(court, 60), slots: MIN_OFFER_SLOTS }, hourlyAvail.offers).offer
      : null;

  // If a refresh shows part of the selected time was taken, drop it and say so.
  useEffect(() => {
    if (start === null || !courtAvail) return;
    if (!canStartAt(rows, start)) {
      setStart(null);
      if (!checkoutOpen) setNotice("Part of the time you picked was just taken or closed. Please choose again.");
    }
  }, [courtAvail, rows, start, checkoutOpen]);

  /** A click on a slot box: the new selection of hours (or none). */
  const pickSlots = (next: HourRange | null) => {
    setNotice(null);
    setStart(next?.start ?? null);
    if (!isMonthly) setPlan(next ? { kind: "hourly", duration: next.slots * 60 } : HOURLY);
  };

  const chooseSport = (slug: string) => {
    setSport(slug);
    setCourtId(autoCourt(slug)?.id ?? null);
    resetSlot();
  };

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  const startableCount = hourRows.filter((r) => r.startable).length;
  const noneLeftToday = !isMonthly && date === today && hourRows.length > 0 && startableCount === 0 && hourRows.some((r) => r.state === "PAST");

  const selection: CheckoutSelection | null =
    court && startOk && start !== null && price !== null && (!isMonthly || (period && period.isOpen))
      ? {
          type: isMonthly ? "monthly" : "hourly",
          courtId: court.id,
          courtName: court.name,
          courtSurface: court.surface,
          sportName: court.sport.name,
          sportSlug: court.sport.slug,
          date: isMonthly ? period!.startDate : date,
          endDate: isMonthly ? period!.endDate : date,
          months,
          playingDays: isMonthly ? period!.playingDays : null,
          startMinute: start,
          duration,
          slots: isMonthly ? 1 : slotCount,
          subtotal: quote!.subtotal,
          discount: quote!.discount,
          price,
          offer: quote!.offer,
        }
      : null;

  const planName = isMonthly ? `${months! >= 6 ? "Long-term" : "Monthly"} rental · ${planLabel(months!)}` : "Hourly slots";
  const summaryRows: [string, string | null][] = [
    ["Sport", sportInfo?.name ?? null],
    ["Court", court?.name ?? null],
    ...(court?.surface ? ([["Surface", court.surface]] as [string, string][]) : []),
    ["Booking", planName],
    ...((isMonthly
      ? [
          ["Period", period ? formatPeriod(period.startDate, period.endDate) : null],
          ["Daily slot", selection ? `${formatTimeRange(selection.startMinute, selection.startMinute + 60)}, Mon–Sat` : null],
          ["Playing days", period ? `${period.playingDays} days` : null],
        ]
      : [
          ["Date", formatDate(date, "long")],
          ["Start time", selection ? formatMinutes(selection.startMinute) : null],
          ["Time", selection ? `${formatMinutes(selection.startMinute)} – ${formatMinutes(selection.startMinute + duration)}` : null],
          ["Slots", selection ? slotLabel(slotCount) : null],
          ["Duration", selection ? formatDuration(duration) : null],
        ]) as [string, string | null][]),
  ];
  const priceRows: [string, string][] = quote
    ? [
        ...(!isMonthly && selection ? ([["Pricing", hourlyPricingLabel(quote.subtotal, slotCount)]] as [string, string][]) : []),
        ["Base amount", formatMoney(quote.subtotal)],
        ...(quote.offer ? ([[`${quote.offer.name} (${offerValueLabel(quote.offer)})`, `−${formatMoney(quote.discount)}`]] as [string, string][]) : []),
      ]
    : [];

  const canContinue = paymentsEnabled && !!selection;
  const where = isMonthly ? (period ? `for ${formatPeriod(period.startDate, period.endDate)}` : "") : date === today ? "today" : `on ${formatDate(date, "weekday")}`;
  const daysToOpen = period && !period.isOpen ? Math.max(0, diffDays(today, period.opensOn)) : 0;
  const content = sport ? sportContent(sport) : undefined;

  // Step numbers: the sport step is left out on a sport's own page.
  const base = fixedSport ? 0 : 1;
  const N = { sport: 1, court: base + 1, date: base + 2, duration: base + 3, time: base + 4, details: base + 5 };
  const notice2 = sport === "pickleball" || content?.notice;

  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-10", selection && "pb-24 lg:pb-0")}>
      <div className="card min-w-0 p-5 sm:p-8">
        <p className="sr-only" aria-live="polite">
          {loading ? "Loading availability" : (notice ?? (selection ? `Selected ${formatTimeRange(selection.startMinute, selection.startMinute + duration)}` : ""))}
        </p>

        <div className="space-y-8">
          {!fixedSport ? (
            <StepBlock n={N.sport} title="Select a sport">
              <div role="group" aria-label="Sport" className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                {sports.map((s) => {
                  const active = sport === s.slug;
                  return (
                    <button
                      key={s.slug}
                      type="button"
                      aria-pressed={active}
                      onClick={() => chooseSport(s.slug)}
                      className={cn(option(active), "flex flex-col items-start gap-2.5 p-3.5 sm:p-4", s.comingSoon && !active && "bg-paper/60")}
                    >
                      <span className="flex w-full items-start justify-between gap-2">
                        <SportIcon sport={s.slug} className={cn("size-8 shrink-0 sm:size-9", active ? "text-neon-ink" : "text-ink")} />
                        {s.comingSoon ? <ComingSoonBadge size="sm" /> : null}
                      </span>
                      <span className="block min-w-0">
                        <span className="display block text-[1.1rem] leading-tight sm:text-[1.2rem]">{s.name}</span>
                        <span className="mt-1 block text-xs text-muted">{s.comingSoon ? "Not bookable yet" : s.from !== null ? `From ${formatMoney(s.from)}/hr` : "Unavailable"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </StepBlock>
          ) : null}

          {sport && sportInfo?.comingSoon ? (
            <StepBlock n={N.court} title="Select a court">
              <SportComingSoon name={sportInfo.name} />
            </StepBlock>
          ) : sport ? (
            <StepBlock
              n={N.court}
              title="Select a court"
              hint={
                notice2 ? (
                  <span className="flex items-start gap-2 font-medium text-ink">
                    <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-neon-ink" />
                    {content?.notice ?? PICKLEBALL_NOTICE}
                  </span>
                ) : null
              }
            >
              <div role="group" aria-label="Court" className="grid gap-2 sm:grid-cols-2 sm:gap-3">
                {sportCourts.map((c) => {
                  const active = c.id === courtId && c.status === "ACTIVE";
                  const soon = c.status === "COMING_SOON";
                  const count = isMonthly ? (period?.isOpen ? freshMonthly?.courts.find((x) => x.courtId === c.id)?.availableCount : undefined) : freshHourly?.courts.find((x) => x.courtId === c.id)?.availableCount;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={active}
                      disabled={c.status !== "ACTIVE"}
                      aria-label={soon ? `${c.name}, coming soon, not bookable yet` : undefined}
                      onClick={() => {
                        setCourtId(c.id);
                        resetSlot();
                      }}
                      className={cn(option(active), "flex items-center justify-between gap-3 px-4 py-3.5", soon && "border-dashed")}
                    >
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{c.name}</span>
                          {soon ? <ComingSoonBadge size="sm" /> : null}
                        </span>
                        {c.surface ? <span className="mt-0.5 block text-sm text-muted">{c.surface}</span> : null}
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                          {soon ? (
                            <span>Opening soon — not bookable yet</span>
                          ) : (
                            <>
                              {isMonthly && period && !period.isOpen ? null : <Availability court={c} count={count} loading={loading} where={where} />}
                              <span className="tabular font-medium text-ink">
                                {formatMoney(c.price1h)}/hour
                              </span>
                            </>
                          )}
                        </span>
                      </span>
                      {soon ? null : <Radio active={active} />}
                    </button>
                  );
                })}
              </div>
              {!court && sportCourts.some((c) => c.status === "ACTIVE") ? <p className="mt-3 text-sm text-muted">Choose a court to continue.</p> : null}
            </StepBlock>
          ) : (
            <p className="rounded-[var(--radius-card)] border border-dashed border-line-strong px-5 py-6 text-sm text-muted">Choose a sport first to see its courts, dates, prices and live time slots.</p>
          )}

          {court ? (
            <>
              <StepBlock
                n={N.date}
                title={isMonthly ? "Rental start date" : "Select a date"}
                hint={
                  isMonthly
                    ? `Monthly and long-term rentals run for whole calendar months, Monday to Saturday, starting on the 1st of the upcoming month. Booking for a month opens ${MONTHLY_OPENS_DAYS_BEFORE} days before it begins.`
                    : nextMonthHint
                }
              >
                {!isMonthly ? (
                  <DateSelector
                    value={date}
                    today={today}
                    lastDate={lastDate}
                    onChange={(d) => {
                      setDate(d);
                      resetSlot();
                    }}
                  />
                ) : period ? (
                  <div className={cn("flex flex-col gap-4 rounded-[var(--radius-card)] border p-4 sm:flex-row sm:items-center sm:p-5", period.isOpen ? "border-success/30 bg-success-soft" : "border-line bg-paper")}>
                    <span className={cn("grid size-12 shrink-0 place-items-center rounded-xl bg-white", period.isOpen ? "text-success" : "text-muted")}>
                      <CalendarClock aria-hidden className="size-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="eyebrow text-[0.68rem] text-subtle">
                        {planLabel(months!)} · starts {formatMonth(period.startDate)}
                      </p>
                      <p className="display mt-1 text-[1.25rem]">{formatPeriod(period.startDate, period.endDate)}</p>
                      <p className="mt-1 text-sm text-muted">
                        {formatDate(period.startDate, "long")} – {formatDate(period.endDate, "long")} · {period.playingDays} playing days
                      </p>
                    </div>
                    <span className={cn("inline-flex shrink-0 items-center gap-1.5 self-start rounded-full px-3 py-1 text-xs font-bold sm:self-center", period.isOpen ? "bg-success text-white" : "bg-white text-ink ring-1 ring-line")}>
                      {period.isOpen ? "Booking open" : `Opens ${formatDate(period.opensOn, "weekday")}${daysToOpen ? ` · in ${daysToOpen} ${daysToOpen === 1 ? "day" : "days"}` : ""}`}
                    </span>
                  </div>
                ) : (
                  <div className="h-24 animate-pulse rounded-[var(--radius-card)] bg-paper" aria-hidden />
                )}
              </StepBlock>

              <StepBlock
                n={N.duration}
                title="Choose how to book"
                hint="Book by the hour and pick exactly the slots you want, or take the same hour every Monday to Saturday on a monthly plan."
              >
                <div className="space-y-5">
                  <div>
                    <p className="eyebrow mb-2 flex items-center gap-1.5 text-[0.68rem] text-subtle">
                      <Clock aria-hidden className="size-3.5" /> Hourly
                    </p>
                    <button
                      type="button"
                      aria-pressed={!isMonthly}
                      onClick={() => {
                        if (isMonthly) {
                          setPlan(HOURLY);
                          resetSlot();
                        }
                      }}
                      className={cn(option(!isMonthly), "flex w-full items-center justify-between gap-3 px-4 py-3.5 sm:max-w-xl")}
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold">Book by the hour</span>
                        <span className="mt-0.5 block text-sm text-muted">Choose any free hours on your date, one or many in a row.</span>
                        <span className="tabular mt-1 block text-xs font-medium text-ink">
                          {formatMoney(court.price1h)}/hour
                        </span>
                      </span>
                      <Radio active={!isMonthly} />
                    </button>
                  </div>
                  <div>
                    <p className="eyebrow mb-2 flex items-center gap-1.5 text-[0.68rem] text-subtle">
                      <CalendarClock aria-hidden className="size-3.5" /> Monthly &amp; long-term · Mon – Sat
                    </p>
                    <div role="group" aria-label="Monthly plan" className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
                      {MONTHLY_PLANS.map((mp) => {
                        const p: Plan = { kind: "monthly", months: mp.months };
                        const active = samePlan(plan, p);
                        const planPrice = monthlyPlanPrice(court.monthly, mp.months);
                        const baseline = monthlyPlanPrice(court.monthly, 1);
                        const saving = planPrice !== null && baseline !== null && mp.months > 1 ? baseline * mp.months - planPrice : 0;
                        return (
                          <button
                            key={mp.months}
                            type="button"
                            aria-pressed={active}
                            disabled={planPrice === null}
                            onClick={() => {
                              setPlan(p);
                              resetSlot();
                            }}
                            className={cn(option(active), "flex flex-col items-start px-4 py-3")}
                          >
                            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm font-semibold">
                              <span className="whitespace-nowrap">{mp.label}</span>
                              {mp.months >= 6 ? <span className="whitespace-nowrap rounded-full bg-ink px-1.5 py-px text-[0.6rem] font-bold tracking-wide text-white uppercase">Long-term</span> : null}
                            </span>
                            <span className="tabular mt-0.5 text-lg font-extrabold">{planPrice !== null ? formatMoney(planPrice) : "Not offered"}</span>
                            {saving > 0 ? <span className="mt-1 rounded-full bg-sun px-1.5 py-px text-[0.64rem] font-bold text-white">Save {formatMoney(saving)}</span> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </StepBlock>

              <StepBlock
                n={N.time}
                title={isMonthly ? "Select your daily time slot" : "Select a time slot"}
                hint={
                  isMonthly
                    ? "Your one-hour slot is reserved every Monday to Saturday of the period. Only times free on every one of those days are offered."
                    : `Courts can be booked from ${describeHours(hours)}, every day. Each slot is one hour; select as many free slots in a row as you like. The price is for the whole booking.`
                }
              >
                <div ref={slotsRef} className="space-y-5">
                  {isMonthly && period && !period.isOpen ? (
                    <Alert tone="info" title={`${formatMonth(period.startDate)} isn't open for booking yet`}>
                      Monthly and long-term slots starting {formatMonth(period.startDate)} open on {formatDate(period.opensOn, "long")}, {MONTHLY_OPENS_DAYS_BEFORE} days before the month begins. You
                      can book by the hour in the meantime.
                    </Alert>
                  ) : isMonthly && monthlyPrice === null ? (
                    <Alert tone="info" title="Plan not offered on this court">
                      {court.name} doesn&apos;t offer a {planLabel(months!)} plan. Choose another plan or court.
                    </Alert>
                  ) : (
                    <>
                      <SlotLegend holdMinutes={holdMinutes} />
                      {notice ? <Alert tone="warning">{notice}</Alert> : null}
                      {loadError ? (
                        <Alert tone="danger" title="Availability couldn't be loaded">
                          <span className="flex flex-wrap items-center gap-3">
                            {loadError}
                            <Button size="sm" variant="outline" onClick={refresh}>
                              <RefreshCw className="size-3.5" /> Try again
                            </Button>
                          </span>
                        </Alert>
                      ) : !courtAvail ? (
                        <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-4 sm:gap-2.5 xl:grid-cols-6" aria-hidden>
                          {Array.from({ length: 12 }, (_, i) => (
                            <div key={i} className="h-[4.75rem] animate-pulse rounded-xl bg-paper" />
                          ))}
                        </div>
                      ) : (
                        <div className={cn("relative transition-opacity", loading && "opacity-60")} aria-busy={loading}>
                          {loading ? <Spinner className="absolute -top-9 right-0 text-subtle" /> : null}
                          {startableCount === 0 ? (
                            <Alert tone="info" title={noneLeftToday ? "No more slots today" : "Fully booked"} className="mb-5">
                              {noneLeftToday
                                ? "Today's remaining slots have passed. Try tomorrow or another date."
                                : isMonthly
                                  ? `${court.name} has no time free on every day of this period. Try another court or plan.`
                                  : `${court.name} has no free slots on this date. Try another date or court.`}
                            </Alert>
                          ) : null}
                          <TimeSlotGrid slots={slots} closeMinute={hours.closeMinute} selection={picked} max={isMonthly ? 1 : maxSlotsFor(hours)} onChange={pickSlots} />
                          {!isMonthly ? <SelectionSummary picked={picked} quote={picked ? quote : null} offer={offerHint} /> : null}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </StepBlock>
            </>
          ) : null}
        </div>
      </div>

      {/* Summary: sticky card on desktop */}
      <aside id="booking-summary" aria-label="Booking summary" className="hidden lg:block">
        <div className="sticky top-24 overflow-hidden rounded-[var(--radius-card)] bg-ink text-white shadow-[var(--shadow-lift)]">
          <div className="p-6">
            <p className="eyebrow text-neon">Your booking</p>
            <dl className="mt-5 space-y-3 text-sm">
              {summaryRows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-ink-muted">{k}</dt>
                  <dd className={cn("text-right font-medium", !v && "text-ink-subtle")}>{v ?? "—"}</dd>
                </div>
              ))}
            </dl>
            {priceRows.length ? (
              <dl className="mt-5 space-y-2 border-t border-ink-line pt-5 text-sm">
                {priceRows.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-ink-muted">{k}</dt>
                    <dd className={cn("tabular text-right font-medium", v.startsWith("−") && "text-neon")}>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <div className="mt-5 flex items-baseline justify-between border-t border-ink-line pt-5">
              <span className="text-sm text-ink-muted">{quote?.offer ? "Final amount" : "Total"}</span>
              {selection ? (
                <span className="display tabular text-[2.1rem] leading-none text-neon">{formatMoney(selection.price)}</span>
              ) : price !== null && court ? (
                <span className="tabular text-sm text-white/80">{formatMoney(price)} · choose a time</span>
              ) : (
                <span className="text-sm text-ink-muted">{!sport ? "Choose a sport" : court ? "Choose a plan" : "Choose a court"}</span>
              )}
            </div>
            {content?.notice ? <p className="mt-4 text-xs leading-relaxed text-ink-muted">{content.notice}</p> : null}
            <Button size="lg" className="mt-6 w-full disabled:bg-white/10 disabled:text-white/45 disabled:opacity-100 disabled:shadow-none" disabled={!canContinue || checkoutOpen} onClick={() => setCheckoutOpen(true)}>
              Continue to details <ArrowRight className="size-4" />
            </Button>
            {!paymentsEnabled ? (
              <p className="mt-3 text-xs text-ink-muted">Online payments are being set up, so bookings can&apos;t be completed online yet.</p>
            ) : (
              <p className="mt-3 flex gap-2 text-xs leading-relaxed text-ink-muted">
                <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                Secure payment with Razorpay. Your slot is held for {holdMinutes} minutes while you pay.
              </p>
            )}
          </div>
        </div>
      </aside>

      {/* Summary: bottom bar on phones and tablets */}
      {selection ? (
        <div role="region" aria-label="Selected slot" className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-ink-line bg-ink px-4 pt-3 text-white shadow-[0_-8px_24px_-12px_rgb(4_24_17/0.5)] lg:hidden">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
            <div className="min-w-0 text-sm">
              <p className="truncate font-semibold">
                {selection.courtName} · {formatTimeRange(selection.startMinute, selection.startMinute + duration)}
              </p>
              <p className="truncate text-ink-muted">
                {isMonthly ? `${planLabel(months!)} · ${formatPeriod(selection.date, selection.endDate)} · Mon–Sat` : `${formatDate(date, "weekday")} · ${slotLabel(slotCount)} · ${formatDuration(duration)}`} ·{" "}
                {selection.offer ? <s className="mr-1 text-ink-muted">{formatMoney(selection.subtotal)}</s> : null}
                <span className="font-bold text-neon">{formatMoney(selection.price)}</span>
              </p>
            </div>
            <Button size="lg" disabled={!canContinue || checkoutOpen} onClick={() => setCheckoutOpen(true)} className="shrink-0">
              Continue
            </Button>
          </div>
          {!paymentsEnabled ? <p className="mx-auto mt-2 max-w-3xl text-xs text-ink-muted">Online payments are being set up.</p> : null}
        </div>
      ) : null}

      <CheckoutDialog
        open={checkoutOpen}
        selection={selection}
        holdMinutes={holdMinutes}
        firstStep={N.details}
        onClose={() => setCheckoutOpen(false)}
        onSlotUnavailable={(message) => {
          setCheckoutOpen(false);
          setStart(null);
          setNotice(message);
          refresh();
          slotsRef.current?.scrollIntoView({ block: "center" });
        }}
        onReleased={refresh}
      />
    </div>
  );
}
