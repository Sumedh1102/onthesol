import { describe, expect, it } from "vitest";
import { describeRazorpayFailure, failureRecord, PAYMENT_NOTICES } from "./payment-messages";

describe("describeRazorpayFailure — Razorpay payment.failed details in plain language", () => {
  it("treats a cancelled payment as cancelled, not failed", () => {
    expect(describeRazorpayFailure({ code: "BAD_REQUEST_ERROR", reason: "payment_cancelled", description: "Payment processing cancelled by user", source: "customer" })).toEqual(PAYMENT_NOTICES.cancelled);
  });

  it("explains declined cards, insufficient funds, failed UPI and timeouts", () => {
    const cases: [Parameters<typeof describeRazorpayFailure>[0], RegExp][] = [
      [{ code: "BAD_REQUEST_ERROR", reason: "card_declined", source: "issuer", description: "Your payment has been declined by the bank." }, /declined/],
      [{ code: "BAD_REQUEST_ERROR", reason: "insufficient_funds", source: "bank" }, /enough balance/],
      [{ code: "BAD_REQUEST_ERROR", reason: "payment_failed", source: "customer", description: "UPI collect request not approved" }, /UPI payment wasn't completed/],
      [{ code: "BAD_REQUEST_ERROR", reason: "payment_timed_out", source: "customer" }, /timed out/],
      [{ code: "BAD_REQUEST_ERROR", reason: "authentication_failed", source: "customer", step: "payment_authentication" }, /authenticated/],
      [{ code: "GATEWAY_ERROR", reason: "server_error", source: "gateway" }, /temporary problem/],
    ];
    for (const [error, detail] of cases) {
      const notice = describeRazorpayFailure(error);
      expect(notice.kind).toBe("failed");
      expect(notice.message).toBe(PAYMENT_NOTICES.failed.message);
      expect(notice.detail).toMatch(detail);
    }
  });

  it("shows Razorpay's own readable description when the reason is unknown, never raw codes", () => {
    expect(describeRazorpayFailure({ reason: "something_new", description: "Payment could not be processed. Try another method." }).detail).toBe("Payment could not be processed. Try another method.");
    expect(describeRazorpayFailure({ reason: "something_new", description: "SOME_CODE" }).detail).toBeUndefined();
    expect(describeRazorpayFailure(undefined)).toEqual(PAYMENT_NOTICES.failed);
  });

  it("records a compact, bounded reason for the payment record", () => {
    expect(failureRecord({ code: "BAD_REQUEST_ERROR", reason: "card_declined", description: "Declined" })).toBe("BAD_REQUEST_ERROR/card_declined: Declined");
    expect(failureRecord({})).toBe("Payment failed at checkout");
    expect(failureRecord({ description: "x".repeat(400) })).toHaveLength(300);
  });

  it("uses the requested wording", () => {
    expect(PAYMENT_NOTICES.failed.message).toBe("Your payment could not be completed. Please try again or use another payment method.");
    expect(PAYMENT_NOTICES.cancelled.message).toBe("You cancelled the payment. Your booking has not been confirmed. You can try making the payment again.");
    expect(PAYMENT_NOTICES.pending.message).toBe("Your payment is being processed. Please do not make another payment until the current transaction status is confirmed.");
    expect(PAYMENT_NOTICES.network.message).toBe("Something went wrong while processing your payment. Please check your internet connection and verify your payment status.");
  });
});
