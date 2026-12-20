"use client";

import { RefreshCw, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { describeRazorpayFailure, failureRecord, PAYMENT_NOTICES, type PaymentNotice } from "@/lib/payment-messages";
import { api, ApiError } from "./api";
import { NoticeAlert } from "./payment-notice";
import { openRazorpay, type CheckoutParams } from "./razorpay-checkout";

type Check = "paid" | "processing" | "unpaid" | "ended" | "unknown";
type StatusResponse = { status: string; payment: Check; holdExpiresAt: string | null };

/** GET polls (database only) every 3 s; every 5th tick, and on demand, the server also asks Razorpay. */
const TICK_MS = 3000;
const RAZORPAY_EVERY = 5;
const MAX_TICKS = 60;

/**
 * Live payment status for a booking that isn't confirmed yet. The server checks with Razorpay
 * (confirming a payment whose browser callback was lost) and the page refreshes when the booking
 * changes. When Razorpay has no successful or in-progress payment and the slot is still held,
 * the customer can try the payment again here; while a payment is processing they're asked not
 * to pay twice. Stops polling after about three minutes.
 */
export function BookingStatusPoller({ code, token, status, payable = false }: { code: string; token: string; status: string; payable?: boolean }) {
  const router = useRouter();
  const [check, setCheck] = useState<Check | null>(null);
  const [notice, setNotice] = useState<PaymentNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const tries = useRef(0);
  const lastFailure = useRef<PaymentNotice | null>(null);
  const q = `t=${encodeURIComponent(token)}`;

  /** Asks the server, which asks Razorpay. Returns false when the page was refreshed. */
  const syncWithRazorpay = useCallback(async (): Promise<Check | null> => {
    try {
      const r = await api<StatusResponse>(`/api/bookings/${code}/payment-status?${q}`, { method: "POST" });
      if (r.status !== status || r.payment === "paid" || r.payment === "ended") {
        router.refresh();
        return r.payment;
      }
      setCheck(r.payment);
      if (r.payment === "processing") setNotice(PAYMENT_NOTICES.pending);
      else if (r.payment === "unknown") setNotice(PAYMENT_NOTICES.network);
      return r.payment;
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 429)) {
        setCheck("unknown");
        setNotice(PAYMENT_NOTICES.network);
      }
      return null;
    }
  }, [code, q, status, router]);

  useEffect(() => {
    if (paying) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped) return;
      tries.current++;
      if (tries.current === 1 || tries.current % RAZORPAY_EVERY === 0) {
        await syncWithRazorpay();
      } else {
        try {
          const res = await fetch(`/api/bookings/${code}?${q}`, { cache: "no-store" });
          const data = (await res.json()) as { status?: string };
          if (data.status && data.status !== status) {
            router.refresh();
            return;
          }
        } catch {
          // network blip — keep trying
        }
      }
      if (stopped) return;
      if (tries.current >= MAX_TICKS) setGaveUp(true);
      else timer = setTimeout(tick, TICK_MS);
    };
    timer = setTimeout(tick, 1500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [code, q, status, router, syncWithRazorpay, paying]);

  const checkNow = async () => {
    setBusy(true);
    tries.current = 0;
    setGaveUp(false);
    await syncWithRazorpay();
    setBusy(false);
  };

  const payAgain = async () => {
    setBusy(true);
    setNotice(null);
    lastFailure.current = null;
    let checkout: CheckoutParams;
    try {
      ({ checkout } = await api<{ checkout: CheckoutParams }>(`/api/bookings/${code}/checkout?${q}`, { method: "POST" }));
    } catch (err) {
      setBusy(false);
      // 410: the hold ran out; 409: already paid — the page shows either once refreshed.
      if (err instanceof ApiError && (err.status === 410 || err.status === 409)) router.refresh();
      else setNotice(err instanceof ApiError && err.status !== 0 ? { ...PAYMENT_NOTICES.failed, detail: err.message } : PAYMENT_NOTICES.network);
      return;
    }
    setPaying(true);
    const done = async (fallback: PaymentNotice | null) => {
      setPaying(false);
      const result = await syncWithRazorpay();
      if (result === "unpaid" && fallback) setNotice(fallback);
      setBusy(false);
    };
    try {
      await openRazorpay(checkout, {
        onSuccess: (r) => {
          void api("/api/payments/verify", { method: "POST", body: { code, token, ...r } })
            .then(() => router.refresh())
            .catch((err) => setNotice(err instanceof ApiError && err.status !== 0 ? { ...PAYMENT_NOTICES.verification, detail: err.message } : PAYMENT_NOTICES.network))
            .finally(() => void done(null));
        },
        onDismiss: () => void done(lastFailure.current ?? PAYMENT_NOTICES.cancelled),
        onFailure: (error) => {
          lastFailure.current = describeRazorpayFailure(error);
          void api("/api/payments/failed", { method: "POST", body: { code, token, orderId: checkout.orderId, reason: failureRecord(error) } }).catch(() => {});
        },
      });
    } catch (err) {
      setPaying(false);
      setBusy(false);
      setNotice({ ...PAYMENT_NOTICES.network, detail: err instanceof Error ? err.message : undefined });
    }
  };

  const canPay = payable && check === "unpaid";

  return (
    <div className="space-y-3">
      {notice ? <NoticeAlert notice={notice} /> : null}
      {check === "unpaid" && !notice ? (
        <p className="text-sm text-muted">We haven&apos;t received a successful payment for this booking yet.</p>
      ) : null}
      {gaveUp ? (
        <p className="text-sm text-muted">Still no confirmation from Razorpay. Check again in a few minutes — or contact us with your booking reference.</p>
      ) : check !== "unpaid" ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted">
          <Spinner className="text-sun" /> {check === "processing" ? "Waiting for Razorpay to finish the transaction…" : "Checking your payment status…"}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        {canPay ? (
          <Button onClick={() => void payAgain()} disabled={busy}>
            {busy ? <Spinner /> : <RotateCcw className="size-4" />} Try payment again
          </Button>
        ) : null}
        {check !== null ? (
          <Button variant="outline" onClick={() => void checkNow()} disabled={busy}>
            <RefreshCw className="size-4" /> Check payment status
          </Button>
        ) : null}
      </div>
    </div>
  );
}
