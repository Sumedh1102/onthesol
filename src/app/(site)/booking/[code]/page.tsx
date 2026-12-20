import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Check, Clock3, FileDown, Info, RotateCcw, XCircle } from "lucide-react";
import { BookingStatusPoller } from "@/components/booking/booking-status-poller";
import { PrintButton } from "@/components/booking/print-button";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { bookingKindLabel, bookingPriceRows, bookingSlotsLabel } from "@/lib/booking/describe";
import { rentalDays } from "@/lib/booking/monthly";
import { formatDate, formatDateTime, formatDuration, formatMinutes, formatMoney, formatTimeRange } from "@/lib/format";
import { hourlyPricingLabel } from "@/lib/pricing";
import { site } from "@/content/site";
import { PICKLEBALL_NOTICE } from "@/content/sports";
import { findCustomerBooking } from "@/server/queries/public";
import { getSetting } from "@/server/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false } };

type View = { tone: "success" | "pending" | "ended"; title: string; text: string };

type CashRefundView = { amount: number; status: "PENDING" | "COMPLETED"; refundedOn: string | null } | null;

function viewFor(status: string, refundStatus: string | null | undefined, holdActive: boolean, emailOn: boolean, cash: CashRefundView = null): View {
  switch (status) {
    case "CONFIRMED":
    case "PAID":
      return {
        tone: "success",
        title: "Booking confirmed",
        text: `Payment successful — your payment is verified and the court is yours. ${emailOn ? "Your payment receipt has been sent to your email." : "Keep this page's link — it's your confirmation."}`,
      };
    case "PENDING":
    case "PAYMENT_INITIATED":
      return holdActive
        ? { tone: "pending", title: "Payment not confirmed yet", text: "Your slot is held, but this booking isn't confirmed until the payment is verified with Razorpay. This page updates by itself." }
        : { tone: "ended", title: "Not confirmed", text: "The payment window ended before a payment was confirmed, so the slot was released. Please choose an available slot again." };
    case "EXPIRED":
      return {
        tone: "ended",
        title: "Not confirmed",
        text: "The payment wasn't completed in time, so the slot was released. If money was deducted from your account, contact us with your booking reference.",
      };
    case "CANCELLED":
      if (cash) {
        return {
          tone: "ended",
          title: "Booking cancelled",
          text:
            cash.status === "COMPLETED"
              ? `This booking was cancelled by the academy. Your refund of ${formatMoney(cash.amount)} has been given to you in cash${cash.refundedOn ? ` on ${formatDate(cash.refundedOn, "long")}` : ""}.`
              : `This booking was cancelled by the academy. Your refund of ${formatMoney(cash.amount)} will be given to you in cash at the academy (pending).`,
        };
      }
      return {
        tone: "ended",
        title: "Booking cancelled",
        text: refundStatus === "pending" || refundStatus === "requested" ? "This booking was cancelled and a refund has been requested through Razorpay." : "This booking was cancelled.",
      };
    case "REFUNDED":
      return { tone: "ended", title: "Booking refunded", text: "This booking was cancelled and the payment has been refunded to the original payment method." };
    default:
      return { tone: "ended", title: "Booking", text: "" };
  }
}

