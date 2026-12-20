"use client";

import { useActionState, useState } from "react";
import { submitWithoutReset } from "@/components/forms/submit-without-reset";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { cancelBookingAction, cancelPaidBookingAction, completeCashRefundAction, recordCashRefundAction, refundBookingAction } from "@/server/actions/admin";
import { formatMoney } from "@/lib/format";
import type { ActionResult } from "@/server/actions/result";
import { FormMessage, fieldError } from "./form-message";

/** Cancel an unpaid booking (a hold whose customer hasn't paid). Paid bookings use CancelPaidBooking. */
export function CancelBookingForm({ bookingId }: { bookingId: string }) {
  const [state, dispatch, pending] = useActionState(cancelBookingAction, null);
  const [confirmed, setConfirmed] = useState(false);
  if (state?.ok) return <FormMessage state={state} />;
  return (
    <form onSubmit={submitWithoutReset(dispatch)} className="space-y-4" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      <FormMessage state={state} />
      <p className="text-sm text-muted">This booking hasn&apos;t been paid. Cancelling it frees the slot straight away.</p>
      <Field id="cancel-reason" label="Reason" hint="Shown to the customer on their booking page." error={fieldError(state, "reason")}>
        <Textarea id="cancel-reason" name="reason" rows={2} maxLength={200} required />
      </Field>
      <label className="flex items-center gap-2.5 text-sm">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="size-4 accent-[var(--color-danger)]" />
        I understand this frees the slot and can&apos;t be undone.
      </label>
      <Button type="submit" variant="danger" disabled={!confirmed || pending}>
        {pending ? <Spinner /> : null} Cancel booking
      </Button>
    </form>
  );
}

/** Everything the administrator confirms before cancelling a paid booking. */
export type PaidBookingSummary = {
  bookingId: string;
  code: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  sport: string;
  court: string;
  date: string;
  time: string;
  duration: string;
  amountPaid: number;
  paymentId: string | null;
};

const rupees = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

/**
 * The cash refund fields: amount (at most what was paid), whether the cash has already been
 * handed over (Pending / Cash refunded) with the date, the reason and notes.
 */
function CashRefundFields({ state, amountPaid, today, reasonLabel }: { state: ActionResult | null; amountPaid: number; today: string; reasonLabel: string }) {
  const [status, setStatus] = useState<"PENDING" | "COMPLETED">("PENDING");
  return (
    <>
      <Field id="cash-reason" label={reasonLabel} hint="Shown to the customer in the cancellation email and on their booking page." error={fieldError(state, "reason")}>
        <Textarea id="cash-reason" name="reason" rows={2} maxLength={200} required />
      </Field>
      <fieldset className="space-y-3 rounded-xl border border-line p-4">
        <legend className="px-1 text-sm font-semibold">Cash refund</legend>
        <p className="text-xs text-muted">The refund is given in cash at the academy. Nothing is refunded through Razorpay; the original online payment stays on record.</p>
        <Field id="cash-amount" label="Refund amount (₹)" hint={`The customer paid ${formatMoney(amountPaid)}.`} error={fieldError(state, "refundAmount")}>
          <div className="relative">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted">
              ₹
            </span>
            <Input id="cash-amount" name="refundAmount" type="text" inputMode="decimal" autoComplete="off" defaultValue={rupees(amountPaid)} required className="tabular pl-8" />
          </div>
        </Field>
        <div className="space-y-1.5">
          <p className="text-sm font-semibold">Refund method</p>
          <p className="text-sm text-muted">Cash</p>
          <input type="hidden" name="refundMethod" value="CASH" />
        </div>
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-semibold">Refund status</legend>
          <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm has-[:checked]:border-ink has-[:checked]:bg-paper">
            <input type="radio" name="refundStatus" value="PENDING" checked={status === "PENDING"} onChange={() => setStatus("PENDING")} className="mt-1 accent-[var(--color-ink)]" />
            <span>
              <span className="font-semibold">Pending</span>
              <span className="block text-muted">The cash hasn&apos;t been handed over yet. Mark it as refunded from this page once it has.</span>
            </span>
          </label>
          <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm has-[:checked]:border-ink has-[:checked]:bg-paper">
            <input type="radio" name="refundStatus" value="COMPLETED" checked={status === "COMPLETED"} onChange={() => setStatus("COMPLETED")} className="mt-1 accent-[var(--color-ink)]" />
            <span>
              <span className="font-semibold">Cash refunded</span>
              <span className="block text-muted">Only if the cash has already been handed to the customer.</span>
            </span>
          </label>
          {fieldError(state, "refundStatus") ? <p className="text-sm text-danger">{fieldError(state, "refundStatus")}</p> : null}
        </fieldset>
        {status === "COMPLETED" ? (
          <Field id="cash-date" label="Refund date" error={fieldError(state, "refundedOn")}>
            <Input id="cash-date" name="refundedOn" type="date" defaultValue={today} max={today} required />
          </Field>
        ) : null}
        <Field id="cash-notes" label="Additional notes" optional error={fieldError(state, "notes")}>
          <Textarea id="cash-notes" name="notes" rows={2} maxLength={500} />
        </Field>
      </fieldset>
    </>
  );
}

