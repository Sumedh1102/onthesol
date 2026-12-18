"use client";

import { AlertTriangle, ArrowLeft, Check, Clock3, Info, Lock, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Field, Input, Textarea } from "@/components/ui/field";
import { Button, buttonClass, Spinner } from "@/components/ui/button";
import { PICKLEBALL_NOTICE } from "@/content/sports";
import { slotLabel } from "@/lib/booking/rules";
import { formatDate, formatDuration, formatMinutes, formatMoney, formatPeriod, formatTimeRange } from "@/lib/format";
import { formatPercent } from "@/lib/offers";
import { describeRazorpayFailure, failureRecord, PAYMENT_NOTICES, type PaymentNotice } from "@/lib/payment-messages";
import { hourlyPricingLabel } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { api, ApiError } from "./api";
import { NoticeAlert } from "./payment-notice";
import { openRazorpay, type CheckoutParams, type RazorpaySuccess } from "./razorpay-checkout";

export type CheckoutSelection = {
  type: "hourly" | "monthly";
  courtId: string;
  courtName: string;
  courtSurface: string | null;
  sportName: string;
  sportSlug: string;
  /** Hourly: the day played. Monthly: the first day of the rental period. */
  date: string;
  /** Hourly: same as date. Monthly: the last day of the period. */
  endDate: string;
  /** Monthly plan length (null for hourly bookings). */
  months: number | null;
  /** Monday–Saturday days in the rental period (null for hourly bookings). */
  playingDays: number | null;
  startMinute: number;
  duration: number;
  /** Number of consecutive one-hour slots (1 for monthly rentals: one hour a day). */
  slots: number;
  /** Base amount: the court's package price for the slots (or the plan price). */
  subtotal: number;
  /** Offer discount previewed in the wizard. */
  discount: number;
  /** Final amount previewed in the wizard; the server computes the amount actually charged. */
  price: number;
  offer: { id: string; name: string; discountBps: number } | null;
};

/** The server's own breakdown of what is charged (never the browser's numbers). */
type Amounts = { subtotal: number; discount: number; amount: number; offer: { name: string; discountBps: number } | null };
type Session = Amounts & { code: string; token: string; receiptUrl: string; holdExpiresAt: string | null; checkout: CheckoutParams };
type Step = "details" | "review" | "verifying" | "checking" | "notPaid" | "pending" | "expired" | "error";
/** The server's answer after asking Razorpay (see checkBookingPayment in server/payments/service.ts). */
type PaymentStatus = { status: string; payment: "paid" | "processing" | "unpaid" | "ended" | "unknown"; holdExpiresAt: string | null; receiptUrl: string };
type Customer = { name: string; email: string; phone: string; notes: string };
type Errors = Partial<Record<keyof Customer, string>>;

/** The last three steps of the booking flow (the earlier ones are on the page). */
const STEPS = [
  { key: "details", label: "Details" },
  { key: "review", label: "Review" },
  { key: "pay", label: "Pay" },
] as const;

/** Client-side checks for instant feedback; the server validates everything again. */
function validate(c: Customer): Errors {
  const errors: Errors = {};
  if (c.name.trim().replace(/\s+/g, " ").length < 2) errors.name = "Enter your full name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email.trim())) errors.email = "Enter a valid email address.";
  if (!/^(\+91|91|0)?[6-9]\d{9}$/.test(c.phone.replace(/[\s()-]/g, ""))) errors.phone = "Enter a valid 10-digit Indian mobile number.";
  if (c.notes.length > 300) errors.notes = "Keep notes under 300 characters.";
  return errors;
}

function useCountdown(until: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!until) return null;
  return Math.max(0, Math.floor((new Date(until).getTime() - now) / 1000));
}

