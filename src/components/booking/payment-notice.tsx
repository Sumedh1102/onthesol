import { Alert } from "@/components/ui/field";
import type { PaymentNotice } from "@/lib/payment-messages";

/** A payment notice in the site's alert style, with Razorpay's specific reason when there is one. */
export function NoticeAlert({ notice, className }: { notice: PaymentNotice; className?: string }) {
  return (
    <Alert tone={notice.tone} title={notice.title} className={className}>
      <span data-testid="payment-notice">{notice.message}</span>
      {notice.detail ? <span className="mt-1 block font-medium">{notice.detail}</span> : null}
    </Alert>
  );
}
