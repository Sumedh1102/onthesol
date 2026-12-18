import "server-only";
import { db } from "@/server/db";
import { notificationDeliveries } from "@/server/db/schema";
import { getSetting } from "@/server/settings";

/**
 * Transactional email through Resend (https://resend.com). Optional: without RESEND_API_KEY,
 * or with emails turned off in the notification settings, messages are skipped and logged.
 * Every attempt is recorded in notification_deliveries (tracked booking notifications keep one
 * row per payment and kind: server/notifications/booking.ts).
 */

export type EmailAttachment = { filename: string; content: Uint8Array; contentType?: string };

export type EmailMessage = {
  to: string | null | undefined;
  subject: string;
  /** Plain-text body (always sent: the fallback for clients that don't show HTML). */
  text: string;
  html?: string;
  replyTo?: string | null;
  attachments?: EmailAttachment[];
  /**
   * Resend Idempotency-Key: Resend accepts one email per key (for 24 hours), so a retry after
   * a lost response can't send the same message twice.
   */
  idempotencyKey?: string;
};

export type DeliveryResult =
  | { status: "SENT"; providerMessageId: string | null }
  | { status: "SKIPPED"; error: string }
  | { status: "FAILED"; error: string };

export const EMAIL_PROVIDER = "resend";

/** The From address (must be on a domain verified in Resend). */
export function emailFrom() {
  return process.env.EMAIL_FROM?.trim() || "On The Sol Sports Academy <bookings@example.com>";
}

/**
 * Resend API base URL. RESEND_API_BASE_URL points automated tests at a local fake; it is
 * ignored in production builds, so a deployed site always talks to api.resend.com.
 */
function apiBase() {
  const override = process.env.RESEND_API_BASE_URL;
  if (override && process.env.NODE_ENV !== "production") return override.replace(/\/+$/, "");
  return "https://api.resend.com";
}

/** Sends one email through Resend and reports what happened; logs nothing (see sendEmail). */
export async function deliverEmail(message: EmailMessage): Promise<DeliveryResult> {
  if (!message.to) return { status: "SKIPPED", error: "No recipient email address" };
  const enabled = (await getSetting("notifications")).email;
  const apiKey = process.env.RESEND_API_KEY;
  if (!enabled) return { status: "SKIPPED", error: "Email notifications are turned off" };
  if (!apiKey) return { status: "SKIPPED", error: "RESEND_API_KEY not set" };

  try {
    const res = await fetch(`${apiBase()}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({
        from: emailFrom(),
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: Buffer.from(a.content).toString("base64"),
                ...(a.contentType ? { content_type: a.contentType } : {}),
              })),
            }
          : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      // Never treat a rejected request as sent; keep Resend's reason (no secrets in it).
      let detail = "";
      try {
        const body = (await res.json()) as { message?: string; name?: string };
        detail = body.message || body.name || "";
      } catch {
        /* not JSON */
      }
      return { status: "FAILED", error: `Resend responded ${res.status}${detail ? `: ${detail}` : ""}`.slice(0, 300) };
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string };
    return { status: "SENT", providerMessageId: json.id ?? null };
  } catch (err) {
    console.error("[email] send failed", err);
    return { status: "FAILED", error: (err instanceof Error ? err.message : "Unknown error").slice(0, 300) };
  }
}

/** Sends a one-off email (reminders, refund notices) and logs the attempt. */
export async function sendEmail(message: EmailMessage): Promise<DeliveryResult> {
  const result = await deliverEmail(message);
  if (!message.to) return result;
  await log({
    channel: "EMAIL",
    recipient: message.to.slice(0, 180),
    provider: EMAIL_PROVIDER,
    subject: message.subject.slice(0, 200),
    status: result.status,
    attempts: 1,
    lastAttemptAt: new Date(),
    ...(result.status === "SENT" ? { providerMessageId: result.providerMessageId, sentAt: new Date() } : { error: result.error }),
  });
  return result;
}

async function log(row: typeof notificationDeliveries.$inferInsert) {
  try {
    await db.insert(notificationDeliveries).values(row);
  } catch (err) {
    console.error("[email] could not log delivery", err);
  }
}
