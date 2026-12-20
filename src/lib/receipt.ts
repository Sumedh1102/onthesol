/**
 * The official payment receipt of a paid booking, built only from stored, server-verified
 * records (the booking row and its PAID payment). The PDF (server/receipts/pdf.ts), the
 * customer and owner emails (server/notifications/templates.ts) and the booking page all read
 * this one model, so they always show the same figures.
 *
 * Deterministic: the receipt is dated with the payment's completion time (not "now"), so the
 * PDF downloaded later is identical to the one attached to the emails.
 */
import { bookingSlotsLabel, isMonthlyBooking } from "@/lib/booking/describe";
import { rentalDays } from "@/lib/booking/monthly";
import { formatDate, formatDuration, formatMinutes, formatMoney, formatTimeRange } from "@/lib/format";
import { offerSnapshotLabel, type DiscountType } from "@/lib/offers";

/** The two tracked booking notifications (notification_deliveries.kind). */
export const NOTIFICATION_KIND = {
  customerReceipt: "CUSTOMER_RECEIPT",
  ownerNotification: "OWNER_BOOKING_NOTIFICATION",
  /** Customer notice that an administrator cancelled their paid booking (with the cash refund status). */
  bookingCancelled: "BOOKING_CANCELLED",
  /** Customer notice that their cash refund has been handed over. */
  cashRefundCompleted: "CASH_REFUND_COMPLETED",
} as const;
export type NotificationKind = (typeof NOTIFICATION_KIND)[keyof typeof NOTIFICATION_KIND];

export type ReceiptSource = {
  booking: {
    code: string;
    kind: string;
    planMonths: number | null;
    date: string;
    endDate: string;
    startMinute: number;
    endMinute: number;
    subtotal: number;
    discount: number;
    total: number;
    offerName: string | null;
    offerDiscountType?: DiscountType | null;
    offerDiscountBps: number | null;
    offerAmountOff?: number | null;
    customerName: string;
    customerEmail: string | null;
    customerPhone: string;
  };
  courtName: string;
  sportName: string;
  payment: { receiptNumber: string; amount: number; providerPaymentId: string | null; paidAt: Date | null };
};

export type Receipt = {
  receiptNumber: string;
  bookingCode: string;
  /** Receipt date (= payment completion date, IST), e.g. "16 Dec 2026". */
  issuedOn: string;
  paidDate: string;
  /** "3:05 PM IST" */
  paidTime: string;
  paymentId: string;
  paymentStatus: "PAID / SUCCESSFUL";
  paymentMethod: "Online – Razorpay";
  customer: { name: string; email: string; phone: string };
  sportName: string;
  courtName: string;
  monthly: boolean;
  /** "Hourly" | "Monthly" | "Long-term" */
  bookingType: string;
  /** Label/value pairs describing when the booking takes place. */
  bookingRows: [string, string][];
  amounts: { base: number; discount: number; offer: string | null; paid: number };
  /** Label/value pairs of the payment breakdown (final row = amount paid). */
  amountRows: [string, string][];
};

const IST_OFFSET_MS = 330 * 60_000;

/** An instant as Asia/Kolkata date and time (fixed +05:30, no DST), without Intl. */
export function istParts(instant: Date): { date: string; minute: number } {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MS);
  return { date: shifted.toISOString().slice(0, 10), minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

/** "Hourly" / "Monthly" (1-month plan) / "Long-term" (3, 6 or 12 months). */
export function receiptBookingType(b: { kind: string; planMonths: number | null }): string {
  if (!isMonthlyBooking(b)) return "Hourly";
  return (b.planMonths ?? 1) > 1 ? "Long-term" : "Monthly";
}

const hoursLabel = (h: number) => `${h} ${h === 1 ? "hour" : "hours"}`;

export function buildReceipt(src: ReceiptSource): Receipt {
  const { booking: b, payment } = src;
  if (!payment.paidAt || !payment.providerPaymentId) throw new Error(`Payment ${payment.receiptNumber} is not a completed Razorpay payment`);
  const paid = istParts(payment.paidAt);
  const monthly = isMonthlyBooking(b);
  const dailyMinutes = b.endMinute - b.startMinute;
  const dailyHours = Math.round(dailyMinutes / 60);

  let bookingRows: [string, string][];
  if (monthly) {
    const days = rentalDays(b.date, b.endDate).length;
    const months = b.planMonths ?? 1;
    bookingRows = [
      ["Booking type", receiptBookingType(b)],
      ["Selected plan", `${months}-month rental plan (Monday to Saturday)`],
      ["Rental start date", formatDate(b.date, "long")],
      ["Rental end date", formatDate(b.endDate, "long")],
      ["Daily booking time", formatTimeRange(b.startMinute, b.endMinute)],
      ["Start time", formatMinutes(b.startMinute)],
      ["End time", formatMinutes(b.endMinute)],
      ["Hours per day", hoursLabel(dailyHours)],
      ["Total playing days", `${days} ${days === 1 ? "day" : "days"}`],
      ["Total hours booked", `${hoursLabel(dailyHours * days)} (${hoursLabel(dailyHours)} × ${days} days)`],
      ["Total booking duration", `${months} ${months === 1 ? "month" : "months"}`],
    ];
  } else {
    bookingRows = [
      ["Booking type", "Hourly"],
      ["Booking date", formatDate(b.date, "long")],
      ["Start time", formatMinutes(b.startMinute)],
      ["End time", formatMinutes(b.endMinute)],
      ["Number of hours", bookingSlotsLabel(b) ?? hoursLabel(dailyHours)],
      ["Total booking duration", formatDuration(dailyMinutes)],
    ];
  }

  const offer = b.discount > 0 ? offerSnapshotLabel(b) : null;
  const amounts = { base: b.subtotal, discount: b.discount, offer, paid: payment.amount };
  const amountRows: [string, string][] = [
    ["Base booking amount", formatMoney(amounts.base, { precise: true })],
    ["Applicable discount", amounts.discount ? `-${formatMoney(amounts.discount, { precise: true })}` : formatMoney(0, { precise: true })],
    ["Offer applied", offer ?? "None"],
    ["Final amount paid", formatMoney(amounts.paid, { precise: true })],
  ];

  return {
    receiptNumber: payment.receiptNumber,
    bookingCode: b.code,
    issuedOn: formatDate(paid.date, "medium"),
    paidDate: formatDate(paid.date, "long"),
    paidTime: `${formatMinutes(paid.minute)} IST`,
    paymentId: payment.providerPaymentId,
    paymentStatus: "PAID / SUCCESSFUL",
    paymentMethod: "Online – Razorpay",
    customer: { name: b.customerName, email: b.customerEmail ?? "—", phone: b.customerPhone },
    sportName: src.sportName,
    courtName: src.courtName,
    monthly,
    bookingType: receiptBookingType(b),
    bookingRows,
    amounts,
    amountRows,
  };
}

/** File name of the receipt PDF, e.g. "On-The-Sol-Receipt-RCP-7K3D9QAB.pdf". */
export function receiptFileName(receiptNumber: string): string {
  return `On-The-Sol-Receipt-${receiptNumber.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}
