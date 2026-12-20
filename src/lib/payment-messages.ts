/**
 * Customer-facing wording for payment outcomes. Pure and shared by the checkout dialog and the
 * booking status page, so every screen says the same thing. Razorpay's own failure details
 * (`error.code`, `reason`, `source`, `step`, `description`) are turned into plain language; no
 * technical codes are shown to customers.
 */

/** The `error` object of Razorpay Checkout's `payment.failed` event. */
export type RazorpayFailure = {
  code?: string;
  description?: string;
  source?: string;
  step?: string;
  reason?: string;
  metadata?: { order_id?: string; payment_id?: string };
};

export type PaymentNoticeKind = "failed" | "cancelled" | "pending" | "network" | "verification" | "expired";

export type PaymentNotice = {
  kind: PaymentNoticeKind;
  /** Alert tone in the site's design system. */
  tone: "danger" | "warning" | "info";
  title: string;
  message: string;
  /** A more specific, customer-safe explanation when Razorpay gave one. */
  detail?: string;
};

export const PAYMENT_NOTICES = {
  failed: {
    kind: "failed",
    tone: "danger",
    title: "Payment failed",
    message: "Your payment could not be completed. Please try again or use another payment method.",
  },
  cancelled: {
    kind: "cancelled",
    tone: "warning",
    title: "Payment cancelled",
    message: "You cancelled the payment. Your booking has not been confirmed. You can try making the payment again.",
  },
  pending: {
    kind: "pending",
    tone: "info",
    title: "Payment processing",
    message: "Your payment is being processed. Please do not make another payment until the current transaction status is confirmed.",
  },
  network: {
    kind: "network",
    tone: "warning",
    title: "Connection problem",
    message: "Something went wrong while processing your payment. Please check your internet connection and verify your payment status.",
  },
  verification: {
    kind: "verification",
    tone: "warning",
    title: "Payment not verified yet",
    message:
      "We couldn't verify your payment yet. If money was deducted, your booking is confirmed automatically once Razorpay reports the payment — check your booking status before paying again.",
  },
  expired: {
    kind: "expired",
    tone: "warning",
    title: "Slot released",
    message: "The time to pay for this slot ran out, so it was released. Please choose an available slot again.",
  },
} as const satisfies Record<PaymentNoticeKind, PaymentNotice>;

/** Specific reasons Razorpay reports, in plain language (matched against `reason`, then `description`). */
const REASONS: [RegExp, string][] = [
  [/insufficient/i, "Your account doesn't have enough balance for this payment."],
  [/timed?[_\s-]?out|timeout|expired.*request|request.*expired/i, "The payment request timed out before it was approved."],
  [/otp|authenticat|3ds|3-d secure/i, "The payment wasn't authenticated (for example, the OTP or PIN wasn't completed)."],
  [/card.*expir|expir.*card/i, "The card has expired."],
  [/cvv|card[_\s-]?number|invalid[_\s-]?card|incorrect[_\s-]?card/i, "The card details weren't accepted. Please check them or use another card."],
  [/upi|vpa|collect/i, "The UPI payment wasn't completed. Approve the request in your UPI app, or try another method."],
  [/limit/i, "The amount exceeds a limit set by your bank or payment app."],
  [/international/i, "This card can't be used for this payment. Please try a different card or payment method."],
  [/declin|reject|not[_\s-]?allowed|blocked|risk|fraud/i, "Your bank declined the payment."],
  [/network|connect|server[_\s-]?error|gateway|unavailable/i, "The bank or payment network had a temporary problem."],
];

/** Lower-case machine text such as "payment_failed" is not worth showing a customer. */
function isReadable(text: string) {
  return /\s/.test(text) && !/^[A-Z0-9_]+$/.test(text) && text.length <= 200;
}

/** Turns Razorpay's `payment.failed` details into a notice for the customer. */
export function describeRazorpayFailure(error: RazorpayFailure | null | undefined): PaymentNotice {
  const reason = error?.reason ?? "";
  const description = (error?.description ?? "").trim();

  if (/cancel/i.test(reason) || (/cancel/i.test(description) && !reason)) return { ...PAYMENT_NOTICES.cancelled };

  const haystack = `${reason} ${error?.source ?? ""} ${description}`;
  const specific = REASONS.find(([re]) => re.test(reason))?.[1] ?? REASONS.find(([re]) => re.test(haystack))?.[1];
  const fromBank = /bank|issuer/i.test(error?.source ?? "");
  const detail = specific ?? (description && isReadable(description) ? description : fromBank ? "Your bank declined the payment." : undefined);
  return { ...PAYMENT_NOTICES.failed, ...(detail ? { detail } : {}) };
}

/** A short line for the payment record (admin view), e.g. "BAD_REQUEST_ERROR/payment_failed: Card declined". */
export function failureRecord(error: RazorpayFailure | null | undefined): string {
  const tag = [error?.code, error?.reason].filter(Boolean).join("/");
  const text = error?.description || "Payment failed at checkout";
  return (tag ? `${tag}: ${text}` : text).slice(0, 300);
}
