"use client";

import type { RazorpayFailure } from "@/lib/payment-messages";

/** Server-provided Checkout parameters (see CheckoutParams in server/payments/service.ts). */
export type CheckoutParams = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  prefill: { name: string; email: string; contact: string };
  timeoutSeconds: number;
};

export type RazorpaySuccess = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };

type RazorpayInstance = { open(): void; close?(): void; on(event: "payment.failed", cb: (r: { error?: RazorpayFailure }) => void): void };
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

const SRC = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<void> | null = null;

/** Loads Razorpay Standard Checkout once (only when the visitor is about to pay). */
export function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    const fail = (message: string) => {
      loading = null;
      s.remove();
      reject(new Error(message));
    };
    // A script that never loads (captive portal, very slow network) must not leave the customer waiting.
    const timer = window.setTimeout(() => fail("Razorpay Checkout took too long to load. Check your connection and try again."), 20_000);
    s.onload = () => {
      window.clearTimeout(timer);
      if (window.Razorpay) resolve();
      else fail("Razorpay Checkout is unavailable right now. Please try again.");
    };
    s.onerror = () => {
      window.clearTimeout(timer);
      fail("Couldn't load Razorpay Checkout. Check your connection and try again.");
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Opens Razorpay Checkout for a server-created order. Exactly one of onSuccess (payment
 * authorised — must still be verified by the server) or onDismiss (window closed: by the
 * customer, by Checkout's timeout, or after failed tries) ends the attempt. onFailure reports
 * each failed try with Razorpay's details; Checkout lets the customer retry inside the window.
 * The browser's view is never final: the server asks Razorpay before anything is confirmed or
 * released.
 */
export async function openRazorpay(
  params: CheckoutParams,
  handlers: { onSuccess: (r: RazorpaySuccess) => void; onDismiss: () => void; onFailure: (error: RazorpayFailure) => void },
) {
  await loadRazorpay();
  let settled = false;
  const once =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
      if (settled) return;
      settled = true;
      fn(...args);
    };
  const rzp = new window.Razorpay!({
    key: params.keyId,
    order_id: params.orderId,
    amount: params.amount,
    currency: params.currency,
    name: params.name,
    description: params.description,
    prefill: params.prefill,
    theme: { color: "#080808" },
    timeout: params.timeoutSeconds,
    retry: { enabled: true },
    modal: { ondismiss: once(handlers.onDismiss), escape: true, confirm_close: true, backdropclose: false },
    handler: once(handlers.onSuccess),
  });
  rzp.on("payment.failed", (r) => handlers.onFailure(r?.error ?? {}));
  rzp.open();
}