export default async function BookingPage({ params, searchParams }: PageProps<"/booking/[code]">) {
  const { code } = await params;
  const { t } = await searchParams;
  const token = typeof t === "string" ? t : null;
  const found = await findCustomerBooking(code, token);
  if (!found || !token) notFound();
  const { booking, court, sport, payment, cashRefund } = found;

  const holdActive = !!booking.holdExpiresAt && booking.holdExpiresAt.getTime() > Date.now();
  const emailOn = !!process.env.RESEND_API_KEY && (await getSetting("notifications")).email;
  const view = viewFor(booking.status, payment?.refundStatus, holdActive, emailOn, cashRefund);
  const duration = booking.endMinute - booking.startMinute;

  const rows: [string, string][] = [
    ["Sport", sport.name],
    ["Court", court.name],
    ...(court.surface ? ([["Surface", court.surface]] as [string, string][]) : []),
    ...((booking.kind === "MONTHLY"
      ? [
          ["Booking type", bookingKindLabel(booking)],
          ["Rental period", `${formatDate(booking.date, "long")} – ${formatDate(booking.endDate, "long")}`],
          ["Daily slot", `${formatTimeRange(booking.startMinute, booking.endMinute)} (Monday to Saturday)`],
          ["Playing days", `${rentalDays(booking.date, booking.endDate).length} days`],
        ]
      : [
          ["Date", formatDate(booking.date, "long")],
          ["Start time", formatMinutes(booking.startMinute)],
          ["End time", formatMinutes(booking.endMinute)],
          ["Number of slots", bookingSlotsLabel(booking)!],
          ["Total duration", formatDuration(duration)],
          ["Pricing", hourlyPricingLabel(booking.subtotal, Math.round(duration / 60))],
        ]) as [string, string][]),
    ["Name", booking.customerName],
    ...bookingPriceRows(booking, { total: booking.discount ? "Final amount paid" : "Amount" }),
  ];
  if (view.tone !== "success" && payment && payment.status !== "PAID" && payment.status !== "REFUNDED") {
    rows.push(["Payment status", payment.status === "FAILED" ? "Last attempt failed" : holdActive ? "Awaiting payment" : "Not completed"]);
  }
  const receiptReady = view.tone === "success" && payment?.status === "PAID" && !!payment.providerPaymentId;
  if (receiptReady) {
    rows.push(
      ["Payment status", "Payment successful"],
      ["Receipt number", payment.receiptNumber],
      ["Payment ID", `${payment.providerPaymentId}${payment.paidAt ? ` · ${formatDateTime(payment.paidAt)}` : ""}`],
      ...(booking.customerEmail ? ([["Email", booking.customerEmail]] as [string, string][]) : []),
    );
  } else if (payment?.status === "PAID" || payment?.status === "REFUNDED") {
    rows.push(["Payment", `${payment.providerPaymentId ?? payment.receiptNumber}${payment.paidAt ? ` · ${formatDateTime(payment.paidAt)}` : ""}`]);
  }

  return (
    <div className="bg-paper pt-28 pb-20 sm:pt-32">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <div className="card overflow-hidden">
          <div className={view.tone === "success" ? "surface-dark bg-ink px-6 py-8 text-white sm:px-10 sm:py-10" : "border-b border-line px-6 py-8 sm:px-10"}>
            <div className="flex items-start justify-between gap-4">
              <span
                aria-hidden
                className={
                  view.tone === "success"
                    ? "grid size-14 place-items-center rounded-full bg-sun text-white"
                    : view.tone === "pending"
                      ? "grid size-14 place-items-center rounded-full bg-warning/12 text-warning"
                      : "grid size-14 place-items-center rounded-full bg-paper-2 text-muted"
                }
              >
                {view.tone === "success" ? <Check className="size-7" strokeWidth={2.5} /> : view.tone === "pending" ? <Clock3 className="size-7" /> : <XCircle className="size-7" />}
              </span>
              <div className="text-right">
                <p className={view.tone === "success" ? "eyebrow text-ink-subtle" : "eyebrow text-subtle"}>Booking reference</p>
                <p className="display tabular mt-1 text-[1.6rem] leading-none">{booking.code}</p>
              </div>
            </div>
            <h1 className="display mt-6 text-[clamp(2rem,5.5vw,3rem)]">{view.title}</h1>
            <p className={view.tone === "success" ? "mt-3 max-w-xl text-ink-muted" : "mt-3 max-w-xl text-muted"}>{view.text}</p>
            {view.tone === "pending" ? (
              <div className="mt-4">
                <BookingStatusPoller code={booking.code} token={token} status={booking.status} payable={holdActive && !!payment} />
              </div>
            ) : null}
          </div>

          <dl className="grid gap-px border-t border-line bg-line sm:grid-cols-2">
            {rows.map(([k, v], i) => (
              <div key={k} className={`bg-white px-6 py-4 sm:px-10 ${i === rows.length - 1 && rows.length % 2 ? "sm:col-span-2" : ""}`}>
                <dt className="eyebrow text-subtle">{k}</dt>
                <dd className="mt-1 font-medium break-words">{v}</dd>
              </div>
            ))}
          </dl>

          {view.tone === "success" ? (
            <div className="border-t border-line px-6 py-5 text-sm sm:px-10">
              <p className="eyebrow text-neon-ink">Before you play</p>
              <ul className="mt-3 space-y-2 text-muted">
                <li className="flex gap-2.5">
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> Arrive a few minutes early — the court is yours for the booked time only.
                </li>
                <li className="flex gap-2.5">
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> Keep your booking reference <span className="font-semibold text-ink">{booking.code}</span> handy.
                </li>
                {sport.slug === "pickleball" ? (
                  <li className="flex gap-2.5 font-medium text-ink">
                    <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-neon-ink" /> {PICKLEBALL_NOTICE}
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}

          {cashRefund ? (
            <div className="border-t border-line px-6 py-4 text-sm sm:px-10">
              <Badge tone={cashRefund.status === "COMPLETED" ? "success" : "warning"}>{cashRefund.status === "COMPLETED" ? "Cash refunded" : "Cash refund pending"}</Badge>
              <span className="ml-2 text-muted">
                {formatMoney(cashRefund.amount)} · refund method: cash{cashRefund.refundedOn ? ` · ${formatDate(cashRefund.refundedOn, "long")}` : ""}
              </span>
            </div>
          ) : payment?.refundStatus ? (
            <div className="border-t border-line px-6 py-4 text-sm sm:px-10">
              <Badge tone={payment.refundStatus === "processed" ? "success" : payment.refundStatus === "failed" ? "danger" : "warning"}>
                Refund {payment.refundStatus === "requested" ? "requested" : payment.refundStatus}
              </Badge>
              {payment.refundReference ? <span className="ml-2 text-muted">Razorpay reference {payment.refundReference}</span> : null}
            </div>
          ) : null}

          <div className="no-print flex flex-col gap-3 border-t border-line bg-paper px-6 py-5 sm:flex-row sm:flex-wrap sm:px-10">
            {view.tone === "success" ? (
              <>
                {receiptReady ? (
                  <a href={`/api/bookings/${booking.code}/receipt?t=${encodeURIComponent(token)}`} download className={buttonClass({ variant: "primary" })}>
                    <FileDown className="size-4" /> Download payment receipt (PDF)
                  </a>
                ) : null}
                <a href={`/api/bookings/${booking.code}/ics?t=${encodeURIComponent(token)}`} className={buttonClass({ variant: "dark" })}>
                  <CalendarPlus className="size-4" /> Add to calendar
                </a>
                <PrintButton />
              </>
            ) : null}
            <Link href="/#book" className={buttonClass({ variant: view.tone === "success" ? "outline" : "primary" }, "sm:ml-auto")}>
              {view.tone === "success" ? (
                "Book another court"
              ) : (
                <>
                  <RotateCcw className="size-4" /> {view.tone === "pending" ? "Choose another slot" : "Book a court"}
                </>
              )}
            </Link>
          </div>
        </div>

        <p className="mt-6 text-center text-sm text-muted">
          Keep this page&apos;s link to come back to your booking. Need help? Contact {site.name} with reference <span className="font-semibold text-ink">{booking.code}</span>.
        </p>
      </div>
    </div>
  );
}