function SummaryRows({ s, amounts }: { s: CheckoutSelection; amounts: Amounts }) {
  const monthly = s.type === "monthly";
  const amount = amounts.amount;
  const rows: [string, string][] = [
    ["Booking type", monthly ? `${(s.months ?? 1) >= 6 ? "Long-term" : "Monthly"} rental · ${s.months} ${s.months === 1 ? "month" : "months"}` : "Hourly"],
    ["Sport", s.sportName],
    ["Court", s.courtName],
    ...(s.courtSurface ? ([["Surface", s.courtSurface]] as [string, string][]) : []),
    ...((monthly
      ? [
          ["Rental period", `${formatDate(s.date, "long")} – ${formatDate(s.endDate, "long")}`],
          ["Daily slot", `${formatTimeRange(s.startMinute, s.startMinute + s.duration)}, Monday to Saturday`],
          ["Playing days", `${s.playingDays} days`],
        ]
      : [
          ["Date", formatDate(s.date, "long")],
          ["Start time", formatMinutes(s.startMinute)],
          ["End time", formatMinutes(s.startMinute + s.duration)],
          ["Number of slots", slotLabel(s.slots)],
          ["Total duration", formatDuration(s.duration)],
          ["Pricing", hourlyPricingLabel(amounts.subtotal, s.slots)],
        ]) as [string, string][]),
  ];
  return (
    <div className="overflow-hidden rounded-[var(--radius-control)] border border-line bg-white">
      <dl className="divide-y divide-line text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right font-medium">{v}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 px-4 py-2.5">
          <dt className="text-muted">{monthly ? `Base amount · ${s.months} ${s.months === 1 ? "month" : "months"}` : `Base amount · ${slotLabel(s.slots)}`}</dt>
          <dd className="tabular text-right font-medium">{formatMoney(amounts.subtotal)}</dd>
        </div>
        {amounts.offer && amounts.discount > 0 ? (
          <div className="flex justify-between gap-4 bg-sun-soft px-4 py-2.5">
            <dt className="font-semibold text-ink">
              {amounts.offer.name} ({formatPercent(amounts.offer.discountBps)} OFF)
            </dt>
            <dd className="tabular text-right font-semibold text-neon-ink">−{formatMoney(amounts.discount)}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-4 bg-ink px-4 py-3 text-white">
          <dt className="font-semibold">Final payable amount</dt>
          <dd className="display tabular text-[1.7rem] leading-none text-neon">{formatMoney(amount)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function CheckoutDialog({
  open,
  selection,
  holdMinutes,
  firstStep = 6,
  onClose,
  onSlotUnavailable,
  onReleased,
}: {
  open: boolean;
  selection: CheckoutSelection | null;
  holdMinutes: number;
  /** Number of the dialog's first step (the steps before it are on the page). */
  firstStep?: number;
  onClose: () => void;
  /** The slot was taken or closed meanwhile: refresh availability and clear the selection. */
  onSlotUnavailable: (message: string) => void;
  /** A hold was given up or ran out: refresh availability. */
  onReleased: () => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("details");
  const [customer, setCustomer] = useState<Customer>({ name: "", email: "", phone: "", notes: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; slotLost?: boolean } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [razorpayOpen, setRazorpayOpen] = useState(false);
  /** What the customer is told about the last payment attempt. */
  const [notice, setNotice] = useState<PaymentNotice | null>(null);
  /** The last failed try inside the open Razorpay window (Checkout lets the customer retry there). */
  const lastFailure = useRef<PaymentNotice | null>(null);
  const secondsLeft = useCountdown(session?.holdExpiresAt ?? null);

  // A fresh selection starts a fresh checkout (customer details are kept for convenience).
  useEffect(() => {
    if (!open) return;
    setStep("details");
    setProblem(null);
    setSession(null);
    setNotice(null);
    lastFailure.current = null;
    setBusy(false);
  }, [open, selection?.type, selection?.courtId, selection?.date, selection?.months, selection?.startMinute, selection?.duration]);

  useEffect(() => {
    if (secondsLeft === 0 && session && (step === "notPaid" || step === "review")) setStep("expired");
  }, [secondsLeft, session, step]);

  if (!selection) return null;
  const amounts: Amounts = session ?? { subtotal: selection.subtotal, discount: selection.discount, amount: selection.price, offer: selection.offer };
  const amount = amounts.amount;

  // Resolves once the server has answered, so the slot grid refreshes after the hold is gone.
  const release = (): Promise<unknown> => {
    if (!session) return Promise.resolve();
    return api(`/api/bookings/${session.code}/release?t=${encodeURIComponent(session.token)}`, { method: "POST" }).catch(() => {});
  };

  const close = () => {
    if (busy || step === "verifying" || step === "checking") return;
    // Free a held slot the customer walked away from. The server releases it only if Razorpay has
    // no successful or in-progress payment for it, so a payment that went through is never lost.
    if (session && (step === "notPaid" || step === "review")) {
      void release().then(onReleased);
    }
    if (step === "expired") onReleased();
    onClose();
  };

  /**
   * Asks the server where the payment stands (it checks with Razorpay, and confirms a payment
   * whose browser callback was lost). `unpaidNotice` is what to say if nothing was paid.
   */
  const checkPayment = async (s: Session, unpaidNotice: PaymentNotice) => {
    setStep("checking");
    setProblem(null);
    try {
      const r = await api<PaymentStatus>(`/api/bookings/${s.code}/payment-status?t=${encodeURIComponent(s.token)}`, { method: "POST" });
      if (r.payment === "paid") {
        router.push(r.receiptUrl);
        return;
      }
      if (r.payment === "processing") {
        setNotice(PAYMENT_NOTICES.pending);
        setStep("pending");
        return;
      }
      if (r.payment === "unknown") {
        setNotice(PAYMENT_NOTICES.network);
        setStep("error");
        return;
      }
      if (r.payment === "ended" || !r.holdExpiresAt || new Date(r.holdExpiresAt).getTime() <= Date.now()) {
        setStep("expired");
        return;
      }
      setSession({ ...s, holdExpiresAt: r.holdExpiresAt });
      setNotice(unpaidNotice);
      setStep("notPaid");
    } catch (err) {
      setNotice(err instanceof ApiError && err.status !== 0 ? { ...PAYMENT_NOTICES.verification, detail: err.message } : PAYMENT_NOTICES.network);
      setStep("error");
    }
  };

  const launch = async (params: CheckoutParams, s: Session) => {
    setRazorpayOpen(true);
    setNotice(null);
    lastFailure.current = null;
    try {
      await openRazorpay(params, {
        onSuccess: (r) => {
          setRazorpayOpen(false);
          void verify(r, s);
        },
        onDismiss: () => {
          setRazorpayOpen(false);
          // Closing the window doesn't prove the payment failed: check with the server first.
          void checkPayment(s, lastFailure.current ?? PAYMENT_NOTICES.cancelled);
        },
        onFailure: (error) => {
          lastFailure.current = describeRazorpayFailure(error);
          void api("/api/payments/failed", { method: "POST", body: { code: s.code, token: s.token, orderId: params.orderId, reason: failureRecord(error) } }).catch(() => {});
        },
      });
    } catch (err) {
      setRazorpayOpen(false);
      setNotice({ ...PAYMENT_NOTICES.network, detail: err instanceof Error ? err.message : "Couldn't open the payment window." });
      setStep("notPaid");
    }
  };

  const verify = async (r: RazorpaySuccess, s: Session) => {
    setStep("verifying");
    try {
      // Pending (not yet captured) payments land on the status page, which keeps checking.
      const result = await api<{ status: string; receiptUrl: string }>("/api/payments/verify", { method: "POST", body: { code: s.code, token: s.token, ...r } });
      router.push(result.receiptUrl);
    } catch (err) {
      setNotice(err instanceof ApiError && err.status !== 0 ? { ...PAYMENT_NOTICES.verification, detail: err.message } : PAYMENT_NOTICES.network);
      setStep("error");
    }
  };

  const submitDetails = (e: FormEvent) => {
    e.preventDefault();
    const found = validate(customer);
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`checkout-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    setProblem(null);
    setStep("review");
  };

  const pay = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const s = await api<Session>("/api/bookings", {
        method: "POST",
        // Only the choices go to the server; it works out the period, price and hold itself.
        body: {
          ...(selection.type === "monthly"
            ? { type: "monthly", courtId: selection.courtId, sport: selection.sportSlug, startDate: selection.date, months: selection.months, startMinute: selection.startMinute }
            : { courtId: selection.courtId, sport: selection.sportSlug, date: selection.date, startMinute: selection.startMinute, duration: selection.duration }),
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          notes: customer.notes || undefined,
        },
      });
      setSession(s);
      setBusy(false);
      // The server decides the amount. If it differs from the preview (an offer started or ended
      // meanwhile), show the new breakdown and let the customer confirm before paying.
      if (s.amount !== selection.price) {
        setProblem({ message: `The price was updated to ${formatMoney(s.amount)} (see the breakdown above). Your slot is held — pay when ready.` });
        return;
      }
      await launch(s.checkout, s);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError) {
        if (err.fieldErrors && Object.keys(err.fieldErrors).length) {
          setErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([k, v]) => [k, v?.[0]])) as Errors);
          setStep("details");
          return;
        }
        setProblem({ message: err.message, slotLost: err.status === 409 || err.code === "RULE_VIOLATION" });
      } else {
        setProblem({ message: "Something went wrong. Please try again." });
      }
    }
  };

  const retry = async () => {
    if (!session) return;
    setBusy(true);
    setProblem(null);
    try {
      const { checkout } = await api<{ checkout: CheckoutParams }>(`/api/bookings/${session.code}/checkout?t=${encodeURIComponent(session.token)}`, { method: "POST" });
      setBusy(false);
      await launch(checkout, session);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 410) setStep("expired");
      else if (err instanceof ApiError && err.status === 409) void checkPayment(session, PAYMENT_NOTICES.failed);
      else setProblem({ message: err instanceof Error ? err.message : "Couldn't reopen the payment window." });
    }
  };

  /** Gives up the held slot, unless Razorpay reports a payment for it after all. */
  const chooseAnother = async () => {
    if (!session) return onClose();
    setBusy(true);
    try {
      const r = await api<{ released: boolean; payment: PaymentStatus["payment"]; receiptUrl: string }>(
        `/api/bookings/${session.code}/release?t=${encodeURIComponent(session.token)}`,
        { method: "POST" },
      );
      setBusy(false);
      if (r.payment === "paid") return router.push(r.receiptUrl);
      if (r.payment === "processing") {
        setNotice(PAYMENT_NOTICES.pending);
        setStep("pending");
        return;
      }
    } catch {
      // The hold runs out by itself; nothing more to do here.
      setBusy(false);
    }
    onReleased();
    onClose();
  };

  const stepIndex = step === "details" ? 0 : step === "review" ? 1 : 2;
  const mmss = secondsLeft !== null ? `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}` : null;
  const titles: Record<Step, string> = {
    details: "Your details",
    review: "Review booking",
    verifying: "Confirming payment",
    checking: "Checking payment status",
    notPaid: "Payment not completed",
    pending: "Payment processing",
    expired: "Slot released",
    error: "Payment status not confirmed",
  };

  return (
    <Dialog
      open={open && !razorpayOpen}
      onClose={close}
      dismissible={!busy && step !== "verifying" && step !== "checking"}
      title={titles[step]}
      description={
        <ol className="mt-1 flex items-center gap-2" aria-label="Checkout progress">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex items-center gap-2" aria-current={i === stepIndex ? "step" : undefined}>
              <span className={cn("tabular grid size-6 place-items-center rounded-full text-[0.68rem] font-bold", i < stepIndex ? "bg-ink text-white" : i === stepIndex ? "bg-sun text-white" : "bg-paper-2 text-subtle")}>
                {i < stepIndex ? <Check className="size-3.5" strokeWidth={3} /> : i + firstStep}
              </span>
              <span className={cn("text-xs font-semibold", i === stepIndex ? "text-ink" : "text-subtle")}>{s.label}</span>
              {i < STEPS.length - 1 ? <span aria-hidden className="h-px w-5 bg-line-strong" /> : null}
            </li>
          ))}
        </ol>
      }
      footer={
        step === "details" ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted">
              {selection.courtName} · {formatTimeRange(selection.startMinute, selection.startMinute + selection.duration)}
              {selection.type === "monthly" ? ` · ${formatPeriod(selection.date, selection.endDate)}` : ""}
            </p>
            <Button type="submit" form="checkout-details" size="lg">
              Review booking
            </Button>
          </div>
        ) : step === "review" ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={() => {
                // A slot held at a changed price is let go: new details mean a new hold.
                if (session) {
                  void release().then(onReleased);
                  setSession(null);
                  setProblem(null);
                }
                setStep("details");
              }}
              disabled={busy} className="inline-flex items-center gap-1.5 self-start text-sm font-semibold text-muted hover:text-ink">
              <ArrowLeft className="size-4" /> Edit details
            </button>
            {problem?.slotLost ? (
              <Button size="lg" variant="dark" onClick={() => onSlotUnavailable(problem.message)}>
                Choose another time
              </Button>
            ) : (
              <Button size="lg" onClick={session ? () => void launch(session.checkout, session) : pay} disabled={busy} className="w-full sm:w-auto">
                {busy ? <Spinner /> : <Lock className="size-4" />}
                {busy ? "Reserving your slot…" : `Pay ${formatMoney(amount)} securely`}
              </Button>
            )}
          </div>
        ) : step === "notPaid" ? (
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            <Button variant="outline" size="lg" onClick={() => void chooseAnother()} disabled={busy}>
              Choose another slot
            </Button>
            <Button size="lg" onClick={retry} disabled={busy}>
              {busy ? <Spinner /> : <RotateCcw className="size-4" />} Try payment again
            </Button>
          </div>
        ) : step === "pending" && session ? (
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            <Button variant="outline" size="lg" onClick={() => void checkPayment(session, PAYMENT_NOTICES.failed)} disabled={busy}>
              <RefreshCw className="size-4" /> Check again
            </Button>
            <Link href={session.receiptUrl} className={buttonClass({ variant: "dark", size: "lg" })}>
              View booking status
            </Link>
          </div>
        ) : step === "expired" ? (
          <div className="flex justify-end">
            <Button size="lg" variant="dark" onClick={() => onSlotUnavailable("Your hold ran out, so the slot was released. Please choose a slot again.")}>
              Pick a slot again
            </Button>
          </div>
        ) : step === "error" && session ? (
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            <Button variant="outline" size="lg" onClick={() => void checkPayment(session, PAYMENT_NOTICES.failed)} disabled={busy}>
              <RefreshCw className="size-4" /> Check payment status
            </Button>
            <Link href={session.receiptUrl} className={buttonClass({ variant: "dark", size: "lg" })}>
              View booking status
            </Link>
          </div>
        ) : null
      }
    >
      {step === "details" ? (
        <form id="checkout-details" noValidate onSubmit={submitDetails} className="space-y-4">
          <p className="text-sm text-muted">We only use these to send your confirmation and contact you about this booking. No account needed.</p>
          <Field id="checkout-name" label="Full name" error={errors.name}>
            <Input
              autoFocus
              id="checkout-name"
              name="name"
              autoComplete="name"
              value={customer.name}
              maxLength={120}
              aria-invalid={!!errors.name}
              aria-describedby={errors.name ? "checkout-name-error" : undefined}
              onChange={(e) => setCustomer({ ...customer, name: e.target.value })}
            />
          </Field>
          <Field id="checkout-email" label="Email address" hint="Your confirmation is sent here." error={errors.email}>
            <Input
              id="checkout-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={customer.email}
              maxLength={180}
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? "checkout-email-error" : "checkout-email-hint"}
              onChange={(e) => setCustomer({ ...customer, email: e.target.value })}
            />
          </Field>
          <Field id="checkout-phone" label="Mobile number" error={errors.phone}>
            <div className="relative">
              <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-[0.95rem] text-muted">
                +91
              </span>
              <Input
                id="checkout-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                value={customer.phone}
                maxLength={16}
                className="pl-12"
                aria-invalid={!!errors.phone}
                aria-describedby={errors.phone ? "checkout-phone-error" : undefined}
                onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
              />
            </div>
          </Field>
          <Field id="checkout-notes" label="Note for the facility" optional error={errors.notes}>
            <Textarea id="checkout-notes" name="notes" rows={2} maxLength={300} value={customer.notes} onChange={(e) => setCustomer({ ...customer, notes: e.target.value })} />
          </Field>
        </form>
      ) : null}

      {step === "review" ? (
        <div className="space-y-4">
          <SummaryRows s={selection} amounts={amounts} />
          {selection.sportSlug === "pickleball" ? (
            <p className="flex gap-2.5 rounded-[var(--radius-control)] border border-line bg-paper px-4 py-3 text-sm font-medium">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-neon-ink" />
              {PICKLEBALL_NOTICE}
            </p>
          ) : null}
          <div className="rounded-[var(--radius-control)] border border-line bg-paper px-4 py-3 text-sm">
            <p className="font-semibold">{customer.name}</p>
            <p className="text-muted">
              {customer.email} · +91 {customer.phone.replace(/[\s()-]/g, "").slice(-10)}
            </p>
          </div>
          {problem ? (
            <Alert tone={session && !problem.slotLost ? "warning" : "danger"} title={problem.slotLost ? "This slot is no longer available" : session ? "Please check the amount" : "Couldn't start the payment"}>
              {problem.message}
            </Alert>
          ) : (
            <p className="flex gap-2.5 text-sm text-muted">
              <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                When you continue, the slot is held for you for {holdMinutes} minutes while you pay with Razorpay. It's confirmed only after the payment is verified.
              </span>
            </p>
          )}
          <p className="flex items-center gap-2 text-xs text-subtle">
            <ShieldCheck aria-hidden className="size-4 shrink-0 text-success" />
            Payments are processed securely by Razorpay. We never see your card or bank details.
          </p>
          <p className="text-xs text-subtle">
            By paying you agree to the{" "}
            <Link href="/terms" target="_blank" className="underline underline-offset-2 hover:text-ink">
              terms
            </Link>
            .
          </p>
        </div>
      ) : null}

      {step === "verifying" ? (
        <div role="status" className="flex flex-col items-center gap-4 py-8 text-center">
          <Spinner className="size-8 text-sun" />
          <p className="font-semibold">Verifying your payment with Razorpay…</p>
          <p className="max-w-sm text-sm text-muted">Please keep this page open. Your booking is confirmed only after this check.</p>
        </div>
      ) : null}

      {step === "checking" ? (
        <div role="status" className="flex flex-col items-center gap-4 py-8 text-center">
          <Spinner className="size-8 text-sun" />
          <p className="font-semibold">Checking your payment status with Razorpay…</p>
          <p className="max-w-sm text-sm text-muted">This takes a few seconds. Please don&apos;t pay again in the meantime.</p>
        </div>
      ) : null}

      {step === "notPaid" ? (
        <div className="space-y-4">
          <NoticeAlert notice={notice ?? PAYMENT_NOTICES.cancelled} />
          {problem ? <Alert tone="danger">{problem.message}</Alert> : null}
          {mmss ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Clock3 aria-hidden className="size-4" />
              <span>
                Slot held for <span className="tabular font-semibold text-ink">{mmss}</span> more. No booking is made unless a payment succeeds.
              </span>
            </p>
          ) : null}
          <SummaryRows s={selection} amounts={amounts} />
          {session ? (
            <p className="text-sm text-muted">
              <Link href={session.receiptUrl} className="font-semibold underline underline-offset-2 hover:text-ink">
                View booking status
              </Link>{" "}
              · reference <span className="tabular font-semibold text-ink">{session.code}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {step === "pending" ? (
        <div className="space-y-4">
          <NoticeAlert notice={notice ?? PAYMENT_NOTICES.pending} />
          <p className="text-sm text-muted">
            Your slot stays held while Razorpay finishes the transaction. The booking status page updates by itself and shows the booking as confirmed once the payment is verified.
          </p>
          <SummaryRows s={selection} amounts={amounts} />
        </div>
      ) : null}

      {step === "expired" ? (
        <Alert tone="warning" title={PAYMENT_NOTICES.expired.title}>
          {PAYMENT_NOTICES.expired.message} Your booking hasn&apos;t been confirmed.
          {session ? (
            <>
              {" "}
              If money was deducted from your account,{" "}
              <Link href={session.receiptUrl} className="font-semibold underline underline-offset-2">
                check your booking status
              </Link>{" "}
              or contact us with reference <span className="tabular font-semibold">{session.code}</span>.
            </>
          ) : null}
        </Alert>
      ) : null}

      {step === "error" ? (
        <div className="space-y-4">
          <NoticeAlert notice={notice ?? PAYMENT_NOTICES.verification} />
          <p className="flex gap-2.5 text-sm text-muted">
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>Please don&apos;t pay again until the status is confirmed. If your payment went through, the booking is confirmed automatically once Razorpay reports it.</span>
          </p>
          {session ? (
            <p className="text-sm text-muted">
              Booking reference <span className="tabular font-semibold text-ink">{session.code}</span>
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