/**
 * "Cancel booking" for a paid, confirmed booking (administrators only): a confirmation window
 * with the booking, customer and payment details, the cancellation reason and the cash refund.
 */
export function CancelPaidBooking({ summary, today }: { summary: PaidBookingSummary; today: string }) {
  const [open, setOpen] = useState(false);
  const [state, dispatch, pending] = useActionState(cancelPaidBookingAction, null);
  const [confirmed, setConfirmed] = useState(false);
  const rows: [string, string][] = [
    ["Booking reference ID", summary.code],
    ["Customer", summary.customerName],
    ["Phone", summary.customerPhone],
    ["Email", summary.customerEmail ?? "—"],
    ["Sport", summary.sport],
    ["Court", summary.court],
    ["Date", summary.date],
    ["Time", summary.time],
    ["Duration", summary.duration],
    ["Amount paid", formatMoney(summary.amountPaid)],
    ["Razorpay payment ID", summary.paymentId ?? "—"],
  ];
  return (
    <>
      <div className="space-y-3">
        <p className="text-sm text-muted">Cancelling frees the slot for other customers. The refund is handed over in cash and recorded here; nothing is refunded through Razorpay.</p>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Cancel booking
        </Button>
      </div>
      {open ? (
        <Dialog open onClose={() => setOpen(false)} title={`Cancel booking ${summary.code}?`} description="Check the details, give a reason and record the cash refund." dismissible={!pending}>
          <form onSubmit={submitWithoutReset(dispatch)} className="space-y-5" noValidate>
            <input type="hidden" name="bookingId" value={summary.bookingId} />
            <FormMessage state={state} />
            <dl className="grid gap-px overflow-hidden rounded-xl border border-line bg-line text-sm sm:grid-cols-2">
              {rows.map(([k, v]) => (
                <div key={k} className="bg-white px-3.5 py-2.5">
                  <dt className="text-xs text-subtle">{k}</dt>
                  <dd className="mt-0.5 font-medium break-words">{v}</dd>
                </div>
              ))}
            </dl>
            <CashRefundFields state={state} amountPaid={summary.amountPaid} today={today} reasonLabel="Cancellation reason" />
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-danger)]" />
              I confirm this cancellation. The slot becomes free for other customers and this can&apos;t be undone.
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={!confirmed || pending}>
                {pending ? <Spinner /> : null} Confirm cancellation
              </Button>
              <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
                Keep booking
              </Button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}

/** Records the cash refund of a paid booking that was cancelled earlier without one. */
export function RecordCashRefundForm({ bookingId, amountPaid, today }: { bookingId: string; amountPaid: number; today: string }) {
  const [state, dispatch, pending] = useActionState(recordCashRefundAction, null);
  return (
    <form onSubmit={submitWithoutReset(dispatch)} className="space-y-4" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      <FormMessage state={state} />
      <CashRefundFields state={state} amountPaid={amountPaid} today={today} reasonLabel="Reason" />
      <Button type="submit" variant="dark" disabled={pending}>
        {pending ? <Spinner /> : null} Record cash refund
      </Button>
    </form>
  );
}

/** Marks a pending cash refund as handed over: only once the cash has actually been given. */
export function CompleteCashRefundForm({ bookingId, amount, today }: { bookingId: string; amount: number; today: string }) {
  const [state, dispatch, pending] = useActionState(completeCashRefundAction, null);
  const [handedOver, setHandedOver] = useState(false);
  return (
    <form onSubmit={submitWithoutReset(dispatch)} className="space-y-4" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      <FormMessage state={state} />
      <Field id="complete-date" label="Refund date" error={fieldError(state, "refundedOn")}>
        <Input id="complete-date" name="refundedOn" type="date" defaultValue={today} max={today} required />
      </Field>
      <Field id="complete-notes" label="Additional notes" optional error={fieldError(state, "notes")}>
        <Textarea id="complete-notes" name="notes" rows={2} maxLength={500} />
      </Field>
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" name="handedOver" value="yes" checked={handedOver} onChange={(e) => setHandedOver(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-ink)]" />
        I have handed {formatMoney(amount)} in cash to the customer.
      </label>
      {fieldError(state, "handedOver") ? <p className="text-sm text-danger">{fieldError(state, "handedOver")}</p> : null}
      <Button type="submit" variant="dark" disabled={!handedOver || pending}>
        {pending ? <Spinner /> : null} Mark as cash refunded
      </Button>
    </form>
  );
}

/** Razorpay refund of a booking that is no longer active and has no cash refund (e.g. a late payment). */
export function RefundForm({ bookingId, amount }: { bookingId: string; amount: number }) {
  const [state, dispatch, pending] = useActionState(refundBookingAction, null);
  if (state?.ok) return <FormMessage state={state} />;
  return (
    <form onSubmit={submitWithoutReset(dispatch)} className="space-y-3" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      <FormMessage state={state} />
      <Field id="refund-reason" label="Refund reason" error={fieldError(state, "reason")}>
        <Textarea id="refund-reason" name="reason" rows={2} maxLength={200} required />
      </Field>
      <Button type="submit" variant="dark" disabled={pending}>
        {pending ? <Spinner /> : null} Refund {formatMoney(amount)} via Razorpay
      </Button>
    </form>
  );
}
